import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { pool } from '../db/pool.js';
import { readCustomerSession, createCustomerSession, customerCookieHeader } from '../middleware/customerSession.js';
import { ownerRateLimit } from '../middleware/rateLimit.js';
import { safeCustomerReturnPath } from '../utils/telegramOidc.js';
import { createGoogleOidcTransaction, validateGoogleOidcIdToken } from '../utils/googleOidc.js';

const router = Router();
const GOOGLE_REDIRECT_URI = process.env.GOOGLE_CUSTOMER_OAUTH_REDIRECT_URI || 'https://api.vaultcore.biz.id/api/customer-auth/google/callback';
const FRONTEND_ACCOUNT_URL = 'https://vaultcore.biz.id/account';
const GOOGLE_COOKIE_NAMES = ['vault_customer_google_state','vault_customer_google_nonce','vault_customer_google_verifier','vault_customer_google_return','vault_customer_google_link'];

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
function clearGoogleCookies(){ return GOOGLE_COOKIE_NAMES.map(name=>oidcCookie(name,'',0)); }
function sessionFromRequest(req){ return readCustomerSession(req.headers.cookie); }
function publicCustomer(row){
  return {id:String(row.id),telegramLinked:Boolean(row.telegram_user_id),telegramUserId:row.telegram_user_id?String(row.telegram_user_id):null,
    username:row.login_username||row.username||null,first_name:row.first_name||'',
    email:row.email||null,profileImageUrl:row.profile_image_url||null,googleLinked:Boolean(row.google_sub),
    hasPassword:Boolean(row.password_hash),hasRecoveryCode:Boolean(row.password_recovery_hash)};
}
async function issueSession(res,row,authMethod='google'){
  const token=createCustomerSession({id:row.telegram_user_id?String(row.telegram_user_id):String(row.id),
    customerId:String(row.id),telegramUserId:row.telegram_user_id?String(row.telegram_user_id):null,
    username:row.login_username||row.username||null,first_name:row.first_name||'',authMethod});
  res.setHeader('Set-Cookie',customerCookieHeader(token));
}
async function upsertGoogleCustomer(user, linkingCustomerId=''){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    let row=null;
    if(linkingCustomerId){
      const {rows:targets}=await client.query(
        'SELECT id,google_sub,email FROM customers WHERE id=$1 FOR UPDATE',[String(linkingCustomerId)]);
      row=targets[0];
      if(!row) throw new Error('CUSTOMER_ACCOUNT_NOT_FOUND');
      if(row.google_sub&&row.google_sub!==user.sub) throw new Error('CUSTOMER_GOOGLE_ALREADY_LINKED');
      const {rows:conflicts}=await client.query(
        'SELECT id,google_sub,email FROM customers WHERE id<>$3 AND (google_sub=$1 OR LOWER(email)=LOWER($2)) FOR UPDATE',
        [user.sub,user.email,String(linkingCustomerId)]);
      if(conflicts.length) throw new Error('GOOGLE_ACCOUNT_ALREADY_LINKED');
      const {rows:updated}=await client.query(
        `UPDATE customers
         SET google_sub=$2,email=$3,profile_image_url=$4,
             first_name=COALESCE(NULLIF($5,''),first_name),auth_updated_at=NOW()
         WHERE id=$1
         RETURNING id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name,google_sub,email,profile_image_url`,
        [String(linkingCustomerId),user.sub,user.email,user.photo_url||null,user.first_name||'']);
      row=updated[0];
    }else{
      const {rows:bySubject}=await client.query(
        'SELECT id,google_sub,email FROM customers WHERE google_sub=$1 FOR UPDATE',[user.sub]);
      row=bySubject[0]||null;
      if(!row){
        const {rows:byEmail}=await client.query(
          'SELECT id,google_sub,email FROM customers WHERE LOWER(email)=LOWER($1) FOR UPDATE',[user.email]);
        row=byEmail[0]||null;
      }
      if(row){
        if(row.google_sub&&row.google_sub!==user.sub) throw new Error('GOOGLE_EMAIL_ALREADY_IN_USE');
        const {rows:updated}=await client.query(
          `UPDATE customers
           SET google_sub=$2,email=$3,profile_image_url=$4,
               first_name=COALESCE(NULLIF($5,''),first_name),auth_updated_at=NOW()
           WHERE id=$1
           RETURNING id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name,google_sub,email,profile_image_url`,
          [String(row.id),user.sub,user.email,user.photo_url||null,user.first_name||'']);
        row=updated[0];
      }else{
        const {rows:created}=await client.query(
          `INSERT INTO customers (google_sub,email,profile_image_url,first_name)
           VALUES ($1,$2,$3,$4)
           RETURNING id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name,google_sub,email,profile_image_url`,
          [user.sub,user.email,user.photo_url||null,user.first_name||'']);
        row=created[0];
      }
    }
    if(!row) throw new Error('GOOGLE_CUSTOMER_SYNC_FAILED');
    await client.query('COMMIT');
    return row;
  }catch(error){
    try{await client.query('ROLLBACK');}catch{}
    throw error;
  }finally{client.release();}
}

