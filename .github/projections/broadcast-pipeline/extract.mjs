// Extractor for the "broadcast-pipeline" projection: the flow a game takes
// from a storefront to a Discord channel, as the code actually declares it.
//
// It parses three files and turns their methods and call sites into a DAG:
//   - `platform.scheduler.ts`  the two cron passes (and the kill switch),
//   - `generic-platform.ts`    the one generic lifecycle every platform runs,
//   - `broadcast.service.ts`   Discord delivery only.
// Edges are real call sites: `this.load()`, `platform.sync()`,
// `this.repository.findPending()`. Injected collaborators that live outside
// these files (`api`, `mapper`, `repository`, `embed`,
// `subscriptionRepository`, `client`) come out as ports, which is where the
// pipeline crosses into the storefront, the catalog and Discord.
//
// The ordering rule this picture is meant to make visible (Constitution II):
// `deliverGames` calls `broadcast.send` and only then `repository.markBroadcasted`,
// so a failed delivery leaves the row pending instead of announcing nothing.
import { request, result } from '@githubnext/projections-sdk/extractor';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = request.root;

const SCHEDULER = 'src/modules/platforms/platform.scheduler.ts';
const PLATFORM = 'src/modules/platforms/generic-platform.ts';
const BROADCAST = 'src/modules/broadcast/broadcast.service.ts';

const SUBJECTS = [SCHEDULER, PLATFORM, BROADCAST];

// Which of the pipeline's files this revision has: the subject's anchors,
// recorded so an all-missing subject comes out `absent` with the files it
// lacks (the SDK derives that from these checks, so there is one `result()`).
const present = SUBJECTS.filter((subject) => request.subjectExists(subject));

function read(relative) {
  try {
    return readFileSync(join(ROOT, relative), 'utf8');
  } catch {
    return null;
  }
}

/** Collaborators whose calls are noise in a pipeline picture. */
const IGNORED_RECEIVERS = new Set(['logger', 'config', 'console']);

/**
 * Class methods with their bodies: a `{`-balanced slice per declaration.
 * Members are indented two spaces in this codebase; anything deeper is
 * inside a body already.
 */
function methodsOf(source) {
  const methods = [];
  const declaration =
    /^ {2}(?:public\s+|private\s+|protected\s+)?(?:async\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm;

  for (const match of source.matchAll(declaration)) {
    const name = match[1];
    if (
      name === 'constructor' ||
      name === 'if' ||
      name === 'for' ||
      name === 'while'
    )
      continue;

    // Skip accessors (`get type()`), whose "name(" is preceded by `get `.
    const before = source.slice(Math.max(0, match.index - 5), match.index);
    if (/\b(get|set)\s$/.test(before)) continue;

    const open = source.indexOf('(', match.index);
    if (open === -1) continue;

    // Balance the parameter list, then the body.
    let depth = 0;
    let close = -1;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') {
        depth--;
        if (depth === 0) {
          close = i;
          break;
        }
      }
    }
    if (close === -1) continue;

    // The body brace: skip any `{...}` that belongs to the return type
    // (`Promise<{ fetched: number; games: TGame[] }>` ends in `>`).
    const insideType = new Set(['<', '(', ',', ':', '|', '&', '?', '[']);
    let bodyStart = -1;
    for (let i = close; i < source.length; i++) {
      if (source[i] !== '{') continue;
      let j = i - 1;
      while (j > close && /\s/.test(source[j])) j--;
      const previous = source[j];
      if (previous !== undefined && insideType.has(previous)) {
        let depth = 0;
        for (let k = i; k < source.length; k++) {
          if (source[k] === '{') depth++;
          else if (source[k] === '}') {
            depth--;
            if (depth === 0) {
              i = k;
              break;
            }
          }
        }
        continue;
      }
      bodyStart = i;
      break;
    }
    if (bodyStart === -1) continue;
    let braces = 0;
    let bodyEnd = -1;
    for (let i = bodyStart; i < source.length; i++) {
      if (source[i] === '{') braces++;
      else if (source[i] === '}') {
        braces--;
        if (braces === 0) {
          bodyEnd = i;
          break;
        }
      }
    }
    if (bodyEnd === -1) continue;

    methods.push({ name, body: source.slice(bodyStart, bodyEnd + 1) });
  }

  return methods;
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

const owner = (file) => file.split('/').pop().replace(/\.ts$/, '');

