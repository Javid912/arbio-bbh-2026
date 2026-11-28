#!/usr/bin/env python3
"""Turn the static guest-page mock into the sandbox template (run once per new mock).

    python3 sandbox/tools/make_template.py path/to/guest-reservation-page-mock.html

- Removes the embedded commercial fonts (not ours to redistribute) and falls back to
  similar system fonts. Layout and everything else stay as in the mock.
- Replaces the mock's hard-coded demo values with {{tokens}} that sandbox/server.mjs fills
  from data/*.json for the chosen reservation. `{{name}}` is HTML-escaped text,
  `{{json:name}}` is a JSON value inside the page's script.

Every replacement must match: if the mock changes, this script fails instead of silently
leaving demo values in place.
"""

from __future__ import annotations

import pathlib
import re
import sys

OUT = pathlib.Path(__file__).resolve().parents[1] / "web" / "guest-page.html"

# (literal in the mock, replacement, expected number of matches or None for "at least one")
REPLACEMENTS: list[tuple[str, str, int | None]] = [
    # fonts: system fallbacks close to the originals
    ('--font-neue-haas: "Neue Haas Grotesk Display Pro";', '--font-neue-haas: "Helvetica Neue", Helvetica, Arial;', 1),
    ('--font-abc-monument: "ABC Monument Grotesk Mono";', '--font-abc-monument: ui-monospace, "SF Mono", Menlo;', 1),
    # stay
    ("Bright Loft in Prenzlauer Berg", "{{listingName}}", None),
    ("Kastanienallee 42, 10435 Berlin, Germany", "{{address}}", None),
    ("query=52.5386,13.4096", "query={{geo}}", 1),
    ("Fri, Dec 11", "{{arrivalLabel}}", None),
    ("Mon, Dec 14", "{{departureLabel}}", None),
    ('date-time">3pm', 'date-time">{{checkInTime}}', 1),
    ('date-time">11am', 'date-time">{{checkOutTime}}', 1),
    ("Arrival at 3pm", "Arrival at {{checkInTime}}", 1),
    ("Departure at 11am", "Departure at {{checkOutTime}}", 1),
    ("See you on Dec 11!", "See you soon!", 1),
    ("Arbio-Kastanie42", "{{wifiName}}", None),
    ("loft-berlin-2026", "{{wifiPassword}}", None),
    # guest and booking
    ("Lena Fischer", "{{guestName}}", None),
    ('Log out">LF</button>', 'Log out">{{initials}}</button>', 1),
    ('chekinGuest(1, "Lena", "Fischer")', "chekinGuest(1, {{json:firstName}}, {{json:lastName}})", 1),
    ("2 guests", "{{guestsLabel}}", None),
    ("rsv-7f3a9c21e4b0", "{{reservationId}}", None),
    ('status-badge">Paid<', 'status-badge">{{paymentLabel}}<', 1),
    ("Free cancellation until Fri, Dec 4", "{{cancellationLabel}}", 1),
    ('total-value">€550.03', 'total-value">{{totalPrice}}', 1),
    ('<span class="amt">€514.00</span>', '<span class="amt">{{stayPrice}}</span>', 1),
    ("ETA: 4pm ETD: 10am", "{{etaLabel}}", 1),
    # page state and the check-in guide, driven by the reservation
    ('phase: "before"', "phase: {{json:phase}}", 1),
    ("Date.UTC(2026, 11, 11, 14, 0, 0); // Dec 11, 15:00 Berlin", "{{json:arrivalEpochMs}};", 1),
]

STEPS = re.compile(r"var STEPS = \[.*?\n\t\];", re.S)
FONT_FACE = re.compile(r"@font-face\s*\{[^}]*\}\s*")


def transform(page: str) -> str:
    page, fonts = FONT_FACE.subn("", page)
    if fonts != 3:
        raise SystemExit(f"expected 3 embedded @font-face rules, found {fonts}")
    for literal, replacement, expected in REPLACEMENTS:
        count = page.count(literal)
        if count == 0 or (expected is not None and count != expected):
            raise SystemExit(f"{literal!r}: found {count}, expected {expected or 'at least 1'}")
        page = page.replace(literal, replacement)
    page, steps = STEPS.subn("var STEPS = {{json:steps}};", page)
    if steps != 1:
        raise SystemExit("could not find the STEPS array of the check-in guide")
    return page


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    source = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
    OUT.write_text(transform(source), encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
