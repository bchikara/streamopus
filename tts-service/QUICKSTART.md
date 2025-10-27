# Quick Start Guide - Free AI Voice Generation

## 🚀 Get Started in 5 Minutes

### Step 1: Install Python Dependencies

```bash
cd tts-service
pip install TTS flask flask-cors
```

### Step 2: Run the Service

```bash
python app.py
```

You'll see:
```
 * Running on http://0.0.0.0:5000
```

**Note:** First run downloads AI models (~1-2GB). This takes 5-10 minutes. Subsequent runs are instant!

### Step 3: Test It

Open a new terminal and test:

```bash
# Test with curl
curl -X POST http://localhost:5000/generate \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello, this is a free AI voice!", "voiceId": "jenny"}' \
  --output test.wav

# Play the audio (macOS)
afplay test.wav

# Or (Linux)
aplay test.wav
```

### Step 4: Update Your Backend

Add to `.env`:
```
TTS_SERVICE_URL=http://localhost:5000
```

That's it! You now have free AI voice generation! 🎉

## Available Voices

Try these voices:
- `jenny` - Female, professional
- `mary` - Female, natural
- `male-1` - Male, deep
- `multi-male` - Male, versatile
- `multi-female` - Female, expressive

## Example Requests

### Generate Voice
```bash
curl -X POST http://localhost:5000/generate \
  -H "Content-Type: application/json" \
  -d '{
    "text": "Your text here",
    "voiceId": "jenny",
    "speed": 1.0
  }' \
  --output output.wav
```

### Get Available Voices
```bash
curl http://localhost:5000/voices
```

### Get Voice Preview
```bash
curl http://localhost:5000/preview/jenny --output preview.wav
```

## Deploy to Production

### Option 1: Docker (Recommended)

```bash
# Build
docker build -t tts-service .

# Run
docker run -p 5000:5000 tts-service
```

### Option 2: Railway (Free Hosting!)

1. Create `railway.json`:
```json
{
  "build": {
    "builder": "DOCKERFILE"
  }
}
```

2. Push to GitHub

3. Deploy on Railway:
```bash
railway login
railway init
railway up
```

Free tier includes:
- 500 hours/month
- $5 credit
- Enough for thousands of voice generations!

### Option 3: Render (Also Free!)

1. Connect GitHub repo
2. Select "Web Service"
3. Build command: `pip install -r requirements.txt`
4. Start command: `gunicorn -b 0.0.0.0:$PORT app:app`

Free tier: 750 hours/month

## Costs

**Python Service:**
- ✅ **FREE** - No API costs
- ✅ Hosting: $0-5/month (Railway/Render free tier)
- ✅ Unlimited generations

**vs OpenAI:**
- ❌ $15 per 1M characters
- ❌ Example: 10,000 generations = ~$150

**Your Savings:** $150+ per month! 💰

## Performance

- **Speed:** 2-5 seconds per generation
- **Quality:** Professional-grade
- **Concurrent:** 10-20 requests (2GB RAM)
- **Scalable:** Add more instances as needed

## Next Steps

1. ✅ Run Python service locally
2. ✅ Test with curl
3. ✅ Update backend `.env` with `TTS_SERVICE_URL`
4. ✅ Deploy to Railway/Render
5. ✅ Update frontend to use free voices

## Troubleshooting

**Python not found?**
```bash
# Install Python 3.10+
brew install python@3.10  # macOS
```

**Models downloading slowly?**
- Normal on first run
- Coffee break time! ☕

**Port 5000 already in use?**
```bash
# Change port in app.py or kill existing process
lsof -ti:5000 | xargs kill
```

## Support

Issues? Check:
1. Python version: `python --version` (need 3.10+)
2. Dependencies installed: `pip list | grep TTS`
3. Service running: `curl http://localhost:5000/health`

Need help? Open an issue on GitHub!
