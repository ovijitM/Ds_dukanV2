import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@dsdukan/shared'],
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
