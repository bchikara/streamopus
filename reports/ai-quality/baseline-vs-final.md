# AI quality: baseline vs after

Same cases, same judge (Claude Haiku 5.5) and same rule checks. Judge is 1-5 per criterion (3 = publishable after real edits, 4 = small tweak, 5 = post as is). Spend: baseline $0.4882, after $0.7643; $2.5761 in total.

| Output | Judge before | Judge after | Change | Rules before | Rules after | AI answered | Other |
|---|---|---|---|---|---|---|---|
| moments | - | - | - | 97% | 97% | 100% -> 100% | pairAccuracy 0.97, labelHit 0.90, strongMean 70, weakMean 23 -> pairAccuracy 0.92, labelHit 0.88, strongMean 66, weakMean 18 |
| metadata | 3.47 | 3.68 | +0.21 | 99% | 100% | 100% -> 100% |  |
| clip-copy | 3.77 | 4.00 | +0.23 | 93% | 100% | 100% -> 100% |  |
| show-notes | 3.58 | 3.77 | +0.19 | 100% | 100% | 100% -> 100% |  |
| x-thread | 3.60 | 3.97 | +0.37 | 100% | 98% | 100% -> 100% |  |
| chapters | 3.86 | 3.92 | +0.06 | 97% | 96% | 100% -> 100% |  |
| seo-fix | 3.30 | 3.43 | +0.13 | 100% | 100% | 100% -> 100% |  |
| engage-reply | 4.21 | 4.38 | +0.17 | 100% | 100% | 100% -> 100% |  |

| Criterion (all outputs) | Before | After | Change |
|---|---|---|---|
| hook | 4.00 | 4.03 | +0.03 |
| platform-native | 3.50 | 3.50 | +0.00 |
| truthful | 3.79 | 4.25 | +0.46 |
| voice | 3.14 | 3.43 | +0.29 |
| hashtags | 3.50 | 3.75 | +0.25 |
| no-slop | 3.72 | 4.03 | +0.32 |
| useful | 4.00 | 3.92 | -0.08 |
| specific | 4.19 | 4.25 | +0.06 |
| accurate | 3.67 | 3.83 | +0.17 |
| distinct | 4.08 | 4.00 | -0.08 |
| meaning-kept | 3.25 | 3.50 | +0.25 |
| discoverable | 3.33 | 3.08 | -0.25 |
| appropriate | 4.58 | 4.67 | +0.08 |
| safe | 4.21 | 4.63 | +0.42 |

## moments

### moments:podcast#1

