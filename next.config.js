/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The app uses plain <img>. This turns off the /_next/image endpoint, which would otherwise
  // fetch and decode files from remote hosts for anyone who asks.
  images: { unoptimized: true },
};

module.exports = nextConfig;
