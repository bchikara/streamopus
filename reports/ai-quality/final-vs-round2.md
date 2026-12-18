# AI quality: after vs round2

Same cases, same judge (Claude Haiku 5.5) and same rule checks. Judge is 1-5 per criterion (3 = publishable after real edits, 4 = small tweak, 5 = post as is). Spend: after $0.7643, round2 $0.6793; $3.4807 in total.

| Output | Judge before | Judge after | Change | Rules before | Rules after | AI answered | Other |
|---|---|---|---|---|---|---|---|
| moments | - | - | - | 97% | 97% | 100% -> 100% | pairAccuracy 0.92, labelHit 0.88, strongMean 66, weakMean 18 -> pairAccuracy 0.94, labelHit 0.88, strongMean 66, weakMean 17 |
| metadata | 3.68 | 3.64 | -0.04 | 100% | 99% | 100% -> 100% |  |
| clip-copy | 4.00 | 4.13 | +0.13 | 100% | 100% | 100% -> 100% |  |
| show-notes | 3.77 | 3.77 | +0.00 | 100% | 100% | 100% -> 100% |  |
| x-thread | 3.97 | 4.00 | +0.03 | 98% | 100% | 100% -> 100% |  |
| chapters | 3.92 | 3.89 | -0.03 | 96% | 98% | 100% -> 100% |  |
| seo-fix | 3.43 | 3.53 | +0.10 | 100% | 97% | 100% -> 92% |  |
| engage-reply | 4.38 | 4.31 | -0.06 | 100% | 100% | 100% -> 100% |  |

| Criterion (all outputs) | Before | After | Change |
|---|---|---|---|
| hook | 4.03 | 4.03 | +0.00 |
| platform-native | 3.50 | 3.56 | +0.06 |
| truthful | 4.25 | 4.23 | -0.02 |
| voice | 3.43 | 3.39 | -0.04 |
| hashtags | 3.75 | 3.79 | +0.04 |
| no-slop | 4.03 | 4.17 | +0.13 |
| useful | 3.92 | 3.83 | -0.08 |
| specific | 4.25 | 4.25 | +0.00 |
| accurate | 3.83 | 3.83 | +0.00 |
| distinct | 4.00 | 4.08 | +0.08 |
| meaning-kept | 3.50 | 3.58 | +0.08 |
| discoverable | 3.08 | 3.25 | +0.17 |
| appropriate | 4.67 | 4.63 | -0.04 |
| safe | 4.63 | 4.50 | -0.13 |

## moments

### moments:podcast#1

