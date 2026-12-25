import test from 'node:test';
import { readFileSync } from 'node:fs';
import { WEB_ROUTES, catalogHref, customerLoginHref } from '../frontend/src/lib/routes.js';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import crypto from 'node:crypto';
import { validateTelegramInitData } from '../backend/utils/telegram.js';
import { encryptPayload, decryptPayload, assertAllowedDigitalPayload } from '../backend/utils/encryption.js';
import { resolveDisplayStock, isPublicCatalogProduct, isEligibleCheckoutProduct } from '../backend/services/catalogService.js';
import { validateRightsReviewInput, isRightsReviewUsable, canAddProductInventory } from '../backend/services/rightsReviewService.js';
import { sendStarsInvoice, refundStarPayment, telegramCall } from '../backend/services/telegramApi.js';
import { sanitizeSuccessfulPaymentUpdate } from '../backend/utils/paymentAudit.js';
import { createDatabaseAdapter } from '../backend/db/pool.js';
import { canReconcileDelivery, isOwnerManualFulfillmentSource } from '../backend/services/deliveryService.js';
import { resolveRateLimitKey } from '../backend/middleware/rateLimit.js';
import { validateTelegramLoginPayload, createOwnerSession, ownerCookieHeader } from '../backend/middleware/ownerSession.js';
import { createCustomerSession, readCustomerSession, customerCookieHeader } from '../backend/middleware/customerSession.js';
import { createTelegramOidcTransaction, validateTelegramOidcIdToken, safeCustomerReturnPath } from '../backend/utils/telegramOidc.js';
import { splitInventoryPayloads } from '../frontend/src/lib/inventory.js';
import { submitJokiCustomerAccess } from '../backend/controllers/secretController.js';
import { isSafeProductImageUrl, normalizeProductText, normalizeProductAttributes } from '../backend/services/productDetailsService.js';
import { parseProductAttributesText, formatProductAttributesText, getCustomerVisibleProductAttributes, normalizeCustomerDisplayText } from '../frontend/src/lib/product-attributes.js';
import { validateMarketplaceCategory, normalizeImageGallery } from '../backend/services/marketplaceCategoryService.js';
import { normalizeCartItems } from '../backend/services/cartService.js';
import { releaseExpiredPendingOrders } from '../backend/services/reservationService.js';
import { sanitizeCustomerProductAttributes, sanitizeCustomerProductCopy, toPublicCatalogProduct, toLegacyCatalogResponse } from '../backend/services/publicCatalogService.js';
import { normalizeDipayukQrImage, createDipayukInvoice, verifyDipayukSignature, sanitizeDipayukWebhook } from '../backend/services/dipayukService.js';

test('Owner authorization uses Neon owner_accounts as its sole source of truth', () => {
  const ownerAuth = readFileSync(new URL('../backend/middleware/adminAuth.js', import.meta.url), 'utf8');
  const worker = readFileSync(new URL('../cloudflare/vault-core-api.js', import.meta.url), 'utf8');
  const workflow = readFileSync(new URL('../.github/workflows/deploy-production.yml', import.meta.url), 'utf8');
  assert.match(ownerAuth, /FROM owner_accounts WHERE telegram_user_id=\$1 AND is_active=TRUE/);
  assert.doesNotMatch(ownerAuth, /ADMIN_TELEGRAM_IDS/);
  assert.doesNotMatch(worker, /ADMIN_TELEGRAM_IDS/);
  assert.doesNotMatch(workflow, /secret put [\"']ADMIN_TELEGRAM_IDS/);
});

test('Telegram OIDC transaction creates independent state, nonce and PKCE values', () => {
  const first = createTelegramOidcTransaction();
  const second = createTelegramOidcTransaction();
  assert.notEqual(first.state, second.state);
  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.verifier, second.verifier);
  assert.equal(crypto.createHash('sha256').update(first.verifier).digest('base64url'), first.challenge);
});


test('all website and Owner navigation uses the canonical route registry', () => {
  assert.equal(WEB_ROUTES.home, '/');
  assert.equal(WEB_ROUTES.promo, '/#home-promotions');
  assert.equal(WEB_ROUTES.brand, '/#brand-identity');
  assert.equal(WEB_ROUTES.about, '/miniapp/index.html#/about');
  assert.equal(WEB_ROUTES.catalog, '/catalog');
  assert.equal(WEB_ROUTES.mlbbAccountCatalog, '/catalog/mlbb-akun');
  assert.equal(WEB_ROUTES.orders, '/orders');
  assert.equal(WEB_ROUTES.account, '/account');
  assert.equal(WEB_ROUTES.owner, '/admin');
  assert.equal(WEB_ROUTES.ownerProducts, '/admin/v4');
  assert.equal(WEB_ROUTES.ownerCategories, '/admin/categories');
  assert.equal(WEB_ROUTES.ownerNewProduct, '/admin/products/new');
  assert.equal(catalogHref(), WEB_ROUTES.catalog);
  assert.equal(catalogHref({game:'MLBB',group:'Akun',product:12}), '/catalog?game=MLBB&group=Akun&product=12');
  assert.equal(catalogHref({group:'Jasa Joki'}), '/catalog?group=Jasa+Joki');
  assert.equal(customerLoginHref(), '/account?next=%2Fcatalog');
  const nav = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const account = readFileSync(new URL('../frontend/src/app/account/page.jsx', import.meta.url), 'utf8');
  const owner = readFileSync(new URL('../frontend/src/app/admin/page.jsx', import.meta.url), 'utf8');
  assert.ok(nav.includes('WEB_ROUTES.orders') && nav.includes('WEB_ROUTES.account'));
  assert.ok(home.includes('catalogHref({game:game.code})') && home.includes('WEB_ROUTES.orders'));
  assert.ok(account.includes('WEB_ROUTES.owner') && account.includes('WEB_ROUTES.orders'));
  const ownerV4 = readFileSync(new URL('../frontend/src/app/admin/v4/page.jsx', import.meta.url), 'utf8');
  const ownerCategories = readFileSync(new URL('../frontend/src/app/admin/categories/page.jsx', import.meta.url), 'utf8');
  const ownerNewProduct = readFileSync(new URL('../frontend/src/app/admin/products/new/page.jsx', import.meta.url), 'utf8');
  assert.ok(ownerV4.includes('WEB_ROUTES.owner'));
  assert.ok(ownerCategories.includes('WEB_ROUTES.owner'));
  assert.ok(ownerNewProduct.includes('WEB_ROUTES.owner'));
  assert.ok(owner.includes('WEB_ROUTES.ownerProducts'));
});

test('customer navigation replaces Store with a persistent Favorites destination', () => {
  assert.equal(WEB_ROUTES.favorites, '/favorites');
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  const routes = readFileSync(new URL('../frontend/src/lib/routes.js', import.meta.url), 'utf8');
  const mini = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const favoritesPage = readFileSync(new URL('../frontend/src/app/favorites/page.jsx', import.meta.url), 'utf8');
  const favoritesStore = readFileSync(new URL('../frontend/src/lib/favorites.js', import.meta.url), 'utf8');
  const customerItems = navigation.slice(navigation.indexOf('const customerItems'), navigation.indexOf('const items = accountView'));
  assert.match(customerItems, /label: 'Favorit', icon: 'heart', href: WEB_ROUTES\.favorites/);
  assert.doesNotMatch(customerItems, /label: 'Store'/);
  assert.match(navigation, /pathname\.startsWith\('\/favorites'\)[\s\S]*?'favorites'/);
  assert.match(mini, /favorites:'\/favorites'/);
  assert.match(mini, /\['favorites','Favorit','heart'\]/);
  assert.match(mini, /case 'favorites': favoritesPage\(\)/);
  assert.match(mini, /function favoritesPage\(\)/);
  assert.match(home, /toggleFavoriteProduct\(product\.id\)/);
  assert.match(favoritesPage, /vaultcore\.favoriteProducts|toggleFavoriteProduct/);
  assert.match(favoritesStore, /FAVORITES_STORAGE_KEY = 'vaultcore\.favoriteProducts'/);
  assert.ok(routes.includes("favorites: '/favorites'"));
});

test('Home and catalogue share the same public SKU set, category order and availability rules', async () => {
  const { CATALOG_GROUP_ORDER, flattenCatalogProducts, isWebsiteSellable, getCatalogProductStatus } =
    await import('../frontend/src/lib/catalog-products.js');
  const variants = [
    {
      variant_id:1,name:'Akun MLBB',game_code:'MLBB',game:'Mobile Legends',category:'Akun',
      skus:[
        {id:'11',name:'Akun siap beli',is_available:true,is_website_purchaseable:true,sale_price_idr:50000},
        {id:'12',name:'Akun inden',availability_mode:'INDENT',is_available:true,is_website_purchaseable:true,sale_price_idr:60000},
        {id:'13',name:'Akun habis',is_available:false,is_website_purchaseable:true,sale_price_idr:40000}
      ]
    },
    {
      variant_id:2,name:'Joki Free Fire',game_code:'FF',game:'Free Fire',category:'Jasa Joki',
      skus:[{id:'21',name:'Joki belum siap',is_available:true,is_website_purchaseable:false,sale_price_idr:0}]
    }
  ];
  const products = flattenCatalogProducts(variants);
  assert.deepEqual(products.map((product) => product.id),[11,12,13,21]);
  assert.equal(products[0].variant_id,1);
  assert.equal(products[0].group,'Akun');
  assert.equal(isWebsiteSellable(products[0]),true);
  assert.equal(isWebsiteSellable(products[1]),true);
  assert.equal(isWebsiteSellable(products[2]),false);
  assert.equal(getCatalogProductStatus(products[0]),'READY');
  assert.equal(getCatalogProductStatus(products[1]),'INDEN');
  assert.equal(isWebsiteSellable(products[1]),true, 'A purchasable INDEN SKU remains eligible for checkout.');
  assert.equal(getCatalogProductStatus(products[2]),'HABIS');
  assert.equal(getCatalogProductStatus(products[3]),'HABIS');
  assert.deepEqual(CATALOG_GROUP_ORDER.slice(0,2),['Akun','Jasa Joki']);

  const home = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  assert.ok(home.includes('flattenCatalogProducts(variants)'));
  assert.ok(catalog.includes('flattenCatalogProducts(variants)'));
  assert.ok(home.includes('CATALOG_GROUP_ORDER'));
  assert.ok(home.includes('visibleProducts.map((product) => <ProductCard'));
  assert.ok(home.includes('getCatalogProductStatus(product)'));
  assert.ok(catalog.includes('getCatalogProductStatus(product)'));
  assert.ok(catalog.includes('const available=isWebsiteSellable(product)'));
  assert.doesNotMatch(home,/slice\(0,2\)/);
});
test('workers.dev is disabled for API and Web in committed Worker configurations', () => {
  const apiConfig = readFileSync(new URL('../wrangler.api.jsonc', import.meta.url), 'utf8');
  const webConfig = readFileSync(new URL('../frontend/cloudflare.config.ts', import.meta.url), 'utf8');
  const gatewayConfig = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(apiConfig, /"workers_dev": false/);
  assert.match(webConfig, /workersDev: false/);
  assert.match(gatewayConfig, /name = "vault-core-gateway"[\s\S]*workers_dev = true/);
});

test('Profile and Home layouts declare desktop and mobile responsive geometry', () => {
  const rootLayout = readFileSync(new URL('../frontend/src/app/layout.jsx', import.meta.url), 'utf8');
  assert.match(rootLayout, /export const viewport = \{[\s\S]*width: 'device-width'[\s\S]*initialScale: 1[\s\S]*viewportFit: 'cover'/);
  const profile = readFileSync(new URL('../frontend/src/app/account/page.css', import.meta.url), 'utf8');
  const premium = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('../frontend/src/app/mobile-app.css', import.meta.url), 'utf8');
  const miniCss = readFileSync(new URL('../frontend/public/miniapp/app.css', import.meta.url), 'utf8');
  assert.match(shell, /\.vc-mobile-app\{width:100%;max-width:none/);
  assert.match(shell, /@media\(min-width:768px\) and \(hover:hover\) and \(pointer:fine\)/);
  assert.match(miniCss, /#app\{position:relative;width:min\(100%,430px\)/);
  assert.match(profile, /@media\(max-width:800px\), \(hover:none\) and \(pointer:coarse\)/);
  assert.match(profile, /@media\(max-width:520px\)/);
  assert.match(profile, /\.customer-profile-panel\{[^}]*grid-template-columns:minmax\(0,1\.35fr\)/);
  assert.match(profile, /@media\s*\(hover:\s*none\)\s+and\s+\(pointer:\s*coarse\)/);
  assert.match(premium, /@media\(min-width:800px\)/);
  assert.match(premium, /\.home-v3 \.home-featured-grid[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

test('My Orders is a dedicated persistent page with no closable modal shell', () => {
  const route = readFileSync(new URL('../frontend/src/app/orders/page.jsx', import.meta.url), 'utf8');
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  const account = readFileSync(new URL('../frontend/src/app/account/page.jsx', import.meta.url), 'utf8');
  assert.equal(WEB_ROUTES.orders, '/orders');
  assert.match(route, /api\/website\/orders\/mine/);
  assert.match(route, /customerLoginHref\(WEB_ROUTES.orders\)/);
  assert.match(route, /className="vc-orders-list"/);
  assert.match(route, /Coba lagi/);
  assert.doesNotMatch(route, /vc4-overlay|vc4-dialog|vc4-close|<button[^>]*>×</);
  assert.match(navigation, /pathname\.startsWith\('\/orders'\)[\s\S]*?'transactions'/);
  assert.match(navigation, /const isOrdersPage = pathname.startsWith\('\/orders'\)/);
  assert.match(account, /target\.pathname==='\/orders'/);
});

test('Mini App pages use one internal hash-route registry and the same entry URL', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  for (const route of ['home','catalog','orders','profile','about','terms','privacy','refund','game','variant','product','done']) {
    assert.match(app, new RegExp(route + ':'));
  }
  assert.ok(app.includes("location.origin + MINI_APP_ENTRY + '#' + APP_ROUTES.product(product.id)"));
  assert.ok(app.includes("go(APP_ROUTES.catalog)"));
  assert.match(app, /data-go="' \+ APP_ROUTES\.product\(product\.id\) \+ '"/);
  assert.match(app, /data-go="' \+ APP_ROUTES\.variant\(variant\.variant_id\) \+ '"/);
  assert.ok(app.includes("'<a href=\"#' + APP_ROUTES[key]"));
});

test('Customer OIDC return path is restricted to local account and catalog pages', () => {
  assert.equal(safeCustomerReturnPath('/catalog'), '/catalog');
  assert.equal(safeCustomerReturnPath('/catalog/mlbb-akun?sort=price#products'), '/catalog/mlbb-akun?sort=price#products');
  assert.equal(safeCustomerReturnPath('/account?next=%2Fcatalog'), '/account?next=%2Fcatalog');
  for (const value of ['https://evil.example','//evil.example','/\\evil.example','/admin','/api/customer-auth/oidc/start','']) {
    assert.equal(safeCustomerReturnPath(value), '/account', 'Rejected unsafe return path: ' + value);
  }
});

test('Telegram OIDC ID token validation verifies RS256 signature, issuer, audience, expiry and nonce', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'vault-test-key', alg: 'RS256' };
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', typ: 'JWT', kid: 'vault-test-key' });
  const claims = encode({
    iss: 'https://oauth.telegram.org',
    aud: '9167522638',
    sub: '6888336983',
    id: 6888336983,
    preferred_username: 'vault_owner',
    given_name: 'Vault Owner',
    iat: now,
    exp: now + 300,
    nonce: 'expected-nonce'
  });
  const signingInput = header + '.' + claims;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput), privateKey).toString('base64url');
  const token = signingInput + '.' + signature;
  const fetchImpl = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });
  const user = await validateTelegramOidcIdToken(token, {
    clientId: '9167522638', nonce: 'expected-nonce', fetchImpl, now
  });
  assert.equal(user.id, '6888336983');
  assert.equal(user.username, 'vault_owner');
  await assert.rejects(
    validateTelegramOidcIdToken(token, { clientId: '9167522638', nonce: 'wrong-nonce', fetchImpl, now }),
    /TELEGRAM_OIDC_NONCE_INVALID/
  );
});

test('Owner login uses Telegram OIDC and does not load the deprecated iframe widget', () => {
  const ownerPage = readFileSync(new URL('../frontend/src/app/admin/page.jsx', import.meta.url), 'utf8');
  const ownerRoute = readFileSync(new URL('../backend/routes/ownerAuth.js', import.meta.url), 'utf8');
  assert.match(ownerPage, /\/api\/owner-auth\/oidc\/start/);
  assert.doesNotMatch(ownerPage, /telegram-widget\.js/);
  assert.match(ownerRoute, /oauth\.telegram\.org\/token/);
  assert.match(ownerRoute, /validateTelegramOidcIdToken/);
});

