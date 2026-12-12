import { useMemo } from 'react';
import {
  createStagedTimeline,
  current,
  isChanged,
} from '@githubnext/projections-sdk/kit';
import {
  CardGrid,
  ContentView,
  EmptyDomain,
  EntityCard,
  Field,
  Fields,
  Group,
  Identifier,
  RelationshipItem,
  RelationshipList,
} from '@githubnext/projections-sdk/kit/react';
import type {
  RendererProps,
  ViewOptions,
} from '@githubnext/projections-sdk/kit/react';
import type { Entity, SummaryFactItem } from '@githubnext/projections-sdk/kit';
import { dataValueOf } from './data.js';
import {
  groupBySection,
  kindWordOf,
  titleFontOf,
  valueFontOf,
} from './sections.js';
import { DiffView } from './diff.js';

/**
 * The platform-registry projection: how one central registration list
 * (`src/gamesources/index.ts`) wires every GameSource into the application.
 * The picture runs top to bottom as the system does — registration list,
 * platforms, their components, the broadcast machinery, the six derived
 * consumers — in every mode; `sections.ts` holds that order.
 *
 * A comparison opens in diff mode (`props.diff`), drawn by `DiffView` in
 * `diff.tsx`; this view draws extractions and the progress-driven modes,
 * side by side and animated, with the same cards.
 *
 * - `model` pairs every entity across a comparison (`row.before`,
 *   `row.after`); an extraction has identical sides.
 * - Time every change by its own comparison step: the staged timeline gives
 *   each row's presence and progress through its step, so nothing moves while
 *   the host holds between steps.
 * - `props.emphasis(row)` is 0 at both endpoints and before the row's step:
 *   draw change status only in proportion to it, in words (`ChangeFooter`), in
 *   space that is always reserved.
 * - Mark what draws a relationship with its ID in `data-entity-id`, like an
 *   entity, so selection works and the checks see it. A renderer that
 *   deliberately draws none declares `capabilities: {drawsRelationships:
 *   false}` in `vite.config.ts`.
 * - Relationships: `timeline.relationships(timeline.stages[k])` lists those
 *   present in a stage, resolved to entity rows; `timeline.at(progress)` names
 *   the two stages a frame lies between and how far (`mix`). Fade a
 *   relationship in or out by `mix` when only one of them has it.
 * - Put `data-entity-id` on every selectable element.
 * - Sans by default, monospace for code: what a person would type or search
 *   for (IDs, kinds, paths, routes, versions, expressions) goes in
 *   `Identifier` or `Code`, or a component's `font="code"` (`ValueChange`,
 *   `ValueList`, `Fact`, `RelationshipItem`; `subtitleFont` on `EntityCard`).
 *   Labels, descriptions and counts stay sans. `Fields` sets raw data keys and
 *   values as code; `font="text"` on a `Field` whose value is words.
 * - Draw no header: the host shows the projection's title and counts.
 * - Compose from the kit's components (`ContentView`, `Group`, `CardGrid`,
 *   `EntityCard`, `Fields`, `Stack`, `Inline`, `Text`) and their props, not
 *   CSS: they take every color, size and space from the host's theme, which
 *   the renderer checks (`npm test`) hold every renderer to. For an inline
 *   style they don't cover, use `token` (`token.space(2)`).
 */
export function View(props: RendererProps) {
  return props.diff ? <DiffView {...props} /> : <TimelineView {...props} />;
}

/**
 * What only this code can say, beyond the capabilities `vite.config.ts`
 * declares: the host's summary bar words each kind in the domain's own
 * words, and two facts the counts can't say — the exports six files derive
 * from the list, and the cron schedules the scheduler declares.
 */
export const options: ViewOptions = {
  // A comparison opens on the host's Changes scope, its changes and the items around them: in every mode, `model`
  // holds only those, so a small change isn't lost in a large system. The person switches to All for everything.
  // A list folds what the scope leaves out instead (`useFolds`, `Fold`).
  scope: { layout: 'subset' },
  // The state of a revision without the registration list yet, and of a comparison's Changes scope without changes
  // ("Registration list not added yet", "No registration list changes").
  subjectNoun: 'registration list',
  // The host draws a summary bar along the bottom: a count of each kind, with its changes in a comparison. The words
  // are this domain's: a `list` here is the registration list, a `driver` the scheduler.
  nouns: {
    list: { singular: 'registration list', plural: 'registration lists' },
    platform: { singular: 'platform', plural: 'platforms' },
    component: { singular: 'component', plural: 'components' },
    runtime: { singular: 'runtime', plural: 'runtimes' },
    registry: { singular: 'registry', plural: 'registries' },
    driver: { singular: 'driver', plural: 'drivers' },
    service: { singular: 'service', plural: 'services' },
    consumer: { singular: 'consumer', plural: 'consumers' },
  },
  facts: ({ model }) => factsOf(model),
};

