import crypto from "crypto";

const WINDOW_SECONDS = 600; // 10-minute window; covers TwiML generation → Twilio audio fetch

export function signTtsUrl(text: string, base: string, secret: string): string {
  const window = Math.floor(Date.now() / 1000 / WINDOW_SECONDS);
  const token = crypto.createHmac("sha256", secret).update(`${window}:${text}`).digest("hex");
  // &amp; because the result is embedded in TwiML XML; a bare & makes Twilio reject the document
  return `${base}/api/amy/tts?text=${encodeURIComponent(text)}&amp;token=${token}`;
}

export function verifyTtsToken(text: string, token: string, secret: string): boolean {
  if (!token || !secret || token.length !== 64) return false;
  const currentWindow = Math.floor(Date.now() / 1000 / WINDOW_SECONDS);
  for (const offset of [0, -1]) {
    const expected = crypto
      .createHmac("sha256", secret)
      .update(`${currentWindow + offset}:${text}`)
      .digest("hex");
    try {
      if (crypto.timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(expected, "hex"))) return true;
    } catch { /* malformed hex */ }
  }
  return false;
}
