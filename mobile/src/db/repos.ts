import type { SQLiteDatabase } from 'expo-sqlite';
import {
  addDaysIso,
  attributesKey,
  attributesOf,
  cleanAttributes,
  assertCan,
  can,
  cashFlow,
  cashPaidOut,
  cashStatus,
  EXPENSE_CATEGORIES,
  MAX_PRICE_NGWEE,
  RESOLVE_REASONS,
  resolutionEffect,
  type CashStatus,
  type ExpenseCategory,
  type ExpenseStatus,
  type PaidFrom,
  type Provider,
  type ReconcileItemKind,
  type ReconcileItemStatus,
  type ResolveReason,
  fitsSale,
  generateInStoreBarcode,
  isValidPhone,
  localDayBounds,
  matchPayments,
  needsOverride,
  newId,
  periodStatement,
  type PeriodStatement,
  PROFILE_BY_ID,
  profileForShop,
  variantLabel,
  normaliseBarcode,
  normalisePhone,
  nowIso,
  priceSale,
  reversalFor,
  stockState,
  taxPeriodForMonth,
  todayLocal,
  validatePayments,
  validateRestock,
  type InsightRows,
  type LineInput,
  type Ngwee,
  type PaymentInput,
  type ProductDiscount,
  type ProfileId,
  DEFAULT_UNIT,
  EXPIRY_WARN_DAYS,
  isValidIsoDate,
  type Role,
  type ShopType,
  type StockMovement,
  type StockState,
  type TaxRules,
  type VariantAttribute,
} from '@/core';

/** SQL fragment: nobody has answered the open item for this payment or message yet. */
const unanswered = (column: string) =>
  `NOT EXISTS (SELECT 1 FROM reconciliation_item ri WHERE ri.ref_id = ${column} AND ri.status <> 'open')`;

/** SQL fragment: column falls in [?, ?). julianday() copes with both Z and +02:00 stamps. */
const inRange = (column: string) =>
  `julianday(${column}) >= julianday(?) AND julianday(${column}) < julianday(?)`;

/**
 * Data access. Screens call these, never SQL directly. Everything that changes
 * money or stock runs in a transaction and writes a sync queue row, so the
 * outbox can replay it later.
 */

export interface VariantWithStock {
  id: string;
  /** The profile's axis values; older rows are read from size/colour. */
  attributes: VariantAttribute[];
  size?: string;
  colour?: string;
  barcode?: string;
  buyPrice: Ngwee;
  sellPrice: Ngwee;
  lowStockLevel: number;
  quantity: number;
  state: StockState;
  expiryDate?: string;
  batchNo?: string;
}

export interface ProductWithStock {
  id: string;
  name: string;
  category?: string;
  defaultBuyPrice: Ngwee;
  defaultSellPrice: Ngwee;
  discount?: ProductDiscount;
  /** 'piece' for products saved before units existed. */
  unit: string;
  saleWarning?: string;
  /** A photo saved on this phone (file URI); absent until the owner takes one. */
  photoUri?: string;
  stock: number;
  variants: VariantWithStock[];
}

interface ProductRow {
  id: string;
  name: string;
  category: string | null;
  defaultBuyPrice: number;
  defaultSellPrice: number;
  discountJson: string | null;
  unit: string | null;
  saleWarning: string | null;
  photoUri: string | null;
  variantId: string | null;
  size: string | null;
  colour: string | null;
  attributesJson: string | null;
  barcode: string | null;
  buyPrice: number | null;
  sellPrice: number | null;
  lowStockLevel: number | null;
  quantity: number | null;
  expiryDate: string | null;
  batchNo: string | null;
}

/** A bad discount on one product must not stop every product screen loading. */
function parseDiscount(json: string | null): ProductDiscount | undefined {
  if (!json) return undefined;
  try {
    return JSON.parse(json) as ProductDiscount;
  } catch {
    return undefined;
  }
}

export async function listProductsWithStock(db: SQLiteDatabase): Promise<ProductWithStock[]> {
  const rows = await db.getAllAsync<ProductRow>(
    `SELECT p.id, p.name, p.category,
            p.default_buy_price AS defaultBuyPrice,
            p.default_sell_price AS defaultSellPrice,
            p.discount_json AS discountJson,
            p.unit, p.sale_warning AS saleWarning, p.photo_uri AS photoUri,
            v.id AS variantId, v.size, v.colour, v.attributes_json AS attributesJson, v.barcode,
            v.buy_price AS buyPrice, v.sell_price AS sellPrice,
            v.low_stock_level AS lowStockLevel,
            v.expiry_date AS expiryDate, v.batch_no AS batchNo,
            COALESCE(s.quantity, 0) AS quantity
       FROM product p
       LEFT JOIN product_variant v ON v.product_id = p.id
       LEFT JOIN variant_stock s ON s.variant_id = v.id
      WHERE p.archived_at IS NULL
      ORDER BY p.name, v.created_at, v.rowid`
  );

  const byProduct = new Map<string, ProductWithStock>();
  for (const row of rows) {
    let product = byProduct.get(row.id);
    if (!product) {
      product = {
        id: row.id,
        name: row.name,
        category: row.category ?? undefined,
        defaultBuyPrice: row.defaultBuyPrice,
        defaultSellPrice: row.defaultSellPrice,
        discount: parseDiscount(row.discountJson),
        unit: row.unit || DEFAULT_UNIT,
        saleWarning: row.saleWarning ?? undefined,
        photoUri: row.photoUri ?? undefined,
        stock: 0,
        variants: [],
      };
      byProduct.set(row.id, product);
    }
    if (row.variantId) {
      const quantity = row.quantity ?? 0;
      const lowStockLevel = row.lowStockLevel ?? 0;
      product.variants.push({
        id: row.variantId,
        attributes: attributesOf(row),
        size: row.size ?? undefined,
        colour: row.colour ?? undefined,
        barcode: row.barcode ?? undefined,
        buyPrice: row.buyPrice ?? 0,
        sellPrice: row.sellPrice ?? 0,
        lowStockLevel,
        quantity,
        state: stockState(quantity, lowStockLevel),
        expiryDate: row.expiryDate ?? undefined,
        batchNo: row.batchNo ?? undefined,
      });
      product.stock += quantity;
    }
  }

  return [...byProduct.values()];
}

export interface SaleSummary {
  id: string;
  createdAt: string;
  total: Ngwee;
  status: 'active' | 'void';
  reconcileStatus: string;
  recordedByName: string;
  /** 'cash', 'mobile_money' or 'split': how the customer paid. */
  paymentMethod: 'cash' | 'mobile_money' | 'split' | null;
}

export async function listSales(db: SQLiteDatabase, limit = 50): Promise<SaleSummary[]> {
  return db.getAllAsync<SaleSummary>(
    `SELECT s.id, s.created_at AS createdAt, s.total, s.status, s.reconcile_status AS reconcileStatus,
            COALESCE(o.name, st.name, s.recorded_by) AS recordedByName,
            (SELECT CASE WHEN COUNT(DISTINCT p.method) > 1 THEN 'split' ELSE MIN(p.method) END
               FROM payment p WHERE p.sale_id = s.id) AS paymentMethod
       FROM sale s
       LEFT JOIN owner o ON o.id = s.recorded_by
       LEFT JOIN staff st ON st.id = s.recorded_by
      ORDER BY s.created_at DESC
      LIMIT ?`,
    limit
  );
}

export interface DayTotals {
  salesTotal: Ngwee;
  saleCount: number;
  discounts: Ngwee;
  cost: Ngwee;
  grossProfit: Ngwee;
  /** Lines sold with no cost price (0), which make grossProfit too high. */
  unknownCostLines: number;
}

export async function totalsForDay(db: SQLiteDatabase, day: string): Promise<DayTotals> {
  const [start, end] = localDayBounds(day);
  const totals = await db.getFirstAsync<{
    salesTotal: number;
    saleCount: number;
    discounts: number;
    cost: number;
    unknownCostLines: number;
  }>(
    `SELECT
       COALESCE((SELECT SUM(total) FROM sale WHERE status = 'active' AND ${inRange('created_at')}), 0) AS salesTotal,
       COALESCE((SELECT COUNT(*) FROM sale WHERE status = 'active' AND ${inRange('created_at')}), 0) AS saleCount,
       COALESCE((SELECT SUM(discount_total) FROM sale WHERE status = 'active' AND ${inRange('created_at')}), 0) AS discounts,
       COALESCE((SELECT SUM(l.buy_price * l.quantity)
                   FROM sale_line l
                   JOIN sale s ON s.id = l.sale_id
                  WHERE s.status = 'active' AND ${inRange('s.created_at')}), 0) AS cost,
       COALESCE((SELECT COUNT(*)
                   FROM sale_line l
                   JOIN sale s ON s.id = l.sale_id
                  WHERE s.status = 'active' AND l.buy_price = 0 AND ${inRange('s.created_at')}), 0) AS unknownCostLines`,
    start,
    end,
    start,
    end,
    start,
    end,
    start,
    end,
    start,
    end
  );

  const salesTotal = totals?.salesTotal ?? 0;
  const cost = totals?.cost ?? 0;
  return {
    salesTotal,
    saleCount: totals?.saleCount ?? 0,
    discounts: totals?.discounts ?? 0,
    cost,
    grossProfit: salesTotal - cost,
    unknownCostLines: totals?.unknownCostLines ?? 0,
  };
}

export interface HotProduct {
  productId: string;
  name: string;
  category: string | null;
  photoUri: string | null;
  units: number;
}

export interface HomePulse {
  /** Active sales on the local day before `day`. */
  yesterdayTotal: number;
  /** The product with the most units sold over the seven days ending `day`. */
  hot: HotProduct | null;
}

/** The day before a local YYYY-MM-DD day, also local. */
export function dayBefore(day: string, days = 1): string {
  const [year, month, date] = day.split('-').map(Number);
  return todayLocal(new Date(year, month - 1, date - days, 12));
}

/** What Home needs to feel alive: yesterday to compare with, and what is selling. */
export async function homePulse(db: SQLiteDatabase, day: string): Promise<HomePulse> {
  const [yStart, yEnd] = localDayBounds(dayBefore(day));
  const yesterday = await db.getFirstAsync<{ total: number }>(
    `SELECT COALESCE(SUM(total), 0) AS total FROM sale WHERE status = 'active' AND ${inRange('created_at')}`,
    yStart,
    yEnd
  );
  const [weekStart] = localDayBounds(dayBefore(day, 6));
  const [, todayEnd] = localDayBounds(day);
  const hot = await db.getFirstAsync<HotProduct>(
    `SELECT p.id AS productId, p.name AS name, p.category AS category, p.photo_uri AS photoUri,
            SUM(l.quantity) AS units
       FROM sale_line l
       JOIN sale s ON s.id = l.sale_id
       JOIN product_variant v ON v.id = l.variant_id
       JOIN product p ON p.id = v.product_id
      WHERE s.status = 'active' AND p.archived_at IS NULL AND ${inRange('s.created_at')}
      GROUP BY p.id
      ORDER BY units DESC, p.name ASC
      LIMIT 1`,
    weekStart,
    todayEnd
  );
  return { yesterdayTotal: yesterday?.total ?? 0, hot: hot ?? null };
}

export interface LowStockRow {
  variantId: string;
  productId: string;
  label: string;
  quantity: number;
  lowStockLevel: number;
}

export async function lowStockVariants(db: SQLiteDatabase): Promise<LowStockRow[]> {
  const rows = await db.getAllAsync<
    Omit<LowStockRow, 'label'> & { productName: string } & LabelColumns
  >(
    `SELECT v.id AS variantId, v.product_id AS productId, p.name AS productName,
            v.size, v.colour, v.attributes_json AS attributesJson,
            COALESCE(s.quantity, 0) AS quantity,
            v.low_stock_level AS lowStockLevel
       FROM product_variant v
       JOIN product p ON p.id = v.product_id
       JOIN variant_stock s ON s.variant_id = v.id
      WHERE s.quantity <= v.low_stock_level AND p.archived_at IS NULL
      ORDER BY s.quantity ASC, p.name ASC`
  );
  return rows.map((row) => ({
    variantId: row.variantId,
    productId: row.productId,
    label: labelOf(row.productName, row),
    quantity: row.quantity,
    lowStockLevel: row.lowStockLevel,
  }));
}

export interface ExpiringRow {
  variantId: string;
  productId: string;
  label: string;
  expiryDate: string;
  quantity: number;
}

/**
 * Stock on hand that has expired or expires within the warning window, soonest
 * first. The window is worked out from the shop's own calendar day, not SQLite's
 * UTC 'now', so it does not shift at midnight UTC.
 */
export async function expiringVariants(
  db: SQLiteDatabase,
  today: string,
  days = EXPIRY_WARN_DAYS
): Promise<ExpiringRow[]> {
  const rows = await db.getAllAsync<Omit<ExpiringRow, 'label'> & { productName: string } & LabelColumns>(
    `SELECT v.id AS variantId, v.product_id AS productId, p.name AS productName,
            v.size, v.colour, v.attributes_json AS attributesJson,
            v.expiry_date AS expiryDate, COALESCE(s.quantity, 0) AS quantity
       FROM product_variant v
       JOIN product p ON p.id = v.product_id
       LEFT JOIN variant_stock s ON s.variant_id = v.id
      WHERE v.expiry_date IS NOT NULL
        AND p.archived_at IS NULL
        AND v.expiry_date <= ?
        AND COALESCE(s.quantity, 0) > 0
      ORDER BY v.expiry_date, p.name`,
    addDaysIso(today, days)
  );
  return rows.map((row) => ({
    variantId: row.variantId,
    productId: row.productId,
    label: labelOf(row.productName, row),
    expiryDate: row.expiryDate,
    quantity: row.quantity,
  }));
}

/** The columns a variant label is built from. Labels are built here, not in SQL, so they can read attributes_json. */
interface LabelColumns {
  size: string | null;
  colour: string | null;
  attributesJson: string | null;
}

function labelOf(productName: string, row: LabelColumns): string {
  return variantLabel(productName, { attributes: attributesOf(row) });
}

export interface RecordSaleInput {
  recordedBy: string;
  lines: LineInput[];
  payments: PaymentInput[];
  createdAt?: string;
  /** Set only after the owner has approved selling more than is on hand. */
  override?: StockOverride;
}

/**
 * Approval to sell below stock. It covers only the shortfalls that were shown
 * when it was given, so a basket changed afterwards is checked again.
 */
export interface StockOverride {
  approvedBy: string;
  shortfalls: StockShortfall[];
}

export interface StockShortfall {
  variantId: string;
  onHand: number;
  requested: number;
}

export class InsufficientStockError extends Error {
  constructor(public readonly shortfalls: StockShortfall[]) {
    super('Not enough stock for this sale. The owner must approve an override.');
    this.name = 'InsufficientStockError';
  }
}

export interface RecordedSale {
  saleId: string;
  total: Ngwee;
  belowCost: { variantId: string; finalPrice: Ngwee }[];
}

/**
 * Writes the sale, its lines, its payments and the stock movements that take
 * stock down - all in one transaction, so a half-recorded sale can never exist.
 */
