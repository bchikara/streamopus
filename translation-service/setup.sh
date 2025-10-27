#!/bin/bash

echo "🌐 Setting up Translation Service..."
echo ""

# Create virtual environment
echo "📦 Creating virtual environment..."
python3 -m venv venv

# Activate virtual environment
echo "🔌 Activating virtual environment..."
source venv/bin/activate

# Upgrade pip
echo "⬆️  Upgrading pip..."
pip install --upgrade pip

# Install dependencies
echo "📥 Installing dependencies..."
pip install -r requirements.txt

echo ""
echo "✅ Translation service setup complete!"
echo ""
echo "To start the service, run:"
echo "  source venv/bin/activate"
echo "  python app.py"
echo ""
