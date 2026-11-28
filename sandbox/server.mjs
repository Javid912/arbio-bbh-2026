// Arbio guest-page sandbox: the guest reservation page, filled with a real reservation
// from data/, plus an "assistant slot" to test any assistant on it. No dependencies.
//
//   node sandbox/server.mjs                 -> http://localhost:8070
//
// Routes
//   /                            the guest page of DEFAULT_RESERVATION (a guest arriving today)
//   /reservations                all reservations, filterable, to open any guest's page
//   /stay/<reservationId>        the guest page for that reservation (#/checkin-guide etc. work)
//   /api/stay/<reservationId>    the same data as JSON
//   /api/reservations            every reservation (raw records)
//   /data/<file>.json            the data pack files, read-only
//   /healthz                     liveness
//
// Assistant slot (optional, see sandbox/README.md):
//   ASSISTANT_URL     where the assistant's server runs, e.g. http://host.docker.internal:8765
//   ASSISTANT_SCRIPT  script added to every guest page, e.g. /genie/genie.js
//   ASSISTANT_ATTRS   extra attributes on that tag, e.g. data-genie-site=arbio
//   ASSISTANT_PATHS   comma-separated path prefixes proxied to ASSISTANT_URL (HTTP and
//                     WebSocket), so the assistant runs on the page's own origin like it
//                     would on the real site. Default: /genie/,/llm/,/ws/
import { createServer, request as httpRequest } from "node:http";
import { connect } from "node:net";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { STATE_LABELS, demoReservations, guestPage, loadData } from "./lib/guest-page.mjs";
import { render } from "./lib/template.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR ?? join(HERE, "..", "data");
const PORT = Number(process.env.PORT ?? 8070);

const assistant = {
  url: process.env.ASSISTANT_URL ? new URL(process.env.ASSISTANT_URL) : null,
  script: process.env.ASSISTANT_SCRIPT ?? "",
  attrs: process.env.ASSISTANT_ATTRS ?? "",
  paths: (process.env.ASSISTANT_PATHS ?? "/genie/,/llm/,/ws/").split(",").map((p) => p.trim()).filter(Boolean),
};

const db = loadData(DATA_DIR);
// Opened at "/": a guest arriving on the snapshot day (Lindenhof Studio 11).
const DEFAULT_RESERVATION = process.env.DEFAULT_RESERVATION ?? "rsv-198d6c3f0eda";
const DATA_FILES = readdirSync(DATA_DIR).filter((f) => f.endsWith(".json")).sort();
const template = readFileSync(join(HERE, "web", "guest-page.html"), "utf8");

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function assistantTag() {
  if (!assistant.script) return "";
  const attrs = assistant.attrs
    .split(/\s+/)
    .filter(Boolean)
    .map((pair) => {
      const [name, ...value] = pair.split("=");
      return /^[a-z][a-z0-9-]*$/i.test(name) ? ` ${name}="${escapeHtml(value.join("="))}"` : "";
    })
    .join("");
  return `<script type="module" src="${escapeHtml(assistant.script)}"${attrs}></script>`;
}

function stayPage(id) {
  const data = guestPage(db, id);
  if (!data) return null;
  const html = render(template, data);
  const tag = assistantTag();
  const end = html.lastIndexOf("</body>");
  return tag && end >= 0 ? `${html.slice(0, end)}${tag}\n${html.slice(end)}` : html;
}

