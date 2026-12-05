import { Router } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { pool } from '../db/pool.js';
import { readCustomerSession, createCustomerSession, customerCookieHeader } from '../middleware/customerSession.js';
import { ownerRateLimit } from '../middleware/rateLimit.js';
import { createTelegramOidcTransaction, validateTelegramOidcIdToken, safeCustomerReturnPath } from '../utils/telegramOidc.js';

const router = Router();
const REDIRECT_URI = process.env.TELEGRAM_CUSTOMER_OIDC_REDIRECT_URI || 'https://api.vaultcore.biz.id/api/customer-auth/oidc/callback';
const FRONTEND_ACCOUNT_URL = 'https://vaultcore.biz.id/account';
const OIDC_COOKIE_NAMES = ['vault_customer_oidc_state','vault_customer_oidc_nonce','vault_customer_oidc_verifier','vault_customer_oidc_return','vault_customer_oidc_link'];

function parseCookies(header='') {
  return Object.fromEntries(String(header).split(';').map(part => {
    const i=part.indexOf('='); return i<0?['','']:[part.slice(0,i).trim(),part.slice(i+1).trim()];
  }).filter(([key])=>key));
}
function oidcCookie(name,value,maxAge=600) {
  const parts=[name+'='+encodeURIComponent(value),'Path=/api/customer-auth','HttpOnly','SameSite=Lax','Max-Age='+maxAge];
  if(process.env.NODE_ENV==='production') parts.push('Secure','Domain=.vaultcore.biz.id');
  return parts.join('; ');
}
function clearOidcCookies(){ return OIDC_COOKIE_NAMES.map(name=>oidcCookie(name,'',0)); }
function sessionFromRequest(req){ return readCustomerSession(req.headers.cookie); }
function validUsername(value){ return typeof value==='string' && /^[a-zA-Z0-9_]{4,24}$/.test(value); }
function validRegistrationUsername(value){ return typeof value==='string' && /^[a-zA-Z0-9_]{5,24}$/.test(value); }
function validPassword(value){ return typeof value==='string' && value.length>=6 && value.length<=128; }
function generateRecoveryCode(){ return randomBytes(16).toString('hex').toUpperCase(); }
function normalizeRecoveryCode(value){
  const code=typeof value==='string'?value.trim().toUpperCase():'';
  return /^[A-F0-9]{32}$/.test(code)?code:null;
}
async function hashPassword(password){
  const salt=randomBytes(16);
  const key=await globalThis.crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await globalThis.crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:310000,hash:'SHA-256'},key,512);
  return 'pbkdf2$310000$'+salt.toString('base64url')+'$'+Buffer.from(bits).toString('base64url');
}
async function verifyPassword(password,encoded){
  try{
    const [kind,iterations,saltText,hashText]=String(encoded||'').split('$');
    if(kind!=='pbkdf2'||iterations!=='310000')return false;
    const salt=Buffer.from(saltText,'base64url'),expected=Buffer.from(hashText,'base64url');
    if(salt.length!==16||expected.length!==64)return false;
    const key=await globalThis.crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
    const bits=await globalThis.crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:310000,hash:'SHA-256'},key,512);
    const actual=Buffer.from(bits);
    return timingSafeEqual(actual,expected);
  }catch{return false;}
}
function publicCustomer(row){
  return {id:String(row.id),telegramLinked:Boolean(row.telegram_user_id),telegramUserId:row.telegram_user_id?String(row.telegram_user_id):null,
    username:row.login_username||row.username||null,first_name:row.first_name||'',
    hasPassword:Boolean(row.password_hash),hasRecoveryCode:Boolean(row.password_recovery_hash)};
}
async function issueSession(res,row){
  const token=createCustomerSession({id:row.telegram_user_id?String(row.telegram_user_id):String(row.id),
    customerId:String(row.id),telegramUserId:row.telegram_user_id?String(row.telegram_user_id):null,
    username:row.login_username||row.username||null,first_name:row.first_name||'',authMethod:row.telegram_user_id?'telegram':'password'});
  res.setHeader('Set-Cookie',customerCookieHeader(token));
}
async function syncTelegramCustomer(user){
  const {rows}=await pool.query(
    `INSERT INTO customers (telegram_user_id, username, first_name)
     VALUES ($1,$2,$3)
     ON CONFLICT (telegram_user_id) DO UPDATE SET username=EXCLUDED.username,first_name=EXCLUDED.first_name
     RETURNING id,telegram_user_id,username,login_username,first_name`,
    [String(user.id),user.username??null,user.first_name??'']);
  if(!rows[0]) throw new Error('CUSTOMER_PROFILE_SYNC_FAILED');
  return rows[0];
}

