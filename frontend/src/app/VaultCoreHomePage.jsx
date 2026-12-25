'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { WEB_ROUTES, catalogHref } from '../lib/routes.js';
import { CustomerHeaderAction, NavigationIcon } from '../components/store-navigation.jsx';
import { getFavoriteProductIds, toggleFavoriteProduct } from '../lib/favorites.js';
import { CATALOG_GROUP_ORDER, flattenCatalogProducts, getCatalogProductStatus } from '../lib/catalog-products.js';

const API = process.env.NEXT_PUBLIC_API_BASE_URL || '';
const GAME_CARDS = [
  { code:'MLBB', short:'MLBB', art:'/assets/03-categories/category-mlbb.png' },
  { code:'FF', short:'Free Fire', art:'/assets/03-categories/category-free-fire.png' },
  { code:'ROBLOX', short:'Roblox', art:'/assets/03-categories/category-roblox.png' },
  { code:'GI', short:'Genshin Impact', art:'/assets/03-categories/category-genshin.png' }
];
const ART_BY_CODE = {
  MLBB:'/assets/03-categories/category-mlbb.png',
  FF:'/assets/03-categories/category-free-fire.png',
  FREE_FIRE:'/assets/03-categories/category-free-fire.png',
  ROBLOX:'/assets/03-categories/category-roblox.png',
  GI:'/assets/03-categories/category-genshin.png',
  GENSHIN:'/assets/03-categories/category-genshin.png'
};
const HOME_PROMO_SLIDES = [
  {
    eyebrow:'PROMO AKUN GAME',
    title:'Akun Game Pilihan',
    highlight:'Premium Vault Core',
    description:'Temukan akun MLBB, Free Fire, Roblox dan Genshin sesuai kebutuhanmu.',
    cta:'Jelajahi Katalog',
    href:WEB_ROUTES.catalog
  },
  {
    eyebrow:'PILIH SESUAI GAME',
    title:'Bandingkan detail',
    highlight:'sebelum membeli',
    description:'Cek spesifikasi, stok, dan harga sebelum checkout.',
    cta:'Lihat Pilihan Akun',
    href:catalogHref({group:'Akun'})
  },
  {
    eyebrow:'LAYANAN GAME',
    title:'Temukan layanan',
    highlight:'Joki pilihan',
    description:'Pilih layanan berdasarkan game dan target pengerjaan yang tersedia.',
    cta:'Jelajahi Joki',
    href:catalogHref({group:'Jasa Joki'})
  }
];

const formatIdr = (value) => 'Rp' + Number(value || 0).toLocaleString('id-ID');

function HomeSkeleton() {
  return (
    <div className="home-skeleton-grid" aria-label="Memuat katalog">
      {Array.from({length:4},(_,index)=><div className="vc-skeleton" key={index}/>)}
    </div>
  );
}

function SectionHeading({ title, href = WEB_ROUTES.catalog, action = 'Lihat Semua' }) {
  return (
    <div className="vc-home-section-heading">
      <h2>{title}</h2>
      <a href={href}>{action}<b>›</b></a>
    </div>
  );
}

