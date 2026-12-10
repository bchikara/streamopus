import type { ITranscriptWord } from '../../../models/Transcript';

/**
 * Fixture takes for the AI quality checks (clip-quality, chapter-quality,
 * clip-score-learn). Written like real speech-to-text output: punctuation,
 * filler ("um, so"), uneven pace, pauses between sentences, two voices in the
 * interviews, explanatory stretches with no hook at all, and one anecdote told
 * twice (a near-duplicate trap). Deterministic: a seeded generator, so the
 * metrics printed by the checks are the same on every run.
 */

export interface Part { speaker?: string; lines: string[]; wpm: number; pauseSec?: number }
export interface Built { words: ITranscriptWord[]; duration: number; changes: number[] }

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Timed words from parts; a part boundary is a "change" (topic or speaker), with a longer pause when asked. */
export function build(parts: Part[], seed = 7): Built {
  const rand = rng(seed);
  const words: ITranscriptWord[] = [];
  const changes: number[] = [];
  let t = 0.4;
  parts.forEach((p, pi) => {
    if (pi > 0) changes.push(Number(t.toFixed(3)));
    for (const line of p.lines) {
      const per = 60 / (p.wpm * (0.9 + rand() * 0.2));
      for (const w of line.split(/\s+/).filter(Boolean)) {
        const len = per * (0.75 + rand() * 0.15);
        words.push({ start: Number(t.toFixed(3)), end: Number((t + len).toFixed(3)), text: w, confidence: Number((0.86 + rand() * 0.12).toFixed(3)), ...(p.speaker ? { speaker: p.speaker } : {}) });
        t += per;
      }
      t += 0.15 + rand() * 0.5;
    }
    t += p.pauseSec ?? 0;
  });
  return { words, duration: Number((t + 0.5).toFixed(2)), changes };
}

const SOLO_OPINION = [
  'Um, so, welcome back to the channel, it is good to see you all again.',
  'Today I want to go through how I plan my week, and a few things that changed for me.',
  'Here is why most productivity advice fails: it ignores how tired you actually are.',
  'I used to think a longer to-do list meant a better week, and I was wrong about that for years.',
  'The truth is, three tasks a day is plenty if they are the right three.',
  'So I sit down on Sunday, I look at the calendar, and I pick the three big things.',
  'And then, you know, the rest of the list just waits, and that is fine.',
  'Nobody talks about the cost of switching between tasks all day long.',
  'In my experience it takes about twenty minutes to get back into deep work after an interruption.',
  'That means four interruptions can eat more than an hour of real focus.',
  'Anyway, the next part is about email, which I check twice a day now.',
  'You should batch your email, because answering instantly trains people to expect it.',
  'When I made that change, my replies got slower but my work got a lot better.',
  'Um, yeah, so that was a big one for me.',
  'Another thing is meetings, and honestly most of them could be a short note.',
  'My advice is to ask for an agenda before you accept any meeting invite.',
  'If there is no agenda, there is usually no reason for the meeting to exist.',
  'I tried this with my team for a month and we cut our meetings by half.',
  'We saved roughly six hours a week each, which is almost a full day.',
  'Okay, so, last thing, rest, which people skip because it feels lazy.',
  'Stop doing work on Sunday evening, it ruins Monday more than it helps.',
  'The biggest mistake I made was treating rest as a reward instead of a requirement.',
  'Once I scheduled rest like a meeting, everything else got easier.',
  'So that is my system, three tasks, email twice a day, fewer meetings and real rest.',
  'Let me know in the comments what works for you, and I will see you next week.',
];

