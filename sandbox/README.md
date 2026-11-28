# Guest-page sandbox

A working copy of Arbio's guest reservation page, filled with the reservations in
[`../data`](../data), so assistants can be built and demoed on a realistic, responsive page.

Every reservation gets its own page with its own apartment, address, dates, guest, payment
state, WiFi and check-in guide (gate, house door and apartment door with that
reservation's access codes). Guests who are in the apartment now see the "during your stay"
version. Guests who arrive later see the "before" version, where codes are still hidden.

## Run it

With Docker (from the repository root):

```sh
docker compose up --build        # http://localhost:8070
```

Or with Node 20+ (no install step, no dependencies):

```sh
node sandbox/server.mjs          # http://localhost:8070
node --test "sandbox/test/*.test.mjs"
```

Set `SANDBOX_PORT` to use another port with Docker, or `PORT` to use one with Node.

| URL | What |
|---|---|
| `/` | The interactive guest page of a guest arriving today (set `DEFAULT_RESERVATION` to change it) |
| `/reservations` | All 95 reservations, filterable and searchable: open any guest's page |
| `/stay/<reservationId>` | The guest page, e.g. `/stay/rsv-198d6c3f0eda` (arrives today, Lindenhof Studio 11) |
| `/stay/<reservationId>#/checkin-guide` | Directly on a screen: `#/checkin-guide`, `#/parking-guide`, `#/report-issue`, `#/faq` |
| `/api/stay/<reservationId>` | The page data for one reservation, as JSON |
| `/api/reservations` | Every reservation record, as JSON |
| `/data/<file>.json` | The data pack files, read-only (e.g. `/data/units.json`) |

The **☰ Screens** button (bottom left) comes from the original mock. It switches the page
into other states, such as a parking offer, registration pending or city tax due, and opens
pop-ups like online check-in or invoices. It's a demo tool, not part of the product.

## Put an assistant on the page

The sandbox has an assistant slot. It adds one `<script>` tag to every guest page and
forwards the assistant's API and WebSocket paths to wherever the assistant runs. To the
browser, the assistant lives on the page's own origin, as it would on the real site.

| Variable | Example | Meaning |
|---|---|---|
| `ASSISTANT_URL` | `http://host.docker.internal:8765` | Where the assistant's server runs |
| `ASSISTANT_SCRIPT` | `/genie/genie.js` | Script added to each guest page |
| `ASSISTANT_ATTRS` | `data-genie-site=arbio` | Extra attributes on that script tag |
| `ASSISTANT_PATHS` | `/genie/,/llm/,/ws/` | Path prefixes forwarded to `ASSISTANT_URL` (HTTP and WebSocket) |

Example with [Genie](https://github.com/crowlabsdotai/Genie) running on the host:

```sh
ASSISTANT_URL=http://host.docker.internal:8765 \
ASSISTANT_SCRIPT=/genie/genie.js \
ASSISTANT_ATTRS=data-genie-site=arbio \
docker compose up --build
```

## How it works

| Path | Role |
|---|---|
| `server.mjs` | HTTP server: pages, JSON, assistant slot (proxy) |
| `lib/guest-page.mjs` | Builds the page data for a reservation from `data/` (layer inheritance, check-in steps, access codes) |
| `lib/template.mjs` | Fills `{{tokens}}` in the page: `{{name}}` is escaped text, `{{json:name}}` is a script-safe JSON value |
| `web/guest-page.html` | The page template, generated from the mock |
| `tools/make_template.py` | Regenerates the template from a new version of the mock |

`tools/make_template.py` replaces the mock's demo values ("Bright Loft in Prenzlauer Berg",
"Lena Fischer", the codes) with tokens. It fails if one is missing, so a changed mock can't
silently keep demo data. It also removes the mock's embedded commercial fonts, which can't be
redistributed in a public repository. The page falls back to similar system fonts.

Times use the winter offset of Europe/Berlin (+01:00), which matches the snapshot. All data
is invented (see the main README).
