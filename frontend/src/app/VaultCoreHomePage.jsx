'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { WEB_ROUTES, catalogHref } from '../lib/routes.js';
import { CustomerHeaderAction, NavigationIcon } from '../components/store-navigation.jsx';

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
const HOME_TIER_FILTERS = [
  {id:'POLOS',label:'Polos'},
  {id:'LOW',label:'Low'},
  {id:'MID',label:'Mid'},
  {id:'HIGH',label:'High'},
  {id:'SULTAN',label:'Sultan'}
];
const HOME_PROMO_SLIDES = [
  {
    eyebrow:'PROMO AKUN GAME',
    title:'Akun Game Pilihan',
    highlight:'Premium Vault Core',
    description:'Temukan akun MLBB, Free Fire, Roblox dan Genshin sesuai kebutuhanmu.',
    cta:'Jelajahi Store',
    href:WEB_ROUTES.catalog
  },
  {
    eyebrow:'PILIH SESUAI GAME',
    title:'Bandingkan detail',
    highlight:'sebelum membeli',
    description:'Periksa spesifikasi, status ketersediaan dan harga website dari katalog.',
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

function getHomeProductAvailability(product) {
  const mode = String(product?.availability_mode || '').toUpperCase();
  const days = Number(product?.indent_deadline_days || 0);
  if (mode === 'INDEN' || mode === 'INDENT') {
    return Number.isSafeInteger(days) && days > 0 ? 'Inden ' + days + ' hari' : 'Inden';
  }
  return product?.is_available === true ? 'Ready' : 'Belum tersedia';
}

function isWebsiteSellable(product) {
  if (product?.is_website_purchaseable !== true) return false;
  const mode = String(product?.availability_mode || '').toUpperCase();
  const days = Number(product?.indent_deadline_days || 0);
  return product?.is_available === true || ((mode === 'INDEN' || mode === 'INDENT') && days > 0);
}

function matchesTier(product, tierId) {
  const source = [product?.variant_subtype, product?.name]
    .filter(Boolean)
    .join(' ')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .split(' ');
  return source.includes(tierId);
}

function formatActivityDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID',{day:'2-digit',month:'short'}).format(date);
}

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
  const price = Number(product.sale_price_idr || 0);
  const availability = getHomeProductAvailability(product);
  const isIndent = availability.toLowerCase().startsWith('inden');
  const statusLabel = isIndent ? 'INDEN' : 'READY';
  const availabilityClass = isIndent ? ' is-indent' : ' is-ready';
  const gold = String(product.tier || '').toUpperCase() === 'GOLD';
  const href = catalogHref({game:product.game_code,group:product.group || 'Akun',product:product.id});
  const fallback = ART_BY_CODE[product.game_code] || ART_BY_CODE.MLBB;

  return (
    <a href={href} className={'product-card'+(gold?' tier-gold':'')}>
      <div className="product-art">
        <img className={product.image_url?'is-product-image':'is-game-icon'} src={product.image_url||fallback} alt="" loading="lazy"/>
      </div>
      <span className={'product-availability-dot'+availabilityClass}><i/>{statusLabel}</span>
      {gold && <span className="tier-gold-label">GOLD · BEST VALUE</span>}
      <div className="product-copy">
        <small>{product.game} · {product.variant_subtype || product.group}</small>
        <b>{product.name}</b>
        <div className="price small"><b>{formatIdr(price)}</b></div>
        {isIndent && <small className="product-stock-caption">{availability}</small>}
      </div>
    </a>
  );
}

function JokiCard({ variant }) {
  const readyCount = (Array.isArray(variant.skus) ? variant.skus : [])
    .filter((product) => product.is_available === true && product.is_website_purchaseable === true).length;
  const art = ART_BY_CODE[variant.game_code] || ART_BY_CODE.MLBB;
  const href = catalogHref({game:variant.game_code,group:'Jasa Joki'});

  return (
    <a className="home-joki-card" href={href}>
      <span className="home-joki-art">
        <img src={art} alt="" loading="lazy"/>
      </span>
      <span className="home-joki-copy">
        <small>{variant.game} · LAYANAN</small>
        <b>{variant.name}</b>
        <span className={'home-joki-status'+(readyCount?' ready':'')}>
          {readyCount?'Ready':'Belum tersedia'}
        </span>
      </span>
    </a>
  );
}

