import { isRightsReviewUsable } from './rightsReviewService.js';

const ACCOUNT_CATEGORY_SLUGS = Object.freeze({
  MLBB:'mlbb-akun',
  FREE_FIRE:'free-fire-akun',
  ROBLOX:'roblox-akun',
  GENSHIN:'genshin-akun'
});

const V4_FULFILLMENT_BY_GROUP = Object.freeze({
  'Akun': new Set(['GAME_ACCOUNT_TRANSFER']),
  'Jasa Joki': new Set(['SERVICE_INSTRUCTIONS']),
  'Item In-Game': new Set(['SERVICE_INSTRUCTIONS','GIFT_CODE','REDEEM_CODE','VOUCHER_CODE','LICENSE_KEY','DIGITAL_FILE']),
  'Produk Lainnya': new Set(['GAME_ACCOUNT_TRANSFER','SERVICE_INSTRUCTIONS','GIFT_CODE','REDEEM_CODE','VOUCHER_CODE','LICENSE_KEY','DIGITAL_FILE'])
});

function isGameAccount(product) {
  return product?.fulfillment_type === 'GAME_ACCOUNT_TRANSFER'
    && ACCOUNT_CATEGORY_SLUGS[product?.game_category] === product?.marketplace_category_slug;
}

function isV4VariantProduct(product) {
  return Number.isSafeInteger(Number(product?.variant_id))
    && Number(product?.variant_id) > 0
    && V4_FULFILLMENT_BY_GROUP[product?.variant_category]?.has(product?.fulfillment_type) === true;
}

function isStandaloneCatalogProduct(product) {
  return product?.variant_category === 'Produk Lainnya'
    && V4_FULFILLMENT_BY_GROUP['Produk Lainnya'].has(product?.fulfillment_type) === true;
}

function isCheckoutableProduct(product) {
  return isGameAccount(product) || isV4VariantProduct(product) || isStandaloneCatalogProduct(product);
}

export function hasCurrentRightsReview(product, now = new Date()) {
  if (!product || product.is_test === true) return product?.is_test === true;
  const currentId = product.current_rights_review_id;
  const reviewId = product.rights_review_id ?? product.review_id;
  if (currentId == null || reviewId == null || String(currentId) !== String(reviewId)) return false;
  return isRightsReviewUsable({
    id:reviewId,
    review_status:product.rights_review_status,
    owner_attested:product.rights_review_owner_attested ?? product.owner_attested,
    valid_until:product.rights_review_valid_until ?? product.valid_until,
    chain_of_title:product.rights_review_chain_of_title ?? product.chain_of_title,
    transfer_method:product.rights_review_transfer_method ?? product.transfer_method,
    region:product.rights_review_region ?? product.region
  },now);
}

export function resolveDisplayStock({ actualStock, mode = 'EXACT_COUNT', override = null }) {
  const actual = Math.max(0, Number(actualStock) || 0);
  if (mode === 'HIDE_COUNT') return null;
  if (mode === 'IN_STOCK_ONLY') return actual > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK';
  const cap = override == null ? actual : Math.max(0, Number(override) || 0);
  return Math.min(actual, cap);
}

export function isPublicCatalogProduct(product) {
  return product?.status === 'ACTIVE'
    && product?.is_test !== true
    && isCheckoutableProduct(product)
    && hasCurrentRightsReview(product)
    && Number.isSafeInteger(Number(product?.sale_price_xtr))
    && Number(product.sale_price_xtr) > 1;
}

export function isEligibleCheckoutProduct(product, { testMode = false, ownerAuthorized = false } = {}) {
  if (!product || product.status !== 'ACTIVE') return false;
  if (product.is_test === true) return testMode && ownerAuthorized
    && isGameAccount(product) && Number(product.sale_price_xtr) === 1;
  // 1 XTR is reserved for Owner-only TEST fixtures, never commercial products.
  return !testMode
    && isCheckoutableProduct(product)
    && hasCurrentRightsReview(product)
    && Number.isSafeInteger(Number(product.sale_price_xtr))
    && Number(product.sale_price_xtr) > 1;
}
