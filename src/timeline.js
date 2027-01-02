export function parseDate(val) {
  if (!val) return null;
  if (typeof val === "number" && val > 999 && val < 3000) {
    // Unquoted year in YAML, e.g. 2023
    return new Date(val, 0, 1);
  }
  if (typeof val === "string") {
    const parts = val.trim().split("-");
    if (parts.length === 1 && /^\d{4}$/.test(parts[0])) {
      // Quoted year in YAML, e.g. "2023"
      return new Date(Number(parts[0]), 0, 1);
    }
    if (
      parts.length === 2 &&
      /^\d{4}$/.test(parts[0]) &&
      /^\d{1,2}$/.test(parts[1])
    ) {
      // Quoted year-month in YAML, e.g. "2023-07"
      return new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
    }
    if (
      parts.length === 3 &&
      /^\d{4}$/.test(parts[0]) &&
      /^\d{1,2}$/.test(parts[1]) &&
      /^\d{1,2}$/.test(parts[2])
    ) {
      // Full date in YAML, e.g. 2023-08-01. the yaml package loads it as a string
      // (YAML 1.2 core schema), so build a local date rather than UTC.
      return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    }
  }
  // Debug log for unsupported formats
  console.warn("[parseDate] Unsupported date format or value:", val);
  return null;
}

export function formatDate(date) {
  if (!date) return "";
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  return m === 1 ? `${y}` : `${y}-${String(m).padStart(2, "0")}`;
}
// Read the optional top-level `links` list: pairs of topic names. Returns each
// usable pair as two topic objects, the earlier-starting one first. `skipped`
// holds the position and reason of each unusable one.
export function parseLinks(raw, topics) {
  const links = [];
  const problems = [];
  const skipped = [];
  if (raw == null) return { links, problems, skipped };
  if (!Array.isArray(raw))
    return { links, problems: ["Links: not a list, ignored."], skipped };
  const byName = new Map();
  for (const t of topics) {
    const name = String(t.name);
    byName.set(name, [...(byName.get(name) ?? []), t]);
  }
  const seen = new Map();
  raw.forEach((pair, i) => {
    const skip = (why) => {
      skipped.push({ index: i, why });
      problems.push(`Link #${i + 1}: ${why}, skipped.`);
    };
    if (!Array.isArray(pair) || pair.length !== 2)
      return skip("not a pair of names");
    const [first, second] = pair.map((n) => byName.get(String(n)) ?? []);
    const bad = [first, second].findIndex((found) => found.length !== 1);
    if (bad !== -1) {
      const found = [first, second][bad];
      const name = JSON.stringify(String(pair[bad]));
      return skip(
        found.length ? `several topics are named ${name}` : `no drawable topic named ${name}`
      );
    }
    let a = first[0];
    let b = second[0];
    if (a === b) return skip("links a topic to itself");
    if (b.startDate < a.startDate) [a, b] = [b, a];
    if (seen.get(a)?.has(b) || seen.get(b)?.has(a)) return;
    seen.set(a, (seen.get(a) ?? new Set()).add(b));
    links.push([a, b]);
  });
  return { links, problems, skipped };
}

// Groups of topics joined by links, each in start order. Unlinked topics are
// groups of one.
export function linkedGroups(topics, links) {
  const neighbours = new Map(topics.map((t) => [t, []]));
  for (const [a, b] of links) {
    neighbours.get(a).push(b);
    neighbours.get(b).push(a);
  }
  const seen = new Set();
  const groups = [];
  for (const topic of [...topics].sort((a, b) => a.startDate - b.startDate)) {
    if (seen.has(topic)) continue;
    const group = [topic];
    seen.add(topic);
    for (let i = 0; i < group.length; i++)
      for (const next of neighbours.get(group[i]))
        if (!seen.has(next)) {
          seen.add(next);
          group.push(next);
        }
    groups.push(group.sort((a, b) => a.startDate - b.startDate));
  }
  return { groups, neighbours };
}

