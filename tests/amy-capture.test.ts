import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseEmail, classifyConfirmation, applyCorrection, parsePhone, readbackEmail, readbackPhone, captureStep, newCaptureState,
  startEmailCapture, gateBooking, parseBookTag, replyAsksForEmail, normalizeCallerId, looksNonEnglish,
  type CaptureState,
} from "../src/lib/amy-capture.ts";

// ---------- Email: should parse to exactly this address ----------
const EMAIL_OK: Array<[string, string]> = [
  ["saad at gmail dot com", "saad@gmail.com"],
  ["s a a d at gmail dot com", "saad@gmail.com"],
  ["s double a d at gmail dot com", "saad@gmail.com"],
  ["saad one nine nine four at gmail dot com", "saad1994@gmail.com"],
  ["s a a d one nine nine four at g mail dot com", "saad1994@gmail.com"],
  ["john dot smith at outlook dot com", "john.smith@outlook.com"],
  ["john underscore smith at yahoo dot com", "john_smith@yahoo.com"],
  ["j o h n dash s m i t h at hotmail dot com", "john-smith@hotmail.com"],
  ["s as in sam a as in apple a as in apple d as in dog at gmail dot com", "saad@gmail.com"],
  ["sad at gmail", "sad@gmail.com"],
  ["saad@gmail.com", "saad@gmail.com"],
  ["j-o-h-n at gmail dot com", "john@gmail.com"],
  ["John at gmail.com", "john@gmail.com"],
  ["my email is s a a d at the rate gmail dot com", "saad@gmail.com"],
  ["sierra alpha alpha delta at gmail dot com", "saad@gmail.com"],
  ["maria plus leads at gmail dot com", "maria+leads@gmail.com"],
  ["m a r i a dot l o p e z at icloud dot com", "maria.lopez@icloud.com"],
  ["info at cybercraft three six zero dot com", "info@cybercraft360.com"],
  ["kevin nineteen eighty five at gmail dot com", "kevin1985@gmail.com"],
  ["dave twenty twenty four at yahoo dot com", "dave2024@yahoo.com"],
  ["double u e b at gmail dot com", "web@gmail.com"],
  ["amy at acme realty dot com", "amy@acmerealty.com"],
  ["amy at a c m e realty dot com", "amy@acmerealty.com"],
  ["t double l at gmail dot com", "tll@gmail.com"],
  ["sam at smith and sons dot com", "sam@smithandsons.com"],
  ["contact at my company dot co dot uk", "contact@mycompany.co.uk"],
  ["jane at company dot net", "jane@company.net"],
  ["yeah it's saad at gmail dot com thanks", "saad@gmail.com"],
  ["saad at gmail dot com please", "saad@gmail.com"],
  ["SAAD AT GMAIL DOT COM", "saad@gmail.com"],
  ["s. a. a. d. at gmail dot com", "saad@gmail.com"],
  ["saad at gmail dot com no wait sad at gmail dot com", "sad@gmail.com"],
  ["my email is bob at b o b s plumbing dot com", "bob@bobsplumbing.com"],
  ["tina at g mail", "tina@gmail.com"],
  ["lee at hot mail dot com", "lee@hotmail.com"],
  ["olivia at proton mail dot com", "olivia@protonmail.com"],
  ["ed at aol dot com", "ed@aol.com"],
  ["paul under score jones at gmail dot com", "paul_jones@gmail.com"],
  ["a b c one two three at gmail dot com", "abc123@gmail.com"],
  ["john dot q dot public at gmail dot com", "john.q.public@gmail.com"],
  ["saad actually sorry sad at gmail dot com", "sad@gmail.com"],
  ["leasing at summit commercial dot com", "leasing@summitcommercial.com"],
  ["broker one oh one at gmail dot com", "broker101@gmail.com"],
  ["m i k e at gmail dot com", "mike@gmail.com"],
  ["my email address is r e y e s at reyes properties dot com", "reyes@reyesproperties.com"],
  ["priya at gmail dot c o m", "priya@gmail.com"],
  ["sierra tango uniform at gmail dot com", "stu@gmail.com"],
];
for (const [input, want] of EMAIL_OK) {
  test(`email parses: "${input}"`, () => {
    const r = parseEmail(input);
    assert.equal(r.kind === "email" ? r.email : `${r.kind}`, want);
  });
}

