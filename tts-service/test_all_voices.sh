#!/bin/bash

echo "🎙️  Testing All Free AI Voices"
echo "=============================="
echo ""

# Check if service is running
echo "📡 Checking if TTS service is running..."
if ! curl -s http://localhost:5001/health > /dev/null; then
    echo "❌ TTS service is not running!"
    echo ""
    echo "Please start it first:"
    echo "  cd /Users/vipul/Desktop/Project/Opus/tts-service"
    echo "  ./start.sh"
    echo ""
    echo "Or manually:"
    echo "  python3.11 app.py"
    exit 1
fi
echo "✅ Service is running!"
echo ""

# Test text
TEST_TEXT="Hello, this is a test of my voice. I can help you create professional voice overs for your content."

# Array of voices
declare -a voices=("jenny" "mary" "david" "alex" "sarah")
declare -a genders=("Female" "Female" "Male" "Male" "Female")

# Test each voice
for i in "${!voices[@]}"; do
    voice="${voices[$i]}"
    gender="${genders[$i]}"

    echo "🎤 Testing ${voice^} ($gender)..."

    curl -X POST http://localhost:5001/generate \
      -H "Content-Type: application/json" \
      -d "{\"text\": \"$TEST_TEXT\", \"voiceId\": \"$voice\"}" \
      --output "${voice}.wav" \
      --silent

    if [ -f "${voice}.wav" ]; then
        echo "✅ ${voice^} generated successfully!"
        echo "   Playing audio..."
        afplay "${voice}.wav"
        echo ""
    else
        echo "❌ Failed to generate ${voice^}"
        echo ""
    fi
done

echo "🎉 All tests complete!"
echo ""
echo "Generated files:"
ls -lh *.wav 2>/dev/null || echo "No files generated"
echo ""
echo "To listen again:"
echo "  afplay jenny.wav"
echo "  afplay mary.wav"
echo "  afplay david.wav"
echo "  afplay alex.wav"
echo "  afplay sarah.wav"
