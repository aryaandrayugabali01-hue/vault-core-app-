import { validateTelegramInitData } from '../utils/telegram.js';
import { pool } from '../db/pool.js';
import { readCustomerSession } from './customerSession.js';

export async function requireTelegramUser(req,res,next){
  const initData=req.get('x-telegram-init-data');
  if(initData){
    let user;
    try{user=validateTelegramInitData(initData,process.env.TELEGRAM_BOT_TOKEN);}
    catch(error){
      console.warn('[telegram-auth] initData rejected:',error.message);
      return res.status(401).json({error:'TELEGRAM_AUTH_REQUIRED',message:'Sesi Telegram tidak dapat diverifikasi. Buka ulang VAULT CORE melalui bot Telegram.'});
    }
    try{
      const {rows}=await pool.query(
        `INSERT INTO customers(telegram_user_id,username,first_name)
         VALUES($1,$2,$3)
         ON CONFLICT(telegram_user_id) DO UPDATE SET username=EXCLUDED.username,first_name=EXCLUDED.first_name
         RETURNING id,telegram_user_id,username,login_username,first_name`,
        [String(user.id),user.username??null,user.first_name??'']);
      if(!rows[0])throw new Error('CUSTOMER_SESSION_SYNC_EMPTY');
      req.customer=rows[0];req.telegramUser=user;req.customerAuthMethod='telegram-mini-app';
      return next();
    }catch(error){
      console.error('[telegram-customer-sync]',error.message);
      return res.status(503).json({error:'CUSTOMER_SESSION_SYNC_UNAVAILABLE',message:'Data akun belum dapat disinkronkan. Coba kembali.'});
    }
  }
  const session=readCustomerSession(req.headers.cookie);
  if(!session)return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED',message:'Silakan masuk ke akun VAULT CORE.'});
  try{
    const {rows}=await pool.query(`SELECT id,telegram_user_id,username,login_username,first_name FROM customers WHERE id=$1 LIMIT 1`,[session.customerId]);
    const customer=rows[0];
    if(!customer)return res.status(401).json({error:'CUSTOMER_AUTH_REQUIRED'});
    if(session.telegramUserId&&String(customer.telegram_user_id)!==session.telegramUserId)return res.status(401).json({error:'CUSTOMER_SESSION_REVOKED'});
    req.customer=customer;
    req.telegramUser=customer.telegram_user_id?{id:String(customer.telegram_user_id),username:customer.username??undefined,first_name:customer.first_name??''}:null;
    req.customerAuthMethod=session.authMethod==='password'?'password':'telegram-web';
    return next();
  }catch(error){
    console.error('[customer-session-sync]',error.message);
    return res.status(503).json({error:'CUSTOMER_SESSION_UNAVAILABLE'});
  }
}
