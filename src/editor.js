// The panel that edits topics: a list, and a form for one topic. It edits the
// text in the YAML tab and keeps no data of its own but the undo history.
import { escapeHtml as esc, palette, untagged } from "./theme.js";
import {
  KINDS, kindOf, tagsOf, readDocument, editText, setField, renameTopic, changeTags, addTopic,
  removeTopic, addLink, removeLink, removeLinkAt, dateParts, dateValue, daysInMonth,
} from "./document.js";
import { parseDate } from "./timeline.js";

const $ = (id) => document.getElementById(id);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const FUZZY = ["fuzzy-start", "fuzzy-end"];

const icon = (d) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const CROSS = icon("M18 6 6 18M6 6l12 12");
const BACK = icon("m15 18-6-6 6-6");
const PLUS = icon("M12 5v14M5 12h14");

const FIELD = "h-10 w-full min-w-0 border border-field rounded-sm px-2 bg-paper text-base md:text-sm aria-invalid:border-error disabled:opacity-50";
const BUTTON = "h-10 px-3 shrink-0 rounded-sm border border-field inline-flex items-center justify-center text-sm font-medium hover:bg-paper";
const PRIMARY = "h-10 px-4 shrink-0 rounded-sm bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5";
const HEADING = "mb-1 text-sm font-semibold";

const colour = (kind) => (palette[kind] ?? untagged)[0];
const swatch = (kind, size) => `<span class="shrink-0 ${size}" style="background:${colour(kind)}"></span>`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const blank = (value) => value == null || value === "";
const isMapping = (raw) => raw != null && typeof raw === "object" && !Array.isArray(raw);
// An entry that isn't a mapping is shown as a topic with that name.
const asTopic = (raw) => (isMapping(raw) ? raw : { name: blank(raw) ? "" : String(raw) });

function listView(doc, notice) {
  const row = (topic) => `
    <li><button data-open="${topic.index}" class="w-full min-h-11 px-2 py-1.5 flex items-center gap-2.5 rounded-sm text-left text-sm hover:bg-paper">
      ${swatch(kindOf(topic.tags), "w-3.5 h-3.5 rounded-[4px]")}
      <span class="flex-1 min-w-0 truncate font-medium">${esc(topic.name)}</span>
      <span class="shrink-0 text-muted tabular-nums">${esc(topic.start)} – ${blank(topic.end) ? "now" : esc(topic.end)}</span>
    </button></li>`;
  const entry = (title, why) =>
    `<span class="block font-medium">${esc(title)}</span><span class="block text-error">${esc(why)}</span>`;
  const brokenNames = doc.skippedTopics.map(({ index }) => asTopic(doc.rawTopics[index]).name).filter((n) => !blank(n)).map(String);
  // A link to a broken topic comes back by itself once the topic is fixed.
  const brokenLinks = doc.skippedLinks.filter(({ index }) => {
    const pair = doc.rawLinks[index];
    return !(Array.isArray(pair) && pair.length === 2 && pair.some((name) => brokenNames.includes(String(name))));
  });
  const problems = [
    ...doc.skippedTopics.map(({ index, why }) => `
      <li><button data-open="${index}" class="w-full min-h-11 px-2 py-1.5 rounded-sm text-left text-sm hover:bg-paper">${entry(
        asTopic(doc.rawTopics[index]).name || `Topic ${index + 1}`, why)}</button></li>`),
    ...brokenLinks.map(({ index, why }) => `
      <li class="min-h-11 pl-2 flex items-center gap-2 text-sm"><span class="flex-1 min-w-0">${entry(
        `Link ${[doc.rawLinks[index]].flat().join(" – ")}`, why)}</span><button data-drop-link="${index}" class="${BUTTON}">Remove link</button></li>`),
    ...(doc.linksEditable ? [] : [`<li class="px-2 py-1.5 text-sm">${entry("Links", "“links” must be a list; fix it in the YAML tab")}</li>`]),
  ];
  const topics = [...doc.topics].sort((a, b) => a.startDate - b.startDate);
  return `
    <div class="flex items-center justify-between gap-2">
      <p class="text-sm text-muted">${topics.length ? `${plural(topics.length, "topic")}, earliest first` : "No topics yet"}</p>
      <button id="add-topic" class="${PRIMARY}">${PLUS}Add topic</button>
    </div>
    ${notice ? `<p role="status" class="flex items-center justify-between gap-2 rounded-sm bg-paper pl-3 text-sm"><span class="min-w-0 break-words">${esc(notice)}</span><button data-undo class="h-10 px-3 underline font-medium">Undo</button></p>` : ""}
    ${problems.length ? `<section class="rounded-sm border border-error p-1"><h2 class="px-2 pt-1 text-sm font-semibold">Not drawn until fixed</h2><ul>${problems.join("")}</ul></section>` : ""}
    <ul class="-mx-2">${topics.map(row).join("")}</ul>`;
}

