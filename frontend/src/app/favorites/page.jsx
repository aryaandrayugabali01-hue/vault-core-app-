'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { WEB_ROUTES, catalogHref } from '../../lib/routes.js';
import { getFavoriteProductIds, toggleFavoriteProduct } from '../../lib/favorites.js';
import { CustomerHeaderAction, CustomerStoreHeader, NavigationIcon } from '../../components/store-navigation.jsx';
import './page.css';

const API = process.env.NEXT_PUBLIC_API_BASE_URL || {};
const GAME_ART = {
  MLBB:'/assets/03-categories/category-mlbb.png',
  FF:'/assets/03-categories/category-free-fire.png',
  ROBLOX:'/assets/03-categories/category-roblox.png',
  GI:'/assets/03-categories/category-genshin.png'
};
const formatIdr = (value) => 'Rp' + Number(value || 0).toLocaleString('id-ID');

export const metadata = {
  title: 'Favorit | VAULT CORE',
  description: 'Produk game yang disimpan ke daftar favorit VAULT CORE.'
};

export default function FavoritesPage() {
  const [variants, setVariants] = useState([]);
  const [favoriteIds, setFavoriteIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const syncFavorites = useCallback(() => setFavoriteIds(getFavoriteProductIds()), []);

  useEffect(() => {
    syncFavorites();
    window.addEventListener('vaultcore:favorites-changed', syncFavorites);
    window.addEventListener('storage', syncFavorites);
    let alive = true;
    fetch(API + '/api/catalog/v4/variants', { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Katalog belum dapat dimuat.');
        return Array.isArray(data.variants) ? data.variants : [];
      })
      .then((data) => { if (alive) setVariants(data); })
      .catch((cause) => { if (alive) setError(cause.message || 'Produk favorit belum dapat dimuat.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => {
      alive = false;
      window.removeEventListener('vaultcore:favorites-changed', syncFavorites);
      window.removeEventListener('storage', syncFavorites);
    };
  }, [syncFavorites]);

  const products = useMemo(() => {
    const byId = new Map();
    for (const variant of variants) {
      for (const sku of Array.isArray(variant.skus) ? variant.skus : []) {
        const id = String(sku.id);
        if (!favoriteIds.includes(id) || byId.has(id)) continue;
        byId.set(id, {
          ...sku,
          id: Number(sku.id),
          game_code: variant.game_code,
          game: variant.game,
          group: variant.category
        });
      }
    }
    return favoriteIds.map((id) => byId.get(id)).filter(Boolean);
  }, [variants, favoriteIds]);

  const removeFavorite = (id) => setFavoriteIds(toggleFavoriteProduct(id));

  return (
    <main className="vc-favorites-page">
      <CustomerStoreHeader>
        <CustomerHeaderAction href={WEB_ROUTES.orders} icon="receipt" label="Riwayat pesanan"/>
        <CustomerHeaderAction href={WEB_ROUTES.account} icon="user" label="Profile"/>
      </CustomerStoreHeader>
      <section className="vc-favorites-content">
        <header className="vc-favorites-heading">
          <span className="vc-favorites-eyebrow">DISIMPAN DI PERANGKAT INI</span>
          <h1>Favorit<span>.</span></h1>
          <p>Produk pilihan yang Anda simpan untuk dilihat kembali.</p>
        </header>
        {loading ? (
          <div className="vc-favorites-state" role="status">Memuat produk favorit…</div>
        ) : error ? (
          <div className="vc-favorites-state is-error" role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => window.location.reload()}>Coba lagi</button>
          </div>
        ) : products.length ? (
          <div className="vc-favorites-grid">
            {products.map((product) => {
              const href = catalogHref({ game: product.game_code, group: product.group, product: product.id });
              const indent = ['INDEN','INDENT'].includes(String(product.availability_mode || '').toUpperCase());
              const available = product.is_available === true && product.is_website_purchaseable === true
                && Number(product.sale_price_idr) > 0;
              return (
                <article className="vc-favorite-card" key={product.id}>
                  <a className="vc-favorite-card-link" href={href}>
                    <span className="vc-favorite-art">
                      <img src={product.image_url || GAME_ART[product.game_code] || GAME_ART.MLBB} alt="" loading="lazy"/>
                      <span className={'vc-favorite-status' + (available ? ' is-ready' : ' is-muted')}>{indent ? 'Inden' : available ? 'Ready' : 'Tidak tersedia'}</span>
                    </span>
                    <span className="vc-favorite-copy">
                      <small>{product.game} · {product.group}</small>
                      <strong>{product.name}</strong>
                      <span>{formatIdr(product.sale_price_idr)}</span>
                    </span>
                  </a>
                  <div className="vc-favorite-card-actions">
                    <a href={href}>Lihat detail <b>›</b></a>
                    <button type="button" onClick={() => removeFavorite(product.id)} aria-label={'Hapus ' + product.name + ' dari favorit'}>
                      <NavigationIcon name="heart-filled"/> Hapus
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="vc-favorites-empty">
            <span><NavigationIcon name="heart"/></span>
            <strong>Belum ada produk favorit</strong>
            <p>Simpan produk dari halaman Home atau Katalog untuk menemukannya kembali di sini.</p>
            <a href={WEB_ROUTES.catalog}>Jelajahi katalog</a>
          </div>
        )}
      </section>
    </main>
  );
}
