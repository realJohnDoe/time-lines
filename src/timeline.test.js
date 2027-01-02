import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { parseDate, formatDate, assignLevels, isToday, validateTopics, padSpan, parseLinks } from "./timeline.js";
import { linkPath } from "./shapes.js";

const ymd = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];

test("parseDate handles years, months and days in local time", () => {
  assert.deepEqual(ymd(parseDate(2023)), [2023, 1, 1]);
  assert.deepEqual(ymd(parseDate("2023")), [2023, 1, 1]);
  assert.deepEqual(ymd(parseDate("2023-07")), [2023, 7, 1]);
  assert.deepEqual(ymd(parseDate("2023-7")), [2023, 7, 1]);
  assert.deepEqual(ymd(parseDate("2023-08-01")), [2023, 8, 1]);
  assert.deepEqual(ymd(parseDate("2023-08-15")), [2023, 8, 15]);
});

test("parseDate returns null for unsupported input", (t) => {
  t.mock.method(console, "warn", () => {});
  assert.equal(parseDate(undefined), null);
  assert.equal(parseDate("soon"), null);
  assert.equal(parseDate("2023-13-01-05"), null);
});

test("formatDate omits January's month", () => {
  assert.equal(formatDate(new Date(2023, 0, 1)), "2023");
  assert.equal(formatDate(new Date(2023, 6, 1)), "2023-07");
  assert.equal(formatDate(null), "");
});

const topic = (name, s, e) => ({ name, startDate: new Date(s, 0, 1), endDate: new Date(e, 0, 1) });
const levels = (ts) => Object.fromEntries(ts.map((t) => [t.name, t.level]));

test("assignLevels separates overlapping topics", () => {
  const ts = assignLevels([topic("a", 2000, 2010), topic("b", 2005, 2015)]);
  assert.deepEqual(levels(ts), { a: 0, b: 1 });
});

test("assignLevels lets touching topics share a level", () => {
  const ts = assignLevels([topic("a", 2000, 2010), topic("b", 2010, 2020)]);
  assert.deepEqual(levels(ts), { a: 0, b: 0 });
});

test("assignLevels stacks nested topics", () => {
  const ts = assignLevels([topic("outer", 2000, 2020), topic("inner", 2005, 2010)]);
  assert.deepEqual(levels(ts), { outer: 0, inner: 1 });
});

test("isToday compares against the given now", () => {
  const now = new Date(2024, 4, 10, 12);
  assert.equal(isToday(new Date(2024, 4, 10, 1), now), true);
  assert.equal(isToday(new Date(2024, 4, 11), now), false);
});

test("assignLevels orders rows top-down and each row chronologically", () => {
  const ts = assignLevels([
    topic("late", 2010, 2012),
    topic("outer", 2000, 2020),
    topic("early", 2001, 2003),
    topic("mid", 2005, 2007),
  ]);
  assert.deepEqual(ts.map((t) => t.name), ["early", "mid", "late", "outer"]);
});

test("validateTopics keeps valid topics and reports the rest", (t) => {
  t.mock.method(console, "warn", () => {});
  const now = new Date(2024, 5, 1);
  const { topics, problems, skipped } = validateTopics(
    [
      { name: "ok", start: 2000 },
      { name: "typo", start: "soon", end: 2010 },
      { name: "badend", start: 2000, end: "later" },
      { name: "backwards", start: 2010, end: 2000 },
      { start: 2000, end: 2001 },
    ],
    now
  );
  assert.deepEqual(topics.map((x) => x.name), ["ok"]);
  assert.equal(topics[0].endDate, now);
  assert.equal(problems.length, 4);
  assert.match(problems[0], /"typo".*unsupported start "soon"/);
  assert.match(problems[1], /unsupported end "later"/);
  assert.match(problems[2], /end is before start/);
  assert.match(problems[3], /#5.*missing name/);
  assert.equal(topics[0].index, 0);
  assert.deepEqual(skipped.map((s) => s.index), [1, 2, 3, 4]);
});

test("padSpan widens a zero span to a year", () => {
  const d = new Date(2023, 0, 1);
  assert.deepEqual(ymd(padSpan(d, d)), [2024, 1, 1]);
  assert.equal(padSpan(d, new Date(2030, 0, 1)).getFullYear(), 2030);
});

test("public/example.yml parses with no invalid topics", () => {
  const data = parse(readFileSync(new URL("../public/example.yml", import.meta.url), "utf8"));
  const { topics, problems } = validateTopics(data.topics);
  assert.equal(topics.length, 9);
  assert.deepEqual(problems, []);
  const parsed = parseLinks(data.links, topics);
  assert.equal(parsed.links.length, data.links.length);
  assert.deepEqual(parsed.problems, []);
});

test("parseLinks accepts a file without links", () => {
  assert.deepEqual(parseLinks(undefined, []), { links: [], problems: [], skipped: [] });
});

test("parseLinks orders each pair by start and reports bad entries", () => {
  const ts = [topic("a", 2000, 2001), topic("b", 2002, 2003), topic("twin", 2000, 2001), topic("twin", 2004, 2005)];
  const { links, problems } = parseLinks(
    [["b", "a"], ["a", "b"], ["a", "nope"], ["a", "twin"], ["a", "a"], ["a"]],
    ts
  );
  assert.deepEqual(links.map((l) => l.map((t) => t.name)), [["a", "b"]]);
  assert.equal(problems.length, 4);
  assert.match(problems[0], /#3: no drawable topic named "nope"/);
  assert.match(problems[1], /several topics are named "twin"/);
  assert.match(problems[2], /itself/);
  assert.match(problems[3], /#6: not a pair/);
  assert.match(parseLinks("a, b", ts).problems[0], /not a list/);
});

test("assignLevels keeps linked topics together and fills gaps with the rest", () => {
  const make = () => [
    topic("loner", 2000, 2020),
    topic("a", 2001, 2005),
    topic("b", 2002, 2008),
    topic("c", 2006, 2010),
  ];
  const ts = make();
  const [, a, b, c] = ts;
  assert.deepEqual(levels(assignLevels(ts, [[a, b], [a, c]])), { a: 1, b: 2, c: 1, loner: 0 });
  assert.deepEqual(levels(assignLevels(make())), { loner: 0, a: 1, b: 2, c: 1 });
});

test("assignLevels grows a linked group above and below its first topic", () => {
  const ts = [topic("a", 2000, 2010), topic("b", 2001, 2009), topic("c", 2002, 2008)];
  const [a, b, c] = ts;
  assert.deepEqual(levels(assignLevels(ts, [[a, b], [a, c]])), { a: 1, b: 2, c: 0 });
});

test("assignLevels puts the largest group between the others", () => {
  const ts = [
    topic("a", 2000, 2010), topic("b", 2010, 2012), topic("c", 2012, 2014),
    topic("d", 2000, 2002), topic("e", 2002, 2004),
    topic("f", 2004, 2006), topic("g", 2006, 2008),
  ];
  const [a, b, c, d, e, f, g] = ts;
  assert.deepEqual(levels(assignLevels(ts, [[a, b], [b, c], [d, e], [f, g]])), {
    a: 1, b: 1, c: 1, d: 2, e: 2, f: 0, g: 0,
  });
});

test("assignLevels shortens links the greedy placement leaves long", () => {
  const make = () => [
    topic("a", 2008, 2012), topic("b", 2007, 2009), topic("c", 2004, 2012),
    topic("d", 2003, 2011), topic("e", 2000, 2007),
  ];
  const layout = () => {
    const ts = make();
    const [a, b, c, , e] = ts;
    const links = [[a, c], [a, e], [b, c], [c, e]];
    assignLevels(ts, links);
    return { ts, links };
  };
  const { ts, links } = layout();
  // Greedy placement alone totals 5 rows; 3 is the optimum.
  assert.equal(links.reduce((sum, [a, b]) => sum + Math.abs(a.level - b.level), 0), 3);
  for (const t of ts)
    for (const u of ts)
      if (t !== u && t.level === u.level)
        assert.ok(t.endDate <= u.startDate || u.endDate <= t.startDate, `${t.name}, ${u.name}`);
  assert.deepEqual(levels(layout().ts), levels(ts));
});

test("linkPath draws one cubic curve for every bar arrangement", () => {
  const box = (x, level) => ({ x, y: 100 - level * 38, width: 50, height: 28, level });
  for (const [a, b] of [
    [box(0, 0), box(60, 0)],
    [box(0, 0), box(60, 2)],
    [box(0, 0), box(20, 1)],
    [box(0, 2), box(20, 0)],
  ])
    assert.match(linkPath(a, b), /^M[-\d.,]+C[-\d.,]+ [-\d.,]+ [-\d.,]+$/);
});

test("linkPath ties overlapping bars where both of them are", () => {
  const box = (x, width, level) => ({ x, y: 100 - level * 38, width, height: 28, level });
  for (const [a, b] of [
    [box(0, 200, 0), box(197, 200, 1)], // ends just after the other starts
    [box(0, 200, 1), box(197, 200, 0)],
    [box(0, 200, 0), box(190, 200, 3)],
    [box(0, 20, 0), box(15, 200, 1)],
    [box(0, 200, 0), box(50, 6, 1)], // short bar inside a long one
  ]) {
    const [x0, , , , , , x3] = linkPath(a, b).match(/-?[\d.]+/g).map(Number);
    for (const x of [x0, x3])
      for (const bar of [a, b])
        assert.ok(x >= bar.x && x <= bar.x + bar.width, `x=${x} misses ${JSON.stringify(bar)}`);
  }
});
