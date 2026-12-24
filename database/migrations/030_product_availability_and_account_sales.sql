-- CR-18: product sale availability is controlled by Owner's three stock states.
-- CR-05 rights review and source binding remain mandatory commercial safeguards.
-- CR-17 removes publisher-specific/evidence-reference gates, not Owner approval,
-- attestation, validity, chain-of-title, transfer-method, region, or source binding.
UPDATE inventory_items i
SET status='AVAILABLE'
FROM products p
WHERE i.product_id=p.id
  AND i.status='UNAVAILABLE'
  AND i.reserved_order_id IS NULL
  AND NULLIF(BTRIM(i.source_reference),'') IS NOT NULL
  AND COALESCE(p.is_test,FALSE)=FALSE
  AND p.sale_price_xtr>1
  AND p.fulfillment_type IS NOT NULL
  AND i.rights_review_id=p.current_rights_review_id
  AND EXISTS (
    SELECT 1 FROM product_rights_reviews r
    WHERE r.id=p.current_rights_review_id AND r.product_id=p.id
      AND r.review_status='APPROVED' AND r.owner_attested IS TRUE
      AND r.valid_until>NOW()
      AND length(btrim(r.chain_of_title))>=3
      AND length(btrim(r.transfer_method))>=3
      AND length(btrim(r.region))>=2
  );
UPDATE products p
SET status='ACTIVE',
    availability_mode='READY',
    indent_deadline_days=NULL,
    updated_at=NOW()
WHERE COALESCE(p.is_test,FALSE)=FALSE
  AND p.sale_price_xtr>1
  AND p.fulfillment_type IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM product_rights_reviews r
    WHERE r.id=p.current_rights_review_id AND r.product_id=p.id
      AND r.review_status='APPROVED' AND r.owner_attested IS TRUE
      AND r.valid_until>NOW()
      AND length(btrim(r.chain_of_title))>=3
      AND length(btrim(r.transfer_method))>=3
      AND length(btrim(r.region))>=2
  )
  AND EXISTS (
    SELECT 1 FROM inventory_items i
    WHERE i.product_id=p.id
      AND i.status IN ('AVAILABLE','RESERVED')
      AND i.rights_review_id=p.current_rights_review_id
      AND NULLIF(BTRIM(i.source_reference),'') IS NOT NULL
  );
INSERT INTO admin_audit_logs(actor_telegram_user_id,action,entity_type,entity_id,metadata)
SELECT 0,'CR18_PRODUCTS_SET_AVAILABLE','PRODUCT',p.id::text,
       jsonb_build_object('sku',p.sku,'migration','030_product_availability_and_account_sales.sql')
FROM products p
WHERE COALESCE(p.is_test,FALSE)=FALSE
  AND p.status='ACTIVE'
  AND p.sale_price_xtr>1
  AND p.fulfillment_type IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM admin_audit_logs l
    WHERE l.entity_type='PRODUCT' AND l.entity_id=p.id::text
      AND l.action='CR18_PRODUCTS_SET_AVAILABLE'
  );
