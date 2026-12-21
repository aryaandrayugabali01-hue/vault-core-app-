import VaultCoreV4Catalog from '../catalog/VaultCoreV4Page';

export const metadata = {
  title: 'Favorit | VAULT CORE',
  description: 'Produk VAULT CORE yang Anda simpan sebagai favorit.'
};

export default function FavoritesPage() {
  return <VaultCoreV4Catalog favoritesOnly />;
}