export async function recordSale(db: SQLiteDatabase, input: RecordSaleInput): Promise<RecordedSale> {
  const createdAt = input.createdAt ?? nowIso();
  const priced = priceSale(input.lines, new Date(createdAt));

  const errors = validatePayments(priced.total, input.payments);
  if (errors.length > 0) throw new Error(errors.join('. '));

  const saleId = newId('sale');
  const requested = new Map<string, number>();
  for (const line of priced.lines) {
    requested.set(line.variantId, (requested.get(line.variantId) ?? 0) + line.quantity);
  }

  await db.withTransactionAsync(async () => {
    const shortfalls: StockShortfall[] = [];
    for (const [variantId, quantity] of requested) {
      const row = await db.getFirstAsync<{ quantity: number }>(
        'SELECT quantity FROM variant_stock WHERE variant_id = ?',
        variantId
      );
      const onHand = row?.quantity ?? 0;
      if (needsOverride(onHand, quantity)) shortfalls.push({ variantId, onHand, requested: quantity });
    }
    const approved = new Map(input.override?.shortfalls.map((item) => [item.variantId, item.requested]));
    const unapproved = shortfalls.filter((item) => (approved.get(item.variantId) ?? -1) < item.requested);
    if (unapproved.length > 0) throw new InsufficientStockError(shortfalls);

    // Overridden lines say so in stock history, with who approved it.
    const overrideNotes = new Map(
      shortfalls.map((item) => [
        item.variantId,
        `Override by ${input.override?.approvedBy}: sold ${item.requested} with ${item.onHand} on hand`,
      ])
    );

    const syncLines: object[] = [];
    const syncMovements: object[] = [];
    const syncPayments: object[] = [];

    await db.runAsync(
      `INSERT INTO sale (id, recorded_by, subtotal, discount_total, total, status, reconcile_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', 'unresolved', ?, ?)`,
      saleId,
      input.recordedBy,
      priced.subtotal,
      priced.discountTotal,
      priced.total,
      createdAt,
      createdAt
    );

    for (const line of priced.lines) {
      const lineId = newId('line');
      const movementId = newId('mv');
      syncLines.push({
        id: lineId,
        saleId,
        variantId: line.variantId,
        quantity: line.quantity,
        buyPrice: line.buyPrice,
        listPrice: line.listPrice,
        discount: line.discount,
        finalPrice: line.finalPrice,
        createdAt,
        updatedAt: createdAt,
      });
      syncMovements.push({
        id: movementId,
        variantId: line.variantId,
        quantityChange: -line.quantity,
        reason: 'sale',
        note: overrideNotes.get(line.variantId) ?? null,
        saleId,
        createdAt,
        updatedAt: createdAt,
      });

      await db.runAsync(
        `INSERT INTO sale_line (id, sale_id, variant_id, quantity, buy_price, list_price, discount, final_price, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        lineId,
        saleId,
        line.variantId,
        line.quantity,
        line.buyPrice,
        line.listPrice,
        line.discount,
        line.finalPrice,
        createdAt,
        createdAt
      );

      await db.runAsync(
        `INSERT INTO stock_movement (id, variant_id, quantity_change, reason, note, sale_id, created_at, updated_at)
         VALUES (?, ?, ?, 'sale', ?, ?, ?, ?)`,
        movementId,
        line.variantId,
        -line.quantity,
        overrideNotes.get(line.variantId) ?? null,
        saleId,
        createdAt,
        createdAt
      );
    }

    for (const payment of input.payments) {
      const paymentId = newId('pay');
      syncPayments.push({
        id: paymentId,
        saleId,
        method: payment.method,
        provider: payment.provider ?? null,
        amount: payment.amount,
        mobileMoneyReference: payment.reference ?? null,
        createdAt,
        updatedAt: createdAt,
      });

      await db.runAsync(
        `INSERT INTO payment (id, sale_id, method, provider, amount, mobile_money_reference, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        paymentId,
        saleId,
        payment.method,
        payment.provider ?? null,
        payment.amount,
        payment.reference ?? null,
        createdAt,
        createdAt
      );
    }

    // Full rows, per docs/sync-contract.md, so the backend can validate and rebuild the sale.
    await enqueueSync(db, 'sale', saleId, 'create', {
      sale: {
        id: saleId,
        recordedBy: input.recordedBy,
        subtotal: priced.subtotal,
        discountTotal: priced.discountTotal,
        total: priced.total,
        status: 'active',
        reconcileStatus: 'unresolved',
        createdAt,
        updatedAt: createdAt,
      },
      lines: syncLines,
      payments: syncPayments,
      stockMovements: syncMovements,
    });
  });

  return {
    saleId,
    total: priced.total,
    belowCost: priced.belowCostLines.map((line) => ({
      variantId: line.variantId,
      finalPrice: line.finalPrice,
    })),
  };
}

/**
 * Voiding keeps the sale and restores stock with linked reversing movements.
 * The status flip is the guard: it only succeeds while the sale is active, so a
 * second void (double tap, replay) changes nothing and restores nothing.
 */
/**
 * Why a sale was cancelled, from the choices the sale screen offers. The server
 * turns it into ZRA's refund reason code (09, 11 or 13) for Smart Invoice.
 */
export type VoidCode = 'wrong_amount' | 'wrong_items' | 'other';

export async function voidSale(
  db: SQLiteDatabase,
  saleId: string,
  reason: string,
  code?: VoidCode
): Promise<void> {
  const stamp = nowIso();
  await db.withTransactionAsync(() => voidSaleIn(db, saleId, reason, stamp, code));
}

/** The writes of a void, for a caller that already holds a transaction. */
async function voidSaleIn(
  db: SQLiteDatabase,
  saleId: string,
  reason: string,
  stamp: string,
  code?: VoidCode
): Promise<void> {
  const flipped = await db.runAsync(
    `UPDATE sale SET status = 'void', void_reason = ?, updated_at = ? WHERE id = ? AND status = 'active'`,
    reason,
    stamp,
    saleId
  );
  if (flipped.changes === 0) {
    const exists = await db.getFirstAsync('SELECT 1 FROM sale WHERE id = ?', saleId);
    throw new Error(exists ? 'Sale is already void' : 'Sale not found');
  }

  const saleMovements = await db.getAllAsync<StockMovement>(
    `SELECT id, variant_id AS variantId, quantity_change AS quantityChange, reason, note,
            sale_id AS saleId, created_at AS createdAt, updated_at AS updatedAt
       FROM stock_movement
      WHERE sale_id = ? AND reason = 'sale'`,
    saleId
  );
  const reversals = reversalFor(saleMovements, saleId, stamp, reason);

  for (const movement of reversals) {
    await db.runAsync(
      `INSERT INTO stock_movement (id, variant_id, quantity_change, reason, note, sale_id, created_at, updated_at)
       VALUES (?, ?, ?, 'void', ?, ?, ?, ?)`,
      movement.id,
      movement.variantId,
      movement.quantityChange,
      movement.note ?? null,
      saleId,
      movement.createdAt,
      movement.updatedAt
    );
  }

  await enqueueSync(db, 'sale', saleId, 'update', {
    sale: { id: saleId, status: 'void', voidReason: reason, ...(code ? { voidCode: code } : {}), updatedAt: stamp },
    stockMovements: reversals,
  });
}

export interface ShopRecord {
  id: string;
  name: string;
  /** Legacy mirror of the profile, kept for sync and USSD. */
  type: ShopType;
  profileId: ProfileId;
  town: string;
  language: 'en' | 'ny';
  usesBarcodes: boolean;
  lowStockDefault: number;
  turnoverTaxRegistered: boolean;
  tpin?: string;
  providers: string[];
  onboardingCompleted: boolean;
  /** Change kept in the cash drawer before any sale. */
  cashFloat: Ngwee;
}

export async function getShop(db: SQLiteDatabase): Promise<ShopRecord | null> {
  const row = await db.getFirstAsync<{
    id: string;
    name: string;
    type: string;
    profileId: string | null;
    town: string;
    language: 'en' | 'ny';
    usesBarcodes: number;
    lowStockDefault: number;
    turnoverTaxRegistered: number;
    tpin: string | null;
    providersJson: string;
    onboardingCompleted: number;
    cashFloat: number;
  }>(
    `SELECT id, name, type, profile_id AS profileId, town, language, uses_barcodes AS usesBarcodes,
            low_stock_default AS lowStockDefault, turnover_tax_registered AS turnoverTaxRegistered,
            tpin, providers_json AS providersJson, onboarding_completed AS onboardingCompleted,
            cash_float AS cashFloat
       FROM shop LIMIT 1`
  );
  if (!row) return null;
  const profileId = profileForShop({ profileId: row.profileId, type: row.type as ShopType }).id;
  return {
    id: row.id,
    name: row.name,
    type: row.type as ShopType,
    profileId,
    town: row.town,
    language: row.language,
    usesBarcodes: row.usesBarcodes === 1,
    lowStockDefault: row.lowStockDefault,
    turnoverTaxRegistered: row.turnoverTaxRegistered === 1,
    tpin: row.tpin ?? undefined,
    providers: JSON.parse(row.providersJson) as string[],
    onboardingCompleted: row.onboardingCompleted === 1,
    cashFloat: row.cashFloat,
  };
}

export interface OwnerRecord {
  id: string;
  name: string;
  phone: string;
  email?: string;
  pinHash: string;
}

export async function getOwner(db: SQLiteDatabase): Promise<OwnerRecord | null> {
  const row = await db.getFirstAsync<OwnerRecord & { email: string | null }>(
    `SELECT id, name, phone, email, pin_hash AS pinHash
       FROM owner
      ORDER BY created_at ASC
      LIMIT 1`
  );
  return row ? { ...row, email: row.email ?? undefined } : null;
}

export interface CreateOwnerInput {
  /** The ID the server accepted; the phone and the backend share it. */
  id: string;
  name: string;
  phone: string;
  email?: string;
  pinHash: string;
}

/**
 * Caches an owner the server has already registered, so PIN sign-in works with
 * no connection afterwards. This is not an outbox write: the server is the
 * source of this row, not the phone.
 */
export async function createOwner(
  db: SQLiteDatabase,
  input: CreateOwnerInput
): Promise<OwnerRecord> {
  const existing = await getOwner(db);
  if (existing) throw new Error('An account already exists on this phone');

  const phoneClash = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM owner WHERE phone = ?',
    input.phone
  );
  if (phoneClash) throw new Error('That phone number already has an account on this phone');

  const owner: OwnerRecord = {
    id: input.id,
    name: input.name.trim(),
    phone: input.phone,
    email: input.email?.trim().toLowerCase() || undefined,
    pinHash: input.pinHash,
  };
  const stamp = nowIso();

  await db.runAsync(
    `INSERT INTO owner (id, name, phone, email, pin_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    owner.id,
    owner.name,
    owner.phone,
    owner.email ?? null,
    owner.pinHash,
    stamp,
    stamp
  );

  return owner;
}

/**
 * An owner who signed in from another phone or recovered a forgotten PIN. The
 * server has just verified the email; replace the cached identity and its local
 * PIN hash instead of creating a second owner row.
 */
export async function upsertOwnerFromServer(
  db: SQLiteDatabase,
  input: CreateOwnerInput
): Promise<OwnerRecord> {
  const existing = await getOwner(db);
  const owner: OwnerRecord = {
    id: input.id,
    name: input.name.trim(),
    phone: input.phone,
    email: input.email?.trim().toLowerCase() || undefined,
    pinHash: input.pinHash,
  };

  if (existing) {
    if (existing.id !== owner.id) {
      throw new Error(
        'This phone already belongs to another shop. Its owner can clear it in Settings, under Hand over this phone, or use another phone.'
      );
    }

    const phoneClash = await db.getFirstAsync<{ id: string }>(
      'SELECT id FROM owner WHERE phone = ? AND id <> ?',
      owner.phone,
      owner.id
    );
    if (phoneClash) throw new Error('That phone number already has an account on this phone');

    await db.runAsync(
      `UPDATE owner
          SET name = ?, phone = ?, email = ?, pin_hash = ?, updated_at = ?
        WHERE id = ?`,
      owner.name,
      owner.phone,
      owner.email ?? null,
      owner.pinHash,
      nowIso(),
      existing.id
    );
    return owner;
  }

  const phoneClash = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM staff WHERE phone = ?',
    owner.phone
  );
  if (phoneClash) throw new Error('That phone number belongs to a staff account on this phone');

  const stamp = nowIso();
  await db.runAsync(
    `INSERT INTO owner (id, name, phone, email, pin_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    owner.id,
    owner.name,
    owner.phone,
    owner.email ?? null,
    owner.pinHash,
    stamp,
    stamp
  );
  return owner;
}

/**
 * After a successful online PIN reset the phone must store the same new hash,
 * so the next sign-in can be checked offline. The server remains the source.
 */
export async function updateOwnerPinHash(
  db: SQLiteDatabase,
  ownerId: string,
  pinHash: string
): Promise<void> {
  const result = await db.runAsync(
    'UPDATE owner SET pin_hash = ?, updated_at = ? WHERE id = ?',
    pinHash,
    nowIso(),
    ownerId
  );
  if (result.changes === 0) throw new Error('Could not update the PIN on this phone');
}

/**
 * Changes the owner's phone number on this phone. Only for a shop not yet
 * saved online, whose number lives nowhere else.
 */
export async function updateOwnerPhone(db: SQLiteDatabase, ownerId: string, phone: string): Promise<void> {
  const result = await db.runAsync(
    'UPDATE owner SET phone = ?, updated_at = ? WHERE id = ?',
    phone,
    nowIso(),
    ownerId
  );
  if (result.changes === 0) throw new Error('Could not change the phone number on this phone');
}

/** Every column that records who did something, by person id. */
const ACTOR_COLUMNS: readonly [table: string, column: string][] = [
  ['sale', 'recorded_by'],
  ['expense', 'created_by'],
  ['expense', 'reviewed_by'],
  ['money_movement', 'created_by'],
  ['reconciliation', 'closed_by'],
  ['reconciliation', 'counted_by'],
  ['reconciliation_item', 'resolved_by'],
  ['taxmate_conversation', 'owner_id'],
];

/**
 * Gives the owner the id the server assigned when the shop was saved online,
 * everywhere on this phone: the owner row, every "who did it" column and every
 * change still waiting to upload. Runs before the first upload, so the server
 * only ever sees one id for this owner.
 */
export async function rekeyOwner(db: SQLiteDatabase, fromId: string, toId: string): Promise<void> {
  if (fromId === toId) return;
  await db.withTransactionAsync(async () => {
    const result = await db.runAsync('UPDATE owner SET id = ?, updated_at = ? WHERE id = ?', toId, nowIso(), fromId);
    if (result.changes === 0) throw new Error('No owner with that id on this phone');
    for (const [table, column] of ACTOR_COLUMNS) {
      await db.runAsync(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, toId, fromId);
    }
    // Ids are unique random strings, so the quoted id only ever matches itself.
    await db.runAsync(
      'UPDATE sync_queue SET payload = REPLACE(payload, ?, ?)',
      JSON.stringify(fromId),
      JSON.stringify(toId)
    );
  });
}

/** Every sale ever recorded on this phone, voided ones included. */
export async function countSales(db: SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sale');
  return row?.n ?? 0;
}

export interface StaffRecord {
  id: string;
  name: string;
  phone: string;
  pinHash: string;
  role: 'staff';
  firstSignedInAt?: string;
}

export interface IdentityRecord {
  id: string;
  name: string;
  phone: string;
  pinHash: string;
  role: Role;
  firstSignedInAt?: string;
  createdAt: string;
}

export async function listStaff(db: SQLiteDatabase): Promise<StaffRecord[]> {
  const rows = await db.getAllAsync<StaffRecord & { firstSignedInAt: string | null }>(
    `SELECT id, name, phone, pin_hash AS pinHash, role,
            first_signed_in_at AS firstSignedInAt
       FROM staff
      ORDER BY created_at ASC`
  );
  return rows.map((row) => ({
    ...row,
    firstSignedInAt: row.firstSignedInAt ?? undefined,
  }));
}

/**
 * Everyone who can unlock this phone, in the order they were added. Sign-in
 * tries each PIN, so the owner and staff never need to choose a name first.
 */
export async function listIdentities(db: SQLiteDatabase): Promise<IdentityRecord[]> {
  const rows = await db.getAllAsync<IdentityRecord & { firstSignedInAt: string | null }>(
    `SELECT id, name, phone, pinHash, role, firstSignedInAt, createdAt
       FROM (
         SELECT id, name, phone, pin_hash AS pinHash, 'owner' AS role, NULL AS firstSignedInAt,
                created_at AS createdAt, 0 AS roleOrder
           FROM owner
          UNION ALL
         SELECT id, name, phone, pin_hash AS pinHash, 'staff' AS role, first_signed_in_at AS firstSignedInAt,
                created_at AS createdAt, 1 AS roleOrder
           FROM staff
       )
      ORDER BY roleOrder ASC, createdAt ASC`
  );
  return rows.map((row) => ({
    ...row,
    firstSignedInAt: row.firstSignedInAt ?? undefined,
  }));
}

export interface CreateStaffInput {
  /** The ID the server accepted; the phone and the backend share it. */
  id: string;
  name: string;
  phone: string;
  pinHash: string;
}

/**
 * Caches a staff member the server has already registered under this owner.
 * Like the owner row, this is server-sourced identity, not an outbox write, so
 * it must never be queued for sync.
 */
export async function createStaff(
  db: SQLiteDatabase,
  input: CreateStaffInput
): Promise<StaffRecord> {
  const name = input.name.trim();
  if (!name) throw new Error("Enter the staff member's name");
  const phone = normalisePhone(input.phone);
  if (!isValidPhone(phone)) throw new Error('Enter a phone number like 097 123 4567');

  const idClash =
    (await db.getFirstAsync<{ id: string }>('SELECT id FROM staff WHERE id = ?', input.id)) ??
    (await db.getFirstAsync<{ id: string }>('SELECT id FROM owner WHERE id = ?', input.id));
  if (idClash) throw new Error('That account ID is already used on this phone');

  const ownerPhoneClash = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM owner WHERE phone = ?',
    phone
  );
  if (ownerPhoneClash) throw new Error('That phone number belongs to the owner');

  const staffPhoneClash = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM staff WHERE phone = ?',
    phone
  );
  if (staffPhoneClash) throw new Error('That phone number already has a staff account on this phone');

  const stamp = nowIso();
  await db.runAsync(
    `INSERT INTO staff (id, name, phone, pin_hash, role, first_signed_in_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'staff', NULL, ?, ?)`,
    input.id,
    name,
    phone,
    input.pinHash,
    stamp,
    stamp
  );

  return { id: input.id, name, phone, pinHash: input.pinHash, role: 'staff' };
}

/**
 * A staff member signing in on a phone that does not have their row yet. The
 * server has just verified the PIN; this caches the same identity so the next
 * sign-in can be checked offline.
 */
export async function upsertStaffFromServer(
  db: SQLiteDatabase,
  input: CreateStaffInput
): Promise<StaffRecord> {
  const phone = normalisePhone(input.phone);
  if (!isValidPhone(phone)) throw new Error('The server returned an invalid phone number');

  const ownerClash = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM owner WHERE phone = ?',
    phone
  );
  if (ownerClash) throw new Error('That phone number belongs to the owner');

  const byPhone = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM staff WHERE phone = ?',
    phone
  );
  if (byPhone && byPhone.id !== input.id) {
    throw new Error('That phone number already has a staff account on this phone');
  }

  const existing = await db.getFirstAsync<{ firstSignedInAt: string | null }>(
    'SELECT first_signed_in_at AS firstSignedInAt FROM staff WHERE id = ?',
    input.id
  );
  const stamp = nowIso();

  if (existing) {
    await db.runAsync(
      `UPDATE staff
          SET name = ?, phone = ?, pin_hash = ?, updated_at = ?
        WHERE id = ?`,
      input.name.trim(),
      phone,
      input.pinHash,
      stamp,
      input.id
    );
  } else {
    await db.runAsync(
      `INSERT INTO staff (id, name, phone, pin_hash, role, first_signed_in_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'staff', NULL, ?, ?)`,
      input.id,
      input.name.trim(),
      phone,
      input.pinHash,
      stamp,
      stamp
    );
  }

  return {
    id: input.id,
    name: input.name.trim(),
    phone,
    pinHash: input.pinHash,
    role: 'staff',
    firstSignedInAt: existing?.firstSignedInAt ?? undefined,
  };
}

/**
 * After an owner replaces a staff PIN on the server, this phone stores the same
 * new hash so that person's next sign-in here still works offline.
 */
