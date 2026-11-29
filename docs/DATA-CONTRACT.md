# Data contract (v0.1, draft)

## 1. Content read from ruralgreece.gr (WordPress REST, read-only)

Verified on 2026-11-27 against the public REST API. Content is read by the engine's sync job and cached; the app never calls WordPress directly.

| Engine entity | WP endpoint | Key fields used |
|---|---|---|
| `Business` (member listing) | `GET /wp-json/wp/v2/business` | `id`, `slug`, `title`, `link`, `featured_media`, taxonomies `location`, `business-type`, `price_range`, `kitchen_type`, `post_tag`; `acf`: `title_en`, subtitle and intro/main text (EL/EN), services, tourist packages, `address`, `email`, `telephone`, `website_url`, `booking_url` (external link only), `banner_image`, `photo_gallery`, `youtube_video`, `open_on`, `latitude`, `longitude` |
| `Route` | `GET /wp-json/wp/v2/route` | `id`, `title`, `categories`, taxonomies `activity`, `difficulty`, `location`, `path_markers`; `acf`: EL/EN text, length, duration, difficulty, `banner_image`, `photo_gallery`, `latitude`, `longitude`, `map_kml` (KML track URL) |
| `Poi` | `GET /wp-json/wp/v2/pois` | `id`, `title`, taxonomies `poi-type`, `activity`, `location`, `period`, `museum-type`, `museum-theme`, `monument-type`, `monument-status`, `ecosystem-type`, `beach-type`, `protection-status`, `path_markers`; `acf`: EL/EN text, `address`, contact fields, opening hours, `banner_image`, `latitude`, `longitude` |
| `Term` | `GET /wp-json/wp/v2/{taxonomy}` | `id`, `name`, `slug`, `parent` (for `location`: region → regional unit → place) |
| `Media` | `GET /wp-json/wp/v2/media/{id}` | `source_url`, `media_details.sizes` |

Notes:
- `latitude`/`longitude` are ACF **strings**; the sync job parses them to numbers and rejects out-of-range values.
- Sync is incremental using `modified_gmt` (`?modified_after=`), plus a nightly full pass to catch deletions.
- Webhooks: a small plugin (`rve-sync`) on each site will POST `{type, id, action: upsert|delete}` to the engine on save/trash so changes appear within seconds.


### Exact ACF keys (checked against the live API on 2026-11-27)

Shared by all three types: `title_en`, `υπότιτλος_el`, `υπότιτλος_en`, `εισαγωγικό_κείμενο`, `εισαγωγικό_κείμενο_en`, `κεντρικό_κείμενο`, `κεντρικό_κείμενο_en`, `latitude`, `longitude` (strings), `map_kml`, `banner_image` (media id, or `""`), `map_img_url`, `photo_gallery` (media ids), `youtube_video`.

- **business:** `τύπος_επιχείρησης`, `open_on`, `address`, `email`, `telephone`, `website_url`, `booking_url`, `υπηρεσίες_επιχείρησης_el/_en`, `τουριστικά_πακέτα_el/_en`
- **route:** `μήκος_μονοπατιού`, `προτεινόμενη_περίοδος_el/_en`, `διάρκεια_el/_en`
- **pois:** `address`, `email`, `telephone`, `website_url`, `ωράριο_λειτουργίας_el/_en`

There is **no relationship field** between routes and businesses or POIs. "Nearby" is worked out by the engine from coordinates (default 10 km), plus the shared `location` and `post_tag` terms.

