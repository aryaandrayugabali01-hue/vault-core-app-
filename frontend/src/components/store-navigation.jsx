'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { WEB_ROUTES } from '../lib/routes.js';

function NavigationIcon({ name }) {
  const common = { viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', strokeWidth:1.8, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true };
  if (name === 'search') return <svg {...common}><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg>;
  if (name === 'bell') return <svg {...common}><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>;
  if (name === 'cart') return <svg {...common}><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.4a2 2 0 0 0 1.9-1.4L21 9H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg>;
  if (name === 'user') return <svg {...common}><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20c.8-3.4 3.2-5.2 7.5-5.2s6.7 1.8 7.5 5.2"/></svg>;
  if (name === 'home') return <svg {...common}><path d="m3.5 10 8.5-7 8.5 7M5.5 9v11h13V9M9.5 20v-6h5v6"/></svg>;
  if (name === 'catalog') return <svg {...common}><rect x="3.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.2"/></svg>;
  if (name === 'category') return <svg {...common}><path d="m12 2.8 9.2 9.2-9.2 9.2L2.8 12z"/><circle cx="12" cy="12" r="2"/></svg>;
  if (name === 'help') return <svg {...common}><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.8-2.4A7.5 7.5 0 1 1 20 11.5Z"/><path d="M9 10a3 3 0 0 1 6 0c0 1.5-3 2-3 4M12 16.8h.01"/></svg>;
  if (name === 'receipt') return <svg {...common}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/></svg>;
  if (name === 'heart' || name === 'heart-filled') return <svg {...common}><path d="M20.8 8.8c0 5.1-8.8 11-8.8 11s-8.8-5.9-8.8-11a4.7 4.7 0 0 1 8.8-2.2 4.7 4.7 0 0 1 8.8 2.2Z"/></svg>;
  if (name === 'chevron') return <svg {...common}><path d="m9 18 6-6-6-6"/></svg>;
  return <svg {...common}><path d="M5 3.5h14v17H5zM8 8h8M8 12h8M8 16h5"/></svg>;
}

export { NavigationIcon };

export function CustomerStoreHeader({ children, searchSlot }) {
  return <header className={'dashboard-topbar customer-store-header' + (searchSlot ? ' has-search' : '')}>
    <a className="dashboard-brand" href={WEB_ROUTES.home} aria-label="VAULT CORE Beranda">
      <img src="/assets/01-brand/vaultcore-horizontal.svg" alt="VAULT CORE Digital Store"/>
    </a>
    {searchSlot}
    <div className="dashboard-header-actions customer-store-header-actions">{children}</div>
  </header>;
}

export function CustomerHeaderAction({ href, onClick, label, icon, badge }) {
  const content = <>
    <NavigationIcon name={icon}/>
    {badge !== undefined && <span className="customer-header-action-badge">{badge}</span>}
  </>;
  const shared = {
    className: "customer-header-action",
    "aria-label": label,
    title: label
  };
  return href
    ? <a {...shared} href={href}>{content}</a>
    : <button {...shared} type="button" onClick={onClick}>{content}</button>;
}

export function StoreHeader({ searchValue, onSearchChange, searchPlaceholder = 'Cari akun game, hero, skin, bundle...', centerLabel, rightSlot, onSearchSubmit }) {
  return <header className="dashboard-topbar">
    <a className="dashboard-brand" href={WEB_ROUTES.home} aria-label="VAULT CORE Beranda">
      <img src="/assets/01-brand/vaultcore-horizontal.svg" alt="VAULT CORE Digital Store"/>
    </a>
    {centerLabel
      ? <div className="dashboard-header-label">{centerLabel}</div>
      : <form className="dashboard-search" action={WEB_ROUTES.catalog} method="get" role="search" onSubmit={onSearchSubmit ? (event) => { event.preventDefault(); onSearchSubmit(); } : undefined}>
          <NavigationIcon name="search"/>
          <input type="search" name="q" placeholder={searchPlaceholder} aria-label="Cari produk katalog" value={searchValue} onChange={onSearchChange ? (event) => onSearchChange(event.target.value) : undefined}/>
          <button type="submit" aria-label="Cari"><NavigationIcon name="search"/></button>
        </form>}
    <div className="dashboard-header-actions">{rightSlot}</div>
  </header>;
}

export function StoreBottomNav({ active = 'dashboard', embedded = false }) {
  const accountView = active === 'owner';
  const selected = {
    dashboard: active === 'dashboard',
    catalog: active === 'catalog' || active === 'categories',
    favorites: active === 'favorites',
    transactions: active === 'transactions',
    help: active === 'help',
    account: accountView || active === 'account'
  };
  const ownerItems = [
    { id: 'dashboard', label: 'Beranda', icon: 'home', href: WEB_ROUTES.home },
    { id: 'catalog', label: 'Produk', icon: 'catalog', href: WEB_ROUTES.catalog },
    { id: 'help', label: 'Bantuan', icon: 'help', href: WEB_ROUTES.support },
    { id: 'account', label: 'Akun', icon: 'user', href: WEB_ROUTES.owner }
  ];
  const customerItems = [
    { id: 'dashboard', label: 'Home', icon: 'home', href: WEB_ROUTES.home },
    { id: 'favorites', label: 'Favorit', icon: 'heart', href: WEB_ROUTES.favorites },
    { id: 'transactions', label: 'My Orders', icon: 'receipt', href: WEB_ROUTES.orders },
    { id: 'account', label: 'Profile', icon: 'user', href: WEB_ROUTES.account }
  ];
  const items = accountView ? ownerItems : customerItems;
  return <nav className={'dashboard-bottom-nav' + (embedded ? ' dashboard-bottom-nav-embedded' : '')} aria-label="Navigasi utama">
    {items.map((item) => <a key={item.id} className={selected[item.id] ? 'active' : ''} href={item.href} aria-current={selected[item.id] ? 'page' : undefined}>
      <span className="dashboard-bottom-nav-icon"><span className="dashboard-bottom-nav-icon-inner"><NavigationIcon name={item.icon}/></span></span>
      <span className="dashboard-bottom-nav-label">{item.label}</span>
    </a>)}
  </nav>;
}
export function StoreFooter() {
  const links = [
    { label: 'Katalog', href: WEB_ROUTES.catalog },
    { label: 'Kategori', href: WEB_ROUTES.homeCategories },
    { label: 'Cara Beli', href: WEB_ROUTES.catalogBuyGuide },
    { label: 'Syarat & Ketentuan', href: WEB_ROUTES.terms },
    { label: 'Kebijakan Refund', href: WEB_ROUTES.refund }
  ];
  return <footer className="store-global-footer" aria-label="Informasi dan navigasi VAULT CORE">
    <div className="store-global-footer-inner">
      <div className="store-trust-strip" aria-label="Informasi layanan">
        <div className="store-trust-item"><span className="store-trust-icon trust-green" aria-hidden="true">◇</span><span>Info Produk</span></div>
        <span className="store-trust-divider" aria-hidden="true"/>
        <div className="store-trust-item"><span className="store-trust-icon trust-blue" aria-hidden="true">◎</span><span>Status Pesanan</span></div>
      </div>
      <div className="store-footer-columns">
        <section id="brand-identity" className="store-footer-brand">
          <a href={WEB_ROUTES.home} aria-label="VAULT CORE Beranda"><img src="/assets/01-brand/vaultcore-horizontal.svg" alt="VAULT CORE"/></a>
          <h2>Lebih Yakin Bersama <span>Vault Core</span></h2>
          <p>Jelajahi katalog melalui website atau Telegram Mini App. Website menerima QRIS dinamis dalam Rupiah. Telegram Mini App tetap menggunakan Telegram Stars (XTR).</p>
        </section>
        <nav className="store-footer-column" aria-label="Navigasi footer">
          <ul>{links.map(item=><li key={item.label}><a href={item.href}>{item.label}<NavigationIcon name="chevron"/></a></li>)}</ul>
        </nav>

      </div>
      <div className="store-global-footer-copy"><strong>Vault Core</strong><span>•</span>© {new Date().getFullYear()} - All Rights Reserved</div>
    </div>
  </footer>;
}

export function StoreChrome() {
  const pathname = usePathname() || '/';
  const [activeOverride, setActiveOverride] = useState(null);

  useEffect(() => {
    const syncHash = () => {
      const hash = window.location.hash;
      if (hash === '#catalog-footer-support' || hash === '#catalog-footer-buy-guide' || hash === '#catalog-footer-warranty') {
        setActiveOverride('help');
      } else if (hash === '#categories') {
        setActiveOverride('catalog');
      } else {
        setActiveOverride(null);
      }
    };
    const syncNavigationState = (event) => {
      const next = event.detail;
      if (next === 'account' || next === 'catalog' || next === 'favorites' || next === 'help' || next === 'transactions') setActiveOverride(next);
    };

    syncHash();
    window.addEventListener('hashchange', syncHash);
    window.addEventListener('vaultcore:navigation-active', syncNavigationState);
    return () => {
      window.removeEventListener('hashchange', syncHash);
      window.removeEventListener('vaultcore:navigation-active', syncNavigationState);
    };
  }, [pathname]);

  const active = pathname.startsWith('/admin')
    ? 'owner'
    : pathname.startsWith('/account')
      ? 'account'
      : pathname.startsWith('/orders')
        ? 'transactions'
        : pathname.startsWith('/favorites')
          ? 'favorites'
          : activeOverride || (pathname.startsWith('/catalog') ? 'catalog' : 'dashboard');

  const isOwnerPage = pathname.startsWith('/admin');
  const isAccountPage = pathname === '/account' || pathname.startsWith('/account/');
  const isCatalogPage = pathname.startsWith('/catalog');
  const isOrdersPage = pathname.startsWith('/orders');
  const isFavoritesPage = pathname.startsWith('/favorites');
  const isHomePage = pathname === '/';

  return <>
    {!isHomePage && !isOwnerPage && !isAccountPage && !isCatalogPage && !isOrdersPage && !isFavoritesPage && <StoreFooter/>}
    <div className="store-bottom-nav-shell">
      <StoreBottomNav active={active}/>
    </div>
  </>;
}
