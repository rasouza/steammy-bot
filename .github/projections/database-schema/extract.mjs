// Extractor for the "database-schema" projection: the TypeORM model the bot
// persists to Postgres — the tables `src/database/entities/*.entity.ts`
// declare, their columns and composite keys, the foreign keys between them,
// and whether each table is registered in both places TypeORM loads it from.
//
// Facts come from three declared places:
//   - `src/database/entities/*.entity.ts`  `@Entity`, the column decorators
//     (`@Column`, `@PrimaryColumn`, `@CreateDateColumn`, `@UpdateDateColumn`)
//     and the `@ManyToOne` + `@JoinColumn` pair that carries a foreign key,
//   - `src/database/entities/index.ts`     the barrel every entity must be
//     re-exported from,
//   - `src/database/data-source-options.ts` the `entities` array the DataSource
//     is constructed with — and, before the migrations commit moved it there,
//     the same array in `src/database/database.module.ts`.
//
// An entity file missing from either registration point never reaches the
// database, which is the hazard the `registration` tag records: TypeORM
// needs it registered twice, and one of the two is easy to forget.
import { request, result } from '@githubnext/projections-sdk/extractor';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = request.root;
const BARREL = 'src/database/entities/index.ts';
const OPTIONS = 'src/database/data-source-options.ts';
const MODULE = 'src/database/database.module.ts';

const entityFiles = request
  .files()
  .filter(
    (file) =>
      /^src\/database\/entities\/[a-z-]+\.entity\.ts$/.test(file) &&
      !file.endsWith('.spec.ts'),
  )
  .sort();

// The subject: this revision's entity declarations. A revision with none has
// no model to show, and says so with one `result()` at the end.
const absent = entityFiles.length === 0;

function read(relative) {
  try {
    return readFileSync(join(ROOT, relative), 'utf8');
  } catch {
    return null;
  }
}

