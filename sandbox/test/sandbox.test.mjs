import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { cancellationLabel, clock, demoReservations, guestPage, loadData } from "../lib/guest-page.mjs";
import { render } from "../lib/template.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const db = loadData(join(HERE, "..", "..", "data"));
const template = readFileSync(join(HERE, "..", "web", "guest-page.html"), "utf8");

test("every demo reservation renders a complete page", () => {
  const list = demoReservations(db);
  assert.ok(list.length > 10);
  for (const r of list) {
    const html = render(template, guestPage(db, r.resourceId));
    assert.doesNotMatch(html, /\{\{/, `unfilled token for ${r.resourceId}`);
    assert.match(html, new RegExp(r.guest.lastName));
  }
});

test("a Lindenhof stay gets gate, house door and apartment steps with its own codes", () => {
  const page = guestPage(db, "rsv-198d6c3f0eda"); // Daniel Okafor, Lindenhof Studio 11, arriving today
  assert.equal(page.listingName, "Lindenhof Studio 11");
  assert.match(page.address, /^Lindenhofer Straße 38, 10437 Berlin, Germany$/);
  assert.equal(page.wifiName, "Lindenhof-11");
  const titles = page.steps.map((s) => s.title);
  assert.equal(titles.at(-1), "Make yourself at home");
  const door = page.steps.find((s) => s.accessPoint === "apartment_door");
  assert.equal(door.method.lockType, "nuki");
  assert.match(door.method.code, /^\d{4,8}$/);
  assert.ok(door.backup, "backup key attached to the apartment door step");
  assert.deepEqual(page.steps.map((s) => s.order), page.steps.map((_, i) => i + 1));
});

test("in-house guests see the 'during' phase", () => {
  assert.equal(guestPage(db, "rsv-3eeb36b503f1").phase, "during");
  assert.equal(guestPage(db, "rsv-198d6c3f0eda").phase, "before");
});

test("formatting helpers", () => {
  assert.equal(clock("15:00"), "3pm");
  assert.equal(clock("10:30"), "10:30am");
  assert.equal(clock("12:00"), "12pm");
  assert.equal(cancellationLabel("flexible_until_7_days", "2026-12-11"), "Free cancellation until Fri, Dec 4");
  assert.equal(cancellationLabel("non_refundable", "2026-12-11"), "Non-refundable booking");
});

test("template escapes text and keeps JSON script-safe", () => {
  assert.equal(render("<p>{{a}}</p>", { a: '<b>"x"</b>' }), "<p>&lt;b&gt;&quot;x&quot;&lt;/b&gt;</p>");
  assert.equal(render("var x = {{json:a}};", { a: "</script>" }), 'var x = "\\u003c/script>";');
  assert.throws(() => render("{{missing}}", {}), /no value/);
});
