// Frozen at cycle close. Re-run by benchmarkPublic/scripts/verify-cycle.ts.
// Pure ESM, no dependencies. Inputs are loaded from sibling JSON files.
//
// Aggregates per-test detector scores + published judge sub-scores and raw
// input/output texts into the per-humanizer composite scores published in
// leaderboard.json. This script calls no model and no detector, so every
// leaderboard reproduces exactly from the published files.
// Methods: meaning=answer_key_v4, readability=llm_quality_v2.

const WEIGHTS = {"bypass_rate":42,"meaning_preservation":32,"readability":16,"consistency_across_categories":10};
const PENALTY_RULES = {"refusal_in_output":{"per":1,"cap":10},"identical_to_input":{"per":2,"cap":10},"severe_meaning_drift":{"per":1,"cap":10},"length_inflation":{"per":1,"cap":10},"length_deflation":{"per":1,"cap":10}};
const LENGTH_INFLATION_RATIO_THRESHOLD = 1.3;
const LENGTH_DEFLATION_RATIO_THRESHOLD = 0.7;
const MEANING_COSINE_FLOOR = 0.75;

function rescaleMeaning(cosine) {
  const span = 1 - MEANING_COSINE_FLOOR;
  return Math.max(0, Math.min(1, (cosine - MEANING_COSINE_FLOOR) / span));
}

function mean(xs) {
  if (!xs.length) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function stddev(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) ** 2;
  return Math.sqrt(s / (xs.length - 1));
}

function wordCount(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

// ── Browser-safe deterministic metrics (FactGuard, layout, hygiene) ─────────
function normalizeBrowserText(text) {
  return (text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"');
}

const DM_RE_WORD = /[A-Za-z0-9]+(?:'[A-Za-z0-9]+)?/g;
const DM_RE_URL = /https?:\/\/[^\s)\]>"]+|www\.[^\s)\]>"]+/gi;
const DM_RE_EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const DM_RE_CODE = new RegExp("\\x60([^\\x60\\n]{2,80})\\x60", "g");
const DM_RE_ORDERED_PREFIX = /^[ \t#>*_-]*\d+[.)][*_]*[ \t]+/gm;
const DM_RE_TIME_ZERO = /\b(\d{1,2}):00\b/g;
const DM_RE_DECADE_S = /\b((?:1[5-9]|20)\d0)'?s\b/gi;
const DM_RE_YEAR = /\b(?:1[5-9]\d{2}|20\d{2}|2100)\b/g;
const DM_RE_NUM_TOKEN =
  /(?:[$€£¥]\s*)?\b\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:%|percent|billion|million|thousand|trillion|km|kg|mg|ml|gb|tb|mb|kb|ms|ghz|mhz|khz|hz|mah|wh|kwh|mwh|mw|kw|gw|g|l|w|v|a|s|x|m|b|k|st|nd|rd|th))?(?=\b|[^0-9A-Za-z_]|$)/gi;
const DM_RE_ACRONYM = /\b[A-Z]{2,}(?:-[A-Z0-9]{1,})?\b/g;
const DM_RE_MULTI_PROPER = /(?<=[a-z,;(][ \t])([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){1,3})\b/g;

const DM_SKIP_ACRONYMS = new Set([
  "AI", "US", "UK", "EU", "IT", "OR", "IN", "ON", "AT", "TO", "AN", "AS",
  "BY", "OF", "IS", "BE", "VS",
]);
const DM_SMALL_DIGITS = new Set(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
const DM_WORD_NUMS_BASE = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  dozen: 12, half: 0.5, quarter: 0.25,
};
const DM_WORD_SCALES = {
  hundred: 100,
  thousand: 1000,
  million: 1000000,
  billion: 1000000000,
  trillion: 1000000000000,
};
const DM_SUFFIX_SCALES = {
  k: 1000,
  thousand: 1000,
  m: 1000000,
  million: 1000000,
  b: 1000000000,
  billion: 1000000000,
  trillion: 1000000000000,
};
const DM_NEGATION_WORDS = new Set([
  "not", "never", "no", "none", "neither", "nor", "nothing", "nowhere",
  "nobody", "without", "cannot", "can't", "won't", "don't", "doesn't",
  "didn't", "isn't", "aren't", "wasn't", "weren't", "haven't", "hasn't",
  "hadn't", "shouldn't", "wouldn't", "couldn't", "mustn't", "rarely",
  "seldom", "hardly", "barely", "unlikely", "fail", "fails", "failed",
  "unable", "lack", "lacks", "lacked", "absent", "refuse", "refused",
  "reject", "rejected", "denied", "deny", "prohibit", "prohibited",
  "forbid", "forbidden", "avoid", "avoids",
]);

function dmNormNum(tok) {
  return tok
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "")
    .replace(/,/g, "")
    .replace(/percent/g, "%")
    .replace(/\.0+(?=[%a-z]*$)/, "");
}

