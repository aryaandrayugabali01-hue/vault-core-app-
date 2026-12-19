import { createHmac, timingSafeEqual } from 'node:crypto';
import { pool } from '../db/pool.js';

const COOKIE_NAME='vault_customer_session';
const SESSION_SECONDS=7*24*60*60;
function parseCookies(header=''){
  return Object.fromEntries(String(header).split(';').map(part=>{const i=part.indexOf('=');return i<0?['','']:[part.slice(0,i).trim(),part.slice(i+1).trim()];}).filter(([key])=>key));
}
function sessionKey(){
  const token=process.env.TELEGRAM_BOT_TOKEN;
  if(!token) throw new Error('TELEGRAM_BOT_TOKEN_MISSING');
  return createHmac('sha256',token).update('vault-core-customer-session-v2').digest();
}
export function createCustomerSession(user){
  const id=String(user?.id??'');
  const customerId=String(user?.customerId??user?.id??'');
  if(!/^\d+$/.test(id)||!/^\d+$/.test(customerId)) throw new Error('CUSTOMER_SESSION_USER_INVALID');
  const payload=Buffer.from(JSON.stringify({
    id,customerId,telegramUserId:user.telegramUserId?String(user.telegramUserId):null,
    username:typeof user.username==='string'?user.username:null,
    first_name:typeof user.first_name==='string'?user.first_name:'',
    authMethod:user.authMethod==='google'?'google':user.authMethod==='password'?'password':'telegram',
    exp:Math.floor(Date.now()/1000)+SESSION_SECONDS
  })).toString('base64url');
  const signature=createHmac('sha256',sessionKey()).update(payload).digest('base64url');
  return payload+'.'+signature;
}
export function readCustomerSession(cookieHeader=''){
  try{
    const token=parseCookies(cookieHeader)[COOKIE_NAME];if(!token)return null;
    const [payload,signature,extra]=token.split('.');if(!payload||!signature||extra)return null;
    const expected=createHmac('sha256',sessionKey()).update(payload).digest();
    const received=Buffer.from(signature,'base64url');
    if(received.length!==expected.length||!timingSafeEqual(received,expected))return null;
    const user=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
    if(!/^\d+$/.test(String(user.customerId??''))||!/^\d+$/.test(String(user.id??''))||!Number.isFinite(user.exp)||user.exp<=Math.floor(Date.now()/1000))return null;
    return {id:String(user.id),customerId:String(user.customerId),telegramUserId:user.telegramUserId?String(user.telegramUserId):null,
      username:user.username??undefined,first_name:user.first_name??'',authMethod:user.authMethod==='google'?'google':user.authMethod==='password'?'password':'telegram'};
  }catch{return null;}
}
export function customerCookieHeader(token,maxAge=SESSION_SECONDS){
  const parts=[COOKIE_NAME+'='+token,'Path=/','HttpOnly','SameSite=Lax','Max-Age='+maxAge];
  if(process.env.NODE_ENV==='production')parts.push('Secure','Domain=.vaultcore.biz.id');
  return parts.join('; ');
}
export async function requireCustomerSession(req,res,next){
  try{
    const user=readCustomerSession(req.headers.cookie);
    if(!user)return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED',message:'Silakan masuk ke akun VAULT CORE.'});
    const {rows}=await pool.query(
      'SELECT id,telegram_user_id,username,login_username,first_name,email,google_sub,profile_image_url FROM customers WHERE id=$1 LIMIT 1',
      [user.customerId]
    );
    const customer=rows[0];
    if(!customer)return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED',message:'Akun pelanggan tidak ditemukan.'});
    req.customerSession=user;
    req.customer={
      id:String(customer.id),
      telegram_user_id:customer.telegram_user_id?String(customer.telegram_user_id):null,
      username:customer.login_username||customer.username||null,
      login_username:customer.login_username||null,
      first_name:customer.first_name||'',
      email:customer.email||null,
      google_sub:customer.google_sub||null,
      profile_image_url:customer.profile_image_url||null,
      auth_method:user.authMethod
    };
    return next();
  }catch(error){
    console.error('[customer-session-auth]',error.message);
    return res.status(503).json({error:'CUSTOMER_SESSION_UNAVAILABLE',message:'Sesi akun belum dapat diverifikasi.'});
  }
}