const dayOptions = (year, month, chosen) =>
  `<option value="">Day</option>${Array.from({ length: month ? daysInMonth(year, month) : 0 }, (_, i) => `<option${i + 1 === chosen ? " selected" : ""}>${i + 1}</option>`).join("")}`;

function dateFields(id, label, value) {
  const [year = "", month, day] = dateParts(value) ?? [];
  return `
    <div class="grid grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] gap-2">
      <input id="${id}-year" aria-label="${label} year" aria-describedby="${id}-error" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="Year" value="${year}" class="${FIELD} tabular-nums">
      <select id="${id}-month" aria-label="${label} month" class="${FIELD}"><option value="">Any month</option>${MONTHS.map((name, i) => `<option value="${i + 1}"${i + 1 === month ? " selected" : ""}>${name}</option>`).join("")}</select>
      <select id="${id}-day" aria-label="${label} day" class="${FIELD}"${month ? "" : " disabled"}>${dayOptions(year, month, day)}</select>
    </div>
    ${blank(value) || dateParts(value) ? "" : `<p data-unreadable="${id}" class="text-sm text-error">The file says “${esc(value)}”, which isn't a date. Enter one to replace it.</p>`}`;
}

// Errors keep their line while empty, so showing one never moves the control
// that is being clicked.
const errorLine = (id) => `<p id="${id}-error" role="alert" class="min-h-5 text-sm text-error"></p>`;
const checkbox = (id, label, checked) =>
  `<label class="min-h-10 inline-flex items-center gap-2 text-sm"><input id="${id}" type="checkbox" class="w-4 h-4 accent-blue-600"${checked ? " checked" : ""}>${label}</label>`;
const chips = (items) =>
  items.length
    ? `<ul class="flex flex-wrap gap-2 mb-2">${items.map(([label, attribute, action]) => `
      <li class="h-10 pl-3 rounded-sm bg-paper inline-flex items-center text-sm max-w-full"><span class="truncate">${esc(label)}</span><button ${attribute} aria-label="${esc(action)}" class="w-10 h-10 shrink-0 inline-flex items-center justify-center text-muted hover:text-ink">${CROSS}</button></li>`).join("")}</ul>`
    : "";

const linkedTo = (doc, topic) =>
  doc.links.filter((link) => link.includes(topic)).map(([a, b]) => (a === topic ? b : a));

function linkSection(doc, topic) {
  const linked = linkedTo(doc, topic);
  const count = (name) => doc.topics.filter((t) => String(t.name) === String(name)).length;
  const free = doc.topics
    .filter((t) => t !== topic && !linked.includes(t) && count(t.name) === 1)
    .sort((a, b) => a.startDate - b.startDate);
  const hint = (text) => `<p class="text-sm text-muted">${text}</p>`;
  const picker = !doc.linksEditable
    ? hint("“links” must be a list; fix it in the YAML tab.")
    : count(topic.name) > 1
      ? hint("Another topic has this name. Rename one of them to add links.")
      : free.length
        ? `<div class="flex gap-2"><select id="link-to" aria-label="Topic to link to" class="${FIELD}"><option value="">Choose a topic…</option>${free.map((t) => `<option value="${t.index}">${esc(t.name)}</option>`).join("")}</select><button id="add-link" class="${BUTTON}">Link</button></div>`
        : hint(linked.length ? "Linked to every other topic." : "Add another topic to link to.");
  return `<section><h2 class="${HEADING}">Linked to</h2>
    ${chips(linked.map((t) => [t.name, `data-unlink="${t.index}"`, `Remove link to ${t.name}`]))}${picker}</section>`;
}

// The parts of a topic below its form. They change with the form, so they are
// built apart from it.
function extrasView(doc, opened) {
  if (opened === "new") return "";
  const drawn = doc.topics.find((t) => t.index === opened);
  const tags = tagsOf(asTopic(doc.rawTopics[opened]));
  return `
    ${drawn ? linkSection(doc, drawn) : ""}
    <section><h2 class="${HEADING}">Other tags</h2>
      ${chips(otherTags(tags).map((tag) => [tag, `data-untag="${esc(tag)}"`, `Remove tag ${tag}`]))}
      <form id="tag-form" class="flex gap-2"><input id="new-tag" aria-label="New tag" autocomplete="off" placeholder="Shown in the tooltip" class="${FIELD}"><button class="${BUTTON}">Add tag</button></form></section>`;
}

// Tags without a control of their own. A second colour tag is one of them.
const otherTags = (tags) => tags.filter((tag) => tag !== kindOf(tags) && !FUZZY.includes(tag)).map(String);

function formView(doc, opened) {
  const isNew = opened === "new";
  const topic = isNew ? { tags: [KINDS[2]] } : asTopic(doc.rawTopics[opened]);
  const tags = tagsOf(topic);
  const kind = kindOf(tags) ?? "";
  const running = !isNew && blank(topic.end);
  return `
    <div class="flex items-center justify-between -ml-2">
      <button id="back" class="h-10 pr-3 pl-1 rounded-sm inline-flex items-center gap-1 text-sm font-medium hover:bg-paper">${BACK}All topics</button>
      ${isNew ? "" : `<button id="delete-topic" class="h-10 px-3 rounded-sm text-sm font-medium text-error hover:bg-paper">Delete topic</button>`}
    </div>
    <form id="topic-form" class="flex flex-col gap-2" novalidate>
      <div><label for="name" class="block ${HEADING}">Name</label><input id="name" aria-describedby="name-error" class="${FIELD}" autocomplete="off" value="${esc(topic.name ?? "")}">${errorLine("name")}</div>
      <fieldset><legend class="${HEADING}">Start</legend>${dateFields("start", "Start", topic.start)}${errorLine("start")}${checkbox("fuzzy-start", "Fuzzy start", tags.includes("fuzzy-start"))}</fieldset>
      <fieldset><legend class="${HEADING}">End</legend>
        <div id="end-fields"${running ? " hidden" : ""}>${dateFields("end", "End", topic.end)}${errorLine("end")}</div>
        <div class="flex flex-wrap gap-x-5">${checkbox("running", "Still running", running)}<span id="fuzzy-end-field"${running ? " hidden" : ""}>${checkbox("fuzzy-end", "Fuzzy end", tags.includes("fuzzy-end"))}</span></div>
      </fieldset>
      <fieldset><legend class="${HEADING}">Colour</legend>
        <div class="grid grid-cols-4 rounded-sm border border-field overflow-hidden">${[...KINDS, ""].map((k) => `
          <label class="h-10 flex items-center justify-center gap-1.5 text-sm cursor-pointer has-checked:bg-control has-checked:text-white has-focus-visible:outline-2 has-focus-visible:-outline-offset-4"><input type="radio" name="kind" id="kind-${KINDS.indexOf(k)}" value="${k}" class="sr-only"${k === kind ? " checked" : ""}>${swatch(k, "w-3 h-3 rounded-[3px] ring-1 ring-white/60")}${k || "None"}</label>`).join("")}</div>
      </fieldset>
      ${isNew ? `<button class="${PRIMARY}">Add topic</button>` : ""}
    </form>
    <div id="extras" class="flex flex-col gap-3">${extrasView(doc, opened)}</div>`;
}

// What the form's controls say. A date is undefined when empty, null when it
// can't be read.
function readForm() {
  const date = (id) => {
    const [year, month, day] = ["year", "month", "day"].map((part) => $(`${id}-${part}`).value.trim());
    if (!year && !month) return undefined;
    return /^[12]\d{3}$/.test(year) ? dateValue(year, month, day) : null;
  };
  return {
    name: $("name").value.trim(),
    start: date("start"),
    end: date("end"),
    running: $("running").checked,
    kind: document.querySelector('[name="kind"]:checked').value,
    "fuzzy-start": $("fuzzy-start").checked,
    "fuzzy-end": $("fuzzy-end").checked,
  };
}

