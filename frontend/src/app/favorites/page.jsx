import VaultCoreV4Catalog from '../catalog/VaultCoreV4Page';

export const metadata = {
  title: 'Favorit | VAULT CORE',
  description: 'Daftar produk VAULT CORE yang kamu simpan.'
};

export default function FavoritesPage() {
  return <VaultCoreV4Catalog favoritesOnly />;
}
