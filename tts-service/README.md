# Free AI Voice Generation Service

**100% Free and Open Source** - No API keys required!

Uses Coqui TTS (Mozilla TTS fork) for high-quality text-to-speech generation.

## Features

✅ **Free Forever** - No API costs
✅ **5 Pre-trained Voices** - Male and female options
✅ **Voice Cloning** - Clone any voice with 6-30 seconds of audio
✅ **High Quality** - Professional-grade audio output
✅ **Fast Generation** - 2-5 seconds per request
✅ **No Limits** - Generate unlimited audio

## Setup

### 1. Install Python Dependencies

```bash
cd tts-service
pip install -r requirements.txt
```

**Note:** First install takes 5-10 minutes (downloads AI models ~1-2GB)

### 2. Run the Service

```bash
python app.py
```

Server runs on `http://localhost:5000`

### 3. Test It

```bash
# Health check
curl http://localhost:5000/health

# Get available voices
curl http://localhost:5000/voices

# Generate voice
curl -X POST http://localhost:5000/generate \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello world", "voiceId": "jenny"}' \
  --output test.wav
```

## Available Voices

| Voice ID | Name | Gender | Description |
|----------|------|--------|-------------|
| `jenny` | Jenny | Female | Clear, professional |
| `mary` | Mary | Female | Smooth, natural |
| `male-1` | David | Male | Deep, authoritative |
| `multi-male` | Alex | Male | Versatile |
| `multi-female` | Sarah | Female | Expressive |
| `clone` | Voice Clone | Neutral | Clone any voice! |

## API Endpoints

### GET /voices
Get all available voices

### POST /generate
Generate voice from text

**Request:**
```json
{
  "text": "Your text here",
  "voiceId": "jenny",
  "speed": 1.0
}
```

**Response:** Audio file (WAV)

### GET /preview/:voiceId
Get a preview of a specific voice

### POST /clone
Clone a voice from reference audio

**Request:**
```json
{
  "text": "Text to speak",
  "referenceAudio": "base64_encoded_audio"
}
```

## Production Deployment

### Option 1: Docker

```dockerfile
FROM python:3.10-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app.py .

EXPOSE 5000
CMD ["gunicorn", "-b", "0.0.0.0:5000", "app:app"]
```

```bash
docker build -t tts-service .
docker run -p 5000:5000 tts-service
```

### Option 2: Railway/Render

1. Push to GitHub
2. Connect to Railway/Render
3. Set build command: `pip install -r requirements.txt`
4. Set start command: `gunicorn -b 0.0.0.0:$PORT app:app`

## System Requirements

- **RAM:** 2GB minimum, 4GB recommended
- **Storage:** 2-3GB for models
- **CPU:** Any modern CPU (GPU optional for faster generation)

## Performance

- **Generation Time:** 2-5 seconds per request
- **Concurrent Requests:** 10-20 (depends on RAM)
- **Cache:** Generated audio is cached automatically

## Integration with Your Backend

See `backend/src/services/freeTTSService.ts` for Node.js integration.

## Troubleshooting

**Models downloading slowly?**
- First run downloads ~1-2GB of models
- Subsequent runs are instant

**Out of memory?**
- Reduce concurrent requests
- Use smaller models
- Add more RAM

**Want more voices?**
- Check [Coqui TTS models](https://github.com/coqui-ai/TTS#released-models)
- Add to `VOICE_MODELS` in `app.py`