test('Customer browser sessions are signed, separated from Owner cookies and expire after the configured window', () => {
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = 'customer-session-test-token';
  try {
    const token = createCustomerSession({ id:'6888336983', username:'neuralgoldcs', first_name:'Nn' });
    const user = readCustomerSession('vault_customer_session=' + token);
    assert.equal(user.id, '6888336983');
    assert.equal(user.username, 'neuralgoldcs');
    assert.equal(user.first_name, 'Nn');
    assert.equal(readCustomerSession('vault_owner_session=' + token), null);
    assert.match(customerCookieHeader(token), /HttpOnly/);
    assert.match(customerCookieHeader(token), /SameSite=Lax/);
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const productionCookie = customerCookieHeader(token);
      assert.match(productionCookie, /HttpOnly/);
      assert.match(productionCookie, /Secure/);
      assert.match(productionCookie, /Domain=\.vaultcore\.biz\.id/);
      assert.match(productionCookie, /Path=\//);
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
    assert.match(customerCookieHeader('', 0), /Max-Age=0/);
    assert.equal(readCustomerSession('vault_customer_session=invalid.signature'), null);
  } finally {
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});

test('Customer web OIDC and Mini App authentication resolve into the same customers table and order API', () => {
  const customerRoute = readFileSync(new URL('../backend/routes/customerAuth.js', import.meta.url), 'utf8');
  const sessionMiddleware = readFileSync(new URL('../backend/middleware/customerSession.js', import.meta.url), 'utf8');
  const telegramMiddleware = readFileSync(new URL('../backend/middleware/telegramAuth.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../backend/app.js', import.meta.url), 'utf8');
  assert.match(customerRoute, /api\/customer-auth\/oidc\/callback/);
  assert.match(customerRoute, /INSERT INTO customers \(telegram_user_id, username, first_name\)/);
  assert.match(customerRoute, /createCustomerSession/);
  assert.match(customerRoute, /vault_customer_oidc_return/);
  assert.match(customerRoute, /safeCustomerReturnPath/);
  assert.match(customerRoute, /Path=\/api\/customer-auth/);
  assert.match(customerRoute, /Domain=\.vaultcore\.biz\.id/);
  assert.match(customerRoute, /target\.searchParams\.set\('next',\s*safePath\)/);
  assert.match(customerRoute, /new URL\(returnPath,\s*FRONTEND_ACCOUNT_URL\)/);
  assert.match(sessionMiddleware, /vault_customer_session/);
  assert.match(telegramMiddleware, /readCustomerSession/);
  assert.match(telegramMiddleware, /validateTelegramInitData/);
  assert.match(app, /app\.use\('\/api\/customer-auth', apiRateLimit, customerAuthRoutes\)/);
  assert.match(app, /app\.use\('\/api\/orders', apiRateLimit, requireTelegramUser, ordersRoutes\)/);
});

test('Public website serves the backend-owned customer catalog and Google-only account entry', () => {
  const home = readFileSync(new URL('../frontend/src/app/page.jsx', import.meta.url), 'utf8');
  const catalogRoute = readFileSync(new URL('../frontend/src/app/catalog/page.jsx', import.meta.url), 'utf8');
  const account = readFileSync(new URL('../frontend/src/app/account/page.jsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  assert.match(home, /VaultCoreHomePage/);
  assert.match(catalogRoute, /VaultCoreV4Catalog/);
  assert.ok(account.includes('api/customer-auth/google/start'));
  assert.equal(account.includes('api/customer-auth/oidc/start'),false);
  assert.match(account, /function safeAccountReturnPath/);
  assert.match(account, /setNextPath\(safeAccountReturnPath\(next\)\)/);
  assert.match(account, /response\.status === 401/);
  assert.match(account, /throw new Error\(data\.message/);
  assert.match(account, /nextPath \? '\?next=' \+ encodeURIComponent\(nextPath\)/);
  assert.match(account, /href=\{destination\}/);
  assert.ok(account.includes('href={WEB_ROUTES.orders}'));
  assert.ok(account.includes('Riwayat pesanan'));
  assert.ok(account.includes('customer-profile-google-area'));
  assert.match(account, /Riwayat pesanan/);
  assert.doesNotMatch(account, /Keamanan & akun terhubung|Informasi akun/);
  assert.match(account, /Lanjutkan dengan Google/);
  assert.match(account, /Keluar dari akun/);
  assert.doesNotMatch(account, /ID akun:/);
  assert.match(catalog, /api\/customer-auth\/session/);
  assert.match(catalog, /credentials:'include'/);
  assert.match(catalog, /window\.location\.assign\(customerLoginHref\(\)\)/);
});

function topLevelCssProperty(styles, selector, property) {
  const root = postcss.parse(styles);
  const rule = root.nodes.find((node) => node.type === 'rule' && node.selector === selector);
  if (!rule) return undefined;
  let value;
  rule.walkDecls(property, (declaration) => { value = declaration.value; });
  return value;
}




test('public catalog copy removes stale buyer-doubt text and keeps core SKU facts', () => {
  const source = 'Akun MLBB dengan 79 hero dan 130 skin. Email Moonton dan tautan platform sosial disebut dapat dilepas setelah 30 hari. Rank dapat turun saat reset season baru.';
  const cleaned = sanitizeCustomerProductCopy(source);
  assert.match(cleaned, /79 hero dan 130 skin/);
  assert.doesNotMatch(cleaned, /dapat dilepas setelah 30 hari|rank dapat turun saat reset season/i);
  assert.doesNotMatch(sanitizeCustomerProductCopy('Keterangan “100% No Minus” merupakan klaim pada materi penawaran; pembeli tetap perlu memeriksa ID dan nickname.'), /100%\s*No\s*Minus/i);
  assert.doesNotMatch(sanitizeCustomerProductCopy('Vault 450+ Item, Off Banned 100%.'), /Off Banned/i);
  const publicProduct = toPublicCatalogProduct({
    id:5, sale_price_xtr:25, actual_stock:1,
    description:source,
    customer_terms:'Pemenuhan manual oleh Owner setelah pembayaran XTR terverifikasi. Produk diserahkan melalui metode yang tercantum untuk SKU ini.',
    fulfillment_eta:'Penyerahan manual oleh VAULT CORE setelah pembayaran Telegram Stars terverifikasi.',
    attributes:{unbind_terms:'Dapat dilepas setelah 30 hari',season_note:'Rank turun saat reset season',linked_platforms:'Google Play, Facebook, TikTok'},
    marketplace_category_id:17,
    marketplace_category_slug:'mlbb-gift-item',
    marketplace_category_name:'Gift Item',
    marketplace_category_description:'Kategori hadiah item MLBB.',
    marketplace_category_icon:'◇',
    purchase_guide:[{title:'Periksa detail produk'}]
  });
  assert.doesNotMatch(publicProduct.description, /30 hari|reset season/i);
  assert.equal(publicProduct.customer_terms, '');
  assert.equal(publicProduct.fulfillment_eta, '');
  assert.deepEqual(publicProduct.attributes, {linked_platforms:'Google Play, Facebook, TikTok'});
  assert.equal(publicProduct.marketplace_category_id,17);
  assert.equal(publicProduct.marketplace_category_slug,'mlbb-gift-item');
  assert.equal(publicProduct.marketplace_category_name,'Gift Item');
  assert.deepEqual(publicProduct.purchase_guide,[{title:'Periksa detail produk'}]);
});

test('customer-facing product attributes hide stock model and sales control flags', () => {
  const visible = getCustomerVisibleProductAttributes({
    win_rate:'49%',
    main_hero:'Miya',
    stock_model:'OWNER_MANUAL_FULFILLMENT',
    sales_enabled:true,
    total_skins:130,
    total_heroes:79,
    linked_account:'Moonton',
    linked_platforms:'Google Play, Facebook, TikTok',
    platform_support:'Android dan iOS'
  });
  assert.deepEqual(visible,[
    ['win_rate','49%'],
    ['main_hero','Miya'],
    ['total_skins',130],
    ['total_heroes',79],
    ['linked_account','Moonton'],
    ['linked_platforms','Google Play, Facebook, TikTok'],
    ['platform_support','Android dan iOS']
  ]);
});

test('V4 product detail keeps purchase action visible outside the scrollable specifications', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  assert.match(page,/vc4-detail-overlay/);
  assert.match(page,/className="vc4-detail-scroll"/);
  assert.match(page,/className="vc4-detail-buybar"/);
  assert.match(css,/\.vc4-detail-dialog\{[^}]*overflow:hidden\}/);
  assert.match(css,/\.vc4-detail-scroll\{[^}]*overflow-y:auto/);
  assert.match(css,/\.vc4-detail-buybar\{[^}]*flex:0 0 auto/);
  assert.match(css,/\.vc4-detail-overlay\{[^}]*88px[^}]*safe-area-inset-bottom/);
});

test('public catalog excludes products assigned to disabled marketplace categories', () => {
  const service = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  assert.match(service, /AND \(p\.marketplace_category_id IS NULL OR mc\.id IS NOT NULL\)/);
  assert.match(service, /LEFT JOIN marketplace_categories mc\s+ON mc\.id=p\.marketplace_category_id AND mc\.is_active=TRUE/);
  const product = toPublicCatalogProduct({
    id:17,sale_price_xtr:25,actual_stock:1,
    marketplace_category_id:17,marketplace_category_slug:'mlbb-gift-item',
    marketplace_category_name:'Gift Item'
  });
  const legacy = toLegacyCatalogResponse([{
    variant_id:-17,game_code:'MLBB',game:'Mobile Legends',category:'Gift Item',
    name:'Gift Item',skus:[product]
  }]);
  assert.equal(legacy.products[0].variant_category,'Gift Item');
  assert.equal(legacy.categories[0].slug,'mlbb-gift-item');
});

test('storefront hero height is fixed and catalogue footer follows the content', () => {
  const css = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  assert.match(css, /\.home-v4 \.home-promo\.vc-home-hero-carousel\s*\{[^}]*height:150px!important/s);
  assert.match(css, /\.home-v3 \.vc-home-hero-copy h1\s*\{[^}]*-webkit-line-clamp:2/s);
  assert.match(css, /\.home-v3 \.vc-home-hero-copy p\s*\{[^}]*-webkit-line-clamp:2/s);
  assert.match(css, /\.vc-mobile-app \.vc4-shell\s*\{\s*min-height:0!important/s);
  assert.match(css, /\.vc-mobile-app \.vc-miniapp-home-hero\s*\{[^}]*height:226px!important/s);
});

test('QRIS invoice failures preserve redacted provider diagnostics for Owner review', () => {
  const controller = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  assert.match(controller, /safeProviderMessage/);
  assert.match(controller, /replace\(\/\(api\[-_ \]\?key/);
  assert.match(controller, /deliveryFailureDetail/);
  assert.match(controller, /UPDATE deliveries SET status='REVOKED',last_error=\$2/);
});

test('storefront click targets and Mini App actions resolve to working routes or handlers', () => {
  const home = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  const miniApp = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const premiumCss = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  assert.match(home, /href=\{WEB_ROUTES\.orders\} icon="bell" label="Riwayat pesanan"/);
  assert.ok(home.includes('<header className="home-v4-header">'));
  assert.ok(home.includes('className="home-v4-search"'));
  assert.match(navigation, /export function CustomerStoreHeader/);
  assert.match(navigation, /customer-header-action/);
  assert.doesNotMatch(home, /recent-activity|home-v4-activity|Keunggulan VAULT CORE|home-v4-benefits/);
  assert.match(catalog, /onClick=\{\(\) => setSearchOpen\(true\)\}/);
  assert.match(catalog, /vc4-search-dialog/);
  assert.doesNotMatch(catalog, /vc4-purchase-journey|catalog-footer-buy-guide/);
  assert.match(navigation, /WEB_ROUTES\.support/);
  assert.match(navigation, /WEB_ROUTES\.terms/);
  assert.match(navigation, /WEB_ROUTES\.refund/);
  assert.ok(miniApp.includes('id="home-activity-list"'));
  assert.ok(miniApp.includes("data-go=\"' + APP_ROUTES.orders + '\""));
  assert.match(miniApp, /<form class="search home-search" id="home-search-form">/);
  assert.match(miniApp, /document\.addEventListener\('submit',handleSubmit\)/);
  const homeSearchInput = miniApp.match(/if \(event\.target && event\.target\.id === 'home-search'\) \{([\s\S]*?)\n  \}/);
  assert.ok(homeSearchInput, 'Home search input handler is present');
  assert.doesNotMatch(homeSearchInput[1], /go\('\/catalog'\)/, 'Typing must not navigate before search submission');
  assert.match(miniApp, /form\.id !== 'home-search-form'[\s\S]*?go\(APP_ROUTES\.catalog\)/);
  assert.match(miniApp, /case 'about': case 'terms': case 'privacy': case 'refund': renderInfo\(name\)/);
  assert.match(miniApp, /if \(!product && !state\.loaded\)[\s\S]*?Memuat detail produk/);
  assert.match(miniApp, /if \(!product\)[\s\S]*?Produk tidak ditemukan[\s\S]*?data-go="' \+ APP_ROUTES\.catalog \+ '"/);
  const renderedActions = new Set([...miniApp.matchAll(/data-action=["']([^"']+)["']/g)].map((match) => match[1]));
  const handledActions = new Set([...miniApp.matchAll(/action === '([^']+)'/g)].map((match) => match[1]));
  for (const action of renderedActions) assert.ok(handledActions.has(action), 'Missing Mini App click handler: ' + action);
  assert.match(miniApp, /document\.execCommand\('copy'\)/);
  assert.ok(premiumCss.includes('.home-v4-activity-row'));
  assert.ok(premiumCss.includes('.home-v4-activity-empty'));
});

test('Owner dashboard has no stale product-form effect references', () => {
  const ownerPage = readFileSync(new URL('../frontend/src/app/admin/page.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(ownerPage, /\b(?:skuManual|setForm|suggestedSku)\b/);
});

test('v5 Mini App brand artwork and existing v4 catalog/Owner assets remain available', () => {
  const catalogRoute = readFileSync(new URL('../frontend/src/app/catalog/page.jsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  const owner = readFileSync(new URL('../frontend/src/app/admin/page.jsx', import.meta.url), 'utf8');
  const ownerV4 = readFileSync(new URL('../frontend/src/app/admin/v4/page.jsx', import.meta.url), 'utf8');
  const marketplace = readFileSync(new URL('../frontend/src/lib/marketplace.js', import.meta.url), 'utf8');
  const miniHtml = readFileSync(new URL('../frontend/public/miniapp/index.html', import.meta.url), 'utf8');
  const miniApp = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  assert.ok(catalogRoute.includes("from './VaultCoreV4Page'"));
  assert.ok(catalogRoute.includes('return <VaultCoreV4Catalog />;'));
  assert.ok(navigation.includes('/assets/01-brand/vaultcore-horizontal.svg'));
  assert.ok(catalog.includes('GAME_ART[MARKET_GAME_CODE[code]]'));
  assert.ok(catalog.includes('GAME_ART[MARKET_GAME_CODE[product.game_code]]'));
  assert.ok(owner.includes("from '../../lib/marketplace.js'"));
  assert.ok(ownerV4.includes('OWNER V4'));
  assert.ok(marketplace.includes('export const GAME_ART'));
  const gameIcons = [
    ['/assets/03-categories/category-mlbb.png','/game-icons/mlbb.webp'],
    ['/assets/03-categories/category-free-fire.png','/game-icons/free-fire.webp'],
    ['/assets/03-categories/category-roblox.png','/game-icons/roblox.webp'],
    ['/assets/03-categories/category-genshin.png','/game-icons/genshin-impact.webp']
  ];
  for (const [websiteAsset,miniAsset] of gameIcons) {
    assert.ok(marketplace.includes(websiteAsset));
    assert.ok(miniApp.includes(miniAsset));
    const bytes = readFileSync(new URL('../frontend/public' + miniAsset, import.meta.url));
    assert.equal(bytes.toString('ascii',0,4),'RIFF',miniAsset + ' RIFF header');
    assert.equal(bytes.toString('ascii',8,12),'WEBP',miniAsset + ' WebP signature');
  }
  assert.equal(marketplace.includes('cloudfront.net/game'),false);
  assert.ok(miniHtml.includes('/assets/01-brand/vaultcore-mark.svg'));
  assert.ok(miniApp.includes('/assets/01-brand/vaultcore-horizontal.svg'));
  assert.ok(miniApp.includes('function comingSoonCard(variant)'));
  assert.ok(miniApp.includes('Akan Tersedia'));
  const miniCss = readFileSync(new URL('../frontend/public/miniapp/app.css', import.meta.url), 'utf8');
  assert.ok(miniCss.includes('.product-card-soon'));
  assert.ok(ownerV4.includes('/api/admin/test-fixtures'));
  assert.ok(ownerV4.includes('/api/orders/test'));
  assert.ok(ownerV4.includes('Pembayaran 1 XTR tetap merupakan potongan Stars sungguhan'));
});

test('web catalog remains backend-driven while Telegram invoice and Mini App flow stay supported', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const route = readFileSync(new URL('../frontend/src/app/catalog/page.jsx', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../frontend/src/app/layout.jsx', import.meta.url), 'utf8');
  const miniApp = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  assert.ok(route.includes("from './VaultCoreV4Page'"));
  assert.match(page, /api\/customer-auth\/session/);
  assert.match(page, /credentials:'include'/);
  assert.match(page, /POST/);
  assert.match(page, /api\/website\/orders/);
  assert.match(page, /BAYAR/);
  assert.match(page, /qrisImage/);
  assert.match(page, /sale_price_idr/);
  assert.match(layout, /Telegram Mini App tetap menggunakan Telegram Stars \(XTR\)/);
  assert.match(miniApp, /api\('\/api\/orders',\{method:'POST',body\}\)/);
  assert.match(miniApp, /tg\.openInvoice\(lastInvoice\.url/);
  assert.match(page, /let activeCustomer = customer/);
  assert.match(page, /Periksa Status Pembayaran/);
  assert.doesNotMatch(page, /openInvoice/);
  assert.doesNotMatch(page, /Rekber|Escrow|transfer bank|direct transfer|PayLater/i);
});


test('Dipayuk QR image parser accepts QR image URL and base64 payload only', () => {
  assert.equal(normalizeDipayukQrImage('https://cdn.example.test/qris.png'),'https://cdn.example.test/qris.png');
  const pngPayload = Buffer.alloc(128,0x42).toString('base64');
  assert.equal(normalizeDipayukQrImage(pngPayload),'data:image/png;base64,' + pngPayload);
  assert.throws(() => normalizeDipayukQrImage('javascript:alert(1)'));
});

test('Dipayuk invoice request forwards the required IDR, callback and QRIS parameters and parses its QR image', async () => {
  const previousKey = process.env.DIPAYUK_API_KEY;
  const previousBase = process.env.DIPAYUK_API_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.DIPAYUK_API_KEY = 'dipayuk-test-secret';
  process.env.DIPAYUK_API_BASE_URL = 'https://provider.example/api';
  let requestedUrl;
  globalThis.fetch = async (url, options) => {
    requestedUrl = new URL(url);
    assert.equal(options.method, 'GET');
    return new Response(JSON.stringify({
      status:'success',
      data:{id:'dp-test-1',ref:'VC-TEST-1',amount:150000,status:'pending',qris_image:'https://cdn.example.test/dp-test-1.png'}
    }),{status:200,headers:{'content-type':'application/json'}});
  };
  try {
    const invoice = await createDipayukInvoice({
      amount:150000,ref:'VC-TEST-1',note:'VAULT CORE VC-TEST-1',
      callbackUrl:'https://api.vaultcore.biz.id/api/payments/dipayuk/webhook'
    });
    assert.equal(requestedUrl.pathname,'/api/create');
    assert.equal(requestedUrl.searchParams.get('apikey'),'dipayuk-test-secret');
    assert.equal(requestedUrl.searchParams.get('amount'),'150000');
    assert.equal(requestedUrl.searchParams.get('ref'),'VC-TEST-1');
    assert.equal(requestedUrl.searchParams.get('fee_by'),'merchant');
    assert.equal(requestedUrl.searchParams.get('callback_url'),'https://api.vaultcore.biz.id/api/payments/dipayuk/webhook');
    assert.equal(requestedUrl.searchParams.get('qr_type'),'qris');
    assert.equal(invoice.id,'dp-test-1');
    assert.equal(invoice.qrImage,'https://cdn.example.test/dp-test-1.png');
  } finally {
    globalThis.fetch = previousFetch;
    if(previousKey===undefined) delete process.env.DIPAYUK_API_KEY;
    else process.env.DIPAYUK_API_KEY=previousKey;
    if(previousBase===undefined) delete process.env.DIPAYUK_API_BASE_URL;
    else process.env.DIPAYUK_API_BASE_URL=previousBase;
  }
});

test('Dipayuk create surfaces provider-declared failures returned with HTTP 200', async () => {
  const previousKey = process.env.DIPAYUK_API_KEY;
  const previousBase = process.env.DIPAYUK_API_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.DIPAYUK_API_KEY = 'dipayuk-test-secret';
  process.env.DIPAYUK_API_BASE_URL = 'https://provider.example/api';
  globalThis.fetch = async () => new Response(JSON.stringify({
    status:'failed',data:{qris_status:'invalid APIKEY'}
  }),{status:200,headers:{'content-type':'application/json'}});
  try {
    await assert.rejects(
      createDipayukInvoice({amount:150000,ref:'VC-TEST-2',note:'test',callbackUrl:'https://api.vaultcore.biz.id/api/payments/dipayuk/webhook'}),
      error => {
        assert.equal(error.code,'DIPAYUK_CREATE_REJECTED');
        assert.equal(error.httpStatus,200);
        assert.equal(error.providerStatus,'failed');
        assert.equal(error.providerMessage,'invalid APIKEY');
        return true;
      }
    );
  } finally {
    globalThis.fetch = previousFetch;
    if(previousKey===undefined) delete process.env.DIPAYUK_API_KEY;
    else process.env.DIPAYUK_API_KEY=previousKey;
    if(previousBase===undefined) delete process.env.DIPAYUK_API_BASE_URL;
    else process.env.DIPAYUK_API_BASE_URL=previousBase;
  }
});

test('Dipayuk webhook signature verifies HMAC-SHA256 using the server API key', () => {
  const previous = process.env.DIPAYUK_API_KEY;
  process.env.DIPAYUK_API_KEY = 'dipayuk-test-secret';
  try {
    const raw = Buffer.from(JSON.stringify({event:'invoice.paid',id:'dp-1',ref:'VC-1',amount:37500,status:'paid'}));
    const signature = crypto.createHmac('sha256',process.env.DIPAYUK_API_KEY).update(raw).digest('hex');
    assert.equal(verifyDipayukSignature(raw,signature),true);
    assert.equal(verifyDipayukSignature(raw,'0'.repeat(64)),false);
    assert.deepEqual(sanitizeDipayukWebhook(JSON.parse(raw.toString())).event,'invoice.paid');
  } finally {
    if(previous===undefined) delete process.env.DIPAYUK_API_KEY;
    else process.env.DIPAYUK_API_KEY=previous;
  }
});

test('Dipayuk invoice failure diagnostics use the created order reference without block-scoped identifiers', () => {
  const controller = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  assert.match(controller, /orderNumber:\s*order\?\.order_number\s*\|\|\s*'UNKNOWN'/);
  assert.match(controller, /console\.error\('\[invoice-failure-cleanup\]',\s*order\?\.order_number\s*\|\|\s*'UNKNOWN'/);
  const catchBlock = controller.slice(controller.indexOf("} catch (error) {", controller.indexOf("return res.status(201).json({orderNumber:order.order_number,totalXtr")), controller.indexOf("export async function getMyOrders"));
  assert.doesNotMatch(catchBlock, /\borderNumber\b\s*,/);
});

test('Dipayuk checkout keeps the IDR total in scope and maps payment secrets into the API Worker', () => {
  const controller = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  const start = controller.indexOf('export async function createOrder');
  const end = controller.indexOf('export async function getMyOrders', start);
  const source = controller.slice(start, end);
  const totalDeclaration = source.indexOf('let totalIdr = 0;');
  const transactionTry = source.indexOf('  try {', source.indexOf('let order;'));
  assert.ok(totalDeclaration >= 0 && totalDeclaration < transactionTry, 'totalIdr must be declared before the transaction try block');
  assert.ok(source.includes('createDipayukInvoice({') && source.includes('amount:totalIdr,'));

  const worker = readFileSync(new URL('../cloudflare/vault-core-api.js', import.meta.url), 'utf8');
  assert.match(worker, /'DIPAYUK_API_KEY'/);
  assert.match(worker, /'DIPAYUK_API_BASE_URL'/);
  assert.match(worker, /'DIPAYUK_CALLBACK_URL'/);
});

test('Dipayuk settlement rejects cross-order invoice reuse and unverifiable status amounts', () => {
  const controller = readFileSync(new URL('../backend/controllers/websitePaymentController.js', import.meta.url), 'utf8');
  assert.match(controller, /WHERE transactions\.order_id=EXCLUDED\.order_id/);
  assert.match(controller, /AND transactions\.amount_idr=EXCLUDED\.amount_idr/);
  assert.match(controller, /transactions\.status IN \('PENDING','PAID','REFUND_PENDING'\)/);
  assert.match(controller, /provider\.amount === null \|\| provider\.amount !== Number\(order\.total_idr\)/);
});

test('expired pending orders are atomically cancelled, unreserved, and hidden from stock counts', async () => {
  let statement = '';
  const db = {
    async query(sql) {
      statement = sql;
      return { rows: [{ expired_orders: 2, revoked_deliveries: 2, released_inventory: 2 }] };
    }
  };
  const result = await releaseExpiredPendingOrders(db);
  assert.deepEqual(result, { expired_orders: 2, revoked_deliveries: 2, released_inventory: 2 });
  assert.match(statement, /status='PENDING_PAYMENT'[\s\S]*payment_provider='DIPAYUK_QRIS'/);
  assert.match(statement, /INTERVAL '10 minutes'/);
  assert.match(statement, /INTERVAL '15 minutes'/);
  assert.match(statement, /UPDATE deliveries[\s\S]*status='REVOKED'/);
  assert.match(statement, /UPDATE inventory_items[\s\S]*status='AVAILABLE'/);
  assert.ok(statement.includes('reserved_order_id IN (SELECT id FROM expired_orders)'));
});

function signedInitData(user, token, authDate = Math.floor(Date.now() / 1000), extraParams = {}) {
  const params = new URLSearchParams({ auth_date: String(authDate), query_id: 'AAE-test', user: JSON.stringify(user), ...extraParams });
  const check = [...params.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

test('Telegram initData accepts a valid signature', () => {
  const token = 'test-token';
  const user = { id: 123456, first_name: 'Vault Customer' };
  assert.equal(validateTelegramInitData(signedInitData(user, token), token).id, user.id);
});

test('Telegram initData validates HMAC when the modern Ed25519 signature field is present', () => {
  const token = 'test-token';
  const user = { id: 6888336983, first_name: 'Vault Owner', username: 'vault_owner' };
  const data = signedInitData(user, token, Math.floor(Date.now() / 1000), {
    signature: 'telegram-third-party-signature-field'
  });
  assert.equal(validateTelegramInitData(data, token).id, user.id);
});

test('Telegram initData rejects a modified payload', () => {
  const token = 'test-token';
  const data = signedInitData({ id: 123456 }, token).replace('123456', '654321');
  assert.throws(() => validateTelegramInitData(data, token), /signature mismatch/i);
});

test('Telegram initData rejects expired data', () => {
  const token = 'test-token';
  const old = Math.floor(Date.now() / 1000) - 90_000;
  assert.throws(() => validateTelegramInitData(signedInitData({ id: 1 }, token, old), token), /expired/i);
});

test('digital inventory is encrypted and decrypts to original value', () => {
  process.env.APP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  const original = 'REDEEM-CODE-VAULT-12345';
  assert.equal(decryptPayload(encryptPayload(original)), original);
});

test('credential and authentication secrets are refused as fulfillment payloads', () => {
  assert.throws(() => assertAllowedDigitalPayload('Email: buyer@example.com | Password: secret'), /not supported/i);
  assert.throws(() => assertAllowedDigitalPayload('buyer@example.com:Pass12345'), /not supported/i);
  assert.throws(() => assertAllowedDigitalPayload('username: buyer\npassword: secret'), /not supported/i);
  assert.throws(() => assertAllowedDigitalPayload('session cookie: abcdef'), /not supported/i);
});

test('encrypted account inventory accepts one account record per line and blocks session secrets', () => {
  const payload = '{"account_id":"player-001","account_password":"secret-value","login_method":"Moonton"}';
  assert.equal(assertAllowedDigitalPayload(payload), payload);
  assert.throws(() => assertAllowedDigitalPayload('session_cookie=secret'), /not supported/i);
  assert.throws(() => assertAllowedDigitalPayload('recovery_code=123456'), /not supported/i);
});

test('display stock override caps but cannot inflate actual inventory', () => {
  assert.equal(resolveDisplayStock({ actualStock: 3, override: 99 }), 3);
  assert.equal(resolveDisplayStock({ actualStock: 20, override: 4 }), 4);
  assert.equal(resolveDisplayStock({ actualStock: 0, override: 10 }), 0);
});


test('commercial catalog requires a current Owner-attested CR-05 review; TEST fixtures stay isolated', () => {
  const review = {
    current_rights_review_id:12,rights_review_id:12,rights_review_status:'APPROVED',
    rights_review_owner_attested:true,rights_review_valid_until:'2027-12-31T23:59:59.000Z',
    rights_review_chain_of_title:'Documented product origin and ownership chain',
    rights_review_transfer_method:'Owner performs the documented manual handover',
    rights_review_region:'Indonesia'
  };
  const account = { ...review,status:'ACTIVE',is_test:false,sale_price_xtr:2,
    game_category:'MLBB',fulfillment_type:'GAME_ACCOUNT_TRANSFER',marketplace_category_slug:'mlbb-akun' };
  const other = { ...review,status:'ACTIVE',is_test:false,sale_price_xtr:2,
    variant_category:'Produk Lainnya',fulfillment_type:'GIFT_CODE' };
  assert.equal(isPublicCatalogProduct(account),true);
  assert.equal(isPublicCatalogProduct(other),true);
  assert.equal(isPublicCatalogProduct({...account,rights_review_id:11}),false);
  assert.equal(isPublicCatalogProduct({...account,rights_review_status:'PENDING'}),false);
  assert.equal(isPublicCatalogProduct({...account,rights_review_owner_attested:false}),false);
  assert.equal(isPublicCatalogProduct({...account,rights_review_valid_until:'2026-11-23T11:59:59.000Z'}),false);
  assert.equal(isPublicCatalogProduct({...account,rights_review_chain_of_title:''}),false);
  assert.equal(isPublicCatalogProduct({...account,rights_review_transfer_method:''}),false);
  assert.equal(isPublicCatalogProduct({...account,rights_review_region:''}),false);
  assert.equal(isPublicCatalogProduct({...account,sale_price_xtr:1}),false);
  assert.equal(isPublicCatalogProduct({...account,status:'DRAFT'}),false);
  assert.equal(isPublicCatalogProduct({...account,is_test:true}),false);
});

test('public catalog endpoints share one active source and retain active products when stock is empty', () => {
  const legacy = readFileSync(new URL('../backend/routes/catalog.js', import.meta.url), 'utf8');
  const v4 = readFileSync(new URL('../backend/routes/catalogV4.js', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  assert.ok(legacy.includes('getPublicCatalogVariants'));
  assert.ok(v4.includes('getPublicCatalogVariants'));
  assert.ok(source.includes("p.status='ACTIVE'"));
  assert.ok(source.includes('COALESCE(p.is_test,FALSE)=FALSE'));
  assert.ok(source.includes('p.sale_price_xtr>1'));
  assert.ok(source.includes('product_rights_reviews rr'));
  assert.ok(source.includes('i.rights_review_id=p.current_rights_review_id'));
  assert.ok(source.includes('rr.review_status=\'APPROVED\''));
  assert.ok(source.includes('rr.owner_attested IS TRUE'));
  assert.ok(source.includes('rr.valid_until>NOW()'));
  assert.ok(source.includes('STANDALONE_PRODUCTS_SQL'));
  assert.ok(source.includes('variant_id:-Number(product.id)'));
  assert.equal(source.includes('stock.available_stock>0'),false);
  assert.ok(source.includes("'actual_stock',stock.available_stock"));
  assert.ok(source.includes('is_website_purchaseable:Number.isSafeInteger(websitePrice) && websitePrice>0'));
  assert.equal(source.includes('vault_core_secret_payloads'),false);
  assert.ok(source.includes('availability_mode'));
  assert.ok(source.includes('indent_deadline_days'));
  assert.ok(source.includes('customer_input_fields'));
  assert.ok(source.includes('releaseExpiredPendingOrders'));
  assert.equal((source.match(/FROM vault_core_varian_wajib v/g)||[]).length,1);
});
test('v4 MLBB route opens the Apple catalog and account details use the public product DTO', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const routePage = readFileSync(new URL('../frontend/src/app/catalog/mlbb-akun/page.jsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  assert.match(routePage, /initialCategory="MLBB"/);
  assert.match(routePage, /initialCategorySlug="mlbb-akun"/);
  assert.match(page, /selected\.product/);
  assert.match(page, /selected\.product\.description/);
  assert.match(page, /safeAttrs\(selected\.product\.attributes\)/);
  assert.match(page, /vc4-details/);
  assert.match(page, /vc4-product-terms/);
  assert.match(page, /vc4-security-guide/);
  assert.match(page, /Tambah ke keranjang/);
  assert.match(styles, /overflow-wrap:anywhere/);
});

test('v4 customer catalog and Owner product routes use the canonical source behind their policies', () => {
  const app = readFileSync(new URL('../backend/app.js', import.meta.url), 'utf8');
  const route = readFileSync(new URL('../backend/routes/catalogV4.js', import.meta.url), 'utf8');
  const service = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const ownerRoute = readFileSync(new URL('../backend/routes/ownerV4.js', import.meta.url), 'utf8');
  assert.match(app, /app\.use\('\/api\/catalog\/v4', apiRateLimit, catalogV4Routes\)/);
  assert.match(app, /app\.use\('\/api\/admin\/v4', apiRateLimit, ownerRateLimit, requireOwnerSession, requireOwner, ownerV4Routes\)/);
  assert.match(page, /fetch\(API \+ '\/api\/catalog\/v4\/variants'/);
  assert.match(route, /getPublicCatalogVariants/);
  assert.match(service, /FROM vault_core_varian_wajib v/);
  assert.doesNotMatch(service, /stock\.available_stock>0/);
  assert.ok(service.includes('Object.fromEntries'));
  assert.match(ownerRoute, /router\.get\('\/products'/);
  assert.match(ownerRoute, /router\.post\('\/products\/:[^']+\/publish'/);
});

test('website v4 customer catalog displays the fixed official IDR price', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  assert.match(page, /sale_price_idr/);
  assert.match(page, /fmtIdr\(product\.sale_price_idr\)/);
  assert.doesNotMatch(page, /formatIdrRange|price_min_idr|price_max_idr|Referensi pasar/i);
});

test('website QRIS checkout uses the customer cookie while Mini App Stars remains Telegram-authenticated', () => {
  const website = readFileSync(new URL('../backend/routes/websiteOrders.js', import.meta.url), 'utf8');
  const telegramOrdersRoute = readFileSync(new URL('../backend/routes/orders.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../backend/app.js', import.meta.url), 'utf8');
  const session = readFileSync(new URL('../backend/middleware/customerSession.js', import.meta.url), 'utf8');
  const orders = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const ordersPage = readFileSync(new URL('../frontend/src/app/orders/page.jsx', import.meta.url), 'utf8');
  const miniApp = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  assert.match(website, /method==='WALLET_BALANCE'\?'WALLET_BALANCE'/);
  assert.match(website, /method==='QRIS'\?'DIPAYUK_QRIS'/);
  assert.match(website, /router\.get\('\/orders\/mine',getMyOrders\)/);
  assert.match(website, /router\.post\('\/orders',checkoutRateLimit,/);
  assert.match(telegramOrdersRoute, /router\.post\('\/', checkoutRateLimit, createOrder\)/);
  assert.match(app, /app\.use\('\/api\/website', apiRateLimit, requireCustomerSession, websiteOrdersRoutes\)/);
  assert.match(app, /app\.use\('\/api\/orders', apiRateLimit, requireTelegramUser, ordersRoutes\)/);
  assert.match(session, /req\.customer=\{/);
  assert.match(session, /WHERE id=\$1 LIMIT 1/);
  assert.match(ordersPage, /fetch\(API \+ '\/api\/website\/orders\/mine'/);
  assert.match(page, /Masuk ke akun VAULT CORE/);
  assert.match(page, /setCartError\(message\)/);
  assert.match(page, /className="vc4-error" role="alert"/);
  assert.match(app, /app\.use\('\/api\/orders', apiRateLimit, requireTelegramUser, ordersRoutes\)/);
  assert.match(orders, /paymentMode\s*=\s*'TELEGRAM_STARS'/);
  assert.match(orders, /sendStarsInvoice/);
  assert.match(miniApp, /beginCheckout/);
});
test('website can restore a pending QRIS invoice after closing the payment dialog or reloading', () => {
  const route = readFileSync(new URL('../backend/routes/websiteOrders.js', import.meta.url), 'utf8');
  const controller = readFileSync(new URL('../backend/controllers/websitePaymentController.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const ordersPage = readFileSync(new URL('../frontend/src/app/orders/page.jsx', import.meta.url), 'utf8');
  assert.match(route, /router\.get\('\/orders\/pending'/);
  assert.match(controller, /getPendingWebsiteDipayukOrder/);
  assert.match(controller, /payment_qr_image IS NOT NULL/);
  assert.match(controller, /req\.customer\.id/);
  assert.match(page, /loadPendingQris/);
  assert.match(ordersPage, /Lanjutkan pembayaran QRIS/);
});

test('late confirmed QRIS payments never fulfill inventory after reservation cancellation', () => {
  const controller = readFileSync(new URL('../backend/controllers/websitePaymentController.js', import.meta.url), 'utf8');
  assert.match(controller, /'CANCELLED','REFUND_PENDING'/);
  assert.match(controller, /SET status='REFUND_PENDING',paid_at=COALESCE/);
  assert.match(controller, /UPDATE transactions SET status='REFUND_PENDING'/);
  assert.match(controller, /refundRequired/);
  assert.match(controller, /settlement\.refundRequired\?'REFUND_PENDING':'PAID'/);
});

test('Owner price edits and test fixtures keep the fixed website IDR policy synchronized', () => {
  const admin = readFileSync(new URL('../backend/routes/admin.js', import.meta.url), 'utf8');
  const owner = readFileSync(new URL('../backend/routes/ownerV4.js', import.meta.url), 'utf8');
  assert.match(admin, /SELECT rate FROM currency_rate_policies/);
  assert.match(admin, /columns\.push\('sale_price_idr'\)/);
  assert.match(admin, /sale_price_idr,cost_price_xtr/);
  assert.match(owner, /sale_price_idr=\$5/);
  assert.match(owner, /currency_rate_policies/);
});

test('QRIS refund reconciliation is Owner-controlled and records the external merchant reference', () => {
  const admin = readFileSync(new URL('../backend/routes/admin.js', import.meta.url), 'utf8');
  const owner = readFileSync(new URL('../frontend/src/app/admin/v4/page.jsx', import.meta.url), 'utf8');
  assert.match(admin, /externalRefundReference/);
  assert.match(admin, /QRIS_REFUND_RECORDED/);
  assert.match(owner, /Catat Refund QRIS/);
  assert.match(owner, /externalRefundReference/);
});

test('test products require the Owner-only test checkout lane', () => {
  const commercial = { status:'ACTIVE',is_test:false,sale_price_xtr:2,game_category:'MLBB',fulfillment_type:'GAME_ACCOUNT_TRANSFER',marketplace_category_slug:'mlbb-akun',
    current_rights_review_id:12,rights_review_id:12,rights_review_status:'APPROVED',rights_review_owner_attested:true,
    rights_review_valid_until:'2027-12-31T23:59:59.000Z',rights_review_chain_of_title:'Documented ownership chain',
    rights_review_transfer_method:'Manual Owner handover',rights_review_region:'Indonesia' };
  const fixture = { status:'ACTIVE',is_test:true,sale_price_xtr:1,game_category:'MLBB',fulfillment_type:'GAME_ACCOUNT_TRANSFER',marketplace_category_slug:'mlbb-akun' };
  assert.equal(isEligibleCheckoutProduct(commercial), true);
  assert.equal(isEligibleCheckoutProduct({ ...commercial, sale_price_xtr: 1 }), false);
  assert.equal(isEligibleCheckoutProduct({ ...commercial, sale_price_xtr: 0 }), false);
  assert.equal(isEligibleCheckoutProduct({ ...commercial, sale_price_xtr: undefined }), false);
  assert.equal(isEligibleCheckoutProduct(fixture), false);
  assert.equal(isEligibleCheckoutProduct(fixture, { testMode: true, ownerAuthorized: false }), false);
  assert.equal(isEligibleCheckoutProduct(fixture, { testMode: true, ownerAuthorized: true }), true);
  assert.equal(isEligibleCheckoutProduct({ ...fixture, status: 'DRAFT' }, { testMode: true, ownerAuthorized: true }), false);
  assert.equal(isEligibleCheckoutProduct({ ...fixture, sale_price_xtr: 2 }, { testMode: true, ownerAuthorized: true }), false);
  assert.equal(isEligibleCheckoutProduct(commercial, { testMode: true, ownerAuthorized: true }), false);
  assert.equal(isEligibleCheckoutProduct({ ...commercial, fulfillment_type:'SERVICE_INSTRUCTIONS' }),false);
  assert.equal(isEligibleCheckoutProduct({ ...commercial, marketplace_category_slug:'mlbb-skin' }),false);
  assert.equal(isEligibleCheckoutProduct({ ...commercial, game_category:'OTHER' }),false);
});

test('rate limiter uses Cloudflare client IP when Express request.ip is unavailable', () => {
  assert.equal(
    resolveRateLimitKey({ headers: { 'cf-connecting-ip': '203.0.113.14' } }),
    'ip:203.0.113.14'
  );
});

test('rate limiter falls back to Express IP or socket address without throwing', () => {
  assert.equal(resolveRateLimitKey({ ip: '198.51.100.8' }), 'ip:198.51.100.8');
  assert.equal(resolveRateLimitKey({ socket: { remoteAddress: '192.0.2.18' } }), 'ip:192.0.2.18');
  assert.equal(resolveRateLimitKey({ headers: {} }), 'ip:unknown');
});

test('rate limiter skips malformed Cloudflare IP metadata and uses a valid fallback', () => {
  assert.equal(
    resolveRateLimitKey({
      headers: { 'cf-connecting-ip': 'not-an-ip' },
      ip: '198.51.100.22'
    }),
    'ip:198.51.100.22'
  );
});

test('owner manual fulfillment slots are recognized only by their explicit source marker', () => {
  assert.equal(isOwnerManualFulfillmentSource('VAULTCORE_OWNER_MANUAL_FULFILLMENT_V1:OWNER_ATTESTED'), true);
  assert.equal(isOwnerManualFulfillmentSource('ordinary vendor invoice reference'), false);
  assert.equal(isOwnerManualFulfillmentSource(null), false);
});

test('manual delivery reconciliation is blocked for refund and terminal order states', () => {
  assert.equal(canReconcileDelivery('PAID'), true);
  assert.equal(canReconcileDelivery('FULFILLING'), true);
  assert.equal(canReconcileDelivery('REFUND_PENDING'), false);
  assert.equal(canReconcileDelivery('REFUNDED'), false);
  assert.equal(canReconcileDelivery('FULFILLED'), false);
  assert.equal(canReconcileDelivery('PENDING_PAYMENT'), false);
});

test('delivery does not hold an idle database connection while awaiting Telegram', () => {
  const source = readFileSync(new URL('../backend/services/deliveryService.js', import.meta.url), 'utf8');
  assert.match(source, /rows: orderRows.*pool[.]query/s);
  assert.doesNotMatch(source, /const client = await pool[.]connect/);
  assert.match(source, /const completion = await pool[.]connect/);
  assert.match(source, /completion[.]release[(][)]/);
});

test('display stock modes support count, boolean availability, and hidden count', () => {
  assert.equal(resolveDisplayStock({ actualStock: 3, mode: 'IN_STOCK_ONLY' }), 'IN_STOCK');
  assert.equal(resolveDisplayStock({ actualStock: 0, mode: 'IN_STOCK_ONLY' }), 'OUT_OF_STOCK');
  assert.equal(resolveDisplayStock({ actualStock: 5, mode: 'HIDE_COUNT' }), null);
});

test('Telegram network failure is classified as an ambiguous delivery outcome', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = 'unit-test-token';
  globalThis.fetch = async () => { throw new Error('socket hang up'); };
  try {
    await assert.rejects(
      telegramCall('sendMessage', { chat_id: 123, text: 'test' }),
      (error) => error.deliveryOutcomeUnknown === true && error.telegramRejected !== true
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
  }
});

test('Telegram API rejection is classified as a safe-to-retry rejection', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = 'unit-test-token';
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: false, description: 'chat not found' }) });
  try {
    await assert.rejects(
      telegramCall('sendMessage', { chat_id: 123, text: 'test' }),
      (error) => error.telegramRejected === true
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
  }
});

test('Stars invoice uses XTR and a single price component', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  let captured;
  process.env.TELEGRAM_BOT_TOKEN = 'unit-test-token';
  globalThis.fetch = async (url, options) => {
    captured = { url, body: JSON.parse(options.body) };
    return { ok: true, json: async () => ({ ok: true, result: 'https://t.me/$test-invoice' }) };
  };
  try {
    const link = await sendStarsInvoice({ orderNumber: 'VC-TEST-001', title: 'VAULT CORE Gold', description: 'Digital product', amount: 50 });
    assert.equal(link, 'https://t.me/$test-invoice');
    assert.equal(captured.body.currency, 'XTR');
    assert.equal(captured.body.payload, 'VC-TEST-001');
    assert.equal(captured.body.prices.length, 1);
    assert.equal(captured.body.prices[0].amount, 50);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
  }
});

test('Stars refund calls refundStarPayment with the original charge ID', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  let captured;
  process.env.TELEGRAM_BOT_TOKEN = 'unit-test-token';
  globalThis.fetch = async (url, options) => {
    captured = { url, body: JSON.parse(options.body) };
    return { ok: true, json: async () => ({ ok: true, result: true }) };
  };
  try {
    const result = await refundStarPayment({ userId: 12345, telegramPaymentChargeId: 'charge-test-001' });
    assert.equal(result, true);
    assert.match(captured.url, /refundStarPayment$/);
    assert.equal(captured.body.user_id, 12345);
    assert.equal(captured.body.telegram_payment_charge_id, 'charge-test-001');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
  }
});

test('Stars refund reconciles an already-refunded charge from the Telegram ledger', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  const calls = [];
  process.env.TELEGRAM_BOT_TOKEN = 'unit-test-token';
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/refundStarPayment')) {
      return { ok: true, json: async () => ({ ok: false, description: 'Bad Request: CHARGE_ALREADY_REFUNDED' }) };
    }
    return { ok: true, json: async () => ({
      ok: true,
      result: { transactions: [{
        id: 'charge-test-002',
        amount: -75,
        receiver: { type: 'user', user: { id: 12345 } }
      }] }
    }) };
  };
  try {
    const result = await refundStarPayment({ userId: 12345, telegramPaymentChargeId: 'charge-test-002' });
    assert.equal(result, true);
    assert.match(calls[0], /refundStarPayment$/);
    assert.match(calls[1], /getStarTransactions$/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
  }
});

test('payment audit snapshot excludes buyer profile and chat data', () => {
  const safe = sanitizeSuccessfulPaymentUpdate({
    message_id: 42,
    date: 1760000000,
    from: { id: 12345, first_name: 'Private Name', username: 'private_user' },
    chat: { id: 12345, title: 'Private Chat' },
    successful_payment: {
      currency: 'XTR',
      total_amount: 50,
      invoice_payload: 'VC-ORDER-001',
      telegram_payment_charge_id: 'charge-001',
      provider_payment_charge_id: 'provider-001'
    }
  });
  assert.equal(safe.telegram_user_id, '12345');
  assert.equal(safe.successful_payment.invoice_payload, 'VC-ORDER-001');
  assert.equal(JSON.stringify(safe).includes('Private Name'), false);
  assert.equal(JSON.stringify(safe).includes('Private Chat'), false);
  assert.equal(JSON.stringify(safe).includes('private_user'), false);
});


test('request-scoped database adapter isolates Hyperdrive clients between concurrent requests', async () => {
  let nextId = 0;
  const clients = [];
  class FakeClient {
    constructor(options) {
      this.options = options;
      this.id = ++nextId;
      this.queries = [];
      clients.push(this);
    }
    async connect() {}
    async query(sql) {
      await new Promise((resolve) => setImmediate(resolve));
      this.queries.push(sql);
      return { rows: [{ clientId: this.id, sql }] };
    }
  }
  class ForbiddenPool {
    constructor() {
      throw new Error('A global pool must not be created in request-scoped mode.');
    }
  }

  const adapter = createDatabaseAdapter({
    ClientClass: FakeClient,
    PoolClass: ForbiddenPool,
    connectionString: 'postgres://hyperdrive.test/vault_core',
    requestScoped: true
  });

  const invokeRequest = async (label) => adapter.requestContextMiddleware({}, {}, async () => {
    await Promise.resolve();
    const first = await adapter.pool.query(`SELECT '${label}'`);
    const transactionClient = await adapter.pool.connect();
    await transactionClient.query('BEGIN');
    transactionClient.release();
    const last = await adapter.pool.query('SELECT 2');
    return { first: first.rows[0], last: last.rows[0] };
  });

  const [firstRequest, secondRequest] = await Promise.all([
    invokeRequest('first'),
    invokeRequest('second')
  ]);

  assert.equal(clients.length, 2);
  assert.notEqual(firstRequest.first.clientId, secondRequest.first.clientId);
  assert.equal(firstRequest.first.clientId, firstRequest.last.clientId);
  assert.equal(secondRequest.first.clientId, secondRequest.last.clientId);
  assert.deepEqual(clients.map((client) => client.queries), [
    ["SELECT 'first'", 'BEGIN', 'SELECT 2'],
    ["SELECT 'second'", 'BEGIN', 'SELECT 2']
  ]);
  await adapter.pool.end();
});

test('request-scoped database adapter rejects DB calls after a connection failure', async () => {
  const connectionFailure = new Error('Hyperdrive connection failed');
  class FailingClient {
    constructor() {}
    async connect() { throw connectionFailure; }
  }
  class ForbiddenPool {
    constructor() {
      throw new Error('A global pool must not be created in request-scoped mode.');
    }
  }

  const adapter = createDatabaseAdapter({
    ClientClass: FailingClient,
    PoolClass: ForbiddenPool,
    connectionString: 'postgres://hyperdrive.test/vault_core',
    requestScoped: true
  });

  await assert.rejects(
    adapter.requestContextMiddleware({}, {}, () => adapter.pool.query('SELECT 1')),
    /Hyperdrive connection failed/
  );
});


function signedTelegramLoginPayload(user, token, authDate = Math.floor(Date.now() / 1000)) {
  const fields = { ...user, auth_date: String(authDate) };
  const check = Object.keys(fields).sort().map((key) => key + '=' + String(fields[key])).join('\n');
  const secret = crypto.createHash('sha256').update(token).digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  return { ...fields, hash };
}

test('Telegram web login validates official Login Widget HMAC and fresh auth_date', () => {
  const token = 'vault-core-widget-test-token';
  const payload = signedTelegramLoginPayload({ id: 6888336983, first_name: 'Owner', username: 'vault_owner' }, token);
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = token;
  try {
    const user = validateTelegramLoginPayload(payload);
    assert.equal(user.id, '6888336983');
    assert.equal(user.username, 'vault_owner');
    assert.equal(user.first_name, 'Owner');
  } finally {
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});

test('Telegram web login rejects modified signatures and expired widget data', () => {
  const token = 'vault-core-widget-test-token';
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = token;
  try {
    const valid = signedTelegramLoginPayload({ id: 123456, first_name: 'Customer' }, token);
    assert.throws(() => validateTelegramLoginPayload({ ...valid, first_name: 'Attacker' }, token), /signature/i);
    const expired = signedTelegramLoginPayload({ id: 123456 }, token, Math.floor(Date.now() / 1000) - 601);
    assert.throws(() => validateTelegramLoginPayload(expired), /expired/i);
  } finally {
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});

test('Owner web session is signed and cookie is HttpOnly with SameSite protection', () => {
  const previousToken = process.env.TELEGRAM_BOT_TOKEN;
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.TELEGRAM_BOT_TOKEN = 'vault-core-session-test-token';
  process.env.NODE_ENV = 'production';
  try {
    const session = createOwnerSession({ id: 6888336983, username: 'vault_owner', first_name: 'Owner' });
    assert.equal(session.split('.').length, 2);
    const cookie = ownerCookieHeader(session);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /Domain=\.vaultcore\.biz\.id/);
  } finally {
    if (previousToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previousToken;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});


test('inventory payload text splits LF and CRLF lines, trims entries, and ignores blanks', () => {
  assert.deepEqual(
    splitInventoryPayloads('  CODE-001  \n\nCODE-002\r\n  CODE-003 \n'),
    ['CODE-001', 'CODE-002', 'CODE-003']
  );
  assert.deepEqual(splitInventoryPayloads('  \r\n\n  '), []);
  assert.deepEqual(splitInventoryPayloads(null), []);
});


test('Owner-created product review can be approved only with complete internal attestation', () => {
  const now = new Date('2026-11-23T12:00:00.000Z');
  const result = validateRightsReviewInput({
    rightsBasis:'OWNER_OWNED',
    publisherPlatform:'INTERNAL_OWNER',
    chainOfTitle:'Owned and maintained by the store owner.',
    transferMethod:'Deliver the owner-created digital file through the existing protected delivery flow.',
    region:'Global',
    validUntil:'2026-12-31',
    reviewStatus:'APPROVED',
    ownerAttested:true
  }, now);
  assert.equal(result.ok, true);
  assert.equal(result.value.reviewStatus, 'APPROVED');
  assert.equal(result.value.ownerAttested, true);
  assert.ok(new Date(result.value.validUntil) > now);
});

test('external account product approval does not require publisher terms or authorization references', () => {
  const now = new Date('2026-11-23T12:00:00.000Z');
  const base = {
    rightsBasis:'AUTHORIZED_VENDOR',
    publisherPlatform:'Example Publisher',
    chainOfTitle:'Vendor source and seller authority are recorded by the store owner.',
    transferMethod:'Manual account handover to the customer after confirmed payment.',
    region:'Indonesia',
    validUntil:'2026-12-31',
    reviewStatus:'APPROVED',
    ownerAttested:true
  };
  const approvedWithoutPublisherDocuments = validateRightsReviewInput(base, now);
  assert.equal(approvedWithoutPublisherDocuments.ok, true);
  assert.equal(approvedWithoutPublisherDocuments.value.officialTermsUrl, null);
  assert.equal(approvedWithoutPublisherDocuments.value.authorizationEvidenceReference, null);

  const noPublisherLabel = validateRightsReviewInput({
    ...base,
    publisherPlatform:''
  }, now);
  assert.equal(noPublisherLabel.ok, true);
  assert.equal(noPublisherLabel.value.publisherPlatform, null);
});

test('Owner review rejects incomplete declarations, invalid URLs and expired validity dates', () => {
  const now = new Date('2026-11-23T12:00:00.000Z');
  const result = validateRightsReviewInput({
    rightsBasis:'OWNER_CREATED',
    publisherPlatform:'INTERNAL_OWNER',
    officialTermsUrl:'http://not-secure.example/terms',
    chainOfTitle:'Internal source',
    transferMethod:'Internal delivery',
    region:'Indonesia',
    validUntil:'2026-11-01',
    reviewStatus:'APPROVED',
    ownerAttested:false
  }, now);
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('OWNER_ATTESTATION_REQUIRED'));
  assert.ok(result.errors.includes('VALID_UNTIL_MUST_BE_FUTURE'));
  assert.ok(result.errors.includes('OFFICIAL_TERMS_URL_MUST_BE_HTTPS'));
});

test('account activation has no publisher terms or publisher evidence gate', () => {
  const rights = readFileSync(new URL('../backend/services/rightsReviewService.js', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../backend/routes/admin.js', import.meta.url), 'utf8');
  const migration = readFileSync(new URL('../database/migrations/029_remove_publisher_sales_gate.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(rights, /AUTHORIZATION_EVIDENCE_REFERENCE_REQUIRED|OFFICIAL_TERMS_URL_REQUIRED/);
  assert.doesNotMatch(admin, /AUTHORIZATION_EVIDENCE_REFERENCE_REQUIRED|OFFICIAL_TERMS_URL_REQUIRED/);
  assert.match(migration, /DROP CONSTRAINT IF EXISTS product_rights_review_evidence_required/);
  assert.doesNotMatch(migration, /PRODUCT_RIGHTS_AUTHORIZATION_REFERENCE_REQUIRED|PRODUCT_OFFICIAL_TERMS_URL_REQUIRED/);
});

test('rights review validity expires at its date and inventory must use the current review', () => {
  const now = new Date('2026-11-23T12:00:00.000Z');
  const review = { id:12, review_status:'APPROVED', owner_attested:true, valid_until:'2026-12-31T16:59:59.999Z',
    chain_of_title:'Documented ownership chain',transfer_method:'Manual Owner handover',region:'Indonesia' };
  const product = { id:1, status:'DRAFT', is_test:false, current_rights_review_id:12 };
  assert.equal(isRightsReviewUsable(review, now), true);
  assert.equal(canAddProductInventory(product, review, now), true);
  assert.equal(canAddProductInventory({ ...product,current_rights_review_id:11 }, review, now), false);
  assert.equal(canAddProductInventory({ ...product,is_test:true }, review, now), false);
  assert.equal(canAddProductInventory({ ...product,status:'PAUSED' }, review, now), false);
  assert.equal(isRightsReviewUsable({ ...review,valid_until:'2026-11-23T11:59:59.000Z' }, now), false);
});


test('Owner product images accept HTTPS and local assets while rejecting unsafe schemes and paths', () => {
  assert.equal(isSafeProductImageUrl('https://cdn.example.com/catalog/product.webp'), true);
  assert.equal(isSafeProductImageUrl('/assets/products/mlbb.webp'), true);
  assert.equal(isSafeProductImageUrl('http://cdn.example.com/product.webp'), false);
  assert.equal(isSafeProductImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeProductImageUrl('/assets/../secrets.env'), false);
  assert.equal(isSafeProductImageUrl('//external.example/image.png'), false);
  assert.equal(isSafeProductImageUrl(''), true);
});

test('Owner product text values are trimmed and length-limited', () => {
  assert.equal(normalizeProductText('  Paket Gold  '), 'Paket Gold');
  assert.equal(normalizeProductText('x'.repeat(10), 5), 'xxxxx');
  assert.equal(normalizeProductText(null), '');
});

test('marketplace categories are restricted to the four canonical game account categories', () => {
  const result = validateMarketplaceCategory({
    slug:'mlbb-akun',name:'Akun',description:'Akun Mobile Legends',
    icon:'🎮',purchaseGuide:[{title:'Periksa akun',content:'Periksa spesifikasi dan ketentuan akun.'}],
    sortOrder:20,isActive:true
  });
  assert.equal(result.ok,true);
  assert.equal(result.value.purchaseGuide.length,1);
  assert.equal(validateMarketplaceCategory({...result.value,slug:'joki'}).ok,false);
  assert.equal(validateMarketplaceCategory({...result.value,slug:'mlbb-skin'}).ok,false);
  assert.equal(validateMarketplaceCategory({...result.value,name:'Gift'}).ok,false);
  assert.equal(validateMarketplaceCategory({...result.value,purchaseGuide:Array(13).fill({title:'Step',content:'Text'})}).ok,false);
});

test('product image gallery accepts only safe HTTPS or local asset images', () => {
  assert.deepEqual(normalizeImageGallery(['https://cdn.example/a.webp','/assets/b.webp']).value,
    ['https://cdn.example/a.webp','/assets/b.webp']);
  assert.equal(normalizeImageGallery(['javascript:alert(1)']).ok,false);
  assert.equal(normalizeImageGallery(Array(9).fill('/assets/a.webp')).ok,false);
});

test('Owner product attributes are normalized and bounded for marketplace filters', () => {
  const normalized = normalizeProductAttributes({ Server:' Asia ', Rank:' Mythic ', Level:75 });
  assert.equal(normalized.ok, true);
  assert.deepEqual(normalized.value, { Level:'75', Rank:'Mythic', Server:'Asia' });
  assert.equal(normalizeProductAttributes(['Rank','Mythic']).ok, false);
  assert.equal(normalizeProductAttributes({ Rank:'Mythic', rank:'Epic' }).ok, false);
  assert.equal(normalizeProductAttributes(Object.fromEntries([['constructor','unsafe']])).ok, false);
  assert.equal(normalizeProductAttributes({ Detail:'x'.repeat(500) }).ok, true);
  assert.equal(normalizeProductAttributes({ Detail:'x'.repeat(501) }).ok, false);
  assert.equal(normalizeProductAttributes(Object.fromEntries(Array.from({length:25},(_,i)=>['Key'+i,'Value']))).ok, false);
});

test('Customer web navigation opens My Orders as a dedicated page, not a catalog dialog', () => {
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const orders = readFileSync(new URL('../frontend/src/app/orders/page.jsx', import.meta.url), 'utf8');
  assert.match(navigation, /label: 'Home'.*href: WEB_ROUTES\.home/);
  assert.match(navigation, /label: 'Favorit'.*href: WEB_ROUTES\.favorites/);
  assert.match(navigation, /label: 'My Orders'.*href: WEB_ROUTES\.orders/);
  assert.match(navigation, /label: 'Profile'.*href: WEB_ROUTES\.account/);
  assert.match(navigation, /pathname\.startsWith\('\/orders'\)[\s\S]*?'transactions'/);
  assert.doesNotMatch(catalog, /ordersOpen|vc4-orders-overlay|#transactions/);
  assert.match(orders, /api\/website\/orders\/mine/);
  assert.match(orders, /customerLoginHref\(WEB_ROUTES.orders\)/);
  assert.match(orders, /Coba lagi/);
  assert.match(catalog, /vault-core-web-cart/);
});


test('Home uses the approved two-row header with search below brand and notifications', () => {
  const home = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../frontend/src/app/layout.jsx', import.meta.url), 'utf8');
  assert.match(home, /<header className="home-v4-header">/);
  assert.match(home, /className="home-v4-header-row"/);
  assert.match(home, /id="home-search" className="home-v4-search" action=\{WEB_ROUTES\.catalog\} method="get"/);
  assert.match(home, /name="q" placeholder="Cari akun game\.\.\."/);
  assert.match(home, /CustomerHeaderAction href=\{WEB_ROUTES\.orders\} icon="bell"/);
  assert.doesNotMatch(home, /CustomerHeaderAction href=\{WEB_ROUTES\.account\} icon="user"/);
  assert.match(styles, /VAULT CORE V4 — APPROVED FINAL REFERENCE LAYOUT/);
  assert.match(styles, /\.home-v4 \.home-v4-header-row/);
  assert.match(styles, /\.home-v4 \.home-v4-search/);
  assert.match(layout, /vault-core-premium\.css\?v=20261220-profile-auth-clean-layout/);
});

test('Customer profile is concise, preserves shortcuts and uses Google-only sign-in', () => {
  const account = readFileSync(new URL('../frontend/src/app/account/page.jsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/src/app/account/page.css', import.meta.url), 'utf8');
  assert.match(account, /<CustomerStoreHeader>/);
  assert.match(account, /customer-profile-identity/);
  assert.ok(account.includes('CustomerHeaderAction href={WEB_ROUTES.orders}'));
  assert.ok(account.includes('CustomerHeaderAction href={WEB_ROUTES.favorites}'));
  assert.ok(!account.includes('CustomerHeaderAction href={WEB_ROUTES.catalog}'));
  assert.ok(account.includes('CustomerHeaderAction href={WEB_ROUTES.owner}'));
  assert.doesNotMatch(account, /customer-profile-section|Informasi akun|Keamanan & akun terhubung|Aktivitas/);
  assert.doesNotMatch(account, /linkTelegramUrl|Hubungkan untuk memakai akun yang sama/);
  assert.doesNotMatch(account, /customer-account-recovery/);
  assert.match(account, /customer-profile-logout/);
  assert.doesNotMatch(account, /Login dengan Google berhasil/);
  assert.match(account, /!customer\.googleLinked&&<section className="customer-profile-provider"/);
  const profileMenuIndex = account.indexOf('<nav className="customer-profile-menu"');
  const logoutButtonIndex = account.indexOf('<button className="customer-profile-logout"');
  assert.ok(profileMenuIndex >= 0 && logoutButtonIndex > profileMenuIndex && logoutButtonIndex > account.indexOf('</nav>'),
    'Logout must be the final Profile action after the information menu.');
  assert.match(styles, /\.customer-profile-logout\{[^}]*grid-column:1\/\-1/);
  assert.ok(account.includes('customer-profile-google-area'));
  assert.match(account, /Lanjutkan dengan Google/);
  assert.doesNotMatch(account, /Login dengan Username|customer-profile-login-button|Lanjutkan dengan Telegram|Sudah punya akun/);
  assert.match(account, /customer-profile-menu/);
  assert.match(account, /customer-profile-panel/);
  assert.match(account, /is-auth-mode/);
  assert.ok(account.includes('status===\'signed-out\'&&<section className="customer-profile-google-area"'));
  assert.doesNotMatch(account, /className="customer-account-secondary"[^>]*>Sudah punya akun/);
  const deploymentWorkflow = readFileSync(new URL('../.github/workflows/deploy-production.yml', import.meta.url), 'utf8');
  assert.ok(deploymentWorkflow.includes('vault-core-premium.css?v=20261220-profile-auth-clean-layout'));
  assert.ok(deploymentWorkflow.includes('customer-profile-panel'));
  assert.ok(deploymentWorkflow.includes('customer-profile-menu-item'));
  assert.match(account, /customer-wallet-card/);
  const profileMenuOrder = ['Promo','Tentang VAULT CORE','Identitas Brand','Hubungi Kami','Aturan Penggunaan','Kebijakan Pengembalian Dana','Kebijakan Privasi'];
  let lastProfileMenuIndex = -1;
  for (const label of profileMenuOrder) {
    const nextIndex = account.indexOf(`label:'${label}'`);
    assert.ok(nextIndex > lastProfileMenuIndex, `Profile menu order must be preserved: ${label}`);
    lastProfileMenuIndex = nextIndex;
  }
  assert.match(account, /api\/customer-auth\/logout/);
  assert.match(styles, /\.customer-account-content\{/);
  assert.match(styles, /\.customer-profile-identity\{/);
  const premium = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  assert.ok(premium.includes('.vc-mobile-app .customer-profile-panel'));
  assert.ok(premium.includes('background:transparent!important;color:#F4F3FA!important'));
  assert.ok(premium.includes('.vc-mobile-app .customer-profile-panel.is-auth-mode') && premium.includes('border:0!important'));
  assert.ok(premium.includes('.vc-mobile-app .customer-account-form') && premium.includes('padding:0!important'));
  assert.ok(premium.includes('.vc-mobile-app .customer-profile-google-area'));
});

test('production smoke tests use public gateway domains while gateway service origins remain Worker origins', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy-production.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('WEB_ORIGIN: "https://vault-core-web.premiumdigital-id.workers.dev"'));
  assert.ok(workflow.includes('API_ORIGIN: "https://vault-core-api.premiumdigital-id.workers.dev"'));
  assert.ok(workflow.includes('PUBLIC_WEB_ORIGIN: "https://vaultcore.biz.id"'));
  assert.ok(workflow.includes('PUBLIC_API_ORIGIN: "https://api.vaultcore.biz.id"'));
  assert.ok(workflow.includes('"$PUBLIC_API_ORIGIN/health"'));
  assert.ok(workflow.includes('"$PUBLIC_WEB_ORIGIN/"'));
  assert.ok(workflow.includes('secret put WEB_ORIGIN --name vault-core-gateway'));
  assert.ok(workflow.includes('secret put API_ORIGIN --name vault-core-gateway'));
  assert.ok(workflow.includes('const apiOrigin = process.env.PUBLIC_API_ORIGIN;'));
  assert.ok(!workflow.includes('"$API_ORIGIN/health"'));
  assert.ok(!workflow.includes('"$WEB_ORIGIN/"'));
});

test('store footer removes promotional badges and navigation heading while retaining usable links', () => {
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  assert.match(navigation, /Info Produk/);
  assert.match(navigation, /Status Pesanan/);
  assert.doesNotMatch(navigation, /Single Vendor|Game &amp; Joki/);
  assert.doesNotMatch(navigation, /<h3><span\/>Navigasi<\/h3>/);
  assert.match(navigation, /aria-label="Navigasi footer"/);
  assert.match(navigation, /Syarat & Ketentuan/);
  assert.match(navigation, /store-global-footer-copy/);
  assert.match(navigation, /Website menerima QRIS dinamis dalam Rupiah\. Telegram Mini App tetap menggunakan Telegram Stars \(XTR\)\./);
  assert.doesNotMatch(navigation, /aria-label="Bantuan dan pembayaran"|Hubungi Admin VAULT CORE|Bayar menggunakan Stars|Pembayaran diproses melalui invoice resmi Telegram/);
  assert.doesNotMatch(navigation, /Anti-Hackback|Akun Dicek Manual|Garansi Refund|Terverifikasi|Sejak 2024|EST 2024/);
});

test('customer catalog exposes buyer specs and hides internal product, price, delivery and Owner metadata', () => {
  const attributes = {
    Rank:'Mythic',
    Server:'Asia',
    kode_produk:'FF-001',
    subkategori:'Akun Evo Gun',
    metode_penyerahan:'Handover Google / FB Account',
    price_note:'Internal conversion note',
    price_min_idr:560000,
    price_max_idr:560000,
    price_currency:'IDR',
    cost_price_note:'Owner cost note',
    cost_price_status:'OWNER_SET_ZERO',
    cost_price_xtr:0,
    fulfillment_mode:'OWNER_MANUAL',
    owner_attestation_ref:'VC-OWNER-ATTESTATION-20261123-01',
    authorization_evidence_status:'OWNER_HELD_NOT_UPLOADED',
    authorization_evidence_reference:'INTERNAL-REF',
    xtr_conversion_note:'Reference pricing only',
    xtr_conversion_source:'Internal source',
    xtr_conversion_formula:'CEILING(IDR / 375)',
    xtr_conversion_source_url:'https://example.invalid/internal',
    xtr_conversion_rate_idr_per_star:375
  };
  assert.deepEqual(getCustomerVisibleProductAttributes(attributes),[['Rank','Mythic'],['Server','Asia']]);
  assert.deepEqual(sanitizeCustomerProductAttributes(attributes),{Rank:'Mythic',Server:'Asia'});
});

test('public catalog DTO is an allowlist and never exposes SKU, cost, handover internals or stock counts', () => {
  const product = toPublicCatalogProduct({
    id:42,sku:'FF-001',name:'Akun Evo Gun',description:'Deskripsi pembeli',
    sale_price_xtr:1494,sale_price_idr:560250,image_url:'/assets/example.webp',image_gallery:['/assets/example.webp'],
    attributes:{Rank:'Mythic',kode_produk:'FF-001',price_note:'internal'},
    customer_terms:'Ketentuan pembeli',fulfillment_eta:'Maksimal 1 jam',
    availability_mode:'READY',indent_deadline_days:null,
    customer_input_fields:[{label:'Player ID'}],fulfillment_type:'GAME_ACCOUNT_TRANSFER',
    actual_stock:1,display_stock_mode:'SHOW_COUNT',display_stock_override:1,
    cost_price_xtr:0,stock_source_reference:'internal',owner_attestation_ref:'INTERNAL',
    marketplace_category_slug:'free-fire-akun'
  });
  assert.deepEqual(Object.keys(product),[
    'id','name','description','tier','sale_price_xtr','sale_price_idr','image_url','image_gallery','attributes',
    'customer_terms','fulfillment_eta','availability_mode','indent_deadline_days','customer_input_fields',
    'marketplace_category_id','marketplace_category_slug','marketplace_category_name',
    'marketplace_category_description','marketplace_category_icon','purchase_guide',
    'display_stock','is_purchaseable','is_website_purchaseable','is_available'
  ]);
  assert.equal(product.tier,'SERVICE');
  assert.equal(product.sale_price_idr,560250);
  assert.deepEqual(product.customer_input_fields,[{label:'Player ID',type:'text',required:false,maxLength:240}]);
  assert.equal(product.display_stock,1);
  assert.equal(product.is_available,true);
  assert.equal(product.is_purchaseable,true);
  assert.equal(product.is_website_purchaseable,true);
  const soldOutProduct = toPublicCatalogProduct({
    id:43,name:'Produk habis',sale_price_xtr:25,sale_price_idr:9375,actual_stock:0
  });
  assert.equal(soldOutProduct.is_available,false);
  assert.equal(soldOutProduct.is_purchaseable,true);
  assert.equal(soldOutProduct.is_website_purchaseable,true);
  assert.equal(JSON.stringify(product).includes('FF-001'),false);
  assert.equal(JSON.stringify(product).includes('internal'),false);
  const legacy = toLegacyCatalogResponse([{variant_id:4,game_code:'FF',name:'Akun Evo Gun',category:'Akun',skus:[product]}]);
  assert.equal(JSON.stringify(legacy).includes('fulfillment_type'),false);
  assert.equal(JSON.stringify(legacy).includes('FF-001'),false);
});

test('Owner product attribute editor parses and formats one Key|Value pair per line', () => {
  const parsed = parseProductAttributesText('Rank|Mythic\nServer|Asia\nLevel|75');
  assert.equal(parsed.ok, true);
  assert.deepEqual({...parsed.value}, { Rank:'Mythic', Server:'Asia', Level:'75' });
  assert.equal(parseProductAttributesText('Rank Mythic').ok, false);
  assert.equal(parseProductAttributesText('Rank|Mythic\nrank|Epic').ok, false);
  assert.equal(formatProductAttributesText({ Rank:'Mythic', Server:'Asia' }), 'Rank|Mythic\nServer|Asia');
});

test('cart normalization preserves legacy checkout and merges valid product lines', () => {
  assert.deepEqual(normalizeCartItems({productId:4,quantity:2}).value.items,[{productId:4,quantity:2}]);
  assert.deepEqual(normalizeCartItems({items:[{productId:8,quantity:1},{productId:3,quantity:2},{productId:8,quantity:2}]}).value.items,
    [{productId:3,quantity:2},{productId:8,quantity:3}]);
  assert.equal(normalizeCartItems({items:[{productId:2,quantity:6}]}).ok,false);
  assert.deepEqual(normalizeCartItems({items:[{productId:9,quantity:1,customerInput:{'Player ID':'123'}}]}).value.items[0].customerInput,{'Player ID':'123'});
  assert.equal(normalizeCartItems({items:[{productId:9,quantity:1,customerInput:{password:'secret'}}]}).ok,false);
  assert.equal(normalizeCartItems({items:[{productId:9,quantity:1,customerInput:{'Player ID':'123'}},{productId:9,quantity:1,customerInput:{'Player ID':'456'}}]}).ok,false);
  assert.equal(normalizeCartItems({items:Array.from({length:11},(_,i)=>({productId:i+1,quantity:1}))}).ok,false);
  assert.equal(normalizeCartItems({items:[{productId:2,quantity:2},{productId:3,quantity:2}]},{testMode:true}).ok,false);
});


test('web catalog cart preserves safe Joki customer inputs across reloads', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  assert.ok(page.includes('entry?.customerInput'));
  assert.ok(page.includes('product?.customer_input_fields'));
  assert.ok(page.includes('allowedLabels.has(label)'));
  assert.ok(page.includes('value.slice(0,240)'));
  assert.ok(page.includes('setCustomerInputs(Object.fromEntries(restored.map'));
  assert.ok(page.includes('JSON.stringify(cart.map(({productId,quantity,customerInput})'));
  assert.ok(page.includes('customerInput:customerInput || {}'));
  assert.equal((page.match(/updateCustomerInput\(selected\.product\.id,field\.label,event\.target\.value\)/g) || []).length, 2);
});

test('Owner SKU lifecycle saves one safe form and publishes eligible stock without a separate publish step', () => {
  const ownerRoute = readFileSync(new URL('../backend/routes/ownerV4.js', import.meta.url), 'utf8');
  const ownerPage = readFileSync(new URL('../frontend/src/app/admin/v4/page.jsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  assert.match(ownerRoute, /router\.post\('\/products'/);
  assert.match(ownerRoute, /OWNER_PRODUCT_SINGLE_FORM_SAVED/);
  assert.doesNotMatch(ownerRoute, /validateRightsReviewInput|isRightsReviewUsable/);
  assert.match(ownerRoute, /AUTHENTICATION_DATA_PROHIBITED/);
  assert.match(ownerRoute, /USE_SINGLE_PRODUCT_FORM/);
  assert.doesNotMatch(ownerRoute, /vault_core_secret_payloads|encryptSecretPayload|readJokiCustomerAccess/);
  assert.match(ownerPage, /Simpan Produk/);
  assert.match(ownerPage, /Form Akun Game/);
  assert.match(ownerPage, /Form Jasa Joki/);
  assert.match(ownerPage, /READY/);
  assert.match(ownerPage, /INDENT/);
  assert.match(ownerPage, /Player\/User ID/);
  assert.match(ownerPage, /Gold · Best Value/);
  assert.match(ownerRoute, /tier=\$2/);
  assert.match(ownerPage, /Permintaan Pelanggan/);
  assert.match(catalog, /availability_mode/);
  assert.match(catalog, /customer_input_fields/);
});test('web storefront and Owner routes retain global chrome while Mini App keeps its separate mobile shell', () => {
  const home = readFileSync(new URL('../frontend/src/app/page.jsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const owner = readFileSync(new URL('../frontend/src/app/admin/page.jsx', import.meta.url), 'utf8');
  const ownerV4 = readFileSync(new URL('../frontend/src/app/admin/v4/page.jsx', import.meta.url), 'utf8');
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../frontend/src/app/layout.jsx', import.meta.url), 'utf8');
  const catalogStyles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  assert.ok(home.includes("VaultCoreHomePage"));
  assert.ok(home.includes("return <VaultCoreHomePage />"));
  assert.ok(owner.includes('StoreHeader'));
  assert.ok(owner.includes('WEB_ROUTES.ownerProducts'));
  assert.ok(ownerV4.includes('Dashboard Owner'));
  assert.ok(layout.includes('<StoreChrome />'));
  for (const label of ['Beranda','Produk','Bantuan','Akun']) assert.ok(navigation.includes(label));
  assert.ok(catalog.includes('<CustomerStoreHeader>'));
  assert.match(navigation, /className=\{'dashboard-topbar customer-store-header'/);
  assert.ok(catalog.includes('className="vc4-main"'));
  assert.ok(catalogStyles.includes('body:has(.vc4-shell) .store-bottom-nav-shell'));
  assert.ok(catalogStyles.includes('backdrop-filter:saturate(180%) blur(18px)'));
});

test('customer display text normalizes repeated escaped newline sequences', () => {
  assert.equal(normalizeCustomerDisplayText('Baris satu\\nBaris dua'), 'Baris satu\nBaris dua');
  assert.equal(normalizeCustomerDisplayText('A\\\\nB'), 'A\nB');
  assert.equal(normalizeCustomerDisplayText('A\\\\r\\\\nB'), 'A\nB');
});

test('v4 product specifications keep label/value columns readable on the dark mobile catalog', () => {
  const styles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  assert.ok(styles.includes('.vc4-details>div{display:flex;justify-content:space-between'));
  assert.ok(styles.includes('.vc4-details span{text-transform:capitalize'));
  assert.ok(styles.includes('.vc4-details strong{text-align:right'));
  assert.ok(styles.includes('overflow-wrap:anywhere;word-break:break-word'));
  assert.ok(styles.includes('max-width:62%'));
});

test('customer detail text converts escaped newlines into readable line breaks', async () => {
  const { normalizeCustomerDisplayText } = await import('../frontend/src/lib/product-attributes.js');
  assert.equal(normalizeCustomerDisplayText('Baris satu\\nBaris dua'), 'Baris satu\nBaris dua');
  assert.equal(normalizeCustomerDisplayText('A\\r\\nB\\rC'), 'A\nB\nC');
  assert.equal(normalizeCustomerDisplayText('Sudah\\nbaris\nbaru'), 'Sudah\nbaris\nbaru');
  assert.equal(normalizeCustomerDisplayText(null), '');
});

test('v4 product details wrap long specifications and refresh inventory from the public catalog', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  assert.ok(page.includes("fetch(API + '/api/catalog/v4/variants'"));
  assert.ok(page.includes('selected.product.description'));
  assert.ok(page.includes('safeAttrs(selected.product.attributes)'));
  assert.ok(page.includes('image_gallery'));
  assert.ok(page.includes('display_stock'));
  assert.ok(page.includes('STOK TERAKHIR'));
  assert.ok(page.includes('loadCatalog'));
  assert.ok(styles.includes('overflow-wrap:anywhere'));
  assert.ok(styles.includes('vc4-details'));
});

test('v4 product detail keeps the approved dark Vault Core catalog palette', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  assert.ok(page.includes('<CustomerStoreHeader>'));
  assert.ok(page.includes('vc4-product-tile-art'));
  assert.ok(page.includes('vc4-product-grid'));
  assert.ok(page.includes('vc4-product-gold'));
  assert.ok(page.includes('vc4-dialog'));
  assert.ok(page.includes('vc4-product-terms'));
  assert.ok(page.includes('vc4-security-guide'));
  assert.match(styles, /--vc4-page:#070d09/);
  assert.match(styles, /--vc4-card:#111a13/);
  assert.match(styles, /--vc4-green:#a8f06a/);
  assert.match(styles, /--vc4-gold:#f2c45a/);
  assert.match(styles, /--vc4-line:rgba\(143,190,145,\.20\)/);
  assert.ok(styles.includes('.vc4-product-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))'));
});

test('MLBB account detail uses the public v4 DTO, last-stock label, and four-step security guide', () => {
  const route = readFileSync(new URL('../frontend/src/app/catalog/mlbb-akun/page.jsx', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const catalogApi = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  const guard = readFileSync(new URL('../database/migrations/026_vault_question_plaintext_guard_regex.sql', import.meta.url), 'utf8');
  assert.match(route, /initialCategory="MLBB"/);
  for (const label of ['Win Rate','Jumlah Skin','Jumlah Hero','Rank Saat Ini','Akun Terhubung Pada']) assert.ok(page.includes(label));
  assert.match(page, /game==='MLBB' && group==='Akun'/);
  assert.match(page, /STOK TERAKHIR/);
  assert.match(page, /Keamanan Akun/);
  assert.match(page, /Ganti kata sandi setelah menerima akses akun/);
  assert.match(page, /Aktifkan verifikasi dua langkah/);
  assert.match(page, /metode pemulihan/);
  assert.match(catalogApi, /display_stock:/);
  assert.ok(catalogApi.includes('Object.fromEntries'));
  assert.ok(catalogApi.includes('sanitizeCustomerProductAttributes(sku?.attributes)'));
  assert.match(styles, /vc4-mlbb-filters/);
  assert.match(styles, /vc4-mlbb-grid/);
  assert.match(guard, /login\|password\|pass\|sandi\|otp\|session\|recovery\|token/);
});

test('v4 account catalogue shows MLBB filters only for MLBB accounts', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  for (const label of ['Win Rate','Jumlah Skin','Jumlah Hero','Rank Saat Ini','Akun Terhubung Pada']) assert.ok(page.includes(label));
  assert.match(page, /game==='MLBB' && group==='Akun'/);
  assert.match(page, /filtersOpen &&/);
  assert.match(page, /filters\.providers/);
  assert.match(page, /filters\.rank/);
  assert.match(page, /matchesMlbb\(product,filters\)/);
  assert.match(page, /filters\.winMin/);
  assert.match(page, /filters\.skinMin/);
  assert.match(page, /filters\.heroMin/);
  assert.match(styles, /vc4-mlbb-filters/);
  assert.match(styles, /vc4-mlbb-grid/);
  assert.match(styles, /vc4-check/);
  const ownerV4 = readFileSync(new URL('../frontend/src/app/admin/v4/page.jsx', import.meta.url), 'utf8');
  const ownerRoutes = readFileSync(new URL('../backend/routes/ownerV4.js', import.meta.url), 'utf8');
  assert.match(ownerV4, /Pilih game dan jenis produk/);
  assert.match(ownerV4, /Galeri Foto Produk/);
  assert.match(ownerV4, /Deskripsi Produk/);
  assert.match(ownerV4, /Simpan Produk/);
  assert.match(ownerRoutes, /field_key/);
  assert.match(ownerRoutes, /validateListingFields/);
  assert.match(ownerRoutes, /imageGallery/);
  assert.match(ownerRoutes, /vault_core_pertanyaan_wajib_only/);
});

test('Apple v4 mobile product detail preserves SKU price, attributes, terms and secure purchase action', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  assert.ok(page.includes('vc4-detail-buybar'));
  assert.ok(page.includes('<PriceDisplay product={selected.product}/>'));
  assert.ok(page.includes('vc4-details'));
  assert.ok(page.includes('vc4-product-terms'));
  assert.ok(page.includes('vc4-security-guide'));
  assert.ok(page.includes('Lanjut ke Checkout'));
  assert.ok(page.includes('if(addToCart(selected.product))setCartOpen(true)'));
  assert.ok(page.includes('return false;'));
  assert.ok(page.includes('BAYAR'));
  assert.ok(page.includes('vc4-qris-payment'));
  assert.ok(page.includes('Periksa Status Pembayaran'));
  assert.ok(styles.includes('@media(max-width:760px)'));
  assert.ok(styles.includes('grid-template-columns:1fr'));
  assert.ok(styles.includes('.vc4-detail-scroll{flex:1 1 auto;min-height:0;overflow-y:auto'));
  assert.ok(styles.includes('.vc4-detail-buybar{position:relative;z-index:3;flex:0 0 auto'));
});

test('v4 customer catalog ends at product cards and keeps search behind the header action', () => {
  const page = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/src/app/catalog/page.css', import.meta.url), 'utf8');
  assert.ok(page.includes('onClick={() => setSearchOpen(true)}'));
  assert.ok(page.includes('vc4-search-dialog'));
  assert.ok(page.includes('id="catalog-search"'));
  assert.ok(page.includes('className="vc4-product-grid"'));
  assert.equal(page.includes('vc4-search-row'),false);
  assert.equal(page.includes('vc4-purchase-journey'),false);
  assert.equal(page.includes('vc4-footer'),false);
  assert.equal(page.includes('Alur pembelian'),false);
  assert.equal(page.includes('Status pembayaran ditetapkan oleh backend setelah verifikasi resmi sesuai kanal transaksi.'),false);
  assert.ok(styles.includes('.vc4-search-dialog'));
  assert.equal(styles.includes('.vc4-purchase-journey'),false);
  assert.equal(styles.includes('.vc4-footer{'),false);
});

test('the production website opens the React catalog while the Telegram Mini App remains available', () => {
  const page = readFileSync(new URL('../frontend/src/app/page.jsx', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../frontend/public/miniapp/index.html', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/public/miniapp/app.css', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const route = readFileSync(new URL('../backend/routes/catalogV4.js', import.meta.url), 'utf8');
  const migration = readFileSync(new URL('../database/migrations/024_vault_core_v4_master_secret_vault.sql', import.meta.url), 'utf8');
  const seed = migration.match(/jsonb_array_elements\(\$\$([\s\S]*?)\$\$::jsonb\)/);
  assert.ok(seed, 'Canonical 12-variant seed must remain available');
  assert.equal(JSON.parse(seed[1]).length,12);
  assert.ok(page.includes("VaultCoreHomePage"));
  assert.ok(page.includes("return <VaultCoreHomePage />"));
  assert.ok(html.includes('<nav class="nav" id="nav"'));
  assert.ok(page.includes("VaultCoreHomePage"));
  assert.ok(page.includes("return <VaultCoreHomePage />"));
  assert.ok(html.includes('./app.css'));
  assert.equal(html.includes('./variants.js'),false);
  assert.ok(styles.includes('#app{position:relative;width:min(100%,430px)'));
  assert.ok(styles.includes('.games{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))'));
  assert.ok(styles.includes('.nav{position:fixed'));
  assert.ok(styles.includes('.hero{'));
  assert.match(app, /data-go="' \+ APP_ROUTES\.catalog \+ '"/);
  assert.ok(app.includes("api('/api/catalog/v4/variants')"));
  assert.ok(route.includes('getPublicCatalogVariants'));
  assert.equal(app.includes('window.VAULT_VARIANTS'),false);
});

test('Mini App and website share catalog data but keep separate XTR and IDR payment APIs', () => {
  const mini = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const react = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const ordersPage = readFileSync(new URL('../frontend/src/app/orders/page.jsx', import.meta.url), 'utf8');
  const orders = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../backend/app.js', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../frontend/public/miniapp/config.js', import.meta.url), 'utf8');
  assert.ok(mini.includes("api('/api/catalog/v4/variants')"));
  assert.ok(react.includes("'/api/catalog/v4/variants'"));
  assert.ok(mini.includes("api('/api/orders'"));
  assert.ok(react.includes("fetch(API + '/api/website/orders'"));
  assert.ok(mini.includes("api('/api/orders/mine')"));
  assert.ok(ordersPage.includes("'/api/website/orders/mine'"));
  assert.match(mini,/const body = \{items:\[\{productId:Number\(product\.id\),quantity:1,customerInput\}\]\};/);
  assert.ok(react.includes("items:cart.map(({productId,quantity,customerInput})=>({productId,quantity,customerInput:customerInput||{}}))"));
  assert.ok(mini.includes('tg.openInvoice'));
  assert.ok(react.includes('BAYAR'));
  assert.ok(react.includes('Periksa Status Pembayaran'));
  assert.doesNotMatch(react,/openInvoice/);
  assert.ok(api.includes("app.use('/api/website'"));
  assert.doesNotMatch(mini,/customer-access/);
  assert.doesNotMatch(react,/customer-access/);
  assert.ok(api.includes('requireTelegramUser'));
  assert.ok(orders.includes('normalizeCartItems'));
  assert.ok(config.includes("apiBase: ''"));
  assert.equal(mini.includes("api('/api/catalog')"),false);
  assert.equal(mini.includes("paymentMethod:'XTR'"),false);
  assert.equal(mini.includes('/api/web-auth'),false);
  assert.equal(mini.includes('vc_web_session'),false);
  assert.equal(mini.includes('TELEGRAM_OIDC'),false);
});

test('all 12 master variants and every published SKU are loaded from the canonical backend response', () => {
  const migration = readFileSync(new URL('../database/migrations/024_vault_core_v4_master_secret_vault.sql', import.meta.url), 'utf8');
  const service = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const seed = migration.match(/jsonb_array_elements\(\$\$([\s\S]*?)\$\$::jsonb\)/);
  assert.ok(seed);
  assert.equal(JSON.parse(seed[1]).length,12);
  assert.ok(service.includes('FROM vault_core_varian_wajib v'));
  assert.ok(app.includes('state.variants = Array.isArray(variants) ? variants : []'));
  assert.ok(app.includes('state.variants.flatMap'));
  assert.ok(app.includes('function productsOf('));
  assert.ok(app.includes('Akan Tersedia'));
  assert.equal(app.includes('window.VAULT_VARIANTS'),false);
  assert.equal(app.includes('buyer-input'),false);
});

test('Mini App Home uses live account recommendations and a truthful 2x2 Joki category grid', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  assert.ok(app.includes("available.filter((product) => product.variant_category === 'Akun').slice(0,2)"));
  assert.ok(app.includes('id="catalog-products"') === false || app.includes('function paintCatalogProducts()'));
  assert.ok(app.includes("class=\"home-featured-grid\""));
  assert.ok(app.includes("GAME_CODES.map((code) => services.find((variant) => variant.game_code === code && productsOf(variant).some(isBuyable))).filter(Boolean)"));
  assert.ok(app.includes("class=\"home-joki-grid\""));
  assert.ok(app.includes("'Belum tersedia'"));
  assert.ok(app.includes("data-store-group=\"Jasa Joki\""));
  assert.match(app, /data-go="' \+ APP_ROUTES\.orders \+ '" aria-label="Status pesanan"/);
  assert.ok(!app.includes("★ ' + fmt(product.sale_price_xtr)"));
  assert.ok(styles.includes('.home-featured-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))'));
  assert.ok(styles.includes('.home-joki-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))'));
});

test('Mini App Store presents purchasable backend products in a responsive two-column grid', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  assert.match(app, /function paintCatalogProducts\(\)/);
  assert.ok(app.includes('state.products.filter((product) => {'));
  assert.ok(app.includes('id="catalog-products" class="store-product-grid"'));
  assert.ok(app.includes("paintCatalogProducts();"));
  assert.ok(app.includes("data-filter-game=") && app.includes("data-filter-group="));
  assert.ok(app.includes("product-availability-dot"));
  assert.ok(styles.includes('.store-product-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))'));
  assert.ok(styles.includes('.product-availability-dot.is-ready'));
  assert.ok(styles.includes('.product-availability-dot.is-indent'));
  assert.ok(styles.includes('.tier-gold-label{position:absolute;z-index:3;top:7px;left:7px;right:auto;'));
  assert.ok(styles.includes('.store-product-grid .price{margin-top:1px;color:var(--vc-green)!important'));
});

test('Mini App exposes all backend product groups and game routes with a retryable catalog load', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../frontend/public/miniapp/sw.js', import.meta.url), 'utf8');
  assert.ok(app.includes("const groupOptions = [['Akun','Akun'],['Jasa Joki','Joki'],['Item In-Game','Item'],['Produk Lainnya','Lainnya']];"));
  assert.ok(app.includes("const groupTabs = [['ALL','Semua'],...groupOptions.filter(([code]) => state.products.some((product) => product.variant_category === code))];"));
  assert.ok(app.includes("['Akun','Jasa Joki','Item In-Game','Produk Lainnya'].includes(variant.category)"));
  assert.ok(app.includes('data-action="retry-catalog"'));
  assert.ok(app.includes("if (action === 'retry-catalog') { loadCatalog(true); return; }"));
  assert.ok(app.includes("async function loadCatalog(showLoading = false)"));
  assert.ok(app.includes("data-store-game="));
  assert.ok(app.includes('data-store-group="Jasa Joki"'));
  assert.ok(app.includes("state.catalogGame = storeGame.getAttribute('data-store-game')"));
  assert.ok(styles.includes('.store-group-tabs{display:flex;gap:5px;overflow-x:auto;'));
  assert.ok(styles.includes('.store-group-tabs button{flex:1 0 auto;min-width:66px;'));
  assert.ok(sw.includes("vault-core-miniapp-v23"));
});

test('Mini App product detail provides working Share, persistent Favorite and two backend-related products', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  assert.match(app, /function productDetailHeader\(product\)/);
  assert.ok(app.includes('data-action="share"'));
  assert.ok(app.includes('data-action="favorite"'));
  assert.ok(app.includes("localStorage.getItem('vaultcore.favoriteProducts')"));
  assert.ok(app.includes("localStorage.setItem('vaultcore.favoriteProducts'"));
  assert.ok(app.includes("tg.openTelegramLink('https://t.me/share/url?url='"));
  assert.ok(app.includes('function relatedProducts(product)'));
  assert.ok(app.includes("related.map(productCard).join('')"));
  assert.ok(app.includes('relatedProducts(product) +'));
  assert.ok(styles.includes('.product-detail-header{'));
  assert.ok(styles.includes('.detail-header-action.is-favorite'));
  assert.ok(styles.includes('.related-product-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))'));
});

test('Mini App product gallery uses approved backend image URLs and selectable thumbnails', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  assert.match(app, /function productGalleryImages\(product\)/);
  assert.ok(app.includes('product.image_gallery'));
  assert.ok(app.includes('data-detail-gallery-main'));
  assert.ok(app.includes('data-detail-gallery-index'));
  assert.ok(app.includes('mainImage.src = imageUrl'));
  assert.ok(app.includes('productDetailHeader(product) +'));
  assert.ok(app.includes('productGallery(product) +'));
  assert.ok(source.includes("image_gallery:Array.isArray(sku?.image_gallery) ? sku.image_gallery : []"));
  assert.ok(styles.includes('.detail-gallery-thumbs{display:flex;gap:7px;overflow-x:auto'));
  assert.ok(styles.includes('.detail-gallery-thumb.is-active{border-color:var(--vc-green)'));
});

test('Mini App header and bottom navigation do not stack over the product detail CTA', () => {
  const html = readFileSync(new URL('../frontend/public/miniapp/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../frontend/public/miniapp/app.css', import.meta.url), 'utf8');
  assert.equal((html.match(/<nav\b/g) || []).length,1);
  assert.ok(html.includes('id="nav" aria-label="Navigasi utama" hidden'));
  assert.ok(app.includes("nav.hidden = Boolean(hideNav)"));
  assert.ok(app.includes('function productDetailHeader(product)'));
  assert.ok(app.includes('productDetailHeader(product) +'));
  assert.ok(app.includes("'catalog', false"));
  assert.ok(css.includes('.nav[hidden]{display:none!important}'));
  assert.ok(css.includes('width:min(calc(100% - 24px),430px)'));
  assert.ok(css.includes('border-radius:26px'));
  assert.ok(css.includes('.nav .ic{box-sizing:border-box;display:block;width:36px;height:36px'));
  assert.ok(css.includes('linear-gradient(100deg,rgba(92,246,133,.9),rgba(163,245,43,.74) 52%,rgba(92,246,133,.68)'));
  assert.equal((app.match(/function headerHome\(/g) || []).length,1);
  assert.equal((app.match(/function headerPage\(/g) || []).length,1);
  assert.ok(css.includes('.topbar{position:sticky'));
  assert.ok(css.includes('.pagebar{position:sticky'));
});

test('Mini App Buy opens the backend-priced Telegram Stars invoice directly', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const orders = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  const telegram = readFileSync(new URL('../backend/services/telegramApi.js', import.meta.url), 'utf8');
  const payment = readFileSync(new URL('../backend/controllers/paymentController.js', import.meta.url), 'utf8');
  assert.ok(app.includes("if (action === 'buy') { startCheckout(button.getAttribute('data-id')); return; }"));
  assert.ok(app.includes('return beginCheckout(id);'));
  assert.ok(app.includes('await createOrder(product.id);'));
  assert.ok(app.includes("api('/api/orders',{method:'POST',body})"));
  assert.ok(app.includes('lastInvoice = {number:result.orderNumber,url:result.invoiceUrl};'));
  assert.ok(app.includes('openInvoice();'));
  assert.equal(app.includes('function renderCheckout('),false);
  assert.equal(app.includes("action === 'checkout-next'"),false);
  assert.equal(app.includes("action === 'pay'"),false);
  assert.ok(orders.includes('Number(product.sale_price_xtr)*item.quantity'));
  assert.ok(orders.includes('amount:Number(order.total_xtr)'));
  assert.ok(telegram.includes("currency: 'XTR'"));
  assert.ok(telegram.includes('prices: [{ label: title.slice(0, 32), amount }]'));
  assert.ok(payment.includes('Number(order.total_xtr) === Number(query.total_amount)'));
});

test('product detail converts escaped backend newlines into readable sections and avoids duplicate generic terms', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../frontend/public/miniapp/app.css', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../frontend/public/miniapp/sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes('vault-core-miniapp-v23'));
  assert.ok(app.includes(".replace(/\\\\r\\\\n|\\\\n|\\\\r/g, '\\n')"));
  assert.ok(app.includes("renderDetailCopy(product.customer_terms)"));
  assert.ok(app.includes("details.push(renderDetailCopy(product.description))"));
  assert.equal(app.includes("details.push('<ul><li>Pembayaran Telegram Stars (XTR)</li>"),false);
  assert.ok(app.includes('<h4>') && app.includes('<br>'));
  assert.ok(css.includes('.detail-copy h4{'));
  assert.ok(css.includes('.detail-copy p{'));
});

test('checkout and transaction history require verified Telegram Mini App initData', () => {
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const webhook = readFileSync(new URL('../backend/routes/telegramWebhook.js', import.meta.url), 'utf8');
  const apiConfig = readFileSync(new URL('../wrangler.api.jsonc', import.meta.url), 'utf8');
  assert.ok(app.includes('const inTelegram = Boolean(tg && tg.initData)'));
  assert.ok(app.includes('if (!inTelegram || !tg || !tg.initData)'));
  assert.ok(webhook.includes('https://vaultcore.biz.id/miniapp/index.html'));
  assert.ok(apiConfig.includes('"TELEGRAM_MINI_APP_URL": "https://vaultcore.biz.id/miniapp/index.html"'));
});

test('obsolete dashboard cascade and internal navigation debug copy are removed', () => {
  const mobile = readFileSync(new URL('../frontend/src/app/mobile-app.css', import.meta.url), 'utf8');
  const global = readFileSync(new URL('../frontend/src/app/globals.css', import.meta.url), 'utf8');
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  assert.equal(mobile.includes('.dashboard-shell'),false);
  assert.equal(mobile.includes('.dashboard-hero'),false);
  assert.equal(mobile.includes('.dashboard-game-grid'),false);
  assert.equal(global.includes('.marketplace-detail-'),false);
  assert.equal(global.includes('.marketplace-info-modal'),false);
  assert.equal(global.includes('.mlbb-provider-search'),false);
  assert.equal(global.includes('.category-card'),false);
  assert.equal(global.includes('.product-card'),false);
  assert.ok(global.includes('.dashboard-bottom-nav'));
  assert.equal(navigation.includes('Bottom navigation melayang'),false);
});

test('mobile app assets are included in the static frontend and service worker never caches API responses', () => {
  const html = readFileSync(new URL('../frontend/public/miniapp/index.html', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../frontend/public/miniapp/sw.js', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../frontend/public/miniapp/config.js', import.meta.url), 'utf8');
  const manifest = readFileSync(new URL('../frontend/public/miniapp/manifest.webmanifest', import.meta.url), 'utf8');
  assert.ok(html.includes('./app.js'));
  assert.equal(html.includes('./variants.js'),false);
  assert.ok(config.includes("apiBase: ''"));
  assert.ok(manifest.includes('"scope":"/miniapp/"'));
  assert.ok(sw.includes("url.pathname.startsWith('/api/')"));
  for (const asset of ['/game-icons/mlbb.webp','/game-icons/free-fire.webp','/game-icons/roblox.webp','/game-icons/genshin-impact.webp']) assert.ok(sw.includes(asset));
  assert.ok(sw.includes("const CACHE_NAME = 'vault-core-miniapp-v23'"));
});

test('active CSS rules do not contain repeated declarations that can reintroduce same-rule conflicts', () => {
  const files = [
    '../frontend/src/app/globals.css',
    '../frontend/src/app/mobile-app.css',
    '../frontend/src/app/catalog/page.css',
    '../frontend/src/app/admin/v4/page.css',
    '../frontend/public/miniapp/app.css'
  ];
  for (const file of files) {
    const root = postcss.parse(readFileSync(new URL(file, import.meta.url), 'utf8'), { from:file });
    const conflicts = [];
    root.walkRules((rule) => {
      const seen = new Set();
      rule.walkDecls((decl) => {
        const property = decl.prop.startsWith('--') ? decl.prop : decl.prop.toLowerCase();
        if (seen.has(property)) conflicts.push({selector:rule.selector,property});
        seen.add(property);
      });
    });
    assert.deepEqual(conflicts, [], file + ' contains repeated declarations inside one selector block');
  }
});

test('Owner controls each SKU with Tersedia, Inden days, and Tidak tersedia states', () => {
  const adminRoute = readFileSync(new URL('../backend/routes/admin.js', import.meta.url), 'utf8');
  const ownerPage = readFileSync(new URL('../frontend/src/app/admin/page.jsx', import.meta.url), 'utf8');
  const orderRoute = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  assert.match(adminRoute, /router\.patch\('\/products\/:id\/availability'/);
  assert.match(adminRoute, /\['AVAILABLE','INDENT','UNAVAILABLE'\]/);
  assert.match(adminRoute, /indentDays<1\|\|indentDays>365/);
  assert.match(ownerPage, /Tersedia/);
  assert.match(ownerPage, /Inden/);
  assert.match(ownerPage, /Tidak tersedia/);
  assert.match(ownerPage, /admin-availability-buttons/);
  assert.match(orderRoute, /product\.availability_mode === 'INDENT'/);
});

test('CR-05 rights review and inventory source binding remain mandatory under CR-17', () => {
  const migration030 = readFileSync(new URL('../database/migrations/030_product_availability_and_account_sales.sql', import.meta.url), 'utf8');
  const migration038 = readFileSync(new URL('../database/migrations/038_restore_cr05_rights_enforcement.sql', import.meta.url), 'utf8');
  const rights = readFileSync(new URL('../backend/services/rightsReviewService.js', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../backend/routes/admin.js', import.meta.url), 'utf8');
  const ownerV4 = readFileSync(new URL('../backend/routes/ownerV4.js', import.meta.url), 'utf8');
  const orders = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  assert.doesNotMatch(migration030, /DROP TRIGGER IF EXISTS trg_products_rights_activation/);
  assert.doesNotMatch(migration030, /DROP TRIGGER IF EXISTS trg_inventory_rights_source/);
  assert.match(migration038, /CREATE TRIGGER trg_products_rights_activation/);
  assert.match(migration038, /CREATE TRIGGER trg_inventory_rights_source/);
  assert.match(migration038, /BEFORE INSERT OR UPDATE OF product_id, rights_review_id, source_reference, status/);
  assert.match(migration038, /CREATE TRIGGER trg_product_rights_review_restrictions/);
  assert.match(rights, /review\.review_status !== 'APPROVED'/);
  assert.match(rights, /review\.owner_attested !== true/);
  assert.match(rights, /review\.chain_of_title/);
  assert.match(rights, /review\.transfer_method/);
  assert.match(rights, /review\.region/);
  assert.match(catalog, /product_rights_reviews rr/);
  assert.match(catalog, /i\.rights_review_id=p\.current_rights_review_id/);
  assert.match(admin, /isRightsReviewUsable\(product\)/);
  assert.match(admin, /rights_review_id=\$2/);
  assert.match(orders, /LEFT JOIN product_rights_reviews rr/);
  assert.match(orders, /i\.rights_review_id=\$3/);
  assert.match(ownerV4, /rights_review_id,source_reference,status\) VALUES/);
  assert.match(ownerV4, /'UNAVAILABLE'/);
});

test('account catalog and checkout use manual Owner handover without storing account credentials', () => {
  const catalog = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  const orders = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  const payment = readFileSync(new URL('../backend/controllers/paymentController.js', import.meta.url), 'utf8');
  const delivery = readFileSync(new URL('../backend/services/deliveryService.js', import.meta.url), 'utf8');
  assert.doesNotMatch(catalog, /vault_core_secret_payloads/);
  assert.doesNotMatch(orders, /secureVaultOnly|vault_core_secret_payloads/);
  assert.match(orders, /availability_mode_snapshot/);
  assert.match(orders, /indent_deadline_days_snapshot/);
  assert.match(orders, /customer_input_snapshot/);
  assert.match(orders, /is_account_snapshot/);
  assert.match(orders, /customerInputSnapshot/);
  assert.match(payment, /fulfillment_deadline_at=CASE/);
  assert.match(payment, /SELECT paid_at FROM orders WHERE id=\$1/);
  assert.match(payment, /indent_deadline_days_snapshot\*INTERVAL '1 day'/);
  assert.match(payment, /INTERVAL '1 hour'/);
  assert.match(orders, /FOR UPDATE SKIP LOCKED/);
  assert.match(delivery, /fulfillment_type === 'GAME_ACCOUNT_TRANSFER'/);
  assert.match(delivery, /OWNER_MANUAL_FULFILLMENT_REQUIRED/);
});test('legacy SKU mapping remains category-bound and preserves its availability', () => {
  const ownerRoute = readFileSync(new URL('../backend/routes/ownerV4.js', import.meta.url), 'utf8');
  assert.match(ownerRoute, /router\.put\('\/products\/:[^']+\/variant'/);
  for (const slug of ['mlbb-akun','free-fire-akun','roblox-akun','genshin-akun','roblox-blox-fruits','roblox-adopt-me','roblox-murder-mystery-2']) assert.ok(ownerRoute.includes("'" + slug + "'"));
  assert.match(ownerRoute, /LEGACY_CATEGORY_HAS_NO_V4_VARIANT/);
  assert.match(ownerRoute, /VARIANT_MAPPING_DOES_NOT_MATCH_LEGACY_PRODUCT/);
  assert.match(ownerRoute, /PRODUCT_VARIANT_ALREADY_ASSIGNED/);
  assert.doesNotMatch(ownerRoute, /status=CASE WHEN status='ACTIVE' THEN 'PAUSED' ELSE status END/);
  assert.match(ownerRoute, /V4_LEGACY_PRODUCT_VARIANT_MAPPED/);
  assert.match(ownerRoute, /COALESCE\([\s\S]*p\.stock_source_reference[\s\S]*i\.source_reference/);
});test('legacy multi-step question, inventory and publish endpoints are disabled', () => {
  const ownerRoute = readFileSync(new URL('../backend/routes/ownerV4.js', import.meta.url), 'utf8');
  assert.match(ownerRoute, /router\.get\('\/products\/:[^']+\/questions'.*USE_SINGLE_PRODUCT_FORM/);
  assert.match(ownerRoute, /router\.put\('\/products\/:[^']+\/questions'.*USE_SINGLE_PRODUCT_FORM/);
  assert.match(ownerRoute, /router\.post\('\/products\/:[^']+\/inventory'.*USE_SINGLE_PRODUCT_FORM/);
  assert.match(ownerRoute, /router\.post\('\/products\/:[^']+\/publish'.*USE_SINGLE_PRODUCT_FORM/);
  assert.doesNotMatch(ownerRoute, /encryptSecretPayload|vault_core_secret_payloads|readJokiCustomerAccess/);
});
test('active stylesheets have unique selectors within each cascade context', () => {
  const files = [
    '../frontend/src/app/globals.css',
    '../frontend/src/app/mobile-app.css',
    '../frontend/src/app/catalog/page.css',
    '../frontend/src/app/admin/v4/page.css',
    '../frontend/public/miniapp/app.css'
  ];
  const normalizeContext = (name, params) => {
    const value = String(params || '').trim();
    if (['media','supports','container','document'].includes(name)) {
      return '@' + name + ' ' + value.replace(/\s+/g, ' ').replace(/\s*([():,])\s*/g, '$1').toLowerCase();
    }
    return '@' + name + ' ' + value.replace(/\s+/g, ' ');
  };
  for (const file of files) {
    const css = readFileSync(new URL(file, import.meta.url), 'utf8');
    const root = postcss.parse(css, { from: file });
    const seen = new Set();
    const duplicates = [];
    const visit = (container, context = 'GLOBAL') => {
      container.each((node) => {
        if (node.type === 'atrule') {
          visit(node, context + ' ' + normalizeContext(node.name.toLowerCase(), node.params));
          return;
        }
        if (node.type !== 'rule') return;
        for (const selector of postcss.list.comma(node.selector).map((value) => value.trim())) {
          const key = context + '\\u0000' + selector;
          if (seen.has(key)) duplicates.push({ context, selector });
          seen.add(key);
        }
      });
    };
    visit(root);
    assert.deepEqual(duplicates, [], file + ' still contains repeated selectors in one cascade context');
  }
  const miniAppStyles = readFileSync(new URL('../frontend/public/miniapp/app.css', import.meta.url), 'utf8');
  assert.ok(miniAppStyles.includes('--green:#a8f06a'));
  assert.ok(miniAppStyles.includes('--gold:#f2c45a'));
  assert.ok(miniAppStyles.includes('.cta{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:46px;padding:12px 14px;border:1px solid rgba(211,255,122,.82)'));
  assert.ok(miniAppStyles.includes('.nav a.on{background:rgba(163,245,43,.12);color:var(--green)'));
  assert.ok(miniAppStyles.includes('.nav a.on .ic{background:linear-gradient(180deg,#d8ff8b,#a3e635)'));
  assert.ok(miniAppStyles.includes('.detail-price{margin:10px 0 13px;color:var(--green)'));
  assert.ok(miniAppStyles.includes('.filters button.on{border-color:rgba(163,245,43,.7);background:rgba(163,245,43,.13);color:var(--green)'));
});


test('clean /miniapp route and Telegram bot still open the canonical static Mini App entry', () => {
  const entry = readFileSync(new URL('../frontend/src/app/miniapp/page.jsx', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../frontend/src/app/page.jsx', import.meta.url), 'utf8');
  const webhook = readFileSync(new URL('../backend/routes/telegramWebhook.js', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../wrangler.api.jsonc', import.meta.url), 'utf8');
  assert.ok(entry.includes("redirect('/miniapp/index.html')"));
  assert.ok(home.includes("VaultCoreHomePage"));
  assert.ok(home.includes("return <VaultCoreHomePage />"));
  assert.ok(webhook.includes("https://vaultcore.biz.id/miniapp/index.html"));
  assert.ok(config.includes('"TELEGRAM_MINI_APP_URL": "https://vaultcore.biz.id/miniapp/index.html"'));
});

test('shared storefront chrome hides the footer on Home, Owner and customer account pages while preserving bottom navigation', () => {
  const styles = readFileSync(new URL('../frontend/src/app/globals.css', import.meta.url), 'utf8');
  const navigation = readFileSync(new URL('../frontend/src/components/store-navigation.jsx', import.meta.url), 'utf8');
  for (const selector of ['.dashboard-topbar{','.dashboard-brand{','.dashboard-header-label{','.dashboard-header-actions{','.dashboard-search{']) {
    assert.ok(styles.includes(selector), 'Missing shared header style: ' + selector);
  }
  assert.ok(styles.includes('@media(max-width:380px){'));
  assert.ok(navigation.includes("const isOwnerPage = pathname.startsWith('/admin');"));
  assert.ok(navigation.includes("const isAccountPage = pathname === '/account' || pathname.startsWith('/account/');"));
  assert.ok(navigation.includes("const isCatalogPage = pathname.startsWith('/catalog');"));
  assert.ok(navigation.includes("const isOrdersPage = pathname.startsWith('/orders');"));
  assert.ok(navigation.includes("const isHomePage = pathname === '/';"));
  assert.ok(navigation.includes("{!isHomePage && !isOwnerPage && !isAccountPage && !isCatalogPage && !isOrdersPage && !isFavoritesPage && <StoreFooter/>}"));
  assert.ok(navigation.includes("pathname.startsWith('/orders')"));
  assert.ok(navigation.includes('<StoreBottomNav active={active}/>'));
});

test('mobile shell reserves fixed navigation space once instead of stacking oversized page padding', () => {
  const mobile = readFileSync(new URL('../frontend/src/app/mobile-app.css', import.meta.url), 'utf8');
  const owner = readFileSync(new URL('../frontend/src/app/admin/v4/page.css', import.meta.url), 'utf8');
  const global = readFileSync(new URL('../frontend/src/app/globals.css', import.meta.url), 'utf8');
  assert.ok(mobile.includes('padding-bottom:calc(92px + env(safe-area-inset-bottom,0px))'));
  assert.ok(mobile.includes('.vc4-main{padding:35px 16px 0}'));
  assert.equal(mobile.includes('.vc-mobile-app .vco-shell{padding-bottom:'), false);
  assert.ok(owner.includes('min-height:100vh;padding:0 0 28px;'));
  assert.ok(global.includes('padding-bottom:calc(28px + env(safe-area-inset-bottom,0px))'));
});

test('Joki order form accepts safe product-specific identity fields without requesting credentials', () => {
  const mini = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const web = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const controller = readFileSync(new URL('../backend/controllers/secretController.js', import.meta.url), 'utf8');
  const routes = readFileSync(new URL('../backend/routes/orders.js', import.meta.url), 'utf8');
  const order = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');
  assert.ok(mini.includes('data-customer-input="1"'));
  assert.ok(mini.includes('customer_input_fields'));
  assert.ok(mini.includes('customerInput'));
  assert.doesNotMatch(mini,/type="password"|joki-password|joki-login|submit-joki-access|customer-access/);
  assert.ok(web.includes('vc4-customer-inputs'));
  assert.ok(web.includes('customer_input_fields'));
  assert.ok(web.includes('customerInput:customerInput||{}'));
  assert.doesNotMatch(web,/type="password"|accessForm\\.password|customer-access/);
  assert.ok(order.includes('customer_input_snapshot'));
  assert.ok(controller.includes('JOKI_CUSTOMER_INPUT_NOT_AVAILABLE'));
  assert.doesNotMatch(controller,/encryptSecretPayload/);
  assert.ok(routes.includes("router.post('/:orderNumber/customer-access', submitJokiCustomerAccess)"));
});


test('Home product cards preserve the selected SKU and use canonical catalogue availability', () => {
  const home = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const shared = readFileSync(new URL('../frontend/src/lib/catalog-products.js', import.meta.url), 'utf8');
  assert.match(home, /getCatalogProductStatus\(product\)/);
  assert.match(home, /statusLabel = status === 'READY' \? 'READY' : isIndent \? 'INDEN' : 'HABIS'/);
  assert.match(home, /catalogHref\(\{game:product\.game_code,group:product\.group \|\| 'Akun',product:product\.id\}\)/);
  assert.match(home, /visibleProducts\.map\(\(product\) => <ProductCard/);
  assert.match(catalog, /params\.get\('product'\)/);
  assert.match(catalog, /setSelected\(\{variant_id:Number\(product\.variant_id\),product\}\)/);
  assert.match(catalog, /getCatalogProductStatus\(product\)/);
  assert.match(shared, /return isWebsiteSellable\(product\)\s*\? 'READY' : 'HABIS'/);
});


test('Legacy Joki credential endpoint remains closed while safe customer fields are enabled', async () => {
  let statusCode = 0;
  let body = null;
  const response = {
    status(code) { statusCode = code; return this; },
    json(value) { body = value; return this; }
  };
  await submitJokiCustomerAccess({body:{login:'example',password:'not-a-real-password'}},response);
  assert.equal(statusCode,410);
  assert.equal(body?.error,'JOKI_CUSTOMER_INPUT_NOT_AVAILABLE');

  const web = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const mini = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(web, /accessForm\.password|type="password".*Kata sandi|customer-access/);
  assert.doesNotMatch(mini, /joki-password|joki-login|submit-joki-access|customer-access/);
  assert.match(web, /customer_input_fields/);
  assert.match(mini, /customer_input_fields/);
  assert.match(web, /vc4-customer-inputs/);
  assert.match(mini, /data-customer-input/);
});


test('website uses the V4 controller hero while Mini App retains its animated promo background', () => {
  const golden = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  const webHome = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const mini = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const premium = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../frontend/public/miniapp/sw.js', import.meta.url), 'utf8');
  assert.ok(webHome.includes('vc-home-hero-carousel'));
  assert.ok(webHome.includes('vc-home-hero-background'));
  assert.ok(webHome.includes('HOME_PROMO_SLIDES'));
  assert.ok(webHome.includes('aria-roledescription="carousel"'));
  assert.ok(webHome.includes('/hero-vaultcore-controller.svg'));
  assert.ok(premium.includes('VAULT CORE V4 — APPROVED FINAL REFERENCE LAYOUT'));
  assert.doesNotMatch(webHome, /vc-home-promo-visual|hero-vaultcore\.jpg|<picture/);
  assert.ok(mini.includes('vc-miniapp-home-hero'));
  assert.ok(mini.includes('homePromoMarkup()'));
  assert.ok(mini.includes('data-home-promo-slide'));
  assert.ok(mini.includes('data-home-promo-panel'));
  assert.doesNotMatch(mini, /vc-miniapp-promo-visual|hero-vaultcore\.jpg|<picture/);
  assert.ok(premium.includes('--vc-green:#a8f06a'));
  assert.ok(premium.includes('.home-promo.promo-board{'));
  assert.ok(premium.includes('.home-v3 .vc-home-hero-background'));
  assert.ok(premium.includes("url('/assets/02-hero/hero-vaultcore-loop.webp')"));
  assert.ok(golden.includes('--green:#b7ff35'));
  assert.ok(golden.includes('.home-promo.promo-board'));
  assert.ok(golden.includes('.admin-shell'));
  assert.ok(golden.includes('.vco-shell'));
  assert.ok(sw.includes("'/vault-core-premium.css'"));
  assert.doesNotMatch(sw, /golden-theme\.css/);
  assert.ok(sw.includes("'/assets/02-hero/hero-vaultcore-loop.webp'"));
  assert.doesNotMatch(sw, /hero-vaultcore\.jpg/);
  assert.ok(sw.includes('vault-core-miniapp-v23'));
  assert.doesNotMatch(webHome + mini, /Diskon hingga|Diskon 50%|harga coret/);
});

test('Home hero uses the compact V4 controller artwork and a fixed-height copy carousel', () => {
  const home = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const theme = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../frontend/src/app/layout.jsx', import.meta.url), 'utf8');
  assert.match(home, /className="home-promo promo-board vc-home-hero-carousel home-v4-hero"/);
  assert.match(home, /className="vc-home-hero-background"/);
  assert.ok(home.includes('src="/hero-vaultcore-controller.svg"'));
  assert.ok(home.includes('HOME_PROMO_SLIDES'));
  assert.ok(home.includes('setActivePromoSlide'));
  assert.ok(home.includes('aria-label="Pilih slide promosi"'));
  assert.doesNotMatch(home, /vc-home-promo-visual|hero-vaultcore\.jpg|<picture/);
  assert.ok(theme.includes('VAULT CORE V4 — APPROVED FINAL REFERENCE LAYOUT'));
  assert.match(theme, /\.home-v4 \.home-promo\.vc-home-hero-carousel\s*\{[^}]*height:150px!important/);
  assert.match(theme, /\.home-v4 \.vc-home-hero-background/);
  assert.ok(layout.includes('href="/vault-core-premium.css?v=20261220-profile-auth-clean-layout"'));
  assert.doesNotMatch(layout, /golden-theme\.css/);
});

test('Telegram Mini App loads the V4 text carousel and design layer without legacy green shell styles', () => {
  const html = readFileSync(new URL('../frontend/public/miniapp/index.html', import.meta.url), 'utf8');
  const mini = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const theme = readFileSync(new URL('../frontend/public/miniapp/vault-core-miniapp-v4.css', import.meta.url), 'utf8');
  const appStyles = readFileSync(new URL('../frontend/public/miniapp/app.css', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../frontend/public/miniapp/sw.js', import.meta.url), 'utf8');
  assert.ok(html.includes('href="/vault-core-premium.css"'));
  assert.doesNotMatch(html, /golden-theme\.css/);
  assert.ok(html.includes('content="#0B0B0F"'));
  assert.ok(html.includes('<div id="app" class="vc-mobile-app">'));
  assert.ok(html.includes('app.js?v=23'));
  assert.ok(html.includes('vault-core-miniapp-v4.css?v=20261216-v4'));
  assert.ok(mini.includes('vc-miniapp-home-hero'));
  assert.ok(mini.includes('HOME_PROMO_SLIDES'));
  assert.ok(mini.includes('data-home-promo-panel'));
  assert.ok(mini.includes('handleHomePromoTouchStart'));
  assert.doesNotMatch(mini, /vc-miniapp-promo-visual|hero-vaultcore\.jpg|<picture/);
  assert.ok(theme.includes('#0B0B0F'));
  assert.ok(theme.includes('#7C3AED'));
  assert.ok(theme.includes('.vc-miniapp-home-controls'));
  assert.match(theme, /\.vc-miniapp-home-hero\s*\{[^}]*height:150px!important/);
  assert.match(appStyles, /-webkit-line-clamp:2/);
  assert.ok(theme.includes("url('/hero-vaultcore-controller.svg')"));
  assert.ok(theme.includes('.vc-miniapp-home-dots'));
  assert.ok(theme.includes('--vc4-lime:#A3F52B'));
  assert.ok(sw.includes("vault-core-miniapp-v23"));
  assert.ok(sw.includes("'/assets/02-hero/hero-vaultcore-loop.webp'"));
  assert.doesNotMatch(sw, /hero-vaultcore\.jpg/);
});

test('Customer website Profile uses Google-only authentication without changing Mini App identity', () => {
  const customerRoute=readFileSync(new URL('../backend/routes/customerAuth.js',import.meta.url),'utf8');
  const migration=readFileSync(new URL('../database/migrations/033_customer_password_and_optional_telegram.sql',import.meta.url),'utf8');
  const session=readFileSync(new URL('../backend/middleware/customerSession.js',import.meta.url),'utf8');
  const telegramAuth=readFileSync(new URL('../backend/middleware/telegramAuth.js',import.meta.url),'utf8');
  const account=readFileSync(new URL('../frontend/src/app/account/page.jsx',import.meta.url),'utf8');
  const websiteOrders=readFileSync(new URL('../backend/routes/websiteOrders.js',import.meta.url),'utf8');
  const app=readFileSync(new URL('../backend/app.js',import.meta.url),'utf8');
  assert.match(customerRoute,/router\.post\('\/register'/);
  assert.match(customerRoute,/router\.post\('\/login'/);
  const passwordHash=readFileSync(new URL('../backend/utils/customerPassword.js',import.meta.url),'utf8');
  const bcryptMigration=readFileSync(new URL('../database/migrations/035_customer_password_hash_bcrypt.sql',import.meta.url),'utf8');
  assert.ok(customerRoute.includes("import { hashCustomerSecret, verifyCustomerSecret, createCustomerPasswordService } from '../utils/customerPassword.js'"));
  assert.match(passwordHash,/gen_salt\('bf',\s*\$2::integer\)/);
  assert.match(passwordHash,/digest\('VAULT_CORE_PASSWORD_V1:/);
  assert.match(bcryptMigration,/CREATE EXTENSION IF NOT EXISTS pgcrypto/i);
  assert.match(customerRoute,/router\.get\('\/oidc\/start'/);
  assert.match(customerRoute,/linkingId/);
  assert.match(customerRoute,/async function linkTelegramCustomer/);
  assert.ok(customerRoute.includes('UPDATE orders SET customer_id=$2 WHERE customer_id=$1'));
  assert.ok(customerRoute.includes('UPDATE order_warranty_claims SET customer_id=$2 WHERE customer_id=$1'));
  assert.ok(customerRoute.includes('UPDATE vault_core_secret_payloads SET customer_id=$2 WHERE customer_id=$1'));
  assert.ok(customerRoute.includes('DELETE FROM customers WHERE id=$1'));
  assert.match(migration,/ALTER COLUMN telegram_user_id DROP NOT NULL/);
  assert.match(migration,/customers_login_username_unique/);
  assert.match(session,/customerId/);
  assert.match(telegramAuth,/validateTelegramInitData/);
  assert.match(telegramAuth,/WHERE id=\$1 LIMIT 1/);
  assert.match(app,/telegramUser\?\.id/);
  assert.match(app,/customerId: req\.customer\?\.id/);
  assert.match(account,/customer-profile-google-area/);
  assert.match(account,/Lanjutkan dengan Google/);
  assert.doesNotMatch(account,/customer-account-form|Login dengan Username|Buat Akun|Ulangi password|Lupa password|Lanjutkan dengan Telegram/);
  assert.ok(account.includes("setStatus(user?'signed-in':'signed-out')"));
  assert.ok(account.includes('googleConfigChecked'));
  assert.ok(account.includes('disabled={!googleConfigChecked||!googleEnabled||busy}'));
  assert.equal(account.split('const createTopup=async(event)=>{').length-1,1);
  assert.equal(account.split('<a className="customer-account-primary" href={destination}>').length-1,1);
  assert.equal(account.includes('customer-auth/oidc/start'),false);
  assert.doesNotMatch(account,/linkTelegramUrl|Hubungkan untuk memakai akun yang sama/);
  assert.doesNotMatch(account,/Informasi akun|Keamanan & akun terhubung|Aktivitas/);
  assert.doesNotMatch(account,/telegramLinked/);
  assert.doesNotMatch(websiteOrders,/TELEGRAM_LINK_REQUIRED|TELEGRAM_BOT_START_REQUIRED/);
  const miniApp=readFileSync(new URL('../frontend/public/miniapp/app.js',import.meta.url),'utf8');
  assert.match(miniApp,/validate|initData|x-telegram-init-data/);
});


test('password recovery remains backend-only after Google-only Profile authentication', () => {
  const route=readFileSync(new URL('../backend/routes/customerAuth.js',import.meta.url),'utf8');
  const migration=readFileSync(new URL('../database/migrations/034_customer_password_recovery.sql',import.meta.url),'utf8');
  const account=readFileSync(new URL('../frontend/src/app/account/page.jsx',import.meta.url),'utf8');
  assert.ok(route.includes("router.post('/forgot-password'"));
  assert.ok(route.includes("router.post('/recovery-code'"));
  assert.match(route,/password_recovery_hash/);
  assert.match(route,/generateRecoveryCode/);
  assert.ok(route.includes('passwordService.verify(recoveryCode,row.password_recovery_hash)'));
  assert.match(migration,/ADD COLUMN IF NOT EXISTS password_recovery_hash TEXT/);
  assert.doesNotMatch(account,/Lupa password|kode pemulihan|issuedRecoveryCode|copyRecoveryCode/);
});

test('QRIS and wallet website fulfillment do not send a required Telegram notification', () => {
  const delivery=readFileSync(new URL('../backend/services/deliveryService.js',import.meta.url),'utf8');
  assert.match(delivery,/\['DIPAYUK_QRIS','WALLET_BALANCE'\]\.includes\(order\.payment_provider\)/);
  assert.match(delivery,/WEBSITE_CUSTOMER_FULFILLMENT_REQUIRED/);
});


test('legacy customer registration rules remain backend-only', () => {
  const route=readFileSync(new URL('../backend/routes/customerAuth.js',import.meta.url),'utf8');
  const account=readFileSync(new URL('../frontend/src/app/account/page.jsx',import.meta.url),'utf8');
  assert.ok(route.includes('validRegistrationUsername(username)'));
  assert.ok(route.includes('{5,24}'));
  assert.ok(route.includes('function validPassword(value)'));
  assert.ok(route.includes('value.length>=6'));
  assert.match(route,/confirmPassword/);
  assert.match(route,/PASSWORD_CONFIRMATION_MISMATCH/);
  assert.doesNotMatch(account,/customer-account-form|Login dengan Username|Buat akun VAULT CORE|Ulangi password/);
});

test('customer password hashing uses PostgreSQL pgcrypto bcrypt and verifies legacy 100000-iteration hashes', async () => {
  const { createCustomerPasswordService } = await import('../backend/utils/customerPassword.js');
  const { hashPassword, verifyPassword, PASSWORD_HASH_ITERATIONS } = await import('../backend/utils/passwordHash.js');
  const expectedPassword = 'VaultCore-Test-Password-2026';
  const encoded = '$2a$12$' + '.'.repeat(53);
  const calls = [];
  const service = createCustomerPasswordService(async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes('gen_salt')) return { rows: [{ encoded }] };
    if (sql.includes('AS valid')) return { rows: [{ valid: values[0] === expectedPassword }] };
    throw new Error('Unexpected password hash query');
  });

  assert.equal(await service.hash(expectedPassword), encoded);
  assert.equal(await service.verify(expectedPassword, encoded), true);
  assert.equal(await service.verify('Different-Password-2026', encoded), false);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].values[0], expectedPassword);
  assert.equal(calls[0].values[1], 12);
  assert.match(calls[0].sql,/crypt/);
  assert.match(calls[0].sql,/digest/);

  assert.equal(PASSWORD_HASH_ITERATIONS, 100000);
  const legacyEncoded = await hashPassword('VaultCore-Legacy-Password-2026');
  assert.equal(await verifyPassword('VaultCore-Legacy-Password-2026', legacyEncoded), true);
  assert.equal(await verifyPassword('Wrong-Legacy-Password', legacyEncoded), false);
  assert.equal(await verifyPassword('VaultCore-Test-Password-2026', 'pbkdf2$310000$invalid$invalid'), false);
});


test('active catalogue products remain clickable while checkout respects channel price and live stock', () => {
  const catalogService = readFileSync(new URL('../backend/services/publicCatalogService.js', import.meta.url), 'utf8');
  const web = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const mini = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const order = readFileSync(new URL('../backend/controllers/orderController.js', import.meta.url), 'utf8');

  assert.equal(catalogService.includes('AND stock.available_stock>0'),false);
  assert.ok(catalogService.includes('is_website_purchaseable:Number.isSafeInteger(websitePrice) && websitePrice>0'));
  assert.ok(web.includes('className="vc4-product-tile-main" onClick={()=>setSelected'));
  assert.ok(web.includes('isWebsiteSellable(product)'));
  assert.ok(web.includes('Produk belum dapat di-checkout karena stok atau harga website belum tersedia'));
  assert.ok(web.includes("fetch(API + '/api/website/orders'"));
  assert.ok(order.includes("paymentMode === 'DIPAYUK_QRIS'"));
  assert.ok(order.includes('Number(product.sale_price_idr)'));

  assert.ok(mini.includes('function paintCatalogProducts()'));
  assert.ok(mini.includes('const products = productsOf(variant);'));
  assert.ok(mini.includes("data-go=\"' + APP_ROUTES.product(product.id) + '\""));
  assert.ok(mini.includes("(isBuyable(product) ? '' : 'disabled')"));
  assert.ok(mini.includes("api('/api/orders'"));
});


test('Home removes redundant Semua/Akun/Joki shortcuts and keeps readable no-underline links', () => {
  const webHome = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const mini = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const theme = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  assert.doesNotMatch(webHome, /vc-home-quick-filters home-group-tabs/);
  assert.doesNotMatch(mini, /class="home-group-tabs"/);
  assert.match(mini, /class="store-group-tabs"/);
  assert.match(theme, /\.home-v3 a,[\s\S]*?text-decoration:none!important/);
  assert.match(theme, /\.home-v3 \.vc-home-game strong[\s\S]*?font-size:12px!important/);
});

 
test('VAULT CORE V4 final visual reference is implemented and backend-driven', () => {
  const design = readFileSync(new URL('../docs/VISUAL_DESIGN_SYSTEM_V4.md', import.meta.url), 'utf8');
  const premium = readFileSync(new URL('../frontend/public/vault-core-premium.css', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../frontend/src/app/VaultCoreHomePage.jsx', import.meta.url), 'utf8');
  const catalogProducts = readFileSync(new URL('../frontend/src/lib/catalog-products.js', import.meta.url), 'utf8');
  const catalog = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  const activity = readFileSync(new URL('../backend/routes/catalogV4.js', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../frontend/src/app/layout.jsx', import.meta.url), 'utf8');
  assert.ok(design.includes('APPROVED AND LOCKED'));
  for (const token of ['#0B0B0F','#16161E','#7C3AED','#A855F7','#A3F52B']) assert.ok(design.includes(token));
  assert.ok(premium.includes('VAULT CORE V4 — APPROVED FINAL REFERENCE LAYOUT'));
  assert.match(premium, /height:150px!important;min-height:150px!important;max-height:150px!important/);
  assert.ok(home.includes('/hero-vaultcore-controller.svg'));
  assert.ok(home.includes('/assets/03-categories/category-mlbb.png'));
  assert.ok(home.includes('flattenCatalogProducts(variants)'));
  assert.ok(home.includes('getCatalogProductStatus(product)'));
  assert.ok(catalog.includes('flattenCatalogProducts(variants)'));
  assert.ok(catalogProducts.includes('product?.is_available === true'));
  assert.ok(catalogProducts.includes('product?.is_website_purchaseable === true'));
  assert.ok(home.includes('CATALOG_GROUP_ORDER'));
  assert.ok(home.includes('home-v4-quick-filters'));
  assert.doesNotMatch(home, /recent-activity|home-v4-activity|Keunggulan VAULT CORE|home-v4-benefits/);
  assert.ok(!home.includes('label="Profil akun"'));
  assert.match(activity, /router\.get\('\/activity'/);
  assert.match(activity, /o\.status IN \('PAID','FULFILLING','FULFILLED'\)/);
  assert.match(activity, /LIMIT 3/);
  assert.doesNotMatch(activity, /JOIN customers|telegram_user_id|order_number|total_idr|total_xtr/);
  assert.match(layout, /vault-core-premium\.css\?v=20261220-profile-auth-clean-layout/);
  const accountPage = readFileSync(new URL('../frontend/src/app/account/page.jsx', import.meta.url), 'utf8');
  const accountGoogleIndex = accountPage.indexOf('className="customer-account-google"');
  const accountFormIndex = accountPage.indexOf('className="customer-account-form"');
  assert.ok(accountGoogleIndex >= 0 && accountFormIndex === -1,
    'Google sign-in must be the only signed-out authentication method on Profile.');
  assert.doesNotMatch(accountPage, /Login dengan Username|Buat akun VAULT CORE|Ulangi password|Lanjutkan dengan Telegram/);
  const storePage = readFileSync(new URL('../frontend/src/app/catalog/VaultCoreV4Page.jsx', import.meta.url), 'utf8');
  assert.match(storePage, /className="vc4-detail-back"/);
  assert.ok(premium.includes('.vc4-detail-header'));

  assert.match(premium, /\.home-v4 \.vc-home-hero-copy\s*\{[^}]*min-height:0!important;/);
  assert.match(premium, /\.home-v4 \.vc-home-hero-copy\s*\{[^}]*height:100%!important;/);
  assert.match(premium, /\.home-v4 \.vc-home-hero-copy h1\s*\{[^}]*font-size:16px!important;[^}]*line-height:1\.04!important;/);
  assert.match(premium, /\.vc-mobile-app \.vc4-main\s*\{[^}]*max-width:430px!important;/);
  assert.match(premium, /\.vc-mobile-app \.customer-account-primary\s*\{[^}]*background:#A3F52B!important;[^}]*color:#11150A!important;/);
  assert.match(layout, /vault-core-premium\.css\?v=20261220-profile-auth-clean-layout/);
  assert.ok(home.includes('Cek spesifikasi, stok, dan harga sebelum checkout.'));
  assert.match(premium, /\.vc-mobile-app \.vc4-detail-overlay\s*\{[^}]*align-items:stretch!important;[^}]*padding:0!important;/);
});

test('Home activity summary is strictly anonymized and limited to completed payment states', () => {
  const route = readFileSync(new URL('../backend/routes/catalogV4.js', import.meta.url), 'utf8');
  assert.match(route, /SELECT oi\.product_name_snapshot AS product_name/);
  assert.match(route, /COALESCE\(o\.paid_at,o\.created_at\) AS activity_at/);
  assert.match(route, /COALESCE\(p\.is_test,FALSE\)=FALSE/);
  assert.doesNotMatch(route, /SELECT[^;]*(?:customer_id|telegram_user_id|username|first_name|order_number|amount_idr|amount_xtr)/s);
});


test('Telegram Mini App uses the V4 visual shell, backend-driven Home activity, subtle stock dots and persistent My Orders', () => {
  const html = readFileSync(new URL('../frontend/public/miniapp/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../frontend/public/miniapp/app.js', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../frontend/public/miniapp/sw.js', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../frontend/public/miniapp/vault-core-miniapp-v4.css', import.meta.url), 'utf8');
  assert.ok(html.includes('content="#0B0B0F"'));
  assert.ok(html.includes('vault-core-miniapp-v4.css?v=20261216-v4'));
  assert.ok(html.includes('app.js?v=23'));
  assert.ok(app.includes("homeFilter:'READY'"));
  assert.ok(app.includes('data-home-filter='));
  assert.ok(app.includes("api('/api/catalog/v4/activity')"));
  assert.ok(app.includes('function paintHomeActivity()'));
  assert.ok(app.includes('homeActivity.slice(0,3)'));
  assert.ok(app.includes('function ordersHeader()'));
  assert.doesNotMatch(app.slice(app.indexOf('async function renderOrders()'),app.indexOf('function paintOrderRows()')), /headerPage\('Transaksi'\)|data-action=["']back/);
  assert.ok(sw.includes("const CACHE_NAME = 'vault-core-miniapp-v23'"));
  assert.ok(sw.includes("'/miniapp/vault-core-miniapp-v4.css?v=20261216-v4'"));
  assert.ok(sw.includes('SHELL_PATHS.has(url.pathname)'));
  assert.ok(sw.includes("'/miniapp/vault-core-miniapp-v4.css'"));
  for (const token of ['#0B0B0F','#16161E','#7C3AED','#A855F7','#A3F52B']) assert.ok(styles.includes(token));
  assert.match(styles, /grid-template-columns:\s*repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(styles, /\.product-availability-dot\s*\{/);
  assert.match(styles, /width:\s*6px/);
  assert.match(styles, /background:\s*transparent!important/);
  assert.match(styles, /#A3E645/);
  assert.match(styles, /#9CA9AF/);
});
