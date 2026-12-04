import { Router } from 'express';
import { createOrder } from '../controllers/orderController.js';
import { getWebsiteDipayukStatus } from '../controllers/websitePaymentController.js';

const router = Router();
router.post('/orders', (req,res) => createOrder(req,res,{paymentMode:'DIPAYUK_QRIS'}));
router.get('/orders/:orderNumber/payment', getWebsiteDipayukStatus);
export default router;
