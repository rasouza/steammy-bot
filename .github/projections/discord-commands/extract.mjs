// Extractor for the "discord-commands" projection: the bot's user-facing
// command surface — which module owns which command, which of them take the
// shared `platform` option, which are guarded, and which roots Discord is
// only told about inside the test guild.
//
// Facts come from three declared places:
//   - `src/modules/*/*.commands.ts`      Necord `@SlashCommand` / `@Subcommand`
//     declarations, their options and their `TestGuildGuard` checks,
//   - `src/modules/bot/command-scope.service.ts`  `SCOPED_ROOTS`, the roots
//     pinned to `TEST_GUILD_ID` instead of offered globally,
//   - `src/modules/subscription/dto/platform-option.dto.ts`  the shared
//     `platform` option every platform-aware command reuses.
import { request, result } from '@githubnext/projections-sdk/extractor';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = request.root;
const SCOPE_FILE = 'src/modules/bot/command-scope.service.ts';
const OPTION_FILE = 'src/modules/subscription/dto/platform-option.dto.ts';

const commandFiles = request
  .files()
  .filter(
    (file) =>
      /^src\/modules\/[a-z-]+\/[a-z.-]+\.commands\.ts$/.test(file) &&
      !file.endsWith('.spec.ts'),
  );

// The subject: this revision's command declarations. A revision with none
// still has the shared `platform` option they all reuse; one with neither has
// no command surface to show, and says so with one `result()` at the end.
const absent = commandFiles.length === 0 && !request.subjectExists(OPTION_FILE);

function read(relative) {
  try {
    return readFileSync(join(ROOT, relative), 'utf8');
  } catch {
    return null;
  }
}

/** The `{...}` argument of a decorator, and the declaration right after it. */
function blocksOf(source, decorator) {
  const blocks = [];
  const pattern = new RegExp(
    `@${decorator}\\(\\{([\\s\\S]*?)\\}\\)\\s*\\n\\s*(?:async\\s+)?(?:public\\s+|private\\s+|protected\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s*\\(`,
    'g',
  );
  for (const match of source.matchAll(pattern)) {
    blocks.push({ block: match[1], declaration: match[2], index: match.index });
  }
  return blocks;
}

function field(block, name) {
  const found = block.match(new RegExp(`${name}:\\s*([^,\n]+)`));
  return found === null ? null : found[1].trim();
}

function stringField(block, name) {
  const literal = block.match(
    new RegExp(String.raw`\b${name}:\s*(['"])((?:\\.|(?!\1).)*)\1`),
  );
  if (literal) return literal[2];
  return field(block, name);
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
// The roots Discord only hears about inside the test guild.
// ---------------------------------------------------------------------------
const scopedRoots = new Set();
const scopeSource = read(SCOPE_FILE);
if (scopeSource !== null) {
  const found = scopeSource.match(/SCOPED_ROOTS\s*=\s*\[([^\]]*)\]/);
  if (found !== null) {
    for (const name of found[1].split(',')) {
      const quoted = name.trim().match(/^'([^']*)'$/);
      if (quoted !== null) scopedRoots.add(quoted[1]);
    }
  }
}

// ---------------------------------------------------------------------------
// The shared `platform` option.
// ---------------------------------------------------------------------------
let platformOption = null;
const optionSource = read(OPTION_FILE);
if (optionSource !== null) {
  const option = optionSource.match(
    /@StringOption\(\{([\s\S]*?)\}\)\s*\n\s*platform:/,
  );
  if (option !== null) {
    platformOption = {
      name: stringField(option[1], 'name') ?? 'platform',
      description: stringField(option[1], 'description'),
    };
    addEntity(`option:${platformOption.name}`, {
      kind: 'option',
      label: platformOption.name,
      data: {
        ...(platformOption.description === null
          ? {}
          : { description: platformOption.description }),
        shared: true,
      },
      evidence: [{ kind: 'file', source: OPTION_FILE }],
    });
  }
}

// The guard commands check before they run; a revision with no commands has
// nothing to guard, and then this projection's subject is absent entirely.
const guardSource = absent
  ? null
  : read('src/modules/admin/test-guild.guard.ts');
const guardId = 'guard:TestGuildGuard';
if (guardSource !== null) {
  addEntity(guardId, {
    kind: 'guard',
    label: 'TestGuildGuard',
    data: { file: 'src/modules/admin/test-guild.guard.ts' },
    evidence: [
      { kind: 'file', source: 'src/modules/admin/test-guild.guard.ts' },
    ],
  });
}

