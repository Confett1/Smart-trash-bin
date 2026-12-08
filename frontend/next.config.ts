import type { NextConfig } from "next";
import { hostname, networkInterfaces } from "node:os";

const backendOrigin = (process.env.BACKEND_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');

function localDevOrigins() {
  const origins = new Set([
    'localhost',
    '127.0.0.1',
    '192.168.254.156',
    '192.168.254.*',
    '*.trycloudflare.com',
    '172.20.10.*',
    '169.254.5.*',
    '192.168.43.*',
    '192.168.137.*',
  ]);

  const host = hostname();
  origins.add(host);
  origins.add(`${host}.local`);

  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        origins.add(entry.address);
      }
    }
  }

  return [...origins];
}

const nextConfig: NextConfig = {
  allowedDevOrigins: localDevOrigins(),
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${backendOrigin}/api/:path*`,
      },
    ];
  },
  async redirects() {
    return [
      {
        source: '/',
        destination: '/Landing-page',
        permanent: false,
      },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