/** The names a consumer derives, as extracted; anything else derives nothing. */
function derivesOf(entity: Entity | undefined): string[] {
  if (entity?.kind !== 'consumer') return [];
  const derives = entity.data?.derives;
  return Array.isArray(derives)
    ? derives.filter((name): name is string => typeof name === 'string')
    : [];
}

/** The cron keys a scheduler declares, as extracted; anything else schedules nothing. */
function cronsOf(entity: Entity | undefined): string[] {
  if (entity?.kind !== 'driver') return [];
  const crons = entity.data?.crons;
  return typeof crons === 'object' && crons !== null && !Array.isArray(crons)
    ? Object.keys(crons)
    : [];
}

/** How many of the values `to` gained from `to`'s counterpart set. */
function gained(from: ReadonlySet<string>, to: ReadonlySet<string>): number {
  return [...to].filter((value) => !from.has(value)).length;
}

/**
 * The findings no kind count says: what the six consumers actually derive
 * from the list (`gameSources`, `gameSourceNames`, `GamePlatformType`), and
 * which cron schedules the scheduler declares. Each counts what it is about
 * in After (the only side an extraction has), gains and loses the values the
 * other side had, and filters to the items it reads them from.
 */
function factsOf(model: RendererProps['model']): SummaryFactItem[] {
  const facts: SummaryFactItem[] = [];

  const consumers = model.entities.filter(
    (row) => (row.after ?? row.before)?.kind === 'consumer',
  );
  if (consumers.length > 0) {
    const before = new Set(consumers.flatMap((row) => derivesOf(row.before)));
    const after = new Set(consumers.flatMap((row) => derivesOf(row.after)));
    const added = gained(before, after);
    const removed = gained(after, before);
    facts.push({
      type: 'fact',
      id: 'derived-exports',
      count: after.size,
      noun: { singular: 'derived export', plural: 'derived exports' },
      ids: consumers.map((row) => row.id),
      description:
        'Distinct exports the consumers import from the registration list.',
      ...(added ? { added } : {}),
      ...(removed ? { removed } : {}),
    });
  }

  const schedulers = model.entities.filter(
    (row) => (row.after ?? row.before)?.kind === 'driver',
  );
  if (schedulers.length > 0) {
    const before = new Set(schedulers.flatMap((row) => cronsOf(row.before)));
    const after = new Set(schedulers.flatMap((row) => cronsOf(row.after)));
    const added = gained(before, after);
    const removed = gained(after, before);
    facts.push({
      type: 'fact',
      id: 'cron-schedules',
      count: after.size,
      noun: { singular: 'cron schedule', plural: 'cron schedules' },
      ids: schedulers.map((row) => row.id),
      description:
        'Cron schedules the scheduler declares for its sync and broadcast passes.',
      ...(added ? { added } : {}),
      ...(removed ? { removed } : {}),
    });
  }

  return facts;
}

