import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import './globals.css';
import { BackgroundFX } from '@/components/background-fx';
import { PlayerDock } from '@/components/player-dock';
import { FullPlayer } from '@/components/full-player';
import { DownloadToast } from '@/components/download-toast';
import { AudioEngine } from '@/components/audio-engine';
import { NowPlayingNotification } from '@/components/now-playing-notification';
import { ThemeSync } from '@/components/theme-sync';
import { PWAManager } from '@/components/pwa-manager';

export const metadata: Metadata = {
  title: 'Pulse — музыка без границ',
  description: 'Музыка, альбомы и радио. Сохраняй любимые треки для прослушивания без сети.',
  applicationName: 'Pulse',
  manifest: '/manifest.webmanifest',
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'),
  appleWebApp: {
    capable: true,
    title: 'Pulse',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '64x64' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  formatDetection: { telephone: false },
  other: {
    'apple-mobile-web-app-capable': 'yes',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#08080d',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <head>
        <link rel="preconnect" href="https://api.audius.co" />
      </head>
      <body className="bg-[#050508] font-sans text-white antialiased">
        <BackgroundFX />

        <div className="relative z-10 mx-auto flex min-h-dvh w-full app-frame max-w-[1080px] flex-col bg-[#08080d]/85 shadow-[0_0_120px_rgba(0,0,0,0.65)] backdrop-blur-[2px] md:border-x md:border-white/[0.06]">
          <main className="flex-1 pb-[calc(11rem+env(safe-area-inset-bottom))]">{children}</main>
        </div>
        <PlayerDock />
        <FullPlayer />
        <DownloadToast />
        <AudioEngine />
        <NowPlayingNotification />

        <ThemeSync />
        <PWAManager />
      </body>
    </html>
  );
}