const overlaps = (a, b) => !(a.endDate <= b.startDate || a.startDate >= b.endDate);
const fits = (rows, topic, lvl) => !rows.get(lvl)?.some((t) => overlaps(t, topic));
const addTo = (rows, topic, lvl) => rows.set(lvl, [...(rows.get(lvl) ?? []), topic]);
const extent = (rows) => [Math.min(...rows.keys()), Math.max(...rows.keys())];

// Shorten a group's links by simulated annealing, starting from the rows in
// `at`. A move sends one topic to another row, and whatever then collides swaps
// back the other way, so no two bars ever overlap. Seeded, so the same topics
// always give the same layout; the start is kept unless something is shorter.
const STEPS_PER_TOPIC = 2000;
const [HOT, COLD] = [3, 0.05];

// Zooming and resizing lay out the same topics again, so results are remembered.
const remembered = new Map();

function shorten(at, neighbours) {
  const topics = [...at.keys()];
  const level = new Map(at);
  const lo = Math.min(...level.values());
  const height = Math.max(...level.values()) - lo + 1;
  if (height < 2) return at;
  const clashes = new Map(
    topics.map((t) => [t, topics.filter((u) => u !== t && overlaps(t, u))])
  );
  const index = new Map(topics.map((t, i) => [t, i]));
  const indices = (others) => others.map((u) => index.get(u));
  const key = JSON.stringify(
    topics.map((t) => [at.get(t), indices(neighbours.get(t)), indices(clashes.get(t))])
  );
  const known = remembered.get(key);
  if (known) return new Map(topics.map((t, i) => [t, known[i]]));

  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = (n) => Math.floor(random() * n);

  let cost = 0;
  for (const t of topics)
    for (const n of neighbours.get(t)) cost += Math.abs(level.get(t) - level.get(n)) / 2;
  let best = cost;
  let shortest = at;

  const steps = STEPS_PER_TOPIC * topics.length;
  for (let step = 0; step < steps; step++) {
    const topic = topics[pick(topics.length)];
    const from = level.get(topic);
    let to = lo + pick(height - 1);
    if (to >= from) to++;
    const other = (t) => (level.get(t) === from ? to : from);

    // Everything that has to move along, alternating between the two rows.
    const moved = new Set([topic]);
    for (const t of moved)
      for (const u of clashes.get(t)) if (level.get(u) === other(t)) moved.add(u);

    let change = 0;
    for (const t of moved)
      for (const n of neighbours.get(t)) {
        const before = Math.abs(level.get(t) - level.get(n));
        if (!moved.has(n)) change += Math.abs(other(t) - level.get(n)) - before;
        // Both ends moved, so this link is visited twice.
        else change += (Math.abs(other(t) - other(n)) - before) / 2;
      }

    const temperature = HOT * (COLD / HOT) ** (step / steps);
    if (change > 0 && random() >= Math.exp(-change / temperature)) continue;
    for (const [t, row] of [...moved].map((t) => [t, other(t)])) level.set(t, row);
    cost += change;
    if (cost < best) {
      best = cost;
      shortest = new Map(level);
    }
  }
  if (remembered.size >= 100) remembered.clear();
  remembered.set(key, topics.map((t) => shortest.get(t)));
  return shortest;
}

// Rows for one linked group, in any numbering without empty rows. It starts
// greedily from the earliest topic in row 0: each next topic takes the free row
// closest to the topics it links to; ties go to the row nearest the middle, then
// to the side that has grown less. `shorten` then improves on that.
function layoutGroup([first, ...todo], neighbours) {
  const rows = new Map([[0, [first]]]);
  const at = new Map([[first, 0]]);
  while (todo.length) {
    const i = todo.findIndex((t) => neighbours.get(t).some((n) => at.has(n)));
    const [topic] = todo.splice(i, 1);
    const near = neighbours.get(topic).filter((n) => at.has(n));
    const distance = (lvl) => near.reduce((sum, n) => sum + Math.abs(lvl - at.get(n)), 0);
    const [lo, hi] = extent(rows);
    const side = hi <= -lo ? 1 : -1;
    const [best] = Array.from({ length: hi - lo + 3 }, (_, k) => lo - 1 + k)
      .filter((lvl) => fits(rows, topic, lvl))
      .sort(
        (a, b) =>
          distance(a) - distance(b) || Math.abs(a) - Math.abs(b) || (b - a) * side
      );
    addTo(rows, topic, best);
    at.set(topic, best);
  }

  const shortest = shorten(at, neighbours);
  // Moving topics can empty a row; close it up.
  const used = [...new Set(shortest.values())].sort((a, b) => a - b);
  const compact = new Map();
  for (const [topic, lvl] of shortest) addTo(compact, topic, used.indexOf(lvl));
  return compact;
}

