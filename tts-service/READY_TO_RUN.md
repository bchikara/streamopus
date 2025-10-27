# ✅ Everything is Ready - Just Run This!

## What Was Fixed

1. ✅ **Port changed** from 5000 to 5001 (macOS AirPlay uses 5000)
2. ✅ **Python 3.11** installed and configured
3. ✅ **Virtual environment** created to avoid dependency conflicts
4. ✅ **All dependencies** installed in clean environment
5. ✅ **Scripts** fixed (line endings, permissions)

## 🚀 How to Run (Easy Mode)

### Terminal 1: Start the Service

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
source venv/bin/activate
python app.py
```

**First Run**: Will download AI models (~1-2GB). Takes 5-10 minutes. Be patient!

You'll see:
```
 * Running on http://0.0.0.0:5001 (Press CTRL+C to quit)
```

### Terminal 2: Test It

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
./test_all_voices.sh
```

This will generate and play all 5 voices!

## Service URL

**Local**: `http://localhost:5001`

Update your backend `.env`:
```bash
echo "TTS_SERVICE_URL=http://localhost:5001" >> /Users/vipul/Desktop/Project/Opus/backend/.env
```

## Available Commands

### Start Service
```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
source venv/bin/activate
python app.py
```

### Test Single Voice
```bash
curl -X POST http://localhost:5001/generate \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello world", "voiceId": "jenny"}' \
  --output test.wav && afplay test.wav
```

### Test All Voices
```bash
./test_all_voices.sh
```

## Available Voices

- `jenny` - Female, professional
- `mary` - Female, natural
- `david` - Male, deep
- `alex` - Male, versatile
- `sarah` - Female, expressive

## Troubleshooting

### Service won't start?
```bash
# Make sure you're in the virtual environment
source venv/bin/activate

# Check if port 5001 is free
lsof -ti:5001 | xargs kill
```

### Models downloading slowly?
- **This is normal on first run!**
- Takes 5-10 minutes to download ~1-2GB of AI models
- Grab a coffee, it only happens once!

### Import errors?
```bash
# Recreate virtual environment
rm -rf venv
python3.11 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

## Files Structure

```
tts-service/
├── app.py                    # Main service (runs on port 5001)
├── venv/                     # Virtual environment (isolated dependencies)
├── requirements.txt          # Python dependencies
├── test_all_voices.sh        # Test script (updated for port 5001)
├── start.sh                  # Start script
└── README.md                 # Full documentation
```

## Next Steps

1. ✅ Start service (first run downloads models - be patient!)
2. ✅ Test voices with `./test_all_voices.sh`
3. ✅ Update backend `.env` with `TTS_SERVICE_URL=http://localhost:5001`
4. ✅ Restart your backend server
5. ✅ Use AI Voice feature in your app - free voices appear first!

## Important Notes

- **First run** takes 5-10 minutes (downloading models)
- **Subsequent runs** start in seconds
- **Service runs on port 5001** (not 5000)
- **Always activate venv** before running: `source venv/bin/activate`

## Cost

**$0** - Completely free!
No API costs, no rate limits, unlimited generations.

---

**Ready to start?**

```bash
cd /Users/vipul/Desktop/Project/Opus/tts-service
source venv/bin/activate
python app.py
```

The service is currently downloading models in the background. Just wait a few minutes! 🎉
