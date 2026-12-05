/**
 * Schema migrations. Index + 1 is the schema version stored in
 * `PRAGMA user_version`. Never edit a released migration: append a new one,
 * so an existing phone upgrades without losing sales.
 *
 * Money columns are INTEGER ngwee. Timestamps are ISO strings so they sort
 * correctly as text. IDs are generated on the phone.
 */

export const migrations: string[] = [
  // v1 - the thirteen record types from section 10 of the scope sheet
  `
  CREATE TABLE owner (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    pin_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE staff (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    pin_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE shop (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('clothes', 'shoes', 'general', 'other')),
    town TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'ZMW' CHECK (currency = 'ZMW'),
    language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ny')),
    uses_barcodes INTEGER NOT NULL DEFAULT 0 CHECK (uses_barcodes IN (0, 1)),
    low_stock_default INTEGER NOT NULL DEFAULT 3,
    turnover_tax_registered INTEGER NOT NULL DEFAULT 0 CHECK (turnover_tax_registered IN (0, 1)),
    tpin TEXT,
    providers_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE product (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    category TEXT,
    photo_uri TEXT,
    default_buy_price INTEGER NOT NULL CHECK (default_buy_price >= 0),
    default_sell_price INTEGER NOT NULL CHECK (default_sell_price >= 0),
    discount_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE product_variant (
    id TEXT PRIMARY KEY NOT NULL,
    product_id TEXT NOT NULL REFERENCES product (id) ON DELETE CASCADE,
    size TEXT,
    colour TEXT,
    barcode TEXT,
    buy_price INTEGER NOT NULL CHECK (buy_price >= 0),
    sell_price INTEGER NOT NULL CHECK (sell_price >= 0),
    low_stock_level INTEGER NOT NULL DEFAULT 3,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- Barcodes must be unique across the shop, but a product without barcodes
  -- is allowed to have none at all, so the index is partial.
  CREATE UNIQUE INDEX idx_variant_barcode ON product_variant (barcode) WHERE barcode IS NOT NULL;
  CREATE INDEX idx_variant_product ON product_variant (product_id);

  CREATE TABLE stock_movement (
    id TEXT PRIMARY KEY NOT NULL,
    variant_id TEXT NOT NULL REFERENCES product_variant (id) ON DELETE RESTRICT,
    quantity_change INTEGER NOT NULL CHECK (quantity_change <> 0),
    reason TEXT NOT NULL CHECK (reason IN ('opening', 'restock', 'sale', 'void', 'correction')),
    note TEXT,
    sale_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX idx_movement_variant ON stock_movement (variant_id);
  CREATE INDEX idx_movement_sale ON stock_movement (sale_id);

  CREATE TABLE sale (
    id TEXT PRIMARY KEY NOT NULL,
    recorded_by TEXT NOT NULL,
    subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
    discount_total INTEGER NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
    total INTEGER NOT NULL CHECK (total >= 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
    void_reason TEXT,
    reconcile_status TEXT NOT NULL DEFAULT 'unresolved'
      CHECK (reconcile_status IN ('matched', 'sale_no_payment', 'payment_no_sale', 'unresolved')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX idx_sale_created ON sale (created_at);

  CREATE TABLE sale_line (
    id TEXT PRIMARY KEY NOT NULL,
    sale_id TEXT NOT NULL REFERENCES sale (id) ON DELETE RESTRICT,
    variant_id TEXT NOT NULL REFERENCES product_variant (id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    buy_price INTEGER NOT NULL CHECK (buy_price >= 0),
    list_price INTEGER NOT NULL CHECK (list_price >= 0),
    discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
    final_price INTEGER NOT NULL CHECK (final_price >= 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX idx_line_sale ON sale_line (sale_id);

  CREATE TABLE payment (
    id TEXT PRIMARY KEY NOT NULL,
    sale_id TEXT NOT NULL REFERENCES sale (id) ON DELETE RESTRICT,
    method TEXT NOT NULL CHECK (method IN ('cash', 'mobile_money')),
    provider TEXT CHECK (provider IN ('MTN', 'Airtel', 'Zamtel')),
    amount INTEGER NOT NULL CHECK (amount > 0),
    mobile_money_reference TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX idx_payment_sale ON payment (sale_id);

  CREATE TABLE mobile_money_txn (
    id TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('MTN', 'Airtel', 'Zamtel')),
    amount INTEGER NOT NULL CHECK (amount > 0),
    sender TEXT,
    reference TEXT,
    received_at TEXT NOT NULL,
    raw_message TEXT NOT NULL,
    parsed INTEGER NOT NULL DEFAULT 1 CHECK (parsed IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX idx_txn_reference ON mobile_money_txn (reference);

  CREATE TABLE reconciliation (
    id TEXT PRIMARY KEY NOT NULL,
    day TEXT NOT NULL UNIQUE,
    matched_count INTEGER NOT NULL DEFAULT 0,
    sale_no_payment_count INTEGER NOT NULL DEFAULT 0,
    payment_no_sale_count INTEGER NOT NULL DEFAULT 0,
    opening_float INTEGER NOT NULL DEFAULT 0,
    counted_cash INTEGER,
    expected_cash INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE tax_period (
    id TEXT PRIMARY KEY NOT NULL,
    starts_on TEXT NOT NULL,
    ends_on TEXT NOT NULL,
    turnover INTEGER NOT NULL DEFAULT 0,
    rate_used REAL NOT NULL,
    estimated_tax INTEGER NOT NULL DEFAULT 0,
    due_on TEXT NOT NULL,
    paid INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE tax_pot_entry (
    id TEXT PRIMARY KEY NOT NULL,
    amount INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('set_aside', 'top_up', 'paid')),
    period_id TEXT NOT NULL REFERENCES tax_period (id) ON DELETE RESTRICT,
    sale_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX idx_pot_period ON tax_pot_entry (period_id);

  CREATE TABLE sync_queue (
    id TEXT PRIMARY KEY NOT NULL,
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('create', 'update')),
    payload TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX idx_queue_created ON sync_queue (created_at);

  -- Quantity on hand is always derived, never a column somebody can overwrite.
  CREATE VIEW variant_stock AS
  SELECT
    v.id AS variant_id,
    COALESCE(SUM(m.quantity_change), 0) AS quantity
  FROM product_variant v
  LEFT JOIN stock_movement m ON m.variant_id = v.id
  GROUP BY v.id;
  `,

  // v2 - a received payment needs a state of its own: it can be matched to a
  // sale, still waiting, or dismissed by the owner as "not a sale".
  `
  ALTER TABLE mobile_money_txn ADD COLUMN status TEXT NOT NULL DEFAULT 'unmatched'
    CHECK (status IN ('unmatched', 'matched', 'ignored'));
  CREATE INDEX idx_txn_status ON mobile_money_txn (status);
  `,

  // v3 - the owner can confirm by hand that a mobile money payment arrived.
  // It lives on the payment so re-running the matcher cannot undo it.
  `
  ALTER TABLE payment ADD COLUMN confirmed_at TEXT;
  `,

  // v4 - onboarding creates the shop itself, so the app needs to know whether
  // the three setup screens were finished. A shop row exists from step 1; this
  // flag is what opens the tabs.
  `
  ALTER TABLE shop ADD COLUMN onboarding_completed INTEGER NOT NULL DEFAULT 0
    CHECK (onboarding_completed IN (0, 1));
  `,

  // v5 - a match is stored as a pair, so a later run that cannot see the
  // partner (it fell on the neighbouring day) does not undo it. A void releases
  // the pair, because only active sales count.
  `
  ALTER TABLE payment ADD COLUMN matched_txn_id TEXT REFERENCES mobile_money_txn (id);
  CREATE INDEX idx_payment_matched_txn ON payment (matched_txn_id);
  `,

  // v6 - a staff member's first sign-in on a phone is the one online moment
  // after the owner adds them. The flag remembers that the server check already
  // happened, so later sign-ins can work in airplane mode.
  `
  ALTER TABLE staff ADD COLUMN first_signed_in_at TEXT;
  `,

  // v7 - the owner's online identity is an email address. The local row keeps
  // it for account recovery and for welcoming the owner back, while the PIN
  // remains the offline unlock.
  `
  ALTER TABLE owner ADD COLUMN email TEXT;
  CREATE UNIQUE INDEX idx_owner_email ON owner (email) WHERE email IS NOT NULL;
  `,

  // v8 - the sync engine records why a queued change was rejected and keeps
  // the pull cursor plus the device id in one small key/value table.
  `
  ALTER TABLE sync_queue ADD COLUMN last_error TEXT;
  CREATE TABLE sync_meta (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,

  // v9 - what ZRA Smart Invoice returned for each sale StockSure sent on the
  // trader's behalf (receipt type S = sale, R = refund after a void). The
  // server writes these; the phone only stores them to show on the sale.
  `
  CREATE TABLE smart_invoice_receipt (
    id TEXT PRIMARY KEY NOT NULL,
    sale_id TEXT NOT NULL,
    receipt_type TEXT NOT NULL CHECK (receipt_type IN ('S', 'R')),
    invoice_no INTEGER NOT NULL,
    original_invoice_no INTEGER NOT NULL DEFAULT 0,
    result_code TEXT NOT NULL,
    result_message TEXT,
    receipt_no INTEGER,
    receipt_signature TEXT,
    internal_data TEXT,
    sdc_id TEXT,
    mrc_no TEXT,
    published_at TEXT,
    simulated INTEGER NOT NULL DEFAULT 1 CHECK (simulated IN (0, 1))
  );
  CREATE INDEX idx_smart_invoice_sale ON smart_invoice_receipt (sale_id);
  `,

  // v10 - the shop's trade profile (fashion, health & beauty, bar, ...). It
  // sets the catalogue vocabulary and defaults; the legacy `type` column stays
  // as its mirror for sync and USSD. No CHECK constraint, so adding a trade
  // later needs no migration. Existing shops are backfilled from `type`.
  `
  ALTER TABLE shop ADD COLUMN profile_id TEXT;

  UPDATE shop SET profile_id = CASE type
    WHEN 'clothes' THEN 'fashion'
    WHEN 'shoes'   THEN 'fashion'
    WHEN 'general' THEN 'general'
    ELSE 'general'
  END
  WHERE profile_id IS NULL;
  `,

  // v11 - fields some trades need. unit is how the item is counted (NULL on
  // older rows reads as 'piece'); sale_warning ('Rx only', '18+') is confirmed
  // before a sale. Expiry and batch sit on the variant, so each pack size can
  // carry its own.
  `
  ALTER TABLE product ADD COLUMN unit TEXT;
  ALTER TABLE product ADD COLUMN sale_warning TEXT;

  ALTER TABLE product_variant ADD COLUMN expiry_date TEXT;
  ALTER TABLE product_variant ADD COLUMN batch_no TEXT;
  `,

  // v12 - a variant's values for the shop profile's axes, as a JSON list of
  // {key, value} (e.g. pack = Crate, size = 330 ml). size and colour stay as
  // mirrors of the first two values for old payloads, USSD and the backend.
  // NULL on older rows: they read their attributes from size/colour instead.
  `
  ALTER TABLE product_variant ADD COLUMN attributes_json TEXT;
  `,

  // v13 - the change the owner keeps in the cash drawer, set in Settings. The
  // day's cash count adds it to the cash sales.
  `
  ALTER TABLE shop ADD COLUMN cash_float INTEGER NOT NULL DEFAULT 0;
  `,

  // v14 - money out and the day close. Expenses are paid in cash or by mobile
  // money (there is no bank). The owner's own takings are kept apart, because
  // they leave the drawer without being a shop cost. A day can be closed, and
  // what the owner decided about each unmatched item is kept with who and when.
  // created_by_name is stored because a staff phone knows a person by the
  // server's id and the owner's phone by its own, so a join alone can fail.
  `
  CREATE TABLE expense (
    id TEXT PRIMARY KEY NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('stock', 'rent', 'transport', 'wages', 'airtime', 'other')),
    amount INTEGER NOT NULL CHECK (amount > 0),
    paid_from TEXT NOT NULL CHECK (paid_from IN ('cash', 'mobile_money')),
    provider TEXT CHECK (provider IN ('MTN', 'Airtel', 'Zamtel')),
    note TEXT,
    spent_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by TEXT,
    reviewed_at TEXT,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_expense_spent ON expense (spent_at);
  CREATE INDEX idx_expense_status ON expense (status);

  CREATE TABLE money_movement (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('owner_drawing')),
    amount INTEGER NOT NULL CHECK (amount > 0),
    note TEXT,
    at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_money_movement_at ON money_movement (at);

  ALTER TABLE reconciliation ADD COLUMN status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'closed'));
  ALTER TABLE reconciliation ADD COLUMN closed_at TEXT;
  ALTER TABLE reconciliation ADD COLUMN closed_by TEXT;
  ALTER TABLE reconciliation ADD COLUMN counted_by TEXT;
  ALTER TABLE reconciliation ADD COLUMN tolerance INTEGER NOT NULL DEFAULT 0;

  CREATE TABLE reconciliation_item (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('sale_no_payment', 'payment_no_sale', 'needs_review')),
    ref_id TEXT NOT NULL,
    day TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'accepted')),
    reason TEXT,
    note TEXT,
    resolved_by TEXT,
    resolved_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_reconciliation_item_day ON reconciliation_item (day);
  `,

  // v15 - TaxMate chat, kept on this phone only (never in the sync queue).
  // owner_id has no foreign key: when the shop is saved online, rekeyOwner
  // moves the owner to the server's id and updates this column with the rest.
  `
  CREATE TABLE taxmate_conversation (
    id TEXT PRIMARY KEY NOT NULL,
    owner_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_taxmate_conversation_owner_updated
    ON taxmate_conversation(owner_id, updated_at DESC);

  CREATE TABLE taxmate_message (
    id TEXT PRIMARY KEY NOT NULL,
    conversation_id TEXT NOT NULL REFERENCES taxmate_conversation(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    context_json TEXT,
    suggestions_json TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_taxmate_message_conversation_created
    ON taxmate_message(conversation_id, created_at);
  `,

  // v16 - a payment to ZRA keeps the PRN it was paid against, so the pot's
  // history can show it. The server writes these entries; older ones stay empty.
  `
  ALTER TABLE tax_pot_entry ADD COLUMN reference TEXT;
  `,

  // v17 - the owner can remove a product. It is archived, never deleted: it
  // leaves the shelf, Sell and the stock counts, but sales, receipts and the
  // stock history still point at it.
  `
  ALTER TABLE product ADD COLUMN archived_at TEXT;
  `,
];
