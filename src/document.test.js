import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import {
  readDocument, editText, tagsOf, setField, renameTopic, changeTags, addTopic, removeTopic,
  addLink, removeLink, removeLinkAt, dateParts, dateValue,
} from "./document.js";

const example = readFileSync(new URL("../public/example.yml", import.meta.url), "utf8");
// The lines an edit removed and added.
function diff(before, after) {
  const [a, b] = [before.split("\n"), after.split("\n")];
  return [a.filter((l) => !b.includes(l)), b.filter((l) => !a.includes(l))];
}

test("an edit that changes nothing returns the same text", () => {
  const odd = "topics:   \n  - {name:   a,   start: 2000}\n";
  assert.equal(editText(odd, () => {}), odd);
});

test("an edit leaves every other line of the example as written", () => {
  const after = editText(example, (doc) => setField(doc, 0, "start", "2005-03"));
  assert.equal(after, example.replace("start: 2005", "start: 2005-03"));
});

test("lists flush with their key stay that way", () => {
  const text = "topics:\n- name: a\n  start: 2000\n  mood: good # mine\n";
  assert.equal(
    editText(text, (doc) => setField(doc, 0, "start", 2001)),
    text.replace("2000", "2001")
  );
});

test("removing the end keeps the topic running", () => {
  const after = editText(example, (doc) => setField(doc, 2, "end", undefined));
  assert.deepEqual(diff(example, after), [["    end: 2015-12"], []]);
  assert.equal("end" in parse(after).topics[2], false);
});

test("renaming a topic renames it in its links", () => {
  const after = editText(example, (doc) => renameTopic(doc, 2, "Café: night shift"));
  assert.doesNotMatch(after, /First Job/);
  const read = readDocument(after);
  assert.equal(read.links.length, 6);
  assert.deepEqual(read.skippedLinks, []);
});

test("renaming or deleting one of two namesakes leaves their links alone", () => {
  const text = "topics:\n  - {name: a, start: 2000}\n  - {name: a, start: 2001}\n  - {name: b, start: 2002}\nlinks:\n  - [a, b]\n";
  assert.deepEqual(parse(editText(text, (doc) => renameTopic(doc, 0, "c"))).links, [["a", "b"]]);
  assert.deepEqual(parse(editText(text, (doc) => removeTopic(doc, 0))).links, [["a", "b"]]);
});

test("names that are numbers still match their links", () => {
  const text = "topics:\n  - {name: 1999, start: 1999}\n  - {name: b, start: 2002}\nlinks:\n  - [1999, b]\n";
  assert.deepEqual(parse(editText(text, (doc) => renameTopic(doc, 0, "2000"))).links, [["2000", "b"]]);
});

test("deleting a topic deletes its links and nothing else", () => {
  const before = parse(example);
  const after = parse(editText(example, (doc) => removeTopic(doc, 2)));
  assert.deepEqual(after.topics, before.topics.toSpliced(2, 1));
  assert.deepEqual(after.links, before.links.filter((l) => !l.includes("First Job")));
});

test("topics can be added to an empty file, an empty list and a full one", () => {
  const topic = { name: "New", start: 2020, end: "2021-02", tags: ["Who?"] };
  for (const text of ["", "# mine\n", "topics:\n", "topics: []\n", example]) {
    const after = editText(text, (doc) => addTopic(doc, topic));
    assert.deepEqual(parse(after).topics.at(-1), topic);
    assert.ok(after.includes("# mine") === text.includes("# mine"));
  }
  const bare = parse(editText("", (doc) => addTopic(doc, { name: "x", start: 2020 })));
  assert.deepEqual(bare, { topics: [{ name: "x", start: 2020 }] });
});

test("links can be added and removed, in either order of names", () => {
  const without = editText(example, (doc) => removeLink(doc, "First Job", "University Studies"));
  assert.deepEqual(diff(example, without), [["  - [University Studies, First Job]"], []]);
  const first = editText("topics: []\n", (doc) => addLink(doc, "a", "b"));
  assert.equal(first, "topics: []\nlinks:\n  - [a, b]\n");
  assert.equal(editText(first, (doc) => removeLink(doc, "a", "b")), "topics: []\n");
});

test("a broken link can be removed whatever its shape", () => {
  const text = "topics: []\nlinks:\n  - oops\n  - [a]\n";
  assert.deepEqual(parse(editText(text, (doc) => removeLinkAt(doc, 0))).links, [["a"]]);
});

test("changing tags keeps the others and their comments", () => {
  const text = "topics:\n  - name: a\n    start: 2000\n    tags:\n      - What?\n      - proud # why\n";
  const after = editText(text, (doc) => changeTags(doc, 0, { remove: ["What?"], add: ["Who?", "proud"] }));
  assert.match(after, /- proud # why/);
  assert.deepEqual(parse(after).topics[0].tags, ["proud", "Who?"]);
  const none = editText(after, (doc) => changeTags(doc, 0, { remove: ["Who?", "proud"] }));
  assert.equal("tags" in parse(none).topics[0], false);
});

test("a single tag written as text becomes a list when another is added", () => {
  const text = "topics:\n  - name: a\n    start: 2000\n    tags: What?\n";
  assert.deepEqual(tagsOf(parse(text).topics[0]), ["What?"]);
  const after = editText(text, (doc) => changeTags(doc, 0, { add: ["fuzzy-end"] }));
  assert.deepEqual(parse(after).topics[0].tags, ["What?", "fuzzy-end"]);
});

test("readDocument refuses shapes that an edit would overwrite", () => {
  assert.match(readDocument("topics: [").error, /line \d/);
  assert.ok(readDocument("just text").error);
  assert.ok(readDocument("- a\n").error);
  assert.ok(readDocument("topics:\n  a: 1\n").error);
  assert.equal(readDocument("topics: []\nlinks: a\n").linksEditable, false);
  assert.deepEqual(readDocument("").topics, []);
});

test("readDocument lists undrawable topics and links by position", (t) => {
  t.mock.method(console, "warn", () => {});
  const read = readDocument("topics:\n  - {name: a, start: 2000}\n  - {name: b, start: Autumn}\n  - loose\nlinks:\n  - [a, b]\n");
  assert.deepEqual(read.topics.map((x) => x.index), [0]);
  assert.deepEqual(read.skippedTopics.map((x) => x.index), [1, 2]);
  assert.deepEqual(read.skippedLinks.map((x) => x.index), [0]);
});

test("dates keep their precision, and impossible ones aren't dates", (t) => {
  t.mock.method(console, "warn", () => {});
  for (const value of [2005, "2005-01", "2005-01-09"])
    assert.equal(dateValue(...dateParts(value)), value);
  for (const value of ["2023-02-31", "2023-13", "soon", "", null])
    assert.equal(dateParts(value), null);
});