export async function updateStaffPinHash(
  db: SQLiteDatabase,
  staffId: string,
  pinHash: string
): Promise<void> {
  const result = await db.runAsync(
    'UPDATE staff SET pin_hash = ?, updated_at = ? WHERE id = ?',
    pinHash,
    nowIso(),
    staffId
  );
  if (result.changes === 0) throw new Error('Staff member not found on this phone');
}

/** Records the online first check so later staff sign-ins work offline. */
export async function markStaffFirstSignIn(
  db: SQLiteDatabase,
  staffId: string,
  at: string = nowIso()
): Promise<void> {
  const result = await db.runAsync(
    'UPDATE staff SET first_signed_in_at = COALESCE(first_signed_in_at, ?), updated_at = ? WHERE id = ?',
    at,
    at,
    staffId
  );
  if (result.changes === 0) throw new Error('Staff member not found on this phone');
}

export interface OnboardingState {
  hasShop: boolean;
  onboardingComplete: boolean;
  hasProducts: boolean;
}

export async function getOnboardingState(db: SQLiteDatabase): Promise<OnboardingState> {
  const shop = await db.getFirstAsync<{ onboardingCompleted: number }>(
    'SELECT onboarding_completed AS onboardingCompleted FROM shop LIMIT 1'
  );
  const products = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM product');
  return {
    hasShop: Boolean(shop),
    onboardingComplete: shop?.onboardingCompleted === 1,
    hasProducts: (products?.count ?? 0) > 0,
  };
}

const PROVIDERS = ['MTN', 'Airtel', 'Zamtel'] as const;

export interface ShopDetailsInput {
  name: string;
  /** Required so no caller silently resets the profile. The legacy `type` is derived from it. */
  profileId: ProfileId;
  town: string;
  language: 'en' | 'ny';
  usesBarcodes: boolean;
}

/**
 * Step 1 of onboarding. The first save creates the shop row; a later edit (from
 * Settings, or a resumed onboarding) updates the same row.
 */
export async function saveShopDetails(
  db: SQLiteDatabase,
  input: ShopDetailsInput
): Promise<string> {
  const name = input.name.trim();
  const town = input.town.trim();
  if (!name) throw new Error('Shop name is required');

  const current = await db.getFirstAsync<{ id: string; lowStockDefault: number }>(
    'SELECT id, low_stock_default AS lowStockDefault FROM shop LIMIT 1'
  );
  const shopId = current?.id ?? newId('shop');
  const stamp = nowIso();
  const profile = PROFILE_BY_ID[input.profileId] ?? PROFILE_BY_ID.general;
  const legacyType = profile.legacyType;
  const usesBarcodes = input.usesBarcodes;

  await db.withTransactionAsync(async () => {
    if (current) {
      await db.runAsync(
        `UPDATE shop
            SET name = ?, type = ?, profile_id = ?, town = ?, language = ?, uses_barcodes = ?, updated_at = ?
          WHERE id = ?`,
        name,
        legacyType,
        profile.id,
        town,
        input.language,
        usesBarcodes ? 1 : 0,
        stamp,
        shopId
      );
    } else {
      await db.runAsync(
        `INSERT INTO shop (id, name, type, profile_id, town, currency, language, uses_barcodes, low_stock_default,
           turnover_tax_registered, tpin, providers_json, onboarding_completed, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'ZMW', ?, ?, 3, 0, NULL, ?, 0, ?, ?)`,
        shopId,
        name,
        legacyType,
        profile.id,
        town,
        input.language,
        usesBarcodes ? 1 : 0,
        // Every network until the owner says which ones their customers use.
        JSON.stringify(PROVIDERS),
        stamp,
        stamp
      );
    }

    await enqueueSync(db, 'shop', shopId, current ? 'update' : 'create', {
      id: shopId,
      name,
      type: legacyType,
      profileId: profile.id,
      town,
      currency: 'ZMW',
      language: input.language,
      usesBarcodes,
      lowStockDefault: current?.lowStockDefault ?? 3,
      ...(current
        ? {}
        : { providers: [...PROVIDERS], turnoverTaxRegistered: false, tpin: null, createdAt: stamp }),
      updatedAt: stamp,
    });
  });

  return shopId;
}

export interface MoneySettingsInput {
  providers: string[];
  turnoverTaxRegistered: boolean;
  tpin?: string;
}


/** Step 2 of onboarding: which payments the shop receives, and its tax status. */
export async function saveMoneySettings(
  db: SQLiteDatabase,
  input: MoneySettingsInput
): Promise<void> {
  const shop = await db.getFirstAsync<{ id: string }>('SELECT id FROM shop LIMIT 1');
  if (!shop) throw new Error('Complete the shop details first');

  const providers = [...new Set(input.providers)].filter((provider) =>
    PROVIDERS.includes(provider as (typeof PROVIDERS)[number])
  );
  const tpin = input.tpin?.trim() || null;
  if (tpin && !/^\d{10}$/.test(tpin)) {
    throw new Error('TPIN should be 10 digits, or left blank');
  }

  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE shop
          SET providers_json = ?, turnover_tax_registered = ?, tpin = ?, updated_at = ?
        WHERE id = ?`,
      JSON.stringify(providers),
      input.turnoverTaxRegistered ? 1 : 0,
      tpin,
      stamp,
      shop.id
    );
    await enqueueSync(db, 'shop', shop.id, 'update', {
      id: shop.id,
      providers,
      turnoverTaxRegistered: input.turnoverTaxRegistered,
      tpin,
      updatedAt: stamp,
    });
  });
}

/**
 * The change the owner keeps in the cash drawer. It syncs with the shop, so a
 * staff phone judges its cash count the same way as the owner's.
 *
 * A count already saved that day is checked again against the new amount: it is
 * changed from beside the result, usually because the result looked wrong.
 */
export async function saveCashFloat(db: SQLiteDatabase, amount: Ngwee, day: string = todayLocal()): Promise<void> {
  if (!Number.isInteger(amount) || amount < 0) throw new Error('Enter an amount of K0 or more');
  const shop = await db.getFirstAsync<{ id: string }>('SELECT id FROM shop LIMIT 1');
  if (!shop) throw new Error('Complete the shop details first');

  // A closed day keeps the figures it was closed with.
  const count = await db.getFirstAsync<{
    id: string;
    countedCash: number;
    note: string | null;
    createdAt: string;
    countedAt: string;
  }>(
    `SELECT id, counted_cash AS countedCash, note, created_at AS createdAt, updated_at AS countedAt
       FROM reconciliation WHERE day = ? AND counted_cash IS NOT NULL AND status = 'open'`,
    day
  );
  let expected = 0;
  if (count) {
    const moves = await cashMovesFor(db, day, count.countedAt);
    expected = cashFlow(amount, moves.cashSales, moves.cashOut, count.countedCash).expected;
  }

  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE shop SET cash_float = ?, updated_at = ? WHERE id = ?', amount, stamp, shop.id);
    await enqueueSync(db, 'shop', shop.id, 'update', { id: shop.id, cashFloat: amount, updatedAt: stamp });
    if (!count) return;

    // updated_at stays the time of the count, which is what it is judged against.
    await db.runAsync(
      'UPDATE reconciliation SET opening_float = ?, expected_cash = ? WHERE id = ?',
      amount,
      expected,
      count.id
    );
    await enqueueSync(db, 'reconciliation', count.id, 'update', {
      id: count.id,
      day,
      openingFloat: amount,
      countedCash: count.countedCash,
      expectedCash: expected,
      note: count.note ?? '',
      createdAt: count.createdAt,
      updatedAt: count.countedAt,
    });
  });
}

/**
 * The first tax period, so Tax and TaxPot have a due date from day one. The
 * demo seed used to provide this; onboarding now creates it. It uses the
 * current calendar month while the rules file still carries placeholder values.
 */
export async function ensureTaxPeriod(
  db: SQLiteDatabase,
  rules: TaxRules,
  today: string = todayLocal()
): Promise<void> {
  const existing = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM tax_period WHERE ? BETWEEN starts_on AND ends_on LIMIT 1',
    today
  );
  if (existing) return;

  const { startsOn, endsOn, dueOn } = taxPeriodForMonth(today, rules);
  // One period per shop and month, with the id the backend uses too, so a USSD
  // TaxPot top-up lands on this same period after sync.
  const shopRow = await db.getFirstAsync<{ id: string }>('SELECT id FROM shop LIMIT 1');
  const id = shopRow ? `tax_${shopRow.id}_${startsOn.slice(0, 7)}` : newId('tax');
  const stamp = nowIso();

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO tax_period (id, starts_on, ends_on, turnover, rate_used, estimated_tax, due_on, paid,
         created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, 0, ?, 0, ?, ?)`,
      id,
      startsOn,
      endsOn,
      rules.rate,
      dueOn,
      stamp,
      stamp
    );
    await enqueueSync(db, 'tax_period', id, 'create', {
      id,
      startsOn,
      endsOn,
      turnover: 0,
      rateUsed: rules.rate,
      estimatedTax: 0,
      dueOn,
      paid: false,
      createdAt: stamp,
      updatedAt: stamp,
    });
  });
}

/**
 * Step 3 is skippable, but the finish still needs to be recorded. It is synced
 * too, so a shop restored onto a new phone does not send the owner back through
 * setup.
 */
export async function completeOnboarding(db: SQLiteDatabase): Promise<void> {
  const shop = await db.getFirstAsync<{ id: string }>('SELECT id FROM shop LIMIT 1');
  if (!shop) throw new Error('Complete the shop details first');

  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      'UPDATE shop SET onboarding_completed = 1, updated_at = ? WHERE id = ?',
      stamp,
      shop.id
    );
    await enqueueSync(db, 'shop', shop.id, 'update', {
      id: shop.id,
      onboardingCompleted: true,
      updatedAt: stamp,
    });
  });
}

export interface BarcodeMatch {
  variantId: string;
  productId: string;
  productName: string;
  variantLabel: string;
}

/** Finds the product a scanned code belongs to, if it belongs to one. */
export async function findVariantByBarcode(
  db: SQLiteDatabase,
  barcode: string
): Promise<BarcodeMatch | null> {
  const normalised = normaliseBarcode(barcode);
  const row = await db.getFirstAsync<{
    variantId: string;
    productId: string;
    productName: string;
    size: string | null;
    colour: string | null;
    attributesJson: string | null;
  }>(
    `SELECT v.id AS variantId, p.id AS productId, p.name AS productName, v.size, v.colour,
            v.attributes_json AS attributesJson
       FROM product_variant v
       JOIN product p ON p.id = v.product_id
      WHERE (v.barcode = ? OR v.barcode = ?) AND p.archived_at IS NULL
      LIMIT 1`,
    normalised,
    barcode.trim()
  );
  if (!row) return null;
  return {
    variantId: row.variantId,
    productId: row.productId,
    productName: row.productName,
    variantLabel: labelOf('', row) || 'Single',
  };
}

export interface VariantInput {
  /** Values for the profile's axes, in axis order. Empty values are dropped. */
  attributes: VariantAttribute[];
  barcode?: string;
  buyPrice: Ngwee;
  sellPrice: Ngwee;
  openingQuantity: number;
  lowStockLevel?: number;
  /** YYYY-MM-DD. */
  expiryDate?: string;
  batchNo?: string;
}

export interface CreateProductWithVariantsInput {
  name: string;
  category?: string;
  /** Defaults to 'piece'. */
  unit?: string;
  /** e.g. 'Rx only' or '18+'; confirmed before each sale. */
  saleWarning?: string;
  /** A photo already saved on this phone (see lib/photos). */
  photoUri?: string;
  variants: VariantInput[];
}

export interface CreatedProduct {
  productId: string;
  variantIds: string[];
  /** The barcode each variant ended up with, in input order. */
  barcodes: (string | undefined)[];
}

/**
 * Creates a product with one or more variants (Bottle / Crate / Shot, three
 * shades, two sizes...), each with its own price, barcode, opening stock and
 * optional expiry. Everything is checked before anything is written, so a bad
 * row saves nothing.
 */
