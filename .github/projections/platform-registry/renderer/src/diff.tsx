import { useMemo } from 'react';
import { diffModel, isChanged } from '@githubnext/projections-sdk/kit';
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
  ValueChange,
} from '@githubnext/projections-sdk/kit/react';
import type { DiffRelationship } from '@githubnext/projections-sdk/kit';
import type { RendererProps } from '@githubnext/projections-sdk/kit/react';
import { dataValueOf } from './data.js';
import {
  formatData,
  groupBySection,
  kindWordOf,
  titleFontOf,
  valueFontOf,
} from './sections.js';

/**
 * Diff mode, the view a comparison opens in: one static picture of the union
 * of both revisions, laid out once as the flow the system runs — the
 * registration list registers the platforms, each platform provides its
 * components and wires its runtime, the scheduler drives the registry that
 * aggregates those runtimes into broadcasts, six files derive their
 * platforms from the list — with every change marked where it is.
 *
 * - `diffModel(model)` gives every entity of either revision once (`entity`
 *   is After's version, or Before's for a removed one; `fields` lists what
 *   changed) and every relationship (one rewired between other entities is two
 *   parts: its old one removed, its new one added).
 * - `EntityCard` and `RelationshipItem` with `mark={change}` fill and edge
 *   the item in its change's hue (the kit's `changeMark`), strike a removed
 *   one's name through, and say the change in words too (the card's footer,
 *   `changeText` for assistive technology), never by color alone, in space
 *   that is always reserved.
 * - Marks follow `props.emphasis(row)`, so the host's highlighting off draws
 *   the union plain.
 * - Each relationship is drawn once, on its source card's
 *   `RelationshipList`, with the relationship's ID in `data-entity-id`, so
 *   selection and the checks see it.
 * - The host's summary bar counts each kind and its changes along the bottom
 *   (see `nouns` and `facts` in view.tsx's `options`), so the view draws no
 *   summary line.
 */
export function DiffView(props: RendererProps) {
  const { model, selectedId, onSelect } = props;
  const diff = useMemo(() => diffModel(model), [model]);

  // The union laid out once, in flow order (sections.ts), stable across revisions.
  const sections = useMemo(
    () => groupBySection(diff.entities, (item) => item.entity.kind),
    [diff],
  );

  // Each card lists its outgoing relationships, from either revision.
  const outgoing = useMemo(() => {
    const links = new Map<string, DiffRelationship[]>();
    for (const part of diff.relationships)
      links.set(part.from, [...(links.get(part.from) ?? []), part]);
    return links;
  }, [diff]);

  // An unchanged card a changed relationship starts or ends at joins that
  // change: it is read with it, though its own look doesn't change.
  const joined = useMemo(() => {
    const ends = new Set<string>();
    for (const part of diff.relationships) {
      if (part.change === 'unchanged') continue;
      ends.add(part.from);
      ends.add(part.to);
    }
    return ends;
  }, [diff]);

  if (!diff.entities.length)
    return <EmptyDomain>Neither revision has entities.</EmptyDomain>;
  return (
    <ContentView>
      {sections.map(({ section, items }) => (
        <Group key={section.key} title={section.title}>
          <CardGrid>
            {items.map((item) => {
              const emphasis = isChanged(item.row)
                ? props.emphasis(item.row)
                : 0;
              // The entity's own label, apart from its `data` fields, which may have a field named `label` too.
              const label = item.fields.find(
                (field) => field.source === 'entity' && field.key === 'label',
              );
              const changed = new Map(
                item.fields
                  .filter((field) => field.source === 'data')
                  .map((field) => [field.key, field]),
              );
              // The drawn version's fields, and any field only the other version had.
              const keys = [
                ...new Set([
                  ...Object.keys(item.entity.data ?? {}),
                  ...changed.keys(),
                ]),
              ].sort();
              const links = outgoing.get(item.id) ?? [];
              const kind = item.entity.kind;
              const joins = item.change === 'unchanged' && joined.has(item.id);
              return (
                <EntityCard
                  key={item.id}
                  id={item.id}
                  label={
                    label ? (
                      <ValueChange
                        layout="inline"
                        font={titleFontOf(kind)}
                        before={formatData(label.before)}
                        after={formatData(label.after)}
                      />
                    ) : (
                      item.entity.label
                    )
                  }
                  titleFont={titleFontOf(kind)}
                  kind={kindWordOf(section, kind)}
                  identifier={item.entity.id}
                  selected={selectedId === item.id}
                  onSelect={onSelect}
                  change={item.row}
                  emphasis={emphasis}
                  mark={item.change}
                  {...(joins ? { joinsChanges: true } : {})}
                >
                  {links.length > 0 && (
                    <RelationshipList>
                      {links.map((part) => {
                        const target = diff.entity(part.to)?.entity;
                        const targetLabel = target ? target.label : part.to;
                        // The target's own font: a path or class name stays code, a display name stays words.
                        const targetIsCode = target
                          ? titleFontOf(target.kind) === 'code'
                          : true;
                        return (
                          <RelationshipItem
                            key={part.key}
                            id={part.id}
                            selected={selectedId === part.id}
                            onSelect={onSelect}
                            mark={part.change}
                            emphasis={
                              isChanged(part.row) ? props.emphasis(part.row) : 0
                            }
                            {...(part.change !== 'unchanged'
                              ? { changeText: part.change }
                              : {})}
                          >
                            <Identifier>{part.relationship.kind}</Identifier> →{' '}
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
                  {keys.length > 0 && (
                    <Fields>
                      {keys.map((key) => {
                        const field = changed.get(key);
                        const font = valueFontOf(key);
                        return (
                          <Field key={key} name={key} font={font}>
                            {field ? (
                              <ValueChange
                                variant="text"
                                font={font}
                                before={formatData(field.before)}
                                after={formatData(field.after)}
                              />
                            ) : (
                              dataValueOf(item.entity.data?.[key])
                            )}
                          </Field>
                        );
                      })}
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
