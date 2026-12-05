import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  transpilePackages: ['@dsdukan/shared'],
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
