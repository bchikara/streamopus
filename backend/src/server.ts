// Load environment variables FIRST - before any other imports!
import dotenv from 'dotenv';
dotenv.config();

import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import { connectDatabase } from './config/database';
import authRoutes from './routes/authRoutes';
import oauthRoutes from './routes/oauthRoutes';
import userRoutes from './routes/userRoutes';
import inviteRoutes from './routes/inviteRoutes';
import sessionRoutes from './routes/sessionRoutes';
import streamRoutes from './routes/streamRoutes';
import uploadRoutes from './routes/uploadRoutes';
import transcriptionRoutes from './routes/transcriptionRoutes';
import mediamtxProxyRoutes from './routes/mediamtxProxyRoutes';
import waveformChunkRoutes from './routes/waveformChunkRoutes';
import { errorHandler, notFound } from './middleware/errorHandler';
import { requestLogger, requestId, securityHeaders } from './middleware/logger';
import { setupGraphQLServer } from './graphql/server';
import { initializeSocket } from './services/socketService';
import './queues/audioExtractionQueue'; // Initialize the queue
import './queues/transcriptionQueue'; // Initialize the transcription queue
import './queues/audioTranslationQueue'; // Initialize the translation queue
import './queues/waveformQueue'; // Initialize the waveform generation queue
import './queues/chunkUploadQueue'; // ✅ Initialize the chunk upload tracking queue
import './queues/finalizeRecordingQueue'; // ✅ Initialize the recording finalization queue
import './queues/recordingProcessingQueue'; // Initialize the recording processing queue
import { serverAdapter as bullBoardAdapter } from './config/bullBoard'; // Bull Board monitoring

// Initialize express
const app: Application = express();

// Create HTTP or HTTPS server based on USE_HTTPS environment variable
const USE_HTTPS = process.env.USE_HTTPS === 'true';
let httpServer: http.Server | https.Server;

if (USE_HTTPS) {
  const certPath = path.join(__dirname, '../../certs/cert.pem');
  const keyPath = path.join(__dirname, '../../certs/key.pem');

  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    const httpsOptions = {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
    };
    httpServer = https.createServer(httpsOptions, app);
    console.log('🔒 HTTPS mode enabled');
  } else {
    console.warn('⚠️  HTTPS enabled but certificates not found, falling back to HTTP');
    httpServer = http.createServer(app);
  }
} else {
  httpServer = http.createServer(app);
}

// Connect to MongoDB
connectDatabase();

// Security Middleware
app.use(securityHeaders);
app.use(requestId);

// CORS Middleware
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests from any localhost port in development
    const allowedOrigins = [
      process.env.FRONTEND_URL || 'http://localhost:3000',
      'http://localhost:3001',
      'http://localhost:3002',
    ];

    // Allow localhost with any port (HTTP or HTTPS)
    const isLocalhost = origin && (origin.startsWith('http://localhost:') || origin.startsWith('https://localhost:'));

    // Allow local network IPs (192.168.x.x, 10.x.x.x, 172.16-31.x.x) - HTTP or HTTPS
    const isLocalNetwork = origin && (
      origin.match(/^https?:\/\/192\.168\.\d{1,3}\.\d{1,3}(:\d+)?$/) ||
      origin.match(/^https?:\/\/10\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?$/) ||
      origin.match(/^https?:\/\/172\.(1[6-9]|2[0-9]|3[0-1])\.\d{1,3}\.\d{1,3}(:\d+)?$/)
    );

    if (!origin || allowedOrigins.includes(origin) || isLocalhost || isLocalNetwork) {
      callback(null, true);
    } else {
      console.warn(`⚠️ [CORS] Blocked origin: ${origin}`);
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
}));

// Body Parser Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// Serve uploaded files
app.use('/uploads', express.static('uploads'));

// Request Logging Middleware
if (process.env.NODE_ENV !== 'production') {
  app.use(requestLogger);
}

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: 'Server is running',
    timestamp: new Date().toISOString(),
  });
});

