# Translation Service

Free, reliable translation service using deep-translator (Google Translate API).

## Features

- 🌐 Supports 14 languages (Spanish, French, German, Italian, Portuguese, Russian, Japanese, Korean, Chinese, Arabic, Hindi, Dutch, Polish, Turkish)
- 🔓 Completely free - no API keys required
- 📴 Works offline after initial model download
- ⚡ Fast local translation
- 🔄 Automatic language model installation on first run

## Setup

1. Run the setup script:
```bash
chmod +x setup.sh
./setup.sh
```

2. Start the service:
```bash
chmod +x start.sh
./start.sh
```

The service will run on `http://localhost:5003`

## API Endpoints

### Health Check
```bash
GET /health
```

### Translate Text
```bash
POST /translate
Content-Type: application/json

{
  "text": "Hello world",
  "targetLanguage": "es",
  "sourceLanguage": "en"  // optional, defaults to "en"
}
```

Response:
```json
{
  "translatedText": "Hola mundo",
  "sourceLanguage": "en",
  "targetLanguage": "es"
}
```

### Get Available Languages
```bash
GET /languages
```

## Supported Languages

- Spanish (es)
- French (fr)
- German (de)
- Italian (it)
- Portuguese (pt)
- Russian (ru)
- Japanese (ja)
- Korean (ko)
- Chinese Simplified (zh)
- Arabic (ar)
- Hindi (hi)
- Dutch (nl)
- Polish (pl)
- Turkish (tr)

## Architecture

This service follows the same microservice pattern as the TTS and Transcription services:
- Flask REST API
- Python-based processing
- CORS enabled for frontend access
- Runs on port 5003
