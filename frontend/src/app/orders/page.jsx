'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getInitData, getTelegramWebApp } from '../../lib/telegram.js';
import { WEB_ROUTES, customerLoginHref } from '../../lib/routes.js';
import { CustomerStoreHeader, CustomerHeaderAction } from '../../components/store-navigation.jsx';
import './page.css';

const API = process.env.NEXT_PUBLIC_API_BASE_URL || '';
const STATUS_LABELS = {
  PENDING_PAYMENT: 'Menunggu pembayaran',
  PAID: 'Pembayaran diterima',
  FULFILLING: 'Sedang diproses',
  FULFILLED: 'Selesai',
  CANCELLED: 'Dibatalkan',
  REFUND_PENDING: 'Refund diproses',
  REFUNDED: 'Refund selesai',
  FAILED: 'Gagal'
};

function formatNumber(value) {
  return Number(value || 0).toLocaleString('id-ID');
}
function formatIdr(value) {
  return 'Rp' + formatNumber(value);
}
function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Tanggal tidak tersedia' : date.toLocaleString('id-ID');
}
function statusTone(status) {
  if (['PAID','FULFILLED'].includes(status)) return 'success';
  if (['FAILED','CANCELLED','REFUNDED','REFUND_PENDING'].includes(status)) return 'muted';
  if (status === 'PENDING_PAYMENT') return 'warning';
  return 'progress';
}

export default function CustomerOrdersPage() {
  const [orders,setOrders] = useState([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const requestRef = useRef(false);

  const loadOrders = useCallback(async () => {
    if (requestRef.current) return;
    requestRef.current = true;
    setLoading(true);
    setError('');
    try {
      const initData = getInitData();
      const headers = initData ? {'x-telegram-init-data':initData} : {};
      const sessionResponse = await fetch(API + '/api/customer-auth/session',{
        headers,
        credentials:'include',
        cache:'no-store'
      });
      const sessionData = await sessionResponse.json().catch(() => ({}));
      if (sessionResponse.status === 401 || (sessionResponse.ok && !sessionData.user)) {
        window.location.assign(customerLoginHref(WEB_ROUTES.orders));
        return;
      }
      if (!sessionResponse.ok) {
        throw new Error(sessionData.message || 'Sesi akun belum dapat diperiksa. Silakan coba kembali.');
      }

      const response = await fetch(API + '/api/website/orders/mine',{
        headers,
        credentials:'include',
        cache:'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        window.location.assign(customerLoginHref(WEB_ROUTES.orders));
        return;
      }
      if (!response.ok) {
        throw new Error(data.message || 'Riwayat pesanan belum dapat dimuat.');
      }
      setOrders(Array.isArray(data.orders) ? data.orders : []);
    } catch (e) {
      setError(e.message || 'Riwayat pesanan belum dapat dimuat.');
    } finally {
      requestRef.current = false;
      setLoading(false);
    }
  },[]);

  useEffect(() => {
    const telegram = getTelegramWebApp();
    telegram?.ready();
    telegram?.expand();
    loadOrders();
  },[loadOrders]);

  return (
    <div className="vc-orders-shell vc-fullwidth-page">
      <CustomerStoreHeader>
        <CustomerHeaderAction href={WEB_ROUTES.account} icon="user" label="Profil akun"/>
      </CustomerStoreHeader>
      <main className="vc-orders-page container">
        <header className="vc-orders-heading">
          <span className="vc-orders-eyebrow">AKUN PEMBELI</span>
          <h1>My Orders<span>.</span></h1>
          <p>Riwayat transaksi dan perkembangan pesanan Anda.</p>
        </header>
        {!loading && !error && <div className="vc-orders-count">{orders.length} pesanan</div>}
        {loading ? (
          <div className="vc-orders-state" role="status">Memuat riwayat pesanan…</div>
        ) : error ? (
          <section className="vc-orders-error" role="alert">
            <p>{error}</p>
            <button type="button" onClick={loadOrders} disabled={loading}>Coba lagi</button>
          </section>
        ) : orders.length === 0 ? (
          <section className="vc-orders-state">
            <h2>Belum ada pesanan.</h2>
            <p>Pesanan yang Anda buat akan tampil di halaman ini.</p>
            <a href={WEB_ROUTES.catalog}>Jelajahi Store</a>
          </section>
        ) : (
          <section className="vc-orders-list" aria-label="Daftar pesanan">
            <div className="row g-3">
            {orders.map((order) => (
              <article className="vc-order-card card h-100 col-12 col-xl-6" key={order.order_number}>
                <header className="vc-order-card-head">
                  <strong>{order.order_number}</strong>
                  <span className={'vc-order-status badge rounded-pill is-' + statusTone(order.status)}>
                    {STATUS_LABELS[order.status] || order.status || 'Status belum tersedia'}
                  </span>
                </header>
                <div className="vc-order-card-items">
                  {(order.items || []).map((item,index) => (
                    <div className="vc-order-card-item" key={item.orderItemId || item.name || index}>
                      <span>{item.name} × {item.quantity}</span>
                      {item.customerInputs && Object.keys(item.customerInputs).length > 0 && (
                        <dl className="vc-order-inputs">
                          {Object.entries(item.customerInputs).map(([label,value]) => (
                            <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>
                          ))}
                        </dl>
                      )}
                      {item.fulfillmentDeadlineAt && (
                        <small>Tenggat pemenuhan: {formatDate(item.fulfillmentDeadlineAt)}</small>
                      )}
                      {item.category === 'Jasa Joki' && !item.customerInputs && (
                        <small>Data pesanan Joki ditampilkan setelah dilengkapi.</small>
                      )}
                    </div>
                  ))}
                </div>
                <footer className="vc-order-card-footer">
                  <strong className="tabular-nums text-end">{['DIPAYUK_QRIS','WALLET_BALANCE'].includes(order.payment_provider) ? formatIdr(order.total_idr) : formatNumber(order.total_xtr) + ' XTR'}</strong>
                  <time dateTime={order.created_at}>{formatDate(order.created_at)}</time>
                </footer>
                {order.payment_provider === 'WALLET_BALANCE' && order.status === 'FULFILLING' && (
                  <p className="vc-order-card-note">Pembayaran Saldo VAULT CORE sudah diterima. Proses penyerahan dipantau melalui akun website ini.</p>
                )}
                {order.payment_provider === 'DIPAYUK_QRIS' && order.status === 'FULFILLING' && (
                  <p className="vc-order-card-note">Pembayaran QRIS sudah terverifikasi. Proses penyerahan dipantau melalui akun website ini.</p>
                )}
                {order.payment_provider === 'DIPAYUK_QRIS' && order.status === 'PENDING_PAYMENT' && (
                  <a className="vc-order-card-action btn btn-outline-success" href={WEB_ROUTES.catalog}>Lanjutkan pembayaran QRIS</a>
                )}
              </article>
            ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
