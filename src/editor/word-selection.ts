import { graphemeBoundaries, graphemeKind } from "./graphemes";

/** Word boundaries expressed in UTF-16 offsets, without splitting grapheme clusters. */
export function wordSelectionBounds(text: string, column: number) {
  const boundaries = graphemeBoundaries(text);
  const chars = boundaries.slice(1).map((end, index) => {
    const start = boundaries[index];
    return { value: text.slice(start, end), start, end };
  });
  if (!chars.length) return { start: 0, end: 0 };
  const at = Math.max(0, Math.min(column, text.length - 1));
  const index = chars.findIndex(c => c.end > at);
  const kind = graphemeKind;
  const category = kind(chars[index].value);
  let first = index, last = index;
  if (category !== "symbol") {
    while (first > 0 && kind(chars[first - 1].value) === category) first--;
    while (last + 1 < chars.length && kind(chars[last + 1].value) === category) last++;
  }
  return { start: chars[first].start, end: chars[last].end };
}
