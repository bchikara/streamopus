// eslint-disable-next-line @typescript-eslint/no-require-imports -- CommonJS config file
const path = require('path');

// The camera-effect models and MediaPipe's WASM are vendored in public/mediapipe and pinned by
// public/mediapipe/MANIFEST.json (lib/video/modelAssets.ts). Nothing at build time writes there:
// the old CopyPlugin copied @mediapipe/selfie_segmentation over the committed files on every build.
const MEDIAPIPE_HEADERS = [
  // Only Cue's own pages load these; a file opened on its own runs nothing.
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'Content-Security-Policy', value: "default-src 'none'; sandbox" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
];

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
  // Camera effects need no outside host when that step comes: models and WASM are
  // same-origin ('self'), and WASM compiling needs only 'wasm-unsafe-eval'.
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
      // Brand and caption fonts (public/fonts, app/fonts/LICENSES.md): Google's own files, kept a day.
      { source: '/fonts/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] },
      // Matching rules apply in order and a later one wins per header, so the specific rule comes last.
      { source: '/mediapipe/:file*', headers: [...MEDIAPIPE_HEADERS, { key: 'Cache-Control', value: 'public, max-age=86400' }] },
      // The runtime folder is versioned (tasks-vision-<version>), so it never changes under a URL.
      { source: '/mediapipe/tasks-vision-:version/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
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
}

module.exports = nextConfig
