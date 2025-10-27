#!/bin/bash

echo "🌐 Starting Translation Service..."
echo ""

# Activate virtual environment
source venv/bin/activate

# Start the Flask app
python app.py
