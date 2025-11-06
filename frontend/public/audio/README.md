# Preset Audio Files for Streaming

This directory contains preset audio files used in the Media sidebar. Place your audio files here with the exact filenames specified below.

## Required Audio Files (12 tracks)

You can download free streaming sound effects from these sources:

### Recommended Sources:
- **Freesound** - https://freesound.org/ (Free, Creative Commons)
- **Zapsplat** - https://www.zapsplat.com/ (Free with attribution)
- **Mixkit** - https://mixkit.co/free-sound-effects/ (Free, no attribution)
- **Pixabay** - https://pixabay.com/sound-effects/ (Free, no attribution)

### Files Needed:

1. **applause.mp3** - Applause/clapping sound effect
2. **drum-roll.mp3** - Drum roll for suspense/announcements
3. **cheering.mp3** - Crowd cheering sound
4. **laughing.mp3** - Laugh track or laughter sound
5. **success.mp3** - Success chime or achievement sound
6. **notification.mp3** - Notification ping or alert
7. **transition-1.mp3** - Swoosh or transition sound effect
8. **transition-2.mp3** - Another transition/swoosh sound
9. **intro-music.mp3** - Short intro music (10-30 seconds)
10. **outro-music.mp3** - Short outro music (10-30 seconds)
11. **background-beat.mp3** - Background music loop
12. **countdown.mp3** - Countdown sound effect (3-2-1)

## Quick Download Commands

If you have `wget` or `curl`, you can download sample files from free sources:

```bash
cd /Users/vipul/Desktop/Project/Opus/frontend/public/audio

# Example downloads from Mixkit (replace with actual URLs)
# These are placeholder commands - replace URLs with actual free sound effect URLs

wget https://example.com/applause.mp3
wget https://example.com/drum-roll.mp3
# ... etc
```

## Manual Download Steps:

1. Visit one of the recommended sources above
2. Search for each sound effect type
3. Download as MP3 format (or convert using an online tool)
4. Rename to match the exact filename from the list
5. Place in this directory

## Testing

After placing the files, open the Media sidebar in your application and you should see all 12 preset audio tracks available for use.

## Notes:

- All files should be in MP3 format for best browser compatibility
- Keep file sizes under 5MB each for optimal performance
- Audio is lazy-loaded only when selected (no performance impact until played)
- Preset audio cannot be deleted by users (only uploaded audio can be deleted)
