# HumanizerBench cycle changelog

Auto-generated from version-stamp diffs at publish time. Each entry shows
which methodology stamps moved between this cycle and the previous one,
with the rationale from the admin-side change log.

---

## January 2027 (published 2027-01-01)

**Changed since previous cycle:**

- **Methodology** (`methodology_version`): 1.3.0 → 1.4.0
  Meaning preservation now combines a Claude Sonnet 5.5 answer-key check with a
  deterministic hard-fact guard instead of embedding cosine similarity. Sonnet 5.5
  extracts each source text's key points and critical specifics once, then grades
  each rewrite on weighted recall (key points weighted twice as heavily as minor
  specifics), unsupported or contradicting claims (with a 1.25× length guard so
  natural paraphrasing is never penalized while padding still loses credit), and
  factual distortions. A deterministic check runs alongside it to verify numbers,
  dates, URLs, emails, code tokens, proper nouns, and polarity without penalizing
  browser copy-paste formatting differences.

  Readability is upgraded to Claude Sonnet 5.5 and now grades both standalone
  writing fluency (70%) and source-aligned register and tone preservation (15%),
  paired with a deterministic presentation and hygiene check (15%) that catches
  collapsed structure, broken numbered lists, and obvious humanizer artifacts
  while remaining agnostic to Markdown symbols stripped during browser copy-paste.
  Length-ratio penalty bounds are tightened symmetrically from 0.6×–1.4× to
  0.7×–1.3× (outputs shorter than 0.7× or longer than 1.3× the source word count
  receive the −1 per-occurrence penalty, capped at −10) to discourage padding and
  truncation as bypass tactics. Top-level composite weights (42% bypass, 32%
  meaning, 16% readability, 10% consistency) and penalty caps are unchanged.

- **Scoring** (`scoring_version`): 1.4.0 → 1.5.0
  Meaning preservation uses the v4 answer-key + deterministic FactGuard formula
  (`scoring/meaning-v4.ts`) and readability uses v2 fluency + register +
  presentation/hygiene (`scoring/readability-v2.ts`), both backed by Claude
  Sonnet 5.5. Each test's judge sub-scores (`meaning_recall`, `meaning_precision`,
  `meaning_altered_rate`, `readability_fluency`, `readability_register`) are
  published in `tests.json` and combined deterministically inside the cycle's
  frozen `scoring.js` so `npm run verify` replays every score without model calls.
  The severe-meaning-drift penalty (−1 per text, capped at −10) now fires when a
  test's Meaning v4 score falls below 0.432, and the symmetric length-inflation /
  length-deflation thresholds are tightened to 1.3× and 0.7× (from 1.4× and 0.6×).
  Earlier cycles keep their recorded `meaning_method`, `readability_method`, and
  frozen `scoring.js`.

- **Prompt set** (`prompt_set_version`): 1.0.0 → 1.1.0
  Refreshed the active source generators to the everyday model in each lab's own
  app at the end of December 2026 (GPT-6.2 Sol, Claude Sonnet 5.6, and
  Gemini Helium) and rebalanced the 10-prompt library across all seven
  benchmark categories — restoring workplace email (`business_email`) and adding
  a student course reflection (`course_reflection` under `academic_essay`) in
  place of redundant marketing/blog double-ups (`listicle_blog` and
  `product_desc`). Word-count targets were balanced across 220–380 words and
  plain-prose formatting was specified for non-blog genres so Markdown appears
  only where realistic, keeping the corpus at 30 samples per cycle. Five templates
  were also reworded so they read as natural English whichever topic is filled in.

📦 [Transparency bundle](data/cycles/January 2027/)

---

## December 2026 (published 2026-12-01)

No methodology, scoring, or prompt-set changes since the previous cycle.

- Current version stamps:
  - `methodology_version`: 1.3.0
  - `scoring_version`: 1.4.0
  - `prompt_set_version`: 1.0.0
📦 [Transparency bundle](data/cycles/December 2026/)

