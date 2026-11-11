# Setups 05: themes and templates (Streamlabs as the reference)

Added 2026-11-11 at the owner's request: the landing page already promises layout templates ("build your own grid and save it as a template with your colours and lower thirds") and shows live gameplay going out to many platforms, so the product needs real templates. Streamlabs' theme library is the reference for what a template contains, especially for gamers.

## What a Streamlabs theme is

- A theme bundles matching styles for: **stream screens** (Starting soon, BRB, Stream ending), the **live scene layout**, a **webcam frame**, **label cards**, and widget styles for the **alert box, event list, chat widget and goal widget** ([Streamlabs themes](https://streamlabs.com/cs-cz/themes)). Third-party packs add an animated **stinger** transition and usually a 16:9 webcam frame ([StreamSpell pack example](https://store.streamspell.com/products/six-vibes-stream-package)).
- **Install is one click** ("Select and Install"); overlay themes are added to the user's scene collection, and matching alert and widget themes are offered from the same popup ([Streamlabs themes](https://streamlabs.com/cs-cz/themes), [overlays post](https://streamlabs.com/fr-fr/content-hub/post/streamlabs-desktop-now-offering-stream-overlays-for-your-live-stream)).
- **Widget themes** act as a profile for all alert and widget settings, can be tied to a scene collection, and can be **mixed** (alert box from one theme, chat box from another) ([widget themes](https://streamlabs.com/content-hub/post/widget-themes-and-how-to-use-them)).
- **Weak spots:** recolouring a theme means a hue-shift filter on each source, which does not work on animated stingers ([StreamSpell guide](https://www.streamspell.com/post/how-to-customize-overlay-colors-in-obs-streamlabs), third-party). The full library is part of the paid Ultra plan, a recurring complaint (see 02 and 03). Exports of OBS scene collections leave out media (see 02).

## What this means for Cue

A **template** is a starting kit installed into a setup in one click: a brand (colours, font, name-tag style, webcam frame style), a scene list, and widget styles. Because Cue draws everything itself (S0 renderer), templates are made of **tokens, not baked images**: changing the brand colour recolours every scene, frame, name tag and widget, stingers included. That fixes Streamlabs' hue-shift workaround.

Starter templates by creator type (all free, all recolourable):

| Template | Scenes | Widget styles |
|---|---|---|
| **Gaming** | Starting soon (countdown), Gameplay (screen or game full frame, webcam frame in a corner), Just chatting, BRB, Ending | Alert box, chat box, goal bar, event list, label cards |
| **Podcast / interview** | Starting soon, Conversation (side by side or grid), Screen share, Ending | Lower thirds, featured comment, banner |
| **Webinar / class** | Starting soon, Presenter + slides, Q&A, Ending | Lower thirds, banner and ticker, poll and Q&A card |
| **Church / community** | Starting soon (countdown), Service, Scripture or lyrics, Giving (QR), Ending | Lower thirds, scripture card, giving QR |

Users can mix widget styles from different templates, save their own setup as a template, and later export and import templates with their media (S6).
