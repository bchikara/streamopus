const { createServer } = require('https');
const { parse } = require('url');
const next = require('next');
const fs = require('fs');
const path = require('path');
const os = require('os');

const dev = process.env.NODE_ENV !== 'production';
const hostname = '0.0.0.0'; // Listen on all network interfaces
// CUE_WEB_PORT lets a second stack (CI on spare ports, an isolated test run) sit beside the dev server.
const port = Number(process.env.CUE_WEB_PORT) || 3000;

// Turbopack compiles pages on demand several times faster than webpack in development
// (CUE_WEBPACK=1 falls back to webpack). Production builds are unchanged.
const app = next({ dev, hostname, port, turbopack: dev && process.env.CUE_WEBPACK !== '1' });
const handle = app.getRequestHandler();

// Load SSL certificate
const httpsOptions = {
  key: fs.readFileSync(path.join(__dirname, '../certs/key.pem')),
  cert: fs.readFileSync(path.join(__dirname, '../certs/cert.pem')),
};

// Get local network IP addresses
function getNetworkAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      // Skip internal and non-IPv4 addresses
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push(iface.address);
      }
    }
  }

  return addresses;
}

app.prepare().then(() => {
  createServer(httpsOptions, async (req, res) => {
    try {
      const parsedUrl = parse(req.url, true);
      await handle(req, res, parsedUrl);
    } catch (err) {
      console.error('Error occurred handling', req.url, err);
      res.statusCode = 500;
      res.end('internal server error');
    }
  })
    .once('error', (err) => {
      console.error(err);
      process.exit(1);
    })
    .listen(port, () => {
      const networkAddresses = getNetworkAddresses();

      console.log('');
      console.log('🔒 HTTPS Server Ready');
      console.log(`   Local:    https://localhost:${port}`);

      // Display all network addresses
      if (networkAddresses.length > 0) {
        networkAddresses.forEach((addr, index) => {
          const label = index === 0 ? 'Network:' : '         ';
          console.log(`   ${label}  https://${addr}:${port}`);
        });
      } else {
        console.log(`   Network:  (no network interfaces found)`);
      }

      console.log('');
      console.log('⚠️  Using self-signed certificate');
      console.log('   You may need to accept security warning in browser');
      console.log('');
      console.log('💡 All IP addresses above work! Use any of them.');
      console.log('');
    });
});
