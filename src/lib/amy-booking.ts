// Booking persistence for Amy. Storage is injected so tests never touch real data.
// A booking only "succeeds" after the record is durably written; callers must not claim otherwise.

export interface BookingStore {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<unknown>;
  // Atomic "SET key value NX EX ttl". Returns true only for the single caller that created the key.
  setIfAbsent(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  del(key: string): Promise<unknown>;
}

export interface BookingInput {
  callSid: string;
  name: string;
  company: string;
  kind: "email" | "email_only" | "callback";
  email?: string;
  emailVerified: boolean;
  phone?: string;
  phoneVerified: boolean;
  timePreference: string;
  challenge?: string;
}

export interface StoredBooking {
  id: string;
  callSid: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  kind: BookingInput["kind"];
  timePreference: string;
  bookedAt: string;
}

export type BookingResult = { ok: true; id: string; duplicate: boolean } | { ok: false; error: string };

const DAY = 86400;
const normTime = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// "amy:bookings" and "leads:all" are single JSON arrays, so appending is read-modify-write. Two calls finishing
// together would otherwise overwrite each other's entry. A short-lived SET NX lock serializes the writers.
export async function withLock<T>(store: BookingStore, name: string, fn: () => Promise<T>): Promise<T> {
  const key = `amy:lock:${name}`;
  const token = `t_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const deadline = Date.now() + 4000;
  while (!(await store.setIfAbsent(key, token, 8))) {
    if (Date.now() > deadline) throw new Error("lock_timeout");
    await sleep(8 + Math.random() * 22);
  }
  try {
    return await fn();
  } finally {
    if ((await store.get<string>(key).catch(() => null)) === token) await store.del(key).catch(() => {});
  }
}

export async function createBooking(store: BookingStore, input: BookingInput): Promise<BookingResult> {
  const raw = input.kind === "callback" ? input.phone : input.email?.toLowerCase();
  const verified = input.kind === "callback" ? input.phoneVerified : input.emailVerified;
  const contact = raw && verified ? raw : "";
  if (!contact) return { ok: false, error: "unverified_contact" };

  const id = `amy_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const callKey = `amy:booked:${input.callSid}`;
  const dupKey = `amy:bookdup:${contact}|${normTime(input.timePreference)}`;

  if (!(await store.setIfAbsent(callKey, id, DAY))) {
    return { ok: true, id: (await store.get<string>(callKey)) ?? id, duplicate: true };
  }
  if (!(await store.setIfAbsent(dupKey, id, DAY))) {
    await store.del(callKey).catch(() => {});
    return { ok: true, id: (await store.get<string>(dupKey)) ?? id, duplicate: true };
  }

  try {
    await withLock(store, "store", async () => {
      const booking: StoredBooking = {
        id, callSid: input.callSid, name: input.name || "Unknown", company: input.company || "Unknown",
        email: input.email && input.emailVerified ? input.email.toLowerCase() : "",
        phone: input.phone ?? "", emailVerified: input.emailVerified, phoneVerified: input.phoneVerified,
        kind: input.kind, timePreference: input.timePreference, bookedAt: new Date().toISOString(),
      };
      const all = (await store.get<StoredBooking[]>("amy:bookings")) ?? [];
      all.push(booking);
      await store.set("amy:bookings", all.slice(-500)); // a failure here fails the booking

      try {
        const leads = (await store.get<Array<Record<string, unknown>>>("leads:all")) ?? [];
        const existing = leads.find((l) => l.callSid === input.callSid);
        const fields = {
          name: input.name || "Unknown", company: input.company || "Unknown",
          email: input.email && input.emailVerified ? input.email.toLowerCase() : "",
          emailVerified: input.emailVerified, phone: input.phone ?? "", phoneVerified: input.phoneVerified,
          challenge: input.challenge || `Amy booked. Preferred time: ${input.timePreference}`,
          source: "amy", status: input.kind === "email_only" ? "lead" : "booked", followUpStatus: "pending", callSid: input.callSid,
        };
        if (existing) Object.assign(existing, fields);
        else leads.push({ ...fields, capturedAt: new Date().toISOString(), score: 85 });
        await store.set("leads:all", leads);
      } catch { /* the booking itself is saved; the leads dashboard copy is best effort */ }
    });
  } catch (err) {
    await store.del(callKey).catch(() => {});
    await store.del(dupKey).catch(() => {});
    return { ok: false, error: String(err) };
  }

  return { ok: true, id, duplicate: false };
}

export interface PartialLeadInput {
  callSid: string;
  name: string;
  company: string;
  challenge?: string;
  emailCandidate?: string;
  phoneCandidate?: string;
  emailVerified?: boolean;
  phoneVerified?: boolean;
}

// Saves what we heard without ever marking it verified. Skipped if the call already produced a booking.
export async function savePartialLead(store: BookingStore, input: PartialLeadInput): Promise<"saved" | "skipped"> {
  if (!input.emailCandidate && !input.phoneCandidate) return "skipped";
  if (await store.get<string>(`amy:booked:${input.callSid}`)) return "skipped";
  if (!(await store.setIfAbsent(`amy:lead:${input.callSid}`, "1", DAY))) return "skipped";
  try {
    await withLock(store, "store", async () => {
      const leads = (await store.get<Array<Record<string, unknown>>>("leads:all")) ?? [];
      if (leads.some((l) => l.callSid === input.callSid)) return;
      leads.push({
        name: input.name || "Unknown", company: input.company || "Unknown",
        email: input.emailCandidate ?? "", emailVerified: !!input.emailVerified && !!input.emailCandidate,
        phone: input.phoneCandidate ?? "", phoneVerified: !!input.phoneVerified && !!input.phoneCandidate,
        challenge: input.challenge || "Amy call: contact details not confirmed",
        source: "amy", status: "partial", followUpStatus: "pending", callSid: input.callSid,
        capturedAt: new Date().toISOString(), score: 40,
      });
      await store.set("leads:all", leads);
    });
    return "saved";
  } catch {
    await store.del(`amy:lead:${input.callSid}`).catch(() => {});
    return "skipped";
  }
}
