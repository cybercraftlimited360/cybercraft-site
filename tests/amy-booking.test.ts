import { test } from "node:test";
import assert from "node:assert/strict";
import { createBooking, savePartialLead, type BookingStore, type BookingInput } from "../src/lib/amy-booking.ts";
import { redactPII, debugTranscriptsEnabled, logEvent, shortSid } from "../src/lib/amy-log.ts";

function memStore(opts: { failSetOn?: string } = {}): BookingStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T>(k: string) { return (data.has(k) ? (JSON.parse(JSON.stringify(data.get(k))) as T) : null); },
    async set(k: string, v: unknown) { if (opts.failSetOn === k) throw new Error("boom"); data.set(k, JSON.parse(JSON.stringify(v))); },
    async setIfAbsent(k: string, v: unknown) { if (data.has(k)) return false; data.set(k, v); return true; },
    async del(k: string) { data.delete(k); },
  };
}
const base: BookingInput = { callSid: "CA111", name: "Pat", company: "Acme", kind: "email", email: "Pat@Acme.com", emailVerified: true, phone: "+17135551234", phoneVerified: false, timePreference: "Tuesday morning" };

test("booking: success persists a verified booking and lead", async () => {
  const s = memStore();
  const r = await createBooking(s, base);
  assert.ok(r.ok && !r.duplicate);
  const b = (await s.get<Array<Record<string, unknown>>>("amy:bookings"))!;
  assert.equal(b.length, 1); assert.equal(b[0].email, "pat@acme.com"); assert.equal(b[0].emailVerified, true); assert.equal(b[0].phoneVerified, false);
  const l = (await s.get<Array<Record<string, unknown>>>("leads:all"))!;
  assert.equal(l[0].status, "booked");
});
test("booking: same call twice never double-books", async () => {
  const s = memStore();
  await createBooking(s, base);
  const r2 = await createBooking(s, base);
  assert.ok(r2.ok && r2.duplicate);
  assert.equal(((await s.get<unknown[]>("amy:bookings")) ?? []).length, 1);
});
test("booking: same person and slot from a second call is a duplicate", async () => {
  const s = memStore();
  await createBooking(s, base);
  const r2 = await createBooking(s, { ...base, callSid: "CA222", timePreference: "tuesday  MORNING" });
  assert.ok(r2.ok && r2.duplicate);
  assert.equal(((await s.get<unknown[]>("amy:bookings")) ?? []).length, 1);
});
test("booking: different slot is allowed", async () => {
  const s = memStore();
  await createBooking(s, base);
  const r2 = await createBooking(s, { ...base, callSid: "CA333", timePreference: "Friday afternoon" });
  assert.ok(r2.ok && !r2.duplicate);
});
test("booking: unverified email is refused", async () => {
  const r = await createBooking(memStore(), { ...base, emailVerified: false });
  assert.deepEqual(r, { ok: false, error: "unverified_contact" });
});
test("booking: unverified phone is refused for callbacks", async () => {
  const r = await createBooking(memStore(), { ...base, kind: "callback", email: undefined, emailVerified: false, phoneVerified: false });
  assert.equal(r.ok, false);
});
test("booking: confirmed callback saves phone, no email", async () => {
  const s = memStore();
  const r = await createBooking(s, { ...base, kind: "callback", email: undefined, emailVerified: false, phoneVerified: true });
  assert.ok(r.ok);
  const b = (await s.get<Array<Record<string, unknown>>>("amy:bookings"))!;
  assert.equal(b[0].email, ""); assert.equal(b[0].phone, "+17135551234"); assert.equal(b[0].phoneVerified, true);
});
test("booking: storage failure returns ok:false (so Amy must not claim success) and can be retried", async () => {
  const s = memStore({ failSetOn: "amy:bookings" });
  const r = await createBooking(s, base);
  assert.equal(r.ok, false);
  assert.equal(s.data.has("amy:booked:CA111"), false);
});
test("partial lead: saved unverified", async () => {
  const s = memStore();
  assert.equal(await savePartialLead(s, { callSid: "CA9", name: "Pat", company: "Acme", emailCandidate: "pat@acme.com", phoneCandidate: "+17135551234" }), "saved");
  const l = (await s.get<Array<Record<string, unknown>>>("leads:all"))!;
  assert.equal(l[0].emailVerified, false); assert.equal(l[0].phoneVerified, false); assert.equal(l[0].status, "partial");
});
test("partial lead: not saved twice, nor after a booking, nor when empty", async () => {
  const s = memStore();
  await savePartialLead(s, { callSid: "CA9", name: "", company: "", emailCandidate: "a@b.com" });
  assert.equal(await savePartialLead(s, { callSid: "CA9", name: "", company: "", emailCandidate: "a@b.com" }), "skipped");
  await createBooking(s, base);
  assert.equal(await savePartialLead(s, { callSid: "CA111", name: "", company: "", emailCandidate: "x@y.com" }), "skipped");
  assert.equal(await savePartialLead(s, { callSid: "CA5", name: "", company: "" }), "skipped");
});
test("booking upgrades an earlier partial lead instead of duplicating it", async () => {
  const s = memStore();
  await savePartialLead(s, { callSid: "CA111", name: "Pat", company: "Acme", emailCandidate: "pat@acme.com" });
  await s.del("amy:booked:CA111");
  await createBooking(s, base);
  const l = (await s.get<Array<Record<string, unknown>>>("leads:all"))!;
  assert.equal(l.length, 1); assert.equal(l[0].emailVerified, true);
});