function RecentActivityRow({ item }) {
  const status = item.status === 'FULFILLED' ? 'Selesai' : item.status === 'PROCESSING' ? 'Diproses' : 'Dibayar';
  const statusClass = item.status === 'FULFILLED' ? 'is-done' : 'is-processing';
  return (
    <li className="home-v4-activity-row">
      <span className="home-v4-activity-icon"><NavigationIcon name="receipt"/></span>
      <span className="home-v4-activity-copy">
        <b>{item.product_name}</b>
        <small>{item.game} · {formatActivityDate(item.activity_at)}</small>
      </span>
      <span className={'home-v4-activity-status '+statusClass}>{status}</span>
    </li>
  );
}

export default function VaultCoreHomePage() {
  const [variants,setVariants] = useState([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [activity,setActivity] = useState([]);
  const [activityError,setActivityError] = useState('');
  const [activePromoSlide,setActivePromoSlide] = useState(0);
  const [homeAccountFilter,setHomeAccountFilter] = useState('READY');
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
    let alive = true;
    fetch(API+'/api/catalog/v4/activity',{cache:'no-store'})
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Aktivitas belum dapat dimuat.');
        return Array.isArray(data.items) ? data.items : [];
      })
      .then((items) => {if(alive)setActivity(items.slice(0,3));})
      .catch((cause) => {if(alive)setActivityError(cause.message || 'Aktivitas belum dapat dimuat.');});
    return () => {alive=false;};
  },[]);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return undefined;
    const timer = window.setInterval(() => {
      setActivePromoSlide((current) => (current+1)%HOME_PROMO_SLIDES.length);
    },6000);
    return () => window.clearInterval(timer);
  },[]);

  const services = useMemo(
    () => variants.filter((variant) => variant.category === 'Jasa Joki'),
    [variants]
  );
  const accountVariants = useMemo(
    () => variants.filter((variant) => variant.category === 'Akun'),
    [variants]
  );
  const accountProducts = useMemo(() => accountVariants.flatMap((variant) =>
    (variant.skus || [])
      .filter(isWebsiteSellable)
      .map((product) => ({...product,game_code:variant.game_code,game:variant.game,group:variant.category}))
  ),[accountVariants]);
  const jokiProducts = useMemo(() => services.flatMap((variant) =>
    (variant.skus || [])
      .filter((product) => product.is_website_purchaseable === true && product.is_available === true)
      .map((product) => ({...product,game_code:variant.game_code,game:variant.game,group:variant.category}))
  ),[services]);
  const filterItems = useMemo(() => {
    const items = [];
    if (accountProducts.some((product) => !getHomeProductAvailability(product).toLowerCase().startsWith('inden'))) {
      items.push({id:'READY',label:'Ready'});
    }
    if (accountProducts.some((product) => getHomeProductAvailability(product).toLowerCase().startsWith('inden'))) {
      items.push({id:'INDEN',label:'Inden'});
    }
    for (const filter of HOME_TIER_FILTERS) {
      if (accountProducts.some((product) => matchesTier(product,filter.id))) items.push(filter);
    }
    if (jokiProducts.length) items.push({id:'JOKI',label:'Joki'});
    return items;
  },[accountProducts,jokiProducts]);
  const activeFilter = filterItems.some((item) => item.id === homeAccountFilter)
    ? homeAccountFilter
    : (filterItems[0]?.id || 'READY');
  const recommendedProducts = useMemo(() => {
    if (activeFilter === 'JOKI') return jokiProducts.slice(0,2);
    if (activeFilter === 'READY') {
      return accountProducts.filter((product) => !getHomeProductAvailability(product).toLowerCase().startsWith('inden')).slice(0,2);
    }
    if (activeFilter === 'INDEN') {
      return accountProducts.filter((product) => getHomeProductAvailability(product).toLowerCase().startsWith('inden')).slice(0,2);
    }
    return accountProducts.filter((product) => matchesTier(product,activeFilter)).slice(0,2);
  },[activeFilter,accountProducts,jokiProducts]);
  const jokiByGame = ['MLBB','FF','ROBLOX','GI']
    .map((code) => services.find((variant) => variant.game_code === code))
    .filter(Boolean);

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
          <section className="vc-home-section home-v4-section" id="recommended-accounts">
            <SectionHeading
              title={activeFilter==='JOKI'?'Rekomendasi Joki':'Rekomendasi Akun'}
              href={catalogHref({group:activeFilter==='JOKI'?'Jasa Joki':'Akun'})}
              action="Lihat Semua"
            />
            <div className="home-v4-quick-filters" role="group" aria-label="Filter status dan tier produk">
              {filterItems.map((item) => (
                <button key={item.id} type="button" className={activeFilter===item.id?'is-selected':''} aria-pressed={activeFilter===item.id} onClick={() => setHomeAccountFilter(item.id)}>{item.label}</button>
              ))}
            </div>
            {recommendedProducts.length ? (
              <div className="home-featured-grid home-v4-featured-grid">
                {recommendedProducts.map((product) => <ProductCard product={product} key={product.id}/>)}
              </div>
            ) : (
              <div className="vc-home-empty">
                <strong>{error?'Katalog belum dapat dimuat':'Belum ada produk untuk filter ini.'}</strong>
                <span>{error||'Pilihan akan muncul setelah SKU dan harga website tersedia di katalog backend.'}</span>
                <a href={catalogHref({group:activeFilter==='JOKI'?'Jasa Joki':'Akun'})}>Lihat katalog <b>↗</b></a>
              </div>
            )}
          </section>

          <section className="vc-home-section home-v4-section" id="joki">
            <SectionHeading title="Layanan Joki" href={catalogHref({group:'Jasa Joki'})} action="Lihat Semua"/>
            {jokiByGame.length ? (
              <div className="home-joki-grid home-v4-joki-grid">
                {jokiByGame.map((variant) => <JokiCard variant={variant} key={variant.variant_id}/>)}
              </div>
            ) : (
              <div className="vc-home-empty">
                <strong>Layanan Joki belum tersedia</strong>
                <span>{error||'Kategori layanan Joki belum dapat dimuat.'}</span>
              </div>
            )}
          </section>
        </>
      )}

      <section className="vc-home-section home-v4-section" id="recent-activity">
        <SectionHeading title="Aktivitas Terbaru" href={WEB_ROUTES.orders} action="My Orders"/>
        {activity.length ? (
          <ul className="home-v4-activity-list">
            {activity.map((item) => <RecentActivityRow item={item} key={String(item.product_name)+'-'+String(item.activity_at)}/>)}
          </ul>
        ) : (
          <div className="home-v4-activity-empty">
            <span className="home-v4-activity-icon"><NavigationIcon name="receipt"/></span>
            <span><b>{activityError?'Aktivitas belum dapat dimuat':'Belum ada transaksi terbaru'}</b><small>{activityError||'Transaksi yang telah dibayar akan tampil di sini tanpa menampilkan identitas pelanggan.'}</small></span>
          </div>
        )}
      </section>

      <section className="vc-home-section home-v4-section">
        <SectionHeading title="Keunggulan VAULT CORE"/>
        <div className="home-benefits home-v4-benefits">
          <div><span className="ic">◇</span><b>Keamanan Transaksi</b><small>Proses pembayaran dan status pesanan tercatat pada sistem.</small></div>
          <div><span className="ic">☏</span><b>Pusat Bantuan</b><small>Dukungan melalui kanal resmi VAULT CORE.</small></div>
        </div>
      </section>
    </main>
  );
}
