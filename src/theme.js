export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
}

// Bar fill and label colour by tag.
export const palette = {
  "Who?": ["#dfb060", "#33260b"],
  "Where?": ["#52704f", "#ffffff"],
  "What?": ["#4a6785", "#ffffff"],
};
export const untagged = ["#6e6b62", "#ffffff"];
