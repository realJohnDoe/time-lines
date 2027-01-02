// Reading and editing the YAML text. Every edit changes the parsed document and
// prints it again, so comments, unknown keys and dates stay as written.
import { parse, parseDocument, isMap, isScalar, isSeq } from "yaml";
import { parseDate, parseLinks, validateTopics } from "./timeline.js";

// The tags that set a bar's colour. The first one a topic has wins.
export const KINDS = ["Who?", "Where?", "What?"];
export const kindOf = (tags) => KINDS.find((kind) => tags?.includes?.(kind));

// A topic's tags as a list; the file may also hold a single one as text.
export function tagsOf(topic) {
  const tags = topic?.tags;
  return Array.isArray(tags) ? tags : tags == null || tags === "" ? [] : [tags];
}

// Everything the editor shows. `error` means the text has a shape that editing
// could damage, so only the text itself can be changed.
export function readDocument(text) {
  let data;
  try {
    data = parse(text);
  } catch (e) {
    return { error: e.message.split("\n")[0].replace(/:$/, ".") };
  }
  if (data != null && (typeof data !== "object" || Array.isArray(data)))
    return { error: "The file must start with “topics:”." };
  if (data?.topics != null && !Array.isArray(data.topics))
    return { error: "“topics” must be a list." };
  const rawTopics = data?.topics ?? [];
  const { topics, skipped } = validateTopics(rawTopics);
  const links = parseLinks(data?.links, topics);
  return {
    rawTopics,
    topics,
    skippedTopics: skipped,
    rawLinks: data?.links ?? [],
    links: links.links,
    skippedLinks: links.skipped,
    linksEditable: data?.links == null || Array.isArray(data.links),
  };
}

// Apply `change` to the document and return the new text, or the same text when
// nothing changed.
export function editText(text, change) {
  const doc = parseDocument(text);
  if (doc.errors.length) throw doc.errors[0];
  const options = {
    lineWidth: 0,
    flowCollectionPadding: false,
    // Keep lists flush with their key where the file writes them that way.
    indentSeq: !/^(topics|links):[^\n]*\n(\s*(#[^\n]*)?\n)*-\s/m.test(text),
  };
  const before = doc.toString(options);
  change(doc);
  const after = doc.toString(options);
  return after === before ? text : after;
}

const keyOf = (node) => String(isScalar(node) ? node.value : node);
const nameOf = (doc, i) => String(doc.toJS().topics[i]?.name);

// Links go by name, so a name belongs to topic `i` unless another drawable
// topic has it too.
function ownsName(doc, i) {
  const { topics } = doc.toJS();
  return !validateTopics(topics).topics.some(
    (t) => t.index !== i && String(t.name) === String(topics[i]?.name)
  );
}

function forEachLink(doc, fn) {
  const links = doc.get("links");
  if (!isSeq(links)) return;
  for (let i = links.items.length - 1; i >= 0; i--)
    if (isSeq(links.items[i])) fn(links.items[i], i);
}

function deleteLink(doc, i) {
  doc.deleteIn(["links", i]);
  if (!doc.get("links").items.length) doc.delete("links");
}

// Make sure `key` holds a block list, and return it.
function listAt(doc, key) {
  if (!isSeq(doc.get(key))) doc.set(key, doc.createNode([]));
  const list = doc.get(key);
  if (!list.items.length) list.flow = false;
  return list;
}

// An entry that isn't a mapping, such as a bare name, becomes one.
function ensureTopic(doc, i) {
  if (!isMap(doc.getIn(["topics", i]))) doc.setIn(["topics", i], doc.createNode({}));
}

// `value` undefined removes the field.
export function setField(doc, i, field, value) {
  ensureTopic(doc, i);
  if (value === undefined) doc.deleteIn(["topics", i, field]);
  else doc.setIn(["topics", i, field], value);
}

export function renameTopic(doc, i, name) {
  const old = nameOf(doc, i);
  const followed = ownsName(doc, i);
  setField(doc, i, "name", name);
  if (!followed) return;
  forEachLink(doc, (pair) =>
    pair.items.forEach((node, k) => {
      if (keyOf(node) === old) pair.set(k, name);
    })
  );
}

export function changeTags(doc, i, { remove = [], add = [] }) {
  ensureTopic(doc, i);
  const path = ["topics", i, "tags"];
  if (!isSeq(doc.getIn(path)))
    doc.setIn(path, doc.createNode(tagsOf(doc.toJS().topics[i])));
  const tags = doc.getIn(path);
  tags.items = tags.items.filter((node) => !remove.map(String).includes(keyOf(node)));
  for (const tag of add)
    if (!tags.items.some((node) => keyOf(node) === tag)) tags.add(doc.createNode(tag));
  if (!tags.items.length) doc.deleteIn(path);
}

export function addTopic(doc, { name, start, end, tags = [] }) {
  const topic = doc.createNode({
    name,
    start,
    ...(end !== undefined && { end }),
    ...(tags.length && { tags }),
  });
  const list = listAt(doc, "topics");
  if (list.items.length && !list.flow) topic.spaceBefore = true;
  list.add(topic);
}

export function removeTopic(doc, i) {
  const name = nameOf(doc, i);
  const followed = ownsName(doc, i);
  doc.deleteIn(["topics", i]);
  if (followed)
    forEachLink(doc, (pair, k) => {
      if (pair.items.some((node) => keyOf(node) === name)) deleteLink(doc, k);
    });
}

export function addLink(doc, a, b) {
  const pair = doc.createNode([a, b]);
  pair.flow = true;
  listAt(doc, "links").add(pair);
}

export function removeLink(doc, a, b) {
  forEachLink(doc, (pair, i) => {
    const names = pair.items.map(keyOf).sort().join("\n");
    if (names === [a, b].sort().join("\n")) deleteLink(doc, i);
  });
}

export const removeLinkAt = (doc, i) => deleteLink(doc, i);

export const daysInMonth = (year, month) => new Date(year || 2000, month, 0).getDate();

// A date as [year, month, day], as precise as it was written, or null when it
// isn't a real one. (`parseDate` rolls 31 February over into March.)
export function dateParts(value) {
  if (value == null || value === "" || !parseDate(value)) return null;
  const [year, month, day] = String(value).trim().split("-").map(Number);
  if (month !== undefined && (month < 1 || month > 12)) return null;
  if (day !== undefined && (day < 1 || day > daysInMonth(year, month))) return null;
  return [year, month, day];
}

// The value to save for a date: a plain year, year-month or full date.
export function dateValue(year, month, day) {
  const two = (n) => String(n).padStart(2, "0");
  if (!month) return Number(year);
  return [year, two(month), ...(day ? [two(day)] : [])].join("-");
}
