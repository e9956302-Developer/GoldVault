import type { MetadataRoute } from 'next';

// PWA manifest (owner, 15 Dec 2026): gold vault app icon for browser
// tab, bookmark and home-screen install. Icon files live in
// public/brand/ and travel as base64 chunks reassembled at Docker
// build time (text-only push channel), like the promo videos.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'GoldVault',
    short_name: 'GoldVault',
    description: 'GoldVault Jewellers POS',
    start_url: '/',
    display: 'standalone',
    background_color: '#1c1508',
    theme_color: '#1c1508',
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
