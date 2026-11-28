// Fills the guest-page template: {{name}} is HTML-escaped text, {{json:name}} is a JSON
// value placed inside the page's <script> (escaped so it can never close the script tag).
const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function render(template, data) {
  return template.replace(/\{\{(json:)?([a-zA-Z]+)\}\}/g, (_, json, key) => {
    if (!(key in data)) throw new Error(`template token {{${json ?? ""}${key}}} has no value`);
    const value = data[key];
    if (json) return JSON.stringify(value).replace(/</g, "\\u003c");
    return String(value ?? "").replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
  });
}
