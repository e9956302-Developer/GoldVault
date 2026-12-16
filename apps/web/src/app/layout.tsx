import './globals.css';
import type { ReactNode } from 'react';
import AutoFocusFirst from '@/components/auto-focus';
import FaviconWheel from '@/components/favicon-wheel';

export const metadata = {
  title: 'GoldVault',
  description: 'GoldVault — Every gram. Every rupee. Accounted. Jewellers POS',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/brand/icon-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/brand/icon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/icon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Light/Dark mode (owner, 16 Dec 2026): paint the saved mode
            before first paint — no flash. Default Light. The shell
            confirms the per-account choice from /auth/me. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var m=window.localStorage.getItem('gv-mode');document.documentElement.setAttribute('data-gv-mode',m==='dark'?'dark':'light');}catch(e){document.documentElement.setAttribute('data-gv-mode','light');}})();`,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500;600&family=Fira+Sans:wght@300;400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <AutoFocusFirst />
        <FaviconWheel />
        {children}
      </body>
    </html>
  );
}