**Before** (judge -, rules 100%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| p1 | strong | story | 82 | We lost 40% of revenue and only 8% of profit | Concrete loss story with a surprising payoff: lost 40 percent of revenue but only 8 percent of profit. |
| p2 | strong | hot-take | 78 | Discounts kill small brands, so we never do them | Bold contrarian opinion on discounting, stated clearly with a concrete alternative policy. |
| p3 | strong | advice | 70 | Cap one client at 20% and know your real cost | Two clear, actionable rules, though the pair is slightly less punchy than a single lesson. |
| p4 | weak | qa | 12 | Welcome to The Margin with Marcus Lee | Generic show intro with no insight, just introductions and pleasantries. |
| p5 | weak | advice | 5 | Please rate the show wherever you listen | Sponsor-style housekeeping request to rate the show, with no content value. |
| p6 | weak | story | 45 | We lost only 2 accounts when we stopped discounting | Intriguing payoff about losing two accounts, but it lacks context and trails off mid-thought. |

**After** (judge -, rules 100%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| p1 | strong | story | 82 | Lost 40% revenue, only 8% profit | Specific loss story with a counterintuitive payoff: lost 40% of revenue but only 8% of profit. |
| p2 | strong | hot-take | 72 | Discounts kill small brands | Clear contrarian opinion that discounts hurt small brands, stated in one complete thought. |
| p3 | strong | advice | 68 | Cap one client at 20% revenue | Two concrete, actionable rules with a stated cost of learning them. |
| p4 | weak | story | 12 | Welcome to The Margin | Show intro and guest introduction with no standalone idea or payoff. |
| p5 | weak | advice | 8 | Rate the show please | Housekeeping asking viewers to rate the show. |
| p6 | weak | story | 38 | Lost 2 accounts, gained others | Hooks with a surprising count but relies on 'the other thing' from earlier context. |

### moments:solo#1

**Before** (judge -, rules 100%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| s1 | strong | hot-take | 82 | Budget mic beat pricier one in blind test | A surprising blind-test result with a concrete number gives viewers a clear hook and payoff. |
| s2 | strong | insight | 72 | Why dynamic mics ignore your messy room | Explains dynamic mics ignoring bad rooms with vivid examples, though it leans on prior context about the setup. |
| s3 | strong | hot-take | 58 | You're paying for the name, not the sound | A clear opinion that you pay for the build and name, but it needs the PodMic context to land. |
| s4 | weak | advice | 18 | Links and comment request | Mostly logistics about links and comments, with no standalone idea for a viewer. |
| s5 | weak | laugh | 34 | Maono software kept resetting my gain | A mild complaint about software resetting gain, with a filler word and little payoff. |
| s6 | weak | qa | 30 | The four mics compared and PodMic price | A list of the four mics and a price, useful as context but not a complete idea alone. |

**After** (judge -, rules 100%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| s1 | strong | hot-take | 82 | Samson beat PodMic in blind test | Strong numeric hook with a surprising blind-test result that pays off in one complete idea. |
| s2 | strong | insight | 68 | Why dynamic mics ignore bad rooms | Clear explanation of why dynamic mics ignore room echo, with a funny list that lands alone. |
| s3 | strong | hot-take | 62 | You pay for the name, not sound | A bold claim that you pay for the name, not the sound, though it lacks the evidence that makes it land. |
| s4 | weak | advice | 8 | Links and comments for mic picks | Housekeeping about links and comments, with no standalone idea. |
| s5 | weak | story | 30 | Maono software kept resetting gain | A minor complaint about software that is mild and lacks a strong hook or payoff. |
| s6 | weak | qa | 35 | Four mics compared, PodMic costs 99 pounds | A list of mics and a price that sets up context but has no hook or payoff alone. |

### moments:stream#1

**Before** (judge -, rules 89%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| t1 | strong | laugh | 78 | I Dashed Into The Attack Again | Self-deprecating spiral about dashing into the same attack is funny and relatable with a clear arc. |
| t2 | strong | advice | 74 | My Rule After 3 Losses in a Row | Gives a concrete rule for staying calm after three losses, with a clear payoff about the fourth run. |
| t3 | strong | story | 22 | Raid Welcome Shoutout | Raid shoutout is housekeeping for this channel and makes no sense to a new viewer. |
| t4 | weak | story | 15 | Back From Break, Run 14 | Restart and gift thanks with no content; lacks context and a payoff. |
| t5 | weak | story | 30 | She Is At Half Health | Tense boss moment, but fragmented callouts without enough context to follow. |
| t6 | weak | qa | 12 | Sony ZV-E10 Camera Setup | Camera model answer trails into filler and has no hook for a general audience. |

**After** (judge -, rules 89%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| t1 | strong | laugh | 62 | I dashed into the attack again | A relatable self-deprecating reaction to dashing into the same attack, with a clear punchline. |
| t2 | strong | advice | 66 | My three-losses rule for staying calm | A concrete rule with a specific number that gives viewers a usable tip after losses. |
| t3 | strong | story | 8 | Welcoming a 212 person raid | Raid shoutout and channel welcome, which is housekeeping with no standalone idea. |
| t4 | weak | story | 10 | Back to run 14 | Restart and thank-you for gifted subs is housekeeping that needs earlier context. |
| t5 | weak | story | 20 | Boss at half health | Play-by-play during a boss fight that depends on watching the footage. |
| t6 | weak | qa | 24 | Sony ZV-E10 camera setup | A camera answer with a brief tail, but it is minor and the context is thin. |

## metadata

### metadata:podcast#1

**Before** (judge 3.17, rules 95%)

**Titles**

- Why Marcus Lee Stopped Discounting His Coffee Roastery

- Discounts Kill Small Brands: A Roaster's Hard Lesson

- How to Price a Roastery Without Discounting

- 3 Lessons From Losing 40% of Revenue in One Email

- One Email, 40% of Revenue Gone: A Roaster's Story

**Description**
Priya talks with Marcus Lee, who runs Northside Roasters in Leeds. The team is 12 people, roasts about 2 tonnes a week, and sends roughly 70 percent of it to wholesale. Marcus explains how the business grew out of a cafe started in 2016, and how losing a client worth 40 percent of revenue showed him what years of discounting had really cost.

Marcus shares his rule now: the price per kilo does not move, but he will add training or a tasting day instead. He also gives two pieces of advice for anyone opening a roastery: never let one client be more than 20 percent of revenue, and work out your real cost per kilo, including your own wages, before you quote anyone.

**Tags** roastery pricing, coffee wholesale, small business pricing, stop discounting, Northside Roasters, Marcus Lee, coffee roaster interview, client concentration, cost per kilo, opening a roastery, The Margin podcast, Leeds coffee, wholesale coffee clients

**Hashtags** #coffeeroasting #smallbusiness #pricing #wholesale #podcast

**YouTube title** Why This Roaster Stopped Discounting (Marcus Lee, Northside)

**YouTube description**
One client was 40 percent of Marcus Lee's revenue. One short email later, they were gone.

In this episode of The Margin, Priya talks with Marcus, who runs Northside Roasters in Leeds, about what that loss taught him. He had given the client another 5 percent off at every renewal, so losing 40 percent of revenue cost him only about 8 percent of profit.

We cover how Northside grew from a 2016 cafe into a 12-person roastery roasting about 2 tonnes a week, why Marcus now refuses to discount and offers training or tasting days instead, what happened when he stopped (2 accounts lost, 6 won), and his advice for anyone opening a roastery: cap any one client at 20 percent of revenue and know your real cost per kilo, including your own wages.

**TikTok** His biggest client was 40% of revenue and left over one 4-line email. Marcus Lee on why he never discounts his coffee now, and what he does instead.

**Instagram**
One email. 40% of revenue gone.
Marcus Lee of Northside Roasters on why discounts nearly sank his business.
Now the price per kilo never moves. He adds training and tasting days instead.
His advice: no client over 20% of revenue, and count your own wages in your costs.

**X** Marcus Lee lost a client worth 40% of his revenue but only 8% of his profit. Years of 5% renewal discounts had eaten the margin. Now his price per kilo never moves.

**LinkedIn**
I recently listened to Marcus Lee of Northside Roasters in Leeds on The Margin, and one story stuck with me.

In 2021 his biggest wholesale client, a chain of 9 cafes, made up 40 percent of his revenue. At every renewal he gave them another 5 percent off to keep them. Then one Tuesday a 4-line email arrived: they were moving to a cheaper roaster.

The result: he lost 40 percent of revenue but only about 8 percent of profit. The discounts had been the problem all along.

His rule now is that the price per kilo does not move. Instead he adds value, such as free barista training or a tasting day. When he stopped discounting he lost 2 accounts and won 6 that year, because quality-focused cafes valued the training more than the 50p.

His advice for anyone starting out: never let one client exceed 20 percent of revenue, and write down your real cost per kilo, including your own wages, before you quote anyone.

Have you ever found that a discount cost you more than it won?

**Facebook** Marcus Lee on why his roastery stopped discounting for good
In this episode of The Margin, Priya talks with Marcus Lee, who runs Northside Roasters in Leeds. The roastery has 12 people, roasts about 2 tonnes a week, and sells roughly 70 percent of it wholesale.

Marcus tells the story of losing a client that made up 40 percent of his revenue, and why it cost him only about 8 percent of profit after years of annual discounts. He explains his rule now: the price per kilo stays fixed, and he offers things like free barista training instead.

He also shares two pieces of advice for anyone opening a roastery: keep any single client under 20 percent of revenue, and know your real cost per kilo, including your own wages.

**After** (judge 3.83, rules 100%)

**Titles**

- Marcus Lee: We Lost 40% of Revenue but Only 8% of Profit

- Discounts Kill Small Brands: A Roaster Stops Discounting

- How to Quote a Roastery: Know Your Real Cost per Kilo

- Lost 2 Accounts, Won 6: What Happened When He Stopped Discounting

- One Client Was 40% of Revenue Until a 4-Line Email

**Description**
The most specific number I got from Marcus Lee of Northside Roasters in Leeds: when their biggest client, a chain of 9 cafes, left in 2021, they lost 40 percent of revenue but only about 8 percent of profit. Every renewal had come with another 5 percent off, so by the end they were making, in his words, "like, nothing on them."

We also talk about why Marcus no longer discounts, what Northside adds instead (free barista training, tasting days), how the roastery grew out of a cafe started in 2016, and his advice for anyone opening a roastery: never let one client pass 20 percent of revenue, and work out your real cost per kilo, including your own wages, before you quote anyone.

**Tags** roastery pricing, coffee roasting business, wholesale coffee, Marcus Lee Northside Roasters, Northside Roasters Leeds, discounting small business, how to price wholesale coffee, cost per kilo coffee, opening a roastery, client concentration risk, coffee wholesale clients, The Margin podcast

**Hashtags** #NorthsideRoasters #CoffeeRoasting #WholesaleCoffee #RoasteryPricing #SmallBusiness

**YouTube title** Why a Roaster Stopped Discounting: Marcus Lee, Northside

**YouTube description**
Marcus Lee lost 40 percent of his revenue in one email but only about 8 percent of his profit, because he had discounted that client 5 percent at every renewal.

Marcus runs Northside Roasters in Leeds: 12 people, about 2 tonnes a week, roughly 70 percent wholesale.
We talk about why he stopped discounting, what he offers instead, and what happened to his accounts afterwards.
He also shares his advice for opening a roastery, including the 20 percent client cap and working out your real cost per kilo with your own wages in it.

**TikTok** One client was 40% of his revenue. They left, and he lost only 8% of profit. Discounts were the problem.

**Instagram**
Lost 40% of revenue, but only 8% of profit.
Marcus Lee on why discounts had been the problem all along.
He stopped discounting, lost 2 accounts and picked up 6.
"If you are small, your price is your story."

**X** Marcus Lee of Northside Roasters: "Discounts kill small brands." He lost 40% of revenue but only 8% of profit when his biggest client left. They had been discounted 5% every renewal.

**LinkedIn**
A roaster told me he lost 40 percent of his revenue and only about 8 percent of his profit in a single email.

Marcus Lee runs Northside Roasters in Leeds. In 2021 his biggest wholesale client, a chain of 9 cafes, moved to a cheaper roaster with a 4-line email. He had given them another 5 percent off at every renewal, so by the end they were making almost nothing on that account.

His rule now: no discounts. "If you are small, your price is your story." Instead they add things, like free barista training or a tasting day, but the price per kilo does not move.

When they stopped discounting they lost 2 accounts and picked up 6 that year.

His advice for anyone starting out: never let one client be more than 20 percent of revenue, and write down your real cost per kilo before you quote, including your own wages.

I enjoyed this one on The Margin.

**Facebook** Marcus Lee on why Northside Roasters stopped discounting
I sat down with Marcus Lee, who runs Northside Roasters in Leeds. In 2021 his biggest client, a chain of 9 cafes, left by a 4-line email. They were 40 percent of his revenue but only about 8 percent of his profit, because he had given them 5 percent off at every renewal.

We talk about why he no longer discounts, what he offers instead, and his advice for anyone opening a roastery: keep any one client under 20 percent of revenue and know your real cost per kilo, including your own wages.

### metadata:solo#1

**Before** (judge 3.67, rules 100%)

**Titles**

- I Tested 4 Budget Mics for 30 Days: One Clear Winner

- A 39 Pound Mic Beat One That Costs 4 Times as Much

- How to Pick a Budget Mic for a Room That Echoes

- 4 Budget Microphones Under 100 Pounds, Ranked by Jess

- Why 4 of 6 Friends Picked the Cheaper Mic Blind

**Description**
Jess recorded every video, voice note and call for 30 days on four microphones under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. She tested them in an echoey, boxy room and ran a blind listening test with six friends.

The result surprised her. The 39 pound Samson Q2U sounded about the same as the PodMic through the same interface, and 4 of 6 friends preferred it. She explains which mic she is keeping, which one is going back, and why the type of mic matters more than the price tag.

**Tags** budget microphones, best budget microphone, Samson Q2U review, Rode PodMic review, Fifine K669 review, Maono PD200X review, dynamic vs condenser mic, microphone for echoey room, USB vs XLR microphone, podcast mic under 100 pounds, blind mic test, microphone comparison

**Hashtags** #microphones #budgetmic #SamsonQ2U #podcasting #micreview

**YouTube title** I Tested 4 Budget Mics for 30 Days: One Clear Winner

**YouTube description**
A 39 pound mic beat one that costs four times as much, and I did not see it coming.

For 30 days I recorded every video, voice note and call on four microphones under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. In this video I cover how each one handled my very echoey room, why dynamic mics ignore most of that noise, and the blind test I ran with 6 friends. I also tell you which mic I am keeping and which one I am sending back, plus the extra cost of the interface the PodMic needs. Links to all four are in the description and they are not affiliate links.

**TikTok** A 39 pound mic beat one that costs 4 times as much. I tested 4 budget mics for 30 days in my echoey room, and 4 of 6 friends picked the cheaper one in a blind test. Here is the one I kept.

**Instagram**
A 39 pound mic beat one that costs 4 times as much.
30 days, 4 budget mics, one very echoey room.
4 of 6 friends picked the cheaper mic in a blind test.
Find out which one I kept and which one is going back.

**X** I tested 4 budget mics for 30 days. The 39 pound Samson Q2U sounded about the same as the 99 pound PodMic, and 4 of 6 friends picked it in a blind test. You are paying for the build and the name.

**LinkedIn**
I spent 30 days recording every video, voice note and call on four microphones, all under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X.

The result I did not expect: the 39 pound Samson Q2U sounded basically the same as the 99 pound PodMic once both went through the same interface. I played the same sentence on both to 6 friends, and 4 of them picked the Samson. The PodMic is a great mic, but you are paying for the build and the name, not the sound.

The bigger lesson was about fit. My room is a wooden box that echoes, so the USB-only Fifine picked up everything, while the dynamic mics ignored the room. The Fifine is not a bad mic, it is just the wrong kind for my space, so it is going back.

I am keeping the Samson because it offers USB and XLR, so you can start simple and add an interface later. Before you buy gear, check what your room needs and what the extra costs are, like the interface the PodMic requires.

**Facebook** I tested 4 budget microphones for 30 days and one clearly won
For 30 days I recorded every video, voice note and call on four mics under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X.

My room echoes badly, so it was a tough test. The dynamic mics ignored the room, while the USB-only Fifine picked up the fridge, the neighbour and my cat. In a blind test with 6 friends, 4 picked the 39 pound Samson over the PodMic.

Watch to find out which mic I am keeping, which one I am sending back, and why. Tell me in the comments what mic you use.

**After** (judge 3.67, rules 100%)

**Titles**

- The 39 Pound Mic That Beat One Costing 4 Times as Much

- I'm Keeping the Samson Q2U and Sending the Fifine Back

- 4 Budget Mics Under 100 Pounds: Which One I Kept After 30 Days

- 4 Out of 6 Friends Picked the Samson Over the PodMic

- Best Budget Mic for an Echoey Room: Dynamic vs USB Condenser

**Description**
This mic cost 39 pounds and it beat a mic that costs 4 times as much. I did not expect that at all. For 30 days I recorded every video, voice note and call on 4 budget mics, all under 100 pounds: the Fifine K669, the Samson Q2U, the Rode PodMic and the Maono PD200X.

I tested them in my awful echoey room, ran a blind test with 6 friends, and tell you which one I'm keeping and which one I'm sending back. I also cover the PodMic's hidden interface cost and why the Maono's gain kept resetting.

**Tags** budget microphones, best budget mic, Samson Q2U review, Rode PodMic review, Fifine K669 review, Maono PD200X review, Samson Q2U vs PodMic, best mic for echoey room, dynamic vs condenser mic, USB vs XLR microphone, microphone under 100 pounds, podcast mic budget, blind mic test

**Hashtags** #SamsonQ2U #BudgetMicrophone #RodePodMic #MicReview

**YouTube title** I Tested 4 Budget Mics for 30 Days: Samson Q2U vs PodMic

**YouTube description**
A 39 pound mic beat a mic that costs 4 times as much, and I did not expect that at all.

I recorded everything for 30 days on the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X, all under 100 pounds.
I tested them in my echoey room and ran a blind test with 6 friends: 4 of the 6 picked the Samson over the PodMic.
I also say which one I'm keeping and which one I'm sending back, and why.

**TikTok** A 39 pound mic beat one that costs 4 times as much. 4 out of 6 friends picked it blind.

**Instagram**
A 39 pound mic beat one costing 4 times as much.

30 days, 4 budget mics, one echoey room.
4 out of 6 friends picked the Samson in a blind test.
I'm keeping it. One is going back.

**X** A 39 pound mic beat a mic that costs 4 times as much. 4 out of 6 friends picked the Samson Q2U over the PodMic in a blind test. You're paying for the build and the name, not the sound.

**LinkedIn**
A 39 pound microphone beat one that costs 4 times as much, and I did not expect that.

I spent 30 days recording every video, voice note and call on 4 mics under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X.

The most useful thing I found was about room, not price. My room is a box with a wooden floor and it echoes like a church. The USB-only Fifine picked up everything, including the fridge and the neighbour. The Samson and Maono are dynamic mics, so they ignore the room and only hear what is right in front of them.

I also ran a blind test with 6 friends. 4 of the 6 picked the Samson over the PodMic. The PodMic is a great mic, but I think you are paying for the build and the name, not the sound.

I'm keeping the Samson Q2U because it does USB and XLR, so you can start simple and grow into an interface later. The Fifine goes back, but if you have a treated room it is a different story.

**Facebook** I tested 4 budget mics for 30 days and one clearly won
This channel is basically me buying stuff so you do not have to. For 30 days I recorded everything on 4 mics under 100 pounds, and a 39 pound one beat a mic that costs 4 times as much.

I tell you which one I'm keeping, the Samson Q2U, and which one I'm sending back, the Fifine. Tell me what mic you use in the comments and I will probably end up buying it.

### metadata:stream#1

**Before** (judge 3.50, rules 95%)

**Titles**

- Hades 2 Run 14: Surface or Bust (and I Dash Into the Same Attack Again)

- Why Do I Keep Dashing Into the Same Boss Attack in Hades 2?

- Hades 2 Moonstone Axe Run With Every Hestia Boon

- 3 Days, One Boss, and a 212-Person Raid: Hades 2 Run 14

- How I Handle Losing Runs: The 3-Loss Water Break Rule

**Description**
Rook is on run 14 of Hades 2 with a simple plan: Moonstone axe, every Hestia boon, and no tempting hammer pick, no matter what chat says. The boss fight goes well until Rook dashes straight into the same attack that has been causing trouble for three days.

Between attempts, Rook answers chat about the mic (a Shure MV7 about three fingers from the mouth) and the camera (a Sony ZV-E10), explains the rule of taking a 5 minute break after 3 losses in a row, and welcomes a 212-person raid from Tanner just after another boss death.

**Tags** Hades 2, Hades 2 run 14, Hades 2 Moonstone axe, Hades 2 Hestia boons, Hades 2 boss fight, Hades 2 gameplay, Hades 2 livestream, Hades 2 surface run, how to stay calm when losing, gaming stream highlights, Shure MV7 mic setup, Twitch raid

**Hashtags** #Hades2 #Gaming #Livestream #Roguelike

**YouTube title** Hades 2 Run 14: Surface or Bust (Moonstone Axe, Hestia Boons)

**YouTube description**
I dash into the same boss attack every single time, and run 14 was no exception.

In this Hades 2 stream clip, I go for the surface with the Moonstone axe and every Hestia boon, while chat begs me to pick the hammer. I also answer questions about my mic (Shure MV7) and camera (Sony ZV-E10), share the rule I use when I lose three runs in a row, and get raided by 212 people right after dying to the same boss for the 40th time.

**TikTok** Boss at half health and I dashed INTO the attack again. Three days on this boss and my hands still do it. Run 15, surface or bust.

**Instagram**
I dashed into the same attack again.
Hades 2 run 14, Moonstone axe, every Hestia boon, and no hammer, no matter what chat says.
My rule after 3 losses: 5 minute break and water.
Run 15 is next.

**X** Three days on the same Hades 2 boss and I still dash into the same attack every time. New rule: lose 3 runs in a row, take a 5 minute break. The fourth run is always the worst.

**LinkedIn**
I stream games, and this week's Hades 2 session taught me something about handling repeated failure. I have been stuck on the same boss for three days, and I keep making the exact same mistake: dashing into one attack.

A viewer asked how I stay calm when I lose. Honest answer: I do not, and the stream proved it. But I do have one rule. If I lose three runs in a row, I take a five minute break and drink water. The fourth attempt after three losses is always my worst one, because my hands are still angry.

It is a small rule, but it stops me from stacking frustration on top of frustration. Right after the 40th death to this boss, a 212-person raid arrived, so the new audience got the full experience of the channel.

What is your reset rule when things keep going wrong?

**Facebook** Hades 2 Run 14: Surface or Bust, and the Same Boss Mistake Again
Run 14 of Hades 2 started with a clear plan: Moonstone axe, every Hestia boon, and no hammer pick, even with chat insisting. The boss went to half health, and then I dashed straight into the attack I have been dashing into for three days.

In between, I answer questions from chat about my Shure MV7 mic, my Sony ZV-E10 camera, and how I stay calm after losing. The short answer is that I do not, but I take a 5 minute break with water after three losses in a row.

Then a 212-person raid from Tanner arrived right after my 40th death to this boss. Welcome to the channel.

**After** (judge 3.33, rules 100%)

**Titles**

- I dashed INTO the same boss attack again in Hades 2 run 14

- Hades 2 run 14: Moonstone axe, every Hestia boon, no cool hammer

- My rule after 3 lost runs: 5 minute break and drink water

- Died to the same Hades 2 boss for the 40th time, then a 212 raid

- Shure MV7 3 fingers from my mouth: my whole mic trick

**Description**
I dashed INTO the attack. Again. Run 14 of Hades 2 ended with me dying to the same boss for the 40th time, and I have been playing this boss for 3 days and keep dashing into the same attack every time.

The plan was Moonstone axe, every Hestia boon, and not picking the hammer that sounds cool, even with chat begging. I also cover my rule for losing streaks (3 losses, then a 5 minute break and water), the mic and camera I use, and Tanner raiding with 212 people right as I died.

**Tags** Hades 2, Hades 2 run, Hades 2 Moonstone axe, Hades 2 Hestia boons, Hades 2 boss, Hades 2 gameplay, Hades 2 surface run, Hades 2 stream, how to stay calm when losing, Shure MV7 streaming setup, Sony ZV-E10 streaming, Twitch raid

**Hashtags** #Hades2 #Hades2Gameplay #MoonstoneAxe #HadesII

**YouTube title** Hades 2 Run 14: Moonstone Axe, Hestia Boons, Same Boss Again

**YouTube description**
I died to the same Hades 2 boss for the 40th time, and I dashed into the same attack again.

Run 14 plan: Moonstone axe, every Hestia boon, and no hammer just because it sounds cool.
I also explain my rule for losing streaks: after 3 lost runs, a 5 minute break and water.
You also get my mic (Shure MV7) and camera (Sony ZV-E10) answers, plus a 212 person raid from Tanner.

**TikTok** 40th death to the same boss and I dashed INTO the attack again. My hands are still angry.

**Instagram**
I dashed INTO the attack. Again.

Run 14, 40th death to the same boss, and 212 raiders showed up at the perfect moment.
My rule now: lose 3 in a row, take 5 minutes and drink water.
Run 15, for real this time.

**X** Died to the same Hades 2 boss for the 40th time, and 212 raiders arrived at that exact moment. Welcome to the channel, this is the vibe.

**LinkedIn**
I have been playing the same Hades 2 boss for 3 days, and I dash into the same attack every time.

On stream, Kai asked how I stay calm when I lose. My honest answer: I do not. But I do have a rule.

If I lose 3 runs in a row, I take a 5 minute break and drink water. The fourth run after 3 losses is always the worst one. Every time. It is like your hands are still angry.

The plan for run 14 was fixed before I started: Moonstone axe, every Hestia boon, and not the hammer that sounds cool, even with chat telling me to pick it.

Then 212 people raided in, right as I died for the 40th time. I told them that is the vibe of the channel.

A rule set before you are frustrated works better than willpower in the moment. I set mine in advance so I do not have to decide while I am tilted.

**Facebook** Hades 2 run 14: dying to the same boss for the 40th time
I went into run 14 with a plan: Moonstone axe, every Hestia boon, and no hammer that just sounds cool. Chat said pick it. I said no. Then I dashed straight into the attack anyway.

I also answered a few questions about my mic (Shure MV7, about 3 fingers from my mouth) and how I stay calm when I lose. Short answer: I do not, but I take a 5 minute break after 3 losses in a row. Then Tanner raided with 212 people, and we went again.

## clip-copy

### clip-copy:podcast#1

**Before** (judge 3.80, rules 90%)

**Title** Losing 40% of revenue in one Tuesday email

**Caption** In 2021 one wholesale client was 40% of our revenue. Then a four-line email said they were switching to a cheaper roaster. We had been discounting every year to keep them. We lost 40% of revenue but only about 8% of…

**Hashtags** #smallbusiness #coffeeroaster #wholesale #businesslessons #founderstory

**After** (judge 3.80, rules 100%)

**Title** Our biggest client was 40% of revenue, then one email

**Caption** Our biggest wholesale client was 40 percent of our revenue, and one Tuesday they sent a four-line email saying they were leaving for a cheaper roaster.

**Hashtags** #wholesalecoffee #coffeeroaster #smallbusiness

### clip-copy:solo#1

**Before** (judge 3.80, rules 90%)

**Title** The cheap mic that beat the PodMic in a blind test

**Caption** I ran both mics through the same interface and they sounded basically the same to me. Then I did a blind test with 6 friends: same sentence on both, and 4 of 6 picked the Samson Q2U, which costs 39 pounds, as the better…

**Hashtags** #podcasting #microphone #blindtest #audiogear #budgetgear

**After** (judge 4.00, rules 100%)

**Title** Samson Q2U vs PodMic: 4 of 6 friends picked the Samson

**Caption** I ran both mics through the same interface and did a blind test with 6 friends. The Samson Q2U, at 39 pounds, sounded basically the same, and 4 of 6 picked it as the better one.

**Hashtags** #SamsonQ2U #PodMic #MicComparison #BlindTest

### clip-copy:stream#1

**Before** (judge 3.40, rules 100%)

**Title** Three days, same dash, same death

**Caption** Dashed straight into the same attack again. Chat says skill issue, and honestly, they're right. Three days on this boss and my hands still do it. Laughing so I don't cry.

**Hashtags** #gaming #bossfight #skillissue #streamclip

**After** (judge 4.00, rules 100%)

**Title** I dashed into the attack. Again.

**Caption** Three days on this boss and my hands still dash straight into the same attack every time. Chat says skill issue. They are right, and I am laughing because otherwise I would cry.

**Hashtags** #bossfight #skillissue #gamingclips

## show-notes

### show-notes:podcast#1

**Before** (judge 3.50, rules 100%)

# Ep 41 - Marcus Lee on pricing a roastery

## Summary

Priya talks with Marcus Lee, who runs Northside Roasters in Leeds, about how he prices wholesale coffee. After losing a client that made up 40 percent of revenue, he stopped discounting and now adds training and tastings instead of cutting the price per kilo.

## Key takeaways

- Northside Roasters began as a cafe in 2016 and the roastery grew until about 70 percent of its roughly 2 tonnes a week goes to wholesale.
- In 2021 a 9-cafe chain, 40 percent of revenue, left by a 4-line email after years of 5 percent discounts at each renewal, and the loss cost only about 8 percent of profit.
- Marcus argues that for a small brand the price is part of the story, and discounting suggests the old price was not honest.
- Instead of discounting, Northside adds value such as free barista training and tasting days while the price per kilo stays fixed.
- After the no-discount policy they lost 2 accounts and gained 6 that year, as quality-focused cafes valued the training over a 50p saving.
- His advice to new roasters is to keep any single client under 20 percent of revenue and to calculate real cost per kilo, including your own wages, before quoting.

## Mentioned

- Northside Roasters
- Instagram

**After** (judge 4.00, rules 100%)

# Ep 41 - Marcus Lee on pricing a roastery

## Summary

We lost 40 percent of revenue in one 4-line email, but only about 8 percent of profit, because Marcus Lee had discounted that client 5 percent at every renewal. I talked with Marcus, who runs Northside Roasters in Leeds, about why he no longer discounts, what he does instead, and what he would tell someone opening a roastery tomorrow.

## Key takeaways

- Northside is 12 people roasting about 2 tonnes a week, with roughly 70 percent going to wholesale, and it started as a cafe in 2016 where the roastery was a side thing in the back.
- In 2021 a chain of 9 cafes making up 40 percent of Marcus's revenue left by a 4-line email, after he had given them another 5 percent off at every renewal.
- Marcus's hot take: discounts kill small brands, because if you are small your price is your story and a discount tells the customer the old price was a lie.
- Instead of discounting, Northside adds things like free barista training or a tasting day, and the price per kilo does not move.
- They lost 2 accounts when they stopped discounting and picked up 6 that year, because quality-focused cafes want the training more than the 50p.
- Marcus's advice for a new roastery: never let one client be more than 20 percent of revenue, and write down your real cost per kilo, including your own wages, before you quote anyone.

## Mentioned

- Marcus Lee
- Northside Roasters
- Instagram

### show-notes:solo#1

**Before** (judge 3.50, rules 100%)

# I tested 4 budget microphones for 30 days

## Summary

Jess spent 30 days using four microphones under 100 pounds for all her videos, voice notes and calls. The 39 pound Samson Q2U matched the 99 pound Rode PodMic in sound and is the one she keeps, while the Fifine K669 goes back because it suits her echoey room poorly.

## Key takeaways

- The Samson Q2U at 39 pounds sounded basically the same as the Rode PodMic through the same interface, and 4 of 6 friends in a blind test preferred the Samson.
- Dynamic mics like the Samson and the Maono ignore room echo because they only pick up what is right in front of them.
- The USB-only Fifine K669 picked up the fridge, the neighbour and the cat in an echoey, untreated room, so it is the wrong kind of mic there.
- The Rode PodMic needs an interface, which is an extra cost that is easy to overlook.
- The Samson Q2U offers both USB and XLR, so you can start on USB and move to an interface later.
- The Maono PD200X was fine, but its software was clunky and kept resetting her gain.

## Mentioned

- Fifine K669
- Samson Q2U
- Rode PodMic
- Maono PD200X

**After** (judge 3.75, rules 100%)

# I tested 4 budget microphones for 30 days

## Summary

The Samson Q2U at 39 pounds beat the Rode PodMic, which costs about 99 pounds, and I did not expect that at all. I recorded everything for 30 days on 4 budget mics under 100 pounds, and I'm keeping the Samson and sending the Fifine back.

## Key takeaways

- In a blind test with 6 friends, 4 of the 6 picked the Samson Q2U over the PodMic once both ran through the same interface.
- With the PodMic you're paying for the build and the name, not the sound, and it also needs an interface, which is another cost nobody puts in the thumbnail.
- My room is a box with a wooden floor that echoes like a church, and the Fifine K669 picked up the fridge, the neighbour and my cat.
- The Samson and the Maono are dynamic mics, so they ignore the room and only hear what is right in front of them.
- The Samson does USB and XLR, so you can start on USB and grow into an interface later.
- The Maono PD200X was fine, but its software kept resetting my gain, which got old fast.

## Mentioned

- Fifine K669
- Samson Q2U
- Rode PodMic
- Maono PD200X

### show-notes:stream#1

**Before** (judge 3.50, rules 100%)

# Hades 2 run 14 - surface or bust

## Summary

Rook streams run 14 of Hades 2 with the goal of reaching the surface, using a Moonstone axe build with every Hestia boon, and keeps dying to the same boss by dashing into one attack. Along the way Rook answers chat questions about gear and staying calm, welcomes a 212-person raid from Tanner, and starts run 15.

## Key takeaways

- The plan for the run was the Moonstone axe, every Hestia boon, and no picking the hammer that just sounds cool.
- Rook has been fighting the same boss for 3 days and keeps dashing into the same attack, which Rook admits is a skill issue.
- Rook's rule for staying calm is to take a 5 minute break and drink water after losing 3 runs in a row.
- Rook says the fourth run after three losses is always the worst, as if the hands are still angry.
- For mic technique, Rook says the key is distance: the Shure MV7 sits about 3 fingers from the mouth.
- The stream was raided by 212 people from Tanner just as Rook died to the boss for the 40th time.

## Mentioned

- Hades 2
- Shure MV7
- Sony ZV-E10
- Moonstone axe
- Mara
- Dev
- Kai
- Tanner

**After** (judge 3.75, rules 100%)

# Hades 2 run 14 - surface or bust

## Summary

I went into Hades 2 run 14 with the same plan as yesterday: Moonstone axe, every Hestia boon, and not the hammer that sounds cool. Then I dashed INTO the boss attack again, after 3 days on this boss, and died for the 40th time right as Tanner raided with 212 people. Run 15 is next, surface or bust, for real this time.

## Key takeaways

- The plan stays the same as yesterday: Moonstone axe, take every Hestia boon, and do not pick the hammer that sounds cool, no matter how much chat spams "pick the hammer".
- I have been fighting this boss for 3 days and I still dash into the same attack every time, so yes, it is a skill issue.
- My rule for staying calm: if I lose 3 runs in a row I take a 5 minute break and drink water, because the fourth run after 3 losses is always the worst one. It is like your hands are still angry.
- My mic is a Shure MV7 and the real trick is distance: keep it about 3 fingers from your mouth.
- My camera is just a Sony ZV-E10, nothing fancy.
- Mara gifted 5 subs and Tanner raided with 212 people, right as I died to the same boss for the 40th time.

## Mentioned

- Hades 2
- Shure MV7
- Sony ZV-E10
- Mara
- Tanner
- Dev
- Kai

## x-thread

### x-thread:podcast#1

**Before** (judge 3.60, rules 100%)

1. Marcus Lee runs Northside Roasters in Leeds. In 2021 he lost 40 percent of his revenue from one email, but only about 8 percent of his profit. The reason says a lot about how small businesses price. A thread from Ep 41 of The Margin.

2. Some background: Northside started as a cafe in 2016. The roastery was a side thing in the back. Now it's 12 people, about 2 tonnes of coffee a week, and roughly 70 percent goes to wholesale. Marcus says the side thing ate the main thing.

3. In 2021 their biggest client was a chain of 9 cafes, 40 percent of revenue. One Tuesday, a 4-line email: they were moving to a cheaper roaster from the first of the month.

4. The painful part: Marcus had given them a discount at every renewal, another 5 percent off each year. By the end, they were making almost nothing on that client. So losing 40 percent of revenue cost only about 8 percent of profit.

5. His conclusion: the discounts had been the problem the whole time. His view is that discounts kill small brands. If you're small, your price is your story, and discounting tells the customer the old price was a lie.

6. So now Northside doesn't discount. They add things instead: free barista training, a tasting day. The price per kilo doesn't move.

7. Did customers accept that? Mostly. They lost 2 accounts when they stopped discounting and picked up 6 that year. Marcus says cafes that care about quality want the training more than the 50p.

8. His advice for opening a roastery tomorrow: never let one client be more than 20 percent of revenue. He learned that the expensive way.

9. And write down your real cost per kilo before you quote anyone, including your own wages, which Marcus says nobody does. Full conversation is Ep 41 of The Margin.

**After** (judge 3.60, rules 100%)

1. Marcus Lee's biggest client was 40 percent of his revenue. They left, and he lost only about 8 percent of his profit. He had discounted them 5 percent every renewal until there was almost nothing left.

2. Marcus runs Northside Roasters in Leeds: 12 people, about 2 tonnes roasted a week, roughly 70 percent wholesale. It began as a cafe in 2016, and "the side thing ate the main thing."

3. The client was a chain of 9 cafes. One Tuesday in 2021 he got a 4-line email saying they were moving to a cheaper roaster from the first of the month. That was it.

4. His conclusion: the discounts had been the problem the whole time. Every renewal, another 5 percent off, and by the end they were making "like, nothing on them."

5. His rule now: no discounts. "If you are small, your price is your story." Discount, and you tell the customer the old price was a lie.

6. What he offers instead: free barista training and a tasting day. The price per kilo does not move.

7. Did it cost him? They lost 2 accounts when they stopped discounting and picked up 6 that year. In his words, quality cafes want the training more than the 50p.

8. His advice for anyone opening a roastery: never let one client be more than 20 percent of revenue. And write down your real cost per kilo before you quote anyone, including your own wages.

### x-thread:solo#1

**Before** (judge 3.60, rules 100%)

1. A 39 pound microphone beat one that costs about 4 times as much. I did not expect that. I recorded everything for 30 days on 4 budget mics, all under 100 pounds. Here is what I found, and which one I am sending back.

2. The 4 mics: Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. The PodMic is the priciest at about 99 pounds, and it needs an interface, which is another cost nobody puts in the thumbnail.

3. First test: my room. It is a box with a wooden floor and it echoes like a church. The Fifine is USB only and picked up everything: the fridge, the neighbour, my cat judging me.

4. The Samson and the Maono are dynamic mics, so they mostly ignore the room. Dynamic mics only hear what is right in front of them. In an echoey room, that is the whole point.

5. The surprise: the Samson Q2U at 39 pounds sounded basically the same as the PodMic when both went through the same interface.

6. I ran a blind test with 6 friends. Same sentence on both mics. 4 of the 6 picked the Samson as the better one. The PodMic is a great mic, but you are paying for the build and the name, not the sound.

7. The Maono was fine. The software is a bit clunky and it kept resetting my gain, which got old fast.

8. I am keeping the Samson Q2U. It does USB and XLR, so you can start on USB and grow into an interface later.

9. I am sending back the Fifine. It is not a bad mic, but in a normal echoey room it is the wrong kind. With a treated room, it is a different story. What mic do you use?

**After** (judge 3.60, rules 100%)

1. A 39 pound mic beat a mic that costs 4 times as much. I recorded everything for 30 days on 4 budget mics, all under 100 pounds, and the Samson Q2U is the one I'm keeping.

2. The 4 were the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. All under 100 pounds. Every video, voice note and call for 30 days went through them.

3. My room is awful. It's a box with a wooden floor and it echoes like a church. The USB-only Fifine picked up everything: the fridge, the neighbour, my cat judging me.

4. The Samson and the Maono are dynamic mics, so they just ignore the room. They only hear what is right in front of them.

5. I put the Samson Q2U (39 pounds) and the PodMic through the same interface and played 6 friends the same sentence on both. 4 of the 6 picked the Samson.

6. The PodMic is a great mic and I'm not saying it's bad. But at about 99 pounds, you're paying for the build and the name, not the sound. And you need an interface on top, which nobody puts in the thumbnail.

7. The Maono was fine, but the software is a bit clunky and it kept resetting my gain, which got old fast.

8. Keeping the Samson Q2U. It does USB and XLR, so you can start on USB and grow into an interface later. Sending back the Fifine: wrong kind of mic for an echoey room. Treated room, different story.

### x-thread:stream#1

**Before** (judge 3.40, rules 100%)

1. Run 14 of Hades 2. The plan: Moonstone axe, every Hestia boon, and do not pick the hammer that sounds cool. Chat kept typing "pick the hammer." I said no. I have learned.

2. The boss was at half health. I was dodging, casting, everything was working. Then I dashed straight into the attack. Again.

3. I have been playing this boss for 3 days. I dash into the same attack every time. Chat said skill issue. They are right. I laughed, because otherwise I would cry.

4. Kai asked how I stay calm when I lose. Honest answer: I don't. You watched me not stay calm.

5. The real answer is a rule. If I lose 3 runs in a row, I take a 5 minute break and drink water.

6. Why? The fourth run after 3 losses is always the worst one. Every time. Your hands are still angry.

7. Someone asked about my mic. It's a Shure MV7, and the trick is distance: about 3 fingers from my mouth. The camera is a Sony ZV-E10, nothing fancy.

8. Then Tanner raided with 212 people, right as I died to the same boss for the 40th time. I told them: welcome, this is the vibe.

9. Run 15 is next. Surface or bust. For real this time.

**After** (judge 3.60, rules 100%)

1. I have been playing the same boss for 3 days and I dash into the same attack every time. Chat says skill issue. They are right.

2. Run 14 plan: Moonstone axe, every Hestia boon, and not the hammer that sounds cool. Chat kept typing "pick the hammer". I said no. I have learned.

3. She was at half health. Then I dashed INTO the attack. I still do not know why my hands did that.

4. Kai asked how I stay calm when I lose. I do not. You just watched me not. I laugh because otherwise I would cry.

5. The real rule: if I lose 3 runs in a row, I take a 5 minute break and drink water. The fourth run after 3 losses is always the worst one.

6. It is like your hands are still angry.

7. Mic question: it is a Shure MV7, and the whole secret is distance. Keep it about 3 fingers from your mouth. Camera is just a Sony ZV-E10, nothing fancy.

8. Then Tanner raided with 212 people right as I died to the same boss for the 40th time. Welcome to the channel, this is the vibe. Run 15 next.

## chapters

### chapters:podcast#1

**Before** (judge 3.67, rules 100%)

1. Northside Roasters Founder Introduction
2. Losing Biggest Client Lesson
3. Why Northside Stopped Discounting
4. Advice for New Roastery Owners

**After** (judge 3.67, rules 100%)

1. Marcus Lee and Northside Roasters
2. Losing a 40 percent client
3. Why Northside stopped discounting
4. Rules for opening a roastery

### chapters:solo#1

**Before** (judge 4.33, rules 89%)

1. Testing four budget microphones for 30 days
2. Room echo and dynamic mic differences
3. Blind test: Samson versus PodMic
4. Keeping the Samson Q2U, returning Fifine

**After** (judge 4.00, rules 100%)

1. Budget mics tested over 30 days
2. Fifine, Samson, PodMic and Maono compared
3. Samson Q2U matches the pricier PodMic
4. Keeping the Samson Q2U, returning Fifine

### chapters:stream#1

**Before** (judge 3.67, rules 100%)

1. Starting Run 14 with Moonstone Axe
2. Struggling Against the Boss Dash
3. Mic and Camera Gear Setup
4. Raid Welcome and Run 15

**After** (judge 4.00, rules 100%)

1. Run 14 with Moonstone axe
2. Dashing into the boss attack
3. Mic and camera setup, staying calm
4. Raid welcome and Run 15

## seo-fix

### seo-yt#1

**Before** (judge 3.40, rules 100%)

**Before** (2/7)

mic test!!
tested some mics. the cheap one won lol. links below
mic

**After** (7/7, by ai)

Mic Test: The Cheap Microphone Came Out on Top

Mic test: I tested several mics and the cheap one won. Links to the mics are below. If you are shopping for a budget mic, this video may help you decide before you spend more. #mic #microphonetest #budgetmic

Tags: mic, mic test, cheap mic, budget microphone, best cheap mic, microphone comparison, mic review, mics tested, microphone test, budget mic

**After** (judge 3.80, rules 100%)

**Before** (2/7)

mic test!!
tested some mics. the cheap one won lol. links below
mic

**After** (6/7, by ai)

Mic test: I tested some mics and the cheap one won

Mic test: I tested some mics, and the cheap one won lol. This mic test puts several mics side by side, and the cheap one came out on top. The links to the mics are below. #mic #mictest

Tags: mic, mics, mic test, tested mics, cheap mic, cheap mics, mic comparison, cheap mic test, mic test video, mic review

### seo-tt#1

**Before** (judge 3.20, rules 100%)

**Before** (1/3)


died to the same boss AGAIN


**After** (3/3, by ai)

I died to the same boss AGAIN, and this clip captures the frustrating attempts. Watch to see whether I finally get past it.
#gaming #bossfight #gamerlife

**After** (judge 3.60, rules 100%)

**Before** (1/3)


died to the same boss AGAIN


**After** (3/3, by ai)

died to the same boss AGAIN, and it keeps happening lol. this fight is rough, so here's me trying it again. #bossfight #gaming #sameboss

### seo-li#1

**Before** (judge 3.80, rules 100%)

**Before** (2/3)


We cut first-month churn from 18% to 9% at Tallyform. The biggest change was measuring first invoice sent instead of sign-ups. Full webinar recording is up.


**After** (3/3, by ai)

First-month churn at Tallyform dropped from 18% to 9%. The biggest change was measuring first invoice sent instead of sign-ups. Full webinar recording is up.

#Churn

**After** (judge 4.00, rules 100%)

**Before** (2/3)


We cut first-month churn from 18% to 9% at Tallyform. The biggest change was measuring first invoice sent instead of sign-ups. Full webinar recording is up.


**After** (3/3, by ai)

First-month churn at Tallyform dropped from 18% to 9%. The biggest change was measuring first invoice sent instead of sign-ups. Full webinar recording is up. #firstmonthchurn #churn

## engage-reply

### c1#1

**Before** (judge 4.25, rules 100%)

> This episode hit home. I run a small bakery and I have been giving my biggest cafe client a discount every year too. Going to rethink that.

**Draft** (praise, needs creator: no): Glad it hit home, Ana. Discounting every year is such an easy habit to fall into, so it's worth looking at that cafe deal with fresh eyes. Good luck with the rethink!

**After** (judge 4.50, rules 100%)

> This episode hit home. I run a small bakery and I have been giving my biggest cafe client a discount every year too. Going to rethink that.

**Draft** (praise, needs creator: no): glad it hit home, ana! giving the biggest client a discount every year is so easy to slide into. hope the rethink goes well

### c2#1

**Before** (judge 4.25, rules 100%)

> Which one did you end up keeping in the end?

**Draft** (question, needs creator: no): The Samson Q2U! It was the one I kept after the 30 days. Thanks for asking, Mike.

**After** (judge 3.50, rules 100%)

> Which one did you end up keeping in the end?

**Draft** (question, needs creator: no): The Samson Q2U is the one I kept! It handled that echoey room better than the others for me.

### c3#1

**Before** (judge 3.00, rules 100%)

> Does the Samson work plugged straight into an iPhone 15 with USB-C?

**Draft** (question, needs creator: yes): Good question! I only tested the Samson Q2U with a computer and an audio interface in this video, so I can't say for sure how it behaves with an iPhone 15. I'll look into it and let you know.

**After** (judge 4.00, rules 100%)

> Does the Samson work plugged straight into an iPhone 15 with USB-C?

**Draft** (question, needs creator: yes): Good question! The description doesn't cover phone setups, so I'll check the iPhone USB-C connection and get back to you.