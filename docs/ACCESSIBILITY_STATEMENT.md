# Accessibility statement (draft)

**Status: Owner to publish.** A draft for the public site (for example `/accessibility`, linked from the footer). The owner checks every claim, fills the bracketed parts and publishes it. Engineering notes behind it: `docs/ACCESSIBILITY.md`.

---

## Accessibility at Cue

We want everyone to be able to record, edit, publish and watch with Cue, including people who use a keyboard, a screen reader, magnification, captions or reduced motion.

### Our target

We aim for the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA across the Cue web app: signing up and signing in, Today, the Library and Trash, the editor, Setups, the studio (for hosts, producers and guests, on desktop and phone), Publish, Settings, the recap after a show, and the webinar registration and watch pages.

### What we do

- Every screen works from the keyboard. Focus is always visible. Dialogs keep focus inside while open, close with Escape and return focus to where you were.
- Buttons that show only an icon have names for screen readers. Each page has one main region and a "Skip to content" link.
- In the studio, screen readers hear the moments that matter once: recording started or stopped, on air, someone joined or left, and whether your recording is saved. Clocks do not interrupt.
- Text meets the AA contrast ratios. Our lime green is only ever a background, never text on white.
- If your system asks for reduced motion, or you turn on Settings > Accessibility > Reduce motion, Cue stops its animations and scene transitions in the app. The stream your viewers see is not changed.
- Webinar replays show captions by default when the show was exported with captions.
- Form errors are announced and tied to the field they belong to.
- We test with automated checks (axe-core) on every main screen and with keyboard-only walkthroughs.

### Known limitations

- The editor's timeline trim handles are small (9 px wide) for pointer use. They can be moved with the arrow keys, and fades can be set as numbers in the clip's Sound panel.
- A webinar replay made from the live recording (not an export) has no captions yet.
- We have not yet tested with screen readers on every platform (VoiceOver, NVDA, JAWS, TalkBack). [Owner: update when done.]
- Content that creators upload (videos, images, show packs) is theirs; we give tools for captions and names but cannot check what is uploaded.

### Third-party content

Live streams embedded from other platforms (for example YouTube) follow that platform's player and its accessibility.

### Feedback and help

If something in Cue does not work for you, tell us: [accessibility contact email, owner to fill] or "Chat with support" in the app. We aim to reply within [N] business days. Please tell us the page, what you were trying to do, and the browser and assistive technology you use.

### About this statement

Prepared on [date, owner to fill] and last reviewed on [date]. It is based on our own testing (automated axe-core checks and keyboard walkthroughs). [Owner: say whether an outside audit has been done.]