export async function createProductWithVariants(
  db: SQLiteDatabase,
  input: CreateProductWithVariantsInput
): Promise<CreatedProduct> {
  const name = input.name.trim();
  if (!name) throw new Error('Product name is required');
  if (input.variants.length === 0) throw new Error('Add at least one variant');

  const seenCombinations = new Set<string>();
  const seenBarcodes = new Set<string>();
  const variants = input.variants.map((variant, index) => {
    const row = input.variants.length > 1 ? ` (row ${index + 1})` : '';
    if (variant.buyPrice < 0 || variant.sellPrice < 0) throw new Error(`Prices cannot be negative${row}`);
    if (!Number.isInteger(variant.openingQuantity) || variant.openingQuantity < 0) {
      throw new Error(`Opening quantity must be a whole number, zero or more${row}`);
    }
    const attributes = cleanAttributes(variant.attributes);
    const combination = attributesKey(attributes);
    if (seenCombinations.has(combination)) {
      throw new Error(
        combination
          ? `Two variants are the same: ${attributes.map((attribute) => attribute.value).join(' · ')}`
          : 'Each variant needs its own size or type'
      );
    }
    seenCombinations.add(combination);

    const barcode = variant.barcode?.trim() ? normaliseBarcode(variant.barcode) : undefined;
    if (barcode) {
      if (seenBarcodes.has(barcode)) throw new Error(`Two variants have the same barcode: ${barcode}`);
      seenBarcodes.add(barcode);
    }
    const expiryDate = variant.expiryDate?.trim() || null;
    if (expiryDate && !isValidIsoDate(expiryDate)) {
      throw new Error(`Expiry date must be a real date, YYYY-MM-DD${row}`);
    }
    return {
      attributes,
      // Legacy mirrors follow axis position, so an empty first axis keeps the
      // second value in colour rather than shifting it into size.
      size: variant.attributes[0]?.value.trim() || null,
      colour: variant.attributes[1]?.value.trim() || null,
      barcode,
      buyPrice: variant.buyPrice,
      sellPrice: variant.sellPrice,
      openingQuantity: variant.openingQuantity,
      lowStockLevel: variant.lowStockLevel ?? 3,
      expiryDate,
      batchNo: variant.batchNo?.trim() || null,
    };
  });

  for (const code of seenBarcodes) {
    const clash = await db.getFirstAsync<{ id: string }>('SELECT id FROM product_variant WHERE barcode = ?', code);
    if (clash) throw new Error(`That barcode already belongs to another product: ${code}`);
  }
  // A shop that uses barcodes gets one per variant that was saved without one.
  const barcodes: (string | undefined)[] = [];
  for (const variant of variants) {
    const code = variant.barcode ?? (await autoBarcode(db, seenBarcodes));
    if (code) seenBarcodes.add(code);
    barcodes.push(code);
  }

  const productId = newId('prod');
  const variantIds = variants.map(() => newId('var'));
  const stamp = nowIso();
  const category = input.category?.trim() || null;
  const unit = input.unit?.trim() || DEFAULT_UNIT;
  const saleWarning = input.saleWarning?.trim() || null;
  const photoUri = input.photoUri?.trim() || null;
  // The product's default prices are the first variant's, as before.
  const [first] = variants;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO product (id, name, category, default_buy_price, default_sell_price, unit, sale_warning,
         photo_uri, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      productId,
      name,
      category,
      first.buyPrice,
      first.sellPrice,
      unit,
      saleWarning,
      photoUri,
      stamp,
      stamp
    );
    await enqueueSync(db, 'product', productId, 'create', {
      id: productId,
      name,
      category,
      defaultBuyPrice: first.buyPrice,
      defaultSellPrice: first.sellPrice,
      unit,
      saleWarning,
      photoUri,
      createdAt: stamp,
      updatedAt: stamp,
    });

    for (const [index, variant] of variants.entries()) {
      const variantId = variantIds[index];
      const barcode = barcodes[index] ?? null;
      // Legacy mirrors: old payloads, old records, USSD and the backend still read these.
      const { size, colour } = variant;
      const attributesJson = variant.attributes.length > 0 ? JSON.stringify(variant.attributes) : null;
      await db.runAsync(
        `INSERT INTO product_variant (id, product_id, size, colour, attributes_json, barcode, buy_price, sell_price,
           low_stock_level, expiry_date, batch_no, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        variantId,
        productId,
        size,
        colour,
        attributesJson,
        barcode,
        variant.buyPrice,
        variant.sellPrice,
        variant.lowStockLevel,
        variant.expiryDate,
        variant.batchNo,
        stamp,
        stamp
      );
      await enqueueSync(db, 'product_variant', variantId, 'create', {
        id: variantId,
        productId,
        size,
        colour,
        attributes: variant.attributes,
        barcode,
        buyPrice: variant.buyPrice,
        sellPrice: variant.sellPrice,
        lowStockLevel: variant.lowStockLevel,
        expiryDate: variant.expiryDate,
        batchNo: variant.batchNo,
        createdAt: stamp,
        updatedAt: stamp,
      });

      // Opening stock syncs too (after its variant), or a restored shop would
      // show every starting quantity as zero.
      if (variant.openingQuantity > 0) {
        const movementId = newId('mv');
        await db.runAsync(
          `INSERT INTO stock_movement (id, variant_id, quantity_change, reason, created_at, updated_at)
           VALUES (?, ?, ?, 'opening', ?, ?)`,
          movementId,
          variantId,
          variant.openingQuantity,
          stamp,
          stamp
        );
        await enqueueSync(db, 'stock_movement', movementId, 'create', {
          id: movementId,
          variantId,
          quantityChange: variant.openingQuantity,
          reason: 'opening',
          note: null,
          createdAt: stamp,
          updatedAt: stamp,
        });
      }
    }
  });

  return { productId, variantIds, barcodes };
}

export interface CreateProductInput {
  name: string;
  category?: string;
  barcode?: string;
  buyPrice: Ngwee;
  sellPrice: Ngwee;
  openingQuantity: number;
  lowStockLevel?: number;
  /** First axis value, stored under the 'size' key. */
  size?: string;
  /** Second axis value, stored under the 'colour' key. */
  colour?: string;
  /** Defaults to 'piece'. */
  unit?: string;
  /** e.g. 'Rx only' or '18+'; confirmed before each sale. */
  saleWarning?: string;
  /** YYYY-MM-DD. */
  expiryDate?: string;
  batchNo?: string;
}

/** One product with a single variant: the onboarding and test shape. */
export async function createProduct(
  db: SQLiteDatabase,
  input: CreateProductInput
): Promise<{ productId: string; variantId: string; barcode?: string }> {
  const result = await createProductWithVariants(db, {
    name: input.name,
    category: input.category,
    unit: input.unit,
    saleWarning: input.saleWarning,
    variants: [
      {
        attributes: [
          { key: 'size', value: input.size ?? '' },
          { key: 'colour', value: input.colour ?? '' },
        ],
        barcode: input.barcode,
        buyPrice: input.buyPrice,
        sellPrice: input.sellPrice,
        openingQuantity: input.openingQuantity,
        lowStockLevel: input.lowStockLevel,
        expiryDate: input.expiryDate,
        batchNo: input.batchNo,
      },
    ],
  });
  return { productId: result.productId, variantId: result.variantIds[0], barcode: result.barcodes[0] };
}

/**
 * A shop that uses barcodes should never end up with a product that has none,
 * so a missing code is allocated automatically instead of being nagged for.
 * Only shops with barcodes switched on get one; for the others the field stays
 * empty on purpose.
 */
async function autoBarcode(db: SQLiteDatabase, taken: Set<string> = new Set()): Promise<string | undefined> {
  const shop = await getShop(db);
  if (!shop?.usesBarcodes) return undefined;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = generateInStoreBarcode();
    if (taken.has(candidate)) continue;
    const clash = await db.getFirstAsync<{ id: string }>(
      'SELECT id FROM product_variant WHERE barcode = ?',
      candidate
    );
    if (!clash) return candidate;
  }
  throw new Error('Could not allocate a unique barcode');
}

/**
 * Puts a photo on a product (or replaces it). The file stays on this phone;
 * the sync carries only its path, so another phone keeps showing the tile.
 */
export async function setProductPhoto(db: SQLiteDatabase, productId: string, photoUri: string): Promise<void> {
  const uri = photoUri.trim();
  if (!uri) throw new Error('No photo to save');
  const product = await db.getFirstAsync<{ id: string }>('SELECT id FROM product WHERE id = ?', productId);
  if (!product) throw new Error('Product not found');
  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE product SET photo_uri = ?, updated_at = ? WHERE id = ?', uri, stamp, productId);
    // Only what changed: the server applies product updates as partial changes.
    await enqueueSync(db, 'product', productId, 'update', { id: productId, photoUri: uri, updatedAt: stamp });
  });
}

export interface UpdateProductInput {
  productId: string;
  name: string;
  category?: string;
  unit?: string;
  saleWarning?: string;
  /** Only the variants whose prices or stock alert change; the rest stay. */
  variants: { id: string; buyPrice: Ngwee; sellPrice: Ngwee; lowStockLevel: number }[];
}

/**
 * Changes a product's name, details and prices. A new price applies from the
 * next sale on: past sale lines keep the price they were sold at. Stock is not
 * changed here; that is a restock.
 */
export async function updateProduct(db: SQLiteDatabase, input: UpdateProductInput): Promise<void> {
  const name = input.name.trim();
  if (!name) throw new Error('Product name is required');
  for (const variant of input.variants) {
    if (variant.buyPrice < 0 || variant.sellPrice < 0) throw new Error('Prices cannot be negative');
    if (!Number.isInteger(variant.lowStockLevel) || variant.lowStockLevel < 0) {
      throw new Error('Stock alert must be a whole number, zero or more');
    }
  }
  const product = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM product WHERE id = ? AND archived_at IS NULL',
    input.productId
  );
  if (!product) throw new Error('Product not found');
  const current = await db.getAllAsync<{ id: string; buyPrice: number; sellPrice: number; lowStockLevel: number }>(
    `SELECT id, buy_price AS buyPrice, sell_price AS sellPrice, low_stock_level AS lowStockLevel
       FROM product_variant WHERE product_id = ? ORDER BY created_at, rowid`,
    input.productId
  );
  const byId = new Map(current.map((row) => [row.id, row]));
  for (const variant of input.variants) {
    if (!byId.has(variant.id)) throw new Error('That size or type is not part of this product');
  }
  const changed = input.variants.filter((variant) => {
    const was = byId.get(variant.id)!;
    return (
      was.buyPrice !== variant.buyPrice ||
      was.sellPrice !== variant.sellPrice ||
      was.lowStockLevel !== variant.lowStockLevel
    );
  });
  // The product's default prices follow its first variant, as on create.
  const firstId = current[0]?.id;
  const first = input.variants.find((variant) => variant.id === firstId) ?? byId.get(firstId ?? '');

  const category = input.category?.trim() || null;
  const unit = input.unit?.trim() || DEFAULT_UNIT;
  const saleWarning = input.saleWarning?.trim() || null;
  const stamp = nowIso();

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE product SET name = ?, category = ?, unit = ?, sale_warning = ?,
         default_buy_price = COALESCE(?, default_buy_price), default_sell_price = COALESCE(?, default_sell_price),
         updated_at = ?
       WHERE id = ?`,
      name,
      category,
      unit,
      saleWarning,
      first?.buyPrice ?? null,
      first?.sellPrice ?? null,
      stamp,
      input.productId
    );
    await enqueueSync(db, 'product', input.productId, 'update', {
      id: input.productId,
      name,
      category,
      unit,
      saleWarning,
      ...(first ? { defaultBuyPrice: first.buyPrice, defaultSellPrice: first.sellPrice } : {}),
      updatedAt: stamp,
    });
    for (const variant of changed) {
      await db.runAsync(
        'UPDATE product_variant SET buy_price = ?, sell_price = ?, low_stock_level = ?, updated_at = ? WHERE id = ?',
        variant.buyPrice,
        variant.sellPrice,
        variant.lowStockLevel,
        stamp,
        variant.id
      );
      await enqueueSync(db, 'product_variant', variant.id, 'update', {
        id: variant.id,
        buyPrice: variant.buyPrice,
        sellPrice: variant.sellPrice,
        lowStockLevel: variant.lowStockLevel,
        updatedAt: stamp,
      });
    }
  });
}

/**
 * Removes a product from the shop. It is archived, not deleted: it leaves the
 * product list, Sell, scanning and the stock counts, but every sale, receipt
 * and stock movement that names it stays as it was, for the tax record.
 */
export async function archiveProduct(db: SQLiteDatabase, productId: string): Promise<void> {
  const product = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM product WHERE id = ? AND archived_at IS NULL',
    productId
  );
  if (!product) throw new Error('Product not found');
  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE product SET archived_at = ?, updated_at = ? WHERE id = ?', stamp, stamp, productId);
    await enqueueSync(db, 'product', productId, 'update', { id: productId, archivedAt: stamp, updatedAt: stamp });
  });
}

/** Adds a barcode to a product that was created without one. */
export async function setVariantBarcode(
  db: SQLiteDatabase,
  variantId: string,
  barcode?: string
): Promise<string> {
  const next = barcode?.trim() ? normaliseBarcode(barcode) : await autoBarcode(db);
  if (!next) throw new Error('This shop does not use barcodes');

  const clash = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM product_variant WHERE barcode = ? AND id <> ?',
    next,
    variantId
  );
  if (clash) throw new Error('That barcode already belongs to another product');

  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      'UPDATE product_variant SET barcode = ?, updated_at = ? WHERE id = ?',
      next,
      stamp,
      variantId
    );
    await enqueueSync(db, 'product_variant', variantId, 'update', {
      id: variantId,
      barcode: next,
      updatedAt: stamp,
    });
  });

  return next;
}

export interface RestockInput {
  variantId: string;
  quantity: number;
  buyPrice?: Ngwee;
  note?: string;
  /** The new delivery's expiry (YYYY-MM-DD); replaces the variant's current one. */
  expiryDate?: string;
  /** The new delivery's batch number; replaces the variant's current one. */
  batchNo?: string;
}

export interface RestockedStock {
  variantId: string;
  quantityAdded: number;
  buyPrice: Ngwee;
  quantityOnHand: number;
}

/**
 * Adds stock and, in the same step, updates the buy price. The price change only
 * affects future sales: past sale lines keep the cost they were sold at.
 */
export async function restockVariant(db: SQLiteDatabase, input: RestockInput): Promise<RestockedStock> {
  const errors = validateRestock(input.quantity, input.buyPrice);
  const expiryDate = input.expiryDate?.trim() || undefined;
  const batchNo = input.batchNo?.trim() || undefined;
  if (expiryDate && !isValidIsoDate(expiryDate)) errors.push('Expiry date must be a real date, YYYY-MM-DD');
  if (errors.length > 0) throw new Error(errors.join('. '));

  const variant = await db.getFirstAsync<{ buyPrice: number }>(
    'SELECT buy_price AS buyPrice FROM product_variant WHERE id = ?',
    input.variantId
  );
  if (!variant) throw new Error('Product variant not found');

  const stamp = nowIso();
  const movementId = newId('mv');
  const buyPrice = input.buyPrice ?? variant.buyPrice;
  const priceChanged = buyPrice !== variant.buyPrice;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO stock_movement (id, variant_id, quantity_change, reason, note, created_at, updated_at)
       VALUES (?, ?, ?, 'restock', ?, ?, ?)`,
      movementId,
      input.variantId,
      input.quantity,
      input.note ?? null,
      stamp,
      stamp
    );

    if (priceChanged) {
      await db.runAsync(
        'UPDATE product_variant SET buy_price = ?, updated_at = ? WHERE id = ?',
        buyPrice,
        stamp,
        input.variantId
      );
    }
    if (expiryDate) {
      await db.runAsync(
        'UPDATE product_variant SET expiry_date = ?, updated_at = ? WHERE id = ?',
        expiryDate,
        stamp,
        input.variantId
      );
    }
    if (batchNo) {
      await db.runAsync(
        'UPDATE product_variant SET batch_no = ?, updated_at = ? WHERE id = ?',
        batchNo,
        stamp,
        input.variantId
      );
    }

    await enqueueSync(db, 'stock_movement', movementId, 'create', {
      id: movementId,
      variantId: input.variantId,
      quantityChange: input.quantity,
      reason: 'restock',
      note: input.note ?? null,
      createdAt: stamp,
      updatedAt: stamp,
    });

    if (priceChanged || expiryDate || batchNo) {
      // Only what changed: the server applies variant updates as partial changes.
      await enqueueSync(db, 'product_variant', input.variantId, 'update', {
        id: input.variantId,
        ...(priceChanged ? { buyPrice } : {}),
        ...(expiryDate ? { expiryDate } : {}),
        ...(batchNo ? { batchNo } : {}),
        updatedAt: stamp,
      });
    }
  });

  const row = await db.getFirstAsync<{ quantity: number }>(
    'SELECT quantity FROM variant_stock WHERE variant_id = ?',
    input.variantId
  );

  return {
    variantId: input.variantId,
    quantityAdded: input.quantity,
    buyPrice,
    quantityOnHand: row?.quantity ?? 0,
  };
}

export interface MovementRow {
  id: string;
  quantityChange: number;
  reason: string;
  note?: string;
  createdAt: string;
  /** Who recorded it, when the movement came from a sale. */
  byName?: string;
}

export async function listMovements(
  db: SQLiteDatabase,
  variantId: string,
  limit = 20
): Promise<MovementRow[]> {
  return db.getAllAsync<MovementRow>(
    `SELECT m.id, m.quantity_change AS quantityChange, m.reason, m.note, m.created_at AS createdAt,
            COALESCE(o.name, st.name) AS byName
       FROM stock_movement m
       LEFT JOIN sale s ON s.id = m.sale_id
       LEFT JOIN owner o ON o.id = s.recorded_by
       LEFT JOIN staff st ON st.id = s.recorded_by
      WHERE m.variant_id = ?
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ?`,
    variantId,
    limit
  );
}

export interface SaleDetail {
  id: string;
  createdAt: string;
  recordedByName: string;
  subtotal: Ngwee;
  discountTotal: Ngwee;
  total: Ngwee;
  status: 'active' | 'void';
  voidReason?: string;
  reconcileStatus: string;
  lines: {
    id: string;
    label: string;
    quantity: number;
    buyPrice: Ngwee;
    listPrice: Ngwee;
    discount: Ngwee;
    finalPrice: Ngwee;
  }[];
  payments: {
    id: string;
    method: string;
    provider?: string;
    amount: Ngwee;
    reference?: string;
  }[];
}

/** One sale with its lines and payments, for the detail screen. */
export async function getSaleDetail(db: SQLiteDatabase, saleId: string): Promise<SaleDetail | null> {
  const sale = await db.getFirstAsync<{
    id: string;
    createdAt: string;
    recordedByName: string;
    subtotal: number;
    discountTotal: number;
    total: number;
    status: 'active' | 'void';
    voidReason: string | null;
    reconcileStatus: string;
  }>(
    `SELECT s.id, s.created_at AS createdAt,
            COALESCE(o.name, st.name, s.recorded_by) AS recordedByName,
            s.subtotal, s.discount_total AS discountTotal, s.total,
            s.status, s.void_reason AS voidReason, s.reconcile_status AS reconcileStatus
       FROM sale s
       LEFT JOIN owner o ON o.id = s.recorded_by
       LEFT JOIN staff st ON st.id = s.recorded_by
      WHERE s.id = ?`,
    saleId
  );
  if (!sale) return null;

  const lineRows = await db.getAllAsync<
    Omit<SaleDetail['lines'][number], 'label'> & { productName: string } & LabelColumns
  >(
    `SELECT l.id, p.name AS productName, v.size, v.colour, v.attributes_json AS attributesJson,
            l.quantity, l.buy_price AS buyPrice, l.list_price AS listPrice,
            l.discount, l.final_price AS finalPrice
       FROM sale_line l
       JOIN product_variant v ON v.id = l.variant_id
       JOIN product p ON p.id = v.product_id
      WHERE l.sale_id = ?
      ORDER BY l.id`,
    saleId
  );
  const lines: SaleDetail['lines'] = lineRows.map(({ productName, size, colour, attributesJson, ...line }) => ({
    ...line,
    label: labelOf(productName, { size, colour, attributesJson }),
  }));

  const payments = await db.getAllAsync<SaleDetail['payments'][number]>(
    `SELECT id, method, provider, amount, mobile_money_reference AS reference
       FROM payment WHERE sale_id = ? ORDER BY id`,
    saleId
  );

  return {
    id: sale.id,
    createdAt: sale.createdAt,
    recordedByName: sale.recordedByName,
    subtotal: sale.subtotal,
    discountTotal: sale.discountTotal,
    total: sale.total,
    status: sale.status,
    voidReason: sale.voidReason ?? undefined,
    reconcileStatus: sale.reconcileStatus,
    lines,
    payments,
  };
}

export interface TaxPeriodRef {
  id: string;
  startsOn: string;
  endsOn: string;
  dueOn: string;
  /** Paid to ZRA, through Pay ZRA or recorded by the owner. */
  paid: boolean;
}

export interface TaxSnapshot {
  turnover: Ngwee;
  /** Active sales from 1 January of the period's year to the period end: the ZRA threshold basis. */
  yearToDate: Ngwee;
  period: TaxPeriodRef | null;
  /** Active sales in this period that the owner has not reconciled yet. */
  unresolvedSales: number;
  /** The mobile money in those sales that is not confirmed. */
  atRisk: Ngwee;
}

/**
 * Turnover for the current tax period only: the one covering today, or
 * the latest one if none does. Turnover tax is assessed per period, so an
 * all-time sum would eventually cross the threshold and hide the estimate.
 */
export async function taxSnapshot(db: SQLiteDatabase, today: string = todayLocal()): Promise<TaxSnapshot> {
  const found = await db.getFirstAsync<Omit<TaxPeriodRef, 'paid'> & { paid: number }>(
    `SELECT id, starts_on AS startsOn, ends_on AS endsOn, due_on AS dueOn, paid
       FROM tax_period
      ORDER BY (? BETWEEN starts_on AND ends_on) DESC, starts_on DESC
      LIMIT 1`,
    today
  );
  if (!found) return { turnover: 0, yearToDate: 0, period: null, unresolvedSales: 0, atRisk: 0 };
  const period: TaxPeriodRef = { ...found, paid: found.paid === 1 };

  const [start] = localDayBounds(period.startsOn);
  const [, end] = localDayBounds(period.endsOn);
  const [yearStart] = localDayBounds(`${period.startsOn.slice(0, 4)}-01-01`);
  const row = await db.getFirstAsync<{
    turnover: number;
    yearToDate: number;
    unresolvedSales: number;
    atRisk: number;
  }>(
    `SELECT
       COALESCE((SELECT SUM(total) FROM sale WHERE status = 'active' AND ${inRange('created_at')}), 0) AS turnover,
       COALESCE((SELECT SUM(total) FROM sale WHERE status = 'active' AND ${inRange('created_at')}), 0) AS yearToDate,
       COALESCE((SELECT COUNT(*) FROM sale
                  WHERE status = 'active'
                    AND reconcile_status <> 'matched'
                    -- Cash-only sales have nothing to reconcile against a message,
                    -- and an answered one is no longer in question.
                    AND EXISTS (SELECT 1 FROM payment p
                                 WHERE p.sale_id = sale.id AND p.method = 'mobile_money' AND ${unanswered('p.id')})
                    AND ${inRange('created_at')}), 0) AS unresolvedSales,
       COALESCE((SELECT SUM(p.amount) FROM payment p JOIN sale s ON s.id = p.sale_id
                  WHERE s.status = 'active' AND s.reconcile_status <> 'matched'
                    AND p.method = 'mobile_money' AND p.confirmed_at IS NULL AND ${unanswered('p.id')}
                    AND ${inRange('s.created_at')}), 0) AS atRisk`,
    start,
    end,
    yearStart,
    end,
    start,
    end,
    start,
    end
  );
  return {
    turnover: row?.turnover ?? 0,
    yearToDate: row?.yearToDate ?? 0,
    period,
    unresolvedSales: row?.unresolvedSales ?? 0,
    atRisk: row?.atRisk ?? 0,
  };
}

export interface TaxPotEntryRow {
  id: string;
  amount: Ngwee;
  kind: string;
  createdAt: string;
  saleId?: string;
  /** For a payment to ZRA: the PRN it was paid against. */
  reference?: string | null;
}

export async function listTaxPotEntries(
  db: SQLiteDatabase,
  periodId: string
): Promise<TaxPotEntryRow[]> {
  return db.getAllAsync<TaxPotEntryRow>(
    `SELECT id, amount, kind, created_at AS createdAt, sale_id AS saleId, reference
       FROM tax_pot_entry
      WHERE period_id = ?
      ORDER BY created_at DESC, id DESC`,
    periodId
  );
}

/**
 * The owner paid ZRA some other way (at the bank, say) and says so. The period
 * is marked paid so the reminders stop; the Trading Record shows it as
 * self-reported, never as proof.
 */
export async function recordTaxPaidElsewhere(
  db: SQLiteDatabase,
  periodId: string,
  amount: Ngwee
): Promise<{ amount: Ngwee; paidAt: string }> {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('Amount must be greater than zero');
  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE tax_period SET paid = 1, updated_at = ? WHERE id = ?', stamp, periodId);
    await enqueueSync(db, 'tax_period', periodId, 'update', {
      id: periodId,
      paid: true,
      amountPaid: amount,
      paidAt: stamp,
    });
  });
  return { amount, paidAt: stamp };
}

/** One record per shop per day, with the same id on every phone, so two phones' rows are one row. */
const reconciliationId = (shopId: string | undefined, day: string) =>
  shopId ? `rec_${shopId}_${day}` : newId('rec');

const shopCash = (db: SQLiteDatabase) =>
  db.getFirstAsync<{ id: string; cashFloat: number }>('SELECT id, cash_float AS cashFloat FROM shop LIMIT 1');

/** Cash taken on that day, counting only what had been sold by `until` when given. */
async function cashSalesFor(db: SQLiteDatabase, day: string, until?: string): Promise<Ngwee> {
  const [start, end] = localDayBounds(day);
  const row = await db.getFirstAsync<{ total: number }>(
    `SELECT COALESCE(SUM(p.amount), 0) AS total
       FROM payment p
       JOIN sale s ON s.id = p.sale_id
      WHERE p.method = 'cash' AND s.status = 'active' AND ${inRange('s.created_at')}
        ${until ? 'AND julianday(s.created_at) <= julianday(?)' : ''}`,
    ...(until ? [start, end, until] : [start, end])
  );
  return row?.total ?? 0;
}

/**
 * What moved through the drawer on that day, up to `until` when given: cash
 * sales in; cash expenses (whatever the owner decides about them later) and the
 * owner's own takings out. Mobile money never touches the drawer.
 */
async function cashMovesFor(
  db: SQLiteDatabase,
  day: string,
  until?: string
): Promise<{ cashSales: Ngwee; cashOut: Ngwee }> {
  const [start, end] = localDayBounds(day);
  const upTo = (column: string) => (until ? `AND julianday(${column}) <= julianday(?)` : '');
  const range = until ? [start, end, until] : [start, end];
  const expenses = await db.getAllAsync<{ amount: number; paidFrom: PaidFrom }>(
    `SELECT amount, paid_from AS paidFrom FROM expense WHERE ${inRange('spent_at')} ${upTo('spent_at')}`,
    ...range
  );
  const drawings = await db.getAllAsync<{ amount: number }>(
    `SELECT amount FROM money_movement WHERE kind = 'owner_drawing' AND ${inRange('at')} ${upTo('at')}`,
    ...range
  );
  return { cashSales: await cashSalesFor(db, day, until), cashOut: cashPaidOut(expenses, drawings) };
}

/** Whether cash came in or went out on that day after `since`, so a count made then is stale. */
async function cashMovedAfter(db: SQLiteDatabase, day: string, since: string): Promise<boolean> {
  const [start, end] = localDayBounds(day);
  const later = (column: string) => `${inRange(column)} AND julianday(${column}) > julianday(?)`;
  const row = await db.getFirstAsync<{ moved: number }>(
    `SELECT (
       EXISTS (SELECT 1 FROM payment p JOIN sale s ON s.id = p.sale_id
                WHERE p.method = 'cash' AND s.status = 'active' AND ${later('s.created_at')})
       OR EXISTS (SELECT 1 FROM expense WHERE paid_from = 'cash' AND ${later('spent_at')})
       OR EXISTS (SELECT 1 FROM money_movement WHERE ${later('at')})
     ) AS moved`,
    start,
    end,
    since,
    start,
    end,
    since,
    start,
    end,
    since
  );
  return row?.moved === 1;
}

/** A closed day takes no new counts or money out until the owner opens it again. */
export class DayClosedError extends Error {
  constructor() {
    super('This day is closed. The owner can open it again.');
    this.name = 'DayClosedError';
  }
}

async function assertDayOpen(db: SQLiteDatabase, day: string): Promise<void> {
  const row = await db.getFirstAsync<{ status: string }>('SELECT status FROM reconciliation WHERE day = ?', day);
  if (row?.status === 'closed') throw new DayClosedError();
}

/**
 * Saves the day's cash count and queues it for the server, with expected cash
 * derived, not typed. Staff count once and blind: their change carries no
 * expected figure, and the server works it out. Only the owner may replace a
 * saved count.
 */
export async function saveCashCount(
  db: SQLiteDatabase,
  day: string,
  countedCash: Ngwee,
  note?: string,
  byOwner = false,
  countedBy?: string
): Promise<{ expected: Ngwee; variance: Ngwee }> {
  const shop = await shopCash(db);
  const saved = await db.getFirstAsync<{ countedCash: number | null }>(
    'SELECT counted_cash AS countedCash FROM reconciliation WHERE day = ?',
    day
  );
  await assertDayOpen(db, day);
  if (!byOwner && saved && saved.countedCash !== null) {
    throw new Error('A cash count for today has already been saved');
  }

  const stamp = nowIso();
  const openingFloat = shop?.cashFloat ?? 0;
  const moves = await cashMovesFor(db, day, stamp);
  const { expected, variance } = cashFlow(openingFloat, moves.cashSales, moves.cashOut, countedCash);
  // The server's note column holds 255 characters.
  const kept = (note ?? '').slice(0, 255);

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO reconciliation (id, day, opening_float, counted_cash, expected_cash, note, counted_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET
         opening_float = excluded.opening_float,
         counted_cash = excluded.counted_cash,
         expected_cash = excluded.expected_cash,
         note = excluded.note,
         counted_by = excluded.counted_by,
         updated_at = excluded.updated_at`,
      reconciliationId(shop?.id, day),
      day,
      openingFloat,
      countedCash,
      expected,
      kept || null,
      countedBy ?? null,
      stamp,
      stamp
    );
    const row = await db.getFirstAsync<{ id: string; createdAt: string }>(
      'SELECT id, created_at AS createdAt FROM reconciliation WHERE day = ?',
      day
    );
    await enqueueSync(db, 'reconciliation', row!.id, 'update', {
      id: row!.id,
      day,
      openingFloat,
      countedCash,
      note: kept,
      ...(countedBy ? { countedBy } : {}),
      // The server refuses these from a staff phone.
      ...(byOwner ? { expectedCash: expected } : {}),
      createdAt: row!.createdAt,
      updatedAt: stamp,
    });
  });

  return { expected, variance };
}

