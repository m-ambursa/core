import type { MetadataRoute } from 'next';

/** Lets the app be added to a home screen. "/" sends each role to its own first page. */
export default function manifest(): MetadataRoute.Manifest {
  // App details.
  return {
    id: '/',
    name: 'NexCove Ledger',
    short_name: 'NexCove',
    description: 'NexCove Command centre and Ledger.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#171717',
    theme_color: '#171717',
    lang: 'en-GB',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