const INTERVIEW: Array<[string, string]> = [
  ['Host', 'Thanks for coming on the show, it is really great to have you here today.'],
  ['Guest', 'Thanks for having me, I have been looking forward to this one.'],
  ['Host', 'So, how did you get started with the bakery in the first place?'],
  ['Guest', 'Honestly, it started in my kitchen with one sourdough starter and a lot of failed loaves.'],
  ['Guest', 'I baked for friends for two years before anyone paid me a single dollar.'],
  ['Host', 'What was the hardest part of turning that into a real business?'],
  ['Guest', 'The hardest part was pricing, because I charged far too little at the start.'],
  ['Guest', 'We almost went under in the first winter because flour prices doubled.'],
  ['Host', 'Wait, really, how did you survive that?'],
  ['Guest', 'We raised prices by thirty percent and told customers exactly why.'],
  ['Guest', 'I expected people to leave, but almost everyone stayed, and some even thanked us.'],
  ['Host', 'That is surprising, most owners are terrified of raising prices.'],
  ['Guest', 'Most people underestimate how much customers care about honesty.'],
  ['Host', 'Um, okay, let us talk about the team, how many people work with you now?'],
  ['Guest', 'We have fourteen people now, across two shops in Portland.'],
  ['Guest', 'And the first hire was the most important decision I ever made.'],
  ['Host', 'Why the first hire specifically?'],
  ['Guest', 'Because that person sets the culture for everyone who comes after them.'],
  ['Guest', 'I hired for curiosity over experience, and it paid off every single time.'],
  ['Host', 'If you could give one piece of advice to someone starting today, what would it be?'],
  ['Guest', 'Never compete on price, compete on the thing only you can make.'],
  ['Guest', 'If your bread tastes like everyone else\'s, you are in a race to the bottom.'],
  ['Host', 'That is a great place to end, thank you so much for coming on.'],
  ['Guest', 'Thank you, this was a lot of fun.'],
];

const EXPLAINER = [
  'In this part we look at how the cache layer sits between the service and the database.',
  'Each request first checks the cache using the user identifier as the key.',
  'When the value is present, the service returns it without touching the database.',
  'When it is missing, the service reads the database and writes the result to the cache.',
  'The entry is stored with an expiry of five minutes, which keeps the data reasonably fresh.',
  'Writes go to the database first and then remove the matching cache entry.',
  'Removing the entry rather than updating it avoids a race between two writers.',
  'The next read then fills the cache again with the current value.',
  'For lists, the cache stores the identifiers only, and each item is read on its own.',
  'This keeps a single change from invalidating a large number of cached lists.',
  'Monitoring covers the hit rate, the size of the cache and the time each read takes.',
  'A falling hit rate usually means the expiry is too short or the keys are too specific.',
  'Memory is capped, and the least recently used entries are removed first when it fills.',
  'Connections to the cache are pooled, with a limit that matches the number of workers.',
  'During a deploy, the cache is kept, so the new version starts with warm data.',
  'Schema changes add a version to the key, so old entries are simply never read again.',
];

const ANECDOTE = [
  'I remember the first time we shipped on a Friday and the whole site went down for six hours.',
  'We lost about forty thousand dollars in sales that weekend and nobody slept.',
  'After that we never shipped on a Friday again, not once.',
];

const PAD = [
  'So, um, where was I, right, the planning side of things.',
  'There is a lot of small stuff here that I will go through quickly.',
  'We keep a shared document for the release notes and everyone adds to it.',
  'The design review happens on Tuesdays and usually takes an hour.',
  'We also keep a list of small fixes that anyone can pick up.',
  'Most weeks that list has ten or twelve items on it.',
];

/** The clip corpus: solo opinion, a two-person interview, an explainer, and a story told twice. */
export function clipTakes(): Array<{ name: string } & Built> {
  const interview: Part[] = INTERVIEW.map(([speaker, line]) => ({ speaker, lines: [line], wpm: speaker === 'Host' ? 165 : 150 }));
  return [
    { name: 'solo-opinion', ...build([{ lines: SOLO_OPINION, wpm: 160 }, { lines: SOLO_OPINION.slice(2, 14), wpm: 150 }], 11) },
    { name: 'interview', ...build([...interview, ...interview.slice(2, 22)], 12) },
    { name: 'explainer', ...build([{ lines: [...EXPLAINER, ...EXPLAINER.slice(0, 8)], wpm: 140 }], 13) },
    { name: 'story-twice', ...build([{ lines: PAD, wpm: 150 }, { lines: ANECDOTE, wpm: 165 }, { lines: [...PAD].reverse(), wpm: 150 }, { lines: PAD, wpm: 150 }, { lines: ANECDOTE, wpm: 165 }, { lines: PAD.slice(1), wpm: 150 }], 14) },
  ];
}