const googleOnlyRequired=(_req,res)=>res.status(410).json({
  error:'GOOGLE_AUTH_REQUIRED',
  message:'Pendaftaran dan login akun website VAULT CORE hanya tersedia melalui Google.'
});

router.post('/register',ownerRateLimit,googleOnlyRequired);
router.post('/login',ownerRateLimit,googleOnlyRequired);
router.post('/forgot-password',ownerRateLimit,googleOnlyRequired);
router.post('/recovery-code',ownerRateLimit,googleOnlyRequired);
router.get('/config',ownerRateLimit,googleOnlyRequired);

router.get('/session',async(req,res)=>{
  try{
    const session=sessionFromRequest(req);
    if(!session) return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED'});
    const {rows}=await pool.query(
      `SELECT id,telegram_user_id,username,login_username,password_hash,password_recovery_hash,first_name,google_sub,email,profile_image_url
       FROM customers WHERE id=$1 LIMIT 1`,[session.customerId||session.id]);
    if(!rows[0]) return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED'});
    const ownerRows=rows[0].telegram_user_id
      ? await pool.query('SELECT 1 FROM owner_accounts WHERE telegram_user_id=$1 AND is_active=TRUE LIMIT 1',[String(rows[0].telegram_user_id)])
      : {rows:[]};
    return res.json({authenticated:true,user:{...publicCustomer(rows[0]),isOwner:ownerRows.rows.length>0}});
  }catch(error){console.error('[customer-session]',error.message);return res.status(503).json({error:'CUSTOMER_SESSION_UNAVAILABLE'});}
});

router.get('/oidc/start',ownerRateLimit,googleOnlyRequired);
router.get('/oidc/callback',ownerRateLimit,googleOnlyRequired);

router.get('/google/config',(_req,res)=>{
  const enabled=Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID&&process.env.GOOGLE_OAUTH_CLIENT_SECRET);
  return res.json({enabled});
});

router.get('/google/start',ownerRateLimit,(req,res)=>{
  const clientId=process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret=process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const linking=req.query.link==='1';
  const session=linking?sessionFromRequest(req):null;
  if(linking&&!session) return res.redirect(302,FRONTEND_ACCOUNT_URL+'?login_error=login_required');
  if(!clientId||!clientSecret) return res.redirect(302,FRONTEND_ACCOUNT_URL+'?login_error=google_not_configured');
  const transaction=createGoogleOidcTransaction();
  const returnPath=safeCustomerReturnPath(typeof req.query.next==='string'?req.query.next:'');
  const authorization=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorization.searchParams.set('client_id',clientId);
  authorization.searchParams.set('redirect_uri',GOOGLE_REDIRECT_URI);
  authorization.searchParams.set('response_type','code');
  authorization.searchParams.set('scope','openid email profile');
  authorization.searchParams.set('state',transaction.state);
  authorization.searchParams.set('nonce',transaction.nonce);
  authorization.searchParams.set('code_challenge',transaction.challenge);
  authorization.searchParams.set('code_challenge_method','S256');
  authorization.searchParams.set('prompt','select_account');
  res.setHeader('Set-Cookie',[
    oidcCookie(GOOGLE_COOKIE_NAMES[0],transaction.state),oidcCookie(GOOGLE_COOKIE_NAMES[1],transaction.nonce),
    oidcCookie(GOOGLE_COOKIE_NAMES[2],transaction.verifier),oidcCookie(GOOGLE_COOKIE_NAMES[3],returnPath),
    oidcCookie(GOOGLE_COOKIE_NAMES[4],linking?String(session.customerId||session.id):'')
  ]);
  return res.redirect(302,authorization.toString());
});

