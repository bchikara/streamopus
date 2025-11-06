#!/bin/bash

# Start all Opus Studio services
# Starts MediaMTX, Backend, and Frontend in parallel

set -e

cd "$(dirname "$0")"

echo "🎬 Starting Opus Studio"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# Function to check if port is in use
port_in_use() {
    lsof -i:$1 >/dev/null 2>&1
}

# Kill existing processes
echo "🧹 Cleaning up existing processes..."
pkill -9 mediamtx 2>/dev/null || true
lsof -ti:8000 | xargs kill -9 2>/dev/null || true  # Backend
lsof -ti:3000 | xargs kill -9 2>/dev/null || true  # Frontend
sleep 2

# 1. Start MediaMTX
echo "📡 Starting MediaMTX..."
mediamtx mediamtx.yml > mediamtx.log 2>&1 &
MEDIAMTX_PID=$!
sleep 2

if ! port_in_use 8889; then
    echo "❌ MediaMTX failed to start"
    exit 1
fi
echo "✅ MediaMTX running on http://localhost:8889 (PID: $MEDIAMTX_PID)"

# 2. Start Backend
echo "🔧 Starting Backend..."
cd backend
npm run dev > ../backend.log 2>&1 &
BACKEND_PID=$!
cd ..
echo "⏳ Waiting for backend to start..."
sleep 5

if ! port_in_use 8000; then
    echo "❌ Backend failed to start"
    echo "Check backend.log for errors"
    exit 1
fi
echo "✅ Backend running on http://localhost:8000 (PID: $BACKEND_PID)"

# 3. Start Frontend
echo "🎨 Starting Frontend..."
cd frontend
npm run dev > ../frontend.log 2>&1 &
FRONTEND_PID=$!
cd ..
echo "⏳ Waiting for frontend to start..."
sleep 8

if ! port_in_use 3000; then
    echo "❌ Frontend failed to start"
    echo "Check frontend.log for errors"
    exit 1
fi
echo "✅ Frontend running on http://localhost:3000 (PID: $FRONTEND_PID)"

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "✅ All services started successfully!"
echo ""
echo "Services:"
echo "  🎨 Frontend:  http://localhost:3000"
echo "  🔧 Backend:   http://localhost:8000"
echo "  📡 MediaMTX:  http://localhost:8889"
echo "  📊 API:       http://localhost:9997"
echo ""
echo "Logs:"
echo "  MediaMTX: tail -f mediamtx.log"
echo "  Backend:  tail -f backend.log"
echo "  Frontend: tail -f frontend.log"
echo ""
echo "Stop all:"
echo "  pkill mediamtx && pkill -f 'npm run dev'"
echo ""
echo "Press Ctrl+C to stop monitoring (services will keep running)"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

# Keep script running and tail all logs
tail -f mediamtx.log backend.log frontend.log
