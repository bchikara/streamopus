#!/bin/bash

echo "🎙️  Starting Free AI Voice Service"
echo "==================================="
echo ""

# Check if Python 3.11 is available
if command -v python3.11 &> /dev/null; then
    PYTHON_CMD="python3.11"
    echo "✅ Using Python 3.11"
elif command -v python3 &> /dev/null; then
    PYTHON_VERSION=$(python3 --version 2>&1 | awk '{print $2}')
    MAJOR=$(echo $PYTHON_VERSION | cut -d. -f1)
    MINOR=$(echo $PYTHON_VERSION | cut -d. -f2)

    if [ "$MAJOR" -eq 3 ] && [ "$MINOR" -ge 9 ] && [ "$MINOR" -le 11 ]; then
        PYTHON_CMD="python3"
        echo "✅ Using Python $PYTHON_VERSION"
    else
        echo "❌ ERROR: Need Python 3.9-3.11, found $PYTHON_VERSION"
        echo "Please use: python3.11 app.py"
        exit 1
    fi
else
    echo "❌ Python not found!"
    exit 1
fi

echo ""
echo "🚀 Starting service on http://0.0.0.0:5001"
echo "   (Using port 5001 - avoiding 5000/AirPlay and 8000/Node)"
echo ""
echo "Press Ctrl+C to stop"
echo ""

$PYTHON_CMD app.py
