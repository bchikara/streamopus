# 🎵 StreamOpus Platform - Complete Architecture

## System Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                                      CLIENT LAYER                                                                         │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

    ┌──────────────────────────┐         ┌──────────────────────────┐         ┌──────────────────────────┐
    │   🌐 Web Browser         │         │   📱 Mobile Browser      │         │   💻 Desktop Browser     │
    │                          │         │                          │         │                          │
    │   • Chrome               │         │   • Safari (iOS)         │         │   • Firefox              │
    │   • Safari               │         │   • Chrome (Android)     │         │   • Edge                 │
    │   • Firefox              │         │   • Samsung Internet     │         │   • Opera                │
    └────────────┬─────────────┘         └────────────┬─────────────┘         └────────────┬─────────────┘
                 │                                    │                                    │
                 │                      HTTPS (SSL/TLS) Port 3000                         │
                 └────────────────────────────────────┼────────────────────────────────────┘
                                                      │
┌─────────────────────────────────────────────────────┼─────────────────────────────────────────────────────────────────────────────────────┐
│                                                     ▼                                                                                       │
│                                          FRONTEND LAYER (Next.js)                                                                          │
│  ┌───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐  │
│  │                                                                                                                                     │  │
│  │    ⚛️  React 19  │  🔷 Next.js 15  │  📘 TypeScript  │  🎨 TailwindCSS  │  🎬 Framer Motion  │  🎭 Lucide Icons                │  │
│  │                                                                                                                                     │  │
│  ├─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤  │
│  │                                              APP PAGES                                                                              │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │  │
│  │  │   🏠 Home   │  │ 🔐 Auth     │  │ 📊 Dashboard │  │ 🎙️ Studio   │  │ ✂️ Editor    │  │ 👤 Profile  │  │ ⚙️ Settings │  │  │
│  │  │   Landing   │  │ Login/      │  │  Projects    │  │  Recording   │  │  Timeline    │  │   Account    │  │   Config     │  │  │
│  │  │   Page      │  │ Signup      │  │  Schedule    │  │  Streaming   │  │  Tracks      │  │   Settings   │  │   Prefs      │  │  │
│  │  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  │  │
│  ├─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤  │
│  │                                           CORE FEATURES                                                                             │  │
│  │  ┌──────────────────────────────┐  ┌──────────────────────────────┐  ┌──────────────────────────────┐                           │  │
│  │  │  🎥 WebRTC Video/Audio      │  │  📡 Real-time Communication  │  │  💾 Recording & Upload       │                           │  │
│  │  │  • Camera/Screen Capture     │  │  • Socket.io Events          │  │  • IndexedDB Storage         │                           │  │
│  │  │  • MediaRecorder API         │  │  • Presence System           │  │  • Chunked Upload (R2)       │                           │  │
│  │  │  • Peer-to-Peer Streaming    │  │  • Live Chat                 │  │  • Background Processing     │                           │  │
│  │  │  • AI Visual Effects         │  │  • Reactions/Emojis          │  │  • Upload Queue Management   │                           │  │
│  │  └──────────────────────────────┘  └──────────────────────────────┘  └──────────────────────────────┘                           │  │
│  ├─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤  │
│  │                                         STATE MANAGEMENT                                                                            │  │
│  │  ┌────────────────┐  ┌────────────────┐  ┌────────────────┐  ┌────────────────┐  ┌────────────────┐  ┌────────────────┐        │  │
│  │  │ 🗂️ Context API │  │ 🎯 Zustand    │  │ 📡 Apollo     │  │ 🔌 Socket.io  │  │ 🎬 Recording  │  │ 👥 Studio      │        │  │
│  │  │   Auth State   │  │   Global       │  │   GraphQL      │  │   Real-time    │  │   Context      │  │   Context      │        │  │
│  │  │   User State   │  │   State        │  │   Cache        │  │   Events       │  │   Manager      │  │   Manager      │        │  │
│  │  └────────────────┘  └────────────────┘  └────────────────┘  └────────────────┘  └────────────────┘  └────────────────┘        │  │
│  └─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
                                                      │
                  ┌───────────────────────────────────┼───────────────────────────────────┐
                  │                                   │                                   │
          GraphQL Queries/Mutations          WebSocket Connection              REST API Calls
          (Apollo Client)                    (Socket.io Client)                (Axios/Fetch)
                  │                                   │                                   │
                  ▼                                   ▼                                   ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                                 API GATEWAY LAYER                                                                         │