router.get('/google/callback',ownerRateLimit,async(req,res)=>{
  const cookies=parseCookies(req.headers.cookie);
  const readCookie=(name)=>{try{return decodeURIComponent(cookies[name]||'');}catch{return '';}};
  const returnPath=safeCustomerReturnPath(readCookie(GOOGLE_COOKIE_NAMES[3]));
  const fail=(error)=>{
    console.error('[customer-google-oidc]',error?.message||'GOOGLE_LOGIN_FAILED');
    res.setHeader('Set-Cookie',clearGoogleCookies());
    const target=new URL(FRONTEND_ACCOUNT_URL);
    if(returnPath!=='/account') target.searchParams.set('next',returnPath);
    target.searchParams.set('login_error',error?.message==='GOOGLE_OIDC_UNAVAILABLE'?'google_not_configured':'google_login_failed');
    return res.redirect(302,target.toString());
  };
  try{
    const state=String(req.query.state||''),cookieState=readCookie(GOOGLE_COOKIE_NAMES[0]);
    const nonce=readCookie(GOOGLE_COOKIE_NAMES[1]),verifier=readCookie(GOOGLE_COOKIE_NAMES[2]);
    if(!state||!cookieState||Buffer.byteLength(state)!==Buffer.byteLength(cookieState)
      ||!timingSafeEqual(Buffer.from(state),Buffer.from(cookieState))||!nonce||!verifier){
      return fail(new Error('GOOGLE_OIDC_STATE_INVALID'));
    }
    if(req.query.error||typeof req.query.code!=='string') return fail(new Error('GOOGLE_OIDC_AUTHORIZATION_DENIED'));
    const clientId=process.env.GOOGLE_OAUTH_CLIENT_ID,clientSecret=process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    if(!clientId||!clientSecret) return fail(new Error('GOOGLE_OIDC_UNAVAILABLE'));
    const body=new URLSearchParams({
      grant_type:'authorization_code',code:req.query.code,redirect_uri:GOOGLE_REDIRECT_URI,
      client_id:clientId,client_secret:clientSecret,code_verifier:verifier
    });
    const tokenResponse=await fetch('https://oauth2.googleapis.com/token',{
      method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body
    });
    const tokenData=await tokenResponse.json().catch(()=>({}));
    if(!tokenResponse.ok||typeof tokenData.id_token!=='string') return fail(new Error('GOOGLE_OIDC_TOKEN_EXCHANGE_FAILED'));
    const user=await validateGoogleOidcIdToken(tokenData.id_token,{clientId,nonce});
    const linkingId=readCookie(GOOGLE_COOKIE_NAMES[4]);
    const row=await upsertGoogleCustomer(user,linkingId);
    await issueSession(res,row,'google');
    res.append('Set-Cookie',clearGoogleCookies());
    const target=new URL(returnPath,FRONTEND_ACCOUNT_URL);
    if(target.pathname==='/account') target.searchParams.set('login',linkingId?'google_linked':'google_success');
    return res.redirect(302,target.toString());
  }catch(error){return fail(error);}
});

router.post('/logout',(_req,res)=>{
  res.setHeader('Set-Cookie',customerCookieHeader('',0));
  return res.json({authenticated:false});
});

export default router;