/** Extractions, side by side and animated: the comparison played through its steps. */
function TimelineView(props: RendererProps) {
  const { model, schedule, progress, selectedId, onSelect } = props;
  const timeline = useMemo(
    () => createStagedTimeline(model, schedule),
    [model, schedule],
  );

  // Every row keeps its place for the whole comparison: removed cards fade out
  // and added cards fade in where they will stay, so nothing jumps.
  const groups = useMemo(
    () =>
      groupBySection(
        model.entities,
        (row) => (row.after ?? row.before)?.kind ?? '',
      ),
    [model],
  );

  // A changed entity is also emphasized from the step that changes one of its
  // relationships.
  const relationshipsOf = useMemo(() => {
    const links = new Map<string, typeof model.relationships>();
    for (const link of model.relationships) {
      if (!isChanged(link)) continue;
      const ends = [link.before?.from, link.before?.to].map(
        (id) => id && model.entityRow.before.get(id),
      );
      ends.push(
        ...[link.after?.from, link.after?.to].map(
          (id) => id && model.entityRow.after.get(id),
        ),
      );
      for (const id of new Set(ends))
        if (id) links.set(id, [...(links.get(id) ?? []), link]);
    }
    return links;
  }, [model]);

  // Each card lists its outgoing relationships. A frame lies between two
  // stages; a relationship in only one of them grows in or shrinks out by
  // `mix`, so it changes during its own step and nothing jumps.
  const { from, to, mix } = timeline.at(progress);
  const outgoing = useMemo(() => {
    const inStage = (index: number) => {
      const stage = timeline.stages[index];
      return stage ? timeline.relationships(stage) : [];
    };
    const before = inStage(from);
    const after = inStage(to);
    const ids = new Set(after.map((link) => link.row.id));
    const links = new Map<
      string,
      { link: (typeof after)[number]; presence: number }[]
    >();
    const add = (link: (typeof after)[number], presence: number) =>
      links.set(link.from, [
        ...(links.get(link.from) ?? []),
        { link, presence },
      ]);
    for (const link of before) add(link, ids.has(link.row.id) ? 1 : 1 - mix);
    const kept = new Set(before.map((link) => link.row.id));
    for (const link of after) if (!kept.has(link.row.id)) add(link, mix);
    return links;
  }, [timeline, from, to, mix]);
  const rowOf = useMemo(
    () => new Map(model.entities.map((row) => [row.id, row])),
    [model],
  );

  if (!model.entities.length)
    return <EmptyDomain>This extraction has no entities.</EmptyDomain>;
  return (
    // The host shows the title and counts, so the content starts at the top of the frame.
    <ContentView>
      {groups.map(({ section, items }) => (
        <Group key={section.key} title={section.title}>
          <CardGrid>
            {items.map((row) => {
              const entity = current(row, timeline.local(row.id, progress));
              const emphasis = isChanged(row)
                ? Math.max(
                    props.emphasis(row),
                    ...(relationshipsOf.get(row.id) ?? []).map((link) =>
                      props.emphasis(link),
                    ),
                  )
                : 0;
              const data = Object.entries(entity.data ?? {}).sort(([a], [b]) =>
                a < b ? -1 : a > b ? 1 : 0,
              );
              const links = outgoing.get(row.id) ?? [];
              const kind = entity.kind;
              return (
                <EntityCard
                  key={row.id}
                  id={row.id}
                  label={entity.label}
                  titleFont={titleFontOf(kind)}
                  kind={kindWordOf(section, kind)}
                  identifier={entity.id}
                  selected={selectedId === row.id}
                  onSelect={onSelect}
                  change={row}
                  emphasis={emphasis}
                  presence={timeline.presence(row.id, progress)}
                >
                  {links.length > 0 && (
                    <RelationshipList>
                      {links.map(({ link, presence }) => {
                        const target = rowOf.get(link.to);
                        const relationship = current(
                          link.row,
                          timeline.local(link.row.id, progress),
                        );
                        const targetEntity = target
                          ? current(target, timeline.local(target.id, progress))
                          : undefined;
                        const targetLabel = targetEntity
                          ? targetEntity.label
                          : link.to;
                        // The target's own font: a path or class name stays code, a display name stays words.
                        const targetIsCode = targetEntity
                          ? titleFontOf(targetEntity.kind) === 'code'
                          : true;
                        return (
                          <RelationshipItem
                            key={link.row.id}
                            id={link.row.id}
                            selected={selectedId === link.row.id}
                            onSelect={onSelect}
                            presence={presence}
                          >
                            <Identifier>{relationship.kind}</Identifier> →{' '}
                            {targetIsCode ? (
                              <Identifier>{targetLabel}</Identifier>
                            ) : (
                              targetLabel
                            )}
                          </RelationshipItem>
                        );
                      })}
                    </RelationshipList>
                  )}
                  {data.length > 0 && (
                    <Fields>
                      {data.map(([key, value]) => (
                        <Field key={key} name={key} font={valueFontOf(key)}>
                          {dataValueOf(value)}
                        </Field>
                      ))}
                    </Fields>
                  )}
                </EntityCard>
              );
            })}
          </CardGrid>
        </Group>
      ))}
    </ContentView>
  );
}
