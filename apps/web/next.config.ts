import type { NextConfig } from 'next';

// On Vercel the API address must be set.
if (process.env.VERCEL && !process.env.API_URL) {
  throw new Error('Set API_URL in this Vercel project to the URL of the NexCove Ledger API deployment.');
}
// Where the API is.
const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

// Web app settings.
const nextConfig: NextConfig = {
  // Do not advertise the framework.
  poweredByHeader: false,
  // Extra checks in development.
  reactStrictMode: true,
  // The browser only ever calls /api/*; this keeps the auth cookie first-party and avoids CORS.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/:path*` }];
  },
  // headers: security headers on every page.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Not in frames.
          { key: 'X-Frame-Options', value: 'DENY' },
          // No file type guessing.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Send less referrer information.
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // No camera, microphone or location.
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
