import './globals.css';
import './mobile-app.css';
import Script from 'next/script';
import { StoreChrome } from '../components/store-navigation.jsx';

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover'
};

export const metadata = {
  title: 'VAULT CORE | Lebih Yakin Bersama Vault Core',
  description: 'Lebih Yakin Bersama Vault Core. Harga website dalam IDR dengan pembayaran QRIS; Telegram Mini App tetap menggunakan Telegram Stars (XTR).',
  icons: {
    icon: '/assets/01-brand/favicon.svg',
    shortcut: '/assets/01-brand/favicon.png',
    apple: '/assets/01-brand/pwa-icon-192.png'
  },
  openGraph: {
    title: 'VAULT CORE | Lebih Yakin Bersama Vault Core',
    description: 'Katalog akun game VAULT CORE dengan harga IDR dan pembayaran QRIS pada website.',
    images: [{ url: '/assets/09-social/og-cover-1200x630.jpg', width: 1200, height: 630, alt: 'VAULT CORE' }]
  }
};

export default function RootLayout({ children }) {
  return (
    <html lang="id">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&display=swap" rel="stylesheet" />
        <link rel="stylesheet" href="/vault-core-premium.css?v=20261220-profile-auth-clean-layout" />
      </head>
      <body>
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <div className="vc-mobile-app">
          {children}
          <StoreChrome />
        </div>
      </body>
    </html>
  );
}
