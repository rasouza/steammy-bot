// Extractor for the "platform-registry" projection: how one central
// registration list (`src/gamesources/index.ts`) wires every GameSource into
// the application.
//
// It reads three things, all facts declared in code:
//   1. the central list and the folders it registers,
//   2. each folder's `defineGameSource({...})` declaration (key, display name,
//      announcement template, and the api/mapper/repository triple),
//   3. every `src/` file that imports the list or one of its derived exports,
//      which is where the registry, the Discord choices, the scheduler and the
//      commands get their platforms from.
//
// Nothing here walks the filesystem: request.files() is the revision's own
// file list, so the working tree and a materialized commit extract the same.
import { request, result } from '@githubnext/projections-sdk/extractor';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const ROOT = request.root;
const LIST_FILE = 'src/gamesources/index.ts';

/** Read a project-relative file, or null when the revision does not have it. */
function read(relative) {
  try {
    return readFileSync(join(ROOT, relative), 'utf8');
  } catch {
    return null;
  }
}

/** The revision's own files, restricted to compiled TypeScript sources. */
function sourceFiles() {
  return request
    .files()
    .filter(
      (file) =>
        file.startsWith('src/') &&
        file.endsWith('.ts') &&
        !file.endsWith('.spec.ts'),
    );
}

/** `spec`, imported from `fromFile`, as the project-relative `.ts` path. */
function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  return `${posix.join(posix.dirname(fromFile), spec).replace(/\.js$/, '')}.ts`;
}

/**
 * The `platform:` key of a `defineGameSource({...})` declaration: a string
 * literal in the current tree, `GamePlatform.EPIC` in the revisions before
 * the key union derived from the list. The reference is resolved through the
 * const object the declaration imports, so the key is read, never guessed
 * from the folder name.
 */
