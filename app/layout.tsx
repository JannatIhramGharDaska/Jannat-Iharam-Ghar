import type { Metadata } from 'next';
import { Suspense } from 'react';
import TrackingPreferences from '@/components/TrackingPreferences';
import './globals.css';
import { SITE_URL } from '@/lib/seo';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import FloatingWhatsApp from '@/components/FloatingWhatsApp';
import { CartProvider } from '@/lib/cart-context';
import { WishlistProvider } from '@/lib/wishlist-context';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Jannat Ihram Ghar | Ihram, Abayas & Umrah Essentials Pakistan',
    template: '%s | Jannat Ihram Ghar',
  },
  description:
    'Shop Ihram towel sets, Abayas, non-alcoholic Ittar, Sidr Honey, Sunnah Talbeena and Prayer Mats at Jannat Ihram Ghar. Cash on Delivery across Pakistan.',
  applicationName: 'Jannat Ihram Ghar',
  icons: {
    icon: [
      { url: '/favicon.ico', type: 'image/x-icon' },
      { url: '/favicon-96x96.png', type: 'image/png', sizes: '96x96' },
    ],
  },
  keywords: [
    'Jannat Ihram Ghar',
    'Ihram Pakistan',
    'Umrah essentials Pakistan',
    'Hajj supplies Pakistan',
    'Abayas Pakistan',
    'Ittar Pakistan',
    'Prayer mats Pakistan',
  ],
  openGraph: {
    type: 'website',
    siteName: 'Jannat Ihram Ghar',
    title: 'Jannat Ihram Ghar | Ihram, Abayas & Umrah Essentials',
    description:
      'Discover premium Ihram, Abayas, Ittar, Prayer Mats and other Islamic essentials with Cash on Delivery across Pakistan.',
    locale: 'en_PK',
  },
  twitter: {
    card: 'summary',
    title: 'Jannat Ihram Ghar | Islamic & Umrah Essentials',
    description:
      'Shop Ihram, Abayas, Ittar, Prayer Mats and more across Pakistan.',
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="flex flex-col min-h-screen font-sans">
        <CartProvider>
          <WishlistProvider>
            <Navbar />
            <Suspense fallback={null}><TrackingPreferences /></Suspense>
            <main className="flex-grow">{children}</main>
            <Footer />
            <FloatingWhatsApp />
          </WishlistProvider>
        </CartProvider>
      </body>
    </html>
  );
}
