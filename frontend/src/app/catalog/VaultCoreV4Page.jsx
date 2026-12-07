'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getInitData, getTelegramWebApp } from '../../lib/telegram.js';
import './page.css';
import { GAME_ART } from '../../lib/marketplace.js';
import { getCustomerVisibleProductAttributes } from '../../lib/product-attributes.js';
import { WEB_ROUTES, customerLoginHref } from '../../lib/routes.js';
import { CustomerStoreHeader, CustomerHeaderAction, NavigationIcon } from '../../components/store-navigation.jsx';

const API = process.env.NEXT_PUBLIC_API_BASE_URL || '';
const GROUPS = ['Akun','Jasa Joki','Skin','Gift Hero','Gift Item','Item In-Game','Produk Lainnya'];
const GAME_NAMES = { MLBB:'Mobile Legends', FF:'Free Fire', ROBLOX:'Roblox', GI:'Genshin Impact' };
const MARKET_GAME_CODE = { MLBB:'MLBB', FF:'FREE_FIRE', ROBLOX:'ROBLOX', GI:'GENSHIN' };
const STATUS = {
  PENDING_PAYMENT:'Menunggu pembayaran',PAID:'Pembayaran diterima',FULFILLING:'Sedang diproses',
  FULFILLED:'Selesai',CANCELLED:'Dibatalkan',REFUND_PENDING:'Refund diproses',
  REFUNDED:'Refund selesai',FAILED:'Gagal'
};
const RANKS = [
  'Warrior 1','Warrior 2','Warrior 3','Elite 1','Elite 2','Elite 3','Master 1','Master 2','Master 3','Master 4',
  'Grandmaster 1','Grandmaster 2','Grandmaster 3','Grandmaster 4','Grandmaster 5',
  'Epic 1','Epic 2','Epic 3','Epic 4','Epic 5','Legend 1','Legend 2','Legend 3','Legend 4','Legend 5',
  'Mythic','Mythical Honor','Mythical Glory','Mythical Immortal'
];
const PROVIDERS = ['Moonton','Google','Apple','Facebook','TikTok','VK'];
const safeAttrs = (source = {}) => getCustomerVisibleProductAttributes(source);
const fmt = (value) => Number(value || 0).toLocaleString('id-ID');
const fmtIdr = (value) => 'Rp' + Number(value || 0).toLocaleString('id-ID');
const normalize = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
function getAttr(product, keys) {
  const entries = safeAttrs(product.attributes);
  const set = new Set(keys.map(normalize));
  const found = entries.find(([key]) => set.has(normalize(key)));
  return found ? String(found[1] ?? '') : '';
}
function getProductAvailability(product) {
  const mode = String(product?.availability_mode || '').toUpperCase();
  const days = Number(product?.indent_deadline_days);
  if (mode === 'INDENT') {
    return Number.isSafeInteger(days) && days > 0 ? 'INDENT · Maksimal ' + days + ' hari kalender' : 'INDENT';
  }
  if (mode === 'READY') return product?.is_available === true ? 'READY · Serah terima maksimal 1 jam' : 'READY · Stok habis';
  return product?.is_available === true ? 'Tersedia' : 'Belum tersedia';
}

function getComparePrice(product) {
  const sale = Number(product?.sale_price_idr);
  const raw = product?.original_price_idr ?? ((product?.original_price_xtr ?? product?.compare_at_price_xtr ?? 0) * 375);
  const compare = Number(raw);
  return Number.isSafeInteger(compare) && Number.isSafeInteger(sale) && compare > sale && sale > 0
    ? compare
    : null;
}

function PriceDisplay({ product, compact = false }) {
  const sale = Number(product?.sale_price_idr);
  const compare = getComparePrice(product);
  const discount = compare ? Math.round(((compare - sale) / compare) * 100) : 0;
  return (
    <span className={`vc4-price-stack${compact ? ' is-compact' : ''}`}>
      {compare && <span className="vc4-price-before"><del>{fmtIdr(compare)}</del><b>-{discount}%</b></span>}
      <strong>{fmtIdr(product.sale_price_idr)}</strong>
    </span>
  );
}
function matchesMlbb(product, filters) {
  const checks = [
    ['win_rate',['win_rate','win rate','winrate'],filters.winMin,filters.winMax],
    ['total_skins',['total_skins','jumlah skin','skins'],filters.skinMin,filters.skinMax],
    ['total_heroes',['total_heroes','jumlah hero','heroes'],filters.heroMin,filters.heroMax]
  ];
  for (const [,keys,min,max] of checks) {
    if (!min && !max) continue;
    const actual = Number(getAttr(product,keys).replace(/[^0-9.]/g,''));
    if (!Number.isFinite(actual)) return false;
    if (min && actual < Number(min)) return false;
    if (max && actual > Number(max)) return false;
  }
  if (filters.rank && getAttr(product,['rank_current','rank saat ini','rank']).toLowerCase() !== filters.rank.toLowerCase()) return false;
  if (filters.providers.length) {
    const actual = normalize(getAttr(product,['linked_account','akun terhubung pada','linked_platforms']));
    if (!filters.providers.some((item) => actual.includes(normalize(item)))) return false;
  }
  return true;
}