function indexPage() {
  const all = demoReservations(db);
  const counts = Object.groupBy(all, (r) => r.lifecycleState);
  const chips = [`<button data-state="" aria-pressed="true">All (${all.length})</button>`]
    .concat(
      Object.entries(STATE_LABELS)
        .filter(([state]) => counts[state])
        .map(([state, label]) => `<button data-state="${state}" aria-pressed="false">${label} (${counts[state].length})</button>`),
    )
    .join("");
  const rows = all
    .map((r) => {
      const search = `${r.guest.fullName} ${r.listingName} ${r.resourceId} ${r.channelName}`.toLowerCase();
      return `<tr data-state="${r.lifecycleState}" data-search="${escapeHtml(search)}">
        <td><a href="/stay/${r.resourceId}">${escapeHtml(r.guest.fullName)}</a></td><td>${escapeHtml(r.listingName)}</td>
        <td>${r.arrivalDate} → ${r.departureDate}</td><td>${STATE_LABELS[r.lifecycleState] ?? escapeHtml(r.lifecycleState)}</td>
        <td>${escapeHtml(r.paymentState)}</td><td>${escapeHtml(r.channelName)}</td>
        <td><code>${r.resourceId}</code> · <a class="json" href="/api/stay/${r.resourceId}">JSON</a></td></tr>`;
    })
    .join("");
  const files = DATA_FILES.map((f) => `<a href="/data/${f}">${f}</a>`).join(" · ");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Arbio guest-page sandbox</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:1200px;padding:0 1rem;color:#121212}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.5rem;border-bottom:1px solid #e2e2e2;vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#6b6b6b}a{color:#121212;font-weight:600}code{font-size:12px;color:#6b6b6b}
a.json{font-size:12px;font-weight:500;color:#6b6b6b}
.note{background:#f3f3f3;border-left:4px solid #ddf299;padding:.75rem 1rem;border-radius:6px}
.bar{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin:1.25rem 0}
.bar button{font:inherit;font-size:13px;padding:.35rem .8rem;border-radius:999px;border:1px solid #d0d0d0;background:#fff;cursor:pointer}
.bar button[aria-pressed=true]{background:#121212;color:#fff;border-color:#121212}
.bar input{font:inherit;padding:.4rem .8rem;border-radius:999px;border:1px solid #d0d0d0;min-width:16rem;margin-left:auto}
@media (max-width:700px){td:nth-child(5),td:nth-child(6),th:nth-child(5),th:nth-child(6){display:none}.bar input{margin-left:0;width:100%}}</style>
<h1>Arbio guest-page sandbox</h1>
<p class="note">Data snapshot: ${escapeHtml(db.meta.snapshotAt)} (all data invented). Pick a reservation to open its guest page.
${assistant.script ? `Assistant on the page: <code>${escapeHtml(assistant.script)}</code> via ${escapeHtml(assistant.url?.origin ?? "same origin")}.` : "No assistant on the pages."}
<br>Raw data: ${files}</p>
<div class="bar">${chips}<input type="search" placeholder="Search guest, apartment, id…" aria-label="Search reservations"></div>
<table><thead><tr><th>Guest</th><th>Apartment</th><th>Stay</th><th>Status</th><th>Payment</th><th>Channel</th><th>Reservation</th></tr></thead><tbody>${rows}</tbody></table>
<script>
const rows=[...document.querySelectorAll("tbody tr")],chips=[...document.querySelectorAll(".bar button")],q=document.querySelector(".bar input");let state="";
function apply(){const t=q.value.trim().toLowerCase();rows.forEach(r=>{r.hidden=(state&&r.dataset.state!==state)||(t&&!r.dataset.search.includes(t))})}
chips.forEach(c=>c.addEventListener("click",()=>{state=c.dataset.state;chips.forEach(x=>x.setAttribute("aria-pressed",String(x===c)));apply()}));q.addEventListener("input",apply);
</script>`;
}

function send(res, status, body, type = "text/html; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

const proxied = (path) => assistant.url && assistant.paths.some((p) => path.startsWith(p));

function proxyHttp(req, res) {
  const upstream = httpRequest(
    {
      host: assistant.url.hostname,
      port: assistant.url.port || 80,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: assistant.url.host },
    },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => send(res, 502, JSON.stringify({ error: "assistant unreachable" }), "application/json"));
  req.pipe(upstream);
}

function proxyUpgrade(req, socket, head) {
  const upstream = connect(Number(assistant.url.port || 80), assistant.url.hostname, () => {
    const headers = Object.entries({ ...req.headers, host: assistant.url.host })
      .map(([k, v]) => `${k}: ${v}`)
      .join("\r\n");
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const close = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.on("error", close);
  socket.on("error", close);
}

export function createSandboxServer() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (proxied(url.pathname)) return proxyHttp(req, res);
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", "text/plain");
    if (url.pathname === "/healthz") return send(res, 200, "ok", "text/plain");
    if (url.pathname === "/") {
      res.writeHead(302, { location: `/stay/${DEFAULT_RESERVATION}` });
      return res.end();
    }
    if (url.pathname === "/reservations") return send(res, 200, indexPage());
    if (url.pathname === "/api/reservations") return send(res, 200, JSON.stringify(demoReservations(db), null, 2), "application/json");
    const file = url.pathname.match(/^\/data\/([a-z_]+\.json)$/);
    if (file && DATA_FILES.includes(file[1])) {
      return send(res, 200, readFileSync(join(DATA_DIR, file[1]), "utf8"), "application/json; charset=utf-8");
    }

    const stay = url.pathname.match(/^\/(api\/)?stay\/(rsv-[0-9a-f]{12})\/?$/);
    if (stay) {
      if (stay[1]) {
        const data = guestPage(db, stay[2]);
        return data ? send(res, 200, JSON.stringify(data, null, 2), "application/json") : send(res, 404, "{}", "application/json");
      }
      const page = stayPage(stay[2]);
      return page ? send(res, 200, page) : send(res, 404, "Unknown reservation", "text/plain");
    }
    return send(res, 404, "Not found", "text/plain");
  });
  server.on("upgrade", (req, socket, head) => {
    if (proxied(new URL(req.url, "http://localhost").pathname)) return proxyUpgrade(req, socket, head);
    socket.destroy();
  });
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createSandboxServer().listen(PORT, () => {
    console.log(`Arbio guest-page sandbox on http://localhost:${PORT}`);
    if (assistant.script) console.log(`Assistant: ${assistant.script} (proxying ${assistant.paths.join(" ")} to ${assistant.url?.origin})`);
  });
}
