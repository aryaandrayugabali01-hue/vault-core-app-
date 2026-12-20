# VAULT CORE V4 — Final Customer Visual System

**Status:** APPROVED AND LOCKED  
**Date:** 15 December 2026  
**Reference:** Owner-supplied image “Rancangan Visual Final”  
**Scope:** Website Home, Store, Product Detail, shared footer, and customer bottom navigation

## 1. Purpose

This document records the final customer-facing visual reference after the prior V3 deployment did not produce the expected layout on the live website. V4 supersedes V3 for customer Home/Store/Detail composition. The screenshot showing the old green/controller Home is not the accepted final layout.

## 2. Shared visual tokens

| Token | Value | Use |
|---|---|---|
| Page background | #0B0B0F | Main customer canvas |
| Card surface | #16161E | Product cards, panels, dialogs and footer |
| Raised surface | #1C1B25 | Secondary card surfaces |
| Primary purple | #7C3AED | Brand accents and hero depth |
| Violet | #A855F7 | Borders, icons, links and selected details |
| Lime | #A3F52B | Primary action and active filter/navigation |
| Main text | #F4F3FA | Headings and product names |
| Muted text | #A7A5B5 | Secondary copy and metadata |

Typography: Plus Jakarta Sans. Main page maximum width: 430 px. Product cards and category tiles use consistent 14–16 px radii. Purple border treatment is restrained; lime is reserved for primary actions and ready/selected states.

## 3. Home layout

Order of content:

1. Header row: VAULT CORE logo and notification action. The Profile shortcut is not displayed in the header; customer Profile remains in the bottom navigation, following the Owner’s earlier instruction.
2. Search row below the brand header, with the placeholder “Cari akun game…”.
3. Compact purple promotion panel with game-controller artwork, copy, CTA and carousel controls. The frame is fixed-height so copy changes cannot resize it. The current web frame is 150 px high.
4. Four official game-category tiles: MLBB, Free Fire, Roblox and Genshin Impact.
5. Dynamic product filters: Ready, Inden, Polos, Low, Mid, High, Sultan and Joki. A filter appears only when a matching website-listable product/variant exists. The filter matches live `variant_subtype` or product name for tier choices.
6. Two recommended product cards using the same image, label and price hierarchy as Store.
7. Joki category cards in a two-column grid, up to four game variants.
8. Three latest anonymized paid-order activity rows. The public summary may show product, game, coarse order state and date only. It must not return customer identity, order number, payment amount, or test transactions. With no eligible activity, show a truthful empty state.
9. VAULT CORE benefits.
10. Shared footer and fixed customer bottom navigation.

## 4. Product cards and data rules

- The Home and Store use the same two-column mobile product-card system.
- Product-specific `image_url` takes precedence over the official game-category artwork fallback.
- Product prices on the website come from `sale_price_idr` and are formatted as IDR. Website eligibility comes from `is_website_purchaseable`; Telegram XTR eligibility is not a substitute.
- READY and INDEN both require actual available inventory because the current checkout path reserves an inventory row for each order line. INDEN listings additionally require a positive `indent_deadline_days`; the deadline is shown before checkout and snapshotted on the order. INDEN products with no reservable stock are not shown as buyable.
- Status dots are small and quiet: READY in lime, INDEN in muted violet/gray.
- Product tier chips are derived from actual SKU subtype/name values. No tier filter is invented when no corresponding product exists.
- No fake stock counts, price discounts, price strikes, rating, sales counts, customer names or activity feed entries.

## 5. Store and Product Detail

Store keeps the shared visual tokens, four official game logos, horizontally navigable product-group filters, two-column product grid, and backend-derived price and status.

Product Detail is treated as a page-like mobile surface with a clear Back action, product gallery, title and category, actual availability, website IDR price, customer-visible specifications, description/terms, customer-specific input fields, and checkout action. Back returns the user to the current Store state. It is not a miniature dialog with an ambiguous close control.

Checkout behavior is unchanged: website order creation and dynamic Dipayuk QRIS remain backend controlled. Telegram Mini App continues to use official Telegram Stars (XTR).

## 6. Bottom navigation and footer

Customer bottom-navigation order is fixed:

1. Home
2. Store
3. My Orders
4. Profile

The dock uses a near-black/charcoal surface, violet outline and lime active item. It respects the device safe area and must not cover page content. The footer uses the same dark/purple tokens.

## 7. Protected application behavior

This is a presentation and public read-only activity-summary change.

- Existing catalog, customer, order, inventory, payment, reservation, settlement, refund and fulfillment tables remain the source of truth.
- No database migration or schema modification is required for V4.
- Website dynamic QRIS in IDR remains separate from Telegram Mini App Stars in XTR.
- Activity endpoint is read-only and returns up to three most recent paid/fulfilling/fulfilled non-test order-item summaries. It does not expose customer or payment identifiers/amounts.
- Do not modify payment/authentication routes, checkout calculations, stock reservation, or fulfillment as part of the visual system.

## 8. Acceptance checks

- [ ] Home HTML uses the two-row brand/search header and does not show Profile in the header.
- [ ] The compact purple hero and its controller artwork are loaded from the live Worker.
- [ ] The four official game-category logo assets load successfully.
- [ ] Only available, backend-supported filters are shown.
- [ ] Website product recommendations use website IDR eligibility and can show valid INDEN products.
- [ ] Joki cards are based on actual master variants and backend website-listable SKUs.
- [ ] Activity shows no more than three paid-order summaries and no personal or payment data.
- [ ] Store and Detail use the same dark/purple/lime system.
- [ ] Bottom navigation remains Home → Store → My Orders → Profile.
- [ ] CI verifies Home structure, V4 CSS marker, asset availability and public CSS cache-busting URL.
- [ ] Production smoke tests fetch the new Home HTML, stylesheet version and controller artwork from the public domain.

## 9. CR-22 — Simplified website Home ending (20 December 2026)

This Owner-approved change overrides the Home-only composition in Sections 2 and 6:

- The website Home content ends immediately after the Joki section.
- Do not render the Recent Activity section, VAULT CORE benefits section, or shared global footer on the root route (/).
- The removed footer includes the Info Produk / Status Pesanan trust strip, brand description, footer links, and copyright line.
- Keep the fixed customer bottom navigation unchanged: Home → Store → My Orders → Profile.
- Keep the shared footer on the other routes where StoreChrome already renders it. This is a route-scoped Home change, not a global footer deletion.
- Telegram Mini App Home and its activity feed remain unchanged. The shared read-only activity API remains available to the Mini App.
- Catalog, pricing, inventory, checkout, QRIS, wallet, orders, authentication, fulfillment, backend routes, and database are outside this change.

Acceptance: the website Home has no Recent Activity, benefits, or StoreFooter output; the customer bottom navigation remains visible; other routes retain their existing footer behavior; Telegram Mini App activity remains intact.


## 10. CR-23 — Customer Favorites navigation (20 December 2026)

- Replace customer bottom-nav Store with Favorit.
- Customer navigation order: Home → Favorit → My Orders → Profile.
- Favorites route is /favorites and reuses backend catalog product data.
- Product cards and detail view allow adding/removing favorites. IDs persist locally in browser storage under vaultcore.web.favoriteProducts.
- /catalog remains reachable; owner navigation and Telegram Mini App favorites remain unchanged.
- CI verifies route, navigation label and local persistence.
