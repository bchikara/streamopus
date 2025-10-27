# 🚀 Start All Opus Services

This guide shows you how to run **all three services** (Backend, Frontend, TTS) with a **single command**.

---

## ✅ Quick Start (One Command)

From the root `/Users/vipul/Desktop/Project/Opus` directory:

```bash
npm run dev
```

This will start:
- **Backend** (Node.js/Express/GraphQL) on `http://localhost:8000`
- **Frontend** (Next.js) on `http://localhost:3000`
- **TTS Service** (Python Flask) on `http://localhost:5001`

All three services run in parallel with color-coded output:
- 🔵 **Blue** = Backend
- 🟣 **Magenta** = Frontend
- 🟢 **Green** = TTS Service

---

## 📋 What's Running?

### 1. **Backend Server** (Port 8000)
- GraphQL API: `http://localhost:8000/graphql`
- Health check: `http://localhost:8000/health`
- MongoDB connection
- Authentication & user management
- Session & project management

### 2. **Frontend App** (Port 3000)
- Main app: `http://localhost:3000`
- Dashboard, projects, editor
- GraphQL client connected to backend

### 3. **TTS Service** (Port 5001)
- Voice generation API: `http://localhost:5001`
- Health check: `http://localhost:5001/health`
- Free AI voice generation (no API keys!)
- 5 voices: Jenny, Mary, David, Alex, Sarah

---

## 🎯 Using AI Voice Feature

1. **Open your app**: `http://localhost:3000`
2. **Login** to your account
3. **Go to any project**
4. **Click "Create" → "AI Voice"**
5. **Enter text** and select voice
6. **Click "Generate AI Voice"**
7. **Watch the progress** (0% → 100%)
8. **Audio is saved** as a recording in your project!

---

## 🔧 Individual Service Commands

If you need to run services separately:

### Backend Only
```bash
npm run dev:backend
```

### Frontend Only
```bash
npm run dev:frontend
```

### TTS Service Only
```bash
npm run dev:tts
```

---

## 🛑 Stopping All Services

Press `Ctrl+C` in the terminal to stop all three services at once.

---

## 📝 Configuration

All services are already configured:

- **Backend `.env`**: `TTS_SERVICE_URL=http://localhost:5001` ✅
- **TTS Service**: Running on port 5001 (avoiding conflicts) ✅
- **Frontend**: Connected to backend GraphQL API ✅

---

## 🐛 Troubleshooting

### TTS Service Issues

**Models downloading on first run?**
- This is normal! First run downloads ~113MB of AI models
- Takes 5-10 minutes
- Only happens once

**Port 5001 already in use?**
```bash
lsof -ti:5001 | xargs kill
```

**Python errors?**
Make sure you're using Python 3.11:
```bash
cd tts-service
source venv/bin/activate
python --version  # Should show 3.11.x
```

### Backend Issues

**MongoDB not connected?**
```bash
# Make sure MongoDB is running
brew services start mongodb-community
```

**Port 8000 already in use?**
```bash
lsof -ti:8000 | xargs kill
```

### Frontend Issues

**Port 3000 already in use?**
```bash
lsof -ti:3000 | xargs kill
```

---

## 🎉 All Set!

Your complete Opus platform is now running with:
- ✅ Professional recording & streaming
- ✅ GraphQL backend API
- ✅ **FREE AI voice generation** (new!)
- ✅ No API costs, unlimited usage

Enjoy building with Opus! 🎙️

---

## 📚 Additional Resources

- **TTS Service Details**: See `tts-service/READY_TO_RUN.md`
- **Backend API Docs**: Visit `http://localhost:8000/graphql`
- **Frontend**: Next.js 15 with App Router
