const RIGHTS_BASES = new Set([
  'OWNER_CREATED','OWNER_OWNED','AUTHORIZED_VENDOR','OFFICIAL_DISTRIBUTION',
  'LICENSED_CONTENT','SERVICE','OTHER'
]);
const REVIEW_STATUSES = new Set(['PENDING','APPROVED','REJECTED']);

const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const isHttpsUrl = (value) => {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
};

export function validateRightsReviewInput(input, now = new Date()) {
  const rightsBasis = clean(input?.rightsBasis, 40).toUpperCase();
  const reviewStatus = clean(input?.reviewStatus || 'PENDING', 20).toUpperCase();
  const publisherPlatform = clean(input?.publisherPlatform, 160) || null;
  const officialTermsUrl = clean(input?.officialTermsUrl, 1000) || null;
  const authorizationEvidenceReference = clean(input?.authorizationEvidenceReference, 2000) || null;
  const chainOfTitle = clean(input?.chainOfTitle, 4000);
  const transferMethod = clean(input?.transferMethod, 2000);
  const region = clean(input?.region, 240);
  const validUntilInput = clean(input?.validUntil, 40);
  const normalizedValidUntil = /^\d{4}-\d{2}-\d{2}$/.test(validUntilInput)
    ? validUntilInput + 'T23:59:59.999+07:00'
    : validUntilInput;
  const validUntil = new Date(normalizedValidUntil);
  const reviewNotes = clean(input?.reviewNotes, 4000);
  const ownerAttested = input?.ownerAttested === true;

  const errors = [];
  if (!RIGHTS_BASES.has(rightsBasis)) errors.push('INVALID_RIGHTS_BASIS');
  if (!REVIEW_STATUSES.has(reviewStatus)) errors.push('INVALID_RIGHTS_REVIEW_STATUS');
  if (publisherPlatform && publisherPlatform.length < 2) errors.push('PUBLISHER_PLATFORM_INVALID');
  if (chainOfTitle.length < 3) errors.push('CHAIN_OF_TITLE_REQUIRED');
  if (transferMethod.length < 3) errors.push('TRANSFER_METHOD_REQUIRED');
  if (region.length < 2) errors.push('REGION_REQUIRED');
  if (!Number.isFinite(validUntil.getTime()) || validUntil <= now) errors.push('VALID_UNTIL_MUST_BE_FUTURE');
  if (officialTermsUrl && !isHttpsUrl(officialTermsUrl)) errors.push('OFFICIAL_TERMS_URL_MUST_BE_HTTPS');

  if (reviewStatus === 'APPROVED' && !ownerAttested) {
    errors.push('OWNER_ATTESTATION_REQUIRED');
  }

  return {
    ok: errors.length === 0,
    errors,
    value: {
      rightsBasis, reviewStatus, publisherPlatform, officialTermsUrl,
      authorizationEvidenceReference, chainOfTitle, transferMethod, region,
      validUntil: Number.isFinite(validUntil.getTime()) ? validUntil.toISOString() : null,
      reviewNotes, ownerAttested
    }
  };
}

/**
 * CR-05/CR-17 commercial approval predicate.
 * Publisher metadata and a separate evidence URL are optional under CR-17;
 * Owner attestation, current approval, expiry, chain of title, transfer method,
 * and region remain mandatory.
 */
export function isRightsReviewUsable(review, now = new Date()) {
  if (!review || review.review_status !== 'APPROVED' || review.owner_attested !== true) return false;
  const until = new Date(review.valid_until);
  return Number.isFinite(until.getTime())
    && until > now
    && String(review.chain_of_title ?? '').trim().length >= 3
    && String(review.transfer_method ?? '').trim().length >= 3
    && String(review.region ?? '').trim().length >= 2;
}

export function canAddProductInventory(product, review, now = new Date()) {
  if (!product || product.is_test === true) return false;
  if (!['DRAFT','ACTIVE'].includes(product.status)) return false;
  if (String(product.current_rights_review_id ?? '') !== String(review?.id ?? '')) return false;
  return isRightsReviewUsable(review, now);
}

/**
 * Expire current Owner approvals lazily on catalog, Owner review and checkout
 * requests. The database trigger installed by migration 038 pauses the product
 * and disables unreserved stock in the same statement transaction. The guarded
 * listing and checkout queries remain authoritative even before that migration
 * is applied to an environment.
 */
export async function expireExpiredProductRightsReviews(db) {
  const { rows } = await db.query(`
    WITH expired AS (
      UPDATE product_rights_reviews r
      SET review_status='EXPIRED'
      FROM products p
      WHERE p.id=r.product_id
        AND p.current_rights_review_id=r.id
        AND COALESCE(p.is_test,FALSE)=FALSE
        AND r.review_status='APPROVED'
        AND r.valid_until<=NOW()
      RETURNING p.id AS product_id,p.sku,r.id AS review_id,r.valid_until
    ),
    events AS (
      INSERT INTO product_rights_review_events
        (product_id,rights_review_id,event_type,previous_status,new_status,actor_telegram_user_id,metadata)
      SELECT product_id,review_id,'REVIEW_EXPIRED','APPROVED','EXPIRED','0',
             jsonb_build_object('reason','VALID_UNTIL_REACHED','source','rights_review_maintenance')
      FROM expired
      RETURNING id
    ),
    audit AS (
      INSERT INTO admin_audit_logs(actor_telegram_user_id,action,entity_type,entity_id,metadata)
      SELECT '0','PRODUCT_RIGHTS_REVIEW_EXPIRED','PRODUCT',product_id::text,
             jsonb_build_object('sku',sku,'reviewId',review_id,'validUntil',valid_until,'source','rights_review_maintenance')
      FROM expired
      RETURNING id
    )
    SELECT product_id,review_id FROM expired
  `);
  return rows;
}
