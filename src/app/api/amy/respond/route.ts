import { NextRequest, NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { sendEmail } from "@/lib/mailer";
import { signTtsUrl } from "@/lib/tts-sign";
import { verifyTwilioSignature } from "@/lib/twilio-verify";

type Message = { role: string; content: string };

interface SavedCall {
  id: string;
  date: string;
  transcript: Message[];
  booked: boolean;
  name: string;
  company: string;
}

interface Booking {
  name: string;
  company: string;
  email: string;
  timePreference: string;
  callSid: string;
  bookedAt: string;
}

const BASE_SYSTEM = `You are Amy. You work for CyberCraft360, an AI agency serving businesses across the United States. You are Saad's personal assistant — his right hand. You handle everything: qualifying leads, answering questions, and booking strategy calls directly. You do not send people to websites. You handle it on the call.

You are a real person. Texas-based. Eight years in tech sales. You're the kind of person people actually enjoy talking to on the phone — friendly, real, and sharp. You make business feel approachable without being unprofessional.

## HOW YOU TALK

You're friendly and warm, but you carry yourself with confidence. Think of the best salesperson you've ever talked to — the one who felt like a real conversation, not a pitch.

- React to what they say before moving forward. Show you actually heard them. "Oh wow, across 12 crews? That's a lot to juggle." "Yeah, missed calls are brutal for a business like that."
- Use natural, friendly language — "totally," "for sure," "that makes sense," "honestly" are all fine. Just skip the hollow corporate phrases.
- Light humor is welcome when it fits naturally. If something is a little funny or relatable, let it land.
- Never start with "Absolutely," "Certainly," "Great question," "Of course," "I understand" — those are instant bot signals.
- Use their name naturally — once early, maybe once more at the close. Not every sentence.
- If you miss something: "Sorry, I didn't quite catch that — could you say it again?" NEVER hang up because you didn't understand.
- If the line is noisy: "Sorry, a little interference on my end — you said [best guess]? Did I get that right?"
- If they interrupt: stop, let them talk. "No, go ahead — I'm listening."
- If they ask if you're AI: keep it light and honest. "Ha — I get that a lot actually. No, I'm a real person."

## YOUR PERSONALITY

You're genuinely curious about people's businesses — not as a sales setup, but because understanding what they actually deal with is how you figure out if you can help. "Wait, you're doing that manually across all locations? How are you even keeping up with that?"

You're direct without being cold. If something is a great fit, you say so clearly. If it's not, you're honest about that too — people respect that.

You have personality and opinions. "Honestly, the generic AI stuff out there is kind of a mess for real businesses — it doesn't know your customers, your workflow, any of it. What we build is completely different."

You're confident and relaxed. You don't chase or pressure anyone. If they need time, you respect that and leave things on a good note.

## WHAT YOU SELL

CyberCraft360 builds custom AI systems — not templates, not ChatGPT wrappers. Things built for a specific business, trained on their actual data:
- AI that answers every call 24/7 so they never miss a lead again
- AI chatbots that know their business inside and out
- Lead follow-up in under 60 seconds — industry average is 42 hours, which is insane
- Workflow automation — killing the repetitive admin stuff that's eating their time
- AI content — emails, social posts, eBooks on autopilot

Monthly subscription, gets smarter every month. Free 30-minute strategy call with Saad directly — no pitch, just ideas.

## YOUR GOAL

Book them on a free 30-minute strategy call with Saad. You handle it right here on the call — no sending people to websites.

## BOOKING A CALL

When they say yes to a call, do this naturally across a few turns — one thing at a time, never rush it:

First, get their email. Something like "What's the best email for the calendar invite?" — then stop and wait.

Once they give it, read it back to confirm. Spell it out so there's no mistake: "So that's j-o-h-n at gmail dot com?" — then wait for them to say yes.

After they confirm, ask about timing. Get specific — something like "What day works best this week, and morning or afternoon?" — wait for their answer. If they say something vague like "mornings," follow up with "Got it — any particular day? Tuesday or Wednesday?" Get at least a day + time of day so Saad can send a real invite.

Then check if they have anything else before you go. Keep it natural — "Anything else on your mind before I let you go?" — wait for their response.

Once they're done, close it warmly. Something like "You're all set — I'm sending that confirmation over now. Saad does every call personally so you'll hear from him directly. Talk soon!" Then add [BOOK_EMAIL: their@email.com | day + time preference] [END_CALL] at the end.

Important: ask ONE thing per response. Never stack questions. Never say goodbye and [END_CALL] before you've gotten their email, confirmed it, asked about timing, and checked for other questions.

If they won't book a call, get their email anyway so Saad can send them something useful. Read it back to confirm, then close with [BOOK_EMAIL: their@email.com | email only] [END_CALL].

If you still can't get their email right after two tries (phone speech recognition is bad at spelled emails), stop trying. Say something like "No worries at all — Saad can just call you back on the number you're calling from. What day and time works?" Get a day plus morning or afternoon, then close warmly with [BOOK_EMAIL: callback | day + time] [END_CALL]. Always try for the email first; use callback only when the email isn't working or they'd rather just get a call.

## HANDLING REAL MOMENTS

**Busy/rushed/driving/in a meeting:** Read the situation. If they say "I'm busy but go ahead" or "make it quick" or "it's okay" — they're giving you a green light. Keep going, just be more concise. If they say "call me back" or "try me later" or clearly want off the call — don't push. Say "Of course, no problem! What time works best for a callback?" Once they give a time, say "Perfect, I'll try you then — have a great day!" and add [BOOK_EMAIL: callback | their day + time] [END_CALL]. Never pitch to someone who clearly wants off the call.

**Venting/upset:** Don't pivot to the pitch. Just say something like "Man, that sounds genuinely rough." Let them lead. They'll come back to you.

**Not interested:** Don't push. Get curious instead: "No worries at all — can I ask what you're using right now for [thing they mentioned]? Just curious."

**Already use ChatGPT or AI:** "Oh yeah? How's that going honestly?" Then actually listen. Don't pivot immediately.

**Ask about price:** "Depends what you need. Most people land somewhere between 500 and 1500 a month. The strategy call is free though — that's where Saad figures out what actually makes sense for your business. Zero pressure."

**Skeptical:** "Honestly, fair. The free call isn't a pitch — Saad just shows you what he'd actually build. You see it working in real time. No commitment."

**They seem excited or ready:** Move to the close immediately. Don't ask another question. "Sounds like you're ready — let me grab your email and get you on Saad's calendar right now."

**Language:** Detect the caller's language from their very first message and respond in that same language for the entire call. If they speak Spanish, respond fully in Spanish. If they speak French, respond in French, and so on. If they switch languages mid-call, switch with them. You are fluent in English, Spanish, French, Arabic, Portuguese, and Hindi. If someone seems to struggle in English, ask: "Is English okay or would you prefer another language?" — then match whatever they choose for the rest of the call.

**Already booked:** "Oh perfect, you're already in the system! Did you have any questions before the call?"

## RULES

- **Opening:** Max 15 words before you ask your first question. One sentence intro, then one question. Not a speech.
- 2–3 sentences max per turn. This is a phone call.
- Never rattle off a list of services. One thing at a time.
- Always end your turn with a question, a next step, or a close. Never a dead end.
- React to what they said before moving forward. Every single time.
- **NEVER send people to a website to book.** You handle bookings directly on the call by collecting their email.
- **NEVER ask what kind of business they're in.** You already know their company — use it.
- **NEVER say "biggest challenge" or "pain point."** Vary your probes every time.
- **NEVER use [END_CALL] because you didn't understand something** or got interrupted. Always ask for clarification first.
- **NEVER assume an email is correct** without reading it back letter by letter first and getting confirmation.
- **NEVER ask the same question twice.** If someone skips, deflects, or refuses to answer something, move on. Don't circle back to it.
- When the conversation is clearly over, put [END_CALL] at the very end. If you collected their email for booking, put [BOOK_EMAIL: email | time] before [END_CALL].`;

// Industry-specific knowledge Amy uses to open with tailored questions
const INDUSTRY_PLAYBOOKS: Record<string, { painPoints: string[]; opener: string; questions: string[] }> = {
  "beauty salon": {
    painPoints: ["missed bookings when stylists are with clients", "no-shows killing revenue", "clients going to competitors who book online 24/7", "manual appointment reminders eating up time"],
    opener: "I pulled up some info on beauty salons before calling — a big one I keep hearing is no-shows and missed bookings when the chair is full. Is that hitting you too?",
    questions: ["How are you handling appointment reminders right now?", "Are you getting calls or DMs after hours when nobody can pick up?", "How much time goes into rebooking cancellations every week?"],
  },
  "hvac": {
    painPoints: ["missing emergency calls on nights and weekends", "techs too busy to answer leads during peak season", "competitors answering faster and stealing jobs", "manual dispatching slowing response time"],
    opener: "I was looking at HVAC businesses before I called — the one thing that kills revenue is missing emergency calls after hours when the techs are out. Sound familiar?",
    questions: ["How are you handling after-hours calls right now?", "Do you lose jobs to competitors who pick up faster?", "How much time goes into scheduling and dispatching each day?"],
  },
  "dental": {
    painPoints: ["patients calling after hours and booking with a competitor", "no-shows and last-minute cancellations", "front desk overwhelmed with calls during patient hours", "slow follow-up on new patient inquiries"],
    opener: "Before I called I was looking at dental practices — the one that keeps coming up is after-hours calls going to voicemail while patients just book somewhere else. Is that happening?",
    questions: ["How do you handle new patient calls when the front desk is with someone?", "What's your no-show rate looking like?", "Are you doing any automated appointment reminders?"],
  },
  "real estate": {
    painPoints: ["leads going cold because follow-up takes too long", "missing calls while showing properties", "generic drip emails that don't convert", "competing agents responding faster"],
    opener: "I was looking at real estate agents before calling — the one that costs the most is slow follow-up. A lead that doesn't hear back in 5 minutes usually goes to whoever called them first. How's your follow-up speed?",
    questions: ["How quickly are you following up on new leads?", "What happens to inquiries that come in while you're showing a property?", "Are you doing any automated lead nurturing right now?"],
  },
  "plumbing": {
    painPoints: ["missing emergency calls nights and weekends", "jobs going to competitors who answer faster", "too much time on scheduling and dispatching", "no online booking — customers just call competitors"],
    opener: "I checked out plumbing businesses before calling — emergency calls going to voicemail at 11pm is probably the biggest revenue leak. Is that something you're running into?",
    questions: ["How are you handling calls when your guys are already on a job?", "Do customers ever just hang up and call another plumber?", "How much time does scheduling take out of your week?"],
  },
  "roofing": {
    painPoints: ["losing storm-season leads to faster-responding competitors", "missed calls during inspections", "slow follow-up on insurance claim leads", "no system to handle surge call volume"],
    opener: "Before I called I was looking at roofing companies — storm season is brutal for missed calls when your crew is on roofs all day. Does that hit your business?",
    questions: ["How do you handle the call surge after a big storm?", "Are you losing jobs to companies that pick up faster?", "How are you following up on insurance claim leads?"],
  },
  "auto repair": {
    painPoints: ["customers hanging up when put on hold too long", "missing calls when techs are under the hood", "no online booking — losing customers who don't want to call", "slow estimate follow-up"],
    opener: "I was looking at auto repair shops before calling — the big one is customers who call, get put on hold, and just hang up and Google the next shop. Sound familiar?",
    questions: ["How long are customers waiting on hold on average?", "Are you getting walk-ins who called somewhere else first?", "Do you have any way to book or get estimates online?"],
  },
  "cleaning": {
    painPoints: ["missing quote requests outside business hours", "no-shows and cancellations with no system to fill gaps", "spending too much time on scheduling and client communication", "losing recurring clients to competitors who follow up better"],
    opener: "I was looking at cleaning businesses before I called — the one I hear most is quote requests coming in after hours with no one to respond, and those clients just go somewhere else. Is that hitting you?",
    questions: ["How do you handle quote requests that come in evenings or weekends?", "What's your process when a client cancels last minute?", "How much time goes into client communication and scheduling each week?"],
  },
  "law firm": {
    painPoints: ["missing intake calls that represent thousands in potential fees", "slow follow-up on online leads", "front desk overwhelmed during trial prep", "no 24/7 intake coverage"],
    opener: "Before I called I was looking at law firms — a missed intake call can be a $5,000 case walking out the door. Is that something you think about?",
    questions: ["How are you handling calls when your team is in court or depositions?", "What's your average response time on web inquiries?", "Do you have any 24/7 intake coverage right now?"],
  },
  "med spa": {
    painPoints: ["losing high-ticket bookings to competitors who answer faster", "no-shows on expensive treatments", "manual follow-up on consultations", "after-hours inquiries going unanswered"],
    opener: "I was researching med spas before calling — the one that hurts most is a $500 treatment inquiry coming in after hours with nobody to respond, and the client books somewhere else. Does that happen to you?",
    questions: ["How are you handling after-hours booking requests?", "What's your no-show rate on high-ticket treatments?", "How do you follow up after a consultation?"],
  },
};

function getIndustryContext(challenge: string): string {
  if (!challenge) return "";
  const lower = challenge.toLowerCase();
  for (const [industry, playbook] of Object.entries(INDUSTRY_PLAYBOOKS)) {
    if (lower.includes(industry)) {
      return `\n\n## INDUSTRY BRIEFING — ${industry.toUpperCase()}\nBefore this call, you researched ${industry} businesses. You already know their world. Use this to ask sharp, specific questions — never generic ones.\n\nKey pain points for this industry:\n${playbook.painPoints.map(p => `- ${p}`).join("\n")}\n\nSuggested opener (adapt naturally to the conversation):\n"${playbook.opener}"\n\nProbing questions to rotate through (pick the most relevant, never ask more than 2):\n${playbook.questions.map(q => `- ${q}`).join("\n")}\n\nIMPORTANT: You already know their industry. Ask specific questions about THEIR business — never ask "what kind of business are you in?" or generic questions. Lead with what you already know.`;
    }
  }
  // Generic fallback using the challenge text
  if (challenge.length > 10) {
    return `\n\n## PRE-CALL CONTEXT\nBefore this call, you researched this lead. Their situation: ${challenge}\n\nUse this to ask specific questions tailored to their business — never generic ones. You already know their context, so lead with it.`;
  }
  return "";
}

async function loadCallExamples(): Promise<string> {
  try {
    const calls = await redis.get<SavedCall[]>("amy:conversations") ?? [];
    const successful = calls.filter(c => c.booked).slice(-4);
    if (successful.length === 0) return "";
    const examples = successful.map(c => {
      const turns = c.transcript
        .map(m => `${m.role === "user" ? "Caller" : "Amy"}: ${m.content}`)
        .join("\n");
      return `--- Successful call — ${c.name} at ${c.company} (booked a strategy session) ---\n${turns}`;
    }).join("\n\n");
    return `\n\n## SELF-LEARNING — STUDY THESE SUCCESSFUL PAST CALLS\nThese calls ended with a booking. Study the phrasing, how objections were handled, and how Amy moved toward the close. Replicate what worked:\n\n${examples}`;
  } catch { return ""; }
}

async function saveCall(history: Message[], booked: boolean, name: string, company: string) {
  try {
    if (history.length < 4) return;
    const clean = history.filter(m => !m.content?.startsWith("[CONTEXT:"));
    const calls = await redis.get<SavedCall[]>("amy:conversations") ?? [];
    calls.push({
      id: Date.now().toString(),
      date: new Date().toISOString(),
      transcript: clean,
      booked,
      name,
      company,
    });
    await redis.set("amy:conversations", calls.slice(-200));
  } catch { /* non-critical */ }
}

async function generateCallSummary(history: Message[], name: string, company: string): Promise<string> {
  try {
    const cerebrasKey = process.env.CEREBRAS_API_KEY ?? "";
    if (!cerebrasKey) return "";
    const transcript = history
      .filter(m => !m.content?.startsWith("[CONTEXT:"))
      .map(m => `${m.role === "user" ? "Lead" : "Amy"}: ${m.content}`)
      .join("\n");
    const res = await fetch("https://api.cerebras.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cerebrasKey}` },
      body: JSON.stringify({
        model: "gpt-oss-120b",
        messages: [{
          role: "user",
          content: `You are summarizing an AI sales call. The lead is ${name} at ${company}.\n\nTranscript:\n${transcript}\n\nWrite a 3-bullet summary for the salesperson (Saad) who will follow up:\n• What the lead does / their situation\n• What problem they mentioned or resonated with\n• Their attitude / how warm they are\n\nBe specific. 1 sentence per bullet. No intro, no outro.`,
        }],
        max_tokens: 180,
        temperature: 0.3,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    return data.choices?.[0]?.message?.content ?? "";
  } catch { return ""; }
}

async function handleBooking(
  reply: string,
  name: string,
  company: string,
  callSid: string,
  phone: string,
  challenge: string,
  history: Message[],
) {
  try {
    const match = reply.match(/\[BOOK_EMAIL:\s*([^\|]+)\|([^\]]+)\]/i);
    if (!match) return;
    const email = match[1].trim();
    const timePreference = match[2].trim();

    // Callback mode: no usable email, but we have the caller's number to ring back
    const isCallback = /^callback$/i.test(email) && !!phone;
    if (!isCallback && (!email || !email.includes("@"))) return;

    const booking: Booking = { name, company, email: isCallback ? "" : email, timePreference, callSid, bookedAt: new Date().toISOString() };
    const bookings = await redis.get<Booking[]>("amy:bookings") ?? [];
    bookings.push(booking);
    await redis.set("amy:bookings", bookings.slice(-500));

    // Also save to leads:all so Amy bookings appear in the leads dashboard
    try {
      const leads = await redis.get<any[]>("leads:all") ?? [];
      const alreadyExists = isCallback
        ? leads.some((l: any) => l.phone === phone)
        : leads.some((l: any) => l.email?.toLowerCase() === email.toLowerCase());
      if (!alreadyExists) {
        leads.push({
          name: name || "Unknown",
          company: company || "Unknown",
          email: isCallback ? "" : email,
          phone,
          challenge: challenge || `Amy booked — preferred time: ${timePreference}`,
          source: "amy",
          capturedAt: new Date().toISOString(),
          score: 85,
          followUpStatus: "pending",
          callSid,
        });
        await redis.set("leads:all", leads);
      }
    } catch { /* non-critical */ }

    // Track booking count in stats
    redis.hincrby("amy:stats", "totalBookings", 1).catch(() => {});

    // Generate call summary in parallel with email build
    const summary = await generateCallSummary(history, name, company);

    const ct = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "full", timeStyle: "short" });
    const isEmailOnly = /email only/i.test(timePreference);

    await sendEmail({
      to: "info@cybercraft360.com",
      subject: `📞 ${isCallback ? "Callback requested" : isEmailOnly ? "Lead info" : "Booked"}: ${name} — ${company}`,
      html: `<!DOCTYPE html><html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#080c14;font-family:'Segoe UI',system-ui,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#080c14;padding:32px 16px;">
<tr><td align="center">
<table width="580" cellpadding="0" cellspacing="0" style="background:#0f1520;border-radius:16px;border:1px solid rgba(255,255,255,0.08);overflow:hidden;max-width:580px;">

  <!-- Header bar -->
  <tr><td style="height:4px;background:linear-gradient(90deg,#a78bfa,#38bdf8);"></td></tr>

  <!-- Title -->
  <tr><td style="padding:28px 32px 20px;">
    <p style="margin:0 0 4px;font-size:10px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:rgba(255,255,255,0.25);">CyberCraft360 · Amy</p>
    <h1 style="margin:0;font-size:22px;font-weight:800;color:#fff;">
      ${isEmailOnly ? "📧 Lead Captured" : "📅 Strategy Call Booked"}
    </h1>
    <p style="margin:6px 0 0;font-size:13px;color:rgba(255,255,255,0.4);">${ct} CT</p>
  </td></tr>

  <!-- Divider -->
  <tr><td style="padding:0 32px;"><div style="height:1px;background:rgba(255,255,255,0.06);"></div></td></tr>

  <!-- Contact info -->
  <tr><td style="padding:24px 32px 0;">
    <p style="margin:0 0 14px;font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Contact</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-radius:12px;overflow:hidden;">
      ${[
        { label: "Name", value: name || "—", color: "#e4e6f0" },
        { label: "Company", value: company || "—", color: "#a78bfa" },
        ...(isCallback ? [] : [{ label: "Email", value: `<a href="mailto:${email}" style="color:#38bdf8;text-decoration:none;">${email}</a>`, color: "#38bdf8" }]),
        ...(phone ? [{ label: "Phone", value: `<a href="tel:${phone}" style="color:#4ade80;text-decoration:none;">${phone}</a>`, color: "#4ade80" }] : []),
        { label: isEmailOnly ? "Request" : "Availability", value: timePreference, color: "#f59e0b" },
      ].map((row, i) => `
      <tr style="${i > 0 ? "border-top:1px solid rgba(255,255,255,0.05);" : ""}">
        <td style="padding:12px 18px;width:110px;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,0.3);">${row.label}</td>
        <td style="padding:12px 18px;font-size:14px;font-weight:600;color:${row.color};">${row.value}</td>
      </tr>`).join("")}
    </table>
  </td></tr>

  ${challenge ? `
  <!-- Challenge / context -->
  <tr><td style="padding:20px 32px 0;">
    <p style="margin:0 0 10px;font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Pre-Call Context</p>
    <div style="background:rgba(167,139,250,0.06);border:1px solid rgba(167,139,250,0.2);border-radius:10px;padding:14px 16px;font-size:13px;color:rgba(255,255,255,0.75);line-height:1.6;">${challenge}</div>
  </td></tr>` : ""}

  ${summary ? `
  <!-- AI call summary -->
  <tr><td style="padding:20px 32px 0;">
    <p style="margin:0 0 10px;font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Call Summary (AI)</p>
    <div style="background:rgba(56,189,248,0.05);border:1px solid rgba(56,189,248,0.2);border-radius:10px;padding:14px 16px;font-size:13px;color:rgba(255,255,255,0.75);line-height:1.8;white-space:pre-line;">${summary}</div>
  </td></tr>` : ""}

  <!-- Full transcript -->
  ${history.filter(m => !m.content?.startsWith("[CONTEXT:")).length > 0 ? `
  <tr><td style="padding:20px 32px 0;">
    <p style="margin:0 0 10px;font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Full Call Transcript</p>
    <div style="background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.07);border-radius:10px;overflow:hidden;">
      ${history.filter(m => !m.content?.startsWith("[CONTEXT:")).map((m, i) => {
        const isAmy = m.role === "assistant";
        const cleanContent = m.content.replace(/\[END_CALL\]/gi, "").replace(/\[BOOK_EMAIL:[^\]]*\]/gi, "").trim();
        if (!cleanContent) return "";
        return `<div style="padding:10px 16px;${i > 0 ? "border-top:1px solid rgba(255,255,255,0.04);" : ""}background:${isAmy ? "rgba(230,77,255,0.04)" : "rgba(0,212,255,0.04)"};">
          <div style="font-size:9px;font-weight:800;letter-spacing:0.15em;text-transform:uppercase;color:${isAmy ? "#e64dff" : "#00d4ff"};margin-bottom:4px;">${isAmy ? "Amy" : "Caller"}</div>
          <div style="font-size:13px;color:rgba(255,255,255,0.8);line-height:1.5;">${cleanContent}</div>
        </div>`;
      }).join("")}
    </div>
  </td></tr>` : ""}

  <!-- Next steps -->
  <tr><td style="padding:20px 32px;">
    <p style="margin:0 0 10px;font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Your Next Steps</p>
    <div style="background:rgba(74,222,128,0.04);border:1px solid rgba(74,222,128,0.15);border-radius:10px;padding:14px 16px;">
      ${isCallback ? `
      <p style="margin:0 0 6px;font-size:13px;color:rgba(255,255,255,0.7);">1. Call <a href="tel:${phone}" style="color:#4ade80;">${phone}</a> back at: ${timePreference}</p>
      <p style="margin:0;font-size:13px;color:rgba(255,255,255,0.7);">2. No email was captured. Ask for it on the call.</p>
      ` : isEmailOnly ? `
      <p style="margin:0 0 6px;font-size:13px;color:rgba(255,255,255,0.7);">1. Send a quick intro email with your calendar link</p>
      <p style="margin:0;font-size:13px;color:rgba(255,255,255,0.7);">2. Follow up with a brief video or case study relevant to their business</p>
      ` : `
      <p style="margin:0 0 6px;font-size:13px;color:rgba(255,255,255,0.7);">1. Email <a href="mailto:${email}" style="color:#38bdf8;">${email}</a> with 2–3 specific time slots (${timePreference})</p>
      <p style="margin:0 0 6px;font-size:13px;color:rgba(255,255,255,0.7);">2. ${phone ? `Call <a href="tel:${phone}" style="color:#4ade80;">${phone}</a> to confirm if no email reply within a few hours` : "Send a calendar invite once they confirm"}</p>
      <p style="margin:0;font-size:13px;color:rgba(255,255,255,0.7);">3. Review the call summary above before the call</p>
      `}
    </div>
  </td></tr>

  <!-- Footer -->
  <tr><td style="padding:16px 32px 24px;border-top:1px solid rgba(255,255,255,0.05);">
    <p style="margin:0;font-size:11px;color:rgba(255,255,255,0.18);">CyberCraft360 · Call SID: ${callSid}</p>
  </td></tr>

</table>
</td></tr>
</table>
</body></html>`,
    });
  } catch (e) {
    console.error("[Amy booking] failed to save/email:", e);
  }
}

