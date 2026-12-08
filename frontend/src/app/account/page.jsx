'use client';

import { useCallback,useEffect,useState } from 'react';
import { WEB_ROUTES } from '../../lib/routes.js';
import { CustomerStoreHeader, CustomerHeaderAction, NavigationIcon } from '../../components/store-navigation.jsx';
import './page.css';

const API=process.env.NEXT_PUBLIC_API_BASE_URL||'';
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
  const loadSession=useCallback(async()=>{
    setStatus('checking');
    try{const response=await fetch(API+'/api/customer-auth/session',{credentials:'include',cache:'no-store'});
      const data=await response.json().catch(()=>({}));
      if(response.status === 401){setCustomer(null);setStatus('signed-out');return null;}
      if(!response.ok)throw new Error(data.message||'Sesi akun belum dapat diperiksa.');
      setCustomer(data.user||null);setStatus('signed-in');return data.user||null;
    }catch(error){setCustomer(null);setStatus('unavailable');setMessage(error.message||'Koneksi akun tidak tersedia.');return null;}
  },[]);
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search),next=params.get('next');
    if(next)setNextPath(safeAccountReturnPath(next));
    if(params.get('login')==='success')setMessage('Login Telegram berhasil.');
    if(params.get('login')==='telegram_linked')setMessage('Telegram berhasil ditautkan ke akun ini.');
    if(params.get('login_error'))setMessage('Login atau penautan Telegram gagal. Periksa konfigurasi callback dan coba kembali.');
    loadSession();
  },[loadSession]);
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
      setMessage(mode==='register'?'Akun berhasil dibuat. Simpan kode pemulihan sebelum melanjutkan.':mode==='recover'?'Password berhasil diperbarui. Simpan kode pemulihan baru.':'Login berhasil.');
    }catch(error){setMessage(error.message||'Autentikasi gagal.');}
    finally{setBusy(false);}
  };
  const createRecoveryCode=async()=>{
    setBusy(true);setMessage('');setIssuedRecoveryCode('');
    try{
      const response=await fetch(API+'/api/customer-auth/recovery-code',{method:'POST',credentials:'include'});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.message||'Kode pemulihan belum dapat dibuat.');
      setIssuedRecoveryCode(data.recoveryCode||'');setMessage('Kode pemulihan baru dibuat. Kode sebelumnya tidak berlaku lagi.');
      const active=await loadSession();if(active)setCustomer(active);
    }catch(error){setMessage(error.message||'Kode pemulihan gagal dibuat.');}
    finally{setBusy(false);}
  };
  const copyRecoveryCode=async()=>{
    try{await navigator.clipboard.writeText(issuedRecoveryCode);setMessage('Kode pemulihan berhasil disalin. Simpan di tempat aman.');}
    catch{setMessage('Salin kode pemulihan secara manual dan simpan di tempat aman.');}
  };
  const logout=async()=>{
    setBusy(true);try{const response=await fetch(API+'/api/customer-auth/logout',{method:'POST',credentials:'include'});
      if(!response.ok)throw new Error('Logout tidak berhasil.');setCustomer(null);setStatus('signed-out');setMessage('Anda sudah keluar dari akun VAULT CORE.');
    }catch(error){setMessage(error.message||'Logout gagal.');}finally{setBusy(false);}
  };
  const destination=nextPath||'/catalog';
  const loginUrl=API+'/api/customer-auth/oidc/start'+(nextPath ? '?next=' + encodeURIComponent(nextPath) : '');
  const linkTelegramUrl=API+'/api/customer-auth/oidc/start?link=1'+(nextPath?'&next='+encodeURIComponent(nextPath):'');
  const name=customer?.first_name||customer?.username||'Pelanggan VAULT CORE';
  const initials=String(name).trim().slice(0,1).toUpperCase()||'V';
  const isSignedIn=status==='signed-in'&&Boolean(customer);

  return <main className="customer-account-page">
    <CustomerStoreHeader>
      <CustomerHeaderAction href={WEB_ROUTES.orders} icon="receipt" label="Riwayat pesanan"/>
      <CustomerHeaderAction href={WEB_ROUTES.catalog} icon="catalog" label="Buka store"/>
    </CustomerStoreHeader>

    <div className="customer-account-content">
      <header className="customer-account-page-heading">
        <span className="customer-account-kicker">AKUN VAULT CORE</span>
        <h1>Profil</h1>
        <p>{isSignedIn?'Kelola informasi, keamanan, dan aktivitas akun Anda.':'Masuk atau buat akun untuk mengelola profil dan melihat pesanan Anda.'}</p>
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

          <div className="customer-account-divider"><span>ATAU</span></div>
          <a className="customer-account-telegram" href={loginUrl}>Lanjutkan dengan Telegram</a>
          {mode==='register'&&<small className="customer-account-note">Username minimal 5 karakter. Password minimal 6 karakter.</small>}
          <a className="customer-account-secondary" href={WEB_ROUTES.catalog}>Jelajahi katalog tanpa masuk</a>
        </>}

        {status==='signed-in'&&customer&&<>
          <section className="customer-profile-identity">
            <span className="customer-profile-avatar">{initials}</span>
            <span className="customer-profile-identity-copy">
              <strong>{name}</strong>
              <small>{customer.username?'@'+customer.username:'Akun pelanggan VAULT CORE'}</small>
            </span>
            <span className="customer-profile-active-badge">Aktif</span>
          </section>

          <section className="customer-profile-section">
            <div className="customer-profile-section-heading">
              <h2>Informasi akun</h2>
              <span>DETAIL</span>
            </div>
            <div className="customer-profile-information">
              <div><small>Nama tampilan</small><strong>{name}</strong></div>
              <div><small>Username</small><strong>{customer.username?'@'+customer.username:'Belum tersedia'}</strong></div>
            </div>
          </section>

          <section className="customer-profile-section">
            <div className="customer-profile-section-heading">
              <h2>Keamanan & akun terhubung</h2>
            </div>
            <div className="customer-profile-list">
              <div className="customer-profile-row">
                <span className="customer-profile-row-icon"><NavigationIcon name="user"/></span>
                <span className="customer-profile-row-copy"><strong>Username & password</strong><small>{customer.hasPassword?'Login dengan password aktif.':'Akun ini menggunakan metode masuk Telegram.'}</small></span>
                <span className={'customer-profile-state'+(customer.hasPassword?' is-success':'')}>{customer.hasPassword?'Aktif':'Telegram'}</span>
              </div>
              <div className="customer-profile-row">
                <span className="customer-profile-row-icon"><NavigationIcon name="bell"/></span>
                <span className="customer-profile-row-copy"><strong>Telegram</strong><small>{customer.telegramLinked?'Telegram terhubung ke akun VAULT CORE ini.':'Hubungkan Telegram untuk memakai akun yang sama di Mini App.'}</small></span>
                {customer.telegramLinked
                  ? <span className="customer-profile-state is-success">Terhubung</span>
                  : <a className="customer-profile-inline-action" href={linkTelegramUrl}>Hubungkan</a>}
              </div>
            </div>
            {customer.hasPassword&&<div className="customer-profile-recovery-action">
              <div><strong>Kode pemulihan</strong><small>{customer.hasRecoveryCode?'Kode pemulihan sudah tersedia.':'Buat kode untuk memulihkan akun jika lupa password.'}</small></div>
              <button type="button" onClick={createRecoveryCode} disabled={busy}>{busy?'Memproses…':customer.hasRecoveryCode?'Buat kode baru':'Buat kode'}</button>
            </div>}
            {issuedRecoveryCode&&<section className="customer-account-recovery">
              <strong>Kode pemulihan Anda</strong>
              <code>{issuedRecoveryCode}</code>
              <p>Simpan kode ini di tempat aman. Kode hanya ditampilkan saat dibuat.</p>
              <button type="button" onClick={copyRecoveryCode}>Salin kode</button>
            </section>}
          </section>

          <section className="customer-profile-section">
            <div className="customer-profile-section-heading">
              <h2>Aktivitas</h2>
            </div>
            <div className="customer-profile-list">
              <a className="customer-profile-menu-item" href={WEB_ROUTES.orders}>
                <span className="customer-profile-row-icon"><NavigationIcon name="receipt"/></span>
                <span className="customer-profile-row-copy"><strong>Riwayat pesanan</strong><small>Lihat pesanan dan status pembelian Anda.</small></span>
                <NavigationIcon name="chevron"/>
              </a>
              <a className="customer-profile-menu-item" href={WEB_ROUTES.catalog}>
                <span className="customer-profile-row-icon"><NavigationIcon name="catalog"/></span>
                <span className="customer-profile-row-copy"><strong>Jelajahi katalog</strong><small>Temukan akun game dan layanan yang tersedia.</small></span>
                <NavigationIcon name="chevron"/>
              </a>
              {customer.isOwner&&<a className="customer-profile-menu-item" href={WEB_ROUTES.owner}>
                <span className="customer-profile-row-icon"><NavigationIcon name="user"/></span>
                <span className="customer-profile-row-copy"><strong>Dashboard Owner</strong><small>Kelola produk dan operasional VAULT CORE.</small></span>
                <NavigationIcon name="chevron"/>
              </a>}
            </div>
          </section>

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