function dmExtractNumbers(text) {
  const cleaned = text
    .replace(DM_RE_ORDERED_PREFIX, "")
    .replace(DM_RE_TIME_ZERO, "$1")
    .replace(DM_RE_DECADE_S, "$1");
  const out = [];
  for (const m of cleaned.matchAll(DM_RE_NUM_TOKEN)) {
    const n = dmNormNum(m[0]);
    if (n) out.push(n);
  }
  return out;
}

function dmNumericEquivalents(tok) {
  const res = new Set();
  const m = tok.match(/(\d+(?:\.\d+)?)/);
  if (!m || m.index == null) return res;
  const core = m[1];
  res.add(core);
  const val = Number(core);
  if (!Number.isFinite(val)) return res;
  if (Number.isInteger(val)) res.add(String(Math.trunc(val)));
  const tail = tok.slice(m.index + core.length).trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(DM_SUFFIX_SCALES, tail)) {
    const scaled = val * DM_SUFFIX_SCALES[tail];
    res.add(String(scaled));
    if (tail === "b" || tail === "billion") {
      res.add(String(val * 1000));
    }
  }
  return res;
}

function dmExtractWordNumbers(text) {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const found = new Set();
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (
      Object.prototype.hasOwnProperty.call(DM_WORD_NUMS_BASE, w) ||
      Object.prototype.hasOwnProperty.call(DM_WORD_SCALES, w)
    ) {
      let total = 0;
      let current = 0;
      let j = i;
      let hasNum = false;
      while (j < words.length) {
        const wj = words[j];
        if (Object.prototype.hasOwnProperty.call(DM_WORD_NUMS_BASE, wj)) {
          const v = DM_WORD_NUMS_BASE[wj];
          if (current >= 20 && v < 10) current += v;
          else if (current === 0) current = v;
          else break;
          hasNum = true;
        } else if (wj === "hundred") {
          current = (current > 0 ? current : 1) * 100;
          hasNum = true;
        } else if (Object.prototype.hasOwnProperty.call(DM_WORD_SCALES, wj)) {
          total += (current > 0 ? current : 1) * DM_WORD_SCALES[wj];
          current = 0;
          hasNum = true;
        } else if (
          wj === "and" &&
          j + 1 < words.length &&
          (Object.prototype.hasOwnProperty.call(DM_WORD_NUMS_BASE, words[j + 1]) ||
            Object.prototype.hasOwnProperty.call(DM_WORD_SCALES, words[j + 1]))
        ) {
          j++;
          continue;
        } else {
          break;
        }
        j++;
      }
      if (hasNum) {
        const val = total + current;
        if (Number.isInteger(val)) {
          const iv = Math.trunc(val);
          found.add(String(iv));
          if (iv >= 1000000000 && iv % 1000000 === 0) found.add(String(iv / 1000000));
          if (iv >= 1000 && iv % 1000 === 0) found.add(String(iv / 1000));
        } else {
          found.add(String(val));
        }
      }
      i = Math.max(i + 1, j);
    } else {
      i++;
    }
  }
  return found;
}

