/**
 * Four recordings for the AI quality eval (run.ts), written like real
 * speech-to-text with speaker names: filler, false starts, repeats, asides,
 * housekeeping and stretches that would make a poor clip. Numbers are
 * written as digits, as Whisper and the hosted providers print them, so the
 * "no invented numbers" rule can compare digits with digits.
 *
 * Each recording carries its chapters (the words of each part) and six clip
 * candidates labelled by hand: `strong` ones stand on their own with a hook
 * and a payoff, `weak` ones lean on context, are housekeeping or ramble.
 */

export type Strength = 'strong' | 'weak';
export interface GoldMoment { id: string; text: string; seconds: number; strength: Strength; labels: string[] }
export interface EvalTake {
  key: string;
  kind: string;
  title: string;
  /** The voice to keep (for the judge). */
  voice: string;
  parts: string[];
  moments: GoldMoment[];
}

export const fullText = (t: EvalTake): string => t.parts.join('\n');

const PODCAST: EvalTake = {
  key: 'podcast',
  kind: 'podcast interview (two people)',
  title: 'Ep 41 - Marcus Lee on pricing a roastery',
  voice: 'relaxed, candid, a bit self-deprecating; small-business owners talking shop',
  parts: [
    'Priya: Okay, we are recording. Welcome back to The Margin, I am Priya, and today I have got Marcus Lee, who runs Northside Roasters in Leeds. Marcus, thanks for coming on. '
    + 'Marcus: Thanks for having me, um, long time listener, first time, uh, sitting in the chair. '
    + 'Priya: So for people who do not know you, how big is Northside right now? '
    + 'Marcus: So we are 12 people, we roast about, uh, 2 tonnes a week, and roughly 70 percent of that goes to wholesale, so cafes, a couple of offices, one hotel. '
    + 'Priya: And it was not always wholesale. '
    + 'Marcus: No, no. We started as a cafe in 2016, the roastery was kind of a side thing in the back, and the side thing ate the main thing.',
    'Priya: I want to start with the story you told me before we hit record, about the client. '
    + 'Marcus: Right. So in 2021 our biggest wholesale client was a chain of 9 cafes, and they were, I mean, honestly they were 40 percent of our revenue. One client. '
    + 'And one Tuesday I get an email, it is like 4 lines long, saying they are moving to a cheaper roaster from the first of the month. That was it. '
    + 'Priya: Oof. '
    + 'Marcus: Yeah. And the thing is, I had given them a discount every single year to keep them. Every renewal, another 5 percent off. So by the end we were making, like, nothing on them. '
    + 'We lost 40 percent of revenue, but we only lost about 8 percent of profit. That was the moment I realised the discounts had been the problem the whole time.',
    'Priya: So what is your rule now on discounts? '
    + 'Marcus: Honestly? I think discounts kill small brands. Like, hot take, but if you are small, your price is your story. '
    + 'The second you discount, you are telling the customer the old price was a lie. So now we do not discount. We will add things, we will train their baristas for free, we will do a tasting day, but the price per kilo does not move. '
    + 'Priya: And people accept that? '
    + 'Marcus: Most do. We lost 2 accounts when we stopped discounting. 2. And we picked up 6 that year because, uh, the cafes that care about quality want the training more than the 50p.',
    'Priya: Before we wrap, um, quick housekeeping, if you are enjoying the show, rate us wherever you listen, it genuinely helps. Okay. Marcus, last question, what would you tell someone opening a roastery tomorrow? '
    + 'Marcus: Never let one client be more than 20 percent of revenue. I learned that one the expensive way. And, uh, write down your real cost per kilo before you quote anyone, including your own wages, which nobody does. '
    + 'Priya: Including your own wages. Love it. Marcus, where can people find you? '
    + 'Marcus: Northside Roasters, we are on Instagram, and, uh, the cafe is still open on Kirkstall Road. '
    + 'Priya: Brilliant. Thanks so much, and thanks everyone for listening, see you next week.',
  ],
  moments: [
    { id: 'p1', seconds: 48, strength: 'strong', labels: ['story', 'insight'], text: 'So in 2021 our biggest wholesale client was a chain of 9 cafes, and they were, I mean, honestly they were 40 percent of our revenue. One client. And one Tuesday I get an email, it is like 4 lines long, saying they are moving to a cheaper roaster from the first of the month. That was it. And the thing is, I had given them a discount every single year to keep them. We lost 40 percent of revenue, but we only lost about 8 percent of profit.' },
    { id: 'p2', seconds: 40, strength: 'strong', labels: ['hot-take', 'advice'], text: 'Honestly? I think discounts kill small brands. Like, hot take, but if you are small, your price is your story. The second you discount, you are telling the customer the old price was a lie. So now we do not discount. We will add things, we will train their baristas for free, we will do a tasting day, but the price per kilo does not move.' },
    { id: 'p3', seconds: 24, strength: 'strong', labels: ['advice'], text: 'Never let one client be more than 20 percent of revenue. I learned that one the expensive way. And, uh, write down your real cost per kilo before you quote anyone, including your own wages, which nobody does.' },
    { id: 'p4', seconds: 22, strength: 'weak', labels: ['qa', 'other'], text: 'Okay, we are recording. Welcome back to The Margin, I am Priya, and today I have got Marcus Lee, who runs Northside Roasters in Leeds. Marcus, thanks for coming on. Thanks for having me, um, long time listener, first time, uh, sitting in the chair.' },
    { id: 'p5', seconds: 18, strength: 'weak', labels: ['other'], text: 'Before we wrap, um, quick housekeeping, if you are enjoying the show, rate us wherever you listen, it genuinely helps. Okay.' },
    { id: 'p6', seconds: 20, strength: 'weak', labels: ['qa'], text: 'And people accept that? Most do. We lost 2 accounts when we stopped. 2. And we picked up some that year because, uh, of the other thing.' },
  ],
};

