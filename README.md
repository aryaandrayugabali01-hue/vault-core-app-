# VAULT CORE

> **Lebih Yakin Bersama Vault Core**

Single-vendor Telegram Mini App store for transferable digital products, vouchers, codes, licenses, and supported service instructions.

## Source of truth

Read `PROJECT_CONTRACT.md` before changing product, payment, stock, or delivery behavior. Current baseline: **Project Contract v2.5 (CR-21)**. Section 41 defines website IDR pricing and dynamic Dipayuk QRIS. Section 38 continues to define the single mobile-first Owner product form and catalog save flow. Telegram Mini App remains on Telegram Stars (XTR), using the same customer, catalog, inventory, and order source.

## Project documents

- [Blueprint and Master Operation (MO)](docs/VAULT_CORE_BLUEPRINT_MASTER_OPERATION.md) — complete execution blueprint, operating procedures, QA, deployment, risk register, and go-live gates.
- [Project Contract](PROJECT_CONTRACT.md) — current project contract v2.5 CR-21; see Sections 41 and 43 for website QRIS, internal balance top up/checkout, and unchanged Mini App XTR checkout.
- [Deployment Status](DEPLOYMENT_STATUS.md) — infrastructure and production readiness record.
- [Production Deployment Runbook](PRODUCTION_DEPLOYMENT_RUNBOOK.md) — secrets, workflow, routing, and Telegram webhook procedure.

## Technology

- Frontend: Next.js App Router / React
- API: Node.js / Express
- Database: PostgreSQL (Neon)
- Bot: Telegram Bot API webhook
- Payments: dynamic Dipayuk QRIS (`IDR`) for website checkout and internal VAULT CORE IDR balance; top ups use verified Dipayuk QRIS. Official Telegram Stars invoice (`XTR`) remains mandatory inside Telegram Mini App
- Digital inventory: AES-256-GCM encrypted payloads

## Customer storefront — website and Telegram Mini App

- The public website root redirects to `/catalog`, which renders the existing Next.js/React customer catalog. `/account` provides Telegram OIDC customer sign-in, profile, and web logout.
- The Telegram bot continues to open the mobile-first static Mini App at `/miniapp/index.html`. Its native customer journey retains the approved 12-screen design, Telegram WebApp navigation, and native `initData` authentication.
- Website and Mini App are required to use the same `vault-core-api`, catalog, Neon `customers`, order, inventory, reservation, and fulfillment records. Website identity uses the signed HttpOnly Telegram OIDC customer cookie; Mini App identity uses server-validated Telegram `initData` and both map to the same `customers.telegram_user_id`.
- CR-19 establishes website pricing and dynamic Dipayuk QRIS in IDR. CR-21 adds a prepaid VAULT CORE balance for website checkout only; customers top up the balance using verified Dipayuk QRIS. Telegram Mini App remains on native Telegram Stars (XTR).
- Telegram Mini App orders continue through `POST /api/orders` and `GET /api/orders/mine`. Invoice creation and payment confirmation remain handled by the existing Telegram Stars (XTR) Bot API and webhook. The Mini App uses `Telegram.WebApp.openInvoice`; QRIS is not shown or accepted in this channel.
- Product, price, stock, purchase eligibility, and order status are sourced from the shared backend. Web price snapshots are IDR and Mini App price snapshots are XTR; no implicit FX conversion is permitted. Both channels must share customer identity and order/inventory source. No new customer database, payment provider, Worker, API, or standalone backend is allowed.

## Visual design and asset source of truth

The final approved customer-facing reference is **VAULT CORE V4**, locked on 15 December 2026 and documented in [Visual Design System V4](docs/VISUAL_DESIGN_SYSTEM_V4.md) and [CR-20](PROJECT_CONTRACT.md). V4 supersedes V3 for customer Home/Store/Detail composition.

- Palette: near-black #0B0B0F, charcoal #16161E, primary purple #7C3AED, violet #A855F7 and lime #A3F52B.
- Home header is two rows: brand/notification first, search below. There is no top Profile shortcut; Profile remains in the four-item bottom navigation.
- Home uses a compact fixed 150 px purple hero with controller artwork, four official game-category logos, backend-derived Ready/Inden/tier/Joki filters, two recommended product cards, a 2×2 Joki grid, anonymized recent paid-order activity, benefits and footer.
- Product filters and cards use backend data. Home website listing uses `is_website_purchaseable` and IDR `sale_price_idr`, and preserves valid INDEN listings with a displayed deadline. XTR eligibility is not a website purchase check.
- Store and Product Detail use the same V4 tokens and typography. Customer bottom navigation is Home → Favorit → My Orders → Profile; the catalogue remains reachable from Home and product links.
- Recent activity is a read-only summary of up to three paid/fulfilling/fulfilled non-test order items. It may show product, game, coarse status and date only; customer, order and payment identifiers/amounts are excluded.
- The website and Telegram Mini App share the existing backend catalog, stock, customer, order and fulfillment records. Do not invent stock, discounts, price strikes, ratings, sales counts or customer activity.
- Website checkout supports dynamic Dipayuk QRIS or VAULT CORE internal balance in IDR. Top ups use verified Dipayuk QRIS. Telegram Mini App checkout remains official Telegram Stars (XTR). No visual work changes payment validation, reservation, settlement, refund, authentication or fulfillment.