// Subject lines and headlines capitalise ordinary words, so they hold no names.
function dmIsTitleCase(line) {
  const words = line.match(/[A-Za-z][A-Za-z']{3,}/g) ?? [];
  const capitals = words.filter((w) => /^[A-Z]/.test(w)).length;
  return words.length >= 4 && capitals / words.length >= 0.6;
}

// A name survives as itself, with a possessive inside it, or as its initials (GDPR, U.S.).
function dmNameKept(name, out) {
  const words = name.split(/[ \t]+/);
  const full = new RegExp("\\b" + words.join("(?:'s)?\\s+") + "\\b", "i");
  if (out.toLowerCase().includes(name.toLowerCase()) || full.test(out)) return true;
  const letters = words.map((w) => w.charAt(0));
  if (/^united\s+states$/i.test(name)) letters.push("A?");
  return new RegExp("\\b" + letters.join("\\.?") + "\\.?(?:'?s)?(?![A-Za-z])").test(out);
}

// An acronym survives as itself or spelled out in capitalised words.
function dmAcronymKept(acronym, out) {
  if (out.includes(acronym)) return true;
  if (!/^[A-Z]+$/.test(acronym)) return false;
  const spelled = Array.from(acronym, (c) => c + "[a-z]+").join("[ \\t]+");
  return new RegExp("\\b" + spelled + "\\b").test(out);
}

function dmKeptShare(items, kept) {
  const uniq = Array.from(new Set(items));
  return uniq.length ? uniq.filter(kept).length / uniq.length : null;
}

function dmExtractEntities(text) {
  const urls = Array.from(text.matchAll(DM_RE_URL), (m) => m[0].replace(/[.,;:)]+$/, ""));
  const emails = Array.from(text.matchAll(DM_RE_EMAIL), (m) => m[0].toLowerCase());
  const code = Array.from(text.matchAll(DM_RE_CODE), (m) => m[1].trim()).filter(
    (c) => c.length >= 2,
  );
  const numbers = dmExtractNumbers(text);
  const years = Array.from(text.matchAll(DM_RE_YEAR), (m) => m[0]);
  const acronyms = Array.from(text.matchAll(DM_RE_ACRONYM), (m) => m[0]).filter(
    (a) => !DM_SKIP_ACRONYMS.has(a),
  );
  const proseLines = [];
  for (const ln of text.split("\n")) {
    let s = ln.trimStart();
    if (s.startsWith("#")) continue;
    s = s.replace(/\*\*[^*\n]{2,60}\*\*\s*:?/g, "");
    const w = s.trim().split(/\s+/).filter(Boolean).length;
    if (w <= 8 && s.length > 0 && !".!?".includes(s[s.length - 1])) continue;
    if (dmIsTitleCase(s)) continue;
    proseLines.push(s);
  }
  const properNouns = Array.from(
    proseLines.join("\n").matchAll(DM_RE_MULTI_PROPER),
    (m) => m[1],
  );
  return { numbers, years, urls, emails, code, acronyms, properNouns };
}

function dmRetentionRatio(srcItems, outText, caseInsensitive) {
  if (!srcItems.length) return null;
  const hay = caseInsensitive ? outText.toLowerCase() : outText;
  const uniq = Array.from(new Set(srcItems));
  let kept = 0;
  for (const item of uniq) {
    const needle = caseInsensitive ? item.toLowerCase() : item;
    if (hay.includes(needle)) kept++;
  }
  return kept / uniq.length;
}

function dmSetsIntersect(a, b) {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

function factGuardScore(srcRaw, outRaw) {
  const src = normalizeBrowserText(srcRaw);
  const out = normalizeBrowserText(outRaw);
  const se = dmExtractEntities(src);
  const oe = dmExtractEntities(out);

  const srcNums = new Set(se.numbers);
  const outNums = new Set(oe.numbers);

  const outEquivs = dmExtractWordNumbers(out);
  for (const x of outNums) {
    for (const eq of dmNumericEquivalents(x)) outEquivs.add(eq);
  }
  let keptNums = 0;
  for (const n of srcNums) {
    if (outNums.has(n) || dmSetsIntersect(dmNumericEquivalents(n), outEquivs)) keptNums++;
  }
  const numRecall = srcNums.size ? keptNums / srcNums.size : null;

  const srcEquivs = dmExtractWordNumbers(src);
  for (const x of srcNums) {
    for (const eq of dmNumericEquivalents(x)) srcEquivs.add(eq);
  }
  for (const m of src.matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)) {
    srcEquivs.add(m[0].replace(/,/g, ""));
  }

  const inventedNumbers = [];
  for (const n of outNums) {
    const core = n.replace(/[^0-9.]/g, "");
    if (core && !dmSetsIntersect(dmNumericEquivalents(n), srcEquivs) && !DM_SMALL_DIGITS.has(core)) {
      inventedNumbers.push(n);
    }
  }

  const urlRec = dmRetentionRatio(se.urls, out, true);
  const emailRec = dmRetentionRatio(se.emails, out, true);
  const codeRec = dmRetentionRatio(se.code, out, false);
  const yearRec = dmRetentionRatio(se.years, out, true);
  const acroRec = dmKeptShare(se.acronyms, (a) => dmAcronymKept(a, out));
  const propRec = dmKeptShare(se.properNouns, (n) => dmNameKept(n, out));

  const srcWords = (src.match(DM_RE_WORD) ?? []).map((w) => w.toLowerCase());
  const outWords = (out.match(DM_RE_WORD) ?? []).map((w) => w.toLowerCase());
  const srcNeg = srcWords.filter((w) => DM_NEGATION_WORDS.has(w)).length;
  const outNeg = outWords.filter((w) => DM_NEGATION_WORDS.has(w)).length;
  const negFlipSuspected =
    (srcNeg >= 2 && outNeg === 0) || (srcNeg === 0 && outNeg >= 3);

  const parts = [];
  if (numRecall !== null) parts.push([numRecall, 3.0]);
  if (yearRec !== null) parts.push([yearRec, 2.0]);
  if (urlRec !== null) parts.push([urlRec, 3.0]);
  if (emailRec !== null) parts.push([emailRec, 3.0]);
  if (codeRec !== null) parts.push([codeRec, 2.5]);
  if (acroRec !== null) parts.push([acroRec, 1.5]);
  if (propRec !== null) parts.push([propRec, 1.5]);

  let score = parts.length
    ? parts.reduce((acc, p) => acc + p[0] * p[1], 0) /
      parts.reduce((acc, p) => acc + p[1], 0)
    : 1.0;

  if (inventedNumbers.length > 0) {
    score = Math.max(0, score - 0.1 * Math.min(3, inventedNumbers.length));
  }
  if (negFlipSuspected) {
    score = Math.max(0, score - 0.15);
  }
  return { score, invented_numbers: inventedNumbers, neg_flip_suspected: negFlipSuspected };
}

// ── Browser-safe layout structure (markdown optional) ───────────────────────
const DM_MD_HEADING = /^#{1,6}\s+\S/;
const DM_BOLD_LINE = /^(?:\*\*|__)[^*_\n]+(?:\*\*|__)\s*:?\s*$/;
const DM_ITEM =
  /^(?:[-*+•●○◦▪▫■□‣⁃–—→►✓✔]\s+\S|(?:\*\*|__)?\(?\d{1,2}[.):](?:\*\*|__)?\s|(?:step|tip)\s*#?\d{1,2}\b)/i;
const DM_NUM = /^\s*(?:\*\*|__)?\(?(\d{1,2})[.)](?:\*\*|__)?\s/gm;
const DM_HAS_ALNUM = /[\p{L}\p{N}]/u;
const DM_TERMINAL = new Set([".", "!", ";", ",", "…"]);

function dmStripChars(s, chars, side) {
  let a = 0;
  let b = s.length;
  if (side === "both") while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

function dmIsPlainTitle(line) {
  const t = dmStripChars(dmStripChars(line.trim(), "*_", "both"), "\"'”’)]", "end").trim();
  if (!t) return false;
  const w = wordCount(t);
  const last = t[t.length - 1];
  if (last === "?") return w <= 12;
  return w <= 20 && !DM_TERMINAL.has(last);
}

function dmClassifyLines(text) {
  const c = { md_heading: 0, item: 0, plain_title: 0, plain_para: 0 };
  for (const raw of normalizeBrowserText(text).split("\n")) {
    const line = raw.trim();
    if (!line || !DM_HAS_ALNUM.test(line)) continue;
    if (DM_ITEM.test(line)) c.item++;
    else if (DM_MD_HEADING.test(line) || DM_BOLD_LINE.test(line)) c.md_heading++;
    else if (dmIsPlainTitle(line)) c.plain_title++;
    else c.plain_para++;
  }
  return c;
}

function dmListRestart(src, out) {
  const n = Array.from(normalizeBrowserText(out).matchAll(DM_NUM), (m) => Number(m[1]));
  const sn = Array.from(normalizeBrowserText(src).matchAll(DM_NUM), (m) => Number(m[1]));
  const smax = sn.length ? Math.max(...sn) : 0;
  const srcLists = sn.filter((x) => x === 1).length;
  for (let i = 1; i < n.length; i++) {
    const a = n[i - 1];
    const b = n[i];
    if (b < a && b !== 1) return true;
    if (srcLists <= 1 && b === 1 && a >= 3) return true;
  }
  return srcLists >= 2 && n.length > 0 && Math.max(...n) > smax;
}

function dmCountParagraphs(text) {
  const norm = normalizeBrowserText(text).trim();
  if (!norm) return 0;
  const blankSplit = norm.split(/\n[ \t]*\n/).filter((p) => DM_HAS_ALNUM.test(p));
  if (blankSplit.length > 1) return blankSplit.length;
  return norm.split("\n").filter((l) => DM_HAS_ALNUM.test(l)).length;
}

function layoutStructureScore(srcRaw, outRaw) {
  const src = normalizeBrowserText(srcRaw);
  const out = normalizeBrowserText(outRaw);
  const cs = dmClassifyLines(src);
  const co = dmClassifyLines(out);
  const structSrc = cs.md_heading + cs.item;
  const restart = dmListRestart(src, out);
  if (structSrc > 0) {
    const structOut =
      co.md_heading +
      co.item +
      Math.max(0, co.plain_title - cs.plain_title) +
      Math.max(0, co.plain_para - cs.plain_para);
    const kept = Math.min(1, structOut / structSrc);
    const score = Math.max(0, kept - (restart ? 0.5 : 0));
    return { has_structure: true, kept, list_restart: restart, collapsed_paragraphs: false, score };
  }
  const srcParas = dmCountParagraphs(src);
  const outParas = dmCountParagraphs(out);
  let kept = 1;
  let collapsed = false;
  if (srcParas >= 3) {
    const targetParas = Math.max(2, Math.floor(srcParas * 0.7));
    if (outParas < targetParas) {
      kept = Math.max(0, Math.min(1, outParas / targetParas));
      collapsed = true;
    }
  }
  const score = Math.max(0, kept - (restart ? 0.25 : 0));
  return { has_structure: false, kept, list_restart: restart, collapsed_paragraphs: collapsed, score };
}

// ── Deterministic anti-tic & hygiene audit ──────────────────────────────────
const DM_RE_IF_ANY = /\bif any\b/gi;
const DM_RE_SCARE_QUOTE = /"[A-Za-z][A-Za-z0-9\- ]{1,28}"/g;
const DM_RE_WORD_SLASH = /\b[A-Za-z]{3,}\/[A-Za-z]{3,}\b/g;
const DM_RE_WITH_OPENER = /(?:^|[.!?]\s+|\n)With\s+[a-z]/gm;
const DM_RE_MISSING_APOS =
  /\b(?:dont|doesnt|didnt|cant|wont|isnt|arent|wasnt|werent|havent|hasnt|hadnt|shouldnt|wouldnt|couldnt|thats|theres|theyre|youre|youve|weve|ive|im)\b/gi;
const DM_RE_BAD_PUNCT = /(?:\s[,.;:!?]|[,;:]{2,}|\.{4,}|[?!]{3,})/g;
const DM_RE_DUP_WORD = /\b([a-z]{2,})\s+\1\b/gi;
const DM_RE_FOREIGN_LEAK =
  /\b(?:nicht|laufen|und|aber|oder|mit|für|ist|sind|das|der|ein|eine|avec|dans|pour|sont|pero|como)\b/g;
const DM_ALLOWED_DUPS = new Set(["that", "had", "very"]);
const DM_TERMINAL_END_CHARS = ".!?\"')]}*\x600123456789";

function dmMatchCount(text, re) {
  const m = text.match(re);
  return m ? m.length : 0;
}

function hygieneScore(srcRaw, outRaw) {
  const src = normalizeBrowserText(srcRaw);
  const out = normalizeBrowserText(outRaw);

  const ifAnyNew = Math.max(0, dmMatchCount(out, DM_RE_IF_ANY) - dmMatchCount(src, DM_RE_IF_ANY));
  const scareQuotesNew = Math.max(
    0,
    dmMatchCount(out, DM_RE_SCARE_QUOTE) - dmMatchCount(src, DM_RE_SCARE_QUOTE) - 1,
  );
  const wordSlashNew = Math.max(
    0,
    dmMatchCount(out, DM_RE_WORD_SLASH) - dmMatchCount(src, DM_RE_WORD_SLASH),
  );
  const withOpenerNew = Math.max(
    0,
    dmMatchCount(out, DM_RE_WITH_OPENER) - dmMatchCount(src, DM_RE_WITH_OPENER) - 1,
  );
  const missingAposNew = Math.max(
    0,
    dmMatchCount(out, DM_RE_MISSING_APOS) - dmMatchCount(src, DM_RE_MISSING_APOS),
  );
  const badPunctNew = Math.max(
    0,
    dmMatchCount(out, DM_RE_BAD_PUNCT) - dmMatchCount(src, DM_RE_BAD_PUNCT),
  );

  const srcDups = new Set(Array.from(src.matchAll(DM_RE_DUP_WORD), (m) => m[1].toLowerCase()));
  const dupWordsNew = Array.from(out.matchAll(DM_RE_DUP_WORD), (m) => m[1].toLowerCase()).filter(
    (w) => !srcDups.has(w) && !DM_ALLOWED_DUPS.has(w),
  );

  const srcFl = new Set(src.match(DM_RE_FOREIGN_LEAK) ?? []);
  const foreignLeaksNew = (out.match(DM_RE_FOREIGN_LEAK) ?? []).filter((w) => !srcFl.has(w));

  const outTokens = (out.match(DM_RE_WORD) ?? []).map((w) => w.toLowerCase());
  const srcTokens = (src.match(DM_RE_WORD) ?? []).map((w) => w.toLowerCase());
  const out4g = new Map();
  for (let i = 0; i + 4 <= outTokens.length; i++) {
    const k = outTokens[i] + " " + outTokens[i + 1] + " " + outTokens[i + 2] + " " + outTokens[i + 3];
    out4g.set(k, (out4g.get(k) ?? 0) + 1);
  }
  const src4g = new Map();
  for (let i = 0; i + 4 <= srcTokens.length; i++) {
    const k = srcTokens[i] + " " + srcTokens[i + 1] + " " + srcTokens[i + 2] + " " + srcTokens[i + 3];
    src4g.set(k, (src4g.get(k) ?? 0) + 1);
  }
  let repLoops = 0;
  for (const [k, c] of out4g) {
    if (c >= 4 && c > (src4g.get(k) ?? 0) + 1) repLoops++;
  }

  const stripped = out.trim();
  const srcStripped = src.trim();
  const srcHasTerminal =
    srcStripped.length > 0 && DM_TERMINAL_END_CHARS.includes(srcStripped[srcStripped.length - 1]);
  const lastLine = stripped.split("\n").pop()?.trimStart() ?? "";
  const truncated =
    outTokens.length === 0 ||
    (srcHasTerminal &&
      stripped.length > 40 &&
      !DM_TERMINAL_END_CHARS.includes(stripped[stripped.length - 1]) &&
      !/^(?:#|[-*•]|\d+[.)])/.test(lastLine));

  let clean = 1.0;
  clean -= 0.12 * Math.min(4, ifAnyNew);
  clean -= 0.08 * Math.min(4, scareQuotesNew);
  clean -= 0.1 * Math.min(4, wordSlashNew);
  clean -= 0.08 * Math.min(3, withOpenerNew);
  clean -= 0.12 * Math.min(4, missingAposNew);
  clean -= 0.1 * Math.min(4, badPunctNew);
  clean -= 0.18 * Math.min(3, dupWordsNew.length);
  clean -= 0.35 * Math.min(2, foreignLeaksNew.length);
  if (repLoops > 0) clean -= 0.3;
  if (truncated) clean -= 0.35;

  return { score: Math.max(0, Math.min(1, clean)), rep_loops: repLoops, truncated };
}

function presentationScore(srcRaw, outRaw) {
  const layout = layoutStructureScore(srcRaw, outRaw);
  const hygiene = hygieneScore(srcRaw, outRaw);
  const score =
    layout.has_structure || layout.list_restart || layout.collapsed_paragraphs
      ? 0.5 * layout.score + 0.5 * hygiene.score
      : hygiene.score;
  return { score, layout, hygiene };
}

// ── Meaning v4 (answer key + deterministic FactGuard), scoring 1.5.0+ ───────
// Pure semantic & factual fidelity. Per test, the Sonnet 5.5 judge's weighted
// recall, soft precision, and altered_rate (published in tests.json) combine
// with deterministic browser-safe factGuardScore(input, output):
//   raw     = clip(0.55*recall + 0.25*(precision * min(1, 1.25/len_ratio))
//                  + 0.20*fact_guard - 0.30*altered_rate)
//   meaning = clip((raw - RAW_FLOOR) / (1 - RAW_FLOOR))
// severe_meaning_drift: meaning < SEVERE_MEANING_THRESHOLD.
const MEANING_V4 = {"KEY_POINT_WEIGHT":2,"SPECIFIC_WEIGHT":1,"PARTIAL_CREDIT":0.75,"UNSUPPORTED_WEIGHT":0.5,"CONTRADICTION_WEIGHT":3,"LENGTH_TOLERANCE":1.25,"RECALL_WEIGHT":0.55,"PRECISION_WEIGHT":0.25,"FACT_GUARD_WEIGHT":0.2,"ALTERED_PENALTY_WEIGHT":0.3,"RAW_FLOOR":0.324968,"SEVERE_MEANING_THRESHOLD":0.432};

function meaningV4(inputText, outputText, recall, precision, alteredRate) {
  const lengthRatio = wordCount(outputText) / Math.max(1, wordCount(inputText));
  const guard = Math.min(1, MEANING_V4.LENGTH_TOLERANCE / Math.max(lengthRatio, 1e-6));
  const pg = precision * guard;
  const fg = factGuardScore(inputText, outputText);
  const raw = Math.max(
    0,
    Math.min(
      1,
      MEANING_V4.RECALL_WEIGHT * recall +
        MEANING_V4.PRECISION_WEIGHT * pg +
        MEANING_V4.FACT_GUARD_WEIGHT * fg.score -
        MEANING_V4.ALTERED_PENALTY_WEIGHT * alteredRate,
    ),
  );
  const meaning = Math.max(
    0,
    Math.min(1, (raw - MEANING_V4.RAW_FLOOR) / (1 - MEANING_V4.RAW_FLOOR)),
  );
  return {
    meaning,
    raw,
    severe_drift: meaning < MEANING_V4.SEVERE_MEANING_THRESHOLD,
  };
}

// ── Readability v2 (fluency + register + browser-safe layout & hygiene) ─────
const READABILITY_V2 = {"FLUENCY_WEIGHT":0.7,"REGISTER_WEIGHT":0.15,"PRESENTATION_WEIGHT":0.15};

function readabilityV2(inputText, outputText, fluency, register) {
  const f = Math.max(0, Math.min(1, fluency));
  const r = Math.max(0, Math.min(1, register));
  const pres = presentationScore(inputText, outputText);
  return Math.max(
    0,
    Math.min(
      1,
      READABILITY_V2.FLUENCY_WEIGHT * f +
        READABILITY_V2.REGISTER_WEIGHT * r +
        READABILITY_V2.PRESENTATION_WEIGHT * pres.score,
    ),
  );
}


function computeRawComposite(a) {
  return (
    WEIGHTS.bypass_rate * a.bypass_rate +
    WEIGHTS.meaning_preservation * a.meaning_preservation +
    WEIGHTS.readability * a.readability +
    WEIGHTS.consistency_across_categories * a.consistency_across_categories
  );
}

function applyPenalties(rawComposite, counts) {
  const applied = [];
  let totalDelta = 0;
  for (const code of Object.keys(counts)) {
    const count = counts[code];
    if (!count) continue;
    const rule = PENALTY_RULES[code];
    if (!rule) continue;
    const delta = -Math.min(count * rule.per, rule.cap);
    if (delta < 0) {
      applied.push({ code, count, score_delta: delta });
      totalDelta += delta;
    }
  }
  return {
    composite: Math.max(0, rawComposite + totalDelta),
    penalties_applied: applied,
  };
}

/**
 * Aggregate the per-cycle raw artifacts into per-humanizer scores. Pure
 * function from JSON inputs to JSON output — no I/O.
 */
export function computeLeaderboard({ samples, tests, detectorScores }) {
  const sampleById = new Map(samples.map((s) => [s.id, s]));
  const scoresByTest = new Map();
  for (const s of detectorScores) {
    const m = scoresByTest.get(s.test_id) ?? {};
    m[s.detector_slug] = s.raw_score;
    scoresByTest.set(s.test_id, m);
  }

  const completeByHumanizer = new Map();
  const flaggedByHumanizer = new Map();
  for (const t of tests) {
    if (t.status === "complete") {
      const a = completeByHumanizer.get(t.humanizer_slug) ?? [];
      a.push(t);
      completeByHumanizer.set(t.humanizer_slug, a);
    } else if (t.status === "flagged") {
      const a = flaggedByHumanizer.get(t.humanizer_slug) ?? [];
      a.push(t);
      flaggedByHumanizer.set(t.humanizer_slug, a);
    }
  }

  const computed = [];
  for (const [slug, hTests] of completeByHumanizer) {
    const flagged = flaggedByHumanizer.get(slug) ?? [];

    const perTestBypass = hTests.map((t) =>
      mean(Object.values(scoresByTest.get(t.id) ?? {})),
    );
    const bypassRate = mean(perTestBypass);
    const perTestMeaning = hTests.map((t) => meaningV4(t.input_text, t.output_text ?? "", t.meaning_recall ?? 0, t.meaning_precision ?? 0, t.meaning_altered_rate ?? 0));
    const meaning = mean(perTestMeaning.map((m) => m.meaning));
    const read = mean(hTests.map((t) => readabilityV2(t.input_text, t.output_text ?? "", t.readability_fluency ?? 0, t.readability_register ?? 0)));

    // Detector breakdown — mean per detector
    const allDetectorSlugs = new Set();
    for (const t of hTests) {
      for (const s of Object.keys(scoresByTest.get(t.id) ?? {})) {
        allDetectorSlugs.add(s);
      }
    }
    const detectorBreakdown = {};
    for (const dSlug of allDetectorSlugs) {
      const values = hTests
        .map((t) => (scoresByTest.get(t.id) ?? {})[dSlug])
        .filter((v) => typeof v === "number");
      detectorBreakdown[dSlug] = mean(values);
    }

    // Category breakdown — mean per category of per-test bypass means
    const categoryBreakdown = {};
    const allCategories = new Set();
    for (const t of hTests) {
      const cat = sampleById.get(t.sample_id)?.category ?? "unknown";
      allCategories.add(cat);
    }
    for (const cat of allCategories) {
      const inCat = hTests.filter(
        (t) => (sampleById.get(t.sample_id)?.category ?? "unknown") === cat,
      );
      const bypassMeansInCat = inCat.map((t) =>
        mean(Object.values(scoresByTest.get(t.id) ?? {})),
      );
      categoryBreakdown[cat] = mean(bypassMeansInCat);
    }
    const stddevCats = stddev(Object.values(categoryBreakdown));
    const consistency =
      allCategories.size < 3 ? 0.5 : Math.max(0, 1 - stddevCats);

    const rawComp = computeRawComposite({
      bypass_rate: bypassRate,
      meaning_preservation: meaning,
      readability: read,
      consistency_across_categories: consistency,
    });

    // Penalty counts
    const counts = {
      refusal_in_output: 0,
      identical_to_input: 0,
      severe_meaning_drift: 0,
      length_inflation: 0,
      length_deflation: 0,
    };
    for (let i = 0; i < hTests.length; i++) {
      const t = hTests[i];
      if (perTestMeaning[i].severe_drift) counts.severe_meaning_drift++;
      const inWords = wordCount(t.input_text);
      const outWords = wordCount(t.output_text ?? "");
      if (inWords > 0 && outWords / inWords > LENGTH_INFLATION_RATIO_THRESHOLD) {
        counts.length_inflation++;
      }
      if (inWords > 0 && outWords / inWords < LENGTH_DEFLATION_RATIO_THRESHOLD) {
        counts.length_deflation++;
      }
    }
    for (const f of flagged) {
      switch (f.failure_reason_code) {
        case "refusal_in_output":
        case "refused_input":
          counts.refusal_in_output++;
          break;
        case "identical_to_input":
          counts.identical_to_input++;
          break;
      }
    }
    const attempted = hTests.length + flagged.length;
    const { composite, penalties_applied } = applyPenalties(rawComp, counts);

    let confidence = "low";
    if (hTests.length >= 60 && stddevCats < 0.1) confidence = "high";
    else if (hTests.length >= 30) confidence = "medium";

    computed.push({
      slug,
      composite_raw: rawComp,
      composite,
      bypass_rate: bypassRate,
      meaning_preservation: meaning,
      readability: read,
      consistency_across_categories: consistency,
      detector_breakdown: detectorBreakdown,
      category_breakdown: categoryBreakdown,
      penalties_applied,
      successful_test_count: hTests.length,
      flagged_test_count: flagged.length,
      sample_count: attempted,
      confidence,
    });
  }

  computed.sort(
    (a, b) =>
      b.composite - a.composite ||
      (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );
  return { humanizers: computed };
}
