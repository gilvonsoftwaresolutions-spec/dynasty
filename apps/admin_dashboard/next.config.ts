import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Only the server images (deploy/Dockerfile) set this; local runs are unchanged.
  output: process.env.NEXT_STANDALONE ? 'standalone' : undefined,
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
};

export default nextConfig;