// ---------- Email: must NOT be auto-extracted; must ask ----------
const EMAIL_AMBIGUOUS: Array<[string, string]> = [
  ["mike at gmail dot com", "nato_word"],
  ["victor at acme dot com", "nato_word"],
  ["hotel at gmail dot com", "nato_word"],
  ["saad twenty one at gmail dot com", "number_phrase"],
  ["saad one hundred at gmail dot com", "number_phrase"],
  ["info at cybercraft three sixty dot com", "number_phrase"],
  ["john smith at gmail dot com", "word_join"],
  ["saad at acme", "missing_tld"],
  ["saad at gmail dot com and john at yahoo dot com", "multiple_at"],
  ["double at gmail dot com", "double_what"],
  ["mike reyes at gmail dot com", "nato_word"],
];
for (const [input, reason] of EMAIL_AMBIGUOUS) {
  test(`email is ambiguous (${reason}): "${input}"`, () => {
    const r = parseEmail(input);
    assert.equal(r.kind, "ambiguous");
    if (r.kind === "ambiguous") { assert.equal(r.reason, reason); assert.ok(r.question.length > 10); }
  });
}

for (const input of ["i don't have one", "why do you need my email", "hello", "", "yes", "what is this for"]) {
  test(`no email in: "${input}"`, () => assert.equal(parseEmail(input).kind, "none"));
}

test("partial: domain only", () => assert.deepEqual(parseEmail("at yahoo dot com"), { kind: "partial", local: undefined, domain: "yahoo.com" }));
test("partial: local only", () => { const r = parseEmail("saad at"); assert.equal(r.kind, "partial"); });
test("part=local parses spelled letters", () => assert.deepEqual(parseEmail("s a a d", { part: "local" }), { kind: "partial", local: "saad" }));
test("part=domain parses a bare domain", () => assert.deepEqual(parseEmail("yahoo dot com", { part: "domain" }), { kind: "partial", domain: "yahoo.com" }));
test("ambiguous local keeps the good domain", () => { const r = parseEmail("mike at gmail dot com"); assert.ok(r.kind === "ambiguous" && r.domain === "gmail.com"); });

// ---------- Confirmations ----------
const YES = ["Yes", "yes", "Correct", "That's right", "Exactly", "Yes, that's correct", "yeah", "yep", "absolutely", "you got it", "sounds right", "uh huh", "Yes that's right", "that is correct", "right", "mhm"];
const NO = ["No", "Incorrect", "That's wrong", "Nope", "Not quite", "nah", "that's not right", "No that's wrong", "negative", "not exactly", "that is incorrect", "wrong"];
const UNCLEAR = ["hmm", "what", "can you repeat that", "why do you need it", "", "I think so maybe"];
for (const t of YES) test(`confirmation yes: "${t}"`, () => assert.equal(classifyConfirmation(t).kind, "yes"));
for (const t of NO) test(`confirmation no: "${t}"`, () => assert.equal(classifyConfirmation(t).kind, "no"));
for (const t of UNCLEAR) test(`confirmation unclear: "${t}"`, () => assert.equal(classifyConfirmation(t).kind, "unclear"));
test("confirmation: 'yes but' is a correction, not a yes", () => {
  const c = classifyConfirmation("yes but it's saad with two a's");
  assert.equal(c.kind, "no"); assert.match(c.rest, /saad/);
});
test("confirmation: 'no it's ...' keeps the correction text", () => assert.match(classifyConfirmation("no, it's s a d at gmail dot com").rest, /s a d at gmail/));

// ---------- Corrections preserve the rest ----------
test("correction: full replacement", () => assert.deepEqual(applyCorrection("saad@gmail.com", "it's sad at gmail dot com"), { kind: "email", email: "sad@gmail.com" }));
test("correction: domain only keeps local part", () => assert.deepEqual(applyCorrection("saad@gmail.com", "the domain is yahoo dot com"), { kind: "email", email: "saad@yahoo.com" }));
test("correction: letter swap", () => assert.deepEqual(applyCorrection("faad@gmail.com", "s as in sam not f"), { kind: "email", email: "saad@gmail.com" }));
test("correction: swap with repeated letter asks to respell", () => { const r = applyCorrection("saad@gmail.com", "a not e"); assert.notEqual(r.kind, "email"); });
test("correction: unparseable asks which part", () => assert.deepEqual(applyCorrection("saad@gmail.com", "hmm no"), { kind: "ask_part" }));

