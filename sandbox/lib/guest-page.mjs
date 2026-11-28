// Builds what the guest page shows for one reservation, from the data pack in data/.
//
// Inheritance follows the data pack's README: a unit inherits from its building, property
// and city, and its own values win. Check-in steps are collected from every layer and
// ordered; access codes come from smart_locks.accessCodes for this reservation.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const TZ_OFFSET = "+01:00"; // Europe/Berlin and Europe/Vienna in winter (the snapshot is in November)

export function loadData(dir) {
  const read = (name) => JSON.parse(readFileSync(join(dir, name), "utf8"));
  const layers = [...read("properties.json"), ...read("units.json")];
  const locks = read("smart_locks.json");
  return {
    meta: read("_meta.json"),
    reservations: read("reservations.json"),
    byPmsId: new Map(layers.map((l) => [l.pmsId, l])),
    units: new Map(layers.filter((l) => l.layer === "unit").map((u) => [u.resourceId, u])),
    accessCodes: locks.accessCodes,
  };
}

/** The unit and its ancestors, nearest first: [unit, building, property, city]. */
export function lineage(db, unit) {
  const chain = [];
  for (let node = unit; node; node = node.parent ? db.byPmsId.get(node.parent) : null) chain.push(node);
  return chain;
}

/** First non-empty value of `pick(layer)` going up the chain (the unit's own value wins). */
const inherited = (chain, pick) => chain.map(pick).find((v) => v !== null && v !== undefined);

// ---- formatting --------------------------------------------------------------------------

const day = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export function clock(hhmm) {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  const hour = h % 12 || 12;
  return m ? `${hour}:${String(m).padStart(2, "0")}${suffix}` : `${hour}${suffix}`;
}

const euro = (n) => `€${Number(n ?? 0).toFixed(2)}`;

const PAYMENT_LABELS = {
  paid: "Paid", partially_paid: "Partially paid", pending: "Pending", awaiting_charge: "Awaiting charge",
  payment_invalid: "Payment invalid", charge_failed: "Charge failed", refunded: "Refunded",
  partially_refunded: "Partially refunded",
};

export function cancellationLabel(policy, arrivalDate) {
  const days = { flexible_until_7_days: 7, flexible_until_3_days: 3 }[policy];
  if (days) {
    const until = new Date(`${arrivalDate}T12:00:00Z`);
    until.setUTCDate(until.getUTCDate() - days);
    return `Free cancellation until ${day(until.toISOString().slice(0, 10))}`;
  }
  if (policy === "non_refundable") return "Non-refundable booking";
  return "Moderate cancellation policy: see the terms of your booking";
}

// ---- check-in guide ------------------------------------------------------------------------

const ART = { main_gate: "facade", building_door: "keypad", apartment_door: "door" };

function codeFor(db, reservationId, lockId) {
  const codes = db.accessCodes.filter(
    (c) => c.reservationResourceId === reservationId && c.smartLockResourceId === lockId && c.status !== "expired",
  );
  return codes[0]?.code ?? null;
}

function methodFor(db, reservationId, step) {
  const lock = step.lock ?? {};
  const instructions = step.accessMethods.map((m) => m.instructions).filter(Boolean).join(" ");
  if (lock.type === "smart_lock") {
    const code = codeFor(db, reservationId, lock.smartLockResourceId) ?? "----";
    return lock.provider === "vendor_b"
      ? { lockType: "nuki", subtype: ["keypad"], smartlock: true, code }
      : { lockType: "non_nuki_keypad", code };
  }
  if (lock.type === "keypad") return { lockType: "non_nuki_keypad", code: lock.defaultCode ?? "----" };
  if (lock.type === "physical_key") {
    return { lockType: "physical_key", storageType: lock.storageType ?? undefined, code: lock.defaultCode ?? "", additionalInfo: instructions };
  }
  return null;
}

