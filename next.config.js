/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: {
    // ESLint 9 (flat config) is incompatible with Next.js's internal lint runner.
    // Run linting separately with `npm run lint` instead.
    ignoreDuringBuilds: true,
  },
  async redirects() {
    return [
      // Hotel Reservations moved from Manage to its own Hotel section
      { source: "/manage/hotel-reservations", destination: "/hotel/reservations", permanent: false },
      { source: "/manage/products", has: [{ type: "query", key: "location", value: "[Hh]otel" }], destination: "/hotel/products", permanent: false },
    ];
  },
};

module.exports = nextConfig;
