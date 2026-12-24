import { BreakableText, Stack } from '@githubnext/projections-sdk/kit/react';
import { formatData } from './sections.js';

/**
 * A data value as a card draws it: an object as one `key value` line per
 * entry, anything else as the one line `formatData` writes — so the
 * scheduler's `crons` shows each schedule under the next instead of a run
 * that wraps inside a token, and `derives` reads as the exports a file
 * imports.
 *
 * Only the value draws here: `Field` already draws the field's own name in
 * the code font and gives the value its font, so a value in words
 * (`message`) and one in code (`crons`) each keep their own, and the lines
 * below take theirs from `Field` too.
 *
 * Every line goes through `BreakableText`, which breaks only where the
 * kit's `wrapText` does — after a space or one of `, . _ / - :`, before a
 * capital in a camelCase name — and cuts a segment too long for the card
 * with an ellipsis, so a path or `BROADCAST_ENABLED` never breaks inside
 * the word. A plain value passes on as the string it is, and it must be
 * the string itself rather than an element holding one: `Field` wraps the
 * children it is given, so only a direct string child gets that same
 * treatment.
 *
 * Called as `dataValueOf(value)`, not rendered as `<DataValue />`, for
 * that reason.
 */
export function dataValueOf(value: unknown) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value);
    if (entries.length > 0) {
      return (
        <Stack gap={1}>
          {entries.map(([key, item]) => (
            <BreakableText
              key={key}
              text={`${key} ${formatData(item) ?? ''}`}
            />
          ))}
        </Stack>
      );
    }
  }
  return formatData(value) ?? '';
}
