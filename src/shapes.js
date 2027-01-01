// SVG path geometry for the hand-shaped bars and the link curves.

// A rounded bar outline with a slight waver, stable for a given `key`.
export function barPath(width, height, key) {
  let seed = 7;
  for (const c of key) seed = (seed * 31 + c.charCodeAt(0)) % 99991;
  const jitter = () => {
    seed = (seed * 75 + 74) % 65537;
    return (seed / 65537 - 0.5) * 2.6;
  };
  const r = Math.min(7, width / 2);
  const steps = Math.max(1, Math.round(width / 90));
  const top = [];
  const bottom = [];
  for (let i = 1; i < steps; i++) {
    const x = (width * i) / steps;
    top.push(`L${x} ${jitter() * 0.7}`);
    bottom.unshift(`L${x} ${height + jitter() * 0.7}`);
  }
  return [
    `M${r} 0`,
    ...top,
    `L${width - r} ${jitter() * 0.5}`,
    `Q${width + jitter()} ${jitter()} ${width} ${r}`,
    `L${width + jitter() * 0.6} ${height - r}`,
    `Q${width} ${height + jitter()} ${width - r} ${height}`,
    ...bottom,
    `L${r} ${height + jitter() * 0.5}`,
    `Q${jitter()} ${height} 0 ${height - r}`,
    `L${jitter() * 0.6} ${r}`,
    `Q0 ${jitter()} ${r} 0Z`,
  ].join("");
}

// One cubic Bézier between two bars. A bar is { x, y, width, height, level }
// in screen coordinates; `a` starts no later than `b`.
export function linkPath(a, b) {
  const curve = (p0, p1, p2, p3) => `M${p0}C${p1} ${p2} ${p3}`;
  const overlap = b.x < a.x + a.width - 0.5;

  if (overlap) {
    // A near-vertical tie just after the later bar begins, but no further than
    // the middle of the stretch both bars cover.
    const shared = Math.min(a.x + a.width, b.x + b.width) - b.x;
    const x = b.x + Math.min(16, shared / 2);
    const up = b.level > a.level;
    const from = up ? a.y + 4 : a.y + a.height - 4;
    const to = up ? b.y + b.height - 4 : b.y + 4;
    const adjacent = Math.abs(a.level - b.level) === 1;
    const [bow1, bow2] = adjacent ? [5, 5] : [-14, 14];
    return curve(
      [x, from],
      [x + bow1, from + (to - from) * 0.35],
      [x + bow2, from + (to - from) * 0.65],
      [x, to]
    );
  }

  const x1 = a.x + a.width - Math.min(7, a.width / 2);
  const x2 = b.x + Math.min(7, b.width / 2);
  const y1 = a.y + a.height / 2;
  const y2 = b.y + b.height / 2;
  if (a.level === b.level) {
    const inset = (x2 - x1) * 0.3;
    return curve([x1, y1], [x1 + inset, y1 - 6], [x2 - inset, y2 - 6], [x2, y2]);
  }
  const reach = Math.max(14, (x2 - x1) / 2);
  return curve([x1, y1], [x1 + reach, y1], [x2 - reach, y2], [x2, y2]);
}
