/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
      {
        protocol: 'http',
        hostname: '**',
      },
    ],
  },
  // The trading-sim pages were removed (2026-12); old bookmarks land somewhere useful.
  async redirects() {
    const toInventory = ['/dashboard', '/trading', '/trading/:path*', '/wallet', '/portfolio', '/opportunities', '/deals', '/alerts', '/watchlists', '/add-card', '/players/:path*'];
    return [
      ...toInventory.map((source) => ({ source, destination: '/inventory', permanent: false })),
      { source: '/slab-lookup', destination: '/scan', permanent: false },
      { source: '/import', destination: '/reconcile', permanent: false },
    ];
  },
};

module.exports = nextConfig;
