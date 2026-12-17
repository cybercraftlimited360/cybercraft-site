import crypto from "crypto";

export function verifyTwilioSignature(
  authToken: string,
  signature: string,
  url: string,
  bodyParams: Record<string, string>,
): boolean {
  if (!authToken || !signature) return false;
  const sortedKeys = Object.keys(bodyParams).sort();
  const toSign = url + sortedKeys.map(k => k + bodyParams[k]).join("");
  const expected = crypto.createHmac("sha1", authToken).update(toSign).digest("base64");
  try {
    const sigBuf = Buffer.from(signature, "base64");
    const expBuf = Buffer.from(expected, "base64");
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  } catch { return false; }
}