// Initialize GraphQL Server (async)
async function startServer() {
  // Initialize Socket.io
  initializeSocket(httpServer);

  // Setup GraphQL
  await setupGraphQLServer(app, httpServer);

  // REST API Routes (keeping for backward compatibility)
  app.use('/api/auth', authRoutes);
  app.use('/api/oauth', oauthRoutes);
  app.use('/api/user', userRoutes);
  app.use('/api/invite', inviteRoutes);
  app.use('/api/sessions', sessionRoutes);

  // Streaming API Routes (NEW - blob-based chunked streaming)
  app.use('/api/stream', streamRoutes);

  // Upload API Routes (NEW - file upload for images, audio, video, and recording chunks)
  app.use('/api/upload', uploadRoutes);

  // Transcription API Routes (NEW - progress updates from Whisper service)
  app.use('/api/transcription', transcriptionRoutes);

  // MediaMTX Proxy Routes (NEW - proxy WHIP/WHEP to avoid Mixed Content on HTTPS)
  app.use('/api/mediamtx', mediamtxProxyRoutes);

  // Waveform Chunk Routes (NEW - real-time waveform generation during recording)
  app.use('/api/waveform-chunks', waveformChunkRoutes);

  // Bull Board - Queue monitoring dashboard
  app.use('/admin/queues', bullBoardAdapter.getRouter());

  // 404 Handler - must be after all routes
  app.use(notFound);

  // Global Error Handler - must be last
  app.use(errorHandler);

  return httpServer;
}

// Start server
const PORT = process.env.PORT || 8000;

startServer().then((server) => {
  server.listen(PORT, () => {
    const protocol = USE_HTTPS ? 'https' : 'http';
    const secureIcon = USE_HTTPS ? '🔒' : '';

    console.log('');
    console.log('╔════════════════════════════════════════╗');
    console.log('║                                        ║');
    console.log('║        🎙️  Opus Backend API 🎙️        ║');
    console.log('║                                        ║');
    console.log('╚════════════════════════════════════════╝');
    console.log('');
    console.log(`🚀 Server running on ${protocol}://localhost:${PORT} ${secureIcon}`);
    console.log(`📝 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`🌐 Frontend URL: ${process.env.FRONTEND_URL || 'http://localhost:3000'}`);
    console.log('');
    console.log('Available endpoints:');
    console.log('');
    console.log('  🏥 Health');
    console.log('  GET  /health                        - Health check');
    console.log('');
    console.log('  🔐 Authentication (REST - deprecated)');
    console.log('  POST /api/auth/signup               - User registration');
    console.log('  POST /api/auth/signin               - User login');
    console.log('  GET  /api/auth/verify-email         - Verify email');
    console.log('  POST /api/auth/resend-verification  - Resend verification');
    console.log('  POST /api/auth/forgot-password      - Request password reset');
    console.log('  POST /api/auth/reset-password       - Reset password');
    console.log('  POST /api/auth/logout               - Logout user');
    console.log('  GET  /api/auth/me                   - Get current user');
    console.log('');
    console.log('  🔗 OAuth (REST - deprecated)');
    console.log('  POST /api/oauth/google              - Google OAuth');
    console.log('  POST /api/oauth/github              - GitHub OAuth');
    console.log('  GET  /api/oauth/github/url          - Get GitHub OAuth URL');
    console.log('');
    console.log('  👤 User Profile (REST - deprecated)');
    console.log('  GET  /api/user/profile              - Get user profile');
    console.log('  PUT  /api/user/profile              - Update user profile');
    console.log('  DEL  /api/user/profile              - Delete account');
    console.log('');
    console.log('  ✉️  Invitations (REST - deprecated)');
    console.log('  POST /api/invite/send               - Send studio invite');
    console.log('');
    console.log('  📅 Sessions (REST - deprecated)');
    console.log('  POST /api/sessions                  - Create new session');
    console.log('  GET  /api/sessions                  - Get all sessions');
    console.log('  GET  /api/sessions/:id              - Get session by ID');
    console.log('  PUT  /api/sessions/:id              - Update session');
    console.log('  DEL  /api/sessions/:id              - Delete session');
    console.log('');
    console.log('  🎬 Streaming (NEW)');
    console.log('  GET  /api/stream/health             - Streaming service health');
    console.log('  GET  /api/stream/track/:trackId     - Stream audio/video (chunked)');
    console.log('  GET  /api/stream/track/:trackId/metadata - Get file metadata');
    console.log('');
    console.log('  📊 Queue Monitoring');
    console.log(`  GET  ${protocol}://localhost:${PORT}/admin/queues - Bull Board dashboard`);
    console.log('');
  });
}).catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (err: Error) => {
  console.error('Unhandled Promise Rejection:', err);
  process.exit(1);
});

// Handle uncaught exceptions
process.on('uncaughtException', (err: Error) => {
  console.error('Uncaught Exception:', err);
  process.exit(1);
});

export default app;
