#!/usr/bin/env bash
# Makes the local HTTPS certificate the web app (frontend/server.js) and the API
# (backend/src/server.ts) use: certs/cert.pem and certs/key.pem, valid for
# localhost, 127.0.0.1 and this machine's LAN address (so a phone on the same
# Wi-Fi can join). Never committed: each machine and CI makes its own.
# Trust it once so Safari and Chrome stop refusing it (asks for your password):
#   security add-trusted-cert -r trustRoot -k ~/Library/Keychains/login.keychain-db certs/cert.pem
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p certs
IP="$( (ipconfig getifaddr en0 || hostname -I | awk '{print $1}') 2>/dev/null || true)"
SAN="DNS:localhost,IP:127.0.0.1,IP:::1${IP:+,IP:$IP}"
CNF="$(mktemp)"
cat > "$CNF" <<CONF
[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=Cue local development
O=Cue dev
[ext]
subjectAltName=$SAN
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
CONF
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 397 -keyout certs/key.pem -out certs/cert.pem -config "$CNF" 2>/dev/null
rm -f "$CNF"
echo "Made certs/cert.pem for $SAN, valid until $(openssl x509 -in certs/cert.pem -noout -enddate | cut -d= -f2)"
