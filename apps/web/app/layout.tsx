import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Inter } from 'next/font/google';
import './globals.css';
import { FileViewer } from '@/components/FileViewer';

// Main font.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
// Number font.
const plex = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-plex-mono',
  display: 'swap',
});

// Page titles and icons.
export const metadata: Metadata = {
  title: { default: 'NexCove Ledger', template: '%s · NexCove Ledger' },
  description: 'Internal financial operations for NexCove Technologies.',
  robots: { index: false, follow: false },
  icons: { icon: '/icon.svg', apple: { url: '/icons/apple-touch-icon.png', sizes: '180x180' } },
  // iPad and iPhone: the name under the icon, and full screen when opened from it.
  appleWebApp: { capable: true, title: 'NexCove', statusBarStyle: 'default' },
  other: { 'apple-mobile-web-app-capable': 'yes' },
};

// Screen size and colour.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#171717' };

// RootLayout: the frame around every page.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className={`${inter.variable} ${plex.variable}`}>
      <body>
        {children}
        {/* Shows files in the home-screen app. */}
        <FileViewer />
      </body>
    </html>
  );
}