// ---------------------------------------------------------------------------
// The files, their classes, and the methods each one offers.
// ---------------------------------------------------------------------------
const files = present
  .map((file) => ({ file, source: read(file) }))
  .filter((entry) => entry.source !== null);

const classNames = new Map();
for (const { file, source } of files) {
  const found = source.match(/export class ([A-Za-z0-9_]+)/);
  classNames.set(file, found === null ? owner(file) : found[1]);
}

const methodsByFile = new Map();
for (const { file, source } of files) {
  methodsByFile.set(file, methodsOf(source));
}

// Methods of the lifecycle every platform runtime offers, so the scheduler's
// `platform.sync()` resolves to the step that runs it.
const runtimeMethods = new Set(
  (methodsByFile.get(PLATFORM) ?? []).map((method) => method.name),
);

// ---------------------------------------------------------------------------
// Entities: cron passes, lifecycle steps, delivery steps.
// ---------------------------------------------------------------------------
for (const { file, source } of files) {
  const className = classNames.get(file);
  const isScheduler = file === SCHEDULER;

  for (const method of methodsByFile.get(file) ?? []) {
    const id = `${isScheduler ? 'pass' : 'step'}:${className}.${method.name}`;
    const cron = isScheduler
      ? source.match(
          new RegExp(
            `@Cron\\('([^']+)'\\)[\\s\\S]{0,120}?\\b${method.name}\\s*\\(`,
          ),
        )
      : null;

    addEntity(id, {
      kind: isScheduler ? 'pass' : 'step',
      label: method.name,
      data: {
        owner: className,
        ...(cron === null ? {} : { cron: cron[1] }),
        ...(isScheduler && method.body.includes('BROADCAST_ENABLED')
          ? { killSwitch: 'BROADCAST_ENABLED' }
          : {}),
      },
      evidence: [{ kind: 'file', source: file }],
    });
  }
}

// ---------------------------------------------------------------------------
// Edges: every call site inside those methods.
// ---------------------------------------------------------------------------
for (const { file, source } of files) {
  const className = classNames.get(file);
  const isScheduler = file === SCHEDULER;
  const own = new Set(
    (methodsByFile.get(file) ?? []).map((method) => method.name),
  );

  for (const method of methodsByFile.get(file) ?? []) {
    const from = `${isScheduler ? 'pass' : 'step'}:${className}.${method.name}`;

    // this.<collaborator>.<method>(... — the pipeline crossing a boundary.
    for (const match of method.body.matchAll(
      /this\.([A-Za-z0-9_]+)(?:\.[A-Za-z0-9_]+)+\s*\(/g,
    )) {
      const receiver = match[1];
      if (IGNORED_RECEIVERS.has(receiver)) continue;
      const call = match[0].replace(/^this\./, '').replace(/\s*\($/, '');
      const delivery = `step:${classNames.get(BROADCAST)}.send`;
      const internal =
        file === PLATFORM && call === 'broadcast.send' && entities[delivery];
      const to = internal ? delivery : `port:${call}`;
      if (!internal)
        addEntity(to, {
          kind: 'port',
          label: call,
          data: { collaborator: receiver },
          evidence: [{ kind: 'file', source: file }],
        });
      addRelationship(`calls:${from}->${to}`, {
        id: `calls:${from}->${to}`,
        kind: 'calls',
        from,
        to,
      });
    }

    // this.<method>(... — a step of the same class.
    for (const match of method.body.matchAll(/this\.([A-Za-z0-9_]+)\s*\(/g)) {
      const target = match[1];
      if (IGNORED_RECEIVERS.has(target) || !own.has(target)) continue;
      const to = `${isScheduler ? 'pass' : 'step'}:${className}.${target}`;
      addRelationship(`calls:${from}->${to}`, {
        id: `calls:${from}->${to}`,
        kind: 'calls',
        from,
        to,
      });
    }

    // platform.<method>(... — the scheduler driving a platform runtime.
    if (isScheduler) {
      for (const match of method.body.matchAll(
        /\bplatform\.([A-Za-z0-9_]+)\s*\(/g,
      )) {
        const target = match[1];
        if (!runtimeMethods.has(target)) continue;
        const to = `step:${classNames.get(PLATFORM)}.${target}`;
        addRelationship(`calls:${from}->${to}`, {
          id: `calls:${from}->${to}`,
          kind: 'calls',
          from,
          to,
        });
      }
    }
  }
}

result({ schema: 'dag/v0', entities, relationships });
