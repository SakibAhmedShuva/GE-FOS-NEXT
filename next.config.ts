import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['argon2', 'playwright', 'pdf-parse', 'exceljs'],
  images: {
    unoptimized: true,
  },
  experimental: {
    optimizePackageImports: [
      'lucide-react',
      '@tanstack/react-table',
      '@dnd-kit/core',
      '@dnd-kit/sortable',
      '@dnd-kit/utilities',
      'zod',
    ],
    serverActions: {
      bodySizeLimit: '16mb',
    },
  },
};

export default nextConfig;