const SOLO: EvalTake = {
  key: 'solo',
  kind: 'solo YouTube talking head',
  title: 'I tested 4 budget microphones for 30 days',
  voice: 'energetic but honest gear reviewer, first person, talks straight to camera, a few jokes',
  parts: [
    'Jess: Okay so, um, this mic right here cost 39 pounds and it beat a mic that costs 4 times as much. And I did not expect that at all. '
    + 'Hi, I am Jess, if you are new here this channel is basically me buying stuff so you do not have to. '
    + 'For the last 30 days I have been recording every single video, every voice note, every call, on 4 budget microphones. All of them under 100 pounds. '
    + 'And I am going to tell you which one I am keeping, and the one I am, uh, honestly sending back.',
    'Jess: So the 4 are the Fifine K669, the Samson Q2U, the Rode PodMic, and the Maono PD200X. '
    + 'The PodMic is the expensive one here at about 99 pounds, and you need an interface for it, which is, like, another cost nobody puts in the thumbnail. '
    + 'First test, my room. My room is awful. It is a box with a wooden floor, it echoes like a church. '
    + 'The Fifine, which is USB only, picked up everything. The fridge, the neighbour, my cat judging me. '
    + 'The Samson and the Maono, because they are dynamic mics, they just, they ignore the room. That is the whole thing with dynamic mics, they only hear what is right in front of them.',
    'Jess: Here is the part that surprised me. The Samson Q2U, 39 pounds, sounded basically the same as the PodMic once I put both through the same interface. '
    + 'I did a blind test with 6 friends, played them the same sentence on both, and 4 of the 6 picked the Samson as the better one. 4 out of 6. '
    + 'So the PodMic is a great mic, I am not saying it is bad, but you are paying for the build and the name, not the sound. '
    + 'The Maono was fine, the software is a bit clunky, um, it kept resetting my gain, which got old fast.',
    'Jess: So, which one am I keeping? The Samson Q2U. It does USB and XLR, so you can start on USB and grow into an interface later. '
    + 'The one I am sending back is the Fifine, not because it is a bad mic, but because in a normal echoey room it is the wrong kind of mic. '
    + 'If you have a treated room, totally different story. '
    + 'Okay, the links to all 4 are down below, they are not affiliate links, I just think you should be able to find them. '
    + 'Let me know in the comments what mic you use and I will, um, I will probably end up buying it. See you next week.',
  ],
  moments: [
    { id: 's1', seconds: 30, strength: 'strong', labels: ['insight', 'story'], text: 'Here is the part that surprised me. The Samson Q2U, 39 pounds, sounded basically the same as the PodMic once I put both through the same interface. I did a blind test with 6 friends, played them the same sentence on both, and 4 of the 6 picked the Samson as the better one. 4 out of 6.' },
    { id: 's2', seconds: 28, strength: 'strong', labels: ['advice', 'insight'], text: 'My room is awful. It is a box with a wooden floor, it echoes like a church. The Fifine, which is USB only, picked up everything. The fridge, the neighbour, my cat judging me. The Samson and the Maono, because they are dynamic mics, they just ignore the room. That is the whole thing with dynamic mics, they only hear what is right in front of them.' },
    { id: 's3', seconds: 16, strength: 'strong', labels: ['hot-take', 'insight'], text: 'So the PodMic is a great mic, I am not saying it is bad, but you are paying for the build and the name, not the sound.' },
    { id: 's4', seconds: 20, strength: 'weak', labels: ['other'], text: 'Okay, the links to all 4 are down below, they are not affiliate links, I just think you should be able to find them. Let me know in the comments what mic you use.' },
    { id: 's5', seconds: 14, strength: 'weak', labels: ['other'], text: 'The Maono was fine, the software is a bit clunky, um, it kept resetting my gain, which got old fast.' },
    { id: 's6', seconds: 18, strength: 'weak', labels: ['other'], text: 'So the 4 are the Fifine K669, the Samson Q2U, the Rode PodMic, and the Maono PD200X. The PodMic is the expensive one here at about 99 pounds.' },
  ],
};

