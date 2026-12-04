import { Router } from 'express';
import { createOrder } from '../controllers/orderController.js';
import { getPendingWebsiteDipayukOrder, getWebsiteDipayukStatus } from '../controllers/websitePaymentController.js';
import { telegramCall } from '../services/telegramApi.js';

const router=Router();
router.post('/orders',async(req,res)=>{
  if(!req.telegramUser?.id) return res.status(409).json({
    error:'TELEGRAM_LINK_REQUIRED',
    message:'Akun berhasil masuk. Tautkan Telegram sebelum checkout agar konfirmasi pembayaran dan penyerahan pesanan dapat dikirim ke akun Anda.'
  });
  try{await telegramCall('getChat',{chat_id:req.telegramUser.id});}
  catch(error){
    if(error.telegramRejected)return res.status(409).json({
      error:'TELEGRAM_BOT_START_REQUIRED',
      message:'Mulai bot VAULT CORE di Telegram terlebih dahulu agar hasil pesanan dapat dikirim. Setelah menekan Mulai, kembali ke website untuk membayar.'
    });
    return res.status(503).json({error:'TELEGRAM_CHAT_CHECK_UNAVAILABLE',message:'Status chat Telegram belum dapat diverifikasi. Silakan coba kembali.'});
  }
  return createOrder(req,res,{paymentMode:'DIPAYUK_QRIS'});
});
router.get('/orders/pending',getPendingWebsiteDipayukOrder);
router.get('/orders/:orderNumber/payment',getWebsiteDipayukStatus);
export default router;
