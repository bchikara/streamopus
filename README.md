# Opus - Professional Recording & Streaming Platform

A full-stack TypeScript application with GraphQL API for professional recording and streaming, featuring **FREE AI Voice Generation** powered by open-source TTS.

## Architecture

```
Opus (Monorepo)
├── backend/          # Node.js + Express + Apollo GraphQL Server
├── frontend/         # Next.js 15 + Apollo Client
├── tts-service/      # Python Flask + Coqui TTS (AI Voice Generation)
└── package.json      # Root workspace configuration
```

### Technology Stack

**Backend:**
- Node.js + TypeScript
- Express.js
- Apollo Server v4 (GraphQL)
- MongoDB + Mongoose
- JWT Authentication

**Frontend:**
- Next.js 15 (App Router)
- React 18
- TypeScript
- TailwindCSS
- Framer Motion

**TTS Service (NEW!):**
- Python 3.11 + Flask
- Coqui TTS (Open Source)
- 5 Free AI Voices
- No API Keys Required
- Unlimited Generation

## Getting Started

### Prerequisites

- Node.js >= 18.0.0
- npm >= 9.0.0
- MongoDB instance
- Python 3.11 (for AI Voice feature)

### Installation

```bash
cd /Users/vipul/Desktop/Project/Opus
npm run install:all
```

### Development

**Run ALL services (Backend + Frontend + TTS) with ONE command:**
```bash
npm run dev
```

This starts:
- 🔵 **Backend** on `http://localhost:8000` (GraphQL API)
- 🟣 **Frontend** on `http://localhost:3000` (Web App)
- 🟢 **TTS Service** on `http://localhost:5001` (AI Voice API)

### Scripts

```bash
npm run dev              # Run all 3 services (backend + frontend + tts)
npm run dev:backend      # Run backend only
npm run dev:frontend     # Run frontend only
npm run dev:tts          # Run TTS service only
npm run build            # Build backend + frontend
npm run start            # Start all services in production
```

### AI Voice Feature 🎙️

**NEW:** Generate professional AI voices right in your projects!

1. Create or open a project
2. Click **Create → AI Voice**
3. Enter your text and select a voice
4. Watch the progress (0% → 100%)
5. Generated audio automatically saves as a recording

**Features:**
- ✅ 5 free AI voices (Jenny, Mary, David, Alex, Sarah)
- ✅ No API keys or costs
- ✅ Unlimited generations
- ✅ Automatic recording integration
- ✅ Progress indicator with percentage

See `START_ALL_SERVICES.md` for detailed setup guide.

## GraphQL Ready

GraphQL endpoint: `http://localhost:8000/graphql`

REST API deprecated - migrating to GraphQL.

## Infrastructure Ready

Designed for easy microservices migration using gRPC + GraphQL Gateway.
