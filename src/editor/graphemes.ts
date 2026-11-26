/** Visible-character boundaries expressed as UTF-16 offsets (the engine's position contract). */
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const cache = new Map<string, readonly number[]>();
const MAX_CACHE_UNITS = 100_000;
let cachedUnits = 0;

/** ASCII lines need no segmentation; keep typing and large source files cheap. */
export function hasSimpleColumns(text: string): boolean {
  return /^[\t\x20-\x7E]*$/.test(text);
}

export function graphemeBoundaries(text: string): readonly number[] {
  const cached = cache.get(text);
  if (cached) return cached;
  const boundaries = [0];
  if (hasSimpleColumns(text)) {
    for (let i = 1; i <= text.length; i++) boundaries.push(i);
  } else {
    for (const part of segmenter.segment(text)) boundaries.push(part.index + part.segment.length);
  }
  // Bound retained document text and boundary arrays, including unusually long lines.
  if (text.length <= MAX_CACHE_UNITS) {
    while (cache.size >= 128 || cachedUnits + text.length > MAX_CACHE_UNITS) {
      const oldest = cache.keys().next().value!;
      cachedUnits -= oldest.length;
      cache.delete(oldest);
    }
    cache.set(text, boundaries);
    cachedUnits += text.length;
  }
  return boundaries;
}

/** Index of the first boundary at or after column. */
function boundaryIndex(boundaries: readonly number[], column: number): number {
  let low = 0, high = boundaries.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (boundaries[mid] < column) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function snapGrapheme(text: string, column: number, bias: "before" | "after" | "nearest" = "nearest"): number {
  const col = Math.max(0, Math.min(column, text.length));
  if (hasSimpleColumns(text)) return col;
  const boundaries = graphemeBoundaries(text);
  const index = boundaryIndex(boundaries, col);
  const after = boundaries[index];
  if (after === col || index === 0) return after;
  const before = boundaries[index - 1];
  if (bias === "before") return before;
  if (bias === "after") return after;
  return col - before < after - col ? before : after;
}

export function previousGrapheme(text: string, column: number): number {
  if (hasSimpleColumns(text)) return Math.max(0, Math.min(text.length, column - 1));
  const boundaries = graphemeBoundaries(text);
  return boundaries[Math.max(0, boundaryIndex(boundaries, column) - 1)];
}

export function nextGrapheme(text: string, column: number): number {
  if (hasSimpleColumns(text)) return Math.max(0, Math.min(text.length, column + 1));
  const boundaries = graphemeBoundaries(text);
  const index = boundaryIndex(boundaries, column);
  return boundaries[Math.min(boundaries.length - 1, index + (boundaries[index] <= column ? 1 : 0))];
}

export function graphemeKind(value: string): "word" | "space" | "symbol" {
  return /^[\p{L}\p{N}\p{M}_]/u.test(value) ? "word" : /^\s/u.test(value) ? "space" : "symbol";
}