│  ┌───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐  │
│  │                                        🚀 Node.js Backend (Express)                                                                 │  │
│  │                                   Port 8000 (HTTPS) │ TypeScript │ ES6+                                                            │  │
│  ├─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤  │
│  │                                              MIDDLEWARE                                                                             │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐                     │  │
│  │  │ 🔐 JWT Auth │  │ 🛡️ CORS     │  │ 🍪 Cookies  │  │ 📝 Validator │  │ 📦 Multer    │  │ 🔒 Helmet    │                     │  │
│  │  │  Token       │  │  Security    │  │  Parser      │  │  Sanitize    │  │  File Upload │  │  Security    │                     │  │
│  │  │  Verify      │  │  Headers     │  │  Session     │  │  Input       │  │  Handler     │  │  Headers     │                     │  │
│  │  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘                     │  │
│  ├─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤  │
│  │                                             API ENDPOINTS                                                                           │  │
│  │  ┌──────────────────────────────┐  ┌──────────────────────────────┐  ┌──────────────────────────────┐                           │  │
│  │  │  🔷 GraphQL API              │  │  ⚡ WebSocket Server         │  │  🔌 REST API                 │                           │  │
│  │  │  • Apollo Server             │  │  • Socket.io Server          │  │  • Express Routes            │                           │  │
│  │  │  • Type Definitions          │  │  • Real-time Events          │  │  • RESTful Endpoints         │                           │  │
│  │  │  • Resolvers                 │  │  • Room Management           │  │  • File Upload               │                           │  │
│  │  │  • Queries & Mutations       │  │  • Presence Tracking         │  │  • Proxy Routes              │                           │  │
│  │  │  • File Upload               │  │  • WebRTC Signaling          │  │  • Health Checks             │                           │  │
│  │  └──────────────────────────────┘  └──────────────────────────────┘  └──────────────────────────────┘                           │  │
│  ├─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤  │
│  │                                         BUSINESS LOGIC LAYER                                                                        │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │  │
│  │  │ 👤 User      │  │ 📁 Session  │  │ 🎙️ Record  │  │ 📊 Project  │  │ 🎬 Track    │  │ 📝 Script   │  │ ✉️ Email    │  │  │
│  │  │   Service    │  │   Service    │  │   Service    │  │   Service    │  │   Service    │  │   Service    │  │   Service    │  │  │
│  │  │   Auth       │  │   CRUD       │  │   Manager    │  │   Manager    │  │   Editor     │  │   Manager    │  │   Sender     │  │  │
│  │  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘  │  │
│  └─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
                  │                                   │                                   │
        ┌─────────┴──────────┐           ┌───────────┴──────────┐           ┌───────────┴──────────┐
        │                    │           │                      │           │                      │
        ▼                    ▼           ▼                      ▼           ▼                      ▼
┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
│  🗄️ MongoDB     │  │  💾 Redis        │  │  ☁️ Cloudflare  │  │  📡 MediaMTX    │  │  🤖 AI Services │
│                  │  │                  │  │      R2          │  │                  │  │                  │
│  Port: 27017     │  │  Port: 6379      │  │                  │  │  Port: 8889      │  │  Port: 5001-5003 │
│                  │  │                  │  │                  │  │                  │  │                  │
└──────────────────┘  └──────────────────┘  └──────────────────┘  └──────────────────┘  └──────────────────┘

┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                            DATABASE & CACHE LAYER                                                                         │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

    ┌────────────────────────────────────────────────────────┐        ┌────────────────────────────────────────────────────────┐
    │           🗄️ MongoDB (Mongoose)                       │        │           💾 Redis (IORedis)                           │
    │                                                        │        │                                                        │
    │  📦 Collections:                                       │        │  🔧 Use Cases:                                         │
    │  • users          - User accounts & profiles          │        │  • Session storage - User sessions                     │
    │  • sessions       - Studio sessions                   │        │  • Socket.io adapter - Real-time scaling               │
    │  • recordings     - Recording metadata                │        │  • Bull queues - Background jobs                       │
    │  • projects       - User projects                     │        │  • Caching - API response cache                        │
    │  • tracks         - Audio/video tracks                │        │  • Rate limiting - API throttling                      │
    │  • scripts        - Teleprompter scripts              │        │  • Presence - Online user tracking                     │
    │  • participants   - Session participants              │        │                                                        │
    │  • transcripts    - AI-generated transcripts          │        │  📊 Queues (Bull):                                     │
    │  • translations   - Multi-language tracks             │        │  • audioExtraction - Extract audio from recordings     │
    │  • notifications  - User notifications                │        │  • transcription - Generate transcripts                │
    │                                                        │        │  • translation - Translate audio                       │
    │  🔍 Indexes:                                           │        │  • tts - Text-to-speech generation                     │
    │  • userId, sessionId, email (unique)                  │        │  • videoProcessing - Process video files               │
    │  • createdAt (for pagination)                         │        │                                                        │
    │  • status (for active sessions)                       │        │  🎯 Features:                                          │
    │                                                        │        │  • Job retries with exponential backoff                │
    │  🔐 Security:                                          │        │  • Job progress tracking                               │
    │  • Encrypted passwords (bcrypt)                       │        │  • Failed job monitoring                               │
    │  • JWT tokens for auth                                │        │  • Bull Board UI dashboard                             │
    │  • Role-based access control                          │        │  • Job completion webhooks                             │
    └────────────────────────────────────────────────────────┘        └────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                            STORAGE & STREAMING LAYER                                                                      │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

    ┌──────────────────────────────────────────────────────────────┐      ┌──────────────────────────────────────────────────────┐
    │            ☁️ Cloudflare R2 (S3-Compatible)                  │      │           📡 MediaMTX Server                         │
    │                                                              │      │                                                      │
    │  📦 Bucket: opus                                             │      │  🎥 Features:                                        │
    │                                                              │      │  • RTMP/RTSP/WebRTC Streaming                        │
    │  📁 Directory Structure:                                     │      │  • HLS/DASH Output                                   │
    │  /recordings/                                                │      │  • Low-latency streaming                             │
    │    ├── {sessionId}/                                          │      │  • Path-based authentication                         │
    │    │   ├── {participantId}/                                  │      │  • On-demand recording                               │
    │    │   │   ├── camera_{timestamp}.webm                       │      │  • Multi-protocol support                            │
    │    │   │   ├── screen_{timestamp}.webm                       │      │                                                      │
    │    │   │   └── audio_{timestamp}.webm                        │      │  🔧 Configuration:                                   │
    │    │   └── metadata.json                                     │      │  • Port: 8889 (HTTP)                                 │
    │  /processed/                                                 │      │  • Port: 1935 (RTMP)                                 │
    │    ├── {recordingId}/                                        │      │  • Port: 8554 (RTSP)                                 │
    │    │   ├── final_video.mp4                                   │      │  • WebRTC: Auto-negotiation                          │
    │    │   ├── audio_tracks/                                     │      │                                                      │
    │    │   ├── transcripts/                                      │      │  📊 Usage:                                           │
    │    │   └── thumbnails/                                       │      │  • Live studio streaming                             │
    │                                                              │      │  • Screen sharing relay                              │
    │  🔐 Security:                                                │      │  • Multi-participant broadcasting                    │
    │  • Presigned URLs (24h expiry)                              │      │  • Recording capture                                 │
    │  • Private bucket (no public access)                        │      │                                                      │
    │  • Access via AWS SDK only                                  │      │  🔄 Proxied through backend:                         │
    │  • CORS configured for frontend                             │      │  • https://192.168.1.2:8000/api/mediamtx            │
    │                                                              │      │  • Avoids mixed content issues                       │
    │  ⚡ Performance:                                             │      │  • Single SSL certificate                            │
    │  • Global CDN distribution                                  │      │  • Unified authentication                            │
    │  • Automatic compression                                    │      │                                                      │
    │  • Resumable uploads                                        │      │                                                      │
    └──────────────────────────────────────────────────────────────┘      └──────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                               AI MICROSERVICES LAYER                                                                      │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────┐  ┌──────────────────────────────────┐  ┌──────────────────────────────────┐
