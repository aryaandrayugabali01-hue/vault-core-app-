'use client';

import { useCallback,useEffect,useState } from 'react';
import { WEB_ROUTES } from '../../lib/routes.js';
import './page.css';

const API=process.env.NEXT_PUBLIC_API_BASE_URL||'';
function safeAccountReturnPath(value){
  if(typeof value!=='string'||!value.startsWith('/')||value.startsWith('//')||value.includes('\\\\'))return '';
  try{const target=new URL(value,'https://vaultcore.biz.id');const allowed=target.pathname==='/account'||target.pathname.startsWith('/account/')||target.pathname==='/catalog'||target.pathname.startsWith('/catalog/');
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
  return <main className="customer-account-page"><section className="customer-account-card">
    <a className="customer-account-brand" href={WEB_ROUTES.home} aria-label="VAULT CORE Beranda"><img src="/assets/01-brand/vaultcore-horizontal.svg" alt="VAULT CORE"/></a>
    <span className="customer-account-kicker">AKUN PELANGGAN</span><h1>Akun VAULT CORE</h1>
    <p className="customer-account-intro">Buat akun menggunakan username dan password, atau masuk dengan Telegram. Telegram dapat ditautkan kemudian ke akun yang sama untuk sinkronisasi website dan Mini App. Checkout QRIS website menggunakan akun VAULT CORE dan tidak memerlukan Telegram. Profil dan riwayat pesanan terhubung ke sistem VAULT CORE yang sama.</p>
    {status==='checking'&&<div className="customer-account-status">Memeriksa sesi akun…</div>}
    {status==='signed-out'&&<>
      {mode!=='recover'&&<div className="customer-account-tabs"><button type="button" className={mode==='login'?'is-active':''} onClick={()=>{setMode('login');setMessage('');setIssuedRecoveryCode('');}}>Masuk</button><button type="button" className={mode==='register'?'is-active':''} onClick={()=>{setMode('register');setMessage('');setIssuedRecoveryCode('');}}>Buat Akun</button></div>}
      {mode==='recover'&&<div className="customer-account-status">Pemulihan password menggunakan kode pemulihan sekali pakai yang diberikan saat pendaftaran atau dibuat dari halaman akun.</div>}
      <form className="customer-account-form" onSubmit={submit}>
        <label>Username<input autoComplete="username" minLength={mode==='register'?5:4} maxLength={24} pattern={mode==='register'?'[A-Za-z0-9_]{5,24}':'[A-Za-z0-9_]{4,24}'} required value={username} onChange={e=>setUsername(e.target.value)} placeholder={mode==='register'?'Minimal 5 karakter':'Masukkan username'}/></label>
        {mode==='recover'&&<label>Kode Pemulihan<input autoComplete="off" minLength={32} maxLength={32} required value={recoveryInput} onChange={e=>setRecoveryInput(e.target.value.toUpperCase())} placeholder="Masukkan 32 karakter kode"/></label>}
        <label>{mode==='recover'?'Password Baru':'Password'}<input autoComplete={mode==='register'||mode==='recover'?'new-password':'current-password'} type="password" minLength={mode==='register'||mode==='recover'?6:1} maxLength={128} required value={password} onChange={e=>setPassword(e.target.value)} placeholder={mode==='register'||mode==='recover'?'Minimal 6 karakter':'Masukkan password'}/></label>
        {mode==='register'&&<label>Ulangi Password<input autoComplete="new-password" type="password" minLength={6} maxLength={128} required value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Ulangi password"/></label>}
        <button className="customer-account-primary" type="submit" disabled={busy}>{busy?'Memproses…':mode==='register'?'Daftar dengan Username':mode==='recover'?'Pulihkan Password':'Masuk dengan Username'}</button>
      </form>
      {mode==='login'&&<button className="customer-account-secondary" type="button" onClick={()=>{setMode('recover');setMessage('');}}>Lupa password?</button>}
      {mode==='recover'&&<button className="customer-account-secondary" type="button" onClick={()=>{setMode('login');setMessage('');}}>Kembali ke Login</button>}
      <div className="customer-account-divider"><span>ATAU</span></div>
      <a className="customer-account-telegram" href={loginUrl}>Masuk / Daftar dengan Telegram</a>
      <small className="customer-account-note">Kode pemulihan hanya ditampilkan saat dibuat. Simpan secara pribadi agar bisa digunakan saat lupa password.</small>
      <a className="customer-account-secondary" href={WEB_ROUTES.catalog}>Lanjut melihat katalog</a>
    </>}
    {status==='signed-in'&&customer&&<>
      <div className="customer-account-identity"><span className="customer-account-avatar">{String(name).slice(0,1).toUpperCase()}</span><span><strong>{name}</strong><small>{customer.username?'@'+customer.username:'Akun pelanggan'}</small><small>ID akun: {customer.id}</small></span></div>
      <div className="customer-account-status is-success">Akun pelanggan aktif</div>
      <div className="customer-account-status">{customer.telegramLinked?'Telegram sudah ditautkan':'Telegram belum ditautkan'}</div>
      {issuedRecoveryCode&&<section className="customer-account-recovery"><strong>Simpan Kode Pemulihan</strong><code>{issuedRecoveryCode}</code><p>Kode ini hanya ditampilkan sekarang. Simpan untuk memulihkan password jika lupa.</p><button type="button" onClick={copyRecoveryCode}>Salin Kode Pemulihan</button></section>}
      {customer.hasPassword&&<button className="customer-account-secondary" type="button" onClick={createRecoveryCode} disabled={busy}>{busy?'Memproses…':customer.hasRecoveryCode?'Buat Kode Pemulihan Baru':'Buat Kode Pemulihan'}</button>}
      {!customer.telegramLinked&&<><a className="customer-account-telegram" href={linkTelegramUrl}>Tautkan Akun Telegram</a><small className="customer-account-note">Setelah ditautkan, identitas pelanggan yang sama digunakan di website dan Mini App.</small></>}
      {customer.isOwner&&<a className="customer-account-secondary" href={WEB_ROUTES.owner}>Buka Dashboard Owner</a>}
      <a className="customer-account-secondary" href={WEB_ROUTES.orders}>Lihat Riwayat Pesanan</a>
      <a className="customer-account-primary" href={destination}>Lanjutkan</a>
      <button className="customer-account-logout" type="button" onClick={logout} disabled={busy}>{busy?'Memproses…':'Keluar dari akun'}</button>
    </>}
    {status==='unavailable'&&<button className="customer-account-primary" type="button" onClick={loadSession}>Coba periksa kembali</button>}
    {message&&<p className="customer-account-message" role="status">{message}</p>}
  </section></main>;
}
