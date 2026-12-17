// Deterministic capture of caller contact details (email, phone) from speech-to-text output.
// Pure functions and a small state machine: no I/O, no imports, so it is fully unit-testable.
// Principle: never guess. If an utterance has more than one plausible reading, ask for clarification.

export type Part = "local" | "domain";

export type EmailParse =
  | { kind: "email"; email: string }
  | { kind: "partial"; local?: string; domain?: string }
  | { kind: "ambiguous"; reason: string; question: string; part: Part; local?: string; domain?: string }
  | { kind: "none" };

type Ambiguity = { reason: string; question: string };
type SegResult = { value: string; ambiguity?: Ambiguity };

const DIGIT_WORDS: Record<string, string> = {
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
};
const TEENS_TENS = new Set([
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
  "twenty", "thirty", "forty", "fourty", "fifty", "sixty", "seventy", "eighty", "ninety",
]);
const BIG_NUMBERS = new Set(["hundred", "thousand", "million"]);
const NATO: Record<string, string> = {
  alpha: "a", alfa: "a", bravo: "b", charlie: "c", delta: "d", echo: "e", foxtrot: "f", golf: "g", hotel: "h",
  india: "i", juliet: "j", juliett: "j", kilo: "k", lima: "l", mike: "m", november: "n", oscar: "o", papa: "p",
  quebec: "q", romeo: "r", sierra: "s", tango: "t", uniform: "u", victor: "v", whiskey: "w", whisky: "w",
  xray: "x", "x-ray": "x", yankee: "y", zulu: "z",
};
// Spoken letter names that STT sometimes returns instead of the letter. Only used when the caller is clearly spelling.
const HOMOPHONES: Record<string, string> = {
  bee: "b", see: "c", sea: "c", dee: "d", gee: "g", aitch: "h", jay: "j", kay: "k", el: "l", em: "m", en: "n",
  oh: "o", pee: "p", queue: "q", are: "r", ess: "s", tee: "t", you: "u", why: "y", zee: "z", zed: "z", ex: "x", ef: "f", eye: "i",
};
const SYMBOLS: Record<string, string> = {
  dot: ".", period: ".", point: ".", dash: "-", hyphen: "-", underscore: "_", plus: "+",
};

const KNOWN_PROVIDERS: Record<string, string> = {
  gmail: "gmail.com", googlemail: "googlemail.com", yahoo: "yahoo.com", outlook: "outlook.com", hotmail: "hotmail.com",
  icloud: "icloud.com", aol: "aol.com", protonmail: "protonmail.com", msn: "msn.com", live: "live.com",
  comcast: "comcast.net", verizon: "verizon.net", sbcglobal: "sbcglobal.net", me: "me.com",
};
const PROVIDER_PHRASES: Array<[RegExp, string]> = [
  [/\bg ?-? ?mail\b/g, "gmail"], [/\bgee mail\b/g, "gmail"], [/\bhot ?-? ?mail\b/g, "hotmail"], [/\bi ?cloud\b/g, "icloud"],
  [/\bya ?hoo+\b/g, "yahoo"], [/\bproton ?mail\b/g, "protonmail"], [/\bout ?look\b/g, "outlook"], [/\ba o l\b/g, "aol"],
  [/\bgoogle ?mail\b/g, "googlemail"],
];

const LEADING_FILLER = new Set([
  "my", "email", "e-mail", "address", "is", "it's", "its", "that's", "thats", "the", "uh", "um", "umm", "uhh", "so", "okay",
  "ok", "yeah", "yes", "yep", "sure", "well", "alright", "please", "it", "would", "be", "here", "mail",
]);
const TRAILING_FILLER = new Set(["please", "thanks", "thank", "you", "okay", "ok", "right", "thats", "that's", "it", "is", "that", "all", "yeah"]);
const INNER_FILLER = new Set(["uh", "um", "umm", "uhh", "hmm", "like"]);

const ones = (n: string) => DIGIT_WORDS[n];
const isDigitWord = (w: string) => w in DIGIT_WORDS;
const isSingleLetter = (w: string) => /^[a-z]$/.test(w);

function cleanToken(t: string): string {
  return t.replace(/^[.']+|[.']+$/g, "").replace(/'s$/, "");
}

function lastSegment(text: string): string {
  const parts = text.split(/\b(?:no wait|wait no|wait|scratch that|sorry|i mean|actually|let me start over|start over|correction|my bad)\b/);
  for (let i = parts.length - 1; i >= 0; i--) if (/[a-z0-9@]/.test(parts[i])) return parts[i];
  return text;
}

export function tokenize(text: string): string[] {
  let t = text.toLowerCase().replace(/[’‘]/g, "'");
  t = t.replace(/\s*@\s*/g, " at ");
  t = t.replace(/\bat the rate( of)?\b|\bat sign\b|\bat symbol\b/g, " at ");
  t = t.replace(/\bdot[- ]?(com|net|org|edu|gov|io|co|us)\b/g, " dot $1 ");
  t = t.replace(/\b([a-z])\.(?=\s|$)/g, "$1 ");
  t = t.replace(/\b[a-z](?:-[a-z])+\b/g, (m) => m.replace(/-/g, " "));
  t = t.replace(/[,;:!?"()]/g, " ");
  const toks = t.split(/\s+/).map(cleanToken).filter(Boolean);
  const out: string[] = [];
  for (const tok of toks) {
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(tok) && /[a-z]/.test(tok)) {
      // "gmail.com" typed out by the recognizer: split into labels
      tok.split(".").forEach((label, i) => { if (i > 0) out.push("dot"); out.push(label); });
    } else out.push(tok);
  }
  return out;
}

function trimFillers(toks: string[]): string[] {
  let s = 0, e = toks.length;
  while (s < e && LEADING_FILLER.has(toks[s])) s++;
  while (e > s && TRAILING_FILLER.has(toks[e - 1])) e--;
  return toks.slice(s, e).filter((t) => !INNER_FILLER.has(t));
}

function spellingContext(toks: string[]): boolean {
  const letters = toks.filter(isSingleLetter);
  const nonAI = letters.filter((l) => l !== "a" && l !== "i");
  return nonAI.length >= 2 || letters.length >= 3;
}

function charFor(tok: string | undefined, spelling: boolean): string | null {
  if (!tok) return null;
  if (isSingleLetter(tok)) return tok;
  if (isDigitWord(tok)) return ones(tok);
  if (/^\d$/.test(tok)) return tok;
  if (NATO[tok]) return NATO[tok];
  if (spelling && HOMOPHONES[tok]) return HOMOPHONES[tok];
  return null;
}

// Collapse "s as in sam", "b for boy" into the bare letter.
function collapseAsIn(toks: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i];
    const next = toks[i + 1], next2 = toks[i + 2], next3 = toks[i + 3];
    if (isSingleLetter(w) && next === "as" && next2 === "in" && next3) { out.push(w); i += 3; continue; }
    if (isSingleLetter(w) && (next === "for" || next === "like") && next2 && !isSingleLetter(next2) && next3 !== "at") { out.push(w); i += 2; continue; }
    out.push(w);
  }
  return out;
}

