import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  outputFileTracingIncludes: { '/*': ['./certs/prod-ca-2021.crt'] },
  async headers() {
    return ['/sw.js', '/manifest.webmanifest'].map(source => ({
      source, headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }],
    }));
  },
};
export default nextConfig;