// ---------- Read-backs ----------
test("readback spells the local part and speaks the provider", () => assert.equal(readbackEmail("saad1994@gmail.com"), "S, A, A, D, one, nine, nine, four, at, gmail dot com"));
test("readback speaks symbols", () => assert.match(readbackEmail("john.smith_x@outlook.com"), /J, O, H, N, dot, S, M, I, T, H, underscore, X/));
test("readback spells unknown domains", () => assert.match(readbackEmail("amy@acmerealty.com"), /acmerealty, spelled A, C, M, E, R, E, A, L, T, Y/));

// ---------- Phone ----------
const PHONE_OK: Array<[string, string]> = [
  ["nine one three two four zero six one two four", "+19132406124"],
  ["9 1 3 2 4 0 6 1 2 4", "+19132406124"],
  ["913-240-6124", "+19132406124"],
  ["my number is nine one three, two four oh, six one two four", "+19132406124"],
  ["one nine one three two four zero six one two four", "+19132406124"],
  ["(913) 240-6124", "+19132406124"],
  ["nine one three two four zero six one double two", "+19132406122"],
];
for (const [i, want] of PHONE_OK) test(`phone parses: "${i}"`, () => { const r = parsePhone(i); assert.equal(r.kind === "phone" ? r.e164 : r.kind, want); });
for (const i of ["five five five one two three four", "nine one three two forty six one two four", "one two three"]) test(`phone is ambiguous: "${i}"`, () => assert.equal(parsePhone(i).kind, "ambiguous"));
test("phone: keypad digits", () => assert.deepEqual(parsePhone("", "7135551234"), { kind: "phone", e164: "+17135551234" }));
test("phone: short keypad entry is rejected", () => assert.equal(parsePhone("", "12345").kind, "ambiguous"));
test("phone: no number in speech", () => assert.equal(parsePhone("hello there").kind, "none"));
test("phone readback", () => assert.equal(readbackPhone("+19132406124"), "nine one three, two four zero, six one two four"));
test("caller id normalization", () => { assert.equal(normalizeCallerId("+19132406124"), "+19132406124"); assert.equal(normalizeCallerId("anonymous"), undefined); assert.equal(normalizeCallerId(""), undefined); });

// ---------- State machine ----------
const say = (r: ReturnType<typeof captureStep>) => (r.action.type === "say" ? r.action.text : "");
function awaiting(callerId = "+19132406124"): CaptureState { return startEmailCapture(newCaptureState(callerId)); }

