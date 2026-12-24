import { formatValue } from '@githubnext/projections-sdk/kit';
import type { TextFont } from '@githubnext/projections-sdk/kit/react';

/**
 * The picture this projection draws, as sections in the order the system
 * runs: the registration list (`src/gamesources/index.ts`) registers the
 * platforms; each platform provides its api/mapper/repository triple and
 * wires its GenericPlatform runtime; the scheduler drives the registry that
 * aggregates those runtimes into broadcasts; six source files derive their
 * platforms from the list. Every entity lands in exactly one section, so
 * both revisions of a comparison lay out the same way, and a change reads
 * as a step of that flow rather than a bucket of kinds.
 *
 * No section takes a subject icon: the SDK's vocabulary has no subject for
 * a games source, a component triple or a derived module, and a view gives
 * its groups an icon or none.
 */
export interface Section {
  /** The section's stable key, also its React key. */
  key: string;
  /** The group's title, in the codebase's own words. */
  title: string;
  /** The extraction kinds the section holds. */
  kinds: readonly string[];
  /** Where a card sits: lower first, ties broken by ID, so the order never depends on the revision. */
  rank?: (id: string, kind: string) => number;
}

/** The machinery section's own flow: scheduler drives registry, registry aggregates runtimes, runtimes send. */
const MACHINERY_ORDER: Record<string, number> = {
  driver: 0,
  registry: 1,
  runtime: 2,
  service: 3,
};

/** The sections of the picture, in flow order. */
export const SECTIONS: readonly Section[] = [
  { key: 'list', title: 'Registration list', kinds: ['list'] },
  { key: 'platforms', title: 'Platforms', kinds: ['platform'] },
  { key: 'components', title: 'Components', kinds: ['component'] },
  {
    key: 'machinery',
    title: 'Broadcast machinery',
    kinds: ['driver', 'registry', 'runtime', 'service'],
    rank: (_id, kind) => MACHINERY_ORDER[kind] ?? 99,
  },
  { key: 'consumers', title: 'Derived consumers', kinds: ['consumer'] },
];

/** The section an entity of `kind` belongs to; a kind outside the picture gets a section of its own, last. */
export function sectionOf(kind: string): Section {
  return (
    SECTIONS.find((section) => section.kinds.includes(kind)) ?? {
      key: kind || 'other',
      title: kind || 'Other',
      kinds: [kind],
    }
  );
}

/** One section of the picture with its items. */
export interface Sectioned<T> {
  section: Section;
  items: T[];
}

/**
 * Groups items into the picture's sections, in flow order, each section's
 * items ordered by `rank` then by ID: a revision that adds an item never
 * moves the ones around it, so the diff, both held panes and every animated
 * frame share one layout.
 */
export function groupBySection<T extends { id: string }>(
  items: readonly T[],
  kindOf: (item: T) => string,
): Sectioned<T>[] {
  const groups = new Map<string, Sectioned<T>>();
  for (const item of items) {
    const section = sectionOf(kindOf(item));
    const group = groups.get(section.key);
    if (group) group.items.push(item);
    else groups.set(section.key, { section, items: [item] });
  }
  const known = SECTIONS.map((section) => section.key);
  const keys = [
    ...known,
    ...[...groups.keys()].filter((key) => !known.includes(key)).sort(),
  ];
  return keys
    .map((key) => groups.get(key))
    .filter((group): group is Sectioned<T> => group !== undefined)
    .map((group) => ({
      ...group,
      items: [...group.items].sort((a, b) => {
        const byRank =
          (group.section.rank?.(a.id, kindOf(a)) ?? 0) -
          (group.section.rank?.(b.id, kindOf(b)) ?? 0);
        if (byRank !== 0) return byRank;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      }),
    }));
}

/**
 * A label's font: the platforms' display names ("Epic Games") are words;
 * every other label this extractor writes is an identifier or a path
 * (`gameSources`, `EpicApi`, `modules/admin/admin.commands`), which a
 * person would search for, so it belongs in the monospace font.
 */
export function titleFontOf(kind: string): TextFont {
  return kind === 'platform' ? 'text' : 'code';
}

/**
 * A card's kind word, when its section holds several kinds — the
 * section's title ("Broadcast machinery") can't say each card's, so the
 * card does, beside no icon (none fits).
 */
export function kindWordOf(section: Section, kind: string): string | undefined {
  if (section.kinds.length < 2 || !kind) return undefined;
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/**
 * A data value's font: `message` is the announcement sentence a platform
 * broadcasts — prose, in the UI font; every other field this extractor
 * writes is a key, a path, a cron expression or an export name, which is
 * code.
 */
export function valueFontOf(key: string): TextFont {
  return key === 'message' ? 'text' : 'code';
}

/**
 * A data value as one line that reads as what it is: strings verbatim,
 * arrays as their items, objects as `key value` pairs — so `derives` reads
 * as the exports a file imports and `crons` as the schedules the scheduler
 * declares, instead of JSON that breaks inside a quoted key. `undefined`
 * stays `undefined` (only one side of a comparison has the field, and
 * `ValueChange` shows that as the field arriving), and everything else —
 * numbers, booleans, null — is the kit's own `formatValue`.
 */
export function formatData(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value.map(formatData).join(', ');
  if (value !== null && typeof value === 'object') {
    return Object.entries(value)
      .map(([key, item]) => `${key} ${formatData(item) ?? ''}`)
      .join(' · ');
  }
  return formatValue(value);
}
