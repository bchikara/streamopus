# 🎤 OPUS TRANSCRIPTION FEATURE - COMPLETE SETUP GUIDE

## 📋 Overview

The transcription feature automatically generates word-level timestamped transcripts for all audio/video uploads using OpenAI's Whisper model. This enables:
- **Automatic captions** with precise timing
- **Searchable transcripts**
- **Speaker diarization** (future enhancement)
- **Multi-language support** (99+ languages)

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────┐
│  Upload Video/Audio → Backend Upload Controller         │
└──────────────┬──────────────────────────────────────────┘
               │
               ▼
     ┌─────────────────┐
     │ Video File?     │
     └────┬────────┬───┘
          │ Yes    │ No (Audio)
          ▼        ▼
   ┌──────────┐   └──────────────────┐
   │ Audio    │                      │
   │Extraction│                      │
   │  Queue   │                      │
   └────┬─────┘                      │
        │                            │
        └────────────┬───────────────┘
                     ▼
          ┌────────────────────┐
          │ Transcription      │
          │ Queue (Bull)       │
          └─────────┬──────────┘
                    ▼
          ┌────────────────────┐
          │ Whisper Service    │
          │ (Python/Flask)     │
          │ Port: 5002         │
          └─────────┬──────────┘
                    ▼
          ┌────────────────────┐
          │ Save to MongoDB    │
          │ + WebSocket Event  │
          └────────────────────┘
```

---

## 🚀 SETUP INSTRUCTIONS

### **Step 1: Install Transcription Service Dependencies**

```bash
cd /Users/vipul/Desktop/Project/Opus/transcription-service

# Make setup script executable
chmod +x setup.sh

# Run setup (installs Python deps, creates venv)
./setup.sh
```

**What this installs:**
- Flask web framework
- OpenAI Whisper model (small ~244MB)
- PyTorch for ML processing
- ffmpeg-python for audio processing

**Note:** First run will download the Whisper model (~244MB) automatically.

---

### **Step 2: Start Redis** (Required for Bull Queue)

```bash
# Check if Redis is running
redis-cli ping

# If not running, start it
brew services start redis

# Verify it's running
redis-cli ping
# Should output: PONG
```

---

### **Step 3: Start Transcription Service**

```bash
cd /Users/vipul/Desktop/Project/Opus/transcription-service

# Activate virtual environment
source venv/bin/activate

# Start the service
python app.py
```

**Expected output:**
```
🎤 Loading Whisper model (small)...
✅ Whisper model loaded successfully!

🎤 Transcription Service starting on port 5002
   Using Whisper model: small
   Endpoints:
     - POST /transcribe - Transcribe audio file
     - GET  /health     - Health check
     - GET  /models     - List available models

 * Running on http://0.0.0.0:5002
```

**Keep this terminal running!**

---

### **Step 4: Verify Transcription Service**

Open a new terminal and test:

```bash
# Health check
curl http://localhost:5002/health

# Should return:
{
  "status": "healthy",
  "service": "transcription",
  "model": "whisper-small",
  "timestamp": "2025-01-21T..."
}
```

---

### **Step 5: Start Backend Server**

```bash
cd /Users/vipul/Desktop/Project/Opus/backend

# Install any new dependencies (if needed)
npm install

# Start backend
npm run dev
```

**Expected output should include:**
```
✅ Audio extraction queue initialized
✅ Transcription queue initialized
🚀 Server running on port 8000
```

---

### **Step 6: Start Frontend**

```bash
cd /Users/vipul/Desktop/Project/Opus/frontend

npm run dev
```

---

## ✅ TESTING THE TRANSCRIPTION FEATURE

### **Test 1: Upload an Audio File**

1. Go to http://localhost:3000
2. Create/open a project
3. Upload an audio file (.mp3, .wav, .m4a)
4. **Watch the console logs:**

**Backend logs:**
```
🎤 Queuing transcription job for audio file...
✅ Transcription job queued for recording: 67890...

🎤 ========================================
   TRANSCRIPTION JOB STARTED
   Recording ID: 67890...
   Audio Path: /path/to/audio.mp3
========================================

🎙️  Calling Whisper transcription service...
```

**Transcription service logs:**
```
🎤 Transcribing audio: /path/to/audio.mp3
   Language: auto-detect
✅ Transcription complete!
   Detected language: en
   Text: Hello world, this is a test...
```

**Backend logs (continued):**
```
✅ Transcription received from Whisper!
   Language: en
   Words: 247
   Full text length: 1523 characters
💾 Saving transcript to database...
✅ Transcript saved successfully!
📡 Emitting WebSocket event: transcript-complete

🎉 ========================================
   TRANSCRIPTION COMPLETED
   Recording: Test Audio
   Words: 247
========================================
```

5. **Frontend should receive WebSocket event** and show transcript

---

### **Test 2: Upload a Video File**

1. Upload a video file (.mp4, .mov)
2. **Process chain:**
   - Audio extraction runs first
   - Transcription runs automatically after
3. Watch for TWO sets of logs:
   - Audio extraction logs
   - Transcription logs

---

### **Test 3: Check Database**

```bash
# Connect to MongoDB
mongosh

# Switch to opus database
use opus

