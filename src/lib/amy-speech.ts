import { signTtsUrl } from "@/lib/tts-sign";

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Returns the TwiML element that speaks `text`. Default is Twilio's built-in Polly voice;
// set AMY_TTS_PROVIDER=elevenlabs to go back to the ElevenLabs <Play> flow.
export function speak(text: string, base: string, secret: string): string {
  if (process.env.AMY_TTS_PROVIDER === "elevenlabs") {
    return `<Play>${signTtsUrl(text, base, secret)}</Play>`;
  }
  const voice = process.env.AMY_VOICE || "Polly.Joanna-Generative";
  return `<Say voice="${voice}" language="en-US">${xmlEscape(text)}</Say>`;
}