/** Every write also lands here. Idempotent on replay because the ID is local. */
export async function enqueueSync(
  db: SQLiteDatabase,
  entity: string,
  entityId: string,
  operation: 'create' | 'update',
  payload: unknown
): Promise<void> {
  const stamp = nowIso();
  await db.runAsync(
    `INSERT INTO sync_queue (id, entity, entity_id, operation, payload, attempts, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    newId('q'),
    entity,
    entityId,
    operation,
    JSON.stringify(payload),
    stamp,
    stamp
  );
}

export interface ReconciledMatch {
  saleId: string;
  paymentId: string;
  txnId: string;
  amount: Ngwee;
  reference?: string;
  at: string;
}

export interface SaleWithoutPayment {
  saleId: string;
  /** The mobile money payment still waiting, which an answer is recorded against. */
  paymentId: string;
  total: Ngwee;
  createdAt: string;
  provider?: string;
  reference?: string;
}

export interface PaymentWithoutSale {
  txnId: string;
  provider: string;
  amount: Ngwee;
  sender?: string;
  reference?: string;
  receivedAt: string;
}

export interface ReconcileCash {
  /** What the owner keeps in the drawer now. */
  drawerChange: Ngwee;
  openingFloat: Ngwee;
  expected: Ngwee;
  countedCash?: Ngwee;
  variance?: Ngwee;
  note?: string;
  /** When the count was last saved, for the "Saved at 17:40" confirmation. */
  countedAt?: string;
  cashSales: Ngwee;
  /** Cash expenses and the owner's takings. */
  cashOut: Ngwee;
  /** How far the count may differ and still be balanced. */
  tolerance: Ngwee;
  status?: CashStatus;
  closed: boolean;
  closedAt?: string;
}

/** A sale the matcher would not guess about, with the messages that could have paid it. */
export interface SaleToChoose extends SaleWithoutPayment {
  /** Oldest first. */
  messages: PaymentWithoutSale[];
}

export interface ReconcileDayResult {
  day: string;
  matched: ReconciledMatch[];
  salesWithoutPayment: SaleWithoutPayment[];
  /** More than one pairing fits: the owner must choose. */
  needsReview: SaleToChoose[];
  /** Money no sale claims. A message still up for choosing is not listed here. */
  paymentsWithoutSale: PaymentWithoutSale[];
  /** Mobile money sales from before this day still waiting, newest first. */
  earlier: SaleToChoose[];
  /** Money from before this day that no sale claims, newest first. */
  earlierPayments: PaymentWithoutSale[];
  cash: ReconcileCash;
  /** Cash came in or went out after the count, so it is stale. */
  movedAfterCount: boolean;
}

/** How many things the Money tab is asking about. The tab's badge shows the same number. */
export function openQuestionCount(day: ReconcileDayResult): number {
  return (
    day.salesWithoutPayment.length +
    day.needsReview.length +
    day.paymentsWithoutSale.length +
    day.earlier.length +
    day.earlierPayments.length
  );
}

/**
 * Runs the matching engine over one day and persists the outcome, so the Sales
 * tab and the Tax screen can trust `sale.reconcile_status` without recomputing.
 *
 * The rule is in docs/reconciliation-rule.md. Two details live here:
 * - Payments the owner confirmed by hand are settled and never re-matched.
 * - Sales and messages within the window either side of the day are included
 *   while still open, so a payment just after midnight still finds its sale.
 *   Their status is only written when they match; otherwise their own day owns it.
 */
export async function reconcileDay(
  db: SQLiteDatabase,
  day: string = todayLocal(),
  windowMinutes = 30,
  /** With save off nothing is written, so it is safe beside another run. */
  { save = true }: { save?: boolean } = {}
): Promise<ReconcileDayResult> {
  const [start, end] = localDayBounds(day);
  const marginMs = windowMinutes * 60_000;
  const outerStart = new Date(new Date(start).getTime() - marginMs).toISOString();
  const outerEnd = new Date(new Date(end).getTime() + marginMs).toISOString();

  const payments = await db.getAllAsync<{
    paymentId: string;
    saleId: string;
    amount: number;
    reference: string | null;
    provider: string | null;
    createdAt: string;
    confirmedAt: string | null;
    matchedTxnId: string | null;
    saleStatus: string;
    inDay: number;
  }>(
    `SELECT p.id AS paymentId, p.sale_id AS saleId, p.amount,
            p.mobile_money_reference AS reference, p.provider, s.created_at AS createdAt,
            p.confirmed_at AS confirmedAt, p.matched_txn_id AS matchedTxnId,
            s.reconcile_status AS saleStatus,
            (${inRange('s.created_at')}) AS inDay
       FROM payment p
       JOIN sale s ON s.id = p.sale_id
      WHERE p.method = 'mobile_money'
        AND s.status = 'active'
        AND ${inRange('s.created_at')}
        AND ((${inRange('s.created_at')}) OR s.reconcile_status <> 'matched')`,
    start,
    end,
    outerStart,
    outerEnd,
    start,
    end
  );

  const txns = await db.getAllAsync<{
    id: string;
    provider: string;
    amount: number;
    sender: string | null;
    reference: string | null;
    receivedAt: string;
    status: string;
    inDay: number;
    settled: number;
  }>(
    `SELECT id, provider, amount, sender, reference, received_at AS receivedAt, status,
            (${inRange('received_at')}) AS inDay,
            EXISTS (SELECT 1 FROM payment p JOIN sale s ON s.id = p.sale_id
                     WHERE p.matched_txn_id = mobile_money_txn.id AND s.status = 'active') AS settled
       FROM mobile_money_txn
      WHERE status <> 'ignored'
        AND ${inRange('received_at')}
        AND ((${inRange('received_at')}) OR status = 'unmatched')`,
    start,
    end,
    outerStart,
    outerEnd,
    start,
    end
  );

  // Payments confirmed by hand or paired by an earlier run are settled, and so
  // are messages paired to an active sale. Only the rest go to the matcher, so
  // a run that cannot see a pair's other half never undoes it.
  const open = payments.filter((payment) => !payment.confirmedAt && !payment.matchedTxnId);
  const openTxns = txns.filter((txn) => txn.settled !== 1);

  type SaleSide = Pick<(typeof payments)[number], 'paymentId' | 'saleId' | 'amount' | 'reference' | 'provider' | 'createdAt'>;
  type MessageSide = Pick<(typeof txns)[number], 'id' | 'provider' | 'amount' | 'sender' | 'reference' | 'receivedAt'>;
  const asSale = (payment: SaleSide) => ({
    id: payment.paymentId,
    amount: payment.amount,
    reference: payment.reference ?? undefined,
    provider: payment.provider ?? undefined,
    at: payment.createdAt,
  });
  const asMessage = (txn: MessageSide) => ({
    id: txn.id,
    amount: txn.amount,
    reference: txn.reference ?? undefined,
    provider: txn.provider,
    at: txn.receivedAt,
  });

  const result = matchPayments(open.map(asSale), openTxns.map(asMessage), windowMinutes);

  // matchPayments calls its first argument "sales"; here those are payment ids.
  const newPairs = new Map(result.matched.map((match) => [match.saleId, match.receivedId]));
  const txnByPaymentId = new Map(newPairs);
  for (const payment of payments) {
    if (payment.matchedTxnId) txnByPaymentId.set(payment.paymentId, payment.matchedTxnId);
  }
  const matchedTxnIds = new Set([
    ...newPairs.values(),
    ...txns.filter((txn) => txn.settled === 1).map((txn) => txn.id),
  ]);
  const ambiguousPaymentIds = new Set(result.ambiguousSales);
  const stamp = nowIso();

  const shop = await shopCash(db);
  const existing = await db.getFirstAsync<{
    openingFloat: number;
    countedCash: number | null;
    expectedCash: number;
    note: string | null;
    updatedAt: string | null;
    status: 'open' | 'closed';
    closedAt: string | null;
    tolerance: number;
  }>(
    `SELECT opening_float AS openingFloat, counted_cash AS countedCash, expected_cash AS expectedCash, note,
            updated_at AS updatedAt, status, closed_at AS closedAt, tolerance
       FROM reconciliation WHERE day = ?`,
    day
  );

  const closed = existing?.status === 'closed';
  const tolerance = existing?.tolerance ?? 0;
  const countedCash = existing?.countedCash ?? undefined;
  const countedAt = countedCash === undefined ? undefined : existing?.updatedAt ?? undefined;
  // A saved count is judged against the drawer as it was then: a later sale or
  // a changed float must not turn it into "missing" or "extra".
  const openingFloat = countedCash === undefined ? shop?.cashFloat ?? 0 : existing?.openingFloat ?? 0;
  const moves = await cashMovesFor(db, day, countedAt);
  // Expected cash comes from the same helper the UI uses, so the two cannot
  // drift. A closed day shows the figure it was closed with.
  const live = cashFlow(openingFloat, moves.cashSales, moves.cashOut, countedCash ?? 0, tolerance);
  const expected = closed ? existing.expectedCash : live.expected;
  const variance = (countedCash ?? 0) - expected;
  const movedAfterCount = countedAt === undefined ? false : await cashMovedAfter(db, day, countedAt);

  const isMatched = (payment: (typeof payments)[number]) =>
    Boolean(payment.confirmedAt) || txnByPaymentId.has(payment.paymentId);
  const inDayPayments = payments.filter((payment) => payment.inDay === 1);
  const matchedPayments = payments.filter(isMatched);
  const salesWithoutPayment = inDayPayments.filter(
    (payment) => !isMatched(payment) && !ambiguousPaymentIds.has(payment.paymentId)
  );
  // Each sale to choose for, with its messages. A sale from the neighbouring day
  // is shown when one of them arrived today, so that message can be settled here.
  // What the owner has already answered is not asked again, and an answered
  // sale no longer holds back the messages that could have paid it.
  const answered = await answeredRefs(db);
  const choices = payments
    .filter((payment) => ambiguousPaymentIds.has(payment.paymentId) && !answered.has(payment.paymentId))
    .map((payment) => ({
      payment,
      messages: openTxns
        .filter((txn) => fitsSale(asSale(payment), asMessage(txn), windowMinutes))
        .sort((a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime()),
    }))
    .filter(({ payment, messages }) => payment.inDay === 1 || messages.some((txn) => txn.inDay === 1));
  // Offering one of these as "money with no sale" too could record a sale twice.
  const underReview = new Set(choices.flatMap(({ messages }) => messages.map((txn) => txn.id)));
  const paymentsWithoutSale = txns.filter(
    (txn) => txn.inDay === 1 && !matchedTxnIds.has(txn.id) && !underReview.has(txn.id)
  );

  const store = () => db.withTransactionAsync(async () => {
    for (const [paymentId, txnId] of newPairs) {
      await db.runAsync('UPDATE payment SET matched_txn_id = ?, updated_at = ? WHERE id = ?', txnId, stamp, paymentId);
      await enqueueSync(db, 'payment', paymentId, 'update', { id: paymentId, matchedTxnId: txnId, updatedAt: stamp });
    }

    for (const payment of open) {
      const matched = newPairs.has(payment.paymentId);
      // A neighbouring day's sale is only touched when it matched here.
      if (!matched && payment.inDay !== 1) continue;
      const status = matched
        ? 'matched'
        : ambiguousPaymentIds.has(payment.paymentId)
          ? 'unresolved'
          : 'sale_no_payment';
      if (status === payment.saleStatus) continue;
      await db.runAsync('UPDATE sale SET reconcile_status = ?, updated_at = ? WHERE id = ?', status, stamp, payment.saleId);
      await enqueueSync(db, 'sale', payment.saleId, 'update', {
        sale: { id: payment.saleId, reconcileStatus: status, updatedAt: stamp },
      });
    }

    for (const txn of txns) {
      const matched = matchedTxnIds.has(txn.id);
      if (!matched && txn.inDay !== 1) continue;
      const status = matched ? 'matched' : 'unmatched';
      if (status === txn.status) continue;
      await db.runAsync('UPDATE mobile_money_txn SET status = ?, updated_at = ? WHERE id = ?', status, stamp, txn.id);
      await enqueueSync(db, 'mobile_money_txn', txn.id, 'update', { id: txn.id, status, updatedAt: stamp });
    }

    await db.runAsync(
      `INSERT INTO reconciliation (id, day, matched_count, sale_no_payment_count, payment_no_sale_count,
         opening_float, counted_cash, expected_cash, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET
         matched_count = excluded.matched_count,
         sale_no_payment_count = excluded.sale_no_payment_count,
         payment_no_sale_count = excluded.payment_no_sale_count,
         expected_cash = excluded.expected_cash,
         opening_float = excluded.opening_float,
         -- Once counted, updated_at is when the count was saved.
         updated_at = CASE WHEN reconciliation.counted_cash IS NULL
                           THEN excluded.updated_at ELSE reconciliation.updated_at END
       -- A closed day is left as it was closed.
       WHERE reconciliation.status = 'open'`,
      reconciliationId(shop?.id, day),
      day,
      matchedPayments.length,
      salesWithoutPayment.length,
      paymentsWithoutSale.length,
      openingFloat,
      countedCash ?? null,
      expected,
      existing?.note ?? null,
      stamp,
      stamp
    );
  });
  if (save) await store();

  const toSaleRow = (payment: SaleSide): SaleWithoutPayment => ({
    saleId: payment.saleId,
    paymentId: payment.paymentId,
    total: payment.amount,
    createdAt: payment.createdAt,
    provider: payment.provider ?? undefined,
    reference: payment.reference ?? undefined,
  });
  const toMessageRow = (txn: MessageSide): PaymentWithoutSale => ({
    txnId: txn.id,
    provider: txn.provider,
    amount: txn.amount,
    sender: txn.sender ?? undefined,
    reference: txn.reference ?? undefined,
    receivedAt: txn.receivedAt,
  });

  // Earlier sales still waiting for their money, and earlier money with no
  // sale. They are only read, never matched again here: a past day's decisions
  // stay as they are, and this is where the owner can still answer for them.
  const choosingToday = new Set(choices.map(({ payment }) => payment.paymentId));
  const unpaid = (
    await db.getAllAsync<SaleSide>(
      `SELECT p.id AS paymentId, p.sale_id AS saleId, p.amount, p.mobile_money_reference AS reference,
              p.provider, s.created_at AS createdAt
         FROM payment p
         JOIN sale s ON s.id = p.sale_id
        WHERE p.method = 'mobile_money' AND s.status = 'active' AND s.reconcile_status <> 'matched'
          AND p.confirmed_at IS NULL AND p.matched_txn_id IS NULL
          AND julianday(s.created_at) < julianday(?)
        ORDER BY julianday(s.created_at) DESC`,
      start
    )
  ).filter((payment) => !choosingToday.has(payment.paymentId) && !newPairs.has(payment.paymentId));
  const free = await db.getAllAsync<MessageSide>(
    `SELECT id, provider, amount, sender, reference, received_at AS receivedAt
       FROM mobile_money_txn
      WHERE status <> 'ignored'
        AND NOT EXISTS (SELECT 1 FROM payment p JOIN sale s ON s.id = p.sale_id
                         WHERE p.matched_txn_id = mobile_money_txn.id AND s.status = 'active')
      ORDER BY julianday(received_at)`
  );

  const earlier = unpaid
    .filter((payment) => !answered.has(payment.paymentId))
    .map((payment) => ({
      ...toSaleRow(payment),
      messages: free.filter((txn) => fitsSale(asSale(payment), asMessage(txn), windowMinutes)).map(toMessageRow),
    }));
  // A message offered for a sale above is not also listed on its own.
  const offered = new Set(earlier.flatMap((sale) => sale.messages.map((message) => message.txnId)));
  const earlierPayments = free
    .filter(
      (txn) =>
        new Date(txn.receivedAt).getTime() < new Date(start).getTime() &&
        !matchedTxnIds.has(txn.id) &&
        !underReview.has(txn.id) &&
        !offered.has(txn.id) &&
        !answered.has(txn.id)
    )
    .reverse();

  return {
    day,
    earlier,
    earlierPayments: earlierPayments.map(toMessageRow),
    matched: matchedPayments.map((payment) => ({
      saleId: payment.saleId,
      paymentId: payment.paymentId,
      // Empty for a sale the owner confirmed by hand: there is no message.
      txnId: txnByPaymentId.get(payment.paymentId) ?? '',
      amount: payment.amount,
      reference: payment.reference ?? undefined,
      at: payment.createdAt,
    })),
    salesWithoutPayment: salesWithoutPayment.filter((row) => !answered.has(row.paymentId)).map(toSaleRow),
    needsReview: choices.map(({ payment, messages }) => ({ ...toSaleRow(payment), messages: messages.map(toMessageRow) })),
    paymentsWithoutSale: paymentsWithoutSale.filter((txn) => !answered.has(txn.id)).map(toMessageRow),
    cash: {
      drawerChange: shop?.cashFloat ?? 0,
      openingFloat,
      expected,
      countedCash,
      variance: countedCash === undefined ? undefined : variance,
      note: existing?.note ?? undefined,
      countedAt,
      cashSales: moves.cashSales,
      cashOut: moves.cashOut,
      tolerance,
      status: countedCash === undefined ? undefined : cashStatus(variance, tolerance),
      closed,
      closedAt: existing?.closedAt ?? undefined,
    },
    movedAfterCount,
  };
}

/**
 * The owner says the money did arrive. That confirms the sale's own mobile
 * money payment rather than adding a second one, so the sale is not paid twice
 * and the matcher leaves it alone from then on.
 */
export async function markSalePaid(db: SQLiteDatabase, saleId: string): Promise<void> {
  const stamp = nowIso();
  await db.withTransactionAsync(() => markSalePaidIn(db, saleId, stamp));
}

async function markSalePaidIn(db: SQLiteDatabase, saleId: string, stamp: string): Promise<void> {
  const open = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM payment
      WHERE sale_id = ? AND method = 'mobile_money' AND confirmed_at IS NULL`,
    saleId
  );
  if (open.length === 0) throw new Error('This sale has no mobile money payment waiting');

  for (const payment of open) {
    await db.runAsync('UPDATE payment SET confirmed_at = ?, updated_at = ? WHERE id = ?', stamp, stamp, payment.id);
    await enqueueSync(db, 'payment', payment.id, 'update', {
      id: payment.id,
      confirmedAt: stamp,
      updatedAt: stamp,
    });
  }
  await db.runAsync("UPDATE sale SET reconcile_status = 'matched', updated_at = ? WHERE id = ?", stamp, saleId);
  await enqueueSync(db, 'sale', saleId, 'update', {
    sale: { id: saleId, reconcileStatus: 'matched', updatedAt: stamp },
  });
}

/**
 * The owner picks which message paid for a sale when more than one pairing
 * fitted. It is stored like a pair the matcher made, so the message cannot
 * settle another sale and any other message stays open.
 */
export async function pairPayment(db: SQLiteDatabase, paymentId: string, txnId: string): Promise<void> {
  const stamp = nowIso();
  await db.withTransactionAsync(() => pairPaymentIn(db, paymentId, txnId, stamp));
}

async function pairPaymentIn(db: SQLiteDatabase, paymentId: string, txnId: string, stamp: string): Promise<void> {
  const payment = await db.getFirstAsync<{ saleId: string; amount: number }>(
    `SELECT p.sale_id AS saleId, p.amount
       FROM payment p
       JOIN sale s ON s.id = p.sale_id
      WHERE p.id = ? AND p.method = 'mobile_money' AND s.status = 'active'
        AND p.confirmed_at IS NULL AND p.matched_txn_id IS NULL`,
    paymentId
  );
  if (!payment) throw new Error('This sale has no mobile money payment waiting');

  const free = await db.getFirstAsync<{ id: string }>(
    `SELECT t.id FROM mobile_money_txn t
      WHERE t.id = ? AND t.status <> 'ignored' AND t.amount = ?
        AND NOT EXISTS (SELECT 1 FROM payment p JOIN sale s ON s.id = p.sale_id
                         WHERE p.matched_txn_id = t.id AND s.status = 'active')`,
    txnId,
    payment.amount
  );
  if (!free) throw new Error('That message cannot pay for this sale');

  await db.runAsync('UPDATE payment SET matched_txn_id = ?, updated_at = ? WHERE id = ?', txnId, stamp, paymentId);
  await enqueueSync(db, 'payment', paymentId, 'update', { id: paymentId, matchedTxnId: txnId, updatedAt: stamp });
  await db.runAsync("UPDATE sale SET reconcile_status = 'matched', updated_at = ? WHERE id = ?", stamp, payment.saleId);
  await enqueueSync(db, 'sale', payment.saleId, 'update', {
    sale: { id: payment.saleId, reconcileStatus: 'matched', updatedAt: stamp },
  });
  await db.runAsync("UPDATE mobile_money_txn SET status = 'matched', updated_at = ? WHERE id = ?", stamp, txnId);
  await enqueueSync(db, 'mobile_money_txn', txnId, 'update', { id: txnId, status: 'matched', updatedAt: stamp });
}

/** A payment that was not a sale at all: dismissed, kept for the audit trail. */
export async function ignorePayment(db: SQLiteDatabase, txnId: string): Promise<void> {
  const stamp = nowIso();
  await db.withTransactionAsync(() => ignorePaymentIn(db, txnId, stamp));
}

async function ignorePaymentIn(db: SQLiteDatabase, txnId: string, stamp: string): Promise<void> {
  await db.runAsync("UPDATE mobile_money_txn SET status = 'ignored', updated_at = ? WHERE id = ?", stamp, txnId);
  await enqueueSync(db, 'mobile_money_txn', txnId, 'update', { id: txnId, status: 'ignored', updatedAt: stamp });
}

/**
 * Demo helper (#20). Real provider messages cannot be triggered on cue, so this
 * fabricates the two messages the demo needs: one that matches the newest
 * unreconciled mobile money sale, and one that belongs to no sale.
 *
 * References are optional at the counter, so the matching message copies the
 * sale's reference when it has one and carries none when it doesn't, which is
 * exactly what the matcher pairs.
 */
export async function injectDemoMessages(
  db: SQLiteDatabase,
  day: string = todayLocal()
): Promise<{ matched: number; orphan: number }> {
  const [start, end] = localDayBounds(day);
  const stamp = nowIso();

  const pending = await db.getFirstAsync<{
    amount: number;
    reference: string | null;
    provider: 'MTN' | 'Airtel' | 'Zamtel';
  }>(
    `SELECT p.amount, p.mobile_money_reference AS reference, p.provider
       FROM payment p
       JOIN sale s ON s.id = p.sale_id
      WHERE p.method = 'mobile_money'
        AND p.confirmed_at IS NULL
        AND s.status = 'active'
        AND s.reconcile_status <> 'matched'
        AND ${inRange('s.created_at')}
        AND NOT EXISTS (
          SELECT 1 FROM mobile_money_txn t
           WHERE t.status <> 'ignored'
             AND (t.reference = p.mobile_money_reference
                  OR (p.mobile_money_reference IS NULL AND t.reference IS NULL
                      AND t.amount = p.amount AND t.provider = p.provider))
        )
      ORDER BY s.created_at DESC
      LIMIT 1`,
    start,
    end
  );

  let matched = 0;
  if (pending) {
    const refText = pending.reference ? ` Ref ${pending.reference}.` : '';
    await db.runAsync(
      `INSERT INTO mobile_money_txn (id, provider, amount, sender, reference, received_at, raw_message, parsed, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'unmatched', ?, ?)`,
      newId('mm'),
      pending.provider,
      pending.amount,
      'Demo customer',
      pending.reference,
      stamp,
      `You have received K${(pending.amount / 100).toFixed(2)}.${refText}`,
      stamp,
      stamp
    );
    matched = 1;
  }

  const orphan = await db.getFirstAsync<{ id: string }>(
    `SELECT t.id
       FROM mobile_money_txn t
      WHERE t.status = 'unmatched'
        AND t.reference LIKE 'ZAM-DEMO-%'
        AND ${inRange('t.received_at')}
      LIMIT 1`,
    start,
    end
  );

  let orphanCreated = 0;
  if (!orphan) {
    const reference = `ZAM-DEMO-${Date.now().toString(36).toUpperCase()}`;
    await db.runAsync(
      `INSERT INTO mobile_money_txn (id, provider, amount, sender, reference, received_at, raw_message, parsed, status, created_at, updated_at)
       VALUES (?, 'Zamtel', 45000, 'Grace Phiri', ?, ?, ?, 1, 'unmatched', ?, ?)`,
      newId('mm'),
      reference,
      stamp,
      `Zamtel Money: You have received K450.00 from Grace Phiri. Transaction ID ${reference}.`,
      stamp,
      stamp
    );
    orphanCreated = 1;
  }

  return { matched, orphan: orphanCreated };
}

/**
 * Raw rows for the Insights screen: active sales, their lines and payments
 * from `since` onwards (covering the period and the one before it), plus
 * what is on the shelf now. The sums happen in core/insights.ts.
 */
/** The local days in [first, last] that had at least one sale, for the calendar. */
export async function saleDays(db: SQLiteDatabase, first: string, last: string): Promise<string[]> {
  const [since] = localDayBounds(first);
  const [, until] = localDayBounds(last);
  const rows = await db.getAllAsync<{ createdAt: string }>(
    `SELECT created_at AS createdAt
       FROM sale
      WHERE status = 'active' AND julianday(created_at) >= julianday(?) AND julianday(created_at) < julianday(?)`,
    since,
    until
  );
  return [...new Set(rows.map((row) => todayLocal(new Date(row.createdAt))))];
}

export async function insightRows(db: SQLiteDatabase, since: string): Promise<InsightRows> {
  const sales = await db.getAllAsync<InsightRows['sales'][number]>(
    `SELECT id, created_at AS createdAt, total
       FROM sale
      WHERE status = 'active' AND julianday(created_at) >= julianday(?)`,
    since
  );
  const lines = await db.getAllAsync<InsightRows['lines'][number]>(
    `SELECT l.sale_id AS saleId, s.created_at AS createdAt, p.id AS productId, p.name AS productName,
            l.quantity, l.buy_price AS buyPrice, l.final_price AS finalPrice
       FROM sale_line l
       JOIN sale s ON s.id = l.sale_id
       JOIN product_variant v ON v.id = l.variant_id
       JOIN product p ON p.id = v.product_id
      WHERE s.status = 'active' AND julianday(s.created_at) >= julianday(?)`,
    since
  );
  const payments = await db.getAllAsync<InsightRows['payments'][number]>(
    `SELECT s.created_at AS createdAt, pay.method, pay.provider, pay.amount
       FROM payment pay
       JOIN sale s ON s.id = pay.sale_id
      WHERE s.status = 'active' AND julianday(s.created_at) >= julianday(?)`,
    since
  );
  const stock = await db.getAllAsync<InsightRows['stock'][number]>(
    `SELECT p.id AS productId, p.name AS productName,
            SUM(MAX(COALESCE(st.quantity, 0), 0)) AS units,
            SUM(MAX(COALESCE(st.quantity, 0), 0) * v.buy_price) AS value
       FROM product p
       JOIN product_variant v ON v.product_id = p.id
       LEFT JOIN variant_stock st ON st.variant_id = v.id
      WHERE p.archived_at IS NULL
      GROUP BY p.id, p.name`
  );
  return { sales, lines, payments, stock };
}

export interface PaymentMessageInput {
  provider: 'MTN' | 'Airtel' | 'Zamtel';
  amount: Ngwee;
  reference?: string;
  sender?: string;
  /** When the money arrived; defaults to now (the owner pastes it straight away). */
  receivedAt?: string;
  /** The text as pasted, kept so the owner can check what was read. */
  rawMessage: string;
  /** False when the owner typed the amount because the text could not be read. */
  parsed: boolean;
}

export class DuplicateMessageError extends Error {
  constructor() {
    super('This payment message was already added.');
    this.name = 'DuplicateMessageError';
  }
}

/**
 * Saves a provider "you have received" message that the owner pasted, so the
 * next reconciliation run can pair it with a sale. The same reference pasted
 * twice is refused, so one payment can never settle two sales.
 */
export async function addPaymentMessage(db: SQLiteDatabase, input: PaymentMessageInput): Promise<string> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new Error('Enter the amount received.');
  const reference = input.reference?.trim() || null;
  if (reference) {
    const existing = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM mobile_money_txn WHERE UPPER(REPLACE(reference, ' ', '')) = ? LIMIT 1`,
      reference.toUpperCase().replace(/\s+/g, '')
    );
    if (existing) throw new DuplicateMessageError();
  }

  const stamp = nowIso();
  const row = {
    id: newId('mm'),
    provider: input.provider,
    amount: input.amount,
    sender: input.sender?.trim() || null,
    reference,
    receivedAt: input.receivedAt ?? stamp,
    rawMessage: input.rawMessage.trim(),
    parsed: input.parsed,
    status: 'unmatched',
    createdAt: stamp,
    updatedAt: stamp,
  };
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO mobile_money_txn (id, provider, amount, sender, reference, received_at, raw_message, parsed, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unmatched', ?, ?)`,
      row.id,
      row.provider,
      row.amount,
      row.sender,
      row.reference,
      row.receivedAt,
      row.rawMessage,
      row.parsed ? 1 : 0,
      stamp,
      stamp
    );
    await enqueueSync(db, 'mobile_money_txn', row.id, 'create', row);
  });
  return row.id;
}