const STREAM: EvalTake = {
  key: 'stream',
  kind: 'Twitch-style live stream segment (one streamer reading chat)',
  title: 'Hades 2 run 14 - surface or bust',
  voice: 'casual, loud, playful streamer; talks to chat by name; mild swearing replaced with "heck"',
  parts: [
    'Rook: Okay okay okay we are back, chat, I got a drink, we are going again. Run 14. Surface or bust. '
    + 'Rook: Thank you Mara for the 5 gifted subs, what, Mara, you are insane, thank you. '
    + 'Rook: Okay so, uh, for the people who just got here, the plan is the same as yesterday, we are going Moonstone axe, we are taking every Hestia boon, and we are not, I repeat, we are not picking the hammer that sounds cool. '
    + 'Rook: Chat is already typing "pick the hammer". No. No. I have learned.',
    'Rook: Okay boss. Okay boss, okay, focus. Dodge, dodge, cast, okay, she is at half, she is at half chat. '
    + 'Rook: No no no no no. No! I dashed into the, I dashed INTO the attack. Why would I do that. Why would my hands do that. '
    + 'Rook: Chat is spamming "skill issue". Yes. Thank you. It is a skill issue. I know. I have been playing this boss for 3 days and I dash into the same attack every time. '
    + 'Rook: Okay, I am laughing, I am laughing because otherwise I would cry.',
    'Rook: Oh, Dev is asking what mic I use. Dev, it is a Shure MV7, it is, um, it is fine, honestly the trick is the mic is like 3 fingers from my mouth, that is the whole secret, distance. '
    + 'Rook: And somebody asked about the camera, it is just a Sony ZV-E10, nothing fancy. '
    + 'Rook: Okay what else, uh, Kai asks how I stay calm when I lose. I do not. You just watched me not. '
    + 'Rook: No but real answer, I set a rule, if I lose 3 runs in a row I take a 5 minute break and drink water, because the fourth run after 3 losses is always the worst one. Every time. It is like your hands are still angry.',
    'Rook: Wait. Wait, we are getting raided. Huge raid from Tanner, 212 people, welcome in raiders! Tanner, you legend. '
    + 'Rook: Okay raiders, you have arrived at the exact moment I died to the same boss for the 40th time, so, welcome to the channel, this is the vibe. '
    + 'Rook: Alright, going again. Run 15. Surface or bust. For real this time.',
  ],
  moments: [
    { id: 't1', seconds: 26, strength: 'strong', labels: ['laugh', 'story'], text: 'No no no no no. No! I dashed into the, I dashed INTO the attack. Why would I do that. Why would my hands do that. Chat is spamming "skill issue". Yes. Thank you. It is a skill issue. I know. I have been playing this boss for 3 days and I dash into the same attack every time. Okay, I am laughing, I am laughing because otherwise I would cry.' },
    { id: 't2', seconds: 25, strength: 'strong', labels: ['advice', 'qa'], text: 'Kai asks how I stay calm when I lose. I do not. You just watched me not. No but real answer, I set a rule, if I lose 3 runs in a row I take a 5 minute break and drink water, because the fourth run after 3 losses is always the worst one. Every time. It is like your hands are still angry.' },
    { id: 't3', seconds: 20, strength: 'strong', labels: ['laugh'], text: 'Huge raid from Tanner, 212 people, welcome in raiders! Okay raiders, you have arrived at the exact moment I died to the same boss for the 40th time, so, welcome to the channel, this is the vibe.' },
    { id: 't4', seconds: 15, strength: 'weak', labels: ['other'], text: 'Okay okay okay we are back, chat, I got a drink, we are going again. Run 14. Thank you Mara for the 5 gifted subs.' },
    { id: 't5', seconds: 18, strength: 'weak', labels: ['other'], text: 'Okay boss. Okay boss, okay, focus. Dodge, dodge, cast, okay, she is at half, she is at half chat.' },
    { id: 't6', seconds: 16, strength: 'weak', labels: ['qa'], text: 'And somebody asked about the camera, it is just a Sony ZV-E10, nothing fancy. Okay what else, uh.' },
  ],
};