The authoritative brand/category asset package remains `frontend/VAULT_CORE_ASSET_LIBRARY_v1.0.zip` and is extracted into `frontend/public/assets/` by CI/production deployment. The controller artwork for the compact Home hero is `frontend/public/hero-vaultcore-controller.svg`. Product-specific `image_url` still takes precedence over game-category fallback artwork.

Owner/admin pages retain their separate operational design. Direct device screenshot comparison and customer transaction UAT are recorded independently from CI/deployment smoke checks.

## Connected database

- Provider: Neon
- Project: `VAULT CORE`
- Project ID: `soft-morning-26299268`
- Region: `aws-ap-southeast-1` (Singapore)
- PostgreSQL: 16
- Database: `vault_core`
- Default branch: `main`

The production database has migrations 001–016 registered. Migration 011 (CR-05) adds structured Owner rights reviews, append-only review events, source-bound inventory, and database guards. Migration 012 (CR-06) adds Owner-managed product image URL, customer terms, and fulfillment ETA fields. Migrations 013–016 maintain marketplace categories, product attributes, the Owner game catalog, and a product lifecycle without a PENDING_REVIEW status. All are applied to Neon production.

## Local setup

1. Install Node.js 20 or later and PostgreSQL-compatible access.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` from the Neon console.
3. Generate an encryption key: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
4. Set `APP_ENCRYPTION_KEY`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_WEBHOOK_SECRET`.
5. Run `npm install` from the repository root.
6. Run `npm run migrate` to register/apply the versioned SQL migrations.
7. Run `npm run dev:backend` and `npm run dev:frontend` in separate terminals.
8. Check `http://localhost:3000/health` and open `http://localhost:3001`.

## Bot webhook

Set `TELEGRAM_WEBHOOK_URL` to the public API route, then run `npm run setup:webhook`. Telegram bot updates are received at `/api/telegram/webhook`.

## Owner access

Owner authorization uses `owner_accounts` in the production Neon database as its sole source of truth. Protected Owner API routes accept a validated Telegram Mini App `initData` session or a signed, HttpOnly browser session created after Telegram authentication. Owner status is checked server-side on every protected request.

**Owner web login:** open `https://vaultcore.biz.id/admin` and choose **Masuk dengan Telegram**. Telegram OIDC verifies identity; the API checks the Telegram ID against active `owner_accounts` in Neon. The Owner cookie and customer cookie are separate and signed for their own purpose.

**Customer web login:** open `https://vaultcore.biz.id/account` and choose **Masuk dengan Telegram**. Customer OIDC uses the same Telegram bot Client ID/Secret, a separate callback, and a separate signed HttpOnly cookie. The verified Telegram ID is upserted into the existing `customers` table. Customer cookies authorize only customer routes; they never grant Owner access.

**Telegram Login setup:** in `@BotFather` → existing VAULT CORE bot → Login Widget, register Allowed Origin `https://vaultcore.biz.id` and both Redirect URIs:
- Owner: `https://api.vaultcore.biz.id/api/owner-auth/oidc/callback`
- Customer: `https://api.vaultcore.biz.id/api/customer-auth/oidc/callback`

Store the Client Secret in GitHub Actions as `TELEGRAM_OIDC_CLIENT_SECRET`. The public Client ID and both Redirect URIs are configured in `wrangler.api.jsonc`.

**Mini App login:** users continue to open VAULT CORE from the Telegram bot. Customer requests use Telegram `initData`; the same customer ID is resolved in Neon `customers`. Owner entry remains a separate permission check against `owner_accounts`.


## Operational rules