/** The index just past the `)` closing the call that starts at `start`. */
function callEnd(source, start) {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    const character = source[i];
    if (character === "'" || character === '"' || character === '`') {
      const quote = character;
      i++;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (character === '(') depth++;
    else if (character === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

const COLUMN_DECORATORS = new Set([
  'Column',
  'PrimaryColumn',
  'PrimaryGeneratedColumn',
  'CreateDateColumn',
  'UpdateDateColumn',
]);
const PRIMARY_DECORATORS = new Set(['PrimaryColumn', 'PrimaryGeneratedColumn']);
const RELATION_DECORATORS = new Set([
  'ManyToOne',
  'OneToMany',
  'OneToOne',
  'ManyToMany',
]);

// A property declaration, not a keyword that can follow a decorator: the
// class-level `@Entity` is followed by `export class Guild {`.
const KEYWORDS = new Set([
  'export',
  'import',
  'class',
  'interface',
  'type',
  'enum',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'default',
  'const',
  'let',
  'var',
  'async',
  'await',
  'new',
  'throw',
  'try',
  'catch',
  'finally',
  'function',
  'extends',
  'implements',
  'declare',
]);

/**
 * Every decorator call in a class body with the property it decorates: the
 * decorators stack up (`@ManyToOne` then `@JoinColumn` before `guild: Guild`)
 * and belong to the first declaration after them.
 */
function declarationsOf(source) {
  const found = [];
  const scan = /@([A-Za-z][A-Za-z0-9_]*)\(/g;
  let decorators = [];
  let match;
  while ((match = scan.exec(source)) !== null) {
    const open = match.index + match[0].length - 1;
    const end = callEnd(source, open);
    if (end < 0) break;
    decorators.push({ name: match[1], args: source.slice(open + 1, end - 1) });
    scan.lastIndex = end;

    const after = source.slice(end);
    const property = after.match(
      /^\s*(?:\/\/[^\n]*\n\s*)*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^;\n]+)/,
    );
    if (property !== null && !KEYWORDS.has(property[1])) {
      found.push({
        decorators,
        property: property[1],
        type: property[2].trim(),
      });
      decorators = [];
    }
  }
  return found;
}

/** An option's raw value, as it is written in the decorator. */
function field(args, name) {
  const found = args.match(new RegExp(`\\b${name}:\\s*([^,\\n}]+)`));
  return found === null ? null : found[1].trim();
}

/** An option's value when it is a quoted string, else null. */
function stringField(args, name) {
  const value = field(args, name);
  if (value === null) return null;
  const quoted = value.match(/^'([^']*)'$/);
  return quoted === null ? null : quoted[1];
}

/** One column, from the decorator that declares it and the property after it. */
function columnOf(decorator, declaration) {
  const declared = stringField(decorator.args, 'type');
  const length = field(decorator.args, 'length');
  const nullable = field(decorator.args, 'nullable');
  return {
    // The name the table has in the database, which is the label that reads
    // as the schema: `guild_id`, not the `guildId` it is bound to in code.
    name: stringField(decorator.args, 'name') ?? declaration.property,
    // The type the source declares, falling back to the property's own
    // annotation where the decorator carries none (`@CreateDateColumn()`).
    type: declared ?? declaration.type,
    ...(declared !== null && length !== null
      ? { databaseType: `${declared}(${length})` }
      : {}),
    nullable:
      nullable === null
        ? field(decorator.args, 'default') === 'null'
        : nullable === 'true',
    primaryKey:
      PRIMARY_DECORATORS.has(decorator.name) ||
      field(decorator.args, 'primary') === 'true',
  };
}

/** One entity file: its table, columns and the foreign keys it declares. */
function entityFileOf(file) {
  const source = read(file);
  if (source === null) return null;

  const marker = source.match(/@Entity\(/);
  if (marker === null) return null;
  const end = callEnd(source, marker.index + marker[0].length - 1);
  if (end < 0) return null;
  const declaration = source.slice(end).match(/^\s*export class\s+(\w+)/);
  if (declaration === null) return null;
  const className = declaration[1];
  const args = source.slice(marker.index + marker[0].length, end - 1);
  const named = stringField(args, 'name');
  const quoted = args.match(/^'([^']*)'$/);

  const columns = [];
  const relations = [];
  for (const entry of declarationsOf(source)) {
    const names = entry.decorators.map((decorator) => decorator.name);
    const column = entry.decorators.find((decorator) =>
      COLUMN_DECORATORS.has(decorator.name),
    );
    if (
      column !== undefined &&
      !names.some((name) => RELATION_DECORATORS.has(name))
    ) {
      columns.push(columnOf(column, entry));
      continue;
    }
    // Only the owning side of a relation carries the foreign key; the inverse
    // (`@OneToMany` on Guild) names no columns, so it adds no relationship.
    const relation = entry.decorators.find(
      (decorator) =>
        decorator.name === 'ManyToOne' || decorator.name === 'OneToOne',
    );
    if (relation === undefined) continue;
    const join = entry.decorators.find(
      (decorator) => decorator.name === 'JoinColumn',
    );
    if (relation.name === 'OneToOne' && !join) continue;
    const target = relation.args.match(
      /=>\s*(?:[A-Za-z_$][A-Za-z0-9_$]*\.)?([A-Za-z_$][A-Za-z0-9_$]*)/,
    );
    const onDelete = relation.args.match(/onDelete:\s*'([^']*)'/);
    relations.push({
      property: entry.property,
      targetClass: target === null ? null : target[1],
      referencedColumn:
        join === undefined
          ? null
          : (stringField(join.args, 'referencedColumnName') ?? 'id'),
      joinColumn: join === undefined ? null : stringField(join.args, 'name'),
      onDelete: onDelete === null ? null : onDelete[1],
    });
  }

  return {
    file,
    className,
    // TypeORM's table name is the option when there is one, else the class.
    table: named ?? (quoted === null ? className : quoted[1]),
    columns,
    relations,
  };
}

const parsed = absent ? [] : entityFiles.map(entityFileOf).filter(Boolean);

// Registration: the barrel and the `entities` array, by class name. An entity
// in one but not the other is the "registered twice" hazard made visible.
const classesByFile = new Map(parsed.map((entry) => [entry.file, entry]));
const barrel = new Set();
const barrelSource = read(BARREL);
if (barrelSource !== null) {
  // The extension is `.js` since the ESM migration and was bare before it —
  // the specifier names the compiled file either way.
  for (const match of barrelSource.matchAll(
    /export \* from '\.\/([\w-]+)\.entity(?:\.js)?'/g,
  )) {
    const entry = classesByFile.get(
      `src/database/entities/${match[1]}.entity.ts`,
    );
    if (entry !== undefined) barrel.add(entry.className);
  }
}

// The `entities` array: in `data-source-options.ts` today, in
// `database.module.ts` before the migrations commit. Whichever file lists a
// class is the evidence for it.
const listed = new Map();
function collectList(relative, pattern) {
  const source = read(relative);
  if (source === null) return;
  for (const match of source.matchAll(pattern)) {
    for (const name of match[1].split(',')) {
      const trimmed = name.trim();
      if (trimmed !== '') listed.set(trimmed, relative);
    }
  }
}
collectList(OPTIONS, /export const entities = \[([^\]]*)\]/g);
collectList(MODULE, /\bentities: \[([^\]]*)\]/g);

