export const CATALOG_GROUP_ORDER = Object.freeze([
  'Akun',
  'Jasa Joki',
  'Skin',
  'Gift Hero',
  'Gift Item',
  'Item In-Game',
  'Produk Lainnya'
]);

export function flattenCatalogProducts(variants = []) {
  return (Array.isArray(variants) ? variants : []).flatMap((variant) =>
    (Array.isArray(variant?.skus) ? variant.skus : []).map((sku) => ({
      ...sku,
      id:Number(sku.id),
      variant_id:Number(variant.variant_id),
      variant_name:variant.name,
      game_code:variant.game_code,
      game:variant.game,
      group:variant.category
    }))
  );
}

export function isWebsiteSellable(product) {
  const price = Number(product?.sale_price_idr);
  return product?.is_available === true
    && product?.is_website_purchaseable === true
    && Number.isSafeInteger(price)
    && price > 0;
}

export function getCatalogProductStatus(product) {
  const mode = String(product?.availability_mode || '').toUpperCase();
  if (mode === 'INDENT' || mode === 'INDEN') return 'INDEN';
  return isWebsiteSellable(product) ? 'READY' : 'HABIS';
}