│   🎤 Transcription Service       │  │   🗣️ TTS Service                │  │   🌍 Translation Service         │
│   (Python Flask)                 │  │   (Python Flask)                 │  │   (Python Flask)                 │
├──────────────────────────────────┤  ├──────────────────────────────────┤  ├──────────────────────────────────┤
│  📍 Port: 5002                   │  │  📍 Port: 5001                   │  │  📍 Port: 5003                   │
│                                  │  │                                  │  │                                  │
│  🤖 AI Model:                    │  │  🤖 AI Model:                    │  │  🤖 Service:                     │
│  • Faster Whisper (OpenAI)       │  │  • Coqui TTS (Open Source)       │  │  • Google Translate API          │
│  • Small model (int8)            │  │  • XTTS v2 Multi-speaker         │  │  • 100+ languages                │
│  • CPU optimized                 │  │  • Voice cloning capable         │  │  • Auto language detection       │
│                                  │  │  • 17 pre-trained voices         │  │                                  │
│  ⚡ Features:                    │  │                                  │  │  ⚡ Features:                    │
│  • 4-5x faster than Whisper      │  │  ⚡ Features:                    │  │  • Batch translation              │
│  • Word-level timestamps         │  │  • Real-time generation          │  │  • Text & audio translation       │
│  • Multi-language support        │  │  • Emotional control             │  │  • Subtitle generation            │
│  • Confidence scores             │  │  • Speed adjustment              │  │  • Multi-track support            │
│  • Speaker diarization           │  │  • Multiple voices               │  │                                  │
│  • Progress tracking             │  │  • Custom voice upload           │  │  🔧 API Endpoints:               │
│                                  │  │  • WAV/MP3 output                │  │  POST /translate                 │
│  🔧 API Endpoints:               │  │                                  │  │  POST /translate-audio           │
│  POST /transcribe                │  │  🔧 API Endpoints:               │  │  GET  /languages                 │
│  GET  /status/{jobId}            │  │  POST /generate                  │  │  GET  /health                    │
│  GET  /health                    │  │  POST /clone-voice               │  │                                  │
│                                  │  │  GET  /voices                    │  │  💾 Caching:                     │
│  💾 Caching:                     │  │  GET  /health                    │  │  • Translation cache             │
│  • Results cached by hash        │  │                                  │  │  • Language pair optimization    │
│  • Deduplication                 │  │  💾 Caching:                     │  │                                  │
│                                  │  │  • Voice cache                   │  │                                  │
│  🔄 Integration:                 │  │  • Generated audio cache         │  │  🔄 Integration:                 │
│  • Bull queue jobs               │  │  • Hash-based dedup              │  │  • Bull queue jobs               │
│  • Socket.io progress            │  │                                  │  │  • Real-time updates             │
│  • WebSocket updates             │  │  🔄 Integration:                 │  │  • Batch processing              │
└──────────────────────────────────┘  │  • Bull queue jobs               │  └──────────────────────────────────┘
                                      │  • Async generation              │
                                      │  • Progress callbacks            │
                                      └──────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                              AUTHENTICATION & SECURITY                                                                    │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

    ┌──────────────────────────────────────┐      ┌──────────────────────────────────────┐      ┌────────────────────────────────────┐
    │   🔐 JWT Authentication              │      │   🛡️ Security Measures              │      │   📧 Email Services                │
    │                                      │      │                                      │      │                                    │
    │  • Access Token (7 days)             │      │  • HTTPS/SSL (Self-signed certs)    │      │  • Gmail SMTP                      │
    │  • Refresh Token (30 days)           │      │  • CORS configured                  │      │  • App Password authentication     │
    │  • HttpOnly cookies                  │      │  • Helmet security headers          │      │  • Email verification              │
    │  • Token rotation                    │      │  • Rate limiting (Redis)            │      │  • Password reset                  │
    │  • Secure flag enabled               │      │  • Input validation & sanitization  │      │  • Welcome emails                  │
    │                                      │      │  • XSS protection                   │      │  • Notification emails             │
    │  🔑 OAuth Providers:                 │      │  • CSRF protection                  │      │                                    │
    │  • Google OAuth 2.0                  │      │  • SQL injection prevention         │      │  📬 Templates:                     │
    │  • GitHub OAuth (configured)         │      │  • File upload restrictions         │      │  • Verification email              │
    │                                      │      │  • Content Security Policy          │      │  • Password reset                  │
    │  👤 User Roles:                      │      │                                      │      │  • Session invite                  │
    │  • Admin - Full access               │      │  🔒 Data Encryption:                │      │  • Recording ready                 │
    │  • Host - Create sessions            │      │  • Passwords: bcrypt (salt rounds)  │      │  • Export complete                 │
    │  • Guest - Join sessions             │      │  • Tokens: JWT with secrets         │      │                                    │
    │  • Viewer - Read-only access         │      │  • Sessions: Encrypted cookies      │      │  ⚙️ Configuration:                 │
    └──────────────────────────────────────┘      │  • Files: HTTPS in transit          │      │  • SMTP: smtp.gmail.com:587        │
                                                  └──────────────────────────────────────┘      │  • TLS/STARTTLS enabled            │
                                                                                                └────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                              DATA FLOW & COMMUNICATION                                                                    │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

    📊 Request Flow:

    1️⃣  User Login:
        Browser → GraphQL (login mutation) → Backend → MongoDB (verify) → JWT Token → Cookie → Browser

    2️⃣  Create Studio Session:
        Browser → GraphQL (createSession) → Backend → MongoDB (save) → Socket.io (notify) → All Clients

    3️⃣  Join Studio Session:
        Browser → Socket.io (join-session) → Backend → Redis (presence) → Socket.io (participant-joined) → All Participants

    4️⃣  Start Recording:
        Browser → WebRTC (MediaRecorder) → IndexedDB (chunks) → Upload Queue → Cloudflare R2 → Backend (metadata) → MongoDB

    5️⃣  Live Streaming:
        Browser → WebRTC → MediaMTX → RTMP/WebRTC → Other Participants

    6️⃣  Transcription Request:
        Browser → GraphQL (requestTranscript) → Backend → Bull Queue → Transcription Service → Socket.io (progress) → Browser

    7️⃣  TTS Generation:
        Editor → REST API (generate-voice) → Backend → Bull Queue → TTS Service → Cloudflare R2 → Browser (presigned URL)

    8️⃣  Audio Translation:
        Editor → GraphQL (translateTrack) → Backend → Bull Queue → Translation Service → MongoDB → Browser

    🔄 Real-time Events (Socket.io):

    • user-joined              - New participant joined session
    • user-left                - Participant left session
    • recording-started        - Host started recording
    • recording-stopped        - Recording ended
    • stream-data              - WebRTC signaling data
    • ice-candidate            - WebRTC ICE negotiation
    • chat-message             - Live chat messages
    • reaction                 - Emoji reactions
    • hand-raised              - Participant raised hand
    • media-state-changed      - Camera/mic toggle
    • transcription-progress   - AI transcription updates
    • upload-progress          - File upload status
    • presence-update          - User online status

┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                           PERFORMANCE & SCALABILITY                                                                       │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

    ⚡ Frontend Optimizations:
    • Code splitting (Next.js automatic)
    • Lazy loading components
    • Image optimization (Next.js Image)
    • Service Worker (PWA ready)
    • IndexedDB for offline storage
    • Debounced API calls
    • Memoized expensive calculations
    • Virtual scrolling for long lists

    🚀 Backend Optimizations:
    • Redis caching layer
    • MongoDB indexes on queries
    • Bull queue for async jobs
    • Streaming file uploads
    • Connection pooling (MongoDB)
    • Compression middleware
    • CDN for static assets
    • Load balancing ready

    📊 Monitoring & Logging:
    • Bull Board (queue dashboard)
    • Console logging (development)
    • Error tracking ready
    • Performance metrics
    • WebSocket connection monitoring
    • Upload progress tracking

    🔧 Deployment Ready:
    • Docker support (Dockerfile)
    • Environment-based configs
    • SSL/HTTPS configured
    • PM2 ready for production
    • Nginx reverse proxy ready
    • Horizontal scaling capable

┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                              NETWORK CONFIGURATION                                                                        │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

    🌐 Current Setup (Development):

    Frontend:  https://192.168.1.2:3000  (Next.js)
    Backend:   https://192.168.1.2:8000  (Express + GraphQL + Socket.io)
    MongoDB:   mongodb://localhost:27017/opus
    Redis:     localhost:6379
    MediaMTX:  http://localhost:8889 (proxied through backend)

    AI Services (Local):
    TTS:           http://localhost:5001
    Transcription: http://localhost:5002
    Translation:   http://localhost:5003

    📡 Ports:
    • 3000  - Frontend (Next.js)
    • 8000  - Backend API (Express + GraphQL + Socket.io)
    • 27017 - MongoDB
    • 6379  - Redis
    • 8889  - MediaMTX (RTMP/WebRTC)
    • 1935  - MediaMTX RTMP input
    • 8554  - MediaMTX RTSP
    • 5001  - TTS Service
    • 5002  - Transcription Service
    • 5003  - Translation Service

