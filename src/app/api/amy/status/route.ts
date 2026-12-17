import { NextRequest, NextResponse } from "next/server";
import { verifyTwilioSignature } from "@/lib/twilio-verify";

// Twilio calls this webhook after every call ends with the final call status.
// Amy is voice-only. SMS marketing is handled by a separate intentional workflow.
// This route acknowledges the webhook — no SMS is sent here under any circumstance.
export async function POST(req: NextRequest) {
  // Twilio signature validation — soft mode (logs failures, does not block)
  const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
  if (twilioAuthToken) {
    const sig = req.headers.get("x-twilio-signature") ?? "";
    const url = `https://cybercraft360.com${req.nextUrl.pathname}${req.nextUrl.search}`;
    const body = await req.formData().catch(() => new FormData());
    const params: Record<string, string> = {};
    body.forEach((v, k) => { if (typeof v === "string") params[k] = v; });
    if (!verifyTwilioSignature(twilioAuthToken, sig, url, params)) {
      console.warn("[Amy status] Twilio signature MISMATCH — URL:", url, "sig:", sig.slice(0, 12));
      // Log-only until TWILIO_AUTH_TOKEN in Vercel is confirmed to match the Twilio account token.
    }
  }
  return new NextResponse("ok");
}