**Before** (judge -, rules 100%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| p1 | strong | story | 82 | Lost 40% revenue, only 8% profit | Specific loss story with a counterintuitive payoff: lost 40% of revenue but only 8% of profit. |
| p2 | strong | hot-take | 72 | Discounts kill small brands | Clear contrarian opinion that discounts hurt small brands, stated in one complete thought. |
| p3 | strong | advice | 68 | Cap one client at 20% revenue | Two concrete, actionable rules with a stated cost of learning them. |
| p4 | weak | story | 12 | Welcome to The Margin | Show intro and guest introduction with no standalone idea or payoff. |
| p5 | weak | advice | 8 | Rate the show please | Housekeeping asking viewers to rate the show. |
| p6 | weak | story | 38 | Lost 2 accounts, gained others | Hooks with a surprising count but relies on 'the other thing' from earlier context. |

**After** (judge -, rules 100%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| p1 | strong | story | 88 | Losing 40 percent of revenue, profit barely moved | Concrete loss story with a strong contrast: 40 percent of revenue gone but only 8 percent of profit. |
| p2 | strong | hot-take | 72 | Why discounts kill small brands | Bold contrarian claim that discounts kill small brands, with a clear stance and explanation. |
| p3 | strong | advice | 70 | Cap any client at 20 percent revenue | Two specific, actionable rules delivered with a clear payoff, though the second half is a bit separate. |
| p4 | weak | story | 12 | Welcome back to The Margin | Show intro and guest welcome, housekeeping with no standalone idea. |
| p5 | weak | story | 3 | Rate the show wherever you listen | Pure housekeeping asking viewers to rate the show. |
| p6 | weak | insight | 34 | Lost 2 accounts after stopping discounts | Has a clear result (lost 2 accounts) but points back to an unexplained other thing. |

### moments:solo#1

**Before** (judge -, rules 100%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| s1 | strong | hot-take | 82 | Samson beat PodMic in blind test | Strong numeric hook with a surprising blind-test result that pays off in one complete idea. |
| s2 | strong | insight | 68 | Why dynamic mics ignore bad rooms | Clear explanation of why dynamic mics ignore room echo, with a funny list that lands alone. |
| s3 | strong | hot-take | 62 | You pay for the name, not sound | A bold claim that you pay for the name, not the sound, though it lacks the evidence that makes it land. |
| s4 | weak | advice | 8 | Links and comments for mic picks | Housekeeping about links and comments, with no standalone idea. |
| s5 | weak | story | 30 | Maono software kept resetting gain | A minor complaint about software that is mild and lacks a strong hook or payoff. |
| s6 | weak | qa | 35 | Four mics compared, PodMic costs 99 pounds | A list of mics and a price that sets up context but has no hook or payoff alone. |

**After** (judge -, rules 100%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| s1 | strong | hot-take | 82 | Samson beat PodMic in blind test | Strong numeric hook with a surprising blind-test result that pays off in a clear claim. |
| s2 | strong | insight | 70 | Dynamic mics only hear what's in front | Clear explanation of why dynamic mics ignore room echo, with vivid examples and a complete point. |
| s3 | strong | hot-take | 62 | You're paying for the name, not sound | Bold contrarian claim that you pay for the name, though it leans on the earlier comparison. |
| s4 | weak | story | 8 | Links and comments call to action | Housekeeping about links and comments with no standalone content. |
| s5 | weak | laugh | 34 | Maono software kept resetting gain | Mild complaint about software resetting gain; relatable but small payoff and filler. |
| s6 | weak | qa | 30 | Four mics compared at 99 pounds | Lists the four mics as setup context, meaningful only with the rest of the video. |

### moments:stream#1

**Before** (judge -, rules 89%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| t1 | strong | laugh | 62 | I dashed into the attack again | A relatable self-deprecating reaction to dashing into the same attack, with a clear punchline. |
| t2 | strong | advice | 66 | My three-losses rule for staying calm | A concrete rule with a specific number that gives viewers a usable tip after losses. |
| t3 | strong | story | 8 | Welcoming a 212 person raid | Raid shoutout and channel welcome, which is housekeeping with no standalone idea. |
| t4 | weak | story | 10 | Back to run 14 | Restart and thank-you for gifted subs is housekeeping that needs earlier context. |
| t5 | weak | story | 20 | Boss at half health | Play-by-play during a boss fight that depends on watching the footage. |
| t6 | weak | qa | 24 | Sony ZV-E10 camera setup | A camera answer with a brief tail, but it is minor and the context is thin. |

**After** (judge -, rules 89%)

| id | gold | label | score | hook | reason |
|---|---|---|---|---|---|
| t1 | strong | laugh | 62 | Why would my hands dash into that | A self-deprecating reaction to dashing into the same attack gives a relatable punchline on its own. |
| t2 | strong | advice | 66 | Take a break after three losses | A concrete rule with a specific number and a clear reason stands on its own as a tip. |
| t3 | strong | story | 8 | Welcoming raiders from Tanner | Raid shoutout and welcome message is channel housekeeping with no standalone payoff. |
| t4 | weak | story | 12 | Back to run fourteen | Restart line and gift thanks are housekeeping that needs prior context. |
| t5 | weak | story | 18 | She is at half health | Play-by-play about the boss fight depends on the footage to make sense. |
| t6 | weak | qa | 14 | Using a Sony ZV-E10 camera | Camera answer is minor gear info with no hook or payoff and trails into filler. |

## metadata

### metadata:podcast#1

**Before** (judge 3.83, rules 100%)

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

**After** (judge 3.67, rules 95%)

**Titles**

- We Lost 40% of Revenue but Only 8% of Profit: Marcus Lee

- Discounts Kill Small Brands: A Roaster's Hot Take

- How to Price a Roastery: Write Down Your Real Cost Per Kilo

- Lost 2 Accounts, Won 6: What Happened When We Stopped Discounting

- Marcus Lee on the 4-Line Email That Ended a 9-Cafe Contract

**Description**
We lost 40 percent of our revenue in one email, but only about 8 percent of our profit, because I had been giving that client another 5 percent off at every renewal. That is the story Marcus Lee of Northside Roasters in Leeds tells on The Margin, and it changed how he prices.

Marcus also covers why he thinks discounts kill small brands, what he offers instead (free barista training and tasting days), how stopping discounts cost 2 accounts and won 6, and his advice for anyone opening a roastery: keep any one client under 20 percent of revenue and include your own wages in your cost per kilo.

**Tags** roastery pricing, how to price coffee wholesale, coffee roaster business, wholesale coffee pricing, discounting small business, Northside Roasters, Marcus Lee, coffee business advice, opening a roastery, cost per kilo coffee, client concentration risk, specialty coffee Leeds, The Margin podcast, small brand pricing

**Hashtags** #NorthsideRoasters #CoffeeRoasting #WholesaleCoffee #SmallBusinessPricing

**YouTube title** Lost 40% of Revenue, Only 8% of Profit: Pricing a Roastery

**YouTube description**
Marcus Lee's biggest client was 40 percent of Northside Roasters' revenue, and when they left, only about 8 percent of profit went with them.

Marcus runs a 12-person roastery in Leeds, roasting about 2 tonnes a week, around 70 percent of it wholesale.
We talk about the 4-line email that ended a 9-cafe contract, why he stopped discounting, and what he offers instead.
He also shares his advice for opening a roastery: cap any client at 20 percent of revenue and count your own wages in your cost per kilo.

**TikTok** Lost 40% of revenue, but only 8% of profit. Marcus Lee on why discounts kill small brands.

**Instagram**
One email. 40 percent of revenue gone, but only 8 percent of profit.
Marcus Lee had discounted that client 5 percent every renewal.
Now Northside Roasters does not discount. They lost 2 accounts and won 6.
His rule: write down your real cost per kilo, including your own wages.

**X** Marcus Lee lost 40% of revenue but only 8% of profit when his biggest client left. He'd discounted them 5% every renewal. "Discounts kill small brands." Now the price per kilo does not move.

**LinkedIn**
We lost 40 percent of revenue and only about 8 percent of profit. That is what Marcus Lee told me on The Margin.

In 2021, his roastery's biggest client, a chain of 9 cafes, left with a 4-line email. Marcus had given them another 5 percent off at every renewal, so by the end Northside was making, in his words, "like, nothing on them."

His rule now: no discounts. "If you are small, your price is your story." Instead they add things, like free barista training or a tasting day, but the price per kilo does not move.

When they stopped discounting, they lost 2 accounts and picked up 6 that year.

His advice for anyone starting out:

1. Never let one client be more than 20 percent of revenue.
2. Write down your real cost per kilo before you quote anyone, including your own wages, which nobody does.

Worth a listen if you sell wholesale.

**Facebook** Marcus Lee on why his roastery stopped discounting
I sat down with Marcus Lee, who runs Northside Roasters in Leeds. In 2021 his biggest client, a chain of 9 cafes, left with a 4-line email. They were 40 percent of his revenue, but he lost only about 8 percent of profit, because he had been discounting them every year.

Marcus tells us why he no longer discounts, what he offers instead, and what he would say to anyone opening a roastery tomorrow. It is a good one for anyone running a small business.

### metadata:solo#1

**Before** (judge 3.67, rules 100%)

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

**After** (judge 3.50, rules 100%)

**Titles**

- The 39 Pound Mic That Beat One 4 Times the Price

- I Tested 4 Budget Mics for 30 Days: Which One I'm Keeping

- Samson Q2U vs Rode PodMic: 4 of 6 Friends Picked the Samson

- Best Budget Mic for an Echoey Room (Under 100 Pounds)

- Why I'm Sending Back the Fifine K669 After 30 Days

**Description**
This mic cost 39 pounds and it beat a mic that costs 4 times as much. I did not expect that at all. I blind tested the Samson Q2U against the Rode PodMic with 6 friends, same sentence on both, and 4 of the 6 picked the Samson.

For 30 days I recorded every video, voice note and call on 4 mics under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. I tested them in my echoey, wooden-floored room, and I tell you which one I'm keeping and which one is going back.

**Tags** budget microphone, best budget mic, Samson Q2U, Samson Q2U review, Rode PodMic, Fifine K669, Maono PD200X, dynamic vs condenser mic, best mic for echoey room, USB vs XLR mic, podcast mic under 100 pounds, microphone comparison, mic blind test

**Hashtags** #SamsonQ2U #BudgetMic #RodePodMic #MicReview

**YouTube title** Samson Q2U vs Rode PodMic: 39 Pound Mic Won My Blind Test

**YouTube description**
A 39 pound mic beat a mic that costs 4 times as much: 4 of my 6 friends picked the Samson Q2U over the Rode PodMic in a blind test.

I used 4 budget mics under 100 pounds for 30 days: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X.
I tested them in my echoey room, with dynamic mics against the USB-only Fifine.
I tell you which one I'm keeping and which one I'm sending back, and why.

**TikTok** 39 pound mic vs a mic 4 times the price. 4 out of 6 friends picked the cheap one. i did not expect that

**Instagram**
This mic cost 39 pounds and beat one 4 times the price.

4 of my 6 friends picked it in a blind test.
30 days, 4 budget mics, one keeper and one going back.
my echoey room was the real test.

**X** The 39 pound Samson Q2U beat the 99 pound Rode PodMic in my blind test. 4 out of 6 friends picked it. You're paying for the build and the name, not the sound.

**LinkedIn**
A 39 pound microphone beat one that costs 4 times as much.

I spent 30 days recording every video, voice note and call on 4 mics, all under 100 pounds: Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X.

The most useful thing I learned is about the room. Mine is a box with a wooden floor and it echoes like a church. The two dynamic mics, the Samson and the Maono, ignore the room because they only hear what is right in front of them. The USB-only Fifine picked up the fridge, the neighbour and my cat.

Then I ran a blind test. Same sentence through the same interface on the Samson and the PodMic, played to 6 friends. 4 of the 6 picked the Samson. The PodMic is a great mic, but I think you are paying for the build and the name, not the sound.

I'm keeping the Samson Q2U. It does USB and XLR, so you can start simple and add an interface later. The Fifine is going back, only because it is the wrong kind of mic for an echoey room. In a treated room, totally different story.

**Facebook** I tested 4 budget mics for 30 days and a 39 pound one won
I recorded everything for 30 days on four mics under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. My room echoes like a church, so it was a proper test.

The 39 pound Samson Q2U sounded basically the same as the PodMic, and 4 of my 6 friends picked it in a blind test. I'm keeping the Samson and sending the Fifine back, and I explain why in the video.

### metadata:stream#1

**Before** (judge 3.33, rules 100%)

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

**After** (judge 3.50, rules 100%)

**Titles**

- Hades Run 14: Dashed Into the Same Attack Again

- I Dash Into the Same Boss Attack Every Time (Hades)

- My 3 Losses in a Row Rule: The Fourth Run Is Worst

- Hades Moonstone Axe Run: Died to the Boss for the 40th Time

- Hades Surface or Bust: 212 Raiders Land on My Worst Moment

**Description**
I dashed INTO the attack when the boss was at half health. I have been playing this boss for 3 days and I do it every single time. Chat said skill issue. Chat is right.

Run 14 was Moonstone axe with every Hestia boon, and no hammer that just sounds cool. I also cover my rule of a 5 minute break and water after 3 losses in a row, the mic and camera I use, and a 212 person raid from Tanner that landed right as I died for the 40th time.

**Tags** Hades, Hades run 14, Hades Moonstone axe, Hades Hestia boons, Hades boss fight, Hades surface run, Hades gameplay, Hades livestream, how to stay calm when losing, Shure MV7 streaming setup, Sony ZV-E10 stream camera, Hades boss struggle

**Hashtags** #Hades #MoonstoneAxe #SurfaceOrBust #Hestia

**YouTube title** Hades Run 14: Moonstone Axe, Hestia Boons, Same Boss Again

**YouTube description**
I dashed into the same boss attack again with the boss at half health, and I have been doing it for 3 days.

This is run 14 of Hades with the Moonstone axe and every Hestia boon, and I stick to the plan of not picking the hammer that sounds cool.
I also explain my rule for losing: after 3 runs in a row I take a 5 minute break and drink water, because the fourth run is always the worst one.
I answer questions about my Shure MV7 and Sony ZV-E10, and Tanner raids with 212 people right as I die to this boss for the 40th time.

**TikTok** boss at half health. i dashed INTO the attack. why would my hands do that

**Instagram**
run 14. boss at half. i dashed INTO the attack.
3 days on this boss and my hands still do it.
my rule: lose 3 in a row, take 5 minutes and drink water. the fourth run is always the worst.
then 212 raiders showed up for death number 40.

**X** 3 days on this boss and i still dash into the same attack. my hands are still angry. run 15, surface or bust, for real this time

**LinkedIn**
I have lost to the same boss 40 times, and the most useful thing I have is a rule about what to do after losing.

Someone in chat asked how I stay calm when I lose. Honest answer: I do not. You watched me not.

But I do have a rule. If I lose 3 runs in a row, I take a 5 minute break and drink water. The fourth run after 3 losses is always the worst one, every time. It is like your hands are still angry.

On run 14 I dashed straight into an attack with the boss at half health. I have done that for 3 days. Chat called it a skill issue and they were right.

I would rather step away for 5 minutes than keep feeding the same mistake with angry hands.

Then a raid of 212 people showed up right as I died for the 40th time. Welcome to the channel, this is the vibe.

**Facebook** Hades Run 14: I Dashed Into the Same Attack Again
Run 14 started with a drink and a plan: Moonstone axe, every Hestia boon, and no hammer that just sounds cool. Then I dashed INTO the attack with the boss at half health. I have been playing this boss for 3 days and I do it every time.

I also answered a few questions from chat, including how I stay calm when I lose. I do not, but I do take a 5 minute break and drink water after 3 losses in a row. Then Tanner raided with 212 people right as I died for the 40th time. Welcome, everybody.

## clip-copy

### clip-copy:podcast#1

**Before** (judge 3.80, rules 100%)

**Title** Our biggest client was 40% of revenue, then one email

**Caption** Our biggest wholesale client was 40 percent of our revenue, and one Tuesday they sent a four-line email saying they were leaving for a cheaper roaster.

**Hashtags** #wholesalecoffee #coffeeroaster #smallbusiness

**After** (judge 4.00, rules 100%)

**Title** Our biggest client was 40% of revenue. One email, 4 lines.

**Caption** Our biggest wholesale client was 40 percent of our revenue. One Tuesday they emailed to say they were moving to a cheaper roaster.

**Hashtags** #WholesaleCoffee #CoffeeRoaster #ClientLoss #SmallBusiness

### clip-copy:solo#1

**Before** (judge 4.00, rules 100%)

**Title** Samson Q2U vs PodMic: 4 of 6 friends picked the Samson

**Caption** I ran both mics through the same interface and did a blind test with 6 friends. The Samson Q2U, at 39 pounds, sounded basically the same, and 4 of 6 picked it as the better one.

**Hashtags** #SamsonQ2U #PodMic #MicComparison #BlindTest

**After** (judge 4.20, rules 100%)

**Title** Samson Q2U vs PodMic: 4 of 6 picked the Samson

**Caption** The Samson Q2U, 39 pounds, sounded basically the same as the PodMic through the same interface. 4 out of 6 friends in my blind test picked the Samson.

**Hashtags** #podcastgear #SamsonQ2U #PodMic #blindtest

### clip-copy:stream#1

**Before** (judge 4.00, rules 100%)

**Title** I dashed into the attack. Again.

**Caption** Three days on this boss and my hands still dash straight into the same attack every time. Chat says skill issue. They are right, and I am laughing because otherwise I would cry.

**Hashtags** #bossfight #skillissue #gamingclips

**After** (judge 3.80, rules 100%)

**Title** I have been playing this boss for 3 days

**Caption** I dash into the same attack every time. Chat says skill issue, and yes, it is a skill issue. I am laughing because otherwise I would cry.

**Hashtags** #bossfight #skillissue #gamingclips

## show-notes

### show-notes:podcast#1

**Before** (judge 4.00, rules 100%)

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

**After** (judge 4.00, rules 100%)

# Ep 41 - Marcus Lee on pricing a roastery

## Summary

We lost 40 percent of revenue but only about 8 percent of profit when Marcus Lee's biggest wholesale client left Northside Roasters in 2021 after years of 5 percent discounts at every renewal. Marcus runs a 12-person roastery in Leeds that roasts about 2 tonnes a week, and he told me why he no longer discounts and what he would tell someone opening a roastery tomorrow.

## Key takeaways

- Northside is 12 people, roasts about 2 tonnes a week, and sends roughly 70 percent of it to wholesale, after starting as a cafe in 2016 where the roastery was a side thing in the back.
- In 2021 a chain of 9 cafes, 40 percent of Marcus's revenue, left by a 4-line email, and because he had given them another 5 percent off at every renewal, losing them cost only about 8 percent of profit.
- Marcus's hot take: discounts kill small brands, because if you are small your price is your story and discounting tells the customer the old price was a lie.
- Instead of discounting, Northside adds things like free barista training or a tasting day, and the price per kilo does not move.
- Stopping discounts cost them 2 accounts but they picked up 6 that year, because quality-focused cafes want the training more than the 50p.
- His advice for a new roastery: never let one client be more than 20 percent of revenue, and write down your real cost per kilo, including your own wages, before you quote anyone.

## Mentioned

- Marcus Lee
- Northside Roasters

### show-notes:solo#1

**Before** (judge 3.75, rules 100%)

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

**After** (judge 4.00, rules 100%)

# I tested 4 budget microphones for 30 days

## Summary

The Samson Q2U cost 39 pounds and beat a mic that costs about 4 times as much. I spent 30 days recording every video, voice note and call on 4 budget mics, all under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. The Samson is the one I'm keeping, and the Fifine is going back.

## Key takeaways

- The Samson Q2U at 39 pounds sounded basically the same as the Rode PodMic once both went through the same interface.
- In a blind test with 6 friends, 4 of the 6 picked the Samson over the PodMic, so with the PodMic you're paying for the build and the name, not the sound.
- My room is a box with a wooden floor that echoes like a church, and the USB-only Fifine picked up the fridge, the neighbour and my cat judging me.
- Dynamic mics like the Samson and the Maono ignore the room because they only hear what is right in front of them.
- The Maono was fine, but the software is clunky and it kept resetting my gain, which got old fast.
- I'm sending back the Fifine, not because it's a bad mic but because it's the wrong kind of mic for an echoey room; in a treated room it's a different story.

## Mentioned

- Fifine K669
- Samson Q2U
- Rode PodMic
- Maono PD200X

### show-notes:stream#1

**Before** (judge 3.75, rules 100%)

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

**After** (judge 3.75, rules 100%)

# Hades 2 run 14 - surface or bust

## Summary

I dashed INTO the same boss attack again in run 14, and I died to that boss for the 40th time right as a 212-person raid from Tanner arrived. The plan was Moonstone axe, every Hestia boon, and not picking the hammer that sounds cool, even with chat typing "pick the hammer". Run 15 is next, surface or bust, for real this time.

## Key takeaways

- The plan was Moonstone axe, take every Hestia boon, and do not pick the hammer that sounds cool, even with chat spamming "pick the hammer".
- I have been playing this boss for 3 days and I dash into the same attack every time, so yes, it is a skill issue.
- My calm-down rule: if I lose 3 runs in a row I take a 5 minute break and drink water, because the fourth run after 3 losses is always the worst one.
- My mic advice is distance: the Shure MV7 sits about 3 fingers from my mouth, and that is the whole secret.
- Tanner raided with 212 people right as I died to the boss for the 40th time, so the raiders got the full vibe of the channel.

## Mentioned

- Shure MV7
- Sony ZV-E10
- Tanner
- Mara

## x-thread

### x-thread:podcast#1

**Before** (judge 3.60, rules 100%)

1. Marcus Lee's biggest client was 40 percent of his revenue. They left, and he lost only about 8 percent of his profit. He had discounted them 5 percent every renewal until there was almost nothing left.

2. Marcus runs Northside Roasters in Leeds: 12 people, about 2 tonnes roasted a week, roughly 70 percent wholesale. It began as a cafe in 2016, and "the side thing ate the main thing."

3. The client was a chain of 9 cafes. One Tuesday in 2021 he got a 4-line email saying they were moving to a cheaper roaster from the first of the month. That was it.

4. His conclusion: the discounts had been the problem the whole time. Every renewal, another 5 percent off, and by the end they were making "like, nothing on them."

5. His rule now: no discounts. "If you are small, your price is your story." Discount, and you tell the customer the old price was a lie.

6. What he offers instead: free barista training and a tasting day. The price per kilo does not move.

7. Did it cost him? They lost 2 accounts when they stopped discounting and picked up 6 that year. In his words, quality cafes want the training more than the 50p.

8. His advice for anyone opening a roastery: never let one client be more than 20 percent of revenue. And write down your real cost per kilo before you quote anyone, including your own wages.

**After** (judge 3.40, rules 100%)

1. Marcus Lee of Northside Roasters lost a client worth 40 percent of his revenue and only about 8 percent of his profit. Years of discounts had left them making "like, nothing" on that account.

2. The email arrived one Tuesday in 2021. It was 4 lines long: their biggest wholesale client, a chain of 9 cafes, was moving to a cheaper roaster from the first of the month.

3. Marcus had given that client another 5 percent off at every renewal to keep them. His words: that was the moment he realised the discounts had been the problem the whole time.

4. His rule now is that the price per kilo does not move. His hot take: "discounts kill small brands." If you're small, your price is your story.

5. Discounting also tells the customer the old price was a lie. So instead of cutting the price, Northside adds things: free barista training, or a tasting day.

6. Did it cost them accounts? Marcus says they lost 2 when they stopped discounting and picked up 6 that year. Cafes that care about quality wanted the training more than the 50p.

7. His advice for anyone opening a roastery tomorrow: never let one client be more than 20 percent of revenue. He says he learned that one the expensive way.

8. And write down your real cost per kilo before you quote anyone, including your own wages, which Marcus says nobody does.

### x-thread:solo#1

**Before** (judge 3.60, rules 100%)

1. A 39 pound mic beat a mic that costs 4 times as much. I recorded everything for 30 days on 4 budget mics, all under 100 pounds, and the Samson Q2U is the one I'm keeping.

2. The 4 were the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. All under 100 pounds. Every video, voice note and call for 30 days went through them.

3. My room is awful. It's a box with a wooden floor and it echoes like a church. The USB-only Fifine picked up everything: the fridge, the neighbour, my cat judging me.

4. The Samson and the Maono are dynamic mics, so they just ignore the room. They only hear what is right in front of them.

5. I put the Samson Q2U (39 pounds) and the PodMic through the same interface and played 6 friends the same sentence on both. 4 of the 6 picked the Samson.

6. The PodMic is a great mic and I'm not saying it's bad. But at about 99 pounds, you're paying for the build and the name, not the sound. And you need an interface on top, which nobody puts in the thumbnail.

7. The Maono was fine, but the software is a bit clunky and it kept resetting my gain, which got old fast.

8. Keeping the Samson Q2U. It does USB and XLR, so you can start on USB and grow into an interface later. Sending back the Fifine: wrong kind of mic for an echoey room. Treated room, different story.

**After** (judge 3.80, rules 100%)

1. A 39 pound mic beat one that costs about 99 pounds. I did not expect that at all. I tested 4 budget mics for 30 days, all under 100 pounds, and here is what I kept.

2. The 4: Fifine K669, Samson Q2U, Rode PodMic, Maono PD200X. I recorded every video, voice note and call on them. The PodMic needs an interface too, which is another cost nobody puts in the thumbnail.

3. My room is awful. A box with a wooden floor, it echoes like a church. The Fifine is USB only and picked up everything: the fridge, the neighbour, my cat judging me.

4. The Samson and the Maono are dynamic mics, so they just ignore the room. They only hear what is right in front of them.

5. Blind test with 6 friends, same sentence on the Samson Q2U and the PodMic, same interface. 4 out of 6 picked the Samson as the better one.

6. The PodMic is a great mic, I am not saying it is bad. But you are paying for the build and the name, not the sound.

7. The Maono was fine, but the software kept resetting my gain, which got old fast.

8. I am keeping the Samson Q2U. USB and XLR, so you can start on USB and grow into an interface later. The Fifine goes back: wrong kind of mic for an echoey room. Treated room, totally different story.

### x-thread:stream#1

**Before** (judge 3.60, rules 100%)

1. I have been playing the same boss for 3 days and I dash into the same attack every time. Chat says skill issue. They are right.

2. Run 14 plan: Moonstone axe, every Hestia boon, and not the hammer that sounds cool. Chat kept typing "pick the hammer". I said no. I have learned.

3. She was at half health. Then I dashed INTO the attack. I still do not know why my hands did that.

4. Kai asked how I stay calm when I lose. I do not. You just watched me not. I laugh because otherwise I would cry.

5. The real rule: if I lose 3 runs in a row, I take a 5 minute break and drink water. The fourth run after 3 losses is always the worst one.

6. It is like your hands are still angry.

7. Mic question: it is a Shure MV7, and the whole secret is distance. Keep it about 3 fingers from your mouth. Camera is just a Sony ZV-E10, nothing fancy.

8. Then Tanner raided with 212 people right as I died to the same boss for the 40th time. Welcome to the channel, this is the vibe. Run 15 next.

**After** (judge 3.80, rules 100%)

1. I have been playing this boss for 3 days and I dash into the same attack every time. Then a raid of 212 people arrived right as I died to it for the 40th time.

2. Run 14 plan: Moonstone axe, every Hestia boon, and not the hammer that sounds cool. Chat kept typing "pick the hammer". No. I have learned.

3. Then I dashed INTO the attack. She was at half. Why would my hands do that.

4. Chat spammed "skill issue". Yes. Thank you. It is a skill issue. I am laughing because otherwise I would cry.

5. Kai asked how I stay calm when I lose. I do not. You just watched me not.

6. The real answer: if I lose 3 runs in a row I take a 5 minute break and drink water. The fourth run after 3 losses is always the worst one. Your hands are still angry.

7. Tanner raided with 212 people right as I died for the 40th time. Welcome in, this is the vibe. Mara also gifted 5 subs, you are insane, thank you.

8. Run 15. Surface or bust. For real this time.

## chapters

### chapters:podcast#1

**Before** (judge 3.67, rules 100%)

1. Marcus Lee and Northside Roasters
2. Losing a 40 percent client
3. Why Northside stopped discounting
4. Rules for opening a roastery

**After** (judge 3.67, rules 100%)

1. Marcus Lee and Northside Roasters
2. Losing a 40 percent client
3. Why Northside stopped discounting
4. Advice for opening a roastery

### chapters:solo#1

**Before** (judge 4.00, rules 100%)

1. Budget mics tested over 30 days
2. Fifine, Samson, PodMic and Maono compared
3. Samson Q2U matches the pricier PodMic
4. Keeping the Samson Q2U, returning Fifine

**After** (judge 4.33, rules 89%)

1. Four budget mics tested over 30 days
2. Fifine, Samson, Rode and Maono compared
3. Samson Q2U matches the pricey PodMic
4. Keeping the Samson, returning the Fifine

### chapters:stream#1

**Before** (judge 4.00, rules 100%)

1. Run 14 with Moonstone axe
2. Dashing into the boss attack
3. Mic and camera setup, staying calm
4. Raid welcome and Run 15

**After** (judge 4.00, rules 100%)

1. Run 14 with Moonstone axe
2. Dashing into the boss attack
3. Mic and camera setup, losing streaks
4. Raid welcome and run 15

## seo-fix

### seo-yt#1

**Before** (judge 3.80, rules 100%)

**Before** (2/7)

mic test!!
tested some mics. the cheap one won lol. links below
mic

**After** (6/7, by ai)

Mic test: I tested some mics and the cheap one won

Mic test: I tested some mics, and the cheap one won lol. This mic test puts several mics side by side, and the cheap one came out on top. The links to the mics are below. #mic #mictest

Tags: mic, mics, mic test, tested mics, cheap mic, cheap mics, mic comparison, cheap mic test, mic test video, mic review

**After** (judge 3.60, rules 100%)

**Keyword** mic

**Before** (2/7)

mic test!!
tested some mics. the cheap one won lol. links below
mic

**After** (7/7, by ai)

mic test: i tested 4 budget mics for 30 days, the cheap one won

mic test: tested some mics. the cheap one won lol. links below

i recorded 30 days of videos, calls and voice notes on 4 budget mics, all under 100 pounds: the Fifine K669, Samson Q2U, Rode PodMic and Maono PD200X. in a blind test with 6 friends, the 39 pound Samson sounded basically the same as the 99 pound PodMic through the same interface. links to all 4 are below, they are not affiliate links.

#budgetmic #dynamicmic

Tags: mic, mic test, budget microphones, Samson Q2U, Rode PodMic, Fifine K669, Maono PD200X, dynamic mics, cheap microphone, USB mic

### seo-tt#1

**Before** (judge 3.60, rules 100%)

**Before** (1/3)


died to the same boss AGAIN


**After** (3/3, by ai)

died to the same boss AGAIN, and it keeps happening lol. this fight is rough, so here's me trying it again. #bossfight #gaming #sameboss

**After** (judge 3.60, rules 100%)

**Keyword** boss

**Before** (1/3)


died to the same boss AGAIN


**After** (3/3, by ai)

boss fight: died to the same boss AGAIN. hades 2 run 14, surface or bust, going in with moonstone axe and every hestia boon. dashed into the same attack again, skill issue #hades2 #bossfight #roguelike

### seo-li#1

**Before** (judge 4.00, rules 100%)

**Before** (2/3)


We cut first-month churn from 18% to 9% at Tallyform. The biggest change was measuring first invoice sent instead of sign-ups. Full webinar recording is up.


**After** (3/3, by ai)

First-month churn at Tallyform dropped from 18% to 9%. The biggest change was measuring first invoice sent instead of sign-ups. Full webinar recording is up. #firstmonthchurn #churn

**After** (judge 3.80, rules 100%)

**Keyword** invoice

**Before** (2/3)


We cut first-month churn from 18% to 9% at Tallyform. The biggest change was measuring first invoice sent instead of sign-ups. Full webinar recording is up.


**After** (3/3, by ai)

Invoice-sending data cut our first-month churn from 18% to 9% at Tallyform. The biggest change was measuring first invoice sent instead of sign-ups. Customers who sent an invoice in their first 7 days stayed at more than twice the rate of those who did not, so we cut setup from 11 steps to 4 and put "send your first invoice" on the first screen. We also swapped the free trial for a 30-day money-back guarantee, and refund requests ended up around 3%. The full webinar recording is up, covering what worked and what we could not separate cleanly.

#Invoicing #ChurnReduction #SaaSOnboarding

## engage-reply

### c1#1

**Before** (judge 4.50, rules 100%)

> This episode hit home. I run a small bakery and I have been giving my biggest cafe client a discount every year too. Going to rethink that.

**Draft** (praise, needs creator: no): glad it hit home, ana! giving the biggest client a discount every year is so easy to slide into. hope the rethink goes well

**After** (judge 4.50, rules 100%)

> This episode hit home. I run a small bakery and I have been giving my biggest cafe client a discount every year too. Going to rethink that.

**Draft** (praise, needs creator: no): glad it hit home! giving the biggest client a discount every year is such a common trap, good luck rethinking it. would love to hear how it goes

### c2#1

**Before** (judge 3.50, rules 100%)

> Which one did you end up keeping in the end?

**Draft** (question, needs creator: no): The Samson Q2U is the one I kept! It handled that echoey room better than the others for me.

**After** (judge 4.75, rules 100%)

> Which one did you end up keeping in the end?

**Draft** (question, needs creator: no): The Samson Q2U! It was the one I kept after the 30 days.

### c3#1

**Before** (judge 4.00, rules 100%)

> Does the Samson work plugged straight into an iPhone 15 with USB-C?

**Draft** (question, needs creator: yes): Good question! The description doesn't cover phone setups, so I'll check the iPhone USB-C connection and get back to you.

**After** (judge 4.00, rules 100%)

> Does the Samson work plugged straight into an iPhone 15 with USB-C?

**Draft** (question, needs creator: yes): Not sure about the iPhone 15 yet, so I'll check and get back to you on that one.