┌─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                                TECH STACK SUMMARY                                                                         │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

    Frontend Technologies:
    ⚛️  React 19.0.0
    🔷 Next.js 15.1.3
    📘 TypeScript 5.7.2
    🎨 TailwindCSS 3.4.17
    🎬 Framer Motion 11.15.0
    📡 Apollo Client 4.0.7
    🔌 Socket.io Client 4.8.1
    🎥 WebRTC (Simple Peer 9.11.1)
    🤖 TensorFlow.js (Body Segmentation)
    🎭 Lucide React Icons
    📦 Zustand 5.0.2
    ✂️ FFmpeg.wasm 0.12.15

    Backend Technologies:
    🟢 Node.js (LTS)
    ⚡ Express 5.1.0
    📘 TypeScript 5.x
    🔷 Apollo Server 5.0.0
    📊 GraphQL 16.11.0
    🔌 Socket.io 4.8.1
    🗄️ MongoDB + Mongoose 8.19.1
    💾 Redis + IORedis 5.8.2
    🐂 Bull Queue 4.16.5
    🔐 JWT + bcrypt
    📧 Nodemailer 7.0.9
    🎬 Fluent FFmpeg
    ☁️ AWS S3 SDK (R2)

    AI & Processing:
    🐍 Python 3.11+
    🌶️ Flask (all services)
    🎤 Faster Whisper (Transcription)
    🗣️ Coqui TTS (Text-to-Speech)
    🌍 Google Translate API
    🎥 FFmpeg (Media processing)

    Infrastructure:
    📡 MediaMTX (RTMP/WebRTC)
    ☁️ Cloudflare R2 (Storage)
    🔒 SSL/TLS Certificates
    🐳 Docker (containerization ready)
    📊 Bull Board (Queue monitoring)

