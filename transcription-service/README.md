# 🎤 Whisper Transcription Service

Audio transcription service using OpenAI's Whisper model for the Opus video editing platform.

## Features

- 🎯 **Word-level timestamps** for perfect caption synchronization
- 🌍 **Multi-language support** (99+ languages)
- 🔓 **100% Free** - runs locally, no API costs
- ⚡ **Fast processing** with small model
- 📊 **Confidence scores** for each word

## Installation

### Prerequisites
- Python 3.8 or higher
- ffmpeg (required by Whisper)

### Setup

1. **Create virtual environment:**
```bash
python3 -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
```

2. **Install dependencies:**
```bash
pip install -r requirements.txt
```

Note: First run will download the Whisper "small" model (~244 MB)

### Running the Service

```bash
python app.py
```

Service will start on `http://localhost:5002`

## API Endpoints

### POST /transcribe
Transcribe an audio file

**Request:**
```json
{
  "audio_path": "/absolute/path/to/audio.mp3",
  "language": "en"  // optional, defaults to auto-detect
}
```

**Response:**
```json
{
  "success": true,
  "transcript": {
    "language": "en",
    "words": [
      {
        "start": 0.0,
        "end": 0.5,
        "text": "Hello",
        "confidence": 0.95
      },
      {
        "start": 0.5,
        "end": 1.2,
        "text": "world",
        "confidence": 0.98
      }
    ],
    "fullText": "Hello world",
    "duration": 1.2
  }
}
```

### GET /health
Health check endpoint

**Response:**
```json
{
  "status": "healthy",
  "service": "transcription",
  "model": "whisper-small"
}
```

### GET /models
List available Whisper models

**Response:**
```json
{
  "current_model": "small",
  "available_models": [...]
}
```

## Whisper Models

| Model  | Size   | Speed      | Accuracy | Recommended |
|--------|--------|------------|----------|-------------|
| tiny   | 39 MB  | Fastest    | Lowest   |             |
| base   | 74 MB  | Very Fast  | Low      |             |
| small  | 244 MB | Fast       | Medium   | ✅ Default  |
| medium | 769 MB | Medium     | High     |             |
| large  | 1.5 GB | Slow       | Highest  |             |

## Supported Audio Formats

- MP3
- WAV
- M4A
- FLAC
- OGG
- Any format supported by ffmpeg

## Performance

- **small model**: ~1-2x realtime (10min audio = 5-10min processing on CPU)
- GPU acceleration supported for faster processing

## Integration with Opus Backend

The transcription service is automatically called after audio extraction completes.
See `/backend/src/queues/transcriptionQueue.ts` for integration details.

## Troubleshooting

### Model download fails
- Check internet connection
- Whisper downloads models from Hugging Face on first run

### Out of memory
- Use a smaller model (tiny or base)
- Close other applications

### Slow processing
- Small model is recommended for balance
- For production, use GPU acceleration

## Environment Variables

- `PORT`: Service port (default: 5002)

## License

MIT
