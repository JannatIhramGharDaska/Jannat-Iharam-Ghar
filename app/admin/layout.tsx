import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  manifest: '/admin/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'JIG Admin' },
  icons: {
    icon: '/favicon.ico',
    apple: '/favicon-96x96.png',
  },
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return children;
}