test("flow: email is NOT confirmed until the caller says yes", () => {
  let r = captureStep(awaiting(), { text: "s a a d at gmail dot com" });
  assert.equal(r.state.email.status, "awaiting_confirm");
  assert.equal(r.state.email.confirmed, undefined);
  assert.match(say(r), /S, A, A, D, at, gmail dot com/);
  r = captureStep(r.state, { text: "yes" });
  assert.equal(r.state.email.confirmed, "saad@gmail.com");
  assert.equal(r.action.type, "llm");
});
for (const yes of ["yes", "correct", "that's right", "exactly", "yes, that's correct"]) {
  test(`flow: short confirmation "${yes}" confirms (not treated as garbled)`, () => {
    let r = captureStep(awaiting(), { text: "saad at gmail dot com" });
    r = captureStep(r.state, { text: yes });
    assert.equal(r.state.email.confirmed, "saad@gmail.com");
  });
}
for (const no of ["no", "nope", "incorrect", "that's wrong", "not quite"]) {
  test(`flow: short denial "${no}" never confirms`, () => {
    let r = captureStep(awaiting(), { text: "saad at gmail dot com" });
    r = captureStep(r.state, { text: no });
    assert.equal(r.state.email.confirmed, undefined);
    assert.equal(r.action.type, "say");
  });
}
test("flow: correction keeps unchanged portion and asks again", () => {
  let r = captureStep(awaiting(), { text: "saad at gmail dot com" });
  r = captureStep(r.state, { text: "no, the domain is yahoo dot com" });
  assert.equal(r.state.email.candidate, "saad@yahoo.com");
  assert.equal(r.state.email.status, "awaiting_confirm");
  assert.equal(r.state.email.confirmed, undefined);
});
test("flow: bare 'no' asks which part, then re-collects only that part", () => {
  let r = captureStep(awaiting(), { text: "saad at gmail dot com" });
  r = captureStep(r.state, { text: "no" });
  assert.equal(r.state.email.status, "awaiting_part_choice");
  r = captureStep(r.state, { text: "the part before the at sign" });
  assert.equal(r.state.email.part, "local");
  assert.equal(r.state.email.keep?.domain, "gmail.com");
  r = captureStep(r.state, { text: "s a d" });
  assert.equal(r.state.email.candidate, "sad@gmail.com");
});
test("flow: ambiguous 'mike' triggers a question and keeps the domain", () => {
  let r = captureStep(awaiting(), { text: "mike at gmail dot com" });
  assert.equal(r.state.email.candidate, undefined);
  assert.match(say(r), /Mike|mike/);
  assert.equal(r.state.email.keep?.domain, "gmail.com");
  r = captureStep(r.state, { text: "m i k e" });
  assert.equal(r.state.email.candidate, "mike@gmail.com");
});
test("flow: two failed attempts offer a callback with the caller-ID number", () => {
  let r = captureStep(awaiting(), { text: "umm let me think" });
  assert.equal(r.state.email.status, "awaiting_email");
  r = captureStep(r.state, { text: "uh" });
  assert.equal(r.state.email.status, "failed");
  assert.equal(r.state.phone.status, "awaiting_confirm");
  assert.match(say(r), /call you back/i);
  assert.match(say(r), /nine one three, two four zero, six one two four/);
});
test("flow: caller who declines email goes straight to callback", () => {
  const r = captureStep(awaiting(), { text: "I'd rather not give my email" });
  assert.equal(r.state.email.status, "failed");
  assert.equal(r.state.phone.status, "awaiting_confirm");
});
test("flow: a real question while awaiting email goes to the LLM, not counted as a failure", () => {
  const r = captureStep(awaiting(), { text: "why do you need my email address for this call exactly" });
  assert.equal(r.action.type, "llm");
  assert.equal(r.state.email.attempts, 0);
});
test("flow: volunteered email is captured even if never requested", () => {
  const r = captureStep(newCaptureState("+19132406124"), { text: "sure it's saad at gmail dot com" });
  assert.equal(r.state.email.candidate, "saad@gmail.com");
  assert.equal(r.state.email.confirmed, undefined);
});
test("flow: unrelated chatter passes through to the LLM", () => assert.equal(captureStep(newCaptureState(), { text: "we have about twelve trucks across Houston" }).action.type, "llm"));
test("flow: very low confidence on a non-email answer is re-asked", () => {
  const r = captureStep(awaiting(), { text: "blah", confidence: 0.05 });
  assert.equal(r.action.type, "say");
});
test("flow: phone — caller ID confirmed by the caller", () => {
  let r = captureStep(awaiting(), { text: "I'd rather not" });
  r = captureStep(r.state, { text: "yes" });
  assert.equal(r.state.phone.confirmed, "+19132406124");
});
test("flow: phone — caller ID is NOT verified until confirmed", () => {
  const r = captureStep(awaiting(), { text: "I'd rather not" });
  assert.equal(r.state.phone.confirmed, undefined);
  assert.equal(r.state.phone.callerId, "+19132406124");
});
test("flow: phone — keypad entry replaces caller ID, then needs yes", () => {
  let r = captureStep(awaiting(), { text: "I'd rather not" });
  r = captureStep(r.state, { text: "", digits: "7135551234" });
  assert.equal(r.state.phone.candidate, "+17135551234");
  assert.equal(r.state.phone.confirmed, undefined);
  r = captureStep(r.state, { text: "yes" });
  assert.equal(r.state.phone.confirmed, "+17135551234");
});
test("flow: phone — spoken different number", () => {
  let r = captureStep(awaiting(), { text: "I'd rather not" });
  r = captureStep(r.state, { text: "no" });
  assert.equal(r.state.phone.status, "awaiting_number");
  r = captureStep(r.state, { text: "seven one three five five five one two three four" });
  assert.equal(r.state.phone.candidate, "+17135551234");
});
test("flow: phone — no caller ID asks for a number", () => {
  const r = captureStep(startEmailCapture(newCaptureState(undefined)), { text: "I'd rather not" });
  assert.equal(r.state.phone.status, "awaiting_number");
});
test("flow: non-English callers are passed to the LLM untouched", () => {
  const r = captureStep(awaiting(), { text: "hola quiero reservar una llamada por favor gracias" });
  assert.equal(r.action.type, "llm"); assert.equal(r.state.lang, "other");
});
test("language heuristic", () => { assert.equal(looksNonEnglish("saad at gmail dot com"), false); assert.equal(looksNonEnglish("hola gracias por llamar"), true); });