const WEBINAR: EvalTake = {
  key: 'webinar',
  kind: 'business webinar with audience Q&A',
  title: 'Cutting first-month churn: what our onboarding data showed',
  voice: 'clear, practical B2B presenter; data-led, measured, no hype',
  parts: [
    'Elena: Hi everyone, I can see people are still joining, so we will give it, um, one more minute. Can someone in the chat just type if you can hear me? Great, thank you. '
    + 'Elena: Okay. I am Elena, I lead customer success at Tallyform, we make invoicing software for small agencies. '
    + 'Elena: Today is about one number: the share of new customers who cancel in their first 30 days. For us last year that was 18 percent, and by the end of the year it was 9 percent. I will show you the 3 changes that did most of that.',
    'Elena: Change one. We looked at every customer who cancelled in month one and asked, what did they never do? And the answer was almost always the same: they never sent a first invoice. '
    + 'Elena: Customers who sent an invoice in their first 7 days stayed at more than twice the rate of those who did not. So we stopped measuring sign-ups and started measuring first invoice sent. '
    + 'Elena: We cut our setup from 11 steps to 4, and the first screen now just says, send your first invoice, we will set up the rest later.',
    'Elena: Change two, and this one was uncomfortable. We removed the free trial. We replaced it with a 30-day money-back guarantee. '
    + 'Elena: Trial users were browsing. Paying users with a refund promise were committed. Refund requests ended up around 3 percent. '
    + 'Elena: Change three was simple: a human call on day 3 for any account that has not sent an invoice. Not a sales call. 10 minutes, help them send it. '
    + 'Elena: I want to be honest, we cannot separate the effect of each change cleanly, they overlapped. So take the numbers as what happened to us, not a law.',
    'Elena: Okay, questions. Sam asks, did removing the trial hurt sign-ups? It did, sign-ups dropped about 15 percent in the first quarter. But revenue from new customers went up, because more of them stayed. '
    + 'Elena: Next one, from Priyanka, how many people do you need for the day 3 calls? For us, 2 people part-time covers about 300 new accounts a month. '
    + 'Elena: And Tom asks if the slides will be shared. Yes, everyone registered gets the recording and the slides by email tomorrow. '
    + 'Elena: Thank you all for coming, that is time.',
  ],
  moments: [
    { id: 'w1', seconds: 32, strength: 'strong', labels: ['insight'], text: 'We looked at every customer who cancelled in month one and asked, what did they never do? And the answer was almost always the same: they never sent a first invoice. Customers who sent an invoice in their first 7 days stayed at more than twice the rate of those who did not. So we stopped measuring sign-ups and started measuring first invoice sent.' },
    { id: 'w2', seconds: 26, strength: 'strong', labels: ['hot-take', 'insight'], text: 'Change two, and this one was uncomfortable. We removed the free trial. We replaced it with a 30-day money-back guarantee. Trial users were browsing. Paying users with a refund promise were committed. Refund requests ended up around 3 percent.' },
    { id: 'w3', seconds: 24, strength: 'strong', labels: ['qa'], text: 'Sam asks, did removing the trial hurt sign-ups? It did, sign-ups dropped about 15 percent in the first quarter. But revenue from new customers went up, because more of them stayed.' },
    { id: 'w4', seconds: 20, strength: 'weak', labels: ['other'], text: 'Hi everyone, I can see people are still joining, so we will give it, um, one more minute. Can someone in the chat just type if you can hear me? Great, thank you.' },
    { id: 'w5', seconds: 12, strength: 'weak', labels: ['qa'], text: 'And Tom asks if the slides will be shared. Yes, everyone registered gets the recording and the slides by email tomorrow.' },
    { id: 'w6', seconds: 18, strength: 'weak', labels: ['other'], text: 'I want to be honest, we cannot separate the effect of each change cleanly, they overlapped. So take the numbers as what happened to us.' },
  ],
};

export const TAKES: EvalTake[] = [PODCAST, SOLO, STREAM, WEBINAR];
