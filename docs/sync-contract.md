# Sync contract (phone <-> backend)

Working draft for Tabo. The phone owns the data; the backend stores and validates
it. The phone never asks the server to price a sale or move stock.

## Envelope

`POST /api/v1/sync/push`

```json
{
  "deviceId": "dev_abc123",
  "batchId": "batch_01",
  "changes": [
    {
      "queueId": "q1_...",
      "entity": "sale",
      "entityId": "sale_...",
      "operation": "create",
      "payload": { "...": "row as stored on the phone" },
      "clientCreatedAt": "2026-11-17T09:15:00Z",
      "attempts": 0
    }
  ]
}
```

Response:

```json
{
  "accepted": ["q1_..."],
  "rejected": [{ "queueId": "q2_...", "reason": "sale_line.variant_id does not exist" }],
  "serverTime": "2026-11-17T09:16:02Z",
  "cursor": "c_000042"
}
```

`GET /api/v1/sync/pull?cursor=c_000042&limit=500` returns the same shape plus
`nextCursor`. A fresh phone pulls from `cursor=0`.

## Rules

- **IDs come from the phone.** The server upserts on the primary key, so a
  replayed batch is a no-op. Do not generate IDs server-side.
- **Stock is append-only.** `stock_movement` rows are inserted, never updated
  or deleted, so two phones cannot overwrite each other's counts.
- **Nothing is deleted.** Voiding a sale is an update to `status` plus new
  `stock_movement` rows. `shop`, `product` and `product_variant` updates are
  partial: the payload carries only the fields that changed (a restock sends
  the new `buyPrice`, `expiryDate` or `batchNo`), and every field it leaves out
  keeps its stored value.
- **Unknown fields are ignored**, so a newer phone can ship before the server
  knows a field.
- **Reject, do not repair.** A malformed record is returned in `rejected` with a
  reason; the phone keeps it queued and shows it as unsynced.
