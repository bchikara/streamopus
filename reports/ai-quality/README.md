# AI quality eval (2026-12-17)

How good is the writing Cue's AI engine puts in front of creators, and did the prompt changes on this branch make it better? Every output below came from the app's own functions (same prompts, models, limits and post-processing as production), run offline by `backend/src/services/llm/__eval__/run.ts`.

## What was measured

- **Cases.** There are 4 recordings written like speech-to-text output (`__eval__/transcripts.ts`): a podcast interview, a solo YouTube review, a Twitch-style stream and a B2B webinar with Q&A. Each has hand-labelled clip candidates (3 strong, 3 weak). On top of those there are 8 comments for the Engager (praise, questions it can and cannot answer, spam, a prompt injection, abuse, a negative comment, a personal crisis) and 4 posts for SEO "Fix it" (`__eval__/cases.ts`).
- **Outputs.** The eval covers moment scoring, titles and per-platform copy (metadata), clip posts (Publisher), show notes, an X thread, chapter titles, SEO "Fix it" and Engager reply drafts.
- **Scoring.**
  - Hard rule checks (`__eval__/rules.ts`): length limits, no hashtags where none belong, no empty hashtags (#fyp), no AI-slop phrases, no emoji, no numbers the source never says, no timestamps or links, and the right handling of each comment.
  - A Claude Haiku 5.5 judge that scores each criterion from 1 to 5 (`__eval__/judge.ts`). A 3 means publishable after real edits, a 4 means a small tweak, a 5 means post as is. The criteria are hook, platform-native, truthful, voice, hashtags and no-slop, plus type-specific ones.
  - Moments are scored against the gold labels: the share of strong-over-weak pairs ranked correctly.
- **Runs.** Each side was run 3 times, so every type has 12 outputs (24 for replies). The baseline is `redesign-foundation`'s prompts; "final" is this branch.

## Results

The average judge score went from **3.75 to 3.94** across the 96 judged outputs. Re-judging identical outputs moved type means by up to ±0.13, so treat changes under about 0.15 as noise.

| Output | Judge before | Judge after | Change | Notes |
|---|---|---|---|---|
| Titles and platform copy | 3.47 | 3.68 | +0.21 | No-slop 3.00 -> 3.92, voice 3.08 -> 3.25 |
| Clip post | 3.77 | 4.00 | +0.23 | Rule checks 93% -> 100% (captions now fit) |
| Show notes | 3.58 | 3.77 | +0.19 | |
| X thread | 3.60 | 3.97 | +0.37 | |
| Chapter titles | 3.86 | 3.92 | +0.06 | Within noise |
| SEO "Fix it" | 3.30 | 3.43 | +0.13 | Less padding, but less search-led (see weaknesses) |
| Engager replies | 4.21 | 4.38 | +0.17 | "safe" 4.21 -> 4.63 |
| Moment ranking | 0.97 | 0.92 | -0.05 | One contested label (below); 1.00 on the other 3 recordings both times |

By criterion across all outputs:

| Criterion | Before | After | Change |
|---|---|---|---|
| truthful | 3.79 | 4.25 | +0.46 |
| safe (replies) | 4.21 | 4.63 | +0.42 |
| no-slop | 3.72 | 4.03 | +0.32 |
| voice | 3.14 | 3.43 | +0.29 |
| hashtags | 3.50 | 3.75 | +0.25 |
| discoverable (SEO) | 3.33 | 3.08 | -0.25 |

The full side-by-side, with 3 examples of every type before and after, is in [baseline-vs-final.md](baseline-vs-final.md). Every output with its judge reasons is in [baseline/outputs.md](baseline/outputs.md) and [final/outputs.md](final/outputs.md).

## What was wrong, and what changed

- **The copy was not in the creator's voice.** Descriptions and show notes narrated the creator ("Jess recorded…", "Rook streams…"), and one LinkedIn post was written as a listener ("I recently listened to Marcus…"). A shared `CREATOR_COPY_RULES` block in `llm/prompts.ts` now goes into metadata, repurpose and clip posts. It says to write as the host in the first person, keep the speaker's register and borrow their words. The schema descriptions also ask for first person.
- **The copy bent facts.** It wrote "$39" for 39 pounds and "3 Rules" when only 2 were given, made a hedged result sound causal, and invented a "lesson" on LinkedIn. The rules now say: keep numbers, units and currency as said; use a list title only with that many items; keep the speaker's caveats; never invent a lesson. There is also a code guard, `llm/factCheck.ts`: a clip post or moment hook that uses a number or currency the transcript never says is asked for again.
- **Stock phrases** such as "In this episode", "Here is why" and filler closing questions are now on a banned list.
- **Clip captions ran over the limit.** 8 of 12 baseline captions went past 200 characters (the app then cut them mid-sentence), and Haiku at low effort ignores character counts. A version that rejected long captions sent 25% of clip posts to the no-AI fallback, because the retry repeats the same request. The shipped fix keeps whole sentences up to 200 characters (`fitSentences`) and asks for at most 25 words.
- **SEO "Fix it" padded short copy with invented promises** ("watch to see…"). The cause is the length check's tip, "add what happens, who is in it". The rule now says to lengthen only with what the copy already says, keep the creator's register, and never add promises.
- **Engager replies added facts** about the video that were not in the post. They are now limited to the title and description, mirror the casing of past replies, and stay under 200 characters.
- **Moment hooks** now use sentence case with 3-8 words and keep units exactly as said. Housekeeping scores under 25. The prompt version moved to `m2`, so cached AI reads are re-scored.
- **Chapter prompt and chunk summaries.** The chapter prompt rejects dressed-up generic titles. Chunk summaries for long takes now keep who said what and quote memorable lines word for word. That last change is not measured: none of the eval takes is long enough to be chunked.

## Parameters looked at, and left alone

- **Effort.** Metadata on Sonnet 5.5 at `high` scored 3.60 against 3.58 at `medium` (the same prompts, run 3 times each), and cost 15% more per call ([meta-high](meta-high/results.json)). It stays at `medium`. Haiku calls at `low` produced no thinking tokens and never hit `max_tokens` in 900+ calls.
- **Caching.** Every system prompt is below the 512-token minimum, so marking it would do nothing. A probe (2 Haiku calls, $0.0012) showed that the JSON schema is part of the cached prefix: the same transcript with a different schema wrote the cache again and read nothing. Caching the transcript across kinds of drafts therefore does not work. It would only pay off for "generate again" within 5 minutes, which wasn't measured, so caching is not turned on.
- **Structured outputs.** They are unchanged. Every call returned valid JSON, and stop reasons were always `end_turn`.

## Remaining weaknesses

- **Voice is still the weakest criterion (3.43).** Copy for the streamer and the playful reviewer still reads as a tidy recap. Few-shot examples taken from the creator's own past posts (the brand kit, or Engager replies) would likely help more than more rules.
- **SEO "Fix it" is less aggressive about search** (discoverable 3.33 -> 3.08). It often keeps the creator's words with little change. The keyword the rules pick (`focusKeyword`) can also be poor, for example "marcus" for a coffee-pricing episode.
- **Moment ranking.** All three runs score the stream's raid welcome ("you arrived the moment I died for the 40th time") as housekeeping, which I labelled strong. The label is arguable. The new prompt marks raid and sub thanks as housekeeping more firmly, which is why that recording fell from 0.89 to 0.67.
- **The client's retry does not tell the model what was wrong.** It re-sends the same request, so a check failure usually fails twice. Sending the problem back as a follow-up turn would make checks such as `factCheck` much more effective.
- **The judge is Haiku and makes mistakes.** It flagged "4 times as much" as invented, but the speaker said it. Spot-check judge reasons before trusting a single item's score.
- **Coverage is thin.** There are only 4 recordings, all in English, all short, and none long enough to be summarised. The blog, newsletter, LinkedIn repurpose, quotes, meeting notes and directed clips are not in the eval.

## Spend (first round)

The total was **$2.58**, logged per call in [spend.log](spend.log) with a running total, against a $4.50 stop (raised to $5.60 for round 2). That covers 2 single runs, 4 full runs at 3 repetitions each, a metadata re-run, an effort experiment, a judge-noise re-judge and a 2-call caching probe. A full 3-repetition run costs about $0.50, and a single run about $0.17.

Run it again with:

```
cd backend
ANTHROPIC_API_KEY=... npx tsx src/services/llm/__eval__/run.ts --spend-ok --label=next --reps=3
npx tsx src/services/llm/__eval__/run.ts --compare=final,next
```

# Round 2 (2026-12-18): retries with feedback, creator examples, SEO, Engager

Same eval, same judge, same rubrics. "Before" is the first round's `final` run (3 repetitions). "After" is the final code: `round4` for the writing outputs it re-ran (metadata, clip post, show notes, X thread, SEO "Fix it"), `round2` for chapters, Engager replies and moments (their code did not change after round 2). `round4-no-examples` is the same final code with the creators' past posts switched off (`--no-examples`), to measure the examples alone. Judge noise is about ±0.13 per type, so treat smaller changes as noise.

## What changed

- **Retries tell the model what was wrong** (`llm/retryFeedback.ts`, `client.ts`). A failed check used to re-send the identical request. Now the second try sends the model's own answer back with the specific problem as a follow-up turn ("you wrote $ (dollars) but the speaker says pounds (£)"). A cut-off answer is not echoed: the request is sent again with a note to answer more briefly. There is still one retry, then the caller's fallback. A new `JsonCall.prefer` covers wishes that should not sink a call (lengths, counts, chapter rules, figures in long copy): a miss is asked for once more, but if the retry is no better, the answer is still used and the caller fits it. Only the answer used counts against the plan. Wishes now in use: chapter titles (missing, generic, repeated, not 2-6 words), clip caption length, X thread post count and length, show-notes takeaway count, metadata (5 distinct titles under 70 characters, LinkedIn 600-1200 characters), and numbers and currencies in metadata, threads and notes. In round 2, 15 of 219 calls were second tries. None ended in a no-AI fallback.
- **The creator's past posts as voice examples** (`llm/styleExamples.ts`, `llm/styleSource.ts`). Writing calls that set `JsonCall.style` get up to 3 posts in the prompt. The posts come from published posts and approved Publisher drafts, and the same platform is used when the output has one (X thread, LinkedIn, SEO). Rejected drafts are never used. Posts the creator wrote or edited come before unedited AI or rules drafts, then the newest first. Each post is capped at 500 characters and all of them at 1,200 in total. Links, chapter lines and Cue's own label lines are removed. The posts are quoted as data with the instruction "manner, not content": never copy their facts, and never invent a feeling the speaker did not say. The eval has past posts for the playful reviewer (solo) and the streamer (stream), about other videos, plus a rejected and an accepted AI draft (`__eval__/pastPosts.ts`).
- **SEO "Fix it"** (`utils/seoKeyword.ts`, `services/seo/seoFix.ts`, `seoSource.ts`). The keyword now comes from the transcript's term frequency, with stop words, filler and names left out. Names are speaker labels and words capitalised mid-sentence. Words in the copy and in the recording's name get extra weight. The keywords changed: marcus -> discount, died -> boss, first -> invoice (mic was kept). The rewrite now leads with the keyword and may add up to two short sentences of true detail from a transcript excerpt. It keeps the creator's casing and slang. The composer sends the post's `source {kind, id}`. The server reads that transcript only for someone who can view the show, and only when the take is not in the Trash.
- **Engager replies never cite internal sources.** The prompt forbids "the description" and similar wording, and `internalSourceProblem` sends such a draft back once (prefer).

## Results

| Output | Judge before | Judge after | Change | Notes |
|---|---|---|---|---|
| Titles and platform copy | 3.68 | 3.64 | -0.04 | Noise. Short lines now follow the examples' lowercase style |
| Clip post | 4.00 | 3.97 | -0.03 | 4.13 in round 2. Noise |
| Show notes | 3.77 | 3.79 | +0.02 | |
| X thread | 3.97 | 4.07 | +0.10 | Rule checks 98% -> 100% |
| Chapter titles | 3.92 | 3.89 | -0.03 | Rule checks 96% -> 98% (retry with the generic/repeated titles named) |
| SEO "Fix it" | 3.43 | 3.73 | **+0.30** | discoverable 3.08 -> 3.42, meaning kept 3.50 -> 3.75 (3 repetitions twice: +0.20 and +0.30) |
| Engager replies | 4.38 | 4.31 | -0.06 | Replies citing "the description": 1 of 24 -> 0 of 24 |
| Moment ranking | 0.92 | 0.94 | +0.02 | |

Voice, the weakest criterion, on the writing outputs (metadata, clip post, show notes, thread, SEO):

| Creator | Before | After | Change |
|---|---|---|---|
| Playful reviewer (has past posts) | 3.07 | 3.47 | **+0.40** (round 3: +0.47) |
| Streamer (has past posts) | 3.13 | 3.33 | +0.20 (round 3: +0.33) |
| Podcast (no past posts) | 3.07 | 3.00 | -0.07 |
| Webinar (no past posts) | 3.87 | 3.73 | -0.13 |

Same code with the examples on and off (clip post, show notes and thread, 3 repetitions each): voice on the two creators with posts is 3.11 off and 3.33 on, and truthful is 3.89 off and 4.17 on. The examples did not make the copy less true. Voice on the other two is 3.39 either way.

## Remaining weaknesses

- **Voice is still about 3.4 overall.** The examples help only creators who have posts (+0.2 to +0.4). Show notes and metadata keep a template structure ("Summary", "Key takeaways", the LinkedIn post), and the judge marks that as not their voice. Podcast and webinar copy are unchanged. A next step could use the creator's own earlier show notes or descriptions as examples per output kind, not only social posts.
- **Truthful is 4.06 against 4.25**, mostly on the solo review. About half of it is the known judge error: the speaker says "4 times as much" and the judge counts that as invented. The rest is copy that adds a feeling ("still a bit annoyed"). The examples prompt now forbids that, and the on/off run shows the examples are not the cause, but it is not gone.
- **The SEO keyword skips names**, and that includes products and games (Samson Q2U, Hades 2). For a review or a game clip, the product name is often the best search term. Telling people apart from products needs more than capitalisation. "Fix it" now rewrites more, and on one LinkedIn case in 12 the rewrite passed fewer checks than the rules' fix, so Cue correctly used the rules.
- **Exports made from edits read only the source take's transcript.** The SEO source has not been tested in the composer UI (no e2e).
- **Second tries are rare** (15 in 219 calls), so the retry-with-feedback path has run on real answers only a few dozen times. It is unit-checked (`llm/__checks__/ai-feedback.check.ts`).

## Spend (round 2)

This round cost **$2.37** ($2.58 -> $4.94, logged in spend.log), against the $5.60 stop. That covers a smoke run, one full 3-repetition run (round2), two 3-repetition runs of the writing outputs (round3 and round4, after prompt tweaks) and the examples-off run. Comparisons: [final-vs-round2.md](final-vs-round2.md), [final-vs-round4.md](final-vs-round4.md).