- A product is created as `DRAFT`. Only Owner may approve the structured CR-05 internal rights review and activate a commercial SKU. The approval must be current, complete, attested, and unexpired; a free-form `rights_review_reference` is not sufficient.
- Inventory payloads are encrypted before storage. Each commercial inventory unit is bound to the current Owner-approved rights review and a source/vendor or internal-origin reference. Supported payloads are redeem codes, voucher codes, license keys, gift codes, digital files, and service instructions.
- Each reserved inventory item stores its owning order ID. Release and delivery operations verify ownership; one inventory unit cannot be linked to multiple active deliveries.
- Each order can claim only one unique Telegram pre-checkout query ID. A valid successful-payment event is recorded once using the Telegram charge ID.
- Owner is the internal decision-maker for product detail, source records, approval, inventory, and fulfillment. Internal approval does not create third-party ownership/license or override publisher/platform terms or applicable law. Account takeover credentials, email/password bundles, session tokens, OTP seeds, recovery codes, or third-party account credentials remain unsupported as fulfillment assets.
- Public display stock is calculated from real sellable inventory. `display_stock_override` is a display cap and can never raise displayed stock above actual availability.
- Telegram digital goods/services are paid through official Telegram Stars invoices. No manual XTR wallet-address payment flow is implemented.
- **CR-19 supersedes the temporary static-QRIS website rule from CR-15:** the website creates a dynamic Dipayuk QRIS invoice in IDR and the backend verifies the signed webhook or provider status against invoice reference and amount. Telegram Mini App continues to use official Telegram Stars XTR. Screenshots and client claims never mark an order paid. No personal-account transfer, direct seller transfer, PayLater, third-party escrow, or manual XTR wallet payment is accepted. The VAULT CORE balance is an internal prepaid IDR ledger, not a third-party e-wallet; it can be topped up only through verified Dipayuk QRIS and used only for website checkout.
- For Telegram Stars orders, validated `successful_payment` is the only event that marks an order paid. For website QRIS, only the backend-verified Dipayuk invoice status or HMAC-signed `invoice.paid` webhook can mark the order paid; expired reservations that receive a late confirmed payment enter `REFUND_PENDING` and are never fulfilled from released stock.
- `/paysupport` provides a buyer-facing support path. Owner refund requests use Telegram's `refundStarPayment` method and are recorded in the transaction/order status.
- Payment audit snapshots retain payment identifiers and required order metadata only; buyer profile/chat fields are excluded.
- API endpoints have IP-based rate limits. The built-in store is process-local; use a shared store or edge-level controls before scaling to multiple API instances.
- Delivery claims record attempt count/time and failure reason. Definitive Telegram API rejection can be retried; stale or ambiguous send outcomes enter `REVIEW_REQUIRED` and must be reconciled by Owner before retry.
- Stars refunds use a two-phase `REFUND_PENDING` state. If Telegram reports an already-refunded charge, the service checks the Stars transaction ledger before finalizing the internal status.
- Sale price, cost, expenses, order snapshots, reports, refunds, and profit are recorded by payment currency. IDR website transactions and XTR Mini App transactions remain separate ledger totals unless an Owner-approved exchange-rate policy is later recorded.

- Four TEST-only fixtures are maintained separately from commercial SKUs. The current production snapshot contains four fixture inventory items; these are dummy test payloads, not sellable commercial inventory. Completing a fixture invoice charges 1 real Telegram Star if the Owner actually pays it.

## CR-05 structured rights workflow

- Owner Console records rights basis, publisher/platform, official terms URL, authorization reference where applicable, chain of title, transfer method, region, validity, notes, and Owner attestation.
- Reviewer identity and review time are set server-side. Review revisions and status transitions are retained in an append-only event history.
- Catalog, activation, inventory insertion, order creation, Telegram pre-checkout, and delivery recheck the current review and its expiry.
- Every commercial stock unit stores its source reference and the exact review ID that approved it. Expired or superseded review records block new sales and delivery.
- File uploads are not enabled because the existing Cloudflare account has R2 disabled. The workflow stores evidence URLs/document references. CR-06 product images use a validated public HTTPS URL or an existing local /assets/ path; binary image uploads are not enabled.

## Current implementation status

