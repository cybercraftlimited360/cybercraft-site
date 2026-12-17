// Privacy-conscious diagnostics for Amy. Routine logs never contain transcripts, emails or phone numbers.

export function shortSid(sid: string | null | undefined): string {
  return (sid ?? "unknown").slice(-6);
}

export function redactPII(s: string): string {
  return s
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s().-]{5,}\d/g, "[number]")
    .replace(/\d{4,}/g, "[digits]");
}

function redactValue(v: unknown): unknown {
  if (typeof v === "string") return redactPII(v);
  if (Array.isArray(v)) return v.map(redactValue);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, redactValue(x)]));
  return v;
}

export function logEvent(evt: string, fields: Record<string, unknown>, sink: (line: string) => void = console.log): void {
  sink(JSON.stringify({ evt, ...(redactValue(fields) as Record<string, unknown>) }));
}

// Raw transcripts are logged only when ALL are true: AMY_DEBUG_UNTIL is a future time within 24h,
// and the caller number is on the AMY_DEBUG_NUMBERS allowlist. Output goes to Vercel logs (project members only).
export function debugTranscriptsEnabled(callerNumber: string | undefined, env: Record<string, string | undefined> = process.env, now = Date.now()): boolean {
  const until = Date.parse(env.AMY_DEBUG_UNTIL ?? "");
  if (!Number.isFinite(until) || until <= now || until - now > 24 * 3600 * 1000) return false;
  const allowed = (env.AMY_DEBUG_NUMBERS ?? "").split(",").map((n) => n.replace(/\D/g, "")).filter(Boolean);
  const caller = (callerNumber ?? "").replace(/\D/g, "");
  return !!caller && allowed.includes(caller);
}

export function debugRaw(callerNumber: string | undefined, sid: string, label: string, text: string, sink: (line: string) => void = console.log): void {
  if (!debugTranscriptsEnabled(callerNumber)) return;
  sink(JSON.stringify({ evt: "amy_debug_raw", sid: shortSid(sid), label, text }));
}
