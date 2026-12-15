# VAULT CORE V3 — Visual Design System

**Status:** APPROVED AND LOCKED  
**Effective date:** 15 December 2026  
**Reference:** Owner-approved visual reference image 4 in the 15 December 2026 review  
**Scope:** Customer Home, Store, Product Detail, shared footer, and customer bottom navigation

## 1. Design intent

VAULT CORE uses a premium dark gaming marketplace visual language. Home follows a compact promotional storefront layout, Store follows a clean product catalogue, and Product Detail presents the information required to make a purchase decision. The same visual rules apply across the website and Telegram Mini App where shared components are used.

This document records the approved visual reference. It does not change product policy, pricing, stock, order, payment, authorization, or fulfillment behavior.

## 2. Design tokens

| Token | Value | Use |
|---|---|---|
| Background | #0B0B0F | Main page and modal backdrop |
| Card / surface | #16161E | Product cards, panels, footer and detail surfaces |
| Raised surface | #1C1B25 | Secondary and elevated card layers |
| Primary purple | #7C3AED | Brand and primary decorative accent |
| Accent violet | #A855F7 | Borders, icons, links and focus accents |
| Lime highlight | #A3F52B | Primary action, selected navigation and positive availability |
| Main text | #F4F3FA | Headings and product names |
| Muted text | #A7A5B5 | Supporting copy and metadata |
| Purple border | rgba(168,85,247,.24) | Card and divider outlines |

Typography is Plus Jakarta Sans. Use clear heading hierarchy, readable supporting text, and no browser-default underlines on customer navigation links.

### Radius scale

Use 8, 12, 16, and 20 px according to component hierarchy. Product cards and larger panels use 16 px; hero and navigation use 20 px.

### Spacing scale

Use 4, 8, 12, 16, 24, and 32 px. Align component gaps and page insets to this scale.

## 3. Home

The page order is:

1. Shared header with brand, product search and order notification. Profile access remains in the bottom navigation.
2. Promotional hero carousel.
3. Four game categories: MLBB, Free Fire, Roblox, and Genshin.
4. Availability filters: Semua, Ready, and Inden.
5. Recommended game accounts.
6. Game-boosting services (Joki).
7. Order activity entry.
8. VAULT CORE benefits.
9. Shared footer.

The Home hero must remain exactly 226 px high. Its background uses the supplied animated WebP. Copy can change between slides but must remain clamped and must never resize the frame. The primary call-to-action uses lime with dark text. Carousel arrows and indicators use purple accents.

## 4. Product cards and availability

All Home and Store product cards share a consistent image area, border, radius, content spacing, title height, status position, and price hierarchy.

- Mobile grids use two columns.
- Seller-provided product photographs use object-fit: cover.
- Game-icon fallback artwork uses object-fit: contain.
- Product names are clamped to two lines to keep card heights aligned.
- READY uses a small lime status dot and text.
- INDEN uses a restrained violet status dot and text.
- Unavailable products retain the backend-provided availability state.
- Price and stock are displayed only from backend catalog fields. No display-only value may create a commercial price or availability claim.

Joki cards use the same surface, purple outline, typography, and status treatment.

## 5. Store

Store uses the shared header and customer navigation. Game selection appears as four consistent icon tiles. Product groups use horizontally scrollable filter chips. The product grid is two columns on mobile and uses the same card system as Home. The catalogue may show a product that is not currently purchasable when the backend allows detail visibility, but purchase actions remain governed by backend eligibility.

## 6. Product Detail

The detail surface follows this order where the corresponding backend fields exist:

1. Product artwork and gallery.
2. Game, product group, and product name.
3. Backend-driven availability.
4. Official website price.
5. Specifications and customer-visible attributes.
6. Description and relevant customer terms.
7. Purchase action.

The customer can inspect the detail and close it without losing the current Store context. The primary purchase action is lime. Modal surfaces use charcoal with restrained purple borders.

## 7. Footer and navigation

The customer bottom navigation remains in this exact order:

1. Home
2. Store
3. My Orders
4. Profile

The dock uses a near-black/charcoal surface and purple outline. The active item uses lime for the icon and label. It must respect device safe-area insets and must not cover page content.

The Home footer uses the same background, text, purple borders, brand lockup, and restrained vertical spacing. Existing links to Catalog, Categories, Buying Guide, Terms, and Refund Policy remain available.

## 8. Responsive and interaction rules

- Mobile is the primary target. The principal customer canvas is bounded to 430 px on narrow layouts.
- Maintain two-column product grids on mobile when card contents remain legible.
- Use horizontal scrolling for game and filter rows where necessary.
- Provide clear pressed/selected states for filter chips and bottom navigation.
- Keep focus/active states visible and preserve touch target sizes.
- Respect prefers-reduced-motion.
- Keep the hero height fixed for every carousel slide and every supported screen width.

## 9. Protected application behavior

This is a presentation-only standard.

- Product, price, stock, availability, customer-visible specification, order state, and image URL continue to come from the existing backend.
- Website checkout remains dynamic Dipayuk QRIS in IDR.
- Telegram Mini App checkout remains official Telegram Stars (XTR).
- Do not change API routes, database records, payment verification, authentication, stock reservation, order settlement, or fulfillment as part of visual work.
- Do not fabricate discounts, ratings, stock quantities, sales counts, or featured-product claims.
- The committed asset source frontend/VAULT_CORE_ASSET_LIBRARY_v1.0.zip remains authoritative for local brand and hero assets.

## 10. Acceptance checklist

- [ ] Home follows the approved section order and uses the locked tokens.
- [ ] Hero is 226 px at every carousel slide.
- [ ] Product and Joki cards use consistent proportions and typography.
- [ ] Ready/Inden filters use only backend-eligible product data.
- [ ] Store and Product Detail use the same purple/charcoal/lime system.
- [ ] The customer bottom navigation retains Home → Store → My Orders → Profile.
- [ ] Footer remains legible and does not collide with fixed navigation.
- [ ] No payment, stock, pricing, account, order, or backend behavior is altered.