// `clash` means both dates can be read but contradict each other.
function findErrors(form, doc, opened) {
  const errors = { name: "", start: "", end: "" };
  let clash = false;
  const before = opened === "new" ? undefined : asTopic(doc.rawTopics[opened]).name;
  const taken = doc.rawTopics.some((raw, i) => i !== opened && String(asTopic(raw).name) === form.name);
  const inLinks = [doc.rawLinks].flat(2).map(String);
  if (!form.name) errors.name = "Give the topic a name.";
  else if (form.name !== String(before) && taken && [before, form.name].some((n) => n !== undefined && inLinks.includes(String(n))))
    errors.name = `Another topic is called “${form.name}”. Links go by name, so choose a different one.`;
  if (form.start === undefined) errors.start = "Enter at least a start year.";
  if (form.start === null) errors.start = "Enter a four-digit year, such as 2016.";
  if (!form.running) {
    if (form.end === undefined) errors.end = "Enter at least an end year, or tick Still running.";
    else if (form.end === null) errors.end = "Enter a four-digit year, such as 2016.";
    else if (form.start && parseDate(form.end) < parseDate(form.start)) {
      clash = true;
      errors.end = "The end is before the start.";
    }
  } else if (form.start && parseDate(form.start) > new Date()) {
    clash = true;
    errors.start = "A topic that is still running can't start in the future.";
  }
  return { errors, clash };
}

function showErrors(errors) {
  for (const [field, message] of Object.entries(errors)) {
    $(`${field}-error`).textContent = message;
    $(field === "name" ? "name" : `${field}-year`).setAttribute("aria-invalid", String(!!message));
  }
}