// ---- Money out, the day close and answered items --------------------------

/** Who is acting. Every write below checks their role before it touches a row. */
export interface Actor {
  id: string;
  name: string;
  role: Role;
}

export interface Expense {
  id: string;
  category: ExpenseCategory;
  amount: Ngwee;
  paidFrom: PaidFrom;
  provider: Provider | null;
  note: string | null;
  spentAt: string;
  status: ExpenseStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseInput {
  category: ExpenseCategory;
  amount: Ngwee;
  paidFrom: PaidFrom;
  /** Mobile money only. */
  provider?: Provider;
  note?: string;
  /** Defaults to now. */
  spentAt?: string;
}

export interface OwnerDrawing {
  id: string;
  kind: 'owner_drawing';
  amount: Ngwee;
  note: string | null;
  at: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

const EXPENSE_COLUMNS = `e.id, e.category, e.amount, e.paid_from AS paidFrom, e.provider, e.note, e.spent_at AS spentAt,
  e.status, e.reviewed_by AS reviewedBy, e.reviewed_at AS reviewedAt, e.created_by AS createdBy,
  e.created_by_name AS createdByName, e.created_at AS createdAt, e.updated_at AS updatedAt`;

function assertAmount(amount: Ngwee): void {
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_PRICE_NGWEE) {
    throw new Error('Enter an amount above K0');
  }
}

/** The server's note columns hold 255 characters. */
const cleanNote = (note: string | undefined) => note?.trim().slice(0, 255) || null;

/**
 * Writes down money spent on the shop. The owner's own entry counts at once;
 * a staff claim waits for the owner. Cash leaves the drawer either way.
 */
export async function createExpense(db: SQLiteDatabase, actor: Actor, input: ExpenseInput): Promise<Expense> {
  assertCan(actor.role, 'expense.record');
  assertAmount(input.amount);
  if (!EXPENSE_CATEGORIES.includes(input.category)) throw new Error('Pick what the money was spent on');
  if (input.paidFrom !== 'cash' && input.paidFrom !== 'mobile_money') throw new Error('Pick how it was paid');

  const stamp = nowIso();
  const reviewed = can(actor.role, 'expense.approve');
  const expense: Expense = {
    id: newId('exp'),
    category: input.category,
    amount: input.amount,
    paidFrom: input.paidFrom,
    provider: input.paidFrom === 'mobile_money' ? input.provider ?? null : null,
    note: cleanNote(input.note),
    spentAt: input.spentAt ?? stamp,
    status: reviewed ? 'approved' : 'pending',
    reviewedBy: reviewed ? actor.id : null,
    reviewedAt: reviewed ? stamp : null,
    createdBy: actor.id,
    createdByName: actor.name.trim() || null,
    createdAt: stamp,
    updatedAt: stamp,
  };

  await db.withTransactionAsync(async () => {
    await assertDayOpen(db, todayLocal(new Date(expense.spentAt)));
    await db.runAsync(
      `INSERT INTO expense (id, category, amount, paid_from, provider, note, spent_at, status, reviewed_by,
         reviewed_at, created_by, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      expense.id,
      expense.category,
      expense.amount,
      expense.paidFrom,
      expense.provider,
      expense.note,
      expense.spentAt,
      expense.status,
      expense.reviewedBy,
      expense.reviewedAt,
      expense.createdBy,
      expense.createdByName,
      stamp,
      stamp
    );
    await enqueueSync(db, 'expense', expense.id, 'create', expense);
  });
  return expense;
}

/** Newest first. Someone who cannot review sees only what they wrote down. */
export async function listExpensesForDay(
  db: SQLiteDatabase,
  day: string,
  viewer: Pick<Actor, 'id' | 'role'>
): Promise<Expense[]> {
  const [start, end] = localDayBounds(day);
  const everyone = can(viewer.role, 'expense.approve');
  return db.getAllAsync<Expense>(
    `SELECT ${EXPENSE_COLUMNS} FROM expense e
      WHERE ${inRange('e.spent_at')} ${everyone ? '' : 'AND e.created_by = ?'}
      ORDER BY julianday(e.spent_at) DESC, e.id DESC`,
    ...(everyone ? [start, end] : [start, end, viewer.id])
  );
}

/** Claims waiting for the owner, from any day, oldest first. */
export async function listPendingExpenses(
  db: SQLiteDatabase,
  viewer: Pick<Actor, 'id' | 'role'>
): Promise<Expense[]> {
  const everyone = can(viewer.role, 'expense.approve');
  return db.getAllAsync<Expense>(
    `SELECT ${EXPENSE_COLUMNS} FROM expense e
      WHERE e.status = 'pending' ${everyone ? '' : 'AND e.created_by = ?'}
      ORDER BY julianday(e.spent_at), e.id`,
    ...(everyone ? [] : [viewer.id])
  );
}

/**
 * The owner's decision on a claim: a shop expense, or not. Either way the cash
 * stays out of the drawer; only profit changes. It can be decided again.
 */
export async function reviewExpense(
  db: SQLiteDatabase,
  actor: Actor,
  expenseId: string,
  decision: 'approved' | 'rejected'
): Promise<void> {
  assertCan(actor.role, 'expense.approve');
  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    const changed = await db.runAsync(
      'UPDATE expense SET status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?',
      decision,
      actor.id,
      stamp,
      stamp,
      expenseId
    );
    if (changed.changes === 0) throw new Error('That expense is no longer here');
    const row = await db.getFirstAsync<Expense>(`SELECT ${EXPENSE_COLUMNS} FROM expense e WHERE e.id = ?`, expenseId);
    await enqueueSync(db, 'expense', expenseId, 'update', row);
  });
}

/** Cash the owner took from the drawer for themselves. Not a shop cost. */
export async function createOwnerDrawing(
  db: SQLiteDatabase,
  actor: Actor,
  input: { amount: Ngwee; note?: string; at?: string }
): Promise<OwnerDrawing> {
  // Only the owner decides what money leaves the business.
  assertCan(actor.role, 'expense.approve');
  assertAmount(input.amount);
  const stamp = nowIso();
  const drawing: OwnerDrawing = {
    id: newId('mv'),
    kind: 'owner_drawing',
    amount: input.amount,
    note: cleanNote(input.note),
    at: input.at ?? stamp,
    createdBy: actor.id,
    createdAt: stamp,
    updatedAt: stamp,
  };
  await db.withTransactionAsync(async () => {
    await assertDayOpen(db, todayLocal(new Date(drawing.at)));
    await db.runAsync(
      `INSERT INTO money_movement (id, kind, amount, note, at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      drawing.id,
      drawing.kind,
      drawing.amount,
      drawing.note,
      drawing.at,
      drawing.createdBy,
      stamp,
      stamp
    );
    await enqueueSync(db, 'money_movement', drawing.id, 'create', drawing);
  });
  return drawing;
}

export async function listDrawingsForDay(db: SQLiteDatabase, day: string): Promise<OwnerDrawing[]> {
  const [start, end] = localDayBounds(day);
  return db.getAllAsync<OwnerDrawing>(
    `SELECT id, kind, amount, note, at, created_by AS createdBy, created_at AS createdAt, updated_at AS updatedAt
       FROM money_movement
      WHERE ${inRange('at')}
      ORDER BY julianday(at) DESC, id DESC`,
    start,
    end
  );
}

export interface ReconciliationItem {
  id: string;
  kind: ReconcileItemKind;
  /** The payment id for a sale, the message id for a payment with no sale. */
  refId: string;
  /** The local day of the sale or message. */
  day: string;
  status: ReconcileItemStatus;
  reason: ResolveReason | null;
  note: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const ITEM_COLUMNS = `id, kind, ref_id AS refId, day, status, reason, note, resolved_by AS resolvedBy,
  resolved_at AS resolvedAt, created_at AS createdAt, updated_at AS updatedAt`;

export async function listReconciliationItems(
  db: SQLiteDatabase,
  filter: { day?: string; status?: ReconcileItemStatus } = {}
): Promise<ReconciliationItem[]> {
  const where = [filter.day ? 'day = ?' : null, filter.status ? 'status = ?' : null].filter(Boolean);
  return db.getAllAsync<ReconciliationItem>(
    `SELECT ${ITEM_COLUMNS} FROM reconciliation_item
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY day, created_at, id`,
    ...[filter.day, filter.status].filter((value): value is string => Boolean(value))
  );
}

/** The sale or message an item is about, and the day it belongs to. */
async function itemTarget(
  db: SQLiteDatabase,
  kind: ReconcileItemKind,
  refId: string
): Promise<{ day: string; saleId: string } | null> {
  const row =
    kind === 'payment_no_sale'
      ? await db.getFirstAsync<{ at: string; saleId: string }>(
          `SELECT received_at AS at, '' AS saleId FROM mobile_money_txn WHERE id = ?`,
          refId
        )
      : await db.getFirstAsync<{ at: string; saleId: string }>(
          'SELECT s.created_at AS at, s.id AS saleId FROM payment p JOIN sale s ON s.id = p.sale_id WHERE p.id = ?',
          refId
        );
  return row ? { day: todayLocal(new Date(row.at)), saleId: row.saleId } : null;
}

/** One row per thing, with the same id on every phone, so a second answer replaces the first. */
async function writeItem(
  db: SQLiteDatabase,
  input: {
    kind: ReconcileItemKind;
    refId: string;
    day: string;
    status: ReconcileItemStatus;
    reason: ResolveReason | null;
    note: string | null;
    resolvedBy: string | null;
  },
  stamp: string
): Promise<void> {
  const id = `ri_${input.refId}`;
  const existed = await db.getFirstAsync('SELECT 1 FROM reconciliation_item WHERE id = ?', id);
  await db.runAsync(
    `INSERT INTO reconciliation_item (id, kind, ref_id, day, status, reason, note, resolved_by, resolved_at,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       kind = excluded.kind, day = excluded.day, status = excluded.status, reason = excluded.reason,
       note = excluded.note, resolved_by = excluded.resolved_by, resolved_at = excluded.resolved_at,
       updated_at = excluded.updated_at`,
    id,
    input.kind,
    input.refId,
    input.day,
    input.status,
    input.reason,
    input.note,
    input.resolvedBy,
    input.resolvedBy ? stamp : null,
    stamp,
    stamp
  );
  const row = await db.getFirstAsync<ReconciliationItem>(
    `SELECT ${ITEM_COLUMNS} FROM reconciliation_item WHERE id = ?`,
    id
  );
  await enqueueSync(db, 'reconciliation_item', id, existed ? 'update' : 'create', row);
}

/** What a cancelled sale says about why, when the answer is what cancelled it. */
const VOID_REASONS: Partial<Record<ResolveReason, string>> = {
  duplicate: 'Recorded twice',
  staff_error: 'Staff error',
  not_a_sale: 'No payment received',
};

/**
 * The owner answers an open item with a reason. The records behind it change as
 * the reason says (see resolutionEffect), and who answered, when and why is
 * kept, all in one transaction.
 */
export async function resolveReconciliationItem(
  db: SQLiteDatabase,
  actor: Actor,
  input: {
    kind: ReconcileItemKind;
    refId: string;
    reason: ResolveReason;
    note?: string;
    /** The message that paid, when a sale had more than one to choose from. */
    txnId?: string;
  }
): Promise<void> {
  assertCan(actor.role, 'reconcile.resolve');
  if (!RESOLVE_REASONS.includes(input.reason)) throw new Error('Pick a reason');
  const effect = resolutionEffect(input.kind, input.reason);
  if (effect === 'pair' && !input.txnId) throw new Error('Pick the message that paid for this sale');
  const stamp = nowIso();

  await db.withTransactionAsync(async () => {
    const target = await itemTarget(db, input.kind, input.refId);
    if (!target) throw new Error('That item is no longer here');
    if (effect === 'mark_paid') await markSalePaidIn(db, target.saleId, stamp);
    if (effect === 'pair') await pairPaymentIn(db, input.refId, input.txnId!, stamp);
    if (effect === 'void') await voidSaleIn(db, target.saleId, VOID_REASONS[input.reason] ?? input.reason, stamp);
    if (effect === 'ignore') await ignorePaymentIn(db, input.refId, stamp);
    await writeItem(
      db,
      {
        kind: input.kind,
        refId: input.refId,
        day: target.day,
        status: 'resolved',
        reason: input.reason,
        note: cleanNote(input.note),
        resolvedBy: actor.id,
      },
      stamp
    );
  });
}

/** Cash came in or went out after the count, so the day cannot be closed on it. */
export class RecountNeededError extends Error {
  constructor() {
    super('Money came in or went out after the count. Count the cash again.');
    this.name = 'RecountNeededError';
  }
}

export interface AcceptedItem {
  kind: ReconcileItemKind;
  refId: string;
  reason: ResolveReason;
  note?: string;
}

interface CloseRow {
  id: string;
  openingFloat: number;
  countedCash: number | null;
  expectedCash: number;
  note: string | null;
  countedBy: string | null;
  status: 'open' | 'closed';
  closedAt: string | null;
  closedBy: string | null;
  tolerance: number;
  createdAt: string;
  /** Once counted, when the count was saved. Closing leaves it alone. */
  updatedAt: string;
}

const closeRow = (db: SQLiteDatabase, day: string) =>
  db.getFirstAsync<CloseRow>(
    `SELECT id, opening_float AS openingFloat, counted_cash AS countedCash, expected_cash AS expectedCash, note,
            counted_by AS countedBy, status, closed_at AS closedAt, closed_by AS closedBy, tolerance,
            created_at AS createdAt, updated_at AS updatedAt
       FROM reconciliation WHERE day = ?`,
    day
  );

async function queueClose(db: SQLiteDatabase, day: string): Promise<void> {
  const row = (await closeRow(db, day))!;
  await enqueueSync(db, 'reconciliation', row.id, 'update', { ...row, day, note: row.note ?? '' });
}

/**
 * Closes the day on its cash count. The figures are fixed from here: matching
 * may still run, but nothing rewrites them. Items given a reason are accepted
 * as they are; the others stay in the open queue.
 */
export async function closeDay(
  db: SQLiteDatabase,
  actor: Actor,
  day: string = todayLocal(),
  { tolerance = 0, accept = [] }: { tolerance?: Ngwee; accept?: readonly AcceptedItem[] } = {}
): Promise<void> {
  assertCan(actor.role, 'reconciliation.close');
  if (!Number.isInteger(tolerance) || tolerance < 0) throw new Error('Enter an amount of K0 or more');
  const stamp = nowIso();

  await db.withTransactionAsync(async () => {
    const row = await closeRow(db, day);
    if (!row || row.countedCash === null) throw new Error('Count the cash before closing the day');
    if (row.status === 'closed') throw new DayClosedError();
    // Only today's drawer can be counted again; a past day closes on the count it has.
    if (day === todayLocal() && (await cashMovedAfter(db, day, row.updatedAt))) throw new RecountNeededError();

    const moves = await cashMovesFor(db, day, row.updatedAt);
    const { expected } = cashFlow(row.openingFloat, moves.cashSales, moves.cashOut, row.countedCash, tolerance);
    await db.runAsync(
      `UPDATE reconciliation SET status = 'closed', closed_at = ?, closed_by = ?, tolerance = ?, expected_cash = ?
        WHERE id = ?`,
      stamp,
      actor.id,
      tolerance,
      expected,
      row.id
    );
    for (const item of accept) {
      if (!RESOLVE_REASONS.includes(item.reason)) throw new Error('Pick a reason');
      const target = await itemTarget(db, item.kind, item.refId);
      if (!target) throw new Error('That item is no longer here');
      await writeItem(
        db,
        {
          kind: item.kind,
          refId: item.refId,
          day: target.day,
          status: 'accepted',
          reason: item.reason,
          note: cleanNote(item.note),
          resolvedBy: actor.id,
        },
        stamp
      );
    }
    await queueClose(db, day);
  });
}

/** Opens a closed day again. Items accepted with that close are open once more. */
export async function reopenDay(db: SQLiteDatabase, actor: Actor, day: string): Promise<void> {
  assertCan(actor.role, 'reconciliation.close');
  const stamp = nowIso();
  await db.withTransactionAsync(async () => {
    const changed = await db.runAsync(
      `UPDATE reconciliation SET status = 'open', closed_at = NULL, closed_by = NULL
        WHERE day = ? AND status = 'closed'`,
      day
    );
    if (changed.changes === 0) throw new Error('That day is not closed');
    for (const item of await listReconciliationItems(db, { day, status: 'accepted' })) {
      await writeItem(db, { ...item, status: 'open', resolvedBy: null }, stamp);
    }
    await queueClose(db, day);
  });
}

// ---- The open queue, the receipt and past days -----------------------------

/** Something that does not add up and nobody has answered yet. */
export interface OpenItem {
  kind: ReconcileItemKind;
  /** The payment id for a sale, the message id for a payment with no sale. */
  refId: string;
  /** The sale's id; empty for a message. */
  saleId: string;
  /** The local day of the sale or message. */
  day: string;
  at: string;
  amount: Ngwee;
  provider: string | null;
}

/** Items the owner has already answered, or accepted at a close. */
async function answeredRefs(db: SQLiteDatabase): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ refId: string }>(
    "SELECT ref_id AS refId FROM reconciliation_item WHERE status <> 'open'"
  );
  return new Set(rows.map((row) => row.refId));
}

/**
 * Every open item, from any day, oldest first. It reads what matching has
 * already stored and decides nothing, so it is safe from any screen. A message
 * that could pay a waiting sale is shown with that sale, not on its own.
 */
export async function listOpenItems(db: SQLiteDatabase, windowMinutes = 30): Promise<OpenItem[]> {
  const answered = await answeredRefs(db);
  const sales = await db.getAllAsync<{
    paymentId: string;
    saleId: string;
    amount: number;
    provider: string | null;
    reference: string | null;
    at: string;
  }>(
    `SELECT p.id AS paymentId, p.sale_id AS saleId, p.amount, p.provider, p.mobile_money_reference AS reference,
            s.created_at AS at
       FROM payment p
       JOIN sale s ON s.id = p.sale_id
      WHERE p.method = 'mobile_money' AND s.status = 'active' AND s.reconcile_status <> 'matched'
        AND p.confirmed_at IS NULL AND p.matched_txn_id IS NULL`
  );
  const messages = await db.getAllAsync<{
    id: string;
    amount: number;
    provider: string;
    reference: string | null;
    at: string;
  }>(
    `SELECT id, amount, provider, reference, received_at AS at
       FROM mobile_money_txn
      WHERE status <> 'ignored'
        AND NOT EXISTS (SELECT 1 FROM payment p JOIN sale s ON s.id = p.sale_id
                         WHERE p.matched_txn_id = mobile_money_txn.id AND s.status = 'active')`
  );

  const claimed = new Set<string>();
  const items: OpenItem[] = [];
  for (const sale of sales.filter((row) => !answered.has(row.paymentId))) {
    const candidate = {
      id: sale.paymentId,
      amount: sale.amount,
      reference: sale.reference ?? undefined,
      provider: sale.provider ?? undefined,
      at: sale.at,
    };
    const fitting = messages.filter((message) =>
      fitsSale(candidate, { ...message, reference: message.reference ?? undefined }, windowMinutes)
    );
    for (const message of fitting) claimed.add(message.id);
    items.push({
      kind: fitting.length > 0 ? 'needs_review' : 'sale_no_payment',
      refId: sale.paymentId,
      saleId: sale.saleId,
      day: todayLocal(new Date(sale.at)),
      at: sale.at,
      amount: sale.amount,
      provider: sale.provider,
    });
  }
  for (const message of messages) {
    if (claimed.has(message.id)) continue;
    items.push({
      kind: 'payment_no_sale',
      refId: message.id,
      saleId: '',
      day: todayLocal(new Date(message.at)),
      at: message.at,
      amount: message.amount,
      provider: message.provider,
    });
  }
  return items
    .filter((item) => !answered.has(item.refId))
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime() || a.refId.localeCompare(b.refId));
}