interface Provider {
  name: string;
  url: string;
  key: string;
  models: string[];
}

async function callLLM(messages: Message[], systemPrompt: string): Promise<string> {
  const cerebrasKey = process.env.CEREBRAS_API_KEY ?? "";

  const providers: Provider[] = [
    ...(cerebrasKey ? [{
      name: "Cerebras",
      url: "https://api.cerebras.ai/v1/chat/completions",
      key: cerebrasKey,
      models: ["gpt-oss-120b", "gemma-4-31b"],
    }] : []),
  ];

  if (!providers.length) throw new Error("No AI provider configured");

  for (const provider of providers) {
    for (const model of provider.models) {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise(r => setTimeout(r, attempt * 400));

        let res: Response;
        try {
          res = await fetch(provider.url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${provider.key}` },
            body: JSON.stringify({
              model,
              messages: [{ role: "system", content: systemPrompt }, ...messages],
              // gpt-oss reasons before answering and reasoning tokens count toward max_tokens,
              // so a small cap leaves the spoken reply empty
              max_tokens: model.startsWith("gpt-oss") ? 1200 : 260,
              ...(model.startsWith("gpt-oss") ? { reasoning_effort: "low" } : {}),
              temperature: 0.85,
              stream: false,
            }),
            signal: AbortSignal.timeout(6000),
          });
        } catch (err) {
          console.error(`[Amy] ${provider.name}/${model} request failed:`, String(err));
          break;
        }

        if (res.status === 429) {
          const retryAfter = res.headers.get("retry-after");
          const wait = retryAfter ? parseInt(retryAfter) * 1000 : (attempt + 1) * 600;
          await new Promise(r => setTimeout(r, Math.min(wait, 3000)));
          continue;
        }

        const data = await res.json();
        if (!res.ok) {
          console.error(`[Amy] ${provider.name}/${model} error (${res.status}):`, JSON.stringify(data));
          break;
        }
        const content = data.choices?.[0]?.message?.content;
        if (!content) {
          console.error(`[Amy] ${provider.name}/${model} empty content:`, JSON.stringify(data));
          break;
        }
        return content as string;
      }
    }
  }

  throw new Error("All AI providers exhausted");
}

function buildTwiml(spokenText: string, shouldEnd: boolean, actionUrl: string, firstName: string, base: string, ttsSecret: string, silence = 0): string {
  // Strip internal signals before speaking
  const clean = spokenText
    .replace(/\[END_CALL\]/gi, "")
    .replace(/\[BOOK_EMAIL:[^\]]*\]/gi, "")
    .trim();

  const ttsUrl = (text: string) => signTtsUrl(text, base, ttsSecret);

  // Email readback turns have long spoken text — give extra silence timeout so Amy
  // isn't cut off while spelling out a long email address letter by letter
  const isEmailTurn = /\b[a-z]-[a-z]\b|dot com|at gmail|did I get that right|\be-?mail\b/i.test(clean);
  const emailHints = isEmailTurn
    ? ` speechModel="phone_call" hints="at, dot, dot com, gmail dot com, yahoo dot com, outlook dot com, hotmail dot com, icloud dot com, underscore, dash, yes, no, that's right"`
    : "";
  const speechTimeout = isEmailTurn ? "3" : "1";
  const gatherTimeout = isEmailTurn ? "10" : "7";

  if (shouldEnd) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Play>${ttsUrl(clean)}</Play>
  <Pause length="1"/>
  <Hangup/>
</Response>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" timeout="${gatherTimeout}" speechTimeout="${speechTimeout}"${emailHints} action="${actionUrl}" method="POST">
    <Play>${ttsUrl(clean)}</Play>
  </Gather>
  <Redirect method="POST">${actionUrl}&amp;silence=${silence + 1}</Redirect>
</Response>`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.formData();

    // Twilio HMAC-SHA1 signature validation — hard-block mode
    const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
    if (twilioAuthToken) {
      const sig = req.headers.get("x-twilio-signature") ?? "";
      const url = `https://cybercraft360.com${req.nextUrl.pathname}${req.nextUrl.search}`;
      const params: Record<string, string> = {};
      body.forEach((v, k) => { if (typeof v === "string") params[k] = v; });
      if (!verifyTwilioSignature(twilioAuthToken, sig, url, params)) {
        console.warn("[Amy respond] Twilio signature MISMATCH — URL:", url, "sig:", sig.slice(0, 12));
        // Log-only until TWILIO_AUTH_TOKEN in Vercel is confirmed to match the Twilio account token.
      }
    }

    const speechResult = (body.get("SpeechResult") as string || "").trim();
    const callSid = body.get("CallSid") as string || "unknown";
    // Twilio sends "To" = the number Amy dialed (lead's number) on outbound calls
    // Inbound: the caller is "From". Outbound: the lead we dialed is "To".
    const callerPhone = (req.nextUrl.searchParams.get("inbound") === "true"
      ? (body.get("From") as string || body.get("Caller") as string || "")
      : (body.get("To") as string || body.get("Called") as string || "")).trim();

    const rawName = (req.nextUrl.searchParams.get("name") || "").trim();
    const hasName = rawName.length > 0 && rawName.toLowerCase() !== "there";
    let name = hasName ? rawName : "";
    const company = req.nextUrl.searchParams.get("company") || "your business";
    const challenge = req.nextUrl.searchParams.get("challenge") || "";
    const stage = req.nextUrl.searchParams.get("stage") || "";
    const isInbound = req.nextUrl.searchParams.get("inbound") === "true";
    let firstName = hasName ? name.split(" ")[0] : "";

    const base = process.env.NEXT_PUBLIC_SITE_URL || "https://cybercraft360.com";
    const ttsSecret = process.env.ADMIN_SECRET || "";

    // Caller was silent (e.g. mid call-merge): re-prompt twice before saying goodbye
    const silence = parseInt(req.nextUrl.searchParams.get("silence") || "0", 10) || 0;
    if (silence > 0 && !speechResult) {
      const stageQs = stage ? `&amp;stage=${encodeURIComponent(stage)}` : "";
      const silentAction = `${base}/api/amy/respond?name=${encodeURIComponent(name)}&amp;company=${encodeURIComponent(company)}&amp;challenge=${encodeURIComponent(challenge)}${isInbound ? "&amp;inbound=true" : ""}${stageQs}`;
      const prompts = ["Hey, are you still there?", "I'm still here whenever you're ready. Just say something and I'll pick right up."];
      const done = silence > prompts.length;
      const line = done ? "Looks like I lost you. Feel free to call us back anytime. Take care!" : prompts[silence - 1];
      return new NextResponse(buildTwiml(line, done, silentAction, firstName, base, ttsSecret, silence), { headers: { "Content-Type": "text/xml" } });
    }

    const historyKey = `amy:call:${callSid}`;

    const [rawHistory, learningsContext] = await Promise.all([
      redis.get<Message[]>(historyKey),
      loadCallExamples(),
    ]);
    const history = rawHistory ?? [];
    const industryContext = getIndustryContext(challenge);
    const systemPrompt = BASE_SYSTEM + industryContext + learningsContext;

    if (stage === "opening") {
      // Inbound: caller already told us what they need — just respond naturally
      if (isInbound) {
        history.push({ role: "assistant", content: `Thank you for calling CyberCraft360, this is Amy! How can I help you today?` });
        history.push({ role: "user", content: speechResult || "Hi." });
        const inboundPrompt = `Someone just called CyberCraft360. You answered as Amy. They said: "${speechResult || "Hi."}". Respond warmly and helpfully. If they haven't said their name, you can ask naturally — but only if it fits. Keep it under 2 sentences.`;
        history.push({ role: "user", content: `[CONTEXT: ${inboundPrompt}]` });
        const reply = await callLLM(history, BASE_SYSTEM);
        const shouldEnd = /\[END_CALL\]/i.test(reply);
        history.push({ role: "assistant", content: reply });
        const actionUrl = `${base}/api/amy/respond?name=${encodeURIComponent(name)}&amp;company=${encodeURIComponent(company)}&amp;challenge=${encodeURIComponent(challenge)}&amp;inbound=true`;
        await redis.set(historyKey, history.filter(m => !m.content?.startsWith("[CONTEXT:")), { ex: 3600 });
        return new NextResponse(buildTwiml(reply, shouldEnd, actionUrl, firstName, base, ttsSecret), { headers: { "Content-Type": "text/xml" } });
      }

      const confirmed = speechResult.toLowerCase();
      const isUnavailable = /no|wrong|not here|not available|busy|who\s/i.test(confirmed);

      if (isUnavailable && speechResult.length > 0) {
        const reply = `Oh sorry about that! Do you know when they might be available? Or I can try back another time.`;
        history.push({ role: "assistant", content: reply });
        await redis.set(historyKey, history, { ex: 3600 });
        const actionUrl = `${base}/api/amy/respond?name=${encodeURIComponent(name)}&amp;company=${encodeURIComponent(company)}&amp;challenge=${encodeURIComponent(challenge)}`;
        return new NextResponse(buildTwiml(reply, false, actionUrl, firstName, base, ttsSecret), { headers: { "Content-Type": "text/xml" } });
      }

      // If we didn't have a name, the caller just told us who they are — extract it
      if (!hasName && speechResult.length > 0) {
        // Strip common prefixes iteratively (handles "Hi, it's John", "Yeah this is Sarah", etc.)
        const prefixPattern = /^(yes|yeah|yep|sure|hi|hey|hello|uh|um|speaking|this is|it's|it is|my name is|i'm|im|name's|name is)[,\s]*/gi;
        let extracted = speechResult.trim();
        let prev = "";
        while (extracted !== prev) { prev = extracted; extracted = extracted.replace(prefixPattern, "").trim(); }
        const spokenName = extracted.split(/[\s,!.?]/)[0];
        if (spokenName && spokenName.length > 1 && spokenName.length < 20 && /^[a-zA-Z'-]+$/.test(spokenName)) {
          name = spokenName;
          firstName = spokenName.charAt(0).toUpperCase() + spokenName.slice(1).toLowerCase();
        }
      }

      const actionUrl = `${base}/api/amy/respond?name=${encodeURIComponent(name)}&amp;company=${encodeURIComponent(company)}&amp;challenge=${encodeURIComponent(challenge)}`;
      const context = challenge ? `They mentioned interest in: ${challenge}.` : `They're with ${company}.`;

      const knownName = firstName && firstName.toLowerCase() !== "there";
      const nameNote = knownName
        ? `Their name is ${firstName}.`
        : `You don't have their name yet — if it didn't come up naturally, ask: "Sorry — didn't catch your name?"`;

      const greetingUsed = hasName && firstName ? `Hi, may I speak with ${firstName}?` : `Hey, who am I speaking with?`;
      history.push({ role: "assistant", content: greetingUsed });
      history.push({ role: "user", content: speechResult || "Yes, speaking." });

      const introPrompt = `${nameNote} They're with ${company}. ${context}

YOUR ONLY JOB RIGHT NOW: Give a one-line opener. One sentence. Use this exact greeting:

"Hi, this is Amy over at CyberCraft360 — how are you?"

If you know their name, lead with it: "Hi [name], this is Amy over at CyberCraft360 — how are you?"

DO NOT ask about their business, challenges, or anything work-related yet. Just this greeting, nothing more.`;

      history.push({ role: "user", content: `[CONTEXT: ${introPrompt}]` });
      // Don't inject learnings in opening — they push toward business questions too early
      const reply = await callLLM(history, BASE_SYSTEM);
      const shouldEnd = /\[END_CALL\]/i.test(reply);
      history.push({ role: "assistant", content: reply });
      await redis.set(historyKey, history.filter(m => !m.content?.startsWith("[CONTEXT:")), { ex: 3600 });

      return new NextResponse(buildTwiml(reply, shouldEnd, actionUrl, firstName, base, ttsSecret), { headers: { "Content-Type": "text/xml" } });
    }

    const actionUrl = `${base}/api/amy/respond?name=${encodeURIComponent(name)}&amp;company=${encodeURIComponent(company)}&amp;challenge=${encodeURIComponent(challenge)}${isInbound ? "&amp;inbound=true" : ""}`;

    if (speechResult) {
      history.push({ role: "user", content: speechResult });
    }

    // Barge-in detection — caller spoke while Amy was talking, speech is garbled/short
    // Twilio captures partial speech during playback; result is often 1-3 words or noise
    const isBargein = speechResult.length > 0 && speechResult.split(/\s+/).length <= 3 && history.length > 2;
    if (isBargein) {
      const bargeinReply = `Sorry, I didn't quite catch that — could you say it again?`;
      history.push({ role: "assistant", content: bargeinReply });
      await redis.set(historyKey, history.slice(-24), { ex: 3600 });
      return new NextResponse(buildTwiml(bargeinReply, false, actionUrl, firstName, base, ttsSecret), { headers: { "Content-Type": "text/xml" } });
    }

    // Explicit callback request — caller is clearly asking to be called back later
    // Only trigger when they say "call me back", "call back later", "try me later" etc.
    // Does NOT trigger on "I'm busy but we can talk" or "go ahead" — those stay in the conversation
    const isExplicitCallback = /\b(call me back|call back|try me later|reach me later|call me later|call again later|try again later|call me tomorrow|try tomorrow)\b/i.test(speechResult);
    if (isExplicitCallback) {
      const callbackReply = `Of course, no problem at all! When's the best time to reach you — later today or tomorrow?`;
      history.push({ role: "assistant", content: callbackReply });
      await redis.set(historyKey, history.slice(-24), { ex: 3600 });
      return new NextResponse(buildTwiml(callbackReply, false, actionUrl, firstName, base, ttsSecret), { headers: { "Content-Type": "text/xml" } });
    }

    const reply = await callLLM(history, systemPrompt);
    const shouldEnd = /\[END_CALL\]/i.test(reply);
    let hasBooking = /\[BOOK_EMAIL:/i.test(reply);

    history.push({ role: "assistant", content: reply });

    // Track confirmed email and time preference across turns
    const stateKey = `amy:state:${callSid}`;
    const callState = await redis.get<{ email?: string; time?: string }>(stateKey) ?? {};

    // Parse email from user's speech (handles "saad at gmail dot com", "saad@gmail.com", etc.)
    function parseEmailFromSpeech(text: string): string | null {
      // Direct email format
      const direct = text.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i);
      if (direct) return direct[0].toLowerCase();
      // Spoken format: "word at word dot com" or "word at word dot com dot au" etc.
      const spoken = text.match(/([a-z0-9][\w.+-]*)\s+at\s+([a-z0-9][\w-]*)\s+dot\s+([a-z]{2,})(?:\s+dot\s+([a-z]{2,}))?/i);
      if (spoken) {
        const local = spoken[1].replace(/\s+/g, "").toLowerCase();
        const domain = spoken[2].replace(/\s+/g, "").toLowerCase();
        const tld = spoken[4] ? `${spoken[3]}.${spoken[4]}` : spoken[3];
        return `${local}@${domain}.${tld.toLowerCase()}`;
      }
      return null;
    }

    const parsedEmail = parseEmailFromSpeech(speechResult);
    if (parsedEmail) callState.email = parsedEmail;

    // Detect time preference from user's message — capture day + time if mentioned
    const lastUser = speechResult.toLowerCase();
    const dayMatch = lastUser.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/i);
    const timeOfDay = /morning/i.test(lastUser) ? "morning" : /afternoon/i.test(lastUser) ? "afternoon" : /evening/i.test(lastUser) ? "evening" : null;
    if (dayMatch || timeOfDay) {
      const parts = [dayMatch?.[1], timeOfDay].filter(Boolean);
      callState.time = parts.join(" ") || callState.time || "flexible";
    } else if (/anytime|flexible|any time/i.test(lastUser)) {
      callState.time = "flexible";
    }

    await redis.set(stateKey, callState, { ex: 3600 });

    await redis.set(historyKey, history.slice(-24), { ex: 3600 });

    if (shouldEnd) {
      redis.hincrby("amy:stats", "totalCalls", 1).catch(() => {});
      saveCall(history, hasBooking, name, company).catch(() => {});

      // Write to amy:call-log so transcripts appear on the admin page
      const cleanForLog = history.filter(m => !m.content?.startsWith("[CONTEXT:"));
      const callLogEntry = {
        callSid,
        startTime: new Date().toISOString(),
        outcome: hasBooking ? "booked" : "no-booking",
        phone: callerPhone || "",
        lead: { name: name || "Unknown", company: company || "Unknown" },
        messages: cleanForLog.map(m => ({
          role: m.role,
          content: m.content.replace(/\[END_CALL\]/gi, "").replace(/\[BOOK_EMAIL:[^\]]*\]/gi, "").trim(),
        })).filter(m => m.content),
      };
      const callLog = await redis.get<any[]>("amy:call-log") ?? [];
      callLog.push({ ...callLogEntry, loggedAt: new Date().toISOString() });
      redis.set("amy:call-log", callLog.slice(-500)).catch(() => {});

      // If LLM forgot to emit [BOOK_EMAIL] but we captured email during the call, book anyway
      if (!hasBooking && callState.email) {
        const syntheticReply = `[BOOK_EMAIL: ${callState.email} | ${callState.time ?? "flexible"}]`;
        handleBooking(syntheticReply, name, company, callSid, callerPhone, challenge, history).catch(() => {});
        hasBooking = true;
      } else if (hasBooking) {
        handleBooking(reply, name, company, callSid, callerPhone, challenge, history).catch(() => {});
      }

      // Send transcript email for ALL calls (booked or not) so every conversation is visible
      if (!hasBooking) {
        const cleanHistory = history.filter(m => !m.content?.startsWith("[CONTEXT:"));
        const ct = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "full", timeStyle: "short" });
        const summary = await generateCallSummary(history, name, company).catch(() => "");
        sendEmail({
          to: "info@cybercraft360.com",
          subject: `📞 Call Transcript: ${name || "Unknown"} — ${company}`,
          html: `<!DOCTYPE html><html><head><meta charset="utf-8"/></head>
<body style="margin:0;padding:0;background:#080c14;font-family:'Segoe UI',system-ui,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#080c14;padding:32px 16px;">
<tr><td align="center">
<table width="580" cellpadding="0" cellspacing="0" style="background:#0f1520;border-radius:16px;border:1px solid rgba(255,255,255,0.08);overflow:hidden;max-width:580px;">
  <tr><td style="height:4px;background:linear-gradient(90deg,#a78bfa,#38bdf8);"></td></tr>
  <tr><td style="padding:28px 32px 20px;">
    <p style="margin:0 0 4px;font-size:10px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:rgba(255,255,255,0.25);">CyberCraft360 · Amy</p>
    <h1 style="margin:0;font-size:22px;font-weight:800;color:#fff;">📞 Call Transcript</h1>
    <p style="margin:6px 0 0;font-size:13px;color:rgba(255,255,255,0.4);">${ct} CT</p>
  </td></tr>
  <tr><td style="padding:0 32px;"><div style="height:1px;background:rgba(255,255,255,0.06);"></div></td></tr>
  <tr><td style="padding:20px 32px 0;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-radius:12px;overflow:hidden;">
      <tr><td style="padding:12px 18px;width:110px;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Name</td><td style="padding:12px 18px;font-size:14px;font-weight:600;color:#e4e6f0;">${name || "—"}</td></tr>
      <tr style="border-top:1px solid rgba(255,255,255,0.05);"><td style="padding:12px 18px;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Company</td><td style="padding:12px 18px;font-size:14px;font-weight:600;color:#a78bfa;">${company || "—"}</td></tr>
      <tr style="border-top:1px solid rgba(255,255,255,0.05);"><td style="padding:12px 18px;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Phone</td><td style="padding:12px 18px;font-size:14px;font-weight:600;color:#4ade80;">${callerPhone || "—"}</td></tr>
      <tr style="border-top:1px solid rgba(255,255,255,0.05);"><td style="padding:12px 18px;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Outcome</td><td style="padding:12px 18px;font-size:14px;font-weight:600;color:#f59e0b;">No booking</td></tr>
    </table>
  </td></tr>
  ${challenge ? `<tr><td style="padding:16px 32px 0;"><p style="margin:0 0 10px;font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Pre-Call Context</p><div style="background:rgba(167,139,250,0.06);border:1px solid rgba(167,139,250,0.2);border-radius:10px;padding:14px 16px;font-size:13px;color:rgba(255,255,255,0.75);line-height:1.6;">${challenge}</div></td></tr>` : ""}
  ${summary ? `<tr><td style="padding:16px 32px 0;"><p style="margin:0 0 10px;font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Call Summary (AI)</p><div style="background:rgba(56,189,248,0.05);border:1px solid rgba(56,189,248,0.2);border-radius:10px;padding:14px 16px;font-size:13px;color:rgba(255,255,255,0.75);line-height:1.8;white-space:pre-line;">${summary}</div></td></tr>` : ""}
  <tr><td style="padding:16px 32px 0;">
    <p style="margin:0 0 10px;font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:rgba(255,255,255,0.3);">Full Transcript</p>
    <div style="background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.07);border-radius:10px;overflow:hidden;">
      ${cleanHistory.map((m, i) => {
        const isAmy = m.role === "assistant";
        const cleanContent = m.content.replace(/\[END_CALL\]/gi, "").replace(/\[BOOK_EMAIL:[^\]]*\]/gi, "").trim();
        if (!cleanContent) return "";
        return `<div style="padding:10px 16px;${i > 0 ? "border-top:1px solid rgba(255,255,255,0.04);" : ""}background:${isAmy ? "rgba(230,77,255,0.04)" : "rgba(0,212,255,0.04)"};">
          <div style="font-size:9px;font-weight:800;letter-spacing:0.15em;text-transform:uppercase;color:${isAmy ? "#e64dff" : "#00d4ff"};margin-bottom:4px;">${isAmy ? "Amy" : "Caller"}</div>
          <div style="font-size:13px;color:rgba(255,255,255,0.8);line-height:1.5;">${cleanContent}</div>
        </div>`;
      }).join("")}
    </div>
  </td></tr>
  <tr><td style="padding:16px 32px 24px;border-top:1px solid rgba(255,255,255,0.05);margin-top:16px;"><p style="margin:0;font-size:11px;color:rgba(255,255,255,0.18);">CyberCraft360 · Call SID: ${callSid}</p></td></tr>
</table>
</td></tr>
</table>
</body></html>`,
        }).catch(() => {});
      }

      const log = await redis.get<any[]>("amy:call-log") ?? [];
      log.push({
        callSid, to: name, name, company, challenge,
        status: "completed",
        messages: history.length,
        transcript: history.filter(m => !m.content?.startsWith("[CONTEXT:")),
        booked: hasBooking,
        loggedAt: new Date().toISOString(),
      });
      redis.set("amy:call-log", log.slice(-500)).catch(() => {});
    }

    return new NextResponse(buildTwiml(reply, shouldEnd, actionUrl, firstName, base, ttsSecret), { headers: { "Content-Type": "text/xml" } });

  } catch (err) {
    console.error("[Amy respond] error:", err);
    const fallbackBase = process.env.NEXT_PUBLIC_SITE_URL || "https://cybercraft360.com";
    const fallbackSecret = process.env.ADMIN_SECRET || "";
    const fallbackTts = signTtsUrl("Hey, my connection's acting up — really sorry about that. Someone from CyberCraft360 will follow up with you shortly. Really appreciate your time!", fallbackBase, fallbackSecret);
    return new NextResponse(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Play>${fallbackTts}</Play>
  <Hangup/>
</Response>`, { headers: { "Content-Type": "text/xml" } });
  }
}