/** Topics for the chapter corpus: each a list of sentences on one subject. */
export const CHAPTER_TOPICS: Record<string, string[]> = {
  sourdough: [
    'A sourdough starter is just flour and water left to ferment for a week.',
    'Feed the starter every day with equal weights of flour and water.',
    'A healthy starter doubles in size within six hours of a feeding.',
    'The dough needs a long cold proof in the fridge overnight.',
    'Score the loaf with a sharp blade right before it goes in the oven.',
    'Bake the sourdough in a heavy pot with the lid on for the first twenty minutes.',
    'A dark crust means more flavour, so do not take the loaf out too early.',
  ],
  pricing: [
    'Pricing is where most small bakeries get it wrong.',
    'Work out the cost of every ingredient before you set a price.',
    'Add the cost of your time, because your hours are not free.',
    'Customers accept a higher price when they know why it is higher.',
    'Review your prices every quarter as ingredient costs move.',
    'A price rise of ten percent rarely loses more than a few customers.',
    'Discounts train customers to wait, so use them rarely.',
  ],
  hiring: [
    'The first person you hire shapes the culture of the whole team.',
    'Hire for curiosity first and experience second.',
    'A trial shift tells you more than any interview question.',
    'Pay people fairly from day one, because good bakers have options.',
    'Write down how each task is done so new hires learn faster.',
    'Give new staff one clear owner to ask questions.',
    'Check in after the first month and ask what confused them.',
  ],
  marketing: [
    'Instagram brought us more customers than any paid advert.',
    'Post the bread coming out of the oven, people love that moment.',
    'A short video of scoring the dough gets far more views than a photo.',
    'Reply to every comment in the first hour after posting.',
    'Local food writers matter more than big accounts far away.',
    'Hand out free samples at the market on Saturday mornings.',
    'Ask happy customers to tag the shop when they post.',
  ],
  equipment: [
    'A deck oven is the biggest purchase a bakery makes.',
    'Buy a second hand mixer from a closing bakery to save money.',
    'Proofing cabinets keep the dough at the same temperature all day.',
    'Service the oven twice a year or it will fail at the worst time.',
    'Digital scales are more accurate than measuring cups.',
    'Keep spare parts for the mixer because repairs take weeks.',
    'A good bread knife makes the display look far more professional.',
  ],
};

/**
 * A long two-voice take for chapters: topics in order, each said in two
 * rounds, with a pause at each real change and, half the time, no spoken
 * announcement of the new topic (the case word overlap alone gets late).
 */
export function chapterTake(order: string[], seed = 21): Built {
  const rand = rng(seed);
  const parts: Part[] = [];
  order.forEach((topic, ti) => {
    const lines = CHAPTER_TOPICS[topic];
    const rounds = [...lines, ...lines.slice(1, 6), ...lines.slice(0, 5)];
    if (ti > 0 && rand() < 0.5) rounds.unshift(`Okay, now let's talk about ${topic}.`);
    parts.push({ speaker: 'Host', lines: rounds, wpm: 150 + Math.round(rand() * 20), pauseSec: 1.6 + rand() * 1.2 });
  });
  return build(parts, seed);
}

/**
 * The same topics as an interview: the host turns the talk with a question
 * (worded about the new topic half the time, a bare "and what else?" the
 * rest), the guest answers at length, the host reacts now and then.
 */
export function chapterConversation(order: string[], seed = 31): Built {
  const rand = rng(seed);
  const parts: Part[] = [];
  order.forEach((topic, ti) => {
    const lines = CHAPTER_TOPICS[topic];
    const ask = rand() < 0.5 ? `So tell me, how do you think about ${topic} these days?` : 'Okay, and what else did you have to learn the hard way?';
    if (ti > 0) parts.push({ speaker: 'Host', lines: [ask], wpm: 165, pauseSec: 0.3 });
    parts.push({ speaker: 'Guest', lines: [...lines, ...lines.slice(2, 6)], wpm: 150, pauseSec: 0.2 });
    parts.push({ speaker: 'Host', lines: ['Right, that makes a lot of sense.'], wpm: 165, pauseSec: 0.2 });
    parts.push({ speaker: 'Guest', lines: [...lines.slice(0, 5)].reverse(), wpm: 150, pauseSec: 1.2 + rand() });
  });
  const b = build(parts, seed);
  // The real changes are where the host asks about the next topic (every fourth part after the first three).
  return { ...b, changes: b.changes.filter((_, i) => i >= 2 && (i - 2) % 4 === 0) };
}