---

## November 2026 (published 2026-11-01)

No methodology, scoring, or prompt-set changes since the previous cycle.

- Current version stamps:
  - `methodology_version`: 1.3.0
  - `scoring_version`: 1.4.0
  - `prompt_set_version`: 1.0.0
📦 [Transparency bundle](data/cycles/November 2026/)

---

## October 2026 (published 2026-10-01)

**Changed since previous cycle:**

- **Methodology** (`methodology_version`): 1.2.0 → 1.3.0
  Pangram joins the detector panel, so every humanized output is now checked by six
  AI detectors: GPTZero, Originality.ai, Copyleaks, Winston AI, ZeroGPT and Pangram.
  Pangram runs its newest model, Pangram 4, and its score is the share of the text it
  rates as human-written, so text it rates as AI-assisted counts against the tool.
  Every detector runs its newest model, and the model version each vendor reports is
  now published with every score. Originality.ai is scored with its AI Allowance
  model at the vendor's default 15% setting, which replaced its retired classic
  models; the vendor moved all API requests to AI Allowance on August 25, 2026, so
  September 2026 was already scored with it. The AI-written source texts now come
  from GPT-6 Sol, Gemini 3.8 Flash and Claude Sonnet 5.5, the newest model from
  each of the three labs.

  Each output's detector-bypass score is now the average of every detector's
  verdict instead of the median. With six detectors the median only reflects the
  middle two, so a tool could be caught outright by two detectors and still score
  close to 100%. The average gives every detector equal weight, so a tool has to
  get past all of them to post a high bypass rate. The composite weights,
  penalties and other sub-scores are unchanged.

- **Scoring** (`scoring_version`): 1.3.0 → 1.4.0
  Per-test bypass in `scoring.js` is the mean of the detector scores for that
  output rather than the median, and the per-category bypass used for the
  consistency sub-score follows the same change. `detector-scores.json` now also
  records the model version each detector reported for each score, where the
  vendor reports one. Earlier cycles keep their own frozen `scoring.js`, so every
  published leaderboard still reproduces exactly via `npm run verify`.

No change in `prompt_set_version`.

📦 [Transparency bundle](data/cycles/October 2026/)

---

## September 2026 (published 2026-09-02)

No methodology, scoring, or prompt-set changes since the previous cycle.

- Current version stamps:
  - `methodology_version`: 1.2.0
  - `scoring_version`: 1.3.0
  - `prompt_set_version`: 1.0.0
📦 [Transparency bundle](data/cycles/September 2026/)

---

## August 2026 (published 2026-08-03)

No methodology, scoring, or prompt-set changes since the previous cycle.

- Current version stamps:
  - `methodology_version`: 1.2.0
  - `scoring_version`: 1.3.0
  - `prompt_set_version`: 1.0.0
📦 [Transparency bundle](data/cycles/August 2026/)

---

## July 2026 (published 2026-07-01)

**Changed since previous cycle:**

- **Methodology** (`methodology_version`): 1.0.0 → 1.2.0
  Each quality-failure penalty can subtract up to 10 points from a tool's composite
  score. The per-occurrence penalty amounts, the conditions that trigger each
  penalty, the four sub-scores, and the composite weights are all unchanged.

- **Scoring** (`scoring_version`): 1.0.0 → 1.3.0
  Each penalty category's cap is 10 points. Nothing else in the composite changes —
  the weights, the four sub-scores, the per-occurrence penalty amounts, and every
  penalty trigger are the same — so the leaderboard remains fully reproducible from
  the published per-test data via `npm run verify`.

No change in `prompt_set_version`.

📦 [Transparency bundle](data/cycles/July 2026/)

---

## June 2026 (published 2026-06-02)

First published cycle.

- `methodology_version`: 1.0.0
- `scoring_version`: 1.0.0
- `prompt_set_version`: 1.0.0

📦 [Transparency bundle](data/cycles/June 2026/)
