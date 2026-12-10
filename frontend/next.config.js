// eslint-disable-next-line @typescript-eslint/no-require-imports -- CommonJS config file
const CopyPlugin = require('copy-webpack-plugin');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- CommonJS config file
const path = require('path');

// MediaPipe's selfie segmentation files, wherever npm put the package (the workspace root in this
// repo and in the Docker build, frontend/node_modules in a frontend-only install). The copies in
// public/mediapipe are committed, so a missing package only skips the refresh.
function mediapipeDir() {
  try { return path.dirname(require.resolve('@mediapipe/selfie_segmentation/package.json')); } catch { return null; }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The Node container (frontend/Dockerfile) sets NEXT_OUTPUT=standalone: a self-contained server.js
  // with only the files it needs (traced from the workspace root, where npm hoists packages).
  // Vercel and `next start` leave it unset.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone', outputFileTracingRoot: path.join(__dirname, '..') } : {}),
  // Every page: never framed by another site (clickjacking), no sniffing, a
  // trimmed referrer, camera/mic/screen only for Cue itself, HTTPS pinned in
  // production. Scripts are not restricted here: Next.js, LiveKit and Google
  // sign-in need inline and remote scripts; that is a later, tested step.
  async headers() {
    const headers = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()' },
    ];
    if (process.env.NODE_ENV === 'production') headers.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' });
    // The embeddable player (/embed/<id>) is the one page other sites may frame: middleware.ts sets its
    // frame-ancestors from the host's allowed sites; every other header stays, nothing else changes.
    // Framed on someone else's page it never needs a camera or mic.
    const embed = [
      ...headers.filter((h) => !['X-Frame-Options', 'Content-Security-Policy', 'Permissions-Policy'].includes(h.key)),
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), display-capture=(), geolocation=(), payment=(), usb=()' },
    ];
    return [
      { source: '/:path((?!embed/).*)', headers },
      { source: '/embed/:path*', headers: embed },
    ];
  },
  images: {
    domains: ['localhost'],
  },
  // Increase body size limit for Server Actions (default is 1MB)
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  webpack: (config, { isServer }) => {
    // Only copy files on client-side builds
    const mediapipe = mediapipeDir();
    if (!isServer && mediapipe) {
      config.plugins.push(
        new CopyPlugin({
          patterns: [
            {
              from: mediapipe,
              to: '../public/mediapipe/selfie_segmentation',
              globOptions: {
                ignore: ['**/package.json'],
              },
            },
          ],
        })
      );
    }
    return config;
  },
}

module.exports = nextConfig