function registrationOf(entry) {
  const inBarrel = barrel.has(entry.className);
  const inList = listed.has(entry.className);
  if (inBarrel && inList) return 'both';
  if (inBarrel) return 'barrel-only';
  if (inList) return 'entities-array-only';
  return 'neither';
}

const entities = {};
const relationships = [];
const seen = new Set();

function addEntity(id, entity) {
  if (seen.has(id)) return;
  seen.add(id);
  entities[id] = entity;
}

for (const entry of parsed) {
  const evidence = [{ kind: 'file', source: entry.file }];
  if (barrel.has(entry.className))
    evidence.push({ kind: 'file', source: BARREL });
  const listFile = listed.get(entry.className);
  if (listFile !== undefined) evidence.push({ kind: 'file', source: listFile });

  addEntity(`table:${entry.table}`, {
    kind: 'table',
    label: entry.table,
    // A table carries no data of its own: `entity` and `registered` live on
    // the registration tag below, where the renderer draws their changes.
    evidence,
  });

  const keys = [];
  for (const column of entry.columns) {
    const { name, ...data } = column;
    const id = `column:${entry.table}.${name}`;
    addEntity(id, {
      kind: 'column',
      label: name,
      data,
      evidence: [{ kind: 'file', source: entry.file }],
    });
    // Containment: the renderer finds a table's columns only along a
    // table → column relationship, so without this the columns of a changed
    // table are never drawn at all.
    relationships.push({
      id: `contains:${entry.table}.${name}`,
      kind: 'contains',
      from: `table:${entry.table}`,
      to: id,
    });
    if (column.primaryKey) keys.push(name);
  }

  // One key entity per table: `subscription` keys on three columns, and a
  // composite key is one fact, not three.
  if (keys.length > 0) {
    const id = `primary-key:${entry.table}`;
    addEntity(id, {
      kind: 'primary-key',
      label: 'PRIMARY KEY',
      data: { table: entry.table, columns: keys },
      evidence: [{ kind: 'file', source: entry.file }],
    });
    relationships.push({
      id: `contains:${entry.table}#primary-key`,
      kind: 'contains',
      from: `table:${entry.table}`,
      to: id,
    });
  }
}

// Registration — the "registered twice" hazard — is one tag rather than a
// field of each table: the database renderer draws a table's own data
// changes nowhere, but a tag's changed fields it shows, old value struck
// through and new one beside it. One field per table: its class and where
// its registration stands.
if (parsed.length > 0) {
  const registrationFiles = [
    ...(barrelSource === null ? [] : [BARREL]),
    ...new Set(listed.values()),
  ];
  addEntity('registration', {
    kind: 'registration',
    label: 'Entity registration',
    data: Object.fromEntries(
      parsed.map((entry) => [
        entry.table,
        `${entry.className}: ${registrationOf(entry)}`,
      ]),
    ),
    evidence: registrationFiles.map((source) => ({ kind: 'file', source })),
  });
}

// Foreign keys, from the dependent table to the one it references — the
// direction the constraint itself runs.
const byClass = new Map(parsed.map((entry) => [entry.className, entry]));
for (const entry of parsed) {
  for (const relation of entry.relations) {
    const target =
      relation.targetClass === null
        ? undefined
        : byClass.get(relation.targetClass);
    // Both ends must exist: a target outside this revision's entities (or a
    // lazy `import type` to a file that is gone) draws no line.
    if (target === undefined) continue;
    const principal = relation.referencedColumn ?? 'id';
    const column =
      relation.joinColumn ??
      `${relation.property}${principal[0].toUpperCase()}${principal.slice(1)}`;
    const id = `foreign-key:${entry.table}.${column}->${target.table}`;
    if (seen.has(id)) continue;
    seen.add(id);
    relationships.push({
      id,
      kind: 'foreign-key',
      from: `table:${entry.table}`,
      to: `table:${target.table}`,
      data: {
        columns: [column],
        principalColumns: [principal],
        ...(relation.onDelete === null ? {} : { onDelete: relation.onDelete }),
      },
    });
  }
}

// An absent subject reports an empty document; the SDK adds `presence:
// 'absent'` from the check above. The schema is the one the `database`
// renderer presents: without it the extraction defaults to `graph/v0` and
// the host falls back to drawing these as a flat row of boxes.
result(
  absent
    ? { schema: 'database/v0', entities: {}, relationships: [] }
    : { schema: 'database/v0', entities, relationships },
);
