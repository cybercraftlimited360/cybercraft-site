import { NextRequest, NextResponse } from "next/server";
import { verifyTwilioSignature } from "@/lib/twilio-verify";
import { redis } from "@/lib/redis";
import { savePartialLead, type BookingStore } from "@/lib/amy-booking";
import { logEvent, shortSid } from "@/lib/amy-log";
import type { CaptureState } from "@/lib/amy-capture";

const store: BookingStore = {
  get: <T,>(k: string) => redis.get<T>(k),
  set: (k, v) => redis.set(k, v as never),
  setIfAbsent: async (k, v, ttl) => (await redis.set(k, v as never, { nx: true, ex: ttl })) === "OK",
  del: (k) => redis.del(k),
};

const TERMINAL = new Set(["completed", "busy", "failed", "no-answer", "canceled"]);

// Twilio calls this webhook after every call ends with the final call status.
// Amy is voice-only. SMS marketing is handled by a separate intentional workflow.
// No SMS is sent here. If the caller hung up before a booking was saved, keep what we heard as an
// UNVERIFIED partial lead so the contact is not lost.
export async function POST(req: NextRequest) {
  const body = await req.formData().catch(() => new FormData());
  const params: Record<string, string> = {};
  body.forEach((v, k) => { if (typeof v === "string") params[k] = v; });

  const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
  if (twilioAuthToken) {
    const sig = req.headers.get("x-twilio-signature") ?? "";
    const url = `https://cybercraft360.com${req.nextUrl.pathname}${req.nextUrl.search}`;
    if (!verifyTwilioSignature(twilioAuthToken, sig, url, params)) {
      console.warn("[Amy status] Twilio signature MISMATCH — URL:", url, "sig:", sig.slice(0, 12));
      // Log-only until TWILIO_AUTH_TOKEN in Vercel is confirmed to match the Twilio account token.
    }
  }

  try {
    const callSid = params.CallSid;
    if (callSid && TERMINAL.has(params.CallStatus ?? "")) {
      const cap = await redis.get<CaptureState>(`amy:cap:${callSid}`);
      if (cap) {
        const r = await savePartialLead(store, {
          callSid,
          name: cap.meta?.name ?? "",
          company: cap.meta?.company ?? "",
          challenge: cap.meta?.challenge,
          emailCandidate: cap.email.confirmed ?? cap.email.candidate,
          phoneCandidate: cap.phone.confirmed ?? cap.phone.candidate,
          emailVerified: !!cap.email.confirmed,
          phoneVerified: !!cap.phone.confirmed,
        });
        logEvent("amy_call_end", { sid: shortSid(callSid), status: params.CallStatus, partialLead: r, email: cap.email.status, phone: cap.phone.status });
      }
    }
  } catch (err) {
    console.error("[Amy status] partial lead save failed:", String(err));
  }
  return new NextResponse("ok");
}