- **Server does not recompute money.** It validates shape and foreign keys, and
  stores what the phone calculated. The one exception is USSD (#25), which runs
  the same rules server-side.

## Tables

Money is an integer number of ngwee. Timestamps are ISO 8601 text.
Every table has `id`, `created_at`, `updated_at`.

| Table | Columns |
| --- | --- |
| `owner` | name, phone (unique), email (unique), password_hash, pin_hash |
| `staff` | name, phone (unique), pin_hash, role (`owner` \| `staff`) |
| `shop` | name, type (legacy: `clothes` \| `shoes` \| `general` \| `other`), profile_id, town, currency (`ZMW`), language (`en` \| `ny`), uses_barcodes (0/1), low_stock_default, turnover_tax_registered (0/1), tpin, providers_json, cash_float |
| `product` | name, category, photo_uri, default_buy_price, default_sell_price, discount_json, unit, sale_warning |
| `product_variant` | product_id, size, colour, attributes_json, barcode (unique when set), buy_price, sell_price, low_stock_level, expiry_date, batch_no |
| `stock_movement` | variant_id, quantity_change (never 0), reason (`opening` \| `restock` \| `sale` \| `void` \| `correction`), note, sale_id |
| `sale` | recorded_by, subtotal, discount_total, total, status (`active` \| `void`), void_reason, reconcile_status |
| `sale_line` | sale_id, variant_id, quantity, buy_price, list_price, discount, final_price |
| `payment` | sale_id, method (`cash` \| `mobile_money`), provider, amount, mobile_money_reference, confirmed_at, matched_txn_id |
| `mobile_money_txn` | provider, amount, sender, reference, received_at, raw_message, parsed (0/1) |
| `reconciliation` | day (unique), matched_count, sale_no_payment_count, payment_no_sale_count, opening_float, counted_cash, expected_cash, note, status (`open` \| `closed`), closed_at, closed_by, counted_by, tolerance |
| `expense` | category (`stock` \| `rent` \| `transport` \| `wages` \| `airtime` \| `other`), amount, paid_from (`cash` \| `mobile_money`), provider, note, spent_at, status (`pending` \| `approved` \| `rejected`), reviewed_by, reviewed_at, created_by, created_by_name |
| `money_movement` | kind (`owner_drawing`), amount, note, at, created_by |
| `reconciliation_item` | kind (`sale_no_payment` \| `payment_no_sale` \| `needs_review`), ref_id, day, status (`open` \| `resolved` \| `accepted`), reason, note, resolved_by, resolved_at |
| `tax_period` | starts_on, ends_on, turnover, rate_used, estimated_tax, due_on, paid (0/1) |
| `tax_pot_entry` | amount, kind (`set_aside` \| `top_up` \| `paid`), period_id, sale_id |
| `sync_queue` | entity, entity_id, operation, payload, attempts |

`sync_queue` is phone-only and is not part of the push payload's table set.

Shop profile and product fields (shop profiles, slices 1 and 2):

- `shop.profile_id` is the trade (`fashion`, `salaula`, `health_beauty`, `bar`,
  `grocery`, `electronics`, `general`; free text, so a new
  trade needs no migration). Optional: when it is missing, `clothes`/`shoes`
  read as `fashion` and anything else as `general`. `type` is still sent as
  the legacy mirror for USSD.
- `product.unit` is how the item is counted (`piece`, `bottle`, `strip`,
  `kg`...); empty reads as `piece`. `sale_warning` (`Rx only`, `18+`) is
  confirmed on the phone before a sale.
- `product_variant.expiry_date` is `YYYY-MM-DD` or null; an impossible date is
  rejected. `batch_no` is free text (60 characters).
- `product_variant.attributes_json` (sent by the phone as `attributes`) is the
  variant's values for the profile's axes, at most two
  `{"key": ..., "value": ...}` objects, e.g. `[{"key": "pack", "value": "Crate"},
  {"key": "size", "value": "330 ml"}]`. `size` and `colour` are still sent as
  mirrors of the first and second axis; when a payload leaves them out, the
  server fills them from the attributes. Malformed entries are dropped, not
  rejected. A payload without attributes keeps whatever is stored, and older
  rows read their values from `size`/`colour`.
- Payloads accept both camelCase (`profileId`, `saleWarning`,
  `expiryDate`, `batchNo`) and snake_case.

Cash counts and the day close:

- `reconciliation.id` is `rec_<shop id>_<day>`, so every phone's record for a
  day is the same row. The phone queues it when a count is saved, and when the
  day is closed or opened again. A staff phone sends `day`, `openingFloat`,
  `countedCash`, `note` and `countedBy`, and the server works out
  `expected_cash`; the owner's phone also sends `expectedCash`.
- Expected cash is the float, plus the day's cash sales, less expenses paid in
  cash (whatever their review) and owner drawings, all up to the count. It is
  **signed**: more can be recorded going out than came in.
- A close adds `status` (`closed`), `closedAt`, `closedBy`, `countedBy` and
  `tolerance`. Opening the day again sends `status` `open` with `closedAt` and
  `closedBy` as null. Only the owner's phone may send these.
- `updatedAt` on a counted row is **when the count was saved**. A close does not
  move it.
- A closed day is enforced on the phone. The server does not refuse a late row
  for it, so nothing sits stuck in a phone's queue; the receipt shows that
  something arrived after the count.
- A `shop` update may carry `cashFloat` (ngwee), the change kept in the cash
  drawer, stored on the phone as `shop.cash_float`. The server has no column
  for it: other phones receive it through the change log.

Money out and answered items (phone schema v14):

- `expense`, `money_movement` and `reconciliation_item` are sent as whole rows
  on every change, in camelCase.
- `createdBy`, `reviewedBy`, `closedBy`, `countedBy` and `resolvedBy` are the
  ids the phone knows people by. `createdByName` travels with an expense because
  a staff member's own phone and the owner's phone use different ids for them.
- Staff may only **create** an `expense`, with status `pending`. They may not
  change or review one, and may not send `money_movement` or
  `reconciliation_item`.
- A staff pull carries only that person's own expenses, and no
  `money_movement` or `reconciliation_item`.
- `reconciliation_item.id` is `ri_<refId>`, one row per sale payment or message,
  so a later answer replaces the earlier one.
- The server copies each **approved** expense into the web ledger as a manual,
  trader-reported expense, and removes the copy if it is no longer approved.
  Owner drawings are not copied: they are not a shop cost.
- Each `sale` (from the app or USSD) also gets an income line in the web ledger,
  voided when the sale is. It is trader-reported: the Trading Record is where a
  sale's evidence is judged. Sales synced before this are copied by migration
  `ledger/0004`.
- The web statement is cash in and cash out: stock bought is an expense there.
  The phone's "You kept" takes off the buy price of what was **sold** instead of
  stock purchases, so the two figures differ.
- Nothing here has a bank: `paidFrom` is `cash` or `mobile_money`.

## Derived, never synced

`variant_stock` is a view: `SUM(stock_movement.quantity_change)` per variant.
The server can build the same view; do not send a quantity column.

## Still missing

`tax_rules` is not in this contract. Today it is a bundled JSON file in
`mobile/src/data/fake.ts` (`taxRules`). It should become a versioned config
endpoint that the app pulls, not a synced record.
