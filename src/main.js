import { parse } from "yaml";
import "./style.css";
import { validateTopics, parseLinks, linkedGroups, padSpan, formatDate, assignLevels, isToday } from "./timeline.js";
import { escapeHtml, palette, untagged } from "./theme.js";
import { createEditor } from "./editor.js";
import { barPath, linkPath } from "./shapes.js";

let zoomLevel = 1;
const minZoom = 1;
const maxZoom = 10;
// What the last render drew, to tell when the vertical scroll should reset.
let drawn = "";
let overflowed = false;
// How rows are chosen: "connections" or "gravity". Only matters with links.
let sortMode = "connections";

const sortButtons = document.querySelectorAll("#sort-controls button");
for (const button of sortButtons)
  button.onclick = () => {
    sortMode = button.dataset.sort;
    for (const b of sortButtons)
      b.setAttribute("aria-pressed", String(b === button));
    render();
  };

// Hovering or focusing a linked bar shows its direct links and dims the bars
// they don't reach. Links of links stay hidden.
const timeline = document.getElementById("timeline");
function showLinks(element) {
  const hovered = element?.closest?.("[data-bar]")?.dataset;
  const id = hovered?.linked ? hovered.bar : undefined;
  const shown = new Set(id === undefined ? [] : [id, ...hovered.linked.split(" ")]);
  for (const bar of timeline.querySelectorAll("[data-bar]"))
    bar.classList.toggle("opacity-25", id !== undefined && !shown.has(bar.dataset.bar));
  for (const link of timeline.querySelectorAll("[data-link]"))
    link.classList.toggle("hidden", !link.dataset.link.split(" ").includes(id));
  for (const leaf of timeline.querySelectorAll("[data-leaf]"))
    leaf.classList.toggle("hidden", id !== undefined);
}
const focusedBar = () =>
  timeline.contains(document.activeElement) ? document.activeElement : null;
const openBar = () => timeline.querySelector('[aria-pressed="true"]');
const restingBar = () => focusedBar() ?? openBar();
timeline.addEventListener("pointerover", (e) =>
  showLinks(e.target.closest("[data-bar]") ?? restingBar())
);
timeline.addEventListener("pointerleave", () => showLinks(restingBar()));
timeline.addEventListener("focusin", (e) => showLinks(e.target));
timeline.addEventListener("focusout", (e) =>
  showLinks(timeline.contains(e.relatedTarget) ? e.relatedTarget : openBar())
);