// Give every topic a row (`level`, 0 at the bottom). Without links each topic
// drops to the lowest free row ("gravity"). With links, the graph grows from the
// middle: each linked group gets its own band of rows, the largest in the
// centre and the others above and below it. Unlinked topics then fill the gaps,
// nearest the centre first.
export function assignLevels(topics, links = []) {
  topics.sort((a, b) => a.startDate - b.startDate);
  const { groups, neighbours } = linkedGroups(topics, links);
  const linked = groups
    .filter((g) => g.length > 1)
    .sort((a, b) => b.length - a.length);

  const rows = new Map();
  const place = (topic, lvl) => {
    addTo(rows, topic, lvl);
    topic.level = lvl;
  };
  // The first row beyond the graph on whichever side has grown less.
  const outside = () => {
    if (!rows.size) return 0;
    const [lo, hi] = extent(rows);
    return hi <= -lo ? hi + 1 : lo - 1;
  };

  for (const group of linked) {
    const band = layoutGroup(group, neighbours);
    const [low, high] = extent(band);
    const edge = outside();
    const shift = edge > 0 ? edge - low : edge < 0 ? edge - high : 0;
    for (const [lvl, members] of band)
      for (const topic of members) place(topic, lvl + shift);
  }

  const grouped = new Set(linked.flat());
  for (const topic of topics) {
    if (grouped.has(topic)) continue;
    if (!linked.length) {
      let lvl = 0;
      while (!fits(rows, topic, lvl)) lvl++;
      place(topic, lvl);
      continue;
    }
    const gaps = [...rows.keys()]
      .filter((lvl) => fits(rows, topic, lvl))
      .sort((a, b) => Math.abs(a) - Math.abs(b) || b - a);
    place(topic, gaps.length ? gaps[0] : outside());
  }

  const lowest = Math.min(0, ...rows.keys());
  for (const topic of topics) topic.level -= lowest;

  return topics.sort(
    (a, b) => b.level - a.level || a.startDate - b.startDate
  );
}
export function isToday(date, now = new Date()) {
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

const present = (v) => v != null && v !== "";

// Parse raw YAML topics into drawable ones plus a list of human-readable
// problems for the rest. An absent `end` means "now"; only present-but-
// unparsable values are reported. Every topic keeps its position in `raw` as
// `index`; `skipped` holds the position and reason of each undrawable one.
export function validateTopics(raw, now = new Date()) {
  const topics = [];
  const problems = [];
  const skipped = [];
  raw.forEach((t, i) => {
    const label = present(t?.name) ? `"${t.name}"` : `#${i + 1}`;
    const issues = [];
    const skip = (why) => {
      skipped.push({ index: i, why });
      problems.push(`Topic ${label}: ${why}, skipped.`);
    };
    if (t === null || typeof t !== "object") return skip("not a mapping");
    if (!present(t.name)) issues.push("missing name");
    const startDate = parseDate(t.start);
    if (!present(t.start)) issues.push("missing start");
    else if (!startDate) issues.push(`unsupported start ${JSON.stringify(t.start)}`);
    const endDate = present(t.end) ? parseDate(t.end) : now;
    if (!endDate) issues.push(`unsupported end ${JSON.stringify(t.end)}`);
    if (startDate && endDate && endDate < startDate)
      issues.push("end is before start");
    if (issues.length) skip(issues.join(", "));
    else topics.push({ ...t, index: i, startDate, endDate });
  });
  return { topics, problems, skipped };
}

// Widen a zero-length span to one year so positions never divide by zero.
export function padSpan(minDate, maxDate) {
  const yearAfter = new Date(minDate);
  yearAfter.setFullYear(yearAfter.getFullYear() + 1);
  return maxDate < yearAfter ? yearAfter : maxDate;
}
