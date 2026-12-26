import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const plex = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-plex-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'NexCove Ledger', template: '%s · NexCove Ledger' },
  description: 'Internal financial operations for NexCove Technologies.',
  robots: { index: false, follow: false },
  icons: { icon: '/icon.svg', apple: { url: '/icons/apple-touch-icon.png', sizes: '180x180' } },
  // iPad and iPhone: the name under the icon, and full screen when opened from it.
  appleWebApp: { capable: true, title: 'NexCove', statusBarStyle: 'default' },
  other: { 'apple-mobile-web-app-capable': 'yes' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#171717' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className={`${inter.variable} ${plex.variable}`}>
      <body>{children}</body>
    </html>
  );
}
