'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { WEB_ROUTES, catalogHref } from '../lib/routes.js';
import { CustomerStoreHeader, CustomerHeaderAction } from '../components/store-navigation.jsx';

const API = process.env.NEXT_PUBLIC_API_BASE_URL || '';
const GAME_CARDS = [
  { code:'MLBB', label:'Mobile Legends', short:'MLBB', art:'/game-icons/mlbb.webp' },
  { code:'FF', label:'Free Fire', short:'Free Fire', art:'/game-icons/free-fire.webp' },
  { code:'ROBLOX', label:'Roblox', short:'Roblox', art:'/game-icons/roblox.webp' },
  { code:'GI', label:'Genshin Impact', short:'Genshin', art:'/game-icons/genshin-impact.webp' }
];
const ART_BY_CODE = {
  MLBB:'/game-icons/mlbb.webp',
  FF:'/game-icons/free-fire.webp',
  FREE_FIRE:'/game-icons/free-fire.webp',
  ROBLOX:'/game-icons/roblox.webp',
  GI:'/game-icons/genshin-impact.webp',
  GENSHIN:'/game-icons/genshin-impact.webp'
};
const HOME_PROMO_SLIDES = [
  {
    eyebrow:'PAPAN PROMO · VAULT CORE',
    title:'Temukan akun game',
    highlight:'pilihanmu.',
    description:'Jelajahi akun game dan layanan joki dari empat game pilihan.',
    cta:'Jelajahi Store',
    href:WEB_ROUTES.catalog
  },
  {
    eyebrow:'KATALOG AKUN · 4 GAME',
    title:'Cari akun sesuai',
    highlight:'kebutuhanmu.',
    description:'Bandingkan spesifikasi dan ketersediaan produk sebelum memesan.',
    cta:'Lihat Pilihan Akun',
    href:catalogHref({ group:'Akun' })
  },
  {
    eyebrow:'PEMBELIAN MUDAH',
    title:'Pilih. Periksa.',
    highlight:'Bayar.',
    description:'Periksa detail produk, lalu lanjutkan pembayaran melalui QRIS dinamis.',
    cta:'Cara Pembelian',
    href:WEB_ROUTES.catalogBuyGuide
  }
];

const formatXtr = (value) => Number(value || 0).toLocaleString('id-ID');
const formatIdr = (value) => 'Rp' + Number(value || 0).toLocaleString('id-ID');
function getHomeProductAvailability(product) {
  const mode = String(product?.availability_mode || '').toUpperCase();
  const days = Number(product?.indent_deadline_days || 0);
  if (mode === 'INDEN' || mode === 'INDENT') {
    return Number.isSafeInteger(days) && days > 0 ? 'Inden ' + days + ' hari' : 'Inden';
  }
  return product?.is_available === true && product?.is_purchaseable === true ? 'Ready' : 'Belum tersedia';
}
function HomeSkeleton() {
  return (
    <div className="home-skeleton-grid" aria-label="Memuat katalog">
      {Array.from({length:4},(_,index)=><div className="vc-skeleton" key={index}/>)}
    </div>
  );
}

function SectionHeading({ eyebrow, title, href = WEB_ROUTES.catalog, action = 'Lihat semua' }) {
  return (
    <div className="vc-home-section-heading">
      <div>{eyebrow && <span>{eyebrow}</span>}<h2>{title}</h2></div>
      <a href={href}>{action}<b>›</b></a>
    </div>
  );
}

function ProductCard({ product }) {
  const price = Number(product.sale_price_idr || 0);
  const original = Number(product.original_price_idr || ((product.compare_at_price_xtr || product.original_price_xtr || 0) * 375));
  const hasComparePrice = Number.isSafeInteger(original) && Number.isSafeInteger(price) && original > price && price > 0;
  const discount = hasComparePrice ? Math.round(((original - price) / original) * 100) : 0;
  const availability = getHomeProductAvailability(product);
  const available = product.is_available === true && product.is_purchaseable === true ? 1 : 0;
  const statusLabel = availability.startsWith('Inden') ? 'INDEN' : available > 0 ? 'READY' : 'TIDAK TERSEDIA';
  const availabilityClass = (available > 0 ? ' is-ready' : '') + (availability.startsWith('Inden') ? ' is-indent' : '');
  const stockLabel = product.display_stock === 1
    ? "STOK TERAKHIR"
    : typeof product.display_stock === "number" && product.display_stock > 1
      ? formatXtr(product.display_stock) + " stok"
      : "Stok tersedia";
  const gold = String(product.tier || "").toUpperCase() === "GOLD";
  const href = catalogHref({ game: product.game_code, group: product.group || 'Akun', product: product.id });

  return (
    <a href={href} className={"product-card" + (gold ? " tier-gold" : "")}>
      <div className="product-art">
        <img className={product.image_url ? "is-product-image" : "is-game-icon"} src={product.image_url || ART_BY_CODE[product.game_code] || '/game-icons/mlbb.webp'} alt="" loading="lazy"/>
      </div>
      <span className={"product-availability-dot" + availabilityClass}><i/>{statusLabel}</span>
      {gold && <span className="tier-gold-label">GOLD · BEST VALUE</span>}
      <div className="product-copy">
        <small>{product.game} · {product.group}</small>
        <b>{product.name}</b>
        <div className="price small">
          {hasComparePrice && <><span className="discount">-{discount}%</span><del>{formatIdr(original)}</del>{" "}</>}
          <b>{formatIdr(price)}</b>
        </div>
        <small className="product-stock-caption">{stockLabel}</small>
      </div>
    </a>
  );
}

