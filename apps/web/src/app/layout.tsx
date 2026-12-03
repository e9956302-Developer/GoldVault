import './globals.css';
import type { ReactNode } from 'react';
import AutoFocusFirst from '@/components/auto-focus';

export const metadata = { title: 'GoldVault', description: 'GoldVault Jewellers POS' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500;600&family=Fira+Sans:wght@300;400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <AutoFocusFirst />
        {children}
      </body>
    </html>
  );
}