export interface AcceptedLine {
  item: ReconciliationItem;
  amount: Ngwee;
  provider: string | null;
}

/** Everything on one day's close receipt. */
export interface DayReceipt {
  day: string;
  closed: boolean;
  closedAt: string | null;
  closedByName: string | null;
  countedByName: string | null;
  countedAt: string | null;
  countedCash: Ngwee | null;
  note: string | null;
  openingFloat: Ngwee;
  /** Money in: what was sold that day, by how it was paid. */
  cashSales: Ngwee;
  mobileSales: Ngwee;
  /** Money out: every expense and drawing of the day. */
  expenses: Expense[];
  drawings: OwnerDrawing[];
  /** The drawer as counted: cash in and out up to the count. */
  drawerSales: Ngwee;
  drawerOut: Ngwee;
  expected: Ngwee;
  difference: Ngwee | null;
  status: CashStatus | null;
  tolerance: Ngwee;
  accepted: AcceptedLine[];
  stillOpen: OpenItem[];
  /** Something was recorded after the count, so the drawer figures leave it out. */
  changedAfter: boolean;
}

async function nameOf(db: SQLiteDatabase, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const row = await db.getFirstAsync<{ name: string }>(
    'SELECT name FROM owner WHERE id = ? UNION ALL SELECT name FROM staff WHERE id = ? LIMIT 1',
    id,
    id
  );
  return row?.name ?? null;
}