test("log: redacts emails and numbers", () => {
  assert.equal(redactPII("reach me at saad@gmail.com or +1 (913) 240-6124 code 123456"), "reach me at [email] or [number] code [digits]");
});
test("log: events are redacted and structured", () => {
  const lines: string[] = [];
  logEvent("amy_turn", { sid: shortSid("CA1234567890abcdef"), note: "email saad@gmail.com", conf: 0.8 }, (l) => lines.push(l));
  const o = JSON.parse(lines[0]);
  assert.equal(o.sid, "abcdef"); assert.equal(o.note, "email [email]"); assert.equal(o.conf, 0.8);
});
test("log: raw transcript debugging is off by default", () => assert.equal(debugTranscriptsEnabled("+19132406124", {}), false));
test("log: raw debugging needs allowlisted number AND a near-future expiry", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const env = { AMY_DEBUG_UNTIL: "2026-12-17T18:00:00Z", AMY_DEBUG_NUMBERS: "+19132406124, +17135551234" };
  assert.equal(debugTranscriptsEnabled("+19132406124", env, now), true);
  assert.equal(debugTranscriptsEnabled("+15550001111", env, now), false);
  assert.equal(debugTranscriptsEnabled("+19132406124", { ...env, AMY_DEBUG_UNTIL: "2026-12-17T11:00:00Z" }, now), false);
  assert.equal(debugTranscriptsEnabled("+19132406124", { ...env, AMY_DEBUG_UNTIL: "2026-12-30T00:00:00Z" }, now), false);
});

// ---------- Concurrency ----------
// Model of Redis command semantics: every command is atomic at one instant, but commands from concurrent
// callers interleave in arbitrary order because each takes a random amount of "network" time.
import { withLock, type StoredBooking } from "../src/lib/amy-booking.ts";
function redisModel(): BookingStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  const net = () => new Promise<void>((r) => setTimeout(r, Math.random() * 4));
  return {
    data,
    async get<T>(k: string) { await net(); const v = data.get(k); return v === undefined ? null : (JSON.parse(JSON.stringify(v)) as T); },
    async set(k: string, v: unknown) { await net(); data.set(k, JSON.parse(JSON.stringify(v))); return "OK"; },
    async setIfAbsent(k: string, v: unknown) { await net(); if (data.has(k)) return false; data.set(k, v); return true; },
    async del(k: string) { await net(); data.delete(k); },
  };
}
const mk = (i: number, over: Partial<BookingInput> = {}): BookingInput => ({ ...base, callSid: `CAc${i}`, email: `person${i}@example.com`, timePreference: `slot ${i}`, ...over });

test("concurrency control: an UNLOCKED read-modify-write loses entries (proves the model sees the race)", async () => {
  const s = redisModel();
  await Promise.all(Array.from({ length: 40 }, async (_, i) => {
    const all = (await s.get<number[]>("list")) ?? []; all.push(i); await s.set("list", all);
  }));
  assert.ok(((await s.get<number[]>("list")) ?? []).length < 40);
});
test("concurrency: 40 simultaneous bookings from different callers lose nothing", async () => {
  const s = redisModel();
  const res = await Promise.all(Array.from({ length: 40 }, (_, i) => createBooking(s, mk(i))));
  assert.ok(res.every((r) => r.ok && !r.duplicate));
  assert.equal(((await s.get<StoredBooking[]>("amy:bookings")) ?? []).length, 40);
  assert.equal(((await s.get<unknown[]>("leads:all")) ?? []).length, 40);
});
test("concurrency: 25 simultaneous requests for the SAME call create exactly one booking", async () => {
  const s = redisModel();
  const res = await Promise.all(Array.from({ length: 25 }, () => createBooking(s, base)));
  assert.ok(res.every((r) => r.ok));
  assert.equal(res.filter((r) => r.ok && !r.duplicate).length, 1);
  assert.equal(((await s.get<unknown[]>("amy:bookings")) ?? []).length, 1);
});
test("concurrency: same contact and slot on 15 different calls creates exactly one booking", async () => {
  const s = redisModel();
  const res = await Promise.all(Array.from({ length: 15 }, (_, i) => createBooking(s, mk(i, { email: "same@example.com", timePreference: "Tuesday 10am" }))));
  assert.equal(res.filter((r) => r.ok && !r.duplicate).length, 1);
  assert.equal(((await s.get<unknown[]>("amy:bookings")) ?? []).length, 1);
});
test("concurrency: a partial-lead save racing the booking for the same call leaves one lead", async () => {
  const s = redisModel();
  await Promise.all([
    createBooking(s, base),
    savePartialLead(s, { callSid: base.callSid, name: "Pat", company: "Acme", emailCandidate: "pat@acme.com" }),
    savePartialLead(s, { callSid: base.callSid, name: "Pat", company: "Acme", emailCandidate: "pat@acme.com" }),
  ]);
  const leads = ((await s.get<Array<Record<string, unknown>>>("leads:all")) ?? []).filter((l) => l.callSid === base.callSid);
  assert.equal(leads.length, 1);
});
test("lock: released after use, and a stuck lock fails the booking cleanly so it can be retried", async () => {
  const s = redisModel();
  await withLock(s, "store", async () => {});
  assert.equal(s.data.has("amy:lock:store"), false);
  s.data.set("amy:lock:store", "t_held_by_someone_else");
  const r = await createBooking(s, base);
  assert.equal(r.ok, false);
  assert.equal(s.data.has("amy:booked:CA111"), false);
  s.data.delete("amy:lock:store");
  assert.ok((await createBooking(s, base)).ok);
});