function evalYear(run: string[]): string | null {
  const [first, ...rest] = run;
  if (first !== "nineteen" && first !== "twenty") return null;
  const prefix = first === "nineteen" ? "19" : "20";
  const tensVal: Record<string, string> = { twenty: "2", thirty: "3", forty: "4", fourty: "4", fifty: "5", sixty: "6", seventy: "7", eighty: "8", ninety: "9" };
  const teenVal: Record<string, string> = { ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19" };
  if (rest.length === 1 && tensVal[rest[0]]) return prefix + tensVal[rest[0]] + "0";
  if (rest.length === 1 && teenVal[rest[0]]) return prefix + teenVal[rest[0]];
  if (rest.length === 2 && tensVal[rest[0]] && isDigitWord(rest[1])) return prefix + tensVal[rest[0]] + ones(rest[1]);
  if (rest.length === 2 && rest[0] === "oh" && isDigitWord(rest[1])) return prefix + "0" + ones(rest[1]);
  return null;
}

function convertSegment(tokens0: string[], seg: Part, spelling: boolean): SegResult {
  const t = collapseAsIn(tokens0);
  const pieces: Array<{ s: string; type: "letter" | "digit" | "word" | "sym" }> = [];
  let i = 0;
  while (i < t.length) {
    const w = t[i];
    if (SYMBOLS[w]) { pieces.push({ s: SYMBOLS[w], type: "sym" }); i++; continue; }
    if (w === "under" && t[i + 1] === "score") { pieces.push({ s: "_", type: "sym" }); i += 2; continue; }
    if (w === "double" || w === "triple") {
      const n = w === "double" ? 2 : 3, nx = t[i + 1];
      if (w === "double" && (nx === "u" || nx === "you")) { pieces.push({ s: "w", type: "letter" }); i += 2; continue; }
      const ch = charFor(nx, spelling);
      if (!ch) return { value: "", ambiguity: { reason: "double_what", question: `I heard "${w}" but not what to repeat. Could you say that part again, spelling it out?` } };
      pieces.push({ s: ch.repeat(n), type: /\d/.test(ch) ? "digit" : "letter" });
      i += 2; continue;
    }
    if (NATO[w]) {
      let j = i; const letters: string[] = [];
      while (j < t.length && NATO[t[j]]) { letters.push(NATO[t[j]]); j++; }
      if (letters.length >= 3) { letters.forEach((l) => pieces.push({ s: l, type: "letter" })); i = j; continue; }
      const word = t[i];
      return { value: "", ambiguity: { reason: "nato_word", question: `I heard the word "${word}". Is that the letter ${NATO[word].toUpperCase()}, or the word ${word}? Please say that part again, spelling it one letter at a time.` } };
    }
    const numeric = (x: string) => isDigitWord(x) || TEENS_TENS.has(x) || BIG_NUMBERS.has(x) || x === "oh" || /^\d+$/.test(x);
    if (numeric(w) && !(w === "oh" && !(numeric(t[i - 1] ?? "") || numeric(t[i + 1] ?? "")))) {
      let j = i; const run: string[] = [];
      while (j < t.length && numeric(t[j])) { run.push(t[j]); j++; }
      const simple = run.every((x) => isDigitWord(x) || x === "oh" || /^\d+$/.test(x));
      if (simple) { pieces.push({ s: run.map((x) => (isDigitWord(x) ? ones(x) : x === "oh" ? "0" : x)).join(""), type: "digit" }); i = j; continue; }
      const year = evalYear(run);
      if (year) { pieces.push({ s: year, type: "digit" }); i = j; continue; }
      return { value: "", ambiguity: { reason: "number_phrase", question: `I heard "${run.join(" ")}". Could you say those digits one at a time?` } };
    }
    if (w === "oh") {
      if (spelling) { pieces.push({ s: "o", type: "letter" }); }
      i++; continue;
    }
    if (isSingleLetter(w)) { pieces.push({ s: w, type: "letter" }); i++; continue; }
    if (spelling && HOMOPHONES[w]) { pieces.push({ s: HOMOPHONES[w], type: "letter" }); i++; continue; }
    const word = w.replace(/[^a-z0-9]/g, "");
    if (word) pieces.push({ s: word, type: /^\d+$/.test(word) ? "digit" : "word" });
    i++;
  }
  if (seg === "local") {
    for (let k = 0; k < pieces.length - 1; k++) {
      if (pieces[k].type === "word" && pieces[k + 1].type === "word") {
        return { value: "", ambiguity: { reason: "word_join", question: `I heard "${pieces[k].s}" and "${pieces[k + 1].s}" together. Is there a dot, an underscore, a dash, or nothing between them? Please say the part before the at sign again, including any dot, dash or underscore.` } };
      }
    }
  }
  return { value: pieces.map((p) => p.s).join("") };
}

const EMAIL_RE = /^[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}$/;

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email) && !email.includes("..") && !/\.@/.test(email) && !/^\./.test(email);
}