function platformKey(source, fromFile, declaration) {
  const literal = declaration.match(/platform:\s*'([^']*)'/);
  if (literal !== null) return literal[1];

  const reference = declaration.match(
    /platform:\s*([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/,
  );
  if (reference === null) return null;

  const imported = source.match(
    new RegExp(`import\\s*\\{\\s*${reference[1]}\\s*\\}\\s*from\\s*'([^']+)'`),
  );
  if (imported === null) return null;

  const file = resolveImport(fromFile, imported[1]);
  const constants = file === null ? null : read(file);
  if (constants === null) return null;

  const value = constants.match(
    new RegExp(`\\b${reference[2]}\\s*:\\s*'([^']+)'`),
  );
  return value === null ? null : value[1];
}

const entities = {};
const relationships = [];
const seen = new Set();

function addEntity(id, entity) {
  if (seen.has(id)) return;
  seen.add(id);
  entities[id] = entity;
}

function addRelationship(id, relationship) {
  if (seen.has(id)) return;
  seen.add(id);
  relationships.push(relationship);
}

// ---------------------------------------------------------------------------
// 1. The central registration list: which folders it registers, in order.
// ---------------------------------------------------------------------------
// Revisions before the registry existed have no list: that is `absent`, not an
// extraction of an empty system, so the document says so at the end. The body
// below is the subject's own body; it is skipped when there is no subject.
const listExists = request.subjectExists(LIST_FILE);
const listSource = read(LIST_FILE) ?? '';

if (listExists) {
  addEntity('list:gameSources', {
    kind: 'list',
    label: 'gameSources',
    data: { file: LIST_FILE },
    evidence: [{ kind: 'file', source: LIST_FILE }],
  });

  // `import { EPIC_PLATFORM } from './epic/index.js';` → constant → folder.
  const folderByConstant = new Map();
  for (const match of listSource.matchAll(
    /import\s*\{\s*([A-Za-z0-9_]+)\s*\}\s*from\s*'\.\/([A-Za-z0-9_-]+)\/index\.js'/g,
  )) {
    folderByConstant.set(match[1], match[2]);
  }

  // `export const gameSources = [EPIC_PLATFORM, XBOX_PLATFORM] as const;`
  const listMatch = listSource.match(/gameSources\s*=\s*\[([^\]]*)\]/);
  const registeredConstants = listMatch
    ? listMatch[1]
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name.length > 0)
    : [];

  // ---------------------------------------------------------------------------
  // 2. Each registered platform: its declaration and its component triple.
  // ---------------------------------------------------------------------------
  const platforms = [];
  for (const constant of registeredConstants) {
    const folder = folderByConstant.get(constant);
    if (folder === undefined) continue;

    const relative = `src/gamesources/${folder}/index.ts`;
    const source = read(relative);
    if (source === null) continue;

    const declaration = source.match(/defineGameSource\(\{([\s\S]*?)\}\)/);
    if (declaration === null) continue;

    const field = (name) => {
      const found = declaration[1].match(new RegExp(`${name}:\\s*'([^']*)'`));
      return found === null ? null : found[1];
    };
    const component = (name) => {
      const found = declaration[1].match(
        new RegExp(`${name}:\\s*([A-Za-z0-9_]+)`),
      );
      return found === null ? null : found[1];
    };

    const key = platformKey(source, relative, declaration[1]);
    if (key === null) continue;

    const platform = {
      key,
      folder,
      name: field('name') ?? key,
      message: field('message'),
      file: relative,
      components: {},
    };

    // Component file paths come from the folder's own imports, so evidence can
    // point at the file that declares the class.
    const componentFile = new Map();
    for (const match of source.matchAll(
      /import\s*\{\s*([A-Za-z0-9_]+)\s*\}\s*from\s*'(\.[^']*)'/g,
    )) {
      componentFile.set(match[1], match[2]);
    }

    for (const role of ['api', 'mapper', 'repository']) {
      const className = component(role);
      if (className === null) continue;
      const importPath = componentFile.get(className);
      const componentFileRelative =
        importPath === undefined ? null : resolveImport(relative, importPath);
      platform.components[role] = { className, file: componentFileRelative };
    }

    platforms.push(platform);
  }

  for (const platform of platforms) {
    const platformId = `platform:${platform.key}`;
    addEntity(platformId, {
      kind: 'platform',
      label: platform.name,
      data: {
        key: platform.key,
        folder: platform.folder,
        ...(platform.message === null ? {} : { message: platform.message }),
      },
      evidence: [{ kind: 'file', source: platform.file }],
    });
    addRelationship(`registers:list->${platformId}`, {
      id: `registers:list->${platformId}`,
      kind: 'registers',
      from: 'list:gameSources',
      to: platformId,
    });

    for (const [role, component] of Object.entries(platform.components)) {
      const componentId = `component:${platform.key}:${role}`;
      addEntity(componentId, {
        kind: 'component',
        label: component.className,
        data: { role, platform: platform.key },
        evidence:
          component.file === null
            ? [{ kind: 'file', source: platform.file }]
            : [{ kind: 'file', source: component.file }],
      });
      addRelationship(`provides:${platformId}->${componentId}`, {
        id: `provides:${platformId}->${componentId}`,
        kind: 'provides',
        from: platformId,
        to: componentId,
      });
    }

    // Every definition is composed into one GenericPlatform runtime provider.
    addEntity(`runtime:${platform.key}`, {
      kind: 'runtime',
      label: `GenericPlatform (${platform.key})`,
      data: { platform: platform.key },
      evidence: [
        { kind: 'file', source: 'src/modules/platforms/platform.registry.ts' },
      ],
    });
    addRelationship(`wires:${platformId}->runtime:${platform.key}`, {
      id: `wires:${platformId}->runtime:${platform.key}`,
      kind: 'wires',
      from: platformId,
      to: `runtime:${platform.key}`,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. The machinery the registry list feeds, and every file that derives from
  //    it (the point of the projection: one list, no drift).
  // ---------------------------------------------------------------------------
  const REGISTRY_FILE = 'src/modules/platforms/platform.registry.ts';
  const SCHEDULER_FILE = 'src/modules/platforms/platform.scheduler.ts';
  const BROADCAST_FILE = 'src/modules/broadcast/broadcast.service.ts';

  const registrySource = read(REGISTRY_FILE);
  if (registrySource !== null) {
    addEntity('registry:PLATFORM_REGISTRY', {
      kind: 'registry',
      label: 'PLATFORM_REGISTRY',
      data: { file: REGISTRY_FILE },
      evidence: [{ kind: 'file', source: REGISTRY_FILE }],
    });

    // The registry aggregates one runtime provider per registration.
    for (const platform of platforms) {
      addRelationship(`aggregates:registry->runtime:${platform.key}`, {
        id: `aggregates:registry->runtime:${platform.key}`,
        kind: 'aggregates',
        from: 'registry:PLATFORM_REGISTRY',
        to: `runtime:${platform.key}`,
      });
    }
  }

  const broadcastSource = read(BROADCAST_FILE);
  if (broadcastSource !== null) {
    addEntity('service:BroadcastService', {
      kind: 'service',
      label: 'BroadcastService',
      data: { file: BROADCAST_FILE },
      evidence: [{ kind: 'file', source: BROADCAST_FILE }],
    });
    for (const platform of platforms) {
      addRelationship(`sends:runtime:${platform.key}->service`, {
        id: `sends:runtime:${platform.key}->service`,
        kind: 'sends',
        from: `runtime:${platform.key}`,
        to: 'service:BroadcastService',
      });
    }
  }

  // The scheduled passes that drive every runtime, and their kill switch.
  const schedulerSource = read(SCHEDULER_FILE);
  if (schedulerSource !== null) {
    const crons = {};
    for (const match of schedulerSource.matchAll(
      /@Cron\('([^']+)'\)\s*\n\s*(?:public\s+|private\s+)?async\s+([A-Za-z0-9_]+)/g,
    )) {
      crons[match[2]] = match[1];
    }
    addEntity('scheduler:PlatformScheduler', {
      kind: 'driver',
      label: 'PlatformScheduler',
      data: {
        ...(Object.keys(crons).length === 0 ? {} : { crons }),
        ...(schedulerSource.includes('BROADCAST_ENABLED')
          ? { killSwitch: 'BROADCAST_ENABLED' }
          : {}),
      },
      evidence: [{ kind: 'file', source: SCHEDULER_FILE }],
    });
    if (registrySource !== null) {
      addRelationship('drives:scheduler->registry', {
        id: 'drives:scheduler->registry',
        kind: 'drives',
        from: 'scheduler:PlatformScheduler',
        to: 'registry:PLATFORM_REGISTRY',
      });
    }
  }

  // Every file importing the list or a derived export: the derivation surface.
  const DERIVED_EXPORTS = new Set([
    'gameSources',
    'gameSourceNames',
    'GamePlatformType',
  ]);
  for (const file of sourceFiles()) {
    if (file === LIST_FILE) continue;
    const source = read(file);
    if (source === null) continue;

    const imported = new Set();
    for (const match of source.matchAll(
      /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*'([^']*gamesources\/index\.js)'/g,
    )) {
      for (const name of match[1].split(',')) {
        const trimmed = name.replace(/^type\s+/, '').trim();
        if (DERIVED_EXPORTS.has(trimmed)) imported.add(trimmed);
      }
    }
    if (imported.size === 0) continue;

    const consumerId = `consumer:${file}`;
    const labels = [...imported].sort();
    addEntity(consumerId, {
      kind: 'consumer',
      label: file.replace(/^src\//, '').replace(/\.ts$/, ''),
      data: { derives: labels },
      evidence: [{ kind: 'file', source: file }],
    });
    addRelationship(`derives:${consumerId}->list`, {
      id: `derives:${consumerId}->list`,
      kind: 'derives-from',
      from: consumerId,
      to: 'list:gameSources',
    });

    // The Discord `platform` option: a registered platform is offered as a
    // choice without this file ever naming one.
    if (imported.has('gameSources') && /choices\s*:/.test(source)) {
      for (const platform of platforms) {
        addRelationship(`offers:${consumerId}->platform:${platform.key}`, {
          id: `offers:${consumerId}->platform:${platform.key}`,
          kind: 'offers',
          from: consumerId,
          to: `platform:${platform.key}`,
        });
      }
    }

    // Display names: the same registration supplies command replies.
    if (imported.has('gameSourceNames')) {
      for (const platform of platforms) {
        addRelationship(`names:${consumerId}->platform:${platform.key}`, {
          id: `names:${consumerId}->platform:${platform.key}`,
          kind: 'names',
          from: consumerId,
          to: `platform:${platform.key}`,
        });
      }
    }

    // The scheduler consumes the registry the list built (handled above: it
    // injects PLATFORM_REGISTRY rather than importing the list).
  }

  // The composition root turns each registration into a runtime provider.
  if (seen.has(`consumer:${REGISTRY_FILE}`)) {
    for (const platform of platforms) {
      addRelationship(`creates:${REGISTRY_FILE}->runtime:${platform.key}`, {
        id: `creates:${REGISTRY_FILE}->runtime:${platform.key}`,
        kind: 'creates',
        from: `consumer:${REGISTRY_FILE}`,
        to: `runtime:${platform.key}`,
      });
    }
  }
}

// Without the list there is no registry to show: that is an absent subject,
// not an empty system, so the document reports it empty and lets the SDK add
// the anchor it lacks and `presence: 'absent'`.
result(
  listExists
    ? { entities, relationships }
    : { entities: {}, relationships: [] },
);
