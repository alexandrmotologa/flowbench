import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.resolve(__dirname, '../..'),
  transpilePackages: [
    '@flowbench/workflow',
    '@flowbench/metrics',
    '@flowbench/runner',
    '@flowbench/optimizer',
    '@flowbench/exporters',
  ],
};

export default nextConfig;
