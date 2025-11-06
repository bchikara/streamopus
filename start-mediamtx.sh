#!/bin/bash

# Start MediaMTX for Opus Studio
# This script starts the MediaMTX server with the custom configuration

cd "$(dirname "$0")"

echo "🎬 Starting MediaMTX for Opus Studio..."
echo "📝 Using configuration: mediamtx.yml"
echo ""
echo "Endpoints:"
echo "  - WebRTC (WHIP/WHEP): http://localhost:8889"
echo "  - RTMP: rtmp://localhost:1935"
echo "  - HLS: http://localhost:8888"
echo "  - RTSP: rtsp://localhost:8554"
echo "  - API: http://localhost:9997"
echo ""
echo "Press Ctrl+C to stop"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

mediamtx mediamtx.yml
