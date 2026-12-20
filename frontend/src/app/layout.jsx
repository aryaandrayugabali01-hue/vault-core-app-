import './globals.css';
import './mobile-app.css';
import Script from 'next/script';
import { StoreChrome } from '../components/store-navigation.jsx';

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
    <html lang="id" data-bs-theme="dark">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&display=swap" rel="stylesheet" />
        <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.9/dist/css/bootstrap.min.css" rel="stylesheet" integrity="sha384-yEPZ7jP9S0QKiUQ0m3jjsO4ProIW7wvR9gXkI7JOGa2XVsw53Yke2bsdkBbjmmiX" crossOrigin="anonymous" />
        <link rel="stylesheet" href="/vault-core-premium.css?v=20261220-profile-auth-clean-layout" />
        <link rel="stylesheet" href="/custom.css?v=20261220-bootstrap-53-layout-v1" />
      </head>
      <body>
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <Script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.9/dist/js/bootstrap.bundle.min.js" integrity="sha384-WyOxWvTyr1QaMPfiPJSv76iReVthorl5uWlFtZPyK0IEB0hGzo9y5Bp9mYanr8Bu" crossOrigin="anonymous" strategy="afterInteractive" />
        <div className="vc-mobile-app">
          {children}
          <StoreChrome />
        </div>
      </body>
    </html>
  );
}
