export const FAVORITES_STORAGE_KEY = 'vaultcore.favoriteProducts';

export function getFavoriteProductIds() {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(FAVORITES_STORAGE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map((value) => String(value)).filter((value) => /^\d+$/.test(value)))];
  } catch {
    return [];
  }
}

export function toggleFavoriteProduct(productId) {
  const id = String(productId ?? '');
  if (!/^\d+$/.test(id) || typeof window === 'undefined') return getFavoriteProductIds();

  const current = getFavoriteProductIds();
  const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('vaultcore:favorites-changed', { detail: { productIds: next } }));
    return next;
  } catch {
    return current;
  }
}