// ---------------------------------------------------------------------------
// Every command declaration.
// ---------------------------------------------------------------------------
for (const file of commandFiles) {
  const source = read(file);
  if (source === null) continue;

  const module = file.split('/')[2];
  const moduleId = `module:${module}`;
  addEntity(moduleId, {
    kind: 'module',
    label: module,
    data: { file },
    evidence: [{ kind: 'file', source: file }],
  });

  // A class-level root carries its own subcommands (`/dev sync`).
  const classRoot = source.match(
    /@SlashCommand\(\{([\s\S]*?)\}\)\s*\nexport class/,
  );

  const commands = blocksOf(source, 'SlashCommand').filter(
    (entry) => entry.declaration !== 'class',
  );
  const subcommands = blocksOf(source, 'Subcommand');

  const roots = [];
  if (classRoot !== null) {
    roots.push({
      name: stringField(classRoot[1], 'name'),
      block: classRoot[1],
      index: source.indexOf('export class'),
      classRoot: true,
    });
  }
  for (const entry of commands) {
    roots.push({
      name: stringField(entry.block, 'name'),
      block: entry.block,
      index: entry.index,
      classRoot: false,
    });
  }

  // Regions: a declaration owns the text up to the next declaration.
  const boundaries = [
    ...roots.map((root) => root.index),
    ...subcommands.map((entry) => entry.index),
  ].sort((a, b) => a - b);

  const regionOf = (index) => {
    const next = boundaries.find((boundary) => boundary > index);
    return source.slice(index, next === undefined ? source.length : next);
  };
  // A declaration's own decorator text belongs to its region too: permissions
  // and `dmPermission` live there, before the handler.
  const regionFor = (declaration) =>
    `${declaration.block}\n${regionOf(declaration.index)}`;

  for (const root of roots) {
    if (root.name === null) continue;
    const id = `command:${root.name}`;
    const region = regionFor(root);

    addEntity(id, {
      kind: 'command',
      label: `/${root.name}`,
      data: {
        description: stringField(root.block, 'description') ?? '',
        scope: scopedRoots.has(root.name) ? 'test-guild' : 'global',
        ...(field(root.block, 'dmPermission') === 'false'
          ? { dm: 'guild-only' }
          : {}),
        ...(region.includes('PermissionFlagsBits.Administrator')
          ? { permission: 'Administrator' }
          : {}),
        ...(platformOption !== null && region.includes('PlatformOptionDto')
          ? { options: [platformOption.name] }
          : {}),
      },
      evidence: [{ kind: 'file', source: file }],
    });
    addRelationship(`exposes:${moduleId}->${id}`, {
      id: `exposes:${moduleId}->${id}`,
      kind: 'exposes',
      from: moduleId,
      to: id,
    });

    if (platformOption !== null && region.includes('PlatformOptionDto')) {
      addRelationship(`accepts:${id}->option`, {
        id: `accepts:${id}->option`,
        kind: 'accepts',
        from: id,
        to: `option:${platformOption.name}`,
      });
    }

    if (guardSource !== null && region.includes('guard.allow')) {
      addRelationship(`guarded:${id}->${guardId}`, {
        id: `guarded:${id}->${guardId}`,
        kind: 'guarded-by',
        from: id,
        to: guardId,
      });
    }
  }

  // Subcommands belong to the class-level root in the same file.
  const rootId =
    classRoot === null ? null : `command:${stringField(classRoot[1], 'name')}`;
  for (const entry of subcommands) {
    const name = stringField(entry.block, 'name');
    if (name === null) continue;
    const id = rootId === null ? `command:${name}` : `${rootId}/${name}`;
    const region = regionFor(entry);

    addEntity(id, {
      kind: 'subcommand',
      label:
        rootId === null
          ? `/${name}`
          : `/${stringField(classRoot[1], 'name')} ${name}`,
      data: {
        description: stringField(entry.block, 'description') ?? '',
        ...(platformOption !== null && region.includes('PlatformOptionDto')
          ? { options: [platformOption.name] }
          : {}),
      },
      evidence: [{ kind: 'file', source: file }],
    });
    if (rootId !== null) {
      addRelationship(`subcommand:${id}->${rootId}`, {
        id: `subcommand:${id}->${rootId}`,
        kind: 'subcommand-of',
        from: id,
        to: rootId,
      });
    }
    addRelationship(`exposes:${moduleId}->${id}`, {
      id: `exposes:${moduleId}->${id}`,
      kind: 'exposes',
      from: moduleId,
      to: id,
    });

    if (platformOption !== null && region.includes('PlatformOptionDto')) {
      addRelationship(`accepts:${id}->option`, {
        id: `accepts:${id}->option`,
        kind: 'accepts',
        from: id,
        to: `option:${platformOption.name}`,
      });
    }

    if (guardSource !== null && region.includes('guard.allow')) {
      addRelationship(`guarded:${id}->${guardId}`, {
        id: `guarded:${id}->${guardId}`,
        kind: 'guarded-by',
        from: id,
        to: guardId,
      });
    }
  }
}

// An absent subject reports an empty document; the SDK adds the anchor it
// lacks (`OPTION_FILE`) and `presence: 'absent'` from the check above.
result(
  absent ? { entities: {}, relationships: [] } : { entities, relationships },
);
