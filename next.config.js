/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Runs instrumentation.ts at server start (the stream title check)
  experimental: { instrumentationHook: true },
  // The app uses plain <img>. This turns off the /_next/image endpoint, which would otherwise
  // fetch and decode files from remote hosts for anyone who asks.
  images: { unoptimized: true },
};

module.exports = nextConfig;