function ProductCard({ product }) {
  const [favorite,setFavorite] = useState(false);
  const price = Number(product.sale_price_idr || 0);
  const hasPrice = Number.isSafeInteger(price) && price > 0;
  const status = getCatalogProductStatus(product);
  const isIndent = status === 'INDEN';
  const statusLabel = status === 'READY' ? 'READY' : isIndent ? 'INDEN' : 'HABIS';
  const availabilityClass = status === 'READY' ? ' is-ready' : isIndent ? ' is-indent' : ' is-unavailable';
  const gold = String(product.tier || '').toUpperCase() === 'GOLD';
  const href = catalogHref({game:product.game_code,group:product.group || 'Akun',product:product.id});
  const fallback = ART_BY_CODE[product.game_code] || ART_BY_CODE.MLBB;

  useEffect(() => {
    const sync = () => setFavorite(getFavoriteProductIds().includes(String(product.id)));
    sync();
    window.addEventListener('vaultcore:favorites-changed',sync);
    window.addEventListener('storage',sync);
    return () => {
      window.removeEventListener('vaultcore:favorites-changed',sync);
      window.removeEventListener('storage',sync);
    };
  },[product.id]);

  const toggle = () => {
    const ids = toggleFavoriteProduct(product.id);
    setFavorite(ids.includes(String(product.id)));
  };

  return (
    <article className={'product-card'+(gold?' tier-gold':'')}>
      <a href={href} className="product-card-link">
        <div className="product-art">
          <img className={product.image_url?'is-product-image':'is-game-icon'} src={product.image_url||fallback} alt="" loading="lazy"/>
        </div>
        <span className={'product-availability-dot'+availabilityClass}><i/>{statusLabel}</span>
        {gold && <span className="tier-gold-label">GOLD · BEST VALUE</span>}
        <div className="product-copy">
          <small>{product.game} · {product.group}</small>
          <b>{product.name}</b>
          {product.display_stock!==null&&product.display_stock!==undefined&&(
            <small className="product-stock-caption">
              {product.display_stock===1?'STOK TERAKHIR':typeof product.display_stock==='number'?Number(product.display_stock).toLocaleString('id-ID')+' stok':product.display_stock}
            </small>
          )}
          <div className="price small">
            <b>{hasPrice?formatIdr(price):'Harga belum tersedia'}</b>
          </div>
          {isIndent && Number(product.indent_deadline_days)>0 && (
            <small className="product-stock-caption">Inden {Number(product.indent_deadline_days)} hari</small>
          )}
        </div>
      </a>
      <button className={'home-favorite-toggle'+(favorite?' is-active':'')} type="button" onClick={toggle} aria-label={favorite?'Hapus dari favorit':'Tambahkan ke favorit'} aria-pressed={favorite}>
        <NavigationIcon name="heart"/>
      </button>
    </article>
  );
}

