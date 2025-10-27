# How to Test Free AI Voices

## You Have Python 3.12 - We Need 3.11

Good news! Python 3.11 is already installed on your Mac.

The issue: Coqui TTS requires Python 3.9-3.11, you have 3.12 as default.

The solution: Use `python3.11` instead of `python3`

## Quick Start (3 Commands)

### 1. Install Dependencies (one time only)

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
python3.11 -m pip install -r requirements.txt
```

This takes 5-10 minutes (downloads AI models). Get coffee!

### 2. Start the Service

```bash
./start.sh
```

You'll see:
```
🎙️  Starting Free AI Voice Service
✅ Using Python 3.11
🚀 Starting service on http://0.0.0.0:5000
```

### 3. Test All Voices (in new terminal)

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
./test_all_voices.sh
```

This will:
- Generate audio for all 5 voices
- Play each one automatically
- Save .wav files you can replay

## What You'll Hear

1. **Jenny** (Female) - "Hello, this is a test of my voice..."
2. **Mary** (Female) - "Hello, this is a test of my voice..."
3. **David** (Male) - "Hello, this is a test of my voice..."
4. **Alex** (Male) - "Hello, this is a test of my voice..."
5. **Sarah** (Female) - "Hello, this is a test of my voice..."

## Manual Test (Single Voice)

```bash
# Generate Jenny's voice
curl -X POST http://localhost:5000/generate \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello, I am Jenny!", "voiceId": "jenny"}' \
  --output jenny.wav

# Play it
afplay jenny.wav
```

## Troubleshooting

### If installation fails
```bash
# Make sure you're using Python 3.11
python3.11 --version
# Should show: Python 3.11.14

# Try installing again
python3.11 -m pip install --upgrade pip
python3.11 -m pip install -r requirements.txt
```

### If port 5000 is busy
```bash
# Kill what's using it
lsof -ti:5000 | xargs kill

# Or use a different port in app.py
# Change: app.run(host='0.0.0.0', port=5000)
# To:     app.run(host='0.0.0.0', port=8000)
```

### If models won't download
```bash
# Check internet connection
ping google.com

# The models are ~1-2GB, be patient
# You'll see progress bars
```

## After Testing

Once you confirm the voices work:

### Option 1: Use in Your App

1. Add to `backend/.env`:
   ```env
   TTS_SERVICE_URL=http://localhost:5000
   ```

2. Restart backend:
   ```bash
   cd /Users/vipul/Desktop/Project/Opus/backend
   npm run dev
   ```

3. Open your app and use AI Voice feature - free voices will appear first!

### Option 2: Deploy to Production

See `FREE_AI_VOICE_SETUP.md` for Railway/Render deployment (both free!)

## Quick Commands Reference

```bash
# Install (one time)
python3.11 -m pip install -r requirements.txt

# Start service
./start.sh

# Test all voices
./test_all_voices.sh

# Stop service
Ctrl+C

# Test single voice
curl -X POST http://localhost:5000/generate \
  -H "Content-Type: application/json" \
  -d '{"text": "Your text here", "voiceId": "jenny"}' \
  --output test.wav && afplay test.wav
```

## Available Voice IDs

- `jenny` - Female, professional
- `mary` - Female, natural
- `david` - Male, deep
- `alex` - Male, versatile
- `sarah` - Female, expressive

## Next Steps

1. ✅ Install dependencies
2. ✅ Start service
3. ✅ Test voices
4. ✅ Integrate with your app
5. ✅ Deploy to production (optional)

**Ready?** Run:

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
python3.11 -m pip install -r requirements.txt
```

Then open a new terminal and run:

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
./start.sh
```

Then in another new terminal:

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
./test_all_voices.sh
```

You'll hear all 5 free AI voices! 🎉