// ---------- Booking gate ----------
test("gate: email booking blocked until confirmed", () => {
  const g = gateBooking(newCaptureState("+19132406124"), parseBookTag("[BOOK_EMAIL: x@y.com | tuesday morning] [END_CALL]")!);
  assert.equal(g.ok, false);
});
test("gate: confirmed email passes and uses the CONFIRMED value, not the tag", () => {
  let r = captureStep(awaiting(), { text: "saad at gmail dot com" });
  r = captureStep(r.state, { text: "yes" });
  const g = gateBooking(r.state, parseBookTag("[BOOK_EMAIL: wrong@example.com | tuesday morning]")!);
  assert.ok(g.ok && g.contact.email === "saad@gmail.com");
});
test("gate: callback needs a confirmed phone", () => {
  const g = gateBooking(newCaptureState("+19132406124"), { kind: "callback", time: "tomorrow 10am" });
  assert.equal(g.ok, false);
  if (!g.ok) assert.equal(g.state.phone.status, "awaiting_confirm");
});
test("gate: unconfirmed candidate email is re-read, not used", () => {
  const r = captureStep(awaiting(), { text: "saad at gmail dot com" });
  const g = gateBooking(r.state, { kind: "email", time: "monday" });
  assert.equal(g.ok, false);
  if (!g.ok) assert.match(g.action.type === "say" ? g.action.text : "", /S, A, A, D/);
});
test("book tag parsing", () => {
  assert.deepEqual(parseBookTag("ok [BOOK_EMAIL: callback | tomorrow morning] [END_CALL]"), { kind: "callback", time: "tomorrow morning" });
  assert.deepEqual(parseBookTag("[BOOK_EMAIL: a@b.com | email only]"), { kind: "email_only", time: "email only" });
  assert.equal(parseBookTag("no tag here"), null);
});
test("reply asks for email", () => {
  assert.equal(replyAsksForEmail("What's the best email for the calendar invite?"), true);
  assert.equal(replyAsksForEmail("You're all set, Saad will email you soon."), false);
});

// ---------- Never claim a booking that does not exist ----------
import { claimsBooked } from "../src/lib/amy-capture.ts";
for (const t of ["You're all set, Saad will be in touch.", "I've got you booked for Tuesday.", "I'm sending that confirmation over now.", "Your calendar invite is on its way.", "You are booked for 10am", "I have you scheduled for Monday"]) {
  test(`claims booking: "${t}"`, () => assert.equal(claimsBooked(t), true));
}
for (const t of ["What day works best for you?", "Is there anything else on your mind?", "Saad will follow up with you directly.", "Great, let's find a time."]) {
  test(`does not claim booking: "${t}"`, () => assert.equal(claimsBooked(t), false));
}

// ---------- Language guard ----------
import { looksEnglish } from "../src/lib/amy-capture.ts";
test("lang: a false non-English flag recovers on clearly English speech", () => {
  let r = captureStep(newCaptureState("+19132406124"), { text: "Jose de la Cruz por favor" });
  assert.equal(r.state.lang, "other");
  r = captureStep(r.state, { text: "yes I would like to book a call with you" });
  assert.equal(r.state.lang, "en");
});
test("lang: a short English reply does not flip a genuinely non-English call back", () => {
  let r = captureStep(newCaptureState("+19132406124"), { text: "hola quiero reservar una llamada por favor gracias" });
  r = captureStep(r.state, { text: "yes" });
  assert.equal(r.state.lang, "other");
});
test("lang: non-English calls never confirm, but keep a best-effort unverified candidate", () => {
  let r = captureStep(startEmailCapture(newCaptureState("+19132406124")), { text: "hola gracias es saad at gmail dot com para usted" });
  assert.equal(r.state.lang, "other");
  assert.equal(r.state.email.confirmed, undefined);
  assert.equal(r.action.type, "llm");
});
test("looksEnglish", () => { assert.equal(looksEnglish("I would like to book a call about the plan"), true); assert.equal(looksEnglish("yes"), false); });
