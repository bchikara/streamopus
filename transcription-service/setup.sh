#!/bin/bash

echo "🎤 Setting up Whisper Transcription Service"
echo "==========================================="

# Check Python version
if ! command -v python3 &> /dev/null; then
    echo "❌ Python 3 is not installed. Please install Python 3.8 or higher."
    exit 1
fi

PYTHON_VERSION=$(python3 --version | cut -d ' ' -f 2 | cut -d '.' -f 1,2)
echo "✅ Python version: $PYTHON_VERSION"

# Check ffmpeg
if ! command -v ffmpeg &> /dev/null; then
    echo "⚠️  ffmpeg is not installed. Whisper requires ffmpeg."
    echo "   Install with: brew install ffmpeg (macOS) or apt-get install ffmpeg (Linux)"
    exit 1
fi
echo "✅ ffmpeg installed"

# Create virtual environment
echo ""
echo "📦 Creating virtual environment..."
python3 -m venv venv

# Activate virtual environment
echo "🔧 Activating virtual environment..."
source venv/bin/activate

# Upgrade pip
echo "⬆️  Upgrading pip..."
pip install --upgrade pip

# Install dependencies
echo "📥 Installing dependencies..."
echo "   This may take a few minutes..."
pip install -r requirements.txt

echo ""
echo "✅ Setup complete!"
echo ""
echo "🎤 Whisper Transcription Service is ready!"
echo ""
echo "To start the service:"
echo "  1. source venv/bin/activate"
echo "  2. python app.py"
echo ""
echo "Service will run on http://localhost:5002"
echo ""
echo "Note: The Whisper 'small' model (~244 MB) will be downloaded on first use."
