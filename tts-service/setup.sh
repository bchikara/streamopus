#!/bin/bash

echo "🎙️  Free AI Voice Generation Setup"
echo "=================================="
echo ""

# Check if Python 3.11 is available
if command -v python3.11 &> /dev/null; then
    PYTHON_CMD="python3.11"
    PIP_CMD="pip3.11"
    echo "✅ Found Python 3.11"
elif command -v python3 &> /dev/null; then
    PYTHON_VERSION=$(python3 --version 2>&1 | awk '{print $2}')
    PYTHON_CMD="python3"
    PIP_CMD="pip3"
    echo "⚠️  Found Python $PYTHON_VERSION"

    # Check if version is compatible (3.9-3.11)
    MAJOR=$(echo $PYTHON_VERSION | cut -d. -f1)
    MINOR=$(echo $PYTHON_VERSION | cut -d. -f2)

    if [ "$MAJOR" -eq 3 ] && [ "$MINOR" -ge 9 ] && [ "$MINOR" -le 11 ]; then
        echo "✅ Python version is compatible"
    else
        echo ""
        echo "❌ ERROR: Coqui TTS requires Python 3.9-3.11"
        echo "   Your version: $PYTHON_VERSION"
        echo ""
        echo "Please install Python 3.11:"
        echo "   brew install python@3.11"
        echo ""
        echo "Then use this command instead:"
        echo "   python3.11 -m pip install -r requirements.txt"
        exit 1
    fi
else
    echo "❌ Python 3 not found!"
    echo "Please install Python 3.11:"
    echo "   brew install python@3.11"
    exit 1
fi

# Install dependencies
echo ""
echo "📥 Installing dependencies..."
echo "⏰ This will take 5-10 minutes on first run (downloading AI models)"
echo ""
$PIP_CMD install -r requirements.txt

echo ""
echo "✅ Setup complete!"
echo ""
echo "🚀 To start the service, run:"
echo "   python3 app.py"
echo ""
echo "📝 The service will be available at:"
echo "   http://localhost:5000"
echo ""
echo "🧪 Test it with:"
echo "   curl -X POST http://localhost:5000/generate \\"
echo "     -H 'Content-Type: application/json' \\"
echo "     -d '{\"text\": \"Hello world\", \"voiceId\": \"jenny\"}' \\"
echo "     --output test.wav"
echo ""
echo "🎯 Available voices: jenny, mary, male-1, multi-male, multi-female"
echo ""
