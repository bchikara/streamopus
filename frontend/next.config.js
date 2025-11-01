const CopyPlugin = require('copy-webpack-plugin');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    domains: ['localhost'],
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