export function checkInSteps(db, reservation, chain) {
  const all = chain
    .flatMap((layer) => layer.accessInfo?.checkInSteps ?? [])
    .filter((s) => s.lock?.isVisible !== false)
    .sort((a, b) => a.order - b.order);
  const steps = [];
  for (const step of all) {
    const method = methodFor(db, reservation.resourceId, step);
    if (step.lock?.classification === "backup") {
      // The page shows a backup next to the primary way through the same door.
      const primary = steps.findLast((s) => s.accessPoint === step.accessPoint);
      if (primary && method) primary.backup = method;
      continue;
    }
    steps.push({
      accessPoint: step.accessPoint,
      type: method ? "with-access-method" : "default",
      art: ART[step.accessPoint] ?? "door",
      title: step.name,
      description: [step.description, step.accessMethods.map((m) => m.instructions).join(" ")].filter(Boolean).join(" "),
      ...(method ? { method } : {}),
    });
  }
  const unit = chain[0];
  steps.push({
    type: "default",
    art: "living",
    title: "Make yourself at home",
    description: unit.profile?.locationInBuilding
      ? `${unit.profile.locationInBuilding}. ${unit.profile.description ?? ""}`.trim()
      : unit.profile?.description ?? "Welcome!",
  });
  return steps.map((s, i) => ({ ...s, order: i + 1 }));
}

// ---- the page --------------------------------------------------------------------------

export function guestPage(db, reservationId) {
  const reservation = db.reservations.find((r) => r.resourceId === reservationId);
  if (!reservation) return null;
  const unit = db.units.get(reservation.unitResourceId);
  const chain = lineage(db, unit);
  const address = inherited(chain, (l) => l.profile?.address);
  const city = chain.at(-1);
  const wifi = inherited(chain, (l) => l.profile?.wifiDetails);
  const guest = reservation.guest;
  const guests = guest.composition?.numberOfGuests ?? 1;
  const trip = guest.trip ?? {};

  return {
    reservationId: reservation.resourceId,
    listingName: unit.profile?.name ?? reservation.listingName,
    address: address ? `${address.fullAddress}, ${city?.country === "AT" ? "Austria" : "Germany"}` : reservation.listingName,
    geo: address?.geoLocation ? `${address.geoLocation.lat},${address.geoLocation.lng}` : "",
    arrivalLabel: day(reservation.arrivalDate),
    departureLabel: day(reservation.departureDate),
    checkInTime: clock(reservation.checkInTime),
    checkOutTime: clock(reservation.checkOutTime),
    etaLabel: `ETA: ${clock(trip.estimatedArrivalTime) || clock(reservation.checkInTime)} ETD: ${clock(trip.estimatedDepartureTime) || clock(reservation.checkOutTime)}`,
    wifiName: wifi?.ssid ?? "Ask us",
    wifiPassword: wifi?.password ?? "Ask us",
    guestName: guest.fullName,
    initials: `${guest.firstName?.[0] ?? ""}${guest.lastName?.[0] ?? ""}`.toUpperCase(),
    firstName: guest.firstName,
    lastName: guest.lastName,
    guestsLabel: `${guests} ${guests === 1 ? "guest" : "guests"}`,
    paymentLabel: PAYMENT_LABELS[reservation.paymentState] ?? reservation.paymentState,
    cancellationLabel: cancellationLabel(reservation.cancellationPolicy, reservation.arrivalDate),
    totalPrice: euro(reservation.totalPrice),
    stayPrice: euro(reservation.pricing?.accommodation),
    phase: reservation.lifecycleState === "during_stay" ? "during" : "before",
    arrivalEpochMs: Date.parse(`${reservation.arrivalDate}T${reservation.checkInTime ?? "15:00"}:00${TZ_OFFSET}`),
    steps: checkInSteps(db, reservation, chain),
  };
}

export const STATE_LABELS = {
  during_stay: "In the apartment",
  pre_checkin: "Arriving soon",
  confirmed: "Upcoming",
  booked: "Booked",
  post_checkout: "Checked out",
  completed: "Completed",
  cancelled: "Cancelled",
  expired: "Expired",
  no_show: "No-show",
};

/** All reservations, the most relevant first: in-house, arriving, upcoming, then the past. */
export function demoReservations(db) {
  const order = Object.keys(STATE_LABELS);
  const rank = (r) => (order.includes(r.lifecycleState) ? order.indexOf(r.lifecycleState) : order.length);
  return [...db.reservations].sort((a, b) => rank(a) - rank(b) || a.arrivalDate.localeCompare(b.arrivalDate));
}