function JokiCard({ variant }) {
  const readyCount = (Array.isArray(variant.skus) ? variant.skus : [])
    .filter((product) => product.is_available === true && product.is_purchaseable === true).length;
  const art = ART_BY_CODE[variant.game_code] || '/game-icons/mlbb.webp';
  const href = catalogHref({ game: variant.game_code, group: 'Jasa Joki' });

  return (
    <a className="home-joki-card" href={href}>
      <span className="home-joki-art">
        <img src={art} alt="" loading="lazy"/>
        <small>JOKI</small>
      </span>
      <span className="home-joki-copy">
        <small>{variant.game} · LAYANAN</small>
        <b>{variant.name}</b>
        <span className={"home-joki-status" + (readyCount ? " ready" : "")}>
          {readyCount ? "Ready · " + readyCount + " layanan" : "Belum tersedia"}
        </span>
      </span>
    </a>
  );
}

export default function VaultCoreHomePage() {
  const [variants,setVariants] = useState([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const [activePromoSlide,setActivePromoSlide] = useState(0);
  const [homeAccountFilter,setHomeAccountFilter] = useState('ALL');
  const promoTouchStartX = useRef(null);
  const activePromo = HOME_PROMO_SLIDES[activePromoSlide] || HOME_PROMO_SLIDES[0];

  useEffect(() => {
    let alive = true;
    fetch(API + "/api/catalog/v4/variants",{cache:"no-store"})
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "Katalog belum dapat dimuat.");
        return Array.isArray(data.variants) ? data.variants : [];
      })
      .then((data) => { if (alive) setVariants(data); })
      .catch((cause) => { if (alive) setError(cause.message || "Katalog belum dapat dimuat."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  },[]);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return undefined;
    const timer = window.setInterval(() => {
      setActivePromoSlide((current) => (current + 1) % HOME_PROMO_SLIDES.length);
    },6000);
    return () => window.clearInterval(timer);
  },[]);

  const services = useMemo(
    () => variants.filter((variant) => variant.category === "Jasa Joki"),
    [variants]
  );
  const availableProducts = useMemo(() => variants.flatMap((variant) =>
    (variant.skus || [])
      .filter((product) => product.is_available === true && product.is_purchaseable === true)
      .map((product) => ({...product,game_code:variant.game_code,game:variant.game,group:variant.category}))
  ),[variants]);
  const accountProducts = availableProducts.filter((product) => product.group === "Akun");
  const recommendedAccounts = accountProducts
    .filter((product) => {
      const isIndent = getHomeProductAvailability(product).toLowerCase().startsWith('inden');
      return homeAccountFilter === 'ALL'
        || (homeAccountFilter === 'READY' && !isIndent)
        || (homeAccountFilter === 'INDEN' && isIndent);
    })
    .slice(0,2);
  const jokiByGame = ["MLBB","FF","ROBLOX","GI"]
    .map((code) => services.find((variant) => variant.game_code === code))
    .filter(Boolean);

  return (
    <main className="vc-home home-v3">
      <CustomerStoreHeader searchSlot={
        <form id="home-search" className="vc-home-search home-search customer-store-header-search" action={WEB_ROUTES.catalog} method="get" role="search">
          <span aria-hidden="true">⌕</span>
          <input type="search" name="q" placeholder="Cari produk..." aria-label="Cari akun game atau layanan joki" autoComplete="off"/>
          <button type="submit" aria-label="Cari">›</button>
        </form>
      }>
        <CustomerHeaderAction href={WEB_ROUTES.orders} icon="bell" label="Riwayat pesanan"/>
       </CustomerStoreHeader>

      <section
        className="home-promo promo-board vc-home-hero-carousel"
        role="region"
        aria-roledescription="carousel"
        aria-label="Promosi VAULT CORE"
        aria-live="off"
        onTouchStart={(event) => { promoTouchStartX.current = event.touches?.[0]?.clientX ?? null; }}
        onTouchEnd={(event) => {
          const start = promoTouchStartX.current;
          const end = event.changedTouches?.[0]?.clientX;
          promoTouchStartX.current = null;
          if (start === null || end === undefined || Math.abs(end - start) < 42) return;
          setActivePromoSlide((current) => (current + (end < start ? 1 : HOME_PROMO_SLIDES.length - 1)) % HOME_PROMO_SLIDES.length);
        }}
      >
        <img
          className="vc-home-hero-background"
          src="/assets/02-hero/hero-vaultcore-loop.webp"
          alt=""
          aria-hidden="true"
          fetchPriority="high"
          decoding="async"
          draggable="false"
        />
        <div className="vc-home-hero-shade" aria-hidden="true"/>
        <div className="vc-home-promo-copy vc-home-hero-copy" key={activePromoSlide}>
          <small><i/>{activePromo.eyebrow}</small>
          <h1>{activePromo.title} <em>{activePromo.highlight}</em></h1>
          <p>{activePromo.description}</p>
          <a href={activePromo.href}>{activePromo.cta} <b>↗</b></a>
        </div>
        <div className="vc-home-hero-controls" aria-label="Navigasi promosi">
          <button
            className="vc-home-hero-arrow"
            type="button"
            aria-label="Slide sebelumnya"
            onClick={() => setActivePromoSlide((current) => (current + HOME_PROMO_SLIDES.length - 1) % HOME_PROMO_SLIDES.length)}
          >‹</button>
          <div className="vc-home-hero-dots" role="group" aria-label="Pilih slide promosi">
            {HOME_PROMO_SLIDES.map((slide,index) => (
              <button
                key={slide.eyebrow}
                type="button"
                className={index === activePromoSlide ? 'is-active' : ''}
                aria-label={'Tampilkan slide ' + (index + 1)}
                aria-pressed={index === activePromoSlide}
                onClick={() => setActivePromoSlide(index)}
              />
            ))}
          </div>
          <button
            className="vc-home-hero-arrow"
            type="button"
            aria-label="Slide berikutnya"
            onClick={() => setActivePromoSlide((current) => (current + 1) % HOME_PROMO_SLIDES.length)}
          >›</button>
        </div>
      </section>

      <section className="vc-home-section" id="categories">
        <SectionHeading title="Kategori Game" href={WEB_ROUTES.catalog} action="Lihat Semua"/>
        <div className="vc-home-games">
          {GAME_CARDS.map((game) => (
            <a className="vc-home-game" href={catalogHref({ game: game.code })} key={game.code}>
              <span><img src={game.art} alt="" loading="lazy"/></span>
              <strong>{game.short}</strong>
              <small>{game.label}</small>
            </a>
          ))}
        </div>
      </section>

      {loading ? (
        <HomeSkeleton/>
      ) : (
        <>
          <section className="vc-home-section">
            <SectionHeading title="Akun Game Pilihan" href={catalogHref({ group: "Akun" })} action="Lihat Semua"/>
            <div className="vc-home-quick-filters" role="group" aria-label="Filter ketersediaan akun">
              {[{id:'ALL',label:'Semua'},{id:'READY',label:'Ready'},{id:'INDEN',label:'Inden'}].map((item) => (
                <button key={item.id} type="button" className={homeAccountFilter===item.id?'is-selected':''} aria-pressed={homeAccountFilter===item.id} onClick={() => setHomeAccountFilter(item.id)}>{item.label}</button>
              ))}
            </div>
            {recommendedAccounts.length ? (
              <div className="home-featured-grid">
                {recommendedAccounts.map((product) => <ProductCard product={product} key={product.id}/>)}
              </div>
            ) : (
              <div className="vc-home-empty">
                <strong>{error ? "Katalog belum dapat dimuat" : "Belum ada akun yang siap dipesan pada katalog publik."}</strong>
                <span>{error || "Akun yang dapat dipesan akan muncul setelah status dan stok backend memenuhi syarat."}</span>
                <a href={catalogHref({ group: "Akun" })}>Lihat kategori akun <b>↗</b></a>
              </div>
            )}
          </section>

          <section className="vc-home-section">
            <SectionHeading title="Layanan Joki Game" href={catalogHref({ group: "Jasa Joki" })} action="Lihat Kategori"/>
            {jokiByGame.length ? (
              <div className="home-joki-grid">
                {jokiByGame.map((variant) => <JokiCard variant={variant} key={variant.variant_id}/>)}
              </div>
            ) : (
              <div className="vc-home-empty">
                <strong>Layanan Joki belum tersedia</strong>
                <span>{error || "Kategori layanan Joki belum dapat dimuat."}</span>
              </div>
            )}
          </section>
        </>
      )}

      <section className="vc-home-section">
        <SectionHeading title="Riwayat Pesanan" href={WEB_ROUTES.orders} action="My Orders"/>
        <a className="vc-home-activity" href={WEB_ROUTES.orders} aria-label="Buka My Orders">
          <span className="ic">▤</span>
          <div><b>Pantau pesanan Anda</b><small>Lihat status pembayaran dan proses pesanan terbaru di My Orders.</small></div>
          <span className="home-activity-arrow">›</span>
        </a>
      </section>

      <section className="vc-home-section">
        <SectionHeading title="Keunggulan VAULT CORE"/>
        <div className="home-benefits">
          <div><span className="ic">◇</span><b>Transaksi Terpantau</b><small>Pantau status pembayaran dan proses pesanan dari akun Anda.</small></div>
          <div><span className="ic">☏</span><b>Pusat Bantuan</b><small>Dukungan melalui kanal resmi VAULT CORE.</small></div>
        </div>
      </section>
    </main>
  );
}