async function linkTelegramCustomer(customerId,user){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const {rows}=await client.query(
      'SELECT id,telegram_user_id,login_username,password_hash FROM customers WHERE id=$1 OR telegram_user_id=$2 ORDER BY id FOR UPDATE',
      [String(customerId),String(user.id)]);
    const target=rows.find(row=>String(row.id)===String(customerId));
    if(!target) throw new Error('CUSTOMER_ACCOUNT_NOT_FOUND');
    if(target.telegram_user_id&&String(target.telegram_user_id)!==String(user.id))
      throw new Error('CUSTOMER_ACCOUNT_ALREADY_LINKED');
    const duplicate=rows.find(row=>String(row.id)!==String(customerId)&&String(row.telegram_user_id||'')===String(user.id));
    if(duplicate){
      if(duplicate.login_username||duplicate.password_hash)
        throw new Error('TELEGRAM_ACCOUNT_ALREADY_LINKED');
      await client.query('UPDATE orders SET customer_id=$2 WHERE customer_id=$1',[duplicate.id,target.id]);
      await client.query('UPDATE order_warranty_claims SET customer_id=$2 WHERE customer_id=$1',[duplicate.id,target.id]);
      await client.query('UPDATE vault_core_secret_payloads SET customer_id=$2 WHERE customer_id=$1',[duplicate.id,target.id]);
      await client.query('DELETE FROM customers WHERE id=$1',[duplicate.id]);
    }
    const {rows:linkedRows}=await client.query(
      'UPDATE customers SET telegram_user_id=$1,username=$2,first_name=$3,auth_updated_at=NOW() WHERE id=$4 AND (telegram_user_id IS NULL OR telegram_user_id=$1) RETURNING id,telegram_user_id,username,login_username,first_name',
      [String(user.id),user.username??null,user.first_name??'',String(customerId)]);
    if(!linkedRows[0]) throw new Error('TELEGRAM_ACCOUNT_ALREADY_LINKED');
    await client.query('COMMIT');
    return linkedRows[0];
  }catch(error){
    await client.query('ROLLBACK');
    throw error;
  }finally{
    client.release();
  }
}

router.post('/register',ownerRateLimit,async(req,res)=>{
  const username=String(req.body?.username||'').trim();
  const password=req.body?.password;
  const confirmPassword=req.body?.confirmPassword;
  if(!validRegistrationUsername(username)) return res.status(400).json({error:'INVALID_USERNAME',message:'Username harus 5–24 karakter: huruf, angka, atau garis bawah.'});
  if(!validPassword(password)) return res.status(400).json({error:'INVALID_PASSWORD',message:'Password harus 6–128 karakter.'});
  if(typeof confirmPassword!=='string'||password!==confirmPassword) return res.status(400).json({error:'PASSWORD_CONFIRMATION_MISMATCH',message:'Password dan ulangi password harus sama.'});
  try{
    const passwordHash=await hashPassword(password);
    const recoveryCode=generateRecoveryCode();
    const recoveryHash=await hashPassword(recoveryCode);
    const {rows}=await pool.query(
      `INSERT INTO customers(login_username,password_hash,password_recovery_hash,first_name)
       VALUES($1,$2,$3,$1) RETURNING id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name`,
      [username,passwordHash,recoveryHash]);
    await issueSession(res,rows[0]);
    return res.status(201).json({authenticated:true,user:publicCustomer(rows[0]),recoveryCode});
  }catch(error){
    if(error.code==='23505') return res.status(409).json({error:'USERNAME_TAKEN',message:'Username sudah digunakan.'});
    console.error('[customer-register]',error.message);
    return res.status(503).json({error:'REGISTRATION_UNAVAILABLE',message:'Pendaftaran belum dapat diproses.'});
  }
});

router.post('/login',ownerRateLimit,async(req,res)=>{
  const username=String(req.body?.username||'').trim();
  const password=req.body?.password;
  if(!validUsername(username)||typeof password!=='string'||password.length>128)
    return res.status(400).json({error:'INVALID_CREDENTIALS',message:'Username atau password tidak valid.'});
  try{
    const {rows}=await pool.query(
      'SELECT id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name FROM customers WHERE LOWER(login_username)=LOWER($1) LIMIT 1',[username]);
    const row=rows[0];
    if(!row||!await verifyPassword(password,row.password_hash))
      return res.status(401).json({error:'LOGIN_FAILED',message:'Username atau password salah.'});
    await issueSession(res,row);
    return res.json({authenticated:true,user:publicCustomer(row)});
  }catch(error){
    console.error('[customer-login]',error.message);
    return res.status(503).json({error:'LOGIN_UNAVAILABLE',message:'Login belum dapat diproses.'});
  }
});


