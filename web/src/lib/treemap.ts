// Squarified treemap: blocks whose AREA is the amount, kept as close to square as
// possible so they can be compared and labelled. Pure geometry, no drawing.
export type Box = { x: number; y: number; w: number; h: number };

/** One box per value, in the same order. Values must be positive, biggest first. */
export function treemap(values: number[], area: Box): Box[] {
  const total = values.reduce((s, v) => s + v, 0);
  if (total <= 0) return values.map(() => ({ ...area, w: 0, h: 0 }));
  const unit = (area.w * area.h) / total;
  const out: Box[] = [];
  let free = { ...area };
  let i = 0;
  while (i < values.length) {
    const side = Math.min(free.w, free.h);
    // Grow the strip while its worst block gets squarer.
    let n = 1;
    const worst = (count: number) => {
      const part = values.slice(i, i + count).map((v) => v * unit);
      const depth = part.reduce((s, a) => s + a, 0) / side;
      return Math.max(...part.map((a) => Math.max(depth / (a / depth), a / depth / depth)));
    };
    while (i + n < values.length && worst(n + 1) <= worst(n)) n++;
    const part = values.slice(i, i + n).map((v) => v * unit);
    const depth = part.reduce((s, a) => s + a, 0) / side;
    let at = 0;
    for (const a of part) {
      const len = a / depth;
      out.push(
        free.w >= free.h
          ? { x: free.x, y: free.y + at, w: depth, h: len }
          : { x: free.x + at, y: free.y, w: len, h: depth }
      );
      at += len;
    }
    free =
      free.w >= free.h
        ? { x: free.x + depth, y: free.y, w: free.w - depth, h: free.h }
        : { x: free.x, y: free.y + depth, w: free.w, h: free.h - depth };
    i += n;
  }
  return out;
}
