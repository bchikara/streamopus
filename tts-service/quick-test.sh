#!/bin/bash

echo "🎙️  Quick Voice Test"
echo "==================="
echo ""

# Check if service is running
if ! curl -s http://localhost:5001/health > /dev/null 2>&1; then
    echo "Starting TTS service..."
    python3.11 app.py > /dev/null 2>&1 &
    SERVICE_PID=$!
    echo "Waiting for service to start..."
    sleep 5
    STARTED_SERVICE=true
else
    echo "✅ Service already running"
    STARTED_SERVICE=false
fi

# Test Jenny voice
echo ""
echo "🎤 Generating Jenny's voice..."
curl -X POST http://localhost:5001/generate \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello! I am Jenny, a free AI voice. Welcome to your voice generation service!", "voiceId": "jenny"}' \
  --output jenny-quick.wav \
  --silent

if [ -f "jenny-quick.wav" ]; then
    echo "✅ Success! Playing audio..."
    echo ""
    afplay jenny-quick.wav
    echo ""
    echo "🎉 FREE AI voice generation working!"
    echo ""
    echo "Try all voices: ./test_all_voices.sh"
else
    echo "❌ Failed to generate voice"
fi

# Cleanup
if [ "$STARTED_SERVICE" = true ]; then
    echo ""
    echo "Stopping service..."
    kill $SERVICE_PID 2>/dev/null
fi