export default function VaultCoreV4Catalog({ initialCategory = 'ALL' } = {}) {
  const [variants,setVariants] = useState([]);
  const [customer,setCustomer] = useState(null);
  const [customerInputs,setCustomerInputs] = useState({});
  const [game,setGame] = useState(initialCategory === 'ALL' ? 'ALL' : initialCategory);
  const [group,setGroup] = useState('ALL');
  const [search,setSearch] = useState('');
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [filtersOpen,setFiltersOpen] = useState(false);
  const [filters,setFilters] = useState({winMin:'',winMax:'',skinMin:'',skinMax:'',heroMin:'',heroMax:'',rank:'',providers:[]});
  const [selected,setSelected] = useState(null);
  const [cart,setCart] = useState([]);
  const [cartRestored,setCartRestored] = useState(false);
  const [cartOpen,setCartOpen] = useState(false);
  const [cartError,setCartError] = useState('');
  const [buying,setBuying] = useState(false);
  const [qrisPayment,setQrisPayment] = useState(null);
  const [qrisChecking,setQrisChecking] = useState(false);
  const [notice,setNotice] = useState('');
  const [ordersOpen,setOrdersOpen] = useState(false);
  const [orders,setOrders] = useState([]);
  const [ordersLoading,setOrdersLoading] = useState(false);
  const [ordersError,setOrdersError] = useState('');

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(API + '/api/catalog/v4/variants',{cache:'no-store'});
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Katalog belum dapat dimuat.');
      setVariants(Array.isArray(data.variants) ? data.variants : []);
    } catch (e) {
      setError(e.message || 'Katalog belum dapat dimuat.');
    } finally {
      setLoading(false);
    }
  },[]);

  const loadCustomer = useCallback(async () => {
    const initData = getInitData();
    const response = await fetch(API + '/api/customer-auth/session',{
      headers: initData ? { 'x-telegram-init-data':initData } : {},
      credentials:'include',
      cache:'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setCustomer(null);
      return null;
    }
    setCustomer(data.user || null);
    return data.user || null;
  },[]);

  const loadOrders = useCallback(async () => {
    const initData = getInitData();
    const response = await fetch(API + '/api/website/orders/mine',{
      headers: initData ? {'x-telegram-init-data':initData} : {},
      credentials:'include',
      cache:'no-store'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Masuk ke akun VAULT CORE untuk melihat riwayat transaksi.');
    setOrders(data.orders || []);
    return data.orders || [];
  },[]);

  const loadPendingQris = useCallback(async (orderNumber = null) => {
    const initData=getInitData();
    const suffix=orderNumber?'?orderNumber='+encodeURIComponent(orderNumber):'';
    const response=await fetch(API+'/api/website/orders/pending'+suffix,{
      headers:initData?{'x-telegram-init-data':initData}:{},
      credentials:'include',
      cache:'no-store'
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.message||'Tagihan QRIS tertunda belum dapat dipulihkan.');
    const payment=data.payment;
    if(!payment){if(orderNumber)setQrisPayment(null);return null;}
    const restored={
      orderNumber:payment.orderNumber,
      totalIdr:Number(payment.totalIdr),
      paymentReference:payment.paymentReference,
      qrisImage:payment.qrisImage,
      expiresAt:payment.expiresAt
    };
    setQrisPayment(restored);
    return restored;
  },[]);

  const resumeQrisPayment = async (orderNumber) => {
    try {
      const payment=await loadPendingQris(orderNumber);
      setOrdersOpen(false);
      if(!payment)setNotice('Tagihan QRIS ini sudah tidak aktif atau telah kedaluwarsa.');
    } catch(e) {
      setNotice(e.message||'Tagihan QRIS belum dapat dipulihkan.');
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const queryGame = params.get('game');
    const queryGroup = params.get('group');
    const query = params.get('q');
    if (queryGame && ['MLBB','FF','ROBLOX','GI'].includes(queryGame)) setGame(queryGame);
    if (queryGroup && GROUPS.includes(queryGroup)) setGroup(queryGroup);
    if (query) setSearch(query);
  },[]);

  useEffect(() => {
    const tg = getTelegramWebApp();
    tg?.ready();
    tg?.expand();
    loadCatalog();
    loadCustomer().then((activeCustomer)=>activeCustomer&&loadPendingQris().catch(()=>{})).catch(() => setCustomer(null));
    const paid = () => {
      setNotice('Telegram mengonfirmasi pembayaran. Memperbarui pesanan…');
      loadOrders().catch(() => {});
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        loadCustomer().then((activeCustomer) => { if(activeCustomer){loadOrders().catch(()=>{});loadPendingQris().catch(()=>{});} }).catch(() => {});
      }
    };
    window.addEventListener('vault:payment-paid',paid);
    window.addEventListener('focus',refreshWhenVisible);
    document.addEventListener('visibilitychange',refreshWhenVisible);
    return () => {
      window.removeEventListener('vault:payment-paid',paid);
      window.removeEventListener('focus',refreshWhenVisible);
      document.removeEventListener('visibilitychange',refreshWhenVisible);
    };
  },[loadCatalog,loadOrders,loadCustomer,loadPendingQris]);

  const flatProducts = useMemo(() => variants.flatMap((variant) =>
    (variant.skus || []).map((sku) => ({
      ...sku,
      id:Number(sku.id),
      variant_id:Number(variant.variant_id),
      variant_name:variant.name,
      game_code:variant.game_code,
      game:variant.game,
      group:variant.category
    }))
  ),[variants]);

  useEffect(() => {
    if (loading) return;
    const params = new URLSearchParams(window.location.search);
    const requestedProductId = Number(params.get('product'));
    if (!Number.isSafeInteger(requestedProductId) || requestedProductId <= 0) return;
    const product = flatProducts.find((item) => item.id === requestedProductId);
    if (!product) return;

    setSelected({variant_id:Number(product.variant_id),product});
    params.delete('product');
    const query = params.toString();
    const nextUrl = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
    window.history.replaceState(window.history.state,'',nextUrl);
  },[flatProducts,loading]);

  useEffect(() => {
    if (loading) return;
    try {
      const stored = JSON.parse(sessionStorage.getItem('vault-core-web-cart') || '[]');
      const restored = Array.isArray(stored) ? stored.slice(0,10).map((entry) => {
        const product = flatProducts.find((item) => item.id === Number(entry?.productId)
          && item.is_available === true && item.is_purchaseable === true && Number(item.sale_price_idr) > 0);
        const allowedLabels = new Set((product?.customer_input_fields || [])
          .map((field) => String(field?.label || '').trim()).filter(Boolean));
        const rawCustomerInput = entry?.customerInput;
        const customerInput = rawCustomerInput && typeof rawCustomerInput === 'object' && !Array.isArray(rawCustomerInput)
          ? Object.fromEntries(Object.entries(rawCustomerInput)
            .filter(([label,value]) => allowedLabels.has(label) && typeof value === 'string')
            .map(([label,value]) => [label,value.slice(0,240)]))
          : {};
        return product ? {
          productId:product.id, name:product.name,
          price:Number(product.sale_price_idr),
          quantity:Math.max(1,Math.min(5,Number(entry?.quantity) || 1)),
          customerInput
        } : null;
      }).filter(Boolean) : [];
      setCart(restored);
      setCustomerInputs(Object.fromEntries(restored.map((item) => [item.productId,item.customerInput || {}])));
    } catch {
      setCart([]);
    }
    setCartRestored(true);
  },[flatProducts,loading]);

  useEffect(() => {
    if (!cartRestored) return;
    if (cart.length) {
      sessionStorage.setItem('vault-core-web-cart',JSON.stringify(cart.map(({productId,quantity,customerInput}) => ({
        productId,quantity,customerInput:customerInput || {}
      }))));
    } else {
      sessionStorage.removeItem('vault-core-web-cart');
    }
  },[cart,cartRestored]);



  const featuredProduct = useMemo(() =>
    flatProducts.find((product) => product.is_available === true && Number(product.sale_price_xtr) > 1)
      || flatProducts.find((product) => Number(product.sale_price_xtr) > 1)
      || null,
  [flatProducts]);

  const visibleProducts = useMemo(() => flatProducts.filter((product) => {
    if (game !== 'ALL' && product.game_code !== game) return false;
    if (group !== 'ALL' && product.group !== group) return false;
    const haystack = [product.name,product.description,product.variant_name,product.game].join(' ').toLowerCase();
    if (search && !haystack.includes(search.toLowerCase())) return false;
    if (product.game_code === 'MLBB' && product.group === 'Akun' && !matchesMlbb(product,filters)) return false;
    return true;
  }),[flatProducts,game,group,search,filters]);

  const availableGroups = useMemo(() => {
    const present = GROUPS.filter((category) =>
      flatProducts.some((product) => product.group === category)
    );
    if (game !== 'MLBB') return present.filter((category) =>
      !['Skin','Gift Hero','Gift Item'].includes(category)
    );
    const mlbbTabs = ['Akun','Skin','Gift Hero','Gift Item'];
    return [
      ...mlbbTabs,
      ...present.filter((category) => !mlbbTabs.includes(category))
    ];
  },[flatProducts,game]);

  const addToCart = (product) => {
    const fields=Array.isArray(product.customer_input_fields)?product.customer_input_fields:[];
    const values=customerInputs[product.id]||{};
    const missing=fields.find((field)=>field.required&&!String(values[field.label]||'').trim());
    if(missing){setSelected({variant_id:Number(product.variant_id),product});setNotice('Lengkapi data "'+missing.label+'" sebelum melanjutkan.');return false;}
    if(!cart.some((item)=>item.productId===product.id)&&cart.length>=10){setNotice('Keranjang maksimal 10 produk.');return false;}
    setCart((current)=>{
      const found=current.find((item)=>item.productId===product.id);
      if(found)return current.map((item)=>item.productId===product.id?{...item,quantity:Math.min(5,item.quantity+1),customerInput:values}:item);
      if(current.length>=10){setNotice('Keranjang maksimal 10 produk.');return current;}
      return [...current,{productId:product.id,name:product.name,price:Number(product.sale_price_idr),quantity:1,customerInput:values}];
    });
    setNotice(product.name+' ditambahkan ke keranjang.');
    setSelected(null);
    return true;
  };

  const updateCustomerInput = (productId,label,value) => {
    setCustomerInputs((current) => ({
      ...current,
      [productId]:{...(current[productId] || {}),[label]:value}
    }));
    setCart((current) => current.map((item) => item.productId === productId
      ? {...item,customerInput:{...(item.customerInput || {}),[label]:value}}
      : item));
  };

  const setQuantity = (productId,quantity) => {
    setCart((current) => quantity < 1 ? current.filter((item) => item.productId !== productId) :
      current.map((item) => item.productId === productId ? {...item,quantity:Math.min(5,quantity)} : item));
  };

  const checkout = async () => {
    if (!cart.length) return;
    let activeCustomer = customer;
    if (!activeCustomer) activeCustomer = await loadCustomer().catch(() => null);
    if (!activeCustomer) {
      setNotice('Masuk ke akun VAULT CORE untuk menyimpan pesanan atas nama Anda.');
      window.location.assign(customerLoginHref());
      return;
    }
    setCartError('');
    setBuying(true);
    setNotice('Membuat tagihan QRIS dinamis…');
    try {
      const initData = getInitData();
      const response = await fetch(API + '/api/website/orders',{
        method:'POST',
        headers:{'content-type':'application/json',...(initData ? {'x-telegram-init-data':initData} : {})},
        credentials:'include',
        body:JSON.stringify({items:cart.map(({productId,quantity,customerInput})=>({productId,quantity,customerInput:customerInput||{}}))})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Checkout QRIS gagal dibuat.');
      setCart([]);
      setCartOpen(false);
      setQrisPayment({
        orderNumber:data.orderNumber,
        totalIdr:Number(data.totalIdr),
        paymentReference:data.paymentReference,
        qrisImage:data.qrisImage,
        expiresAt:data.expiresAt
      });
      setNotice('QRIS dinamis untuk pesanan ' + data.orderNumber + ' berhasil dibuat.');
    } catch(e) {
      const message=e.message || 'Checkout QRIS gagal dibuat.';
      setCartError(message);
      setNotice(message);
    } finally {
      setBuying(false);
    }
  };

  const checkQrisPayment = async () => {
    if (!qrisPayment?.orderNumber) return;
    setQrisChecking(true);
    try {
      const initData=getInitData();
      const response=await fetch(API+'/api/website/orders/'+encodeURIComponent(qrisPayment.orderNumber)+'/payment',{
        headers:initData?{'x-telegram-init-data':initData}:{},
        credentials:'include',
        cache:'no-store'
      });
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||'Status pembayaran belum dapat diperiksa.');
      if(data.paid){
        setQrisPayment(null);
        setNotice(data.refundPending
          ? 'Pembayaran diterima setelah reservasi berakhir. Pesanan '+data.orderNumber+' masuk rekonsiliasi refund oleh Owner.'
          : 'Pembayaran QRIS terverifikasi. Pesanan '+data.orderNumber+' diteruskan ke proses pemenuhan.');
        await loadOrders().catch(()=>{});
      }else if(data.status==='CANCELLED'){
        setQrisPayment(null);
        setNotice('Tagihan QRIS telah kedaluwarsa. Bila saldo sudah terpotong, status pembayaran tetap dapat direkonsiliasi oleh sistem.');
        await loadOrders().catch(()=>{});
      }else{
        setNotice('Pembayaran belum terdeteksi. Status: '+(data.status||'pending')+'.');
      }
    }catch(e){
      setNotice(e.message||'Status pembayaran belum dapat diperiksa.');
    }finally{
      setQrisChecking(false);
    }
  };

  const showOrders = useCallback(async () => {
    const activeCustomer = await loadCustomer().catch(() => null);
    if (!activeCustomer) {
      window.location.assign(customerLoginHref());
      return;
    }
    setOrdersOpen(true);
    setOrdersLoading(true);
    setOrdersError('');
    try { await loadOrders(); }
    catch(e) { setOrdersError(e.message || 'Riwayat pesanan tidak dapat dimuat.'); }
    finally { setOrdersLoading(false); }
  },[loadCustomer,loadOrders]);

  useEffect(() => {
    const openOrdersFromHash = () => {
      if (window.location.hash === '#transactions') showOrders();
    };
    openOrdersFromHash();
    window.addEventListener('hashchange',openOrdersFromHash);
    return () => window.removeEventListener('hashchange',openOrdersFromHash);
  },[showOrders]);

  const totalIdr = cart.reduce((sum,item) => sum + item.price * item.quantity,0);
  const activeVariant = selected ? (variants.find((item) => Number(item.variant_id) === selected.variant_id) || {
    game:selected.product?.game,category:selected.product?.group,name:selected.product?.variant_name || selected.product?.name
  }) : null;
  const noActiveSku = visibleProducts.length === 0;

  return (
    <div className="vc4-shell">
      <CustomerStoreHeader>
        <CustomerHeaderAction href="#catalog-search" icon="search" label="Cari produk"/>
        <CustomerHeaderAction href={WEB_ROUTES.orders} icon="bell" label="Riwayat pesanan"/>
        <CustomerHeaderAction href={WEB_ROUTES.account} icon="user" label={customer ? 'Profil akun' : 'Masuk akun'}/>
        <CustomerHeaderAction onClick={() => setCartOpen(true)} icon="cart" label="Keranjang" badge={cart.reduce((n,item)=>n+item.quantity,0)}/>
      </CustomerStoreHeader>

      <main className="vc4-main">
        <section className="vc4-page-head">
          <h1>Katalog<span>.</span></h1>
          <div>
            <h2>Produk game dan layanan digital pilihan.</h2>
            <p>Pilih game dan jenis produk. Harga, ketersediaan, dan estimasi mengikuti listing backend.</p>
          </div>
        </section>

        <section className="vc4-search-row" aria-label="Cari produk">
          <NavigationIcon name="search"/>
          <input id="catalog-search" type="search" value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Cari akun game atau layanan joki…" aria-label="Cari produk atau varian" autoComplete="off"/>
          {search && <button type="button" onClick={()=>setSearch('')} aria-label="Hapus pencarian">×</button>}
        </section>

        <section className="vc4-game-row" id="game-catalog" aria-label="Pilih game">
          <button type="button" className={game==='ALL'?'selected':''} onClick={() => setGame('ALL')}>
            <span className="vc4-game-tile vc4-all-games">VC</span><span>Semua</span>
          </button>
          {Object.entries(GAME_NAMES).map(([code,label]) => <button type="button" key={code} className={game===code?'selected':''} onClick={() => setGame(code)}>
            <span className="vc4-game-tile"><img src={GAME_ART[MARKET_GAME_CODE[code]]} alt="" loading="lazy"/></span><span>{label}</span>
          </button>)}
        </section>

        <section className="vc4-filter-bar" aria-label="Jenis produk">
          {['ALL',...availableGroups].map((item) => <button type="button" key={item} className={group===item?'active':''} onClick={() => setGroup(item)}>
            {item==='ALL'?'Semua jenis':item==='Jasa Joki'?'Joki':item}
          </button>)}
        </section>

        <section className={"vc4-featured-hero vc4-featured-hero-compact " + (featuredProduct ? "has-product" : "no-product")} aria-label="Sorotan katalog">
          <div className="vc4-featured-copy">
            <div className="vc4-featured-kicker"><span>VAULT CORE PICKS</span><span className="vc4-featured-live">KATALOG AKTIF</span></div>
            <h2>{featuredProduct ? featuredProduct.name : 'Temukan akun game pilihanmu.'}</h2>
            <p>{featuredProduct ? `${featuredProduct.game} · ${featuredProduct.variant_name} · Detail dan stok diperbarui dari katalog.` : 'Jelajahi produk game dengan detail dan status ketersediaan yang bersumber dari katalog.'}</p>
            {featuredProduct && <div className="vc4-featured-price"><small>HARGA SAAT INI</small><PriceDisplay product={featuredProduct}/></div>}
            <div className="vc4-featured-actions">
              {featuredProduct && <button type="button" onClick={() => setSelected({variant_id:featuredProduct.variant_id,product:featuredProduct})}>Lihat detail produk <span>↗</span></button>}
            </div>
          </div>
          <div className="vc4-featured-art" aria-hidden="true">
            <img src={GAME_ART[MARKET_GAME_CODE[featuredProduct?.game_code]] || GAME_ART.MLBB} alt="" loading="lazy"/>
          </div>
        </section>

        {game==='MLBB' && group==='Akun' && <section className="vc4-mlbb-filters">
          <div className="vc4-mlbb-head"><strong>Filter akun MLBB</strong><button type="button" onClick={()=>setFiltersOpen((v)=>!v)}>{filtersOpen?'Tutup filter':'Tampilkan filter'}</button></div>
          {filtersOpen && <div className="vc4-mlbb-grid">
            <label>Win Rate (%)<span><input type="number" min="0" max="100" placeholder="Min" value={filters.winMin} onChange={(e)=>setFilters({...filters,winMin:e.target.value})}/><input type="number" min="0" max="100" placeholder="Maks" value={filters.winMax} onChange={(e)=>setFilters({...filters,winMax:e.target.value})}/></span></label>
            <label>Jumlah Skin<span><input type="number" min="0" placeholder="Min" value={filters.skinMin} onChange={(e)=>setFilters({...filters,skinMin:e.target.value})}/><input type="number" min="0" placeholder="Maks" value={filters.skinMax} onChange={(e)=>setFilters({...filters,skinMax:e.target.value})}/></span></label>
            <label>Jumlah Hero<span><input type="number" min="0" placeholder="Min" value={filters.heroMin} onChange={(e)=>setFilters({...filters,heroMin:e.target.value})}/><input type="number" min="0" placeholder="Maks" value={filters.heroMax} onChange={(e)=>setFilters({...filters,heroMax:e.target.value})}/></span></label>
            <label>Rank Saat Ini<select value={filters.rank} onChange={(e)=>setFilters({...filters,rank:e.target.value})}><option value="">Semua rank</option>{RANKS.map((rank)=><option key={rank}>{rank}</option>)}</select></label>
            <fieldset><legend>Akun Terhubung Pada</legend>{PROVIDERS.map((provider)=><label key={provider} className="vc4-check"><input type="checkbox" checked={filters.providers.includes(provider)} onChange={(e)=>setFilters({...filters,providers:e.target.checked?[...filters.providers,provider]:filters.providers.filter((v)=>v!==provider)})}/>{provider}</label>)}</fieldset>
            <button type="button" className="vc4-reset" onClick={()=>setFilters({winMin:'',winMax:'',skinMin:'',skinMax:'',heroMin:'',heroMax:'',rank:'',providers:[]})}>Reset filter</button>
          </div>}
        </section>}

        {notice && <div className="vc4-notice" role="status">{notice}<button type="button" onClick={()=>setNotice('')} aria-label="Tutup">×</button></div>}
        {error && <div className="vc4-error">{error}<button type="button" onClick={loadCatalog}>Coba lagi</button></div>}
        {loading
          ? <div className="vc4-product-skeleton-grid" aria-label="Memuat produk">{Array.from({length:4},(_,i)=><div className="vc4-product-skeleton" key={i}><b className="vc4-skeleton-art"/><i className="vc4-skeleton-line"/><i className="vc4-skeleton-line short"/></div>)}</div>
          : <section className="vc4-products-section">
              <div className="vc4-products-heading"><div><span>STORE · KATALOG AKTIF</span><h2>{group==='ALL'?'Produk tersedia':group==='Jasa Joki'?'Layanan Joki':group==='Item In-Game'?'Item In-Game':group==='Produk Lainnya'?'Produk Lainnya':['Skin','Gift Hero','Gift Item'].includes(group)?group:'Akun game'}</h2></div><small>{visibleProducts.length} produk</small></div>
              {visibleProducts.length>0
                ? <div className="vc4-product-grid">
                    {visibleProducts.map((product)=>{
                      const isIndent=String(product.availability_mode||'').toUpperCase()==='INDENT';
                      const available=product.is_available===true && product.is_purchaseable===true;
                      const statusLabel=isIndent?'Inden':available?'Ready':'Habis';
                      const statusClass=isIndent?'is-pending':available?'is-ready':'is-unavailable';
                      return <article className="vc4-product-tile" key={product.id}>
                        <button type="button" className="vc4-product-tile-main" onClick={()=>setSelected({variant_id:Number(product.variant_id),product})} aria-label={'Detail '+product.name}>
                          <span className="vc4-product-tile-art">
                            <img className={product.image_url ? "is-product-image" : "is-game-icon"} src={product.image_url||GAME_ART[MARKET_GAME_CODE[product.game_code]]||GAME_ART.MLBB} alt="" loading="lazy"/>
                            <span className={'vc4-stock-indicator '+statusClass}><i/>{statusLabel}</span>
                            {String(product.tier||'').toUpperCase()==='GOLD'&&<span className="vc4-product-gold">GOLD · BEST VALUE</span>}
                          </span>
                          <span className="vc4-product-tile-copy">
                            <small>{product.game} · {product.group}</small>
                            <strong>{product.name}</strong>
                            {product.display_stock!==null&&product.display_stock!==undefined&&<small>{product.display_stock===1?'STOK TERAKHIR':typeof product.display_stock==='number'?fmt(product.display_stock)+' stok':product.display_stock}</small>}
                            <PriceDisplay product={product} compact/>
                          </span>
                        </button>
                        <div className="vc4-product-tile-actions">
                          <button type="button" disabled={!available} onClick={()=>addToCart(product)}>{available?'Tambah':'Tidak tersedia'}</button>
                        </div>
                      </article>;
                    })}
                  </div>
                : <div className="vc4-empty"><h2>Produk tidak ditemukan.</h2><p>Ubah game, jenis produk, atau kata pencarian.</p></div>}
            </section>}
        <section className="vc4-purchase-journey" id="catalog-footer-buy-guide" aria-label="Alur pembelian">
          <div className="vc4-journey-heading"><span>MUDAH & TERARAH</span><strong>Alur pembelian</strong></div>
          <ol>
            <li><span>01</span><div><strong>Pilih game</strong><small>Tentukan kategori dan akun</small></div></li>
            <li><span>02</span><div><strong>Periksa detail</strong><small>Cek spesifikasi dan ketentuan</small></div></li>
            <li><span>03</span><div><strong>Bayar dengan QRIS</strong><small>Pindai kode QRIS dinamis</small></div></li>
          </ol>
        </section>

        <footer className="vc4-footer">
          <p>Website dan Telegram Mini App menggunakan katalog, akun pelanggan, dan backend VAULT CORE yang sama.</p>
          <p>Status pembayaran ditetapkan oleh backend setelah verifikasi resmi sesuai kanal transaksi. Telegram Mini App tetap menggunakan invoice resmi Telegram Stars (XTR). Data Joki hanya berupa identitas game dan parameter pengerjaan; password, OTP, dan kredensial autentikasi tidak diminta.</p>
        </footer>
      </main>

      {selected && <div className="vc4-overlay vc4-detail-overlay" role="presentation" onClick={()=>setSelected(null)}>
        <section className="vc4-dialog vc4-detail-dialog" role="dialog" aria-modal="true" aria-label="Detail produk" onClick={(e)=>e.stopPropagation()}>
          <button className="vc4-close" type="button" onClick={()=>setSelected(null)} aria-label="Tutup detail produk">×</button>
          <div className="vc4-detail-scroll">
            <span className="vc4-eyebrow">{activeVariant?.game} · {activeVariant?.category}</span>
            <h2>{activeVariant?.name}</h2>
            {selected.product ? <>
              <h3>{selected.product.name}</h3>
              <div className="vc4-product-status">{getProductAvailability(selected.product)}</div>
              {String(selected.product.tier || '').toUpperCase()==='GOLD' && <div className="vc4-detail-tier-gold">✦ GOLD · BEST VALUE</div>}
              {Array.isArray(selected.product.image_gallery)&&selected.product.image_gallery.length>0&&<div className="vc4-gallery">{selected.product.image_gallery.map((url,index)=><img key={url+index} src={url} alt={selected.product.name+' '+(index+1)} loading="lazy"/>)}</div>}
              <p>{selected.product.description}</p>
              {selected.product.customer_terms && <section className="vc4-product-terms"><h3>Ketentuan produk</h3><p>{selected.product.customer_terms}</p></section>}
              {selected.product.availability_mode === 'INDENT' && <p className="vc4-eta">Tenggat INDENT: maksimal {selected.product.indent_deadline_days} hari kalender setelah pembayaran.</p>}
              {selected.product.fulfillment_eta && <p className="vc4-eta">Estimasi pemenuhan: {selected.product.fulfillment_eta}</p>}
              {selected.product.group === 'Akun' && <section className="vc4-security-guide"><h3>Keamanan Akun</h3><ol><li>Periksa detail akun dan kesesuaian spesifikasi sebelum konfirmasi.</li><li>Ganti kata sandi setelah menerima akses akun.</li><li>Aktifkan verifikasi dua langkah pada akun yang mendukung.</li><li>Pastikan email dan metode pemulihan berada dalam kendali pembeli.</li></ol><p>Garansi mengikuti ketentuan yang ditetapkan pada detail produk.</p></section>}
              <section className="vc4-listing-specs"><h4>Spesifikasi Produk</h4><div className="vc4-details">{safeAttrs(selected.product.attributes).map(([key,value])=><div key={key}><span>{key.replaceAll('_',' ').replace(/\b[a-z]/g,letter=>letter.toUpperCase())}</span><strong>{String(value)}</strong></div>)}</div></section>
              {Array.isArray(selected.product.customer_input_fields)&&selected.product.customer_input_fields.length>0&&<section className="vc4-customer-inputs"><h4>Data untuk Pesanan</h4><p>Isi data game dan target pengerjaan sesuai petunjuk produk.</p>{selected.product.customer_input_fields.map((field)=>{const values=customerInputs[selected.product.id]||{};return <label key={field.label}>{field.label}{field.required&&<span> · Wajib</span>}{field.type==='textarea'?<textarea maxLength={field.maxLength||240} value={values[field.label]||''} onChange={(event)=>updateCustomerInput(selected.product.id,field.label,event.target.value)}/>:<input type={field.type==='number'?'number':'text'} inputMode={field.type==='number'?'numeric':'text'} maxLength={field.type==='number'?undefined:(field.maxLength||240)} value={values[field.label]||''} onChange={(event)=>updateCustomerInput(selected.product.id,field.label,event.target.value)}/>}</label>})}</section>}
            </> : <p>Produk belum tersedia pada varian ini.</p>}
          </div>
          {selected.product && <div className="vc4-detail-buybar">
            <PriceDisplay product={selected.product}/>
            <button className="vc4-primary" type="button" disabled={!selected.product.is_available||!selected.product.is_purchaseable} onClick={()=>{if(addToCart(selected.product))setCartOpen(true);}} aria-label="Tambah ke keranjang, lanjut ke checkout">{selected.product.is_available&&selected.product.is_purchaseable?'Lanjut ke Checkout':'Tidak tersedia'}</button>
          </div>}
        </section>
      </div>}

      {cartOpen && <div className="vc4-overlay" onClick={()=>setCartOpen(false)}>
        <section className="vc4-dialog vc4-cart" role="dialog" aria-modal="true" aria-label="Keranjang" onClick={(e)=>e.stopPropagation()}>
          <button className="vc4-close" type="button" onClick={()=>{setCartOpen(false);setCartError("");}}>×</button>
          <span className="vc4-eyebrow">VAULT CORE</span><h2>Keranjang.</h2>
          {cartError && <div className="vc4-error" role="alert">{cartError}</div>}
          {cart.length===0 ? <p>Keranjang masih kosong.</p> : cart.map((item)=><div className="vc4-cart-row" key={item.productId}>
            <div><strong>{item.name}</strong><small>{fmtIdr(item.price)}</small></div>
            <div><button type="button" onClick={()=>setQuantity(item.productId,item.quantity-1)}>−</button><b>{item.quantity}</b><button type="button" onClick={()=>setQuantity(item.productId,item.quantity+1)}>+</button></div>
          </div>)}
          <div className="vc4-total"><span>Total</span><strong>{fmtIdr(totalIdr)}</strong></div>
          <button className="vc4-primary" type="button" disabled={!cart.length||buying} onClick={checkout}>{buying?'Menyiapkan QRIS…':'BAYAR'}</button>
        </section>
      </div>}

      {qrisPayment && <div className="vc4-overlay" onClick={()=>setQrisPayment(null)}>
        <section className="vc4-dialog vc4-qris-payment" role="dialog" aria-modal="true" aria-label="Pembayaran QRIS" onClick={(e)=>e.stopPropagation()}>
          <button className="vc4-close" type="button" onClick={()=>setQrisPayment(null)}>×</button>
          <span className="vc4-eyebrow">PEMBAYARAN WEBSITE</span>
          <h2>Bayar dengan QRIS.</h2>
          <p>Pesanan <strong>{qrisPayment.orderNumber}</strong></p>
          <div className="vc4-qris-amount">{fmtIdr(qrisPayment.totalIdr)}</div>
          <div className="vc4-qris-image-wrap"><img src={qrisPayment.qrisImage} alt="Kode QRIS dinamis untuk pembayaran VAULT CORE"/></div>
          <p className="vc4-qris-expiry">Selesaikan pembayaran sebelum {new Date(qrisPayment.expiresAt).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})} WIB. Tagihan berlaku 10 menit.</p>
          <button className="vc4-primary" type="button" disabled={qrisChecking} onClick={checkQrisPayment}>{qrisChecking?'Memeriksa pembayaran…':'Periksa Status Pembayaran'}</button>
          <small>Status PAID hanya diberikan setelah verifikasi backend Dipayuk.</small>
        </section>
      </div>}

      {ordersOpen && <div className="vc4-overlay vc4-orders-overlay" onClick={()=>setOrdersOpen(false)}>
        <section className="vc4-dialog vc4-orders" role="dialog" aria-modal="true" aria-label="Pesanan" onClick={(e)=>e.stopPropagation()}>
          <button className="vc4-close" type="button" onClick={()=>setOrdersOpen(false)}>×</button>
          <span className="vc4-eyebrow">AKUN PEMBELI</span><h2>Pesanan.</h2>
          {ordersLoading ? <p>Memuat pesanan…</p> : ordersError ? <p className="vc4-error-text">{ordersError}</p> : orders.length===0 ? <p>Belum ada pesanan.</p> : orders.map((order)=><article className="vc4-order" key={order.order_number}>
            <header><strong>{order.order_number}</strong><span>{STATUS[order.status]||order.status}</span></header>
            {(order.items||[]).map((item)=><div className="vc4-order-item" key={item.orderItemId||item.name}><span>{item.name} × {item.quantity}</span>
{item.customerInputs&&Object.keys(item.customerInputs).length>0&&<dl className="vc4-order-inputs">{Object.entries(item.customerInputs).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>}
            {item.fulfillmentDeadlineAt&&<small className="vc4-joki-input-note">Tenggat pemenuhan: {new Date(item.fulfillmentDeadlineAt).toLocaleString('id-ID')}</small>}
            {item.category==='Jasa Joki'&&!item.customerInputs&&<small className="vc4-joki-input-note">Data pesanan Joki ditampilkan setelah dilengkapi.</small>}
            </div>)}
            <footer>{order.payment_provider==='DIPAYUK_QRIS'?fmtIdr(order.total_idr):fmt(order.total_xtr)+' XTR'} · {new Date(order.created_at).toLocaleString('id-ID')}</footer>
            {order.payment_provider==='DIPAYUK_QRIS'&&order.status==='FULFILLING'&&<small className="vc4-joki-input-note">Pembayaran QRIS sudah terverifikasi. Proses penyerahan dipantau melalui akun website ini. Telegram tidak diperlukan.</small>}
            {order.payment_provider==='DIPAYUK_QRIS'&&order.status==='PENDING_PAYMENT'&&<button className="vc4-resume-qris" type="button" onClick={()=>resumeQrisPayment(order.order_number)}>Lanjutkan pembayaran QRIS</button>}
          </article>)}
        </section>
      </div>}

    </div>
  );
}