Latest production application source: `8876ea58a945d21b82b0ef00a3cae419d2f2b216`; CI run [45199182726](https://github.com/aryaandrayugabali01-hue/vault-core-app-/actions/runs/45199182726) and production deployment [45199182854](https://github.com/aryaandrayugabali01-hue/vault-core-app-/actions/runs/45199182854) completed SUCCESS.

Implemented and deployed: Telegram Mini App authentication, public catalog, Telegram Stars XTR invoice creation, stock reservation, pre-checkout validation, successful-payment verification and idempotency, encrypted digital inventory, Owner manual fulfillment queue, delivery recovery/reconciliation, two-phase Stars refund recovery, Owner product/inventory/order routes, expense/profit reporting, customer Mini App, and Owner Console. CR-05 review enforcement remains active across catalog, activation, inventory insertion, order creation, pre-checkout, and delivery.

Latest production data snapshot (23 November 2026, 14:57 UTC):

| Entity | Production state |
|---|---:|
| Commercial products | 16 |
| Commercial products ACTIVE | 16 |
| Current CR-05 Owner-attested APPROVED reviews | 16 |
| Available commercial manual-fulfillment slots | 16 (1 per SKU) |
| Reserved commercial slots | 0 |
| TEST-only inventory | 4 |
| Active marketplace categories | 17 |
| Modal (cost price) | 0 XTR per SKU |
| Orders | 1 CANCELLED (expired unpaid Owner test checkout) |
| Transactions | 0 |
| Deliveries | 1 REVOKED (expired unpaid checkout) |

All 16 commercial SKUs have a current Owner-attested review, one source-bound manual-fulfillment slot, and a positive XTR sale price. The review record cites Owner attestation reference `VC-OWNER-ATTESTATION-20261123-01`. Owner confirmed that source, distribution, and transfer requirements are met and retains supporting records. Those underlying documents were not uploaded to this task and were not independently reviewed; database status represents the Owner's internal approval, not independent legal verification or a publisher certificate.

Manual-fulfillment slots do not contain dummy redeem codes or customer credentials. After Telegram confirms payment, the customer receives a payment acknowledgement and the order enters `FULFILLING / REVIEW_REQUIRED`. Owner must deliver the actual product through the SKU's stated fulfillment method, then reconcile delivery as `DELIVERED` in Owner Console. Inventory is marked sold and the order fulfilled only after reconciliation. An undelivered order remains open for Owner action or refund.

Sale price is stored in XTR and modal is set to 0 XTR per Owner instruction. Reference conversion used for the 16 current prices: Rp375 per XTR, with each IDR price rounded up to a whole XTR. Aggregate reference price is Rp38,359,090 / 102,297 XTR. This is a pricing reference, not a guaranteed fixed cash-out rate; Telegram's store/provider pricing can vary by region and platform.

Telegram XTR invoice creation and pre-checkout protections are enabled in production. One unpaid checkout initiated from the Owner account for FF-001 was left pending without a pre-checkout query or payment transaction; after its 15-minute window expired, it was cancelled, its delivery was revoked, and its inventory reservation was released. Current production read-back shows 0 payment transactions and all 16 commercial stock slots available. Paid customer UAT, manual delivery UAT, refund acceptance, IDOR/admin authorization review, backup/restore, and production rate-limit review remain outstanding. A material product change or an expired rights review still requires Owner re-review before the next sale.

Production audit fixes deployed on 23 November 2026:
- Removed the stale Owner Console effect that referenced deleted form variables and could throw a runtime error.
- Added atomic expiry cleanup for unpaid orders after the existing 15-minute window. Cleanup now runs when the catalog, customer order history, Owner dashboard/product/order lists, or checkout is accessed; expired deliveries are revoked and their reservations are released.
- Removed the customer-facing “VAULT CORE Store” / Owner attribution block and all stock-count labels from product cards, product details, and cart rows.
- Customer specifications now omit internal cost, Owner-attestation, and XTR conversion metadata. The production attributes `xtr_conversion_reference_date` and `xtr_conversion_rate_idr_per_star` were deleted from all 16 commercial SKUs; XTR sale prices remain unchanged.
- Regression coverage includes Owner page stale references, reservation expiry, and customer metadata visibility.


## CR-19 — Official website IDR price and dynamic QRIS — 5 December 2026

- The official website price policy is fixed at **Rp375 per 1 XTR**. This is a consumer-price reference, not a live FX quote or Telegram developer payout rate.
- The fixed policy is stored in Neon table `currency_rate_policies`. Each product stores its official website amount in `products.sale_price_idr`; existing SKU values were backfilled from `sale_price_xtr × 375`. Customer-facing website prices and website orders use IDR snapshots.
- Website checkout creates a separate Dipayuk dynamic QRIS invoice using `GET /create`, `fee_by=merchant`, and `qr_type=qris`. QRIS status is checked through `GET /status`; the server also accepts the signed `invoice.paid` webhook.
- A Dipayuk payment is accepted only after the server verifies the webhook HMAC-SHA256 signature and matches invoice ID, order reference, and IDR amount. Browser claims or screenshots do not set an order to PAID.
- Website orders use `payment_provider='DIPAYUK_QRIS'`, `total_idr`, and IDR transaction amounts. Telegram orders continue to use `payment_provider='TELEGRAM_STARS'`, `total_xtr`, Telegram pre-checkout and `successful_payment`.
- QRIS invoice expiry is 10 minutes; its inventory reservation is released on expiry. Telegram Stars keeps its existing 15-minute pending window.
- The Dipayuk API key is server-only and must be stored as the API Worker secret `DIPAYUK_API_KEY`. Rotate keys shown in any screenshots before production activation.
- Feature implementation is staged on `feature/dipayuk-web-qris-idr`. CI, secret provisioning, merge, production deployment, and live QRIS settlement UAT remain release gates.
