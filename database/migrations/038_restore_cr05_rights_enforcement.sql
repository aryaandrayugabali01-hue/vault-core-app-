-- VAULT CORE CR-05/CR-17 correction.
-- Restore database-enforced rights review and source binding after the historical
-- CR-18 availability migration. Publisher-specific fields and evidence references
-- remain optional under CR-17; current Owner approval, attestation, validity,
-- chain of title, transfer method, region, and stock-source binding remain required.

CREATE OR REPLACE FUNCTION vault_core_enforce_product_rights_activation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  review product_rights_reviews%ROWTYPE;
BEGIN
  IF NEW.status <> 'ACTIVE' OR COALESCE(NEW.is_test, FALSE) = TRUE THEN
    RETURN NEW;
  END IF;

  SELECT * INTO review
  FROM product_rights_reviews
  WHERE id = NEW.current_rights_review_id
    AND product_id = NEW.id;

  IF NOT FOUND
     OR review.review_status <> 'APPROVED'
     OR review.owner_attested IS NOT TRUE
     OR review.valid_until <= NOW()
     OR length(btrim(review.chain_of_title)) < 3
     OR length(btrim(review.transfer_method)) < 3
     OR length(btrim(review.region)) < 2 THEN
    RAISE EXCEPTION 'PRODUCT_RIGHTS_REVIEW_REQUIRED'
      USING ERRCODE = '23514',
            CONSTRAINT = 'products_active_requires_current_rights_review';
  END IF;

  IF NEW.fulfillment_type IS NULL THEN
    RAISE EXCEPTION 'PRODUCT_FULFILLMENT_TYPE_REQUIRED'
      USING ERRCODE = '23514',
            CONSTRAINT = 'products_active_requires_fulfillment_type';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_rights_activation ON products;
CREATE TRIGGER trg_products_rights_activation
BEFORE INSERT OR UPDATE OF status, current_rights_review_id, fulfillment_type, is_test, attributes
ON products
FOR EACH ROW
EXECUTE FUNCTION vault_core_enforce_product_rights_activation();

CREATE OR REPLACE FUNCTION vault_core_enforce_inventory_rights_source()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  product_record products%ROWTYPE;
  review product_rights_reviews%ROWTYPE;
BEGIN
  SELECT * INTO product_record
  FROM products
  WHERE id = NEW.product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVENTORY_PRODUCT_NOT_FOUND';
  END IF;

  IF COALESCE(product_record.is_test, FALSE) = TRUE THEN
    RETURN NEW;
  END IF;

  -- Owner V4 may stage a non-sellable stock slot before the rights review exists.
  -- Such a row is always UNAVAILABLE and cannot be reserved or sold. The Owner
  -- approval endpoint binds it to the approved review before making it AVAILABLE.
  IF NEW.status = 'UNAVAILABLE' AND NEW.rights_review_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO review
  FROM product_rights_reviews
  WHERE id = NEW.rights_review_id
    AND product_id = NEW.product_id;

  IF NOT FOUND
     OR product_record.current_rights_review_id IS DISTINCT FROM NEW.rights_review_id
     OR review.review_status <> 'APPROVED'
     OR review.owner_attested IS NOT TRUE
     OR review.valid_until <= NOW()
     OR length(btrim(review.chain_of_title)) < 3
     OR length(btrim(review.transfer_method)) < 3
     OR length(btrim(review.region)) < 2
     OR NEW.source_reference IS NULL
     OR length(btrim(NEW.source_reference)) < 3 THEN
    RAISE EXCEPTION 'INVENTORY_RIGHTS_SOURCE_REVIEW_REQUIRED'
      USING ERRCODE = '23514',
            CONSTRAINT = 'inventory_requires_current_rights_source_review';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_inventory_rights_source ON inventory_items;
CREATE TRIGGER trg_inventory_rights_source
BEFORE INSERT OR UPDATE OF product_id, rights_review_id, source_reference, status
ON inventory_items
FOR EACH ROW
EXECUTE FUNCTION vault_core_enforce_inventory_rights_source();

CREATE OR REPLACE FUNCTION vault_core_restrict_product_on_invalid_rights_review()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.review_status <> 'APPROVED'
     OR NEW.owner_attested IS NOT TRUE
     OR NEW.valid_until <= NOW()
     OR length(btrim(NEW.chain_of_title)) < 3
     OR length(btrim(NEW.transfer_method)) < 3
     OR length(btrim(NEW.region)) < 2 THEN
    UPDATE products
    SET status = 'PAUSED', updated_at = NOW()
    WHERE current_rights_review_id = NEW.id
      AND COALESCE(is_test, FALSE) = FALSE
      AND status = 'ACTIVE';

    UPDATE inventory_items
    SET status = 'UNAVAILABLE'
    WHERE rights_review_id = NEW.id
      AND status = 'AVAILABLE'
      AND reserved_order_id IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_product_rights_review_restrictions ON product_rights_reviews;
