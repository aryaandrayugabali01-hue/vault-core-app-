'use client';

import { useCallback,useEffect,useState } from 'react';
import { WEB_ROUTES } from '../../lib/routes.js';
import { CustomerStoreHeader, CustomerHeaderAction } from '../../components/store-navigation.jsx';
import './page.css';

const API=process.env.NEXT_PUBLIC_API_BASE_URL||'';
const formatIdr=value=>'Rp'+Number(value||0).toLocaleString('id-ID');
function safeAccountReturnPath(value){
  if(typeof value!=='string'||!value.startsWith('/')||value.startsWith('//')||value.includes('\\\\'))return '';
  try{const target=new URL(value,'https://vaultcore.biz.id');const allowed=target.pathname==='/account'||target.pathname.startsWith('/account/')||target.pathname==='/catalog'||target.pathname.startsWith('/catalog/')||target.pathname==='/orders';
    return target.origin==='https://vaultcore.biz.id'&&allowed?target.pathname+target.search+target.hash:'';}catch{return '';}
}
export default function CustomerAccountPage(){
  const [customer,setCustomer]=useState(null),[status,setStatus]=useState('checking'),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false),[mode,setMode]=useState('login'),[username,setUsername]=useState(''),[password,setPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState('');
  const [recoveryInput,setRecoveryInput]=useState(''),[issuedRecoveryCode,setIssuedRecoveryCode]=useState('');
  const [nextPath,setNextPath]=useState('');
  const [googleEnabled,setGoogleEnabled]=useState(false);
  const [wallet,setWallet]=useState({balanceIdr:null,entries:[],pendingTopup:null});
  const [walletLoading,setWalletLoading]=useState(false),[walletBusy,setWalletBusy]=useState(false),[walletChecking,setWalletChecking]=useState(false);
  const [topupAmount,setTopupAmount]=useState(''),[walletMessage,setWalletMessage]=useState('');
  const loadSession=useCallback(async()=>{
    setStatus('checking');
    try{const response=await fetch(API+'/api/customer-auth/session',{credentials:'include',cache:'no-store'});
      const data=await response.json().catch(()=>({}));
      if(response.status === 401){setCustomer(null);setStatus('signed-out');return null;}
      if(!response.ok)throw new Error(data.message||'Sesi akun belum dapat diperiksa.');
      setCustomer(data.user||null);setStatus('signed-in');return data.user||null;
    }catch(error){setCustomer(null);setStatus('unavailable');setMessage(error.message||'Koneksi akun tidak tersedia.');return null;}
  },[]);
  const loadWallet=useCallback(async()=>{
    setWalletLoading(true);
    try{
      const response=await fetch(API+'/api/website/wallet',{credentials:'include',cache:'no-store'});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||'Saldo belum dapat dimuat.');
      const balance=Number(data.balanceIdr||0);
      if(!Number.isSafeInteger(balance)||balance<0)throw new Error('Saldo VAULT CORE tidak valid.');
      const next={balanceIdr:balance,entries:Array.isArray(data.entries)?data.entries:[],pendingTopup:data.pendingTopup||null};
      setWallet(next);
      return next;
    }finally{setWalletLoading(false);}
  },[]);
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search),next=params.get('next');
    if(next)setNextPath(safeAccountReturnPath(next));
    if(params.get('login')==='success')setMessage('Login Telegram berhasil.');
    if(params.get('login')==='telegram_linked')setMessage('Telegram berhasil ditautkan ke akun ini.');
    if(params.get('login')==='google_success')setMessage('Login dengan Google berhasil.');
    if(params.get('login')==='google_linked')setMessage('Google berhasil ditautkan ke akun ini.');
    if(params.get('login_error')==='google_not_configured')setMessage('Login Google belum aktif. Konfigurasi OAuth Google belum dipasang.');
    else if(params.get('login_error'))setMessage('Login atau penautan akun gagal. Periksa konfigurasi autentikasi dan coba kembali.');
    fetch(API+'/api/customer-auth/google/config',{cache:'no-store'})
      .then(async response=>response.ok?response.json():{enabled:false})
      .then(data=>setGoogleEnabled(data.enabled===true))
      .catch(()=>setGoogleEnabled(false));
    loadSession();
  },[loadSession]);
  useEffect(()=>{if(status==='signed-in')loadWallet().catch(error=>setWalletMessage(error.message||'Saldo belum dapat dimuat.'));},[status,loadWallet]);
  const submit=async(event)=>{
    event.preventDefault();
    if(mode==='register'&&password!==confirmPassword){setMessage('Password dan ulangi password harus sama.');return;}
    setBusy(true);setMessage('');
    try{
      const endpoint=mode==='register'?'register':mode==='recover'?'forgot-password':'login';
      const payload=mode==='recover'?{username:username.trim(),recoveryCode:recoveryInput,newPassword:password}:{username:username.trim(),password,...(mode==='register'?{confirmPassword}: {})};
      const response=await fetch(API+'/api/customer-auth/'+endpoint,{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||'Autentikasi gagal.');
      setPassword('');setConfirmPassword('');setRecoveryInput('');setCustomer(data.user||null);setStatus('signed-in');
      setIssuedRecoveryCode(data.recoveryCode||'');
      setMessage(mode==='register'?'Akun berhasil dibuat. Simpan kode pemulihan yang ditampilkan di bawah ini.':mode==='recover'?'Password berhasil diperbarui. Kode pemulihan baru ditampilkan di bawah ini.':'Login berhasil.');
    }catch(error){setMessage(error.message||'Autentikasi gagal.');}
    finally{setBusy(false);}
  };
  const copyRecoveryCode=async()=>{
    try{await navigator.clipboard.writeText(issuedRecoveryCode);setMessage('Kode pemulihan berhasil disalin. Simpan di tempat aman.');}
    catch{setMessage('Salin kode pemulihan secara manual dan simpan di tempat aman.');}
  };
  const createTopup=async(event)=>{
    event.preventDefault();
    const amountIdr=Number(topupAmount);
    if(!Number.isSafeInteger(amountIdr)||amountIdr<1){setWalletMessage('Masukkan nominal top up berupa bilangan bulat Rupiah yang positif.');return;}
    setWalletBusy(true);setWalletMessage('Membuat tagihan QRIS top up…');
    try{
      const response=await fetch(API+'/api/website/wallet/topups',{
        method:'POST',credentials:'include',headers:{'content-type':'application/json'},
        body:JSON.stringify({amountIdr})
      });
      const data=await response.json().catch(()=>({}));
      if(!response.ok){
        if(data.topup)setWallet(prev=>({...prev,pendingTopup:data.topup}));
        throw new Error(data.message||'Tagihan top up belum dapat dibuat.');
      }
      setWallet(prev=>({...prev,pendingTopup:data.topup||null}));
      setWalletMessage('Tagihan QRIS top up berhasil dibuat. Saldo bertambah setelah pembayaran terverifikasi.');
      setTopupAmount('');
    }catch(error){setWalletMessage(error.message||'Top up belum dapat diproses.');}
    finally{setWalletBusy(false);}
  };
  const checkTopup=async()=>{
    const reference=wallet.pendingTopup?.reference;
    if(!reference)return;
    setWalletChecking(true);
    try{
      const response=await fetch(API+'/api/website/wallet/topups/'+encodeURIComponent(reference),{credentials:'include',cache:'no-store'});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||'Status top up belum dapat diverifikasi.');
      if(data.topup)setWallet(prev=>({...prev,pendingTopup:data.topup}));
      if(data.paid){
        await loadWallet();
        setWalletMessage('Top up berhasil diverifikasi. Saldo '+formatIdr(data.balanceIdr)+' sudah diperbarui.');
      }else if(data.topup?.status==='EXPIRED'){
        setWalletMessage('Tagihan top up kedaluwarsa dan belum terverifikasi. Saldo belum berubah.');
      }else{
        setWalletMessage('Pembayaran belum terdeteksi. Saldo belum berubah.');
      }
    }catch(error){setWalletMessage(error.message||'Status top up belum dapat diperiksa.');}
    finally{setWalletChecking(false);}
  };
  const logout=async()=>{
    setBusy(true);try{const response=await fetch(API+'/api/customer-auth/logout',{method:'POST',credentials:'include'});
      if(!response.ok)throw new Error('Logout tidak berhasil.');setCustomer(null);setStatus('signed-out');setMessage('Anda sudah keluar dari akun VAULT CORE.');
    }catch(error){setMessage(error.message||'Logout gagal.');}finally{setBusy(false);}
  };
  const destination=nextPath||'/catalog';
  const loginUrl=API+'/api/customer-auth/oidc/start'+(nextPath ? '?next=' + encodeURIComponent(nextPath) : '');
  const googleUrl=API+'/api/customer-auth/google/start'+(nextPath ? '?next=' + encodeURIComponent(nextPath) : '');
  const googleLinkUrl=API+'/api/customer-auth/google/start?link=1';
  const name=customer?.first_name||customer?.username||customer?.email||'Pelanggan VAULT CORE';
  const initials=String(name).trim().slice(0,1).toUpperCase()||'V';
  const isSignedIn=status==='signed-in'&&Boolean(customer);

  return <main className="customer-account-page">
    <CustomerStoreHeader>
      <CustomerHeaderAction href={WEB_ROUTES.orders} icon="receipt" label="Riwayat pesanan"/>
      <CustomerHeaderAction href={WEB_ROUTES.catalog} icon="catalog" label="Buka store"/>
      {isSignedIn&&customer?.isOwner&&<CustomerHeaderAction href={WEB_ROUTES.owner} icon="user" label="Dashboard Owner"/>}
    </CustomerStoreHeader>

    <div className="customer-account-content">
      <header className="customer-account-page-heading">
        <span className="customer-account-kicker">AKUN VAULT CORE</span>
        <h1>Profil</h1>
        <p>{isSignedIn?`Selamat datang, ${name}. Akun Anda aktif.`:'Masuk atau buat akun untuk melihat dan mengelola pesanan Anda.'}</p>
      </header>

      <section className="customer-account-card">
        {status==='checking'&&<div className="customer-account-status customer-account-status-loading">Memeriksa akun Anda…</div>}

        {status==='signed-out'&&<>
          <div className="customer-profile-auth-heading">
            <h2>{mode==='register'?'Buat akun VAULT CORE':mode==='recover'?'Pulihkan akses akun':'Selamat datang kembali'}</h2>
            <p>{mode==='register'?'Daftarkan username dan password untuk mulai menggunakan akun Anda.':mode==='recover'?'Masukkan kode pemulihan untuk membuat password baru.':'Masuk untuk melihat pesanan dan mengelola akun Anda.'}</p>
          </div>

          {mode!=='recover'&&<div className="customer-account-tabs" role="tablist" aria-label="Jenis akses akun">
            <button type="button" role="tab" aria-selected={mode==='login'} className={mode==='login'?'is-active':''} onClick={()=>{setMode('login');setMessage('');setIssuedRecoveryCode('');}}>Masuk</button>
            <button type="button" role="tab" aria-selected={mode==='register'} className={mode==='register'?'is-active':''} onClick={()=>{setMode('register');setMessage('');setIssuedRecoveryCode('');}}>Daftar</button>
          </div>}

          {mode==='recover'&&<div className="customer-account-status">Gunakan kode pemulihan sekali pakai yang Anda simpan saat mendaftar atau membuat kode pemulihan.</div>}

          {mode!=='recover'&&<div className="customer-account-social-login">
            <div className="customer-account-divider"><span>MASUK LEBIH CEPAT</span></div>
            <button className="customer-account-google" type="button" disabled={!googleEnabled||busy} onClick={()=>window.location.assign(googleUrl)}>
              <span className="customer-account-google-mark" aria-hidden="true">G</span>
              <span>{googleEnabled?'Lanjutkan dengan Google':'Google belum diaktifkan'}</span>
            </button>
            {!googleEnabled&&<small className="customer-account-note">Login Google menunggu konfigurasi OAuth VAULT CORE.</small>}
            <a className="customer-account-telegram" href={loginUrl}>Lanjutkan dengan Telegram</a>
            <div className="customer-account-divider"><span>ATAU DENGAN USERNAME</span></div>
          </div>}

          <form className="customer-account-form" onSubmit={submit}>
            <label>Username
              <input autoComplete="username" minLength={mode==='register'?5:4} maxLength={24} pattern={mode==='register'?'[A-Za-z0-9_]{5,24}':'[A-Za-z0-9_]{4,24}'} required value={username} onChange={e=>setUsername(e.target.value)} placeholder={mode==='register'?'Buat username (min. 5 karakter)':'Masukkan username'}/>
            </label>
            {mode==='recover'&&<label>Kode pemulihan
              <input autoComplete="off" minLength={32} maxLength={32} required value={recoveryInput} onChange={e=>setRecoveryInput(e.target.value.toUpperCase())} placeholder="Masukkan 32 karakter kode"/>
            </label>}
            <label>{mode==='recover'?'Password baru':'Password'}
              <input autoComplete={mode==='register'||mode==='recover'?'new-password':'current-password'} type="password" minLength={mode==='register'||mode==='recover'?6:1} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)} placeholder={mode==='register'||mode==='recover'?'Minimal 6 karakter':'Masukkan password'}/>
            </label>
            {mode==='register'&&<label>Ulangi password
              <input autoComplete="new-password" type="password" minLength={6} maxLength={128} required value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Masukkan kembali password"/>
            </label>}
            <button className="customer-account-primary" type="submit" disabled={busy}>{busy?'Memproses…':mode==='register'?'Buat Akun':mode==='recover'?'Simpan Password Baru':'Masuk'}</button>
          </form>

          {mode==='login'&&<button className="customer-account-secondary" type="button" onClick={()=>{setMode('recover');setMessage('');}}>Lupa password?</button>}
          {mode==='recover'&&<button className="customer-account-secondary" type="button" onClick={()=>{setMode('login');setMessage('');}}>Kembali ke halaman masuk</button>}

          {mode==='register'&&<small className="customer-account-note">Username minimal 5 karakter. Password minimal 6 karakter.</small>}
          <a className="customer-account-secondary" href={WEB_ROUTES.catalog}>Jelajahi katalog tanpa masuk</a>
        </>}

        {status==='signed-in'&&customer&&<>
          <section className="customer-profile-identity">
            <span className="customer-profile-avatar">{customer.profileImageUrl?<img src={customer.profileImageUrl} alt="" referrerPolicy="no-referrer"/>:initials}</span>
            <span className="customer-profile-identity-copy">
              <strong>{name}</strong>
              <small>{customer.email||(customer.username?'@'+customer.username:'Akun pelanggan VAULT CORE')}</small>
            </span>
            <span className="customer-profile-active-badge">Aktif</span>
          </section>

          <section className="customer-wallet-card" aria-label="Saldo VAULT CORE">
            <div className="customer-wallet-head">
              <div><span>SALDO VAULT CORE</span><strong>{walletLoading&&wallet.balanceIdr===null?'Memuat saldo…':formatIdr(wallet.balanceIdr??0)}</strong><small>Saldo Rupiah untuk pembelian melalui website.</small></div>
              <span className="customer-wallet-symbol">Rp</span>
            </div>
            <form className="customer-wallet-form" onSubmit={createTopup}>
              <label htmlFor="customer-wallet-topup">Nominal top up (IDR)</label>
              <input id="customer-wallet-topup" type="number" inputMode="numeric" min="1" step="1" value={topupAmount} onChange={event=>setTopupAmount(event.target.value)} placeholder="Contoh: 50000" required/>
              <button type="submit" disabled={walletBusy||walletLoading||wallet.pendingTopup?.status==='PENDING'}>{walletBusy?'Membuat tagihan…':'Top up saldo melalui QRIS'}</button>
            </form>
            {wallet.pendingTopup&&<section className="customer-wallet-pending" aria-live="polite">
              <strong>{wallet.pendingTopup.status==='EXPIRED'?'Tagihan top up perlu diperiksa':'Tagihan top up menunggu pembayaran'}</strong>
              <span>{wallet.pendingTopup.reference} · {formatIdr(wallet.pendingTopup.amountIdr)}</span>
              {wallet.pendingTopup.qrisImage&&<img src={wallet.pendingTopup.qrisImage} alt="QRIS top up saldo VAULT CORE"/>}
              {wallet.pendingTopup.expiresAt&&<small>Batas pembayaran: {new Date(wallet.pendingTopup.expiresAt).toLocaleString('id-ID')}</small>}
              <button type="button" onClick={checkTopup} disabled={walletChecking}>{walletChecking?'Memeriksa…':'Periksa status top up'}</button>
            </section>}
            {walletMessage&&<p className="customer-wallet-message" role="status">{walletMessage}</p>}
            <div className="customer-wallet-history"><strong>Riwayat saldo</strong>
              {wallet.entries.length===0?<small>Belum ada aktivitas saldo.</small>:wallet.entries.slice(0,8).map((entry,index)=>{
                const credit=['TOPUP_CREDIT','ORDER_REFUND_CREDIT'].includes(entry.type);
                const label=entry.type==='TOPUP_CREDIT'?'Top up QRIS':entry.type==='ORDER_REFUND_CREDIT'?'Pengembalian saldo':'Pembelian';
                return <div key={entry.reference+'-'+index}><span><b>{label}</b><small>{entry.reference||'Transaksi saldo'} · {new Date(entry.createdAt).toLocaleDateString('id-ID')}</small></span><strong className={credit?'is-credit':'is-debit'}>{credit?'+':'−'}{formatIdr(entry.amountIdr)}</strong></div>;
              })}
            </div>
          </section>
          <section className="customer-profile-provider">
            <div><strong>Akun Google</strong><small>{customer.googleLinked?'Terhubung ke '+(customer.email||'akun Google Anda'):'Tautkan Google untuk login lebih cepat'}</small></div>
            {customer.googleLinked
              ? <span className="customer-profile-state is-success">Terhubung</span>
              : googleEnabled
                ? <a className="customer-profile-inline-action" href={googleLinkUrl}>Hubungkan</a>
                : <span className="customer-profile-state">Belum aktif</span>}
          </section>

          {issuedRecoveryCode&&<section className="customer-account-recovery" aria-live="polite">
            <strong>Kode pemulihan baru</strong>
            <p>Simpan kode satu kali ini di tempat aman. Kode tidak akan ditampilkan lagi setelah halaman ditutup.</p>
            <code>{issuedRecoveryCode}</code>
            <button type="button" onClick={copyRecoveryCode}>Salin kode</button>
          </section>}

          <a className="customer-account-primary" href={destination}>{nextPath?'Lanjutkan proses pembelian':'Lihat katalog produk'}</a>
          <button className="customer-profile-logout" type="button" onClick={logout} disabled={busy}>{busy?'Memproses…':'Keluar dari akun'}</button>
        </>}

        {status==='unavailable'&&<div className="customer-account-unavailable">
          <p>Sesi akun belum dapat dimuat. Periksa koneksi Anda, lalu coba kembali.</p>
          <button className="customer-account-primary" type="button" onClick={loadSession}>Coba lagi</button>
        </div>}

        {message&&<p className="customer-account-message" role="status">{message}</p>}
      </section>
    </div>
  </main>;
}