export default function VaultCoreHomePage() {
  const [variants,setVariants] = useState([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [activePromoSlide,setActivePromoSlide] = useState(0);
  const [homeGroupFilter,setHomeGroupFilter] = useState('ALL');
  const promoTouchStartX = useRef(null);
  const activePromo = HOME_PROMO_SLIDES[activePromoSlide] || HOME_PROMO_SLIDES[0];

  useEffect(() => {
    let alive = true;
    fetch(API+'/api/catalog/v4/variants',{cache:'no-store'})
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Katalog belum dapat dimuat.');
        return Array.isArray(data.variants) ? data.variants : [];
      })
      .then((data) => {if(alive)setVariants(data);})
      .catch((cause) => {if(alive)setError(cause.message || 'Katalog belum dapat dimuat.');})
      .finally(() => {if(alive)setLoading(false);});
    return () => {alive=false;};
  },[]);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return undefined;
    const timer = window.setInterval(() => {
      setActivePromoSlide((current) => (current+1)%HOME_PROMO_SLIDES.length);
    },6000);
    return () => window.clearInterval(timer);
  },[]);

  const catalogProducts = useMemo(
    () => flattenCatalogProducts(variants),
    [variants]
  );
  const filterItems = useMemo(() => [
    {id:'ALL',label:'Semua'},
    ...CATALOG_GROUP_ORDER
      .filter((group) => catalogProducts.some((product) => product.group === group))
      .map((group) => ({id:group,label:group}))
  ],[catalogProducts]);
  const activeFilter = filterItems.some((item) => item.id === homeGroupFilter)
    ? homeGroupFilter
    : 'ALL';
  const visibleProducts = useMemo(() => activeFilter === 'ALL'
    ? catalogProducts
    : catalogProducts.filter((product) => product.group === activeFilter),
  [catalogProducts,activeFilter]);


  return (
    <main className="vc-home home-v3 home-v4">
      <header className="home-v4-header">
        <div className="home-v4-header-row">
          <a className="home-v4-brand" href={WEB_ROUTES.home} aria-label="VAULT CORE Beranda">
            <img src="/assets/01-brand/vaultcore-horizontal.svg" alt="VAULT CORE"/>
          </a>
          <div className="home-v4-header-actions">
            <CustomerHeaderAction href={WEB_ROUTES.orders} icon="bell" label="Riwayat pesanan"/>
          </div>
        </div>
        <form id="home-search" className="home-v4-search" action={WEB_ROUTES.catalog} method="get" role="search">
          <NavigationIcon name="search"/>
          <input type="search" name="q" placeholder="Cari akun game..." aria-label="Cari akun game atau layanan Joki" autoComplete="off"/>
          <button type="submit" aria-label="Cari"><NavigationIcon name="chevron"/></button>
        </form>
      </header>

      <section
        id="home-promotions"
        className="home-promo promo-board vc-home-hero-carousel home-v4-hero"
        role="region"
        aria-roledescription="carousel"
        aria-label="Promosi VAULT CORE"
        aria-live="off"
        onTouchStart={(event) => {promoTouchStartX.current=event.touches?.[0]?.clientX??null;}}
        onTouchEnd={(event) => {
          const start=promoTouchStartX.current;
          const end=event.changedTouches?.[0]?.clientX;
          promoTouchStartX.current=null;
          if(start===null||end===undefined||Math.abs(end-start)<42)return;
          setActivePromoSlide((current)=>(current+(end<start?1:HOME_PROMO_SLIDES.length-1))%HOME_PROMO_SLIDES.length);
        }}
      >
        <img className="vc-home-hero-background" src="/hero-vaultcore-controller.svg" alt="" aria-hidden="true" fetchPriority="high" decoding="async" draggable="false"/>
        <div className="vc-home-hero-shade" aria-hidden="true"/>
        <div className="vc-home-promo-copy vc-home-hero-copy" key={activePromoSlide}>
          <small><i/>{activePromo.eyebrow}</small>
          <h1>{activePromo.title} <em>{activePromo.highlight}</em></h1>
          <p>{activePromo.description}</p>
          <a href={activePromo.href}>{activePromo.cta} <b>↗</b></a>
        </div>
        <div className="vc-home-hero-controls" aria-label="Navigasi promosi">
          <button className="vc-home-hero-arrow" type="button" aria-label="Slide sebelumnya" onClick={() => setActivePromoSlide((current)=>(current+HOME_PROMO_SLIDES.length-1)%HOME_PROMO_SLIDES.length)}>‹</button>
          <div className="vc-home-hero-dots" role="group" aria-label="Pilih slide promosi">
            {HOME_PROMO_SLIDES.map((slide,index) => (
              <button key={slide.eyebrow} type="button" className={index===activePromoSlide?'is-active':''} aria-label={'Tampilkan slide '+(index+1)} aria-pressed={index===activePromoSlide} onClick={() => setActivePromoSlide(index)}/>
            ))}
          </div>
          <button className="vc-home-hero-arrow" type="button" aria-label="Slide berikutnya" onClick={() => setActivePromoSlide((current)=>(current+1)%HOME_PROMO_SLIDES.length)}>›</button>
        </div>
      </section>

      <section className="vc-home-section home-v4-section" id="categories">
        <SectionHeading title="Kategori Game" href={WEB_ROUTES.catalog} action="Lihat Semua"/>
        <div className="vc-home-games home-v4-games">
          {GAME_CARDS.map((game) => (
            <a className="vc-home-game home-v4-game" href={catalogHref({game:game.code})} key={game.code}>
              <span><img src={game.art} alt="" loading="lazy"/></span>
              <strong>{game.short}</strong>
            </a>
          ))}
        </div>
      </section>

      {loading ? (
        <HomeSkeleton/>
      ) : (
        <>
          <section className="vc-home-section home-v4-section" id="catalog-products">
            <SectionHeading
              title={activeFilter==='ALL'?'Semua Produk':activeFilter}
              href={catalogHref({group:activeFilter==='ALL'?undefined:activeFilter})}
              action="Lihat Katalog"
            />
            <div className="home-v4-quick-filters" role="group" aria-label="Filter jenis produk katalog">
              {filterItems.map((item) => (
                <button key={item.id} type="button" className={activeFilter===item.id?'is-selected':''} aria-pressed={activeFilter===item.id} onClick={() => setHomeGroupFilter(item.id)}>{item.label}</button>
              ))}
            </div>
            {visibleProducts.length ? (
              <div className="home-featured-grid home-v4-featured-grid">
                {visibleProducts.map((product) => <ProductCard product={product} key={product.id}/>)}
              </div>
            ) : (
              <div className="vc-home-empty">
                <strong>{error?'Katalog belum dapat dimuat':'Belum ada produk di katalog.'}</strong>
                <span>{error||'Produk akan muncul setelah listing tersedia di katalog backend.'}</span>
                <a href={catalogHref({group:activeFilter==='ALL'?undefined:activeFilter})}>Buka katalog <b>↗</b></a>
              </div>
            )}
          </section>
        </>
      )}


    </main>
  );
}
