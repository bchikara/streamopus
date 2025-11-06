#!/bin/bash

# Generate self-signed certificate for local development
# This allows HTTPS access from other devices on the local network

echo "🔐 Generating self-signed certificate for local development..."

# Create certs directory if it doesn't exist
mkdir -p certs

# Generate private key and certificate
openssl req -x509 -newkey rsa:4096 -keyout certs/key.pem -out certs/cert.pem -days 365 -nodes \
  -subj "/C=US/ST=Development/L=Local/O=Opus/CN=192.168.1.66" \
  -addext "subjectAltName=IP:192.168.1.66,DNS:localhost"

echo "✅ Certificate generated!"
echo ""
echo "📁 Files created:"
echo "   - certs/key.pem  (private key)"
echo "   - certs/cert.pem (certificate)"
echo ""
echo "⚠️  Note: This is a self-signed certificate. You'll need to:"
echo "   1. Accept the security warning in your browser"
echo "   2. Or install cert.pem as a trusted certificate on your device"
echo ""
echo "🚀 Next steps:"
echo "   1. Update your Next.js config to use HTTPS"
echo "   2. Access via: https://192.168.1.66:3000"
