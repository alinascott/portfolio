// A piecewise-linear ("broken") time scale. Each segment of years gets a
// fixed share of the width, so crowded periods are widened and long quiet
// stretches compressed. No years are hidden: the scale is continuous.

/** Layout configuration, not content. Shares must sum to 1. */
export const SEGMENTS = [
  { from: 1650, to: 1820, share: 0.13 },
  { from: 1820, to: 1875, share: 0.40 },
  { from: 1875, to: 1966, share: 0.12 },
  { from: 1966, to: 1975, share: 0.06 },
  { from: 1975, to: 1980, share: 0.19 },
  { from: 1980, to: 2030, share: 0.10 },
];

/** Periods offered as one-click zoom presets (the widened segments). */
export const ERAS = [
  { from: 1820, to: 1875, label: '1820–1875' },
  { from: 1966, to: 1980, label: '1966–1980' },
];

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100];

export function brokenScale(segments, [r0, r1]) {
  const total = r1 - r0;
  let acc = r0;
  const segs = segments.map((s) => {
    const px0 = acc;
    acc += s.share * total;
    return { ...s, px0, px1: acc, ppy: (acc - px0) / (s.to - s.from) };
  });
  const first = segs[0];
  const last = segs[segs.length - 1];

  function scale(year) {
    if (year <= first.from) return first.px0 + (year - first.from) * first.ppy;
    if (year >= last.to) return last.px1 + (year - last.to) * last.ppy;
    const s = segs.find((g) => year < g.to) || last;
    return s.px0 + (year - s.from) * s.ppy;
  }

  scale.invert = (px) => {
    const s = segs.find((g) => px < g.px1) || last;
    return s.from + (px - s.px0) / s.ppy;
  };

  scale.segments = segs;
  scale.domain = [first.from, last.to];
  scale.range = [r0, r1];

  /**
   * Tick years for a zoom factor k. Each segment picks the smallest step
   * that leaves at least `minPx` between labels at its own density.
   */
  scale.ticks = (k = 1, minPx = 56) => {
    const out = [];
    for (const s of segs) {
      const ppy = s.ppy * k;
      const step = STEPS.find((st) => st * ppy >= minPx) || 200;
      const startYr = Math.ceil(s.from / step) * step;
      for (let y = startYr; y < s.to; y += step) out.push(y);
    }
    // Always label segment boundaries so the break is legible.
    for (const s of segs) out.push(s.from);
    out.push(last.to);
    return [...new Set(out)].sort((a, b) => a - b);
  };

  return scale;
}