// Clicking a bar, or pressing Enter or Space on it, opens it in the panel.
timeline.addEventListener("click", (e) => {
  const bar = e.target.closest("[data-topic]");
  if (bar) editor.open(Number(bar.dataset.topic));
});
timeline.addEventListener("keydown", (e) => {
  const bar = e.target.closest("[data-topic]");
  if (!bar || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  editor.open(Number(bar.dataset.topic), { focus: true });
});

// Outline the bar open in the panel, and show its links while no other bar is
// hovered or focused.
function markOpen({ reveal = false } = {}) {
  for (const bar of timeline.querySelectorAll("[data-topic]"))
    bar.setAttribute("aria-pressed", String(Number(bar.dataset.topic) === editor.opened()));
  const bar = openBar();
  if (bar && reveal) bar.scrollIntoView({ block: "nearest", inline: "nearest" });
  showLinks(restingBar());
}

function handleZoom(delta) {
  const oldZoom = zoomLevel;
  zoomLevel = Math.max(minZoom, Math.min(maxZoom, zoomLevel + delta));
  if (zoomLevel !== oldZoom) render();
}

document.getElementById("zoom-in").onclick = () => handleZoom(1);
document.getElementById("zoom-out").onclick = () => handleZoom(-1);

function renderTimeline(
  topics,
  links,
  minDate,
  maxDate,
  barHeight,
  barGap,
  xZoom,
  containerWidth,
  centred
) {
  const maxLevel = Math.max(...topics.map((t) => t.level));
  const totalHeight = (maxLevel + 1) * (barHeight + barGap) + 64; // room for the year rows at both ends

  // Responsive: inner timeline width is containerWidth * xZoom, min 800px
  const timelineWidth = Math.max(containerWidth * xZoom, 800);

  // Calculate year step to avoid label collision
  const totalYears = maxDate.getFullYear() - minDate.getFullYear() + 1;
  let yearStep = 1;
  if (totalYears / xZoom > 12) yearStep = 2;
  if (totalYears / xZoom > 24) yearStep = 5;
  if (totalYears / xZoom > 60) yearStep = 10;

  // Build year ticks (every yearStep years)
  const years = [];
  for (
    let y = minDate.getFullYear();
    y <= maxDate.getFullYear();
    y += yearStep
  )
    years.push(y);

  function dateToX(date) {
    return (
      ((date - minDate) / (maxDate - minDate)) * (timelineWidth - 80) +
      60
    );
  }

  // Screen box of each bar, measured from the top of a `totalHeight` canvas.
  const height = barHeight - 8;
  const boxes = new Map(
    topics.map((topic) => {
      const x = dateToX(topic.startDate);
      // Bars stack upwards from the bottom
      const bottom = 36 + topic.level * (barHeight + barGap);
      return [
        topic,
        {
          x,
          y: totalHeight - bottom - height,
          bottom,
          width: Math.max(dateToX(topic.endDate) - x, 4),
          height,
          level: topic.level,
        },
      ];
    })
  );

  const { neighbours } = linkedGroups(topics, links);
  const ids = new Map(topics.map((t, i) => [t, i]));

  const bar = (topic) => {
    const { x, bottom, width } = boxes.get(topic);
    const [fill, ink] =
      palette[Object.keys(palette).find((tag) => topic.tags?.includes(tag))] ??
      untagged;
    // Fuzzy edges fade out; so does the end of anything still running.
    const fade = Math.min(30, width / 3);
    const fuzzyStart = topic.tags?.includes("fuzzy-start");
    const fuzzyEnd = topic.tags?.includes("fuzzy-end") || isToday(topic.endDate);
    const mask =
      fuzzyStart || fuzzyEnd
        ? `mask-image:linear-gradient(to right, ${fuzzyStart ? "rgb(0 0 0/0.12)" : "#000"}, #000 ${fade}px, #000 calc(100% - ${fade}px), ${fuzzyEnd ? "rgb(0 0 0/0.12)" : "#000"});`
        : "";
    // In dark, a faded end turns dark behind dark ink, so keep the label off it.
    const inset = (faded) => (faded && ink === palette["Who?"][1] ? fade * 0.75 : 0);
    const linkedTo = neighbours.get(topic).map((t) => t.name);
    const tooltip = [
      topic.name,
      `(${formatDate(topic.startDate)} → ${formatDate(topic.endDate)})`,
      ...(topic.tags || []),
      ...(linkedTo.length ? [`linked to ${linkedTo.join(", ")}`] : []),
    ].join(" | ");
    const leaf =
      linkedTo.length && width >= 34
        ? `<svg data-leaf class="absolute top-1 right-1.5" width="9" height="9" viewBox="-4 -4 9 9" aria-hidden="true"><path d="M-4 3Q-3-4 4-3Q3 4-4 3Z" fill="${ink}" opacity="0.75"/></svg>`
        : "";
    return `
<div data-bar="${ids.get(topic)}" data-topic="${topic.index}" data-linked="${neighbours.get(topic).map((t) => ids.get(t)).join(" ")}" class="bar ${width < 28 ? "bar-short" : "z-10"} absolute flex items-center rounded-lg cursor-pointer text-sm font-semibold transition-opacity motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
    tabindex="0" role="button" aria-pressed="false" aria-label="${escapeHtml(tooltip)}"
    style="left:${x}px; bottom:${bottom}px; width:${width}px; height:${height}px; color:${ink};"
    title="${escapeHtml(tooltip)}">
    <svg class="absolute inset-0 overflow-visible" width="${width}" height="${height}" aria-hidden="true" style="${mask}"><path d="${barPath(width, height, String(topic.name))}" fill="${fill}"/></svg>
    ${leaf}
    ${
      width >= 24
        ? `<span class="relative w-full text-center overflow-hidden whitespace-nowrap text-ellipsis dark:pl-(--inset-start) dark:pr-(--inset-end)" style="--inset-start:${inset(fuzzyStart)}px; --inset-end:${inset(fuzzyEnd)}px;">${escapeHtml(topic.name)}</span>`
        : ""
    }
</div>
`;
  };

  // A link is faded wherever it crosses a bar that is not one of its two ends.
  const link = ([a, b], i) => {
    const d = linkPath(boxes.get(a), boxes.get(b));
    const others = topics
      .filter((t) => t !== a && t !== b)
      .map((t) => {
        const box = boxes.get(t);
        return `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="7" fill="#383838"/>`;
      })
      .join("");
    return `
    <g data-link="${ids.get(a)} ${ids.get(b)}" class="hidden">
      <mask id="link-mask-${i}" maskUnits="userSpaceOnUse" x="0" y="0" width="${timelineWidth}" height="${totalHeight}">
        <rect width="${timelineWidth}" height="${totalHeight}" fill="#fff"/>${others}
      </mask>
      <g mask="url(#link-mask-${i})" fill="none" stroke-linecap="round">
        <path d="${d}" class="stroke-paper" stroke-width="4" opacity="0.8"/>
        <path d="${d}" class="stroke-link" stroke-width="2"/>
      </g>
    </g>`;
  };

  // One row of year labels, stuck to the top or bottom edge (`pos`) of the
  // view while the rows scroll beneath it.
  const yearRow = (pos) => `
    <div class="sticky ${pos} shrink-0 w-full h-8 bg-paper pointer-events-none z-20">
      ${years
        .map(
          (year) =>
            `<span class="absolute ${pos} -translate-x-1/2 w-[50px] text-center whitespace-nowrap text-[12px] text-axis" style="left:${dateToX(new Date(year, 0, 1))}px;">${year}</span>`
        )
        .join("")}
    </div>`;

  return `
  <div class="relative h-full flex flex-col justify-between" style="width:${timelineWidth}px; min-height:${totalHeight}px;">
    <!-- Year Grid Lines -->
    <div class="absolute left-0 top-0 w-full h-full pointer-events-none z-0">
      ${years
        .map(
          (year) =>
            `<div class="absolute top-0 h-full w-px border-l border-grid" style="left:${dateToX(new Date(year, 0, 1))}px;"></div>`
        )
        .join("")}
    </div>
    <!-- Bars and links: centred vertically, or resting on the bottom edge -->
    <div class="absolute left-0 w-full ${centred ? "inset-y-0 my-auto" : "bottom-0"}" style="height:${totalHeight}px;">
    ${topics.map(bar).join("")}
    <!-- Links, shown on hover or focus -->
    <svg class="absolute left-0 bottom-0 pointer-events-none z-10" width="${timelineWidth}" height="${totalHeight}" aria-hidden="true">
      ${links.map(link).join("")}
    </svg>
    </div>
    <!-- Year Labels at Top -->
    ${yearRow("top-0")}
    <!-- Year Labels at Bottom -->
    ${yearRow("bottom-0")}
  </div>
`;
}

function render({ keepPlace = false } = {}) {
  const problemList = document.getElementById("topic-problems");
  problemList.innerHTML = "";
  const sortControls = document.getElementById("sort-controls");
  sortControls.hidden = true;
  const yamlText = document.getElementById("yaml-input").value;
  let data;
  try {
    data = parse(yamlText);
  } catch (e) {
    document.getElementById(
      "timeline"
    ).innerHTML = `<div class="text-error">YAML Parse Error: ${escapeHtml(e.message.split("\n")[0])}</div>`;
    return;
  }
  if (!data || !Array.isArray(data.topics)) {
    document.getElementById(
      "timeline"
    ).innerHTML = `<div class="text-error">No topics found in YAML.</div>`;
    return;
  }
  const { topics, problems } = validateTopics(data.topics);
  const { links, problems: linkProblems } = parseLinks(data.links, topics);
  problemList.innerHTML = [...problems, ...linkProblems]
    .map((p) => `<li>${escapeHtml(p)}</li>`)
    .join("");
  if (!topics.length) {
    document.getElementById(
      "timeline"
    ).innerHTML = `<div class="text-error">No topics to draw.</div>`;
    return;
  }
  const minDate = new Date(Math.min(...topics.map((t) => t.startDate)));
  const maxDate = padSpan(
    minDate,
    new Date(Math.max(...topics.map((t) => t.endDate)))
  );
  const byConnections = sortMode === "connections" && links.length > 0;
  assignLevels(topics, byConnections ? links : []);
  sortControls.hidden = !links.length;
  const barHeight = 36;
  const barGap = 2;
  const xZoom = zoomLevel;

  // Responsive: get the width of the timeline container (full screen width)
  const containerWidth =
    document.getElementById("timeline-wrapper").clientWidth ||
    window.innerWidth;

  const wrapper = document.getElementById("timeline-wrapper");
  const focused = focusedBar()?.dataset.topic;
  timeline.innerHTML = renderTimeline(
    topics,
    links,
    minDate,
    maxDate,
    barHeight,
    barGap,
    xZoom,
    containerWidth,
    byConnections
  );

  if (focused !== undefined)
    timeline.querySelector(`[data-topic="${focused}"]`)?.focus({ preventScroll: true });
  markOpen();

  // When the rows don't all fit, open where the layout starts: the middle for
  // connections, the bottom for gravity. Zooming, resizing and edits in the panel
  // keep the place.
  const hidden = wrapper.scrollHeight - wrapper.clientHeight;
  const key = `${sortMode}\n${yamlText}`;
  if ((key !== drawn && !keepPlace) || !overflowed)
    wrapper.scrollTop = byConnections ? hidden / 2 : hidden;
  drawn = key;
  overflowed = hidden > 0;

  // Keep the floating controls clear of the vertical scrollbar.
  const scrollbar = `${wrapper.offsetWidth - wrapper.clientWidth}px`;
  sortControls.style.right = scrollbar;
  document.getElementById("zoom-controls").style.right = scrollbar;
}

const editor = createEditor({ render, markOpen });

document.getElementById("render-btn").onclick = () => {
  render();
  editor.refresh();
};

window.addEventListener("resize", render);

// Example YAML for convenience
fetch(`${import.meta.env.BASE_URL}example.yml`)
  .then((response) => {
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    return response.text();
  })
  .then((yamlText) => {
    document.getElementById("yaml-input").value = yamlText;
    // Initial render
    render();
    editor.loaded();
  })
  .catch((e) => {
    console.error("Error fetching example.yml:", e);
    document.getElementById("yaml-input").placeholder =
      "Could not load example.yml. Please paste your YAML here...";
    // Initial render, to show the empty state or error
    render();
    editor.loaded();
  });