router.post('/forgot-password',ownerRateLimit,async(req,res)=>{
  const username=String(req.body?.username||'').trim();
  const recoveryCode=normalizeRecoveryCode(req.body?.recoveryCode);
  const newPassword=req.body?.newPassword;
  if(!validUsername(username)||!recoveryCode||!validPassword(newPassword))
    return res.status(400).json({error:'INVALID_RECOVERY_INPUT',message:'Username, kode pemulihan, atau password baru tidak valid.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const {rows}=await client.query(
      'SELECT id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name FROM customers WHERE LOWER(login_username)=LOWER($1) FOR UPDATE',
      [username]);
    const row=rows[0];
    if(!row?.password_recovery_hash||!await verifyPassword(recoveryCode,row.password_recovery_hash)){
      await client.query('ROLLBACK');
      return res.status(401).json({error:'RECOVERY_FAILED',message:'Username atau kode pemulihan tidak cocok.'});
    }
    const passwordHash=await hashPassword(newPassword);
    const nextRecoveryCode=generateRecoveryCode();
    const nextRecoveryHash=await hashPassword(nextRecoveryCode);
    const {rows:updated}=await client.query(
      'UPDATE customers SET password_hash=$2,password_recovery_hash=$3,auth_updated_at=NOW() WHERE id=$1 RETURNING id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name',
      [row.id,passwordHash,nextRecoveryHash]);
    await client.query('COMMIT');
    await issueSession(res,updated[0]);
    return res.json({authenticated:true,user:publicCustomer(updated[0]),recoveryCode:nextRecoveryCode});
  }catch(error){
    try{await client.query('ROLLBACK');}catch{}
    console.error('[customer-password-recovery]',error.message);
    return res.status(503).json({error:'RECOVERY_UNAVAILABLE',message:'Pemulihan password belum dapat diproses.'});
  }finally{client.release();}
});

router.post('/recovery-code',ownerRateLimit,async(req,res)=>{
  const session=sessionFromRequest(req);
  if(!session)return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED'});
  try{
    const {rows}=await pool.query(
      'SELECT id,login_username,password_hash FROM customers WHERE id=$1 LIMIT 1',[session.customerId]);
    const row=rows[0];
    if(!row?.login_username||!row.password_hash)
      return res.status(409).json({error:'PASSWORD_ACCOUNT_REQUIRED',message:'Akun ini belum menggunakan username dan password.'});
    const recoveryCode=generateRecoveryCode();
    const recoveryHash=await hashPassword(recoveryCode);
    const updated=await pool.query(
      'UPDATE customers SET password_recovery_hash=$2,auth_updated_at=NOW() WHERE id=$1',
      [row.id,recoveryHash]);
    if(updated.rowCount!==1)throw new Error('RECOVERY_CODE_SAVE_FAILED');
    return res.json({recoveryCode});
  }catch(error){
    console.error('[customer-recovery-code]',error.message);
    return res.status(503).json({error:'RECOVERY_CODE_UNAVAILABLE',message:'Kode pemulihan belum dapat dibuat.'});
  }
});

router.get('/config',(_req,res)=>{
  const clientId=process.env.TELEGRAM_OIDC_CLIENT_ID;
  if(!clientId||!process.env.TELEGRAM_OIDC_CLIENT_SECRET) return res.status(503).json({error:'TELEGRAM_OIDC_UNAVAILABLE'});
  return res.json({loginMode:'oidc',clientId,redirectUri:REDIRECT_URI});
});

router.get('/session',async(req,res)=>{
  try{
    const session=sessionFromRequest(req);
    if(!session) return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED'});
    const {rows}=await pool.query(
      `SELECT id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name
       FROM customers WHERE id=$1 LIMIT 1`,[session.customerId||session.id]);
    if(!rows[0]) return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED'});
    const ownerRows=rows[0].telegram_user_id
      ? await pool.query('SELECT 1 FROM owner_accounts WHERE telegram_user_id=$1 AND is_active=TRUE LIMIT 1',[String(rows[0].telegram_user_id)])
      : {rows:[]};
    return res.json({authenticated:true,user:{...publicCustomer(rows[0]),isOwner:ownerRows.rows.length>0}});
  }catch(error){console.error('[customer-session]',error.message);return res.status(503).json({error:'CUSTOMER_SESSION_UNAVAILABLE'});}
});