function convertDomain(toks: string[], spelling: boolean): { domain?: string; ambiguity?: Ambiguity; partialLabel?: string } {
  let joined = toks.join(" ");
  for (const [re, rep] of PROVIDER_PHRASES) joined = joined.replace(re, rep);
  const t = joined.split(/\s+/).filter(Boolean);
  const groups: string[][] = [[]];
  for (const tok of t) { if (tok === "dot" || tok === "period" || tok === "point") groups.push([]); else groups[groups.length - 1].push(tok); }
  const labels: string[] = [];
  for (const g of groups) {
    if (!g.length) continue;
    const r = convertSegment(g, "domain", spelling);
    if (r.ambiguity) return { ambiguity: r.ambiguity };
    labels.push(r.value);
  }
  if (!labels.length) return {};
  if (labels.length === 1) {
    const only = labels[0];
    if (KNOWN_PROVIDERS[only]) return { domain: KNOWN_PROVIDERS[only] };
    return { ambiguity: { reason: "missing_tld", question: `I have ${only} for the website part. What comes after the dot at the end, like com, net or org?` }, partialLabel: only };
  }
  return { domain: labels.join(".") };
}

export function parseEmail(text: string, opts: { part?: Part } = {}): EmailParse {
  const raw = lastSegment(text.toLowerCase());
  const direct = raw.match(/[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+/);
  if (direct && !opts.part && isValidEmail(direct[0])) return { kind: "email", email: direct[0] };

  let toks = trimFillers(tokenize(raw));
  if (!toks.length) return { kind: "none" };
  const spelling = spellingContext(toks);
  const atIdx = toks.reduce<number[]>((a, t, i) => (t === "at" ? [...a, i] : a), []);

  const localOf = (ts: string[]) => convertSegment(ts, "local", spelling);
  const mk = (local: string, domain: string): EmailParse => {
    const email = `${local}@${domain}`;
    return isValidEmail(email) ? { kind: "email", email } : { kind: "none" };
  };

  if (atIdx.length === 0) {
    if (opts.part === "local") {
      const r = localOf(toks);
      if (r.ambiguity) return { kind: "ambiguous", ...r.ambiguity, part: "local" };
      return r.value ? { kind: "partial", local: r.value } : { kind: "none" };
    }
    if (opts.part === "domain" || toks.some((x) => KNOWN_PROVIDERS[x] || x === "dot")) {
      // "saad gmail dot com" (recognizer dropped the "at") or a domain-only answer
      const provIdx = toks.findIndex((x) => KNOWN_PROVIDERS[x] !== undefined);
      if (opts.part !== "domain" && provIdx > 0) {
        const l = localOf(toks.slice(0, provIdx));
        if (l.ambiguity) return { kind: "ambiguous", ...l.ambiguity, part: "local" };
        const d = convertDomain(toks.slice(provIdx), spelling);
        if (d.ambiguity) return { kind: "ambiguous", ...d.ambiguity, part: "domain", local: l.value };
        if (l.value && d.domain) return mk(l.value, d.domain);
      }
      const d = convertDomain(toks, spelling);
      if (d.ambiguity) return { kind: "ambiguous", ...d.ambiguity, part: "domain" };
      if (d.domain && (opts.part === "domain" || KNOWN_PROVIDERS[d.domain.split(".")[0]])) return { kind: "partial", domain: d.domain };
    }
    return { kind: "none" };
  }
  if (atIdx.length > 1) {
    return { kind: "ambiguous", reason: "multiple_at", part: "local", question: "I heard the word at more than once. Could you say your email again, spelling the part before the at sign one letter at a time?" };
  }
  const at = atIdx[0];
  const localToks = toks.slice(0, at), domainToks = toks.slice(at + 1);
  const dRes = domainToks.length ? convertDomain(domainToks, spelling) : undefined;
  let local: string | undefined;
  if (localToks.length) {
    const l = localOf(localToks);
    if (l.ambiguity) return { kind: "ambiguous", ...l.ambiguity, part: "local", domain: dRes?.domain };
    local = l.value || undefined;
  }
  let domain: string | undefined;
  if (dRes) {
    if (dRes.ambiguity) return { kind: "ambiguous", ...dRes.ambiguity, part: "domain", local };
    domain = dRes.domain;
  }
  if (local && domain) return mk(local, domain);
  if (local || domain) return { kind: "partial", local, domain };
  return { kind: "none" };
}

export function looksLikeEmail(text: string): boolean {
  const t = text.toLowerCase();
  if (/@/.test(t)) return true;
  return /\bat\b/.test(t) && /\b(dot|gmail|g mail|yahoo|outlook|hotmail|icloud|aol|com|net|org)\b/.test(t);
}

export function wantsNoEmail(text: string): boolean {
  return /\b(no e-?mail|don'?t have (an? )?e-?mail|do not have (an? )?e-?mail|i'?d rather not|prefer not|rather not give|skip (the )?e-?mail|just call me|call me instead|no thanks|i don'?t want to give)\b/i.test(text);
}

// ---------- Read-backs generated in code, never by the LLM ----------

const SPOKEN_CHAR: Record<string, string> = { ".": "dot", "_": "underscore", "-": "dash", "+": "plus" };
const DIGIT_NAMES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

function spellOut(s: string): string {
  return s.split("").map((c) => {
    if (/[a-z]/.test(c)) return c.toUpperCase();
    if (/\d/.test(c)) return DIGIT_NAMES[+c];
    return SPOKEN_CHAR[c] ?? c;
  }).join(", ");
}

export function readbackEmail(email: string): string {
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at), domain = email.slice(at + 1);
  const providerWord = Object.entries(KNOWN_PROVIDERS).find(([, d]) => d === domain)?.[0];
  const spokenDomain = providerWord ? `${providerWord} dot ${domain.split(".").slice(1).join(" dot ")}` : domain.split(".").map(spellOutLabel).join(", dot, ");
  return `${spellOut(local)}, at, ${spokenDomain}`;
}
function spellOutLabel(label: string): string {
  return /^[a-z]{4,}$/.test(label) ? `${label}, spelled ${spellOut(label)}` : spellOut(label);
}

// ---------- Yes / no handling ----------

export type Confirmation = { kind: "yes" | "no" | "unclear"; rest: string };

const NEG_RE = /\b(no|nope|nah|not|wrong|incorrect|negative|isn't|wasn't|aren't|don't|didn't|never)\b/;
const POS_RE = /\b(yes|yeah|yep|yup|yea|correct|right|exactly|absolutely|perfect|sure|affirmative|indeed|bingo|that works|sounds good|sounds right|you got it|that's it|thats it|uh huh|mhm|mm hmm|mmhmm|ok|okay)\b/;
const CORRECTION_RE = /\b(but|except|although|however|actually|instead)\b/;

export function classifyConfirmation(text: string): Confirmation {
  const t = text.toLowerCase().replace(/[’‘]/g, "'").replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return { kind: "unclear", rest: "" };
  const neg = NEG_RE.test(t), pos = POS_RE.test(t), corr = CORRECTION_RE.test(t);
  if (neg) {
    const rest = t.replace(/^(no|nope|nah|not quite|not exactly|not really|negative)\b[ ,]*/, "").replace(/^(that'?s|that is) (not )?(right|correct|wrong|incorrect)\b[ ,]*/, "").trim();
    return { kind: "no", rest };
  }
  if (pos && corr) return { kind: "no", rest: t.replace(/^.*?\b(but|except|although|however|actually|instead)\b[ ,]*/, "") };
  if (pos) return { kind: "yes", rest: "" };
  return { kind: "unclear", rest: t };
}

export function classifyPartChoice(text: string): Part | null {
  const t = text.toLowerCase();
  const local = /\b(before|first|front|name|username|user name|left|beginning)\b/.test(t);
  const domain = /\b(after|second|domain|provider|end|back|right|gmail|yahoo|outlook|hotmail|icloud|dot com|website)\b/.test(t);
  if (local && !domain) return "local";
  if (domain && !local) return "domain";
  return null;
}

export type Correction =
  | { kind: "email"; email: string }
  | { kind: "ambiguous"; question: string; part: Part; local?: string; domain?: string }
  | { kind: "ask_part" };

export function applyCorrection(current: string, text: string): Correction {
  const at = current.lastIndexOf("@");
  const local = current.slice(0, at), domain = current.slice(at + 1);
  const choice = classifyPartChoice(text);
  if (choice && !/\bat\b|@/.test(text.toLowerCase())) {
    const body = text.toLowerCase().replace(/\b(?:the )?(?:domain|provider|website|part after (?:the )?at(?: sign)?|part before (?:the )?at(?: sign)?|first part|second part|username|user name|name)(?: part)? (?:is|should be|was|would be)\b/, " ");
    const p = parseEmail(body, { part: choice });
    if (p.kind === "partial") {
      const merged = `${p.local ?? local}@${p.domain ?? domain}`;
      if (isValidEmail(merged)) return { kind: "email", email: merged };
    }
    if (p.kind === "ambiguous") return { kind: "ambiguous", question: p.question, part: p.part, local: p.part === "domain" ? local : undefined, domain: p.part === "local" ? domain : undefined };
  }
  const full = parseEmail(text);
  if (full.kind === "email") return { kind: "email", email: full.email };
  if (full.kind === "ambiguous") return { kind: "ambiguous", question: full.question, part: full.part, local: full.local ?? (full.part === "domain" ? local : undefined), domain: full.part === "local" ? domain : undefined };
  if (full.kind === "partial") {
    const merged = `${full.local ?? local}@${full.domain ?? domain}`;
    if (isValidEmail(merged)) return { kind: "email", email: merged };
  }
  const t = text.toLowerCase();
  const swap = t.match(/\b([a-z0-9])\b(?: as in \w+)?,? (?:not|instead of|rather than) (?:an? |the letter )?\b([a-z0-9])\b/)
    ?? t.match(/\b(?:change|replace|swap) (?:the )?(?:letter )?([a-z0-9])\b (?:to|with) (?:an? )?([a-z0-9])\b/);
  if (swap) {
    const isChange = /\b(change|replace|swap)\b/.test(t);
    const [newCh, oldCh] = isChange ? [swap[2], swap[1]] : [swap[1], swap[2]];
    const count = local.split(oldCh).length - 1;
    if (count === 1) {
      const merged = `${local.replace(oldCh, newCh)}@${domain}`;
      if (isValidEmail(merged)) return { kind: "email", email: merged };
    }
    if (count > 1) return { kind: "ambiguous", part: "local", domain, question: `There's more than one ${oldCh.toUpperCase()} in the part before the at sign. Could you spell that whole part again for me?` };
  }
  return { kind: "ask_part" };
}

// ---------- Phone numbers ----------

export type PhoneParse =
  | { kind: "phone"; e164: string }
  | { kind: "ambiguous"; reason: string; question: string }
  | { kind: "none" };

function phoneFromDigits(d: string): PhoneParse {
  if (d.length === 10) return { kind: "phone", e164: `+1${d}` };
  if (d.length === 11 && d[0] === "1") return { kind: "phone", e164: `+${d}` };
  return { kind: "ambiguous", reason: "length", question: `I got ${d.length} digits, and I need ten. Could you say or type the whole number again, area code first?` };
}

export function parsePhone(text: string, digits?: string): PhoneParse {
  if (digits && digits.replace(/\D/g, "")) return phoneFromDigits(digits.replace(/\D/g, ""));
  const toks = text.toLowerCase().replace(/[,;:!?]/g, " ").split(/\s+/).filter(Boolean);
  let out = "", i = 0, sawNumber = false;
  const filler = new Set(["my", "number", "is", "its", "it's", "the", "uh", "um", "phone", "cell", "mobile", "at", "call", "me", "yeah", "yes", "so", "okay", "ok", "please", "area", "code", "plus", "and"]);
  while (i < toks.length) {
    const w = toks[i].replace(/\.$/, "");
    if (/^[\d()+.-]+$/.test(w) && /\d/.test(w)) { out += w.replace(/\D/g, ""); sawNumber = true; i++; continue; }
    if (isDigitWord(w)) { out += ones(w); sawNumber = true; i++; continue; }
    if (w === "oh") { out += "0"; sawNumber = true; i++; continue; }
    if (w === "double" || w === "triple") {
      const nx = toks[i + 1]; const ch = nx && (isDigitWord(nx) ? ones(nx) : nx === "oh" ? "0" : /^\d$/.test(nx) ? nx : null);
      if (!ch) return { kind: "ambiguous", reason: "double", question: "Could you say that number one digit at a time?" };
      out += ch.repeat(w === "double" ? 2 : 3); sawNumber = true; i += 2; continue;
    }
    if (TEENS_TENS.has(w) || BIG_NUMBERS.has(w)) return { kind: "ambiguous", reason: "number_phrase", question: `I heard "${w}". Could you say the phone number one digit at a time?` };
    if (filler.has(w)) { i++; continue; }
    return { kind: "none" };
  }
  if (!sawNumber) return { kind: "none" };
  return phoneFromDigits(out);
}

export function readbackPhone(e164: string): string {
  const d = e164.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const w = (s: string) => s.split("").map((c) => DIGIT_NAMES[+c]).join(" ");
  return `${w(d.slice(0, 3))}, ${w(d.slice(3, 6))}, ${w(d.slice(6))}`;
}

export function normalizeCallerId(raw: string | undefined | null): string | undefined {
  const d = (raw ?? "").replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d[0] === "1") return `+${d}`;
  return undefined;
}

// ---------- Language guard (code-written replies are English only) ----------

const NON_EN = /\b(que|de|el|la|los|las|para|por|est[aá]|usted|gracias|hola|buenas|quiero|tengo|correo|une?|les|des|pour|bonjour|merci|je|vous|nous|c'est|n[aã]o|voc[eê]|obrigado|ol[aá]|meu)\b/gi;
export function looksNonEnglish(text: string): boolean {
  if (/[^\x00-\x7f]/.test(text.replace(/[’‘“”—–…]/g, ""))) return true;
  return (text.match(NON_EN) ?? []).length >= 2;
}

const EN_STOP = /\b(the|and|is|are|my|i|you|to|it|that|of|for|with|have|this|what|can|about|would|your|me)\b/gi;
// Clearly English: enough common English words and no non-English markers. Lets a call recover from a false non-English flag.
export function looksEnglish(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return words >= 4 && (text.match(EN_STOP) ?? []).length >= 2 && !looksNonEnglish(text);
}

// ---------- State machine ----------

export type EmailStatus = "idle" | "awaiting_email" | "awaiting_confirm" | "awaiting_part_choice" | "confirmed" | "failed";
export type PhoneStatus = "idle" | "awaiting_confirm" | "awaiting_number" | "awaiting_number_confirm" | "confirmed" | "failed";

export interface CaptureState {
  v: 1;
  email: { status: EmailStatus; candidate?: string; confirmed?: string; attempts: number; unclear: number; part?: Part; keep?: { local?: string; domain?: string } };
  phone: { status: PhoneStatus; callerId?: string; candidate?: string; confirmed?: string; attempts: number; unclear: number };
  lang: "en" | "other";
  pending?: { kind: "callback" | "email" | "email_only"; time: string };
  time?: string;
  bookingId?: string;
  meta?: { name: string; company: string; challenge: string };
}

export function newCaptureState(callerId?: string): CaptureState {
  return {
    v: 1,
    email: { status: "idle", attempts: 0, unclear: 0 },
    phone: { status: "idle", callerId, attempts: 0, unclear: 0 },
    lang: "en",
  };
}

export type CaptureAction =
  | { type: "llm"; note?: string }
  | { type: "say"; text: string; expect: "email" | "phone" | "yesno" | "free"; dtmf?: boolean };

export interface StepResult {
  state: CaptureState;
  action: CaptureAction;
  log: { event: string; parse?: string; reason?: string; confirm?: string };
}

const MAX_ATTEMPTS = 2;
const clone = (s: CaptureState): CaptureState => JSON.parse(JSON.stringify(s));

function sayEmailReadback(s: CaptureState, lead: string): StepResult["action"] {
  return { type: "say", expect: "yesno", text: `${lead}${readbackEmail(s.email.candidate!)}. Is that right?` };
}

function startPhone(s: CaptureState, lead: string): CaptureAction {
  s.phone.attempts = 0; s.phone.unclear = 0;
  if (s.phone.callerId) {
    s.phone.status = "awaiting_confirm"; s.phone.candidate = s.phone.callerId;
    return { type: "say", expect: "phone", dtmf: true, text: `${lead}The number I see is ${readbackPhone(s.phone.callerId)}. Is that the best number to reach you? You can also type a different number on your keypad, then press pound.` };
  }
  s.phone.status = "awaiting_number";
  return { type: "say", expect: "phone", dtmf: true, text: `${lead}What number should Saad call? You can say it, or type it on your keypad and press pound.` };
}

function failEmail(s: CaptureState, lead: string): CaptureAction {
  s.email.status = "failed";
  return startPhone(s, `${lead}Let's do this the easy way. Saad can just call you back. `);
}

export function startEmailCapture(state: CaptureState): CaptureState {
  const s = clone(state);
  if (s.email.status === "idle" || s.email.status === "failed") { s.email.status = "awaiting_email"; s.email.attempts = 0; s.email.unclear = 0; }
  return s;
}

function stepEmail(s: CaptureState, input: { text: string; confidence?: number }): StepResult {
  const e = s.email;
  const text = input.text;

  if (e.status === "awaiting_confirm") {
    const c = classifyConfirmation(text);
    if (c.kind === "yes") {
      e.confirmed = e.candidate; e.status = "confirmed"; e.unclear = 0;
      return { state: s, action: { type: "llm", note: `EMAIL CONFIRMED by the caller. Do not read it back or ask for it again. Acknowledge briefly and continue (ask about timing if not yet known).` }, log: { event: "email_confirmed", confirm: "yes" } };
    }
    if (c.kind === "no" || (c.kind === "unclear" && looksLikeEmail(text))) {
      e.attempts += 1;
      if (e.attempts >= MAX_ATTEMPTS) return { state: s, action: failEmail(s, "Sorry about that. "), log: { event: "email_failed", confirm: c.kind, reason: "denied_twice" } };
      const corr = applyCorrection(e.candidate!, c.kind === "no" ? (c.rest || text) : text);
      if (corr.kind === "email") { e.candidate = corr.email; return { state: s, action: sayEmailReadback(s, "Thanks, let me fix that. "), log: { event: "email_corrected", confirm: c.kind, parse: "email" } }; }
      if (corr.kind === "ambiguous") { e.status = "awaiting_email"; e.part = corr.part; e.keep = { local: corr.local, domain: corr.domain }; return { state: s, action: { type: "say", expect: "email", text: corr.question }, log: { event: "email_clarify", confirm: c.kind, parse: "ambiguous" } }; }
      e.status = "awaiting_part_choice";
      return { state: s, action: { type: "say", expect: "free", text: "Sorry about that. Which part did I get wrong, the part before the at sign, or the part after it?" }, log: { event: "email_ask_part", confirm: c.kind } };
    }
    e.unclear += 1;
    if (e.unclear >= MAX_ATTEMPTS) return { state: s, action: failEmail(s, "I'm having trouble hearing a yes or no. "), log: { event: "email_failed", confirm: "unclear", reason: "unclear_twice" } };
    return { state: s, action: { type: "say", expect: "yesno", text: `Sorry, just a yes or a no. I have ${readbackEmail(e.candidate!)}. Is that right?` }, log: { event: "email_reconfirm", confirm: "unclear" } };
  }

  if (e.status === "awaiting_part_choice") {
    const choice = classifyPartChoice(text);
    const direct = parseEmail(text);
    if (direct.kind === "email") { e.candidate = direct.email; e.status = "awaiting_confirm"; return { state: s, action: sayEmailReadback(s, "Got it. "), log: { event: "email_candidate", parse: "email" } }; }
    if (!choice) {
      e.unclear += 1;
      if (e.unclear >= MAX_ATTEMPTS) return { state: s, action: failEmail(s, ""), log: { event: "email_failed", reason: "part_choice_unclear" } };
      return { state: s, action: { type: "say", expect: "free", text: "Was the mistake before the at sign, or after it?" }, log: { event: "email_ask_part", confirm: "unclear" } };
    }
    const at = e.candidate!.lastIndexOf("@");
    e.status = "awaiting_email"; e.part = choice;
    e.keep = choice === "local" ? { domain: e.candidate!.slice(at + 1) } : { local: e.candidate!.slice(0, at) };
    return { state: s, action: { type: "say", expect: "email", text: choice === "local" ? "Okay, I'll keep the part after the at sign. Please spell the part before it, one letter at a time." : "Okay, I'll keep the part before the at sign. What's the part after it?" }, log: { event: "email_part_selected", reason: choice } };
  }

  // awaiting_email (or volunteered email while idle)
  if (wantsNoEmail(text)) return { state: s, action: failEmail(s, "No problem at all. "), log: { event: "email_declined" } };
  if (typeof input.confidence === "number" && input.confidence < 0.2 && !looksLikeEmail(text)) {
    e.attempts += 1;
    if (e.attempts >= MAX_ATTEMPTS) return { state: s, action: failEmail(s, "I'm having trouble hearing that over the phone. "), log: { event: "email_failed", reason: "low_confidence" } };
    return { state: s, action: { type: "say", expect: "email", text: "Sorry, the line was a bit rough. Could you say your email one more time, spelling the part before the at sign?" }, log: { event: "email_retry", reason: "low_confidence" } };
  }
  const parsed = parseEmail(text, { part: e.part });
  const keep = e.keep ?? {};
  if (parsed.kind === "email") { e.candidate = parsed.email; e.status = "awaiting_confirm"; e.part = undefined; e.keep = undefined; return { state: s, action: sayEmailReadback(s, "Got it. "), log: { event: "email_candidate", parse: "email" } }; }
  if (parsed.kind === "partial") {
    const local = parsed.local ?? keep.local, domain = parsed.domain ?? keep.domain;
    if (local && domain && isValidEmail(`${local}@${domain}`)) { e.candidate = `${local}@${domain}`; e.status = "awaiting_confirm"; e.part = undefined; e.keep = undefined; return { state: s, action: sayEmailReadback(s, "Got it. "), log: { event: "email_candidate", parse: "partial_merged" } }; }
    e.attempts += 1;
    if (e.attempts >= MAX_ATTEMPTS) return { state: s, action: failEmail(s, ""), log: { event: "email_failed", reason: "incomplete" } };
    if (parsed.local && !domain) { e.keep = { local: parsed.local }; e.part = "domain"; return { state: s, action: { type: "say", expect: "email", text: "Thanks. And what comes after the at sign?" }, log: { event: "email_partial", parse: "local_only" } }; }
    if (parsed.domain && !local) { e.keep = { domain: parsed.domain }; e.part = "local"; return { state: s, action: { type: "say", expect: "email", text: "Thanks. What's the part before the at sign? Please spell it one letter at a time." }, log: { event: "email_partial", parse: "domain_only" } }; }
  }
  if (parsed.kind === "ambiguous") {
    e.attempts += 1;
    if (e.attempts >= MAX_ATTEMPTS) return { state: s, action: failEmail(s, ""), log: { event: "email_failed", reason: parsed.reason } };
    e.part = parsed.part; e.keep = { local: parsed.part === "domain" ? parsed.local : undefined, domain: parsed.part === "local" ? (keep.domain ?? parsed.domain) : undefined };
    return { state: s, action: { type: "say", expect: "email", text: parsed.question }, log: { event: "email_clarify", parse: "ambiguous", reason: parsed.reason } };
  }
  // none: a real question or unrelated remark goes to the LLM; otherwise count a failed attempt
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words >= 6 && !looksLikeEmail(text)) return { state: s, action: { type: "llm" }, log: { event: "email_passthrough", parse: "none" } };
  e.attempts += 1;
  if (e.attempts >= MAX_ATTEMPTS) return { state: s, action: failEmail(s, "I'm having trouble catching that over the phone. "), log: { event: "email_failed", reason: "unparseable" } };
  return { state: s, action: { type: "say", expect: "email", text: "Sorry, I didn't catch that. Could you say your email once more? Spell the part before the at sign one letter at a time." }, log: { event: "email_retry", parse: "none" } };
}

function stepPhone(s: CaptureState, input: { text: string; digits?: string; confidence?: number }): StepResult {
  const p = s.phone;
  const fail = (reason: string): StepResult => {
    p.status = "failed";
    return { state: s, action: { type: "say", expect: "free", text: "No worries. I'll note that and Saad will follow up. I just can't promise it's the best number." }, log: { event: "phone_failed", reason } };
  };

  if (p.status === "awaiting_confirm") {
    if (input.digits) {
      const r = parsePhone("", input.digits);
      if (r.kind === "phone") { p.candidate = r.e164; p.status = "awaiting_number_confirm"; return { state: s, action: { type: "say", expect: "phone", dtmf: true, text: `I have ${readbackPhone(r.e164)}. Is that right?` }, log: { event: "phone_candidate", parse: "dtmf" } }; }
      p.attempts += 1; if (p.attempts >= MAX_ATTEMPTS) return fail("dtmf_invalid");
      return { state: s, action: { type: "say", expect: "phone", dtmf: true, text: r.kind === "ambiguous" ? r.question : "Please type the ten digit number, then press pound." }, log: { event: "phone_retry", reason: "dtmf_invalid" } };
    }
    const c = classifyConfirmation(input.text);
    if (c.kind === "yes") { p.confirmed = p.candidate; p.status = "confirmed"; return { state: s, action: { type: "llm", note: `CALLBACK PHONE CONFIRMED by the caller. Do not ask for the number again. Ask what day and time works for the call, then close with [BOOK_EMAIL: callback | day + time] [END_CALL].` }, log: { event: "phone_confirmed", confirm: "yes" } }; }
    const spoken = parsePhone(input.text);
    if (spoken.kind === "phone") { p.candidate = spoken.e164; p.status = "awaiting_number_confirm"; return { state: s, action: { type: "say", expect: "phone", dtmf: true, text: `I have ${readbackPhone(spoken.e164)}. Is that right?` }, log: { event: "phone_candidate", parse: "speech" } }; }
    if (c.kind === "no") { p.status = "awaiting_number"; return { state: s, action: { type: "say", expect: "phone", dtmf: true, text: "No problem. What number should Saad call? You can say it, or type it on your keypad and press pound." }, log: { event: "phone_rejected", confirm: "no" } }; }
    p.unclear += 1; if (p.unclear >= MAX_ATTEMPTS) return fail("unclear");
    return { state: s, action: { type: "say", expect: "phone", dtmf: true, text: `Sorry, is ${readbackPhone(p.candidate!)} the best number? Just say yes or no, or type a different number and press pound.` }, log: { event: "phone_reconfirm", confirm: "unclear" } };
  }

  if (p.status === "awaiting_number") {
    const r = parsePhone(input.text, input.digits);
    if (r.kind === "phone") { p.candidate = r.e164; p.status = "awaiting_number_confirm"; return { state: s, action: { type: "say", expect: "phone", dtmf: true, text: `I have ${readbackPhone(r.e164)}. Is that right?` }, log: { event: "phone_candidate", parse: input.digits ? "dtmf" : "speech" } }; }
    p.attempts += 1; if (p.attempts >= MAX_ATTEMPTS) return fail(r.kind);
    return { state: s, action: { type: "say", expect: "phone", dtmf: true, text: r.kind === "ambiguous" ? r.question : "Sorry, I didn't catch a number. Please say it one digit at a time, or type it and press pound." }, log: { event: "phone_retry", parse: r.kind, reason: r.kind === "ambiguous" ? r.reason : undefined } };
  }

  // awaiting_number_confirm
  const c = classifyConfirmation(input.text);
  if (c.kind === "yes") { p.confirmed = p.candidate; p.status = "confirmed"; return { state: s, action: { type: "llm", note: `CALLBACK PHONE CONFIRMED by the caller. Do not ask for the number again. Ask what day and time works for the call, then close with [BOOK_EMAIL: callback | day + time] [END_CALL].` }, log: { event: "phone_confirmed", confirm: "yes" } }; }
  p.attempts += 1; if (p.attempts >= MAX_ATTEMPTS) return fail("denied_twice");
  p.status = "awaiting_number";
  return { state: s, action: { type: "say", expect: "phone", dtmf: true, text: "Okay, let's try again. Say the number one digit at a time, or type it and press pound." }, log: { event: "phone_rejected", confirm: c.kind } };
}

export function captureStep(state: CaptureState, input: { text: string; digits?: string; confidence?: number }): StepResult {
  const s = clone(state);
  const text = (input.text ?? "").trim();
  if (s.lang === "en" && looksNonEnglish(text)) s.lang = "other";
  else if (s.lang === "other" && looksEnglish(text)) s.lang = "en";
  if (s.lang === "other") {
    // Code-written confirmations are English only, so nothing can be verified. Keep a best-effort candidate for a partial lead.
    const p = parseEmail(text);
    if (p.kind === "email" && !s.email.confirmed) s.email.candidate = p.email;
    return { state: s, action: { type: "llm" }, log: { event: "non_english_passthrough" } };
  }

  if (s.phone.status === "awaiting_confirm" || s.phone.status === "awaiting_number" || s.phone.status === "awaiting_number_confirm") {
    return stepPhone(s, { ...input, text });
  }
  const st = s.email.status;
  if (st === "awaiting_email" || st === "awaiting_confirm" || st === "awaiting_part_choice") return stepEmail(s, { text, confidence: input.confidence });
  if ((st === "idle" || st === "confirmed" || st === "failed") && looksLikeEmail(text)) {
    s.email.status = "awaiting_email"; s.email.attempts = 0; s.email.unclear = 0;
    return stepEmail(s, { text, confidence: input.confidence });
  }
  return { state: s, action: { type: "llm" }, log: { event: "passthrough" } };
}

// ---------- LLM reply inspection ----------

export function replyAsksForEmail(reply: string): boolean {
  return /\be-?mail\b/i.test(reply) && /\?/.test(reply);
}

export type BookTag = { kind: "email" | "email_only" | "callback"; time: string };

export function parseBookTag(reply: string): BookTag | null {
  const m = reply.match(/\[BOOK_EMAIL:\s*([^|\]]*)\|\s*([^\]]*)\]/i);
  if (!m) return null;
  const who = m[1].trim().toLowerCase(), time = m[2].trim();
  if (who.includes("callback")) return { kind: "callback", time };
  return { kind: /email only/i.test(time) ? "email_only" : "email", time };
}

// True when Amy's words claim an appointment or confirmation exists. Used to block false claims.
export function claimsBooked(text: string): boolean {
  return /\b(?:you(?:'|’)?re|you are) (?:all )?(?:set|booked|confirmed|scheduled)\b|\b(?:i(?:'|’)?ve|i have|i(?:'|’)?m|i am|we(?:'|’)?ve|we have) (?:got you )?(?:booked|scheduled|locked|put you down|got you down)\b|\b(?:i(?:'|’)?ve|i have|we(?:'|’)?ve|we have) you (?:booked|scheduled|down|set up|locked in)\b|\bbooked you\b|\b(?:confirmation|(?:calendar )?invite) (?:is )?(?:on its way|sent|coming)\b|\b(?:sending|sent) (?:that |the |your |you a )?(?:confirmation|invite|calendar invite)\b/i.test(text);
}

export function stripSignals(reply: string): string {
  return reply.replace(/\[END_CALL\]/gi, "").replace(/\[BOOK_EMAIL:[^\]]*\]/gi, "").trim();
}

export type BookingGate =
  | { ok: true; contact: { email?: string; phone?: string }; time: string; kind: BookTag["kind"] }
  | { ok: false; state: CaptureState; action: CaptureAction };

export function gateBooking(state: CaptureState, tag: BookTag): BookingGate {
  const s = clone(state);
  if (tag.kind === "callback") {
    if (s.phone.confirmed) return { ok: true, contact: { phone: s.phone.confirmed, email: s.email.confirmed }, time: tag.time, kind: "callback" };
    s.pending = { kind: "callback", time: tag.time };
    return { ok: false, state: s, action: startPhone(s, "Before I lock that in, let me double check your number. ") };
  }
  if (s.email.confirmed) return { ok: true, contact: { email: s.email.confirmed, phone: s.phone.confirmed }, time: tag.time, kind: tag.kind };
  s.pending = { kind: tag.kind, time: tag.time };
  if (s.email.candidate && s.email.status === "awaiting_confirm") return { ok: false, state: s, action: sayEmailReadback(s, "Before we wrap up, I want to be sure I have your email right. ") };
  s.email.status = "awaiting_email"; s.email.attempts = 0; s.email.unclear = 0; s.email.part = undefined; s.email.keep = undefined;
  return { ok: false, state: s, action: { type: "say", expect: "email", text: "Before we wrap up, what's the best email for you? Spell the part before the at sign one letter at a time." } };
}