CREATE TRIGGER trg_product_rights_review_restrictions
AFTER UPDATE OF review_status, owner_attested, valid_until, chain_of_title, transfer_method, region
ON product_rights_reviews
FOR EACH ROW
EXECUTE FUNCTION vault_core_restrict_product_on_invalid_rights_review();

-- Expired current approvals are explicitly recorded and automatically remove
-- sellable availability. Reserved/paid order inventory is preserved for
-- controlled reconciliation; it is not released or silently reassigned.
WITH expired AS (
  UPDATE product_rights_reviews r
  SET review_status = 'EXPIRED'
  FROM products p
  WHERE p.id = r.product_id
    AND p.current_rights_review_id = r.id
    AND COALESCE(p.is_test, FALSE) = FALSE
    AND r.review_status = 'APPROVED'
    AND r.valid_until <= NOW()
  RETURNING p.id AS product_id, p.sku, r.id AS review_id, r.valid_until
),
events AS (
  INSERT INTO product_rights_review_events
    (product_id, rights_review_id, event_type, previous_status, new_status, actor_telegram_user_id, metadata)
  SELECT product_id, review_id, 'REVIEW_EXPIRED', 'APPROVED', 'EXPIRED', '0',
         jsonb_build_object('reason', 'VALID_UNTIL_REACHED', 'migration', '038_restore_cr05_rights_enforcement.sql')
  FROM expired
  RETURNING product_id, rights_review_id
)
INSERT INTO admin_audit_logs(actor_telegram_user_id, action, entity_type, entity_id, metadata)
SELECT '0', 'PRODUCT_RIGHTS_REVIEW_EXPIRED', 'PRODUCT', product_id::text,
       jsonb_build_object('reviewId', review_id, 'reason', 'VALID_UNTIL_REACHED', 'migration', '038_restore_cr05_rights_enforcement.sql')
FROM expired;

-- Pause any commercial product that is already ACTIVE without a complete,
-- current, Owner-attested approval. Keep all historical orders and review events.
WITH paused AS (
  UPDATE products p
  SET status = 'PAUSED', updated_at = NOW()
  WHERE p.status = 'ACTIVE'
    AND COALESCE(p.is_test, FALSE) = FALSE
    AND NOT EXISTS (
      SELECT 1
      FROM product_rights_reviews r
      WHERE r.id = p.current_rights_review_id
        AND r.product_id = p.id
        AND r.review_status = 'APPROVED'
        AND r.owner_attested IS TRUE
        AND r.valid_until > NOW()
        AND length(btrim(r.chain_of_title)) >= 3
        AND length(btrim(r.transfer_method)) >= 3
        AND length(btrim(r.region)) >= 2
    )
  RETURNING p.id, p.sku, p.current_rights_review_id
)
INSERT INTO admin_audit_logs(actor_telegram_user_id, action, entity_type, entity_id, metadata)
SELECT '0', 'PRODUCT_PAUSED_INVALID_RIGHTS_REVIEW', 'PRODUCT', id::text,
       jsonb_build_object('sku', sku, 'reviewId', current_rights_review_id, 'migration', '038_restore_cr05_rights_enforcement.sql')
FROM paused;

-- Unavailable is the safe holding state for stock not bound to the current
-- valid review. Reserved stock remains attached to its existing order.
WITH disabled AS (
  UPDATE inventory_items i
  SET status = 'UNAVAILABLE'
  FROM products p
  LEFT JOIN product_rights_reviews r
    ON r.id = p.current_rights_review_id AND r.product_id = p.id
  WHERE i.product_id = p.id
    AND i.status = 'AVAILABLE'
    AND COALESCE(p.is_test, FALSE) = FALSE
    AND (
      i.rights_review_id IS DISTINCT FROM p.current_rights_review_id
      OR r.id IS NULL
      OR r.review_status <> 'APPROVED'
      OR r.owner_attested IS DISTINCT FROM TRUE
      OR r.valid_until <= NOW()
      OR length(btrim(r.chain_of_title)) < 3
      OR length(btrim(r.transfer_method)) < 3
      OR length(btrim(r.region)) < 2
      OR NULLIF(BTRIM(i.source_reference), '') IS NULL
    )
  RETURNING i.id, i.product_id
)
INSERT INTO admin_audit_logs(actor_telegram_user_id, action, entity_type, entity_id, metadata)
SELECT '0', 'INVENTORY_DISABLED_INVALID_RIGHTS_BINDING', 'INVENTORY', id::text,
       jsonb_build_object('productId', product_id, 'migration', '038_restore_cr05_rights_enforcement.sql')
FROM disabled;
