import { Router } from 'express';
import { pool } from '../db/pool.js';
import { getPublicCatalogVariants } from '../services/publicCatalogService.js';

const router = Router();

router.get('/variants', async (_req,res) => {
  const variants=await getPublicCatalogVariants();
  return res.json({
    variants,
    counts:{
      variants:variants.length,
      sku:variants.reduce((count,variant)=>count+variant.skus.length,0)
    }
  });
});

router.get('/activity', async (_req,res) => {
  const {rows}=await pool.query(`
    SELECT oi.product_name_snapshot AS product_name,
           p.game_category,
           o.status,
           COALESCE(o.paid_at,o.created_at) AS activity_at
    FROM orders o
    JOIN order_items oi ON oi.order_id=o.id
    JOIN products p ON p.id=oi.product_id
    WHERE o.status IN ('PAID','FULFILLING','FULFILLED')
      AND COALESCE(p.is_test,FALSE)=FALSE
    ORDER BY COALESCE(o.paid_at,o.created_at) DESC,o.id DESC,oi.id DESC
    LIMIT 3
  `);
  const games={
    MLBB:'Mobile Legends',
    FREE_FIRE:'Free Fire',
    ROBLOX:'Roblox',
    GENSHIN:'Genshin Impact'
  };
  return res.json({
    items:rows.map((row)=>({
      product_name:row.product_name,
      game:games[row.game_category]||'Game Digital',
      status:row.status==='FULFILLED'?'FULFILLED':'PROCESSING',
      activity_at:row.activity_at
    }))
  });
});

export default router;