// `render` redraws the timeline from the text; `markOpen` outlines the bar of
// the topic that is open here.
export function createEditor({ render, markOpen }) {
  const input = $("yaml-input");
  const panel = $("editor");
  const tabs = [...document.querySelectorAll("[data-tab]")];
  let tab = "topics";
  // The open topic's position in the file, "new" for one not added yet, or null.
  let opened = null;
  // What the form said when it last matched the file. Only fields that differ
  // from it are written, so a value the controls can't show is never replaced.
  let saved = null;
  let shownExtras = "";
  let notice = "";
  const past = [];
  const future = [];
  let known = input.value; // the text after the last edit or reading

  // Text typed in the YAML tab is one undo step, and may have moved topics.
  function noticeTyping() {
    if (input.value === known) return false;
    past.push({ text: known, opened: null });
    future.length = 0;
    known = input.value;
    opened = null;
    notice = "";
    return true;
  }

  function showButtons() {
    $("undo").disabled = !past.length && input.value === known;
    $("redo").disabled = !future.length || input.value !== known;
  }

  function showTab() {
    for (const button of tabs) {
      const active = button.dataset.tab === tab;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    }
    panel.hidden = tab !== "topics";
    $("yaml-view").hidden = tab !== "yaml";
    showButtons();
  }

  // Rebuild the panel. Focus stays on the same control unless `focus` names one.
  function draw(focus = panel.contains(document.activeElement) ? document.activeElement.id : "") {
    const doc = readDocument(input.value);
    if (doc.error) {
      opened = null;
      panel.innerHTML = `<p class="text-sm text-error">Topics can't be edited here until the YAML is fixed. ${esc(doc.error)}</p><button data-show-yaml class="${BUTTON} self-start">Fix it in the YAML tab</button>`;
    } else if (opened === null) panel.innerHTML = listView(doc, notice);
    else {
      panel.innerHTML = formView(doc, opened);
      saved = readForm();
      shownExtras = extrasView(doc, opened);
      if (doc.skippedTopics.some(({ index }) => index === opened)) {
        const { errors } = findErrors(saved, doc, opened);
        for (const line of panel.querySelectorAll("[data-unreadable]"))
          errors[line.dataset.unreadable] = "";
        showErrors(errors);
      }
    }
    showTab();
    markOpen();
    if (focus) $(focus)?.focus({ preventScroll: true });
  }

  function open(index, { focus = false } = {}) {
    if (noticeTyping()) {
      // The bars were older than the text, so the position may be wrong.
      render();
      index = null;
    }
    opened = index;
    notice = "";
    tab = "topics";
    draw(focus ? (index === null ? "add-topic" : "name") : "");
    panel.scrollTop = 0;
    markOpen({ reveal: true });
  }

  function close() {
    const was = opened;
    opened = null;
    draw();
    (panel.querySelector(`[data-open="${was}"]`) ?? $("add-topic"))?.focus();
  }

  // Returns whether the text could be changed.
  function edit(change) {
    let text;
    try {
      text = editText(input.value, change);
    } catch (e) {
      // For example, deleting a topic that another one refers to by alias.
      notice = "";
      console.error(e);
      panel.querySelector("[data-failed]")?.remove();
      panel.insertAdjacentHTML("afterbegin", `<p data-failed role="alert" class="text-sm text-error">That change can't be made here; use the YAML tab. ${esc(e.message.split("\n")[0])}</p>`);
      return false;
    }
    if (text !== input.value) {
      past.push({ text: input.value, opened });
      future.length = 0;
      input.value = known = text;
      render({ keepPlace: true });
    }
    notice = "";
    showButtons();
    return true;
  }

  function step(from, to) {
    noticeTyping();
    const state = from.pop();
    if (!state) return;
    to.push({ text: input.value, opened: opened === "new" ? null : opened });
    input.value = known = state.text;
    opened = state.opened === "new" ? null : state.opened;
    notice = "";
    render({ keepPlace: true });
    draw();
  }
  const undo = () => step(past, future);
  const redo = () => step(future, past);

  // Write the fields that changed and are valid; the others stay in the form
  // with their error.
  function save() {
    const doc = readDocument(input.value);
    const form = readForm();
    const { errors, clash } = findErrors(form, doc, opened);
    showErrors(errors);
    const raw = doc.rawTopics[opened];
    const kinds = tagsOf(raw).filter((tag) => KINDS.includes(tag));
    const changed = (field) => form[field] !== saved[field];
    const endChanged = changed("running") || (!form.running && changed("end"));
    const done = { ...saved };
    const ok = edit((text) => {
      if (!errors.name && (changed("name") || !isMapping(raw))) {
        renameTopic(text, opened, form.name);
        done.name = form.name;
      }
      // An error in one date doesn't hold back the other, unless they clash.
      if (changed("start") && !errors.start && !clash) {
        setField(text, opened, "start", form.start);
        done.start = form.start;
      }
      if (endChanged && !errors.end && !clash) {
        setField(text, opened, "end", form.running ? undefined : form.end);
        done.end = form.end;
        done.running = form.running;
      }
      if (changed("kind"))
        changeTags(text, opened, { remove: kinds, add: form.kind ? [form.kind] : [] });
      for (const tag of FUZZY)
        if (changed(tag)) changeTags(text, opened, { [form[tag] ? "add" : "remove"]: [tag] });
      done.kind = form.kind;
      for (const tag of FUZZY) done[tag] = form[tag];
    });
    if (!ok) return;
    saved = done;
    markOpen({ reveal: true });
    afterPress(updateExtras);
  }

  // Saving runs when a field loses focus, which is often in the middle of a
  // click on something else. Moving or replacing that target would lose the
  // click, so wait until the pointer is up.
  let pressed = false;
  let waiting = null;
  const release = () =>
    setTimeout(() => {
      pressed = false;
      waiting?.();
      waiting = null;
    });
  document.addEventListener("pointerdown", () => (pressed = true), true);
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);
  function afterPress(fn) {
    if (pressed) waiting = fn;
    else fn();
  }

  function updateExtras() {
    const extras = $("extras");
    if (!extras || opened === null || opened === "new") return;
    const doc = readDocument(input.value);
    const topic = asTopic(doc.rawTopics[opened]);
    for (const line of panel.querySelectorAll("[data-unreadable]")) {
      const value = topic[line.dataset.unreadable];
      line.hidden = blank(value) || !!dateParts(value);
    }
    const html = extrasView(doc, opened);
    if (html === shownExtras) return;
    const focus = extras.contains(document.activeElement) ? document.activeElement.id : "";
    const tag = $("new-tag").value;
    extras.innerHTML = shownExtras = html;
    $("new-tag").value = tag;
    if (focus) $(focus)?.focus({ preventScroll: true });
  }

  function add() {
    const doc = readDocument(input.value);
    const form = readForm();
    const { errors } = findErrors(form, doc, opened);
    showErrors(errors);
    if (Object.values(errors).some(Boolean))
      return panel.querySelector('[aria-invalid="true"]').focus();
    const tags = [form.kind, ...FUZZY.filter((tag) => form[tag] && !(tag === "fuzzy-end" && form.running))].filter(Boolean);
    const topic = { name: form.name, start: form.start, end: form.running ? undefined : form.end, tags };
    if (edit((text) => addTopic(text, topic))) open(doc.rawTopics.length, { focus: true });
  }

  function remove() {
    const doc = readDocument(input.value);
    const index = opened;
    const drawn = doc.topics.find((t) => t.index === index);
    const links = drawn ? linkedTo(doc, drawn).length : 0;
    if (!edit((text) => removeTopic(text, index))) return;
    opened = null;
    notice = `Deleted ${asTopic(doc.rawTopics[index]).name || `topic ${index + 1}`}${links ? ` and ${plural(links, "link")}` : ""}.`;
    draw("add-topic");
    panel.scrollTop = 0;
  }

  panel.addEventListener("click", (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    const { dataset } = button;
    const nameAt = (i) => String(asTopic(readDocument(input.value).rawTopics[i]).name);
    if (dataset.open) open(Number(dataset.open), { focus: true });
    else if (button.id === "add-topic") open("new", { focus: true });
    else if (button.id === "back") close();
    else if (button.id === "delete-topic") remove();
    else if ("undo" in dataset) {
      undo();
      opened = null;
      draw("add-topic");
    } else if ("showYaml" in dataset) {
      tab = "yaml";
      showTab();
      input.focus();
    } else if (dataset.dropLink) {
      if (edit((text) => removeLinkAt(text, Number(dataset.dropLink)))) draw("add-topic");
    } else if (button.id === "add-link") {
      const to = $("link-to").value;
      if (!to) $("link-to").focus();
      else if (edit((text) => addLink(text, nameAt(opened), nameAt(to)))) draw("link-to");
    } else if (dataset.unlink) {
      if (edit((text) => removeLink(text, nameAt(opened), nameAt(dataset.unlink)))) draw("link-to");
    } else if (dataset.untag !== undefined) {
      if (edit((text) => changeTags(text, opened, { remove: [dataset.untag] }))) draw("new-tag");
    }
  });

  panel.addEventListener("change", (e) => {
    if (!e.target.closest("#topic-form")) return;
    for (const id of ["start", "end"]) {
      const [year, month, day] = ["year", "month", "day"].map((part) => $(`${id}-${part}`));
      const chosen = Number(day.value);
      day.disabled = !month.value;
      day.innerHTML = dayOptions(Number(year.value), Number(month.value), chosen);
    }
    $("end-fields").hidden = $("fuzzy-end-field").hidden = $("running").checked;
    if (opened !== "new") save();
  });

  panel.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target.id === "topic-form") {
      if (opened === "new") add();
      return;
    }
    const tag = $("new-tag").value.trim();
    if (tag && edit((text) => changeTags(text, opened, { add: [tag] }))) draw("new-tag");
  });

  for (const button of tabs) {
    button.onclick = () => {
      tab = button.dataset.tab;
      if (noticeTyping()) {
        render();
        draw();
      } else showTab();
    };
    button.onkeydown = (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const other = tabs.find((t) => t !== button);
      other.click();
      other.focus();
    };
  }
  input.addEventListener("input", showButtons);
  $("undo").onclick = undo;
  $("redo").onclick = redo;

  document.addEventListener("keydown", (e) => {
    const typing = e.target.matches?.("textarea, input:not([type=checkbox], [type=radio])");
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing) {
      const key = e.key.toLowerCase();
      if (key === "z" || key === "y") {
        e.preventDefault();
        if (key === "y" || e.shiftKey) redo();
        else undo();
      }
    }
    if (e.key === "Escape" && tab === "topics" && opened !== null) {
      document.activeElement?.blur(); // saves what was being typed
      close();
    }
  });

  return {
    open,
    opened: () => opened,
    // The text was replaced or rendered from outside.
    refresh() {
      noticeTyping();
      draw();
    },
    // The text was loaded, not typed, so there is nothing to undo.
    loaded() {
      known = input.value;
      draw();
    },
  };
}