router.get('/oidc/start',ownerRateLimit,(req,res)=>{
  const clientId=process.env.TELEGRAM_OIDC_CLIENT_ID,clientSecret=process.env.TELEGRAM_OIDC_CLIENT_SECRET;
  if(!clientId||!clientSecret) return res.status(503).json({error:'TELEGRAM_OIDC_UNAVAILABLE'});
  const linking=req.query.link==='1';
  const session=linking?sessionFromRequest(req):null;
  if(linking&&!session) return res.redirect(302,FRONTEND_ACCOUNT_URL+'?login_error=login_required');
  const transaction=createTelegramOidcTransaction();
  const returnPath=safeCustomerReturnPath(typeof req.query.next==='string'?req.query.next:'');
  const authorization=new URL('https://oauth.telegram.org/auth');
  authorization.searchParams.set('client_id',clientId);
  authorization.searchParams.set('redirect_uri',REDIRECT_URI);
  authorization.searchParams.set('response_type','code');
  authorization.searchParams.set('scope','openid profile');
  authorization.searchParams.set('state',transaction.state);
  authorization.searchParams.set('nonce',transaction.nonce);
  authorization.searchParams.set('code_challenge',transaction.challenge);
  authorization.searchParams.set('code_challenge_method','S256');
  res.setHeader('Set-Cookie',[
    oidcCookie(OIDC_COOKIE_NAMES[0],transaction.state),oidcCookie(OIDC_COOKIE_NAMES[1],transaction.nonce),
    oidcCookie(OIDC_COOKIE_NAMES[2],transaction.verifier),oidcCookie(OIDC_COOKIE_NAMES[3],returnPath),
    oidcCookie(OIDC_COOKIE_NAMES[4],linking?String(session.customerId||session.id):'')
  ]);
  return res.redirect(302,authorization.toString());
});

router.get('/oidc/callback',ownerRateLimit,async(req,res)=>{
  const cookies=parseCookies(req.headers.cookie);
  const returnPath=safeCustomerReturnPath(decodeURIComponent(cookies.vault_customer_oidc_return||''));
  const fail=(error)=>{
    console.error('[customer-oidc]',error?.message||'CUSTOMER_LOGIN_FAILED');
    res.setHeader('Set-Cookie',clearOidcCookies());
    const target=new URL(FRONTEND_ACCOUNT_URL);
    const safePath=returnPath;
    if(safePath!=='/account') target.searchParams.set('next',safePath);
    target.searchParams.set('login_error','telegram_login_failed');
    return res.redirect(302,target.toString());
  };
  try{
    const state=String(req.query.state||''),cookieState=decodeURIComponent(cookies.vault_customer_oidc_state||'');
    const nonce=decodeURIComponent(cookies.vault_customer_oidc_nonce||''),verifier=decodeURIComponent(cookies.vault_customer_oidc_verifier||'');
    if(!state||!cookieState||!timingSafeEqual(Buffer.from(state),Buffer.from(cookieState))||!nonce||!verifier) return fail(new Error('TELEGRAM_OIDC_STATE_INVALID'));
    if(req.query.error||typeof req.query.code!=='string') return fail(new Error('TELEGRAM_OIDC_AUTHORIZATION_DENIED'));
    const clientId=process.env.TELEGRAM_OIDC_CLIENT_ID,clientSecret=process.env.TELEGRAM_OIDC_CLIENT_SECRET;
    if(!clientId||!clientSecret) return fail(new Error('TELEGRAM_OIDC_UNAVAILABLE'));
    const body=new URLSearchParams({grant_type:'authorization_code',code:req.query.code,redirect_uri:REDIRECT_URI,client_id:clientId,code_verifier:verifier});
    const tokenResponse=await fetch('https://oauth.telegram.org/token',{method:'POST',headers:{
      'content-type':'application/x-www-form-urlencoded',
      authorization:'Basic '+Buffer.from(clientId+':'+clientSecret).toString('base64')},body});
    const tokenData=await tokenResponse.json().catch(()=>({}));
    if(!tokenResponse.ok||typeof tokenData.id_token!=='string') return fail(new Error('TELEGRAM_OIDC_TOKEN_EXCHANGE_FAILED'));
    const user=await validateTelegramOidcIdToken(tokenData.id_token,{clientId,nonce});
    const linkingId=decodeURIComponent(cookies.vault_customer_oidc_link||'');
    let row;
    if(linkingId){
      row=await linkTelegramCustomer(linkingId,user);
    }else row=await syncTelegramCustomer(user);
    await issueSession(res,row);
    res.append('Set-Cookie',clearOidcCookies());
    const target=new URL(returnPath,FRONTEND_ACCOUNT_URL);
    if(target.pathname==='/account') target.searchParams.set('login',linkingId?'telegram_linked':'success');
    return res.redirect(302,target.toString());
  }catch(error){return fail(error);}
});

router.post('/logout',(_req,res)=>{
  res.setHeader('Set-Cookie',customerCookieHeader('',0));
  return res.json({authenticated:false});
});

export default router;