# Find a recording with transcript
db.recordings.findOne({ transcriptStatus: "completed" })
```

**Expected structure:**
```javascript
{
  _id: ObjectId("..."),
  name: "My Recording",
  transcript: {
    language: "en",
    words: [
      { start: 0.0, end: 0.5, text: "Hello", confidence: 0.95 },
      { start: 0.5, end: 1.2, text: "world", confidence: 0.98 },
      ...
    ],
    fullText: "Hello world, this is a test...",
    duration: 45.3,
    generatedAt: ISODate("2025-01-21T...")
  },
  transcriptStatus: "completed"
}
```

---

## 🔧 TROUBLESHOOTING

### **Issue: Transcription service won't start**

**Error:** `Cannot connect to transcription service`

**Solution:**
1. Check Python virtual environment is activated
2. Verify dependencies are installed: `pip list | grep whisper`
3. Check port 5002 is available: `lsof -i :5002`

---

### **Issue: "Connection refused" errors**

**Error:** `ECONNREFUSED localhost:5002`

**Solution:**
1. Make sure transcription service is running
2. Check the service logs for errors
3. Test health endpoint: `curl http://localhost:5002/health`

---

### **Issue: Transcription is very slow**

**Cause:** Using CPU instead of GPU

**Solutions:**
1. **Use smaller model** (faster, slightly less accurate):
   - Edit `/transcription-service/app.py`
   - Change `model = whisper.load_model("small")` to `"tiny"` or `"base"`

2. **Enable GPU** (if available):
   - Install CUDA-enabled PyTorch
   - Whisper will automatically use GPU

**Speed benchmarks (CPU):**
- `tiny`: ~10x realtime (10min audio = 1min processing)
- `base`: ~5x realtime
- `small`: ~2x realtime (recommended)
- `medium`: ~1x realtime
- `large`: 0.5x realtime

---

### **Issue: Out of memory**

**Error:** `RuntimeError: CUDA out of memory` or system RAM exhausted

**Solution:**
Use a smaller model: `tiny` or `base`

---

### **Issue: Redis connection error**

**Error:** `Error: Redis connection to localhost:6379 failed`

**Solution:**
```bash
# Start Redis
brew services start redis

# Or manually
redis-server
```

---

### **Issue: Transcription stuck at "processing"**

**Cause:** Job failed or service crashed

**Solution:**
1. Check transcription service logs
2. Check Redis queue status:
```bash
redis-cli
KEYS bull:transcription:*
```
3. Clear failed jobs:
```bash
# In Node.js console or backend
const { clearFailedTranscriptionJobs } = require('./src/queues/transcriptionQueue');
await clearFailedTranscriptionJobs();
```

---

## 📊 MONITORING

### **Check Queue Status**

```bash
# Redis CLI
redis-cli

# View all transcription jobs
KEYS bull:transcription:*

# Count active jobs
LLEN bull:transcription:active

# Count completed jobs
ZCARD bull:transcription:completed

# Count failed jobs
ZCARD bull:transcription:failed
```

---

### **View Job Details**

Backend logs show detailed progress:
- ✅ Job started
- 🎤 Calling Whisper
- ✅ Transcription received
- 💾 Saving to database
- 📡 WebSocket event sent
- 🎉 Job completed

---

## 🎯 SUPPORTED FORMATS

**Audio:**
- MP3
- WAV
- M4A
- FLAC
- OGG
- AAC

**Video:**
- MP4
- MOV
- AVI
- MKV
- WebM

*(Any format supported by ffmpeg)*

---

## 🌍 MULTI-LANGUAGE SUPPORT

Whisper automatically detects language. Supports 99+ languages including:
- English (en)
- Spanish (es)
- French (fr)
- German (de)
- Chinese (zh)
- Japanese (ja)
- Korean (ko)
- Arabic (ar)
- Hindi (hi)
- And many more...

---

## 📈 PERFORMANCE TIPS

1. **For production:** Use GPU with `medium` or `large` model
2. **For development:** Use `small` model (good balance)
3. **For quick testing:** Use `tiny` model (fastest)
4. **Split long files:** For files > 1 hour, consider splitting
5. **Monitor Redis:** Keep an eye on memory usage

---

## 🔐 ENVIRONMENT VARIABLES

Add to `/backend/.env`:

```env
# Transcription Service
TRANSCRIPTION_API_URL=http://localhost:5002

# Redis (for Bull Queue)
REDIS_HOST=localhost
REDIS_PORT=6379
```

---

## 📝 NEXT STEPS

After setup is working:

1. ✅ Upload test files and verify transcription
2. ✅ Check WebSocket events in browser console
3. ✅ Update GraphQL schema to expose transcript (next task)
4. ✅ Build frontend transcript viewer component
5. ✅ Add caption export (SRT/VTT format)
6. ✅ Add transcript search functionality

---

## 🆘 GETTING HELP

**Logs to check when debugging:**

1. **Transcription Service:** Terminal running `python app.py`
2. **Backend Server:** Terminal running `npm run dev`
3. **Browser Console:** Network tab + Console for WebSocket events
4. **Redis:** `redis-cli MONITOR` to see all operations

**Common log patterns:**
- `🎤` = Transcription related
- `✅` = Success
- `❌` = Error
- `📡` = WebSocket event
- `💾` = Database operation

---

## ✨ FEATURE COMPLETE!

Your transcription pipeline is now:
- ✅ Automatically transcribing all uploads
- ✅ Generating word-level timestamps
- ✅ Detecting language automatically
- ✅ Sending real-time WebSocket updates
- ✅ Storing transcripts in MongoDB
- ✅ Ready for caption generation (SRT/VTT)

**Total Infrastructure:**
- 3 Services running (Backend, Frontend, Transcription)
- 2 Queues (Audio Extraction, Transcription)
- 1 Redis instance
- 1 MongoDB instance
- 100% Free & Open Source! 🎉
