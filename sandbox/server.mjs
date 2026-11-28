// Arbio guest-page sandbox: the guest reservation page, filled with a real reservation
// from data/, plus an "assistant slot" to test any assistant on it. No dependencies.
//
//   node sandbox/server.mjs                 -> http://localhost:8070
//
// Routes
//   /                            reservations to pick from (in-house and arriving first)
//   /stay/<reservationId>        the guest page for that reservation (#/checkin-guide etc. work)
//   /api/stay/<reservationId>    the same data as JSON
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
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { demoReservations, guestPage, loadData } from "./lib/guest-page.mjs";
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
  const rows = demoReservations(db)
    .map((r) => {
      const state = { during_stay: "In the apartment", pre_checkin: "Arriving soon", confirmed: "Upcoming" }[r.lifecycleState];
      return `<tr><td><a href="/stay/${r.resourceId}">${escapeHtml(r.guest.fullName)}</a></td><td>${escapeHtml(r.listingName)}</td>
        <td>${r.arrivalDate} → ${r.departureDate}</td><td>${state}</td><td>${escapeHtml(r.paymentState)}</td><td><code>${r.resourceId}</code></td></tr>`;
    })
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Arbio guest-page sandbox</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:1100px;padding:0 1rem;color:#121212}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.5rem;border-bottom:1px solid #e2e2e2;vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#6b6b6b}a{color:#121212;font-weight:600}code{font-size:12px;color:#6b6b6b}
.note{background:#f3f3f3;border-left:4px solid #ddf299;padding:.75rem 1rem;border-radius:6px}</style>
<h1>Arbio guest-page sandbox</h1>
<p class="note">Data snapshot: ${escapeHtml(db.meta.snapshotAt)} (all data invented). Pick a reservation to open its guest page.
${assistant.script ? `Assistant on the page: <code>${escapeHtml(assistant.script)}</code> via ${escapeHtml(assistant.url?.origin ?? "same origin")}.` : "No assistant configured (see sandbox/README.md)."}</p>
<table><thead><tr><th>Guest</th><th>Apartment</th><th>Stay</th><th>Status</th><th>Payment</th><th>Reservation</th></tr></thead><tbody>${rows}</tbody></table>`;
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
    if (url.pathname === "/") return send(res, 200, indexPage());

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