export async function dayReceipt(db: SQLiteDatabase, day: string, viewer: Actor): Promise<DayReceipt> {
  // The receipt shows the day's totals, which are the owner's to see.
  assertCan(viewer.role, 'reconciliation.close');
  const row = await closeRow(db, day);
  const closed = row?.status === 'closed';
  const countedCash = row?.countedCash ?? null;
  const countedAt = row && countedCash !== null ? row.updatedAt : null;
  const openingFloat = row && countedCash !== null ? row.openingFloat : (await shopCash(db))?.cashFloat ?? 0;
  const tolerance = row?.tolerance ?? 0;

  const [start, end] = localDayBounds(day);
  const paid = await db.getAllAsync<{ method: PaymentInput['method']; total: number }>(
    `SELECT p.method, SUM(p.amount) AS total
       FROM payment p JOIN sale s ON s.id = p.sale_id
      WHERE s.status = 'active' AND ${inRange('s.created_at')}
      GROUP BY p.method`,
    start,
    end
  );
  const paidBy = (method: PaymentInput['method']) => paid.find((line) => line.method === method)?.total ?? 0;

  const moves = await cashMovesFor(db, day, countedAt ?? undefined);
  const live = cashFlow(openingFloat, moves.cashSales, moves.cashOut, countedCash ?? 0, tolerance);
  const expected = closed ? row.expectedCash : live.expected;
  const difference = countedCash === null ? null : countedCash - expected;
  const changedAfter =
    countedAt !== null && ((await cashMovedAfter(db, day, countedAt)) || live.expected !== expected);

  const accepted: AcceptedLine[] = [];
  for (const item of await listReconciliationItems(db, { day, status: 'accepted' })) {
    const target = await db.getFirstAsync<{ amount: number; provider: string | null }>(
      item.kind === 'payment_no_sale'
        ? 'SELECT amount, provider FROM mobile_money_txn WHERE id = ?'
        : 'SELECT amount, provider FROM payment WHERE id = ?',
      item.refId
    );
    accepted.push({ item, amount: target?.amount ?? 0, provider: target?.provider ?? null });
  }

  return {
    day,
    closed,
    closedAt: row?.closedAt ?? null,
    closedByName: await nameOf(db, row?.closedBy),
    countedByName: await nameOf(db, row?.countedBy),
    countedAt,
    countedCash,
    note: row?.note ?? null,
    openingFloat,
    cashSales: paidBy('cash'),
    mobileSales: paidBy('mobile_money'),
    expenses: await listExpensesForDay(db, day, viewer),
    drawings: await listDrawingsForDay(db, day),
    drawerSales: moves.cashSales,
    drawerOut: moves.cashOut,
    expected,
    difference,
    status: difference === null ? null : cashStatus(difference, tolerance),
    tolerance,
    accepted,
    stillOpen: (await listOpenItems(db)).filter((item) => item.day === day),
    changedAfter,
  };
}

export interface DayHistoryRow {
  day: string;
  closed: boolean;
  /** Null while the drawer was not counted. */
  difference: Ngwee | null;
  status: CashStatus | null;
  openCount: number;
}

/** Past days that had anything to them, newest first. */
export async function listDayHistory(
  db: SQLiteDatabase,
  today: string = todayLocal(),
  days = 30
): Promise<DayHistoryRow[]> {
  const since = addDaysIso(today, -days);
  const [sinceAt] = localDayBounds(since);
  const closes = await db.getAllAsync<{
    day: string;
    status: string;
    countedCash: number | null;
    expectedCash: number;
    tolerance: number;
  }>(
    `SELECT day, status, counted_cash AS countedCash, expected_cash AS expectedCash, tolerance
       FROM reconciliation WHERE day >= ? AND day < ?`,
    since,
    today
  );
  // A day with sales or spending belongs here even if Money was never opened on it.
  const activity = await db.getAllAsync<{ at: string }>(
    `SELECT created_at AS at FROM sale WHERE status = 'active' AND julianday(created_at) >= julianday(?)
     UNION ALL SELECT spent_at AS at FROM expense WHERE julianday(spent_at) >= julianday(?)
     UNION ALL SELECT at FROM money_movement WHERE julianday(at) >= julianday(?)`,
    sinceAt,
    sinceAt,
    sinceAt
  );
  const open = await listOpenItems(db);
  const busy = new Set([...activity.map((row) => todayLocal(new Date(row.at))), ...open.map((item) => item.day)]);
  const byDay = new Map(closes.map((row) => [row.day, row]));

  return [...new Set([...byDay.keys(), ...busy])]
    .filter((day) => day >= since && day < today)
    .sort((a, b) => b.localeCompare(a))
    .map((day) => {
      const row = byDay.get(day);
      const difference = row && row.countedCash !== null ? row.countedCash - row.expectedCash : null;
      return {
        day,
        closed: row?.status === 'closed',
        difference,
        status: difference === null ? null : cashStatus(difference, row!.tolerance),
        openCount: open.filter((item) => item.day === day).length,
      };
    })
    // A day the app merely looked at, with nothing on it, is left out.
    .filter((row) => row.closed || row.difference !== null || busy.has(row.day));
}

/** Money in and out over whole local days, from `fromDay` to `toDay` inclusive. */
export async function moneyStatement(
  db: SQLiteDatabase,
  viewer: Pick<Actor, 'role'>,
  fromDay: string,
  toDay: string
): Promise<PeriodStatement> {
  assertCan(viewer.role, 'money.insights');
  const [start] = localDayBounds(fromDay);
  const [, end] = localDayBounds(toDay);
  const sold = await db.getFirstAsync<{ salesTotal: number; costOfGoods: number }>(
    `SELECT
       COALESCE((SELECT SUM(total) FROM sale WHERE status = 'active' AND ${inRange('created_at')}), 0) AS salesTotal,
       COALESCE((SELECT SUM(l.buy_price * l.quantity) FROM sale_line l JOIN sale s ON s.id = l.sale_id
                  WHERE s.status = 'active' AND ${inRange('s.created_at')}), 0) AS costOfGoods`,
    start,
    end,
    start,
    end
  );
  const expenses = await db.getAllAsync<Pick<Expense, 'category' | 'amount' | 'paidFrom' | 'status'>>(
    `SELECT category, amount, paid_from AS paidFrom, status FROM expense WHERE ${inRange('spent_at')}`,
    start,
    end
  );
  const drawings = await db.getAllAsync<{ amount: number }>(
    `SELECT amount FROM money_movement WHERE ${inRange('at')}`,
    start,
    end
  );
  return periodStatement({
    salesTotal: sold?.salesTotal ?? 0,
    costOfGoods: sold?.costOfGoods ?? 0,
    expenses,
    drawings,
  });
}

// ---- Smart Invoice (simulated ZRA bridge) ----------------------------------

export type SmartInvoiceReceipt = {
  id: string;
  saleId: string;
  receiptType: 'S' | 'R';
  invoiceNo: number;
  originalInvoiceNo: number;
  resultCode: string;
  resultMessage?: string;
  receiptNo?: number;
  receiptSignature?: string;
  sdcId?: string;
  mrcNo?: string;
  publishedAt?: string;
  simulated: boolean;
};

export type SmartInvoiceLinkInfo = {
  tpin: string;
  sdcId: string;
  connectedAt: string;
  simulated: boolean;
};

const SMART_INVOICE_LINK_KEY = 'smartInvoice.link';

export async function listSmartInvoiceReceipts(
  db: SQLiteDatabase,
  saleId: string
): Promise<SmartInvoiceReceipt[]> {
  const rows = await db.getAllAsync<{
    id: string;
    saleId: string;
    receiptType: 'S' | 'R';
    invoiceNo: number;
    originalInvoiceNo: number;
    resultCode: string;
    resultMessage: string | null;
    receiptNo: number | null;
    receiptSignature: string | null;
    sdcId: string | null;
    mrcNo: string | null;
    publishedAt: string | null;
    simulated: number;
  }>(
    `SELECT id, sale_id AS saleId, receipt_type AS receiptType, invoice_no AS invoiceNo,
            original_invoice_no AS originalInvoiceNo, result_code AS resultCode,
            result_message AS resultMessage, receipt_no AS receiptNo,
            receipt_signature AS receiptSignature, sdc_id AS sdcId, mrc_no AS mrcNo,
            published_at AS publishedAt, simulated
       FROM smart_invoice_receipt
      WHERE sale_id = ?
      ORDER BY receipt_type DESC`,
    saleId
  );
  return rows.map((row) => ({
    ...row,
    resultMessage: row.resultMessage ?? undefined,
    receiptNo: row.receiptNo ?? undefined,
    receiptSignature: row.receiptSignature ?? undefined,
    sdcId: row.sdcId ?? undefined,
    mrcNo: row.mrcNo ?? undefined,
    publishedAt: row.publishedAt ?? undefined,
    simulated: row.simulated === 1,
  }));
}

/** Connected when the owner linked the shop on this phone, or any receipt has arrived. */
export async function getSmartInvoiceLink(db: SQLiteDatabase): Promise<SmartInvoiceLinkInfo | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    SMART_INVOICE_LINK_KEY
  );
  if (row) {
    try {
      return JSON.parse(row.value) as SmartInvoiceLinkInfo;
    } catch {
      // Fall through to the receipts check.
    }
  }
  const receipt = await db.getFirstAsync<{ sdcId: string | null; publishedAt: string | null; simulated: number }>(
    'SELECT sdc_id AS sdcId, published_at AS publishedAt, simulated FROM smart_invoice_receipt LIMIT 1'
  );
  return receipt
    ? { tpin: '', sdcId: receipt.sdcId ?? '', connectedAt: receipt.publishedAt ?? '', simulated: receipt.simulated === 1 }
    : null;
}

export async function saveSmartInvoiceLink(db: SQLiteDatabase, link: SmartInvoiceLinkInfo): Promise<void> {
  await db.runAsync(
    `INSERT INTO sync_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    SMART_INVOICE_LINK_KEY,
    JSON.stringify(link)
  );
}

// --- TaxMate chat (this phone only) ------------------------------------------

export interface LocalTaxMateSuggestion {
  id: number;
  question: string;
}

export interface LocalTaxMateMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestions?: LocalTaxMateSuggestion[];
  createdAt: string;
}

/** A chat; title is '' until the owner's first question names it. */
export interface LocalTaxMateConversation {
  id: string;
  title: string;
  updatedAt: string;
}

export async function listTaxMateConversations(db: SQLiteDatabase, ownerId: string): Promise<LocalTaxMateConversation[]> {
  return db.getAllAsync<LocalTaxMateConversation>(
    `SELECT id, title, updated_at AS updatedAt FROM taxmate_conversation
      WHERE owner_id = ? ORDER BY updated_at DESC, rowid DESC`,
    ownerId
  );
}

export async function createTaxMateConversation(db: SQLiteDatabase, ownerId: string): Promise<string> {
  const id = newId('chat');
  const stamp = nowIso();
  await db.runAsync(
    "INSERT INTO taxmate_conversation (id, owner_id, title, created_at, updated_at) VALUES (?, ?, '', ?, ?)",
    id,
    ownerId,
    stamp,
    stamp
  );
  return id;
}

export async function loadTaxMateMessages(
  db: SQLiteDatabase,
  ownerId: string,
  conversationId: string
): Promise<LocalTaxMateMessage[]> {
  const rows = await db.getAllAsync<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    suggestionsJson: string | null;
    createdAt: string;
  }>(
    `SELECT m.id, m.role, m.content, m.suggestions_json AS suggestionsJson, m.created_at AS createdAt
       FROM taxmate_message m JOIN taxmate_conversation c ON c.id = m.conversation_id
      WHERE c.owner_id = ? AND c.id = ?
      ORDER BY m.created_at, m.rowid`,
    ownerId,
    conversationId
  );
  return rows.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.createdAt,
    suggestions: parseSuggestions(row.suggestionsJson),
  }));
}

function parseSuggestions(value: string | null): LocalTaxMateSuggestion[] | undefined {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as LocalTaxMateSuggestion[]) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Adds a message; the owner's first question becomes the chat's title.
 * No transaction: the chat screen saves a question and its answer without
 * waiting in between, and two transactions cannot overlap on one connection.
 * Each statement is atomic on its own.
 */
export async function appendTaxMateMessage(
  db: SQLiteDatabase,
  ownerId: string,
  conversationId: string,
  message: Pick<LocalTaxMateMessage, 'role' | 'content' | 'suggestions'>
): Promise<void> {
  const stamp = nowIso();
  const inserted = await db.runAsync(
    `INSERT INTO taxmate_message (id, conversation_id, role, content, suggestions_json, created_at)
     SELECT ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM taxmate_conversation WHERE id = ? AND owner_id = ?)`,
    newId('chatmsg'),
    conversationId,
    message.role,
    message.content,
    message.suggestions?.length ? JSON.stringify(message.suggestions) : null,
    stamp,
    conversationId,
    ownerId
  );
  if (inserted.changes === 0) throw new Error('Chat not found for this account');
  await db.runAsync(
    `UPDATE taxmate_conversation
        SET title = CASE WHEN title = '' AND ? = 'user' THEN ? ELSE title END,
            updated_at = ?
      WHERE id = ? AND owner_id = ?`,
    message.role,
    message.content.trim().slice(0, 48),
    stamp,
    conversationId,
    ownerId
  );
}
