// eslint-disable-next-line @typescript-eslint/no-require-imports -- CommonJS config file
const CopyPlugin = require('copy-webpack-plugin');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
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
    return [{ source: '/:path*', headers }];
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
    if (!isServer) {
      config.plugins.push(
        new CopyPlugin({
          patterns: [
            {
              from: '../node_modules/@mediapipe/selfie_segmentation',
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