### Sync (implemented in `engine/src/wordpress/`)
- Incremental every 15 minutes (`modified_after`, stepping back one day to allow for WordPress's local time), and a full pass every night that also refreshes terms and marks removed posts as deleted.
- The `wordpress/rve-sync` plugin sends a signed `{type, id, action}` notice on save, unpublish or delete, and the engine fetches that one post.
- Each business becomes an engine `member` (`biz-<id>`), each POI with coordinates an engine `poi` (`poi-<id>`), and each route a `route` (`route-<id>`). Route stops for completion bonuses are set by ETAM in the admin API.

## 2. epaithros+

The members' platform (LMS, research, small services). Used for **member login**.

Decision (Chris, 2026-11-29): a business signs in to the member area with the **email of its epaithros+ account**, by the same 6-digit email code. The engine never sees epaithros+ passwords.

How an epaithros+ email reaches the engine:

- ETAM pastes the epaithros+ member list in the admin panel (Members → "Εισαγωγή μελών epaithros+"), or calls `POST /v1/admin/member-users/import` with `{ text | rows, apply }`. Columns: `email` (required), `title_el`, `title_en`, `related_user` (epaithros+ username) and `member_id`; any other column (such as a password) is ignored and never stored. The source today is the "epaithros network members" Google Sheet; a WordPress users export with `user_email`, `user_login` and `display_name` also works.
- Each row is matched to an engine member in this order: explicit `member_id`; the same email as the ruralgreece.gr business; the business name (EL or EN), ignoring case, accents, spaces and punctuation. Rows with no match or with more than one candidate are reported and not stored. `apply: false` previews.
- Matches go to `member_users` with `source = 'epaithros'` and the epaithros+ username. Re-importing is safe.

The ruralgreece.gr business email keeps working as a login too. A later step can read the list straight from epaithros+ (a small read-only REST endpoint there, like `rve-sync`) instead of the sheet; that needs a plugin on the live site.

## 3. Event envelope

All events, from any source, are normalised to:

```json
{
  "event_id": "01JDX8Y3T6M3S1N0Q8B7V2K4ZC",
  "type": "checkin.qr",
  "occurred_at": "2026-11-27T11:42:10Z",
  "received_at": "2026-11-27T11:42:12Z",
  "source": "app",
  "source_ref": "qr:biz-17789:v3",
  "visitor_id": "v_8f3c…",
  "member_ids": ["biz-17789"],
  "route_id": null,
  "poi_id": null,
  "package_id": null,
  "referral_id": null,
  "refers_to_event_id": null,
  "geo": { "lat": 37.5546, "lng": 22.0771, "accuracy_m": 18 },
  "verification": { "status": "verified", "checks": ["qr_signature", "time_window", "geo_distance"], "reason": null },
  "payload": {}
}
```

| Field | Rule |
|---|---|
| `event_id` | ULID, generated by the client (app or plugin). Same id re-sent → ignored (idempotent). |
| `type` | One of: `checkin.qr`, `checkin.geo`, `route.completed`, `referral.issued`, `referral.redeemed`, `partnership.created`, `wallet.redeemed`, `interaction.view`, `interaction.save`, `interaction.share`, `correction`, `cancellation` |
| `source` | `app`, `wp-ruralgreece`, `wp-epaithros`, `import`, `admin` |
| `visitor_id` | Pseudonymous engine id; never an email or phone number |
| `member_ids` | Engine member ids (`biz-<wp id>`); more than one for shared visits or packages |
| `refers_to_event_id` | Required for `correction`, `cancellation`, `referral.redeemed` |
| `verification.status` | `pending`, `verified`, `rejected` |

## 4. QR token

Each member or POI QR encodes `rve://c/<target>/<key_version>/<signature>`. The signature is an HMAC of the target and key version with a server secret, so codes can be rotated (bump `key_version`) without reprinting the others. The app sends the token; only the engine can verify it.

## 5. Rule output (ledger)

```
wallet_ledger(id, owner_type[visitor|member], owner_id, points, event_id, rule_version, reverses_id, created_at)
```

Balances are always `SUM(points)` over the ledger, never stored counters, so a recompute with a new rule version is possible and auditable.

## 6. Engine API (for the app)

Visitor calls use the visitor token, member calls (`/v1/member/*`) the member token. A member call may pass `member_id` when one email manages several businesses.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/auth/email/start`, `/v1/auth/email/verify`, `/v1/auth/refresh` | Visitor passwordless login (6-digit code) |
| `GET` | `/v1/catalog/{business,route,poi}` | Cached ruralgreece.gr content, `?lang=el\|en&q=&near=lat,lng&limit=` |
| `GET` | `/v1/catalog/item/{id}` | One item with gallery, contact, track and nearby places. Routes carry `track`: `{lines: [lat, lng][][], stops: {name, lat, lng}[]}`, parsed from `map_kml` (KML or KMZ) by the engine, simplified to about 8 m and at most 1,500 points, cached in `route_tracks`; `null` when the route has no usable KML |
| `GET` | `/v1/packages`, `/v1/me/progress/{id}` | Thematic packages and a visitor's progress |
| `POST` | `/v1/events` | Submit one or a batch of events (offline queue) |
| `GET` | `/v1/me/passport`, `/v1/me/wallet` | Verified experiences; balance and ledger |
| `GET` | `/v1/rewards` | Active rewards, `?member_id=&lang=` |
| `POST` | `/v1/me/redemptions` | Visitor asks to redeem; returns a 6-digit code for the member. The app shows it as a QR `rve://r/<code>` with the digits beneath as fallback |
| `GET` | `/v1/members/{id}/score` | Public Impact Score |
| `POST` | `/v1/member/auth/email/start`, `…/verify`, `…/refresh` | Member passwordless login |
| `GET` | `/v1/member/me`, `/v1/member/dashboard`, `/v1/member/qr` | Businesses for this login, dashboard, QR codes |
| `GET` `POST` | `/v1/member/referrals` | List / create referral codes |
| `GET` `POST` | `/v1/member/partnerships` | List / request partnerships |
| `POST` | `/v1/member/partnerships/{id}/confirm`, `…/decline` | The invited member answers |
| `GET` | `/v1/member/matches` | Matchmaking suggestions with reasons |
| `GET` | `/v1/member/rewards` | The member's own rewards, active or not |
| `PUT` | `/v1/member/rewards/{id}` | Create or edit a reward |
| `POST` | `/v1/member/redemptions/confirm` | Member confirms a visitor's code; points move only now |
| `GET` | `/v1/member/analytics` | `?days=` visits per day, returning visitors, referrals, points, "also visited" |
| `POST` | `/v1/webhooks/wordpress` | Signed change notice from the rve-sync plugin |
| various | `/v1/admin/*` | ETAM administration (used by the panel at `/admin`), `ADMIN_TOKEN` |

