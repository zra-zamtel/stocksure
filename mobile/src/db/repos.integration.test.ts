import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeDatabase } from './migrate';
import { migrations } from './schema';
import {
  homePulse,
  closeDay,
  createExpense,
  createOwnerDrawing,
  DayClosedError,
  dayReceipt,
  listDayHistory,
  listOpenItems,
  moneyStatement,
  listDrawingsForDay,
  listExpensesForDay,
  listPendingExpenses,
  listReconciliationItems,
  RecountNeededError,
  reopenDay,
  resolveReconciliationItem,
  reviewExpense,
  type Actor,
  type ExpenseInput,
  completeOnboarding,
  createOwner,
  updateOwnerPhone,
  rekeyOwner,
  appendTaxMateMessage,
  createTaxMateConversation,
  listTaxMateConversations,
  loadTaxMateMessages,
  createProduct,
  createProductWithVariants,
  expiringVariants,
  createStaff,
  ensureTaxPeriod,
  findVariantByBarcode,
  getOnboardingState,
  getOwner,
  getSaleDetail,
  getShop,
  ignorePayment,
  injectDemoMessages,
  InsufficientStockError,
  listIdentities,
  listMovements,
  listProductsWithStock,
  listSales,
  listStaff,
  lowStockVariants,
  markSalePaid,
  markStaffFirstSignIn,
  openQuestionCount,
  pairPayment,
  recordTaxPaidElsewhere,
  reconcileDay,
  addPaymentMessage,
  DuplicateMessageError,
  recordSale,
  restockVariant,
  saveCashCount,
  saveCashFloat,
  saveMoneySettings,
  saveShopDetails,
  setProductPhoto,
  updateProduct,
  archiveProduct,
  setVariantBarcode,
  taxSnapshot,
  totalsForDay,
  updateOwnerPinHash,
  updateStaffPinHash,
  upsertOwnerFromServer,
  upsertStaffFromServer,
  voidSale,
  type RecordSaleInput,
} from './repos';
import { isInStoreBarcode, PermissionError, todayLocal, type TaxRules } from '@/core';
import { at, count, openBlankDb, openTestDb, stockOf, type TestDb } from '@/test/sqlite';

/**
 * Integration tests: the data layer against a real SQLite database with the
 * real migrations. Each test checks what lands in the tables, including the
 * sync outbox, not just what a function returns.
 */

const DAY = '2026-11-17';
const rules: TaxRules = {
  version: 1,
  rate: 0.04,
  threshold: 80_000_000,
  thresholdBasis: 'period',
  periodDays: 30,
  dueDaysAfterPeriod: 14,
  reminderDaysBefore: [7, 3, 0],
};

let db: TestDb;

beforeEach(async () => {
  db = await openTestDb();
});

afterEach(() => db.close());

async function shop(usesBarcodes = false) {
  await saveShopDetails(db, { name: 'Chiwala Fashions', profileId: 'fashion', town: 'Lusaka', language: 'en', usesBarcodes });
}

async function product(openingQuantity = 10, extra: Partial<Parameters<typeof createProduct>[1]> = {}) {
  return createProduct(db, { name: 'School shirt', buyPrice: 5000, sellPrice: 8000, openingQuantity, ...extra });
}

function cashSale(variantId: string, quantity = 1, createdAt = at(DAY, '10:00')): RecordSaleInput {
  return {
    recordedBy: 'staff-1',
    createdAt,
    lines: [{ variantId, quantity, buyPrice: 5000, sellPrice: 8000 }],
    payments: [{ method: 'cash', amount: 8000 * quantity }],
  };
}

function mobileSale(variantId: string, createdAt = at(DAY, '10:00'), reference?: string): RecordSaleInput {
  return {
    recordedBy: 'staff-1',
    createdAt,
    lines: [{ variantId, quantity: 1, buyPrice: 5000, sellPrice: 8000 }],
    payments: [{ method: 'mobile_money', amount: 8000, provider: 'MTN', reference }],
  };
}

async function message(amount: number, receivedAt: string, reference: string | null = null, provider = 'MTN') {
  const id = `mm_${Math.random().toString(36).slice(2)}`;
  await db.runAsync(
    `INSERT INTO mobile_money_txn (id, provider, amount, sender, reference, received_at, raw_message, parsed, status, created_at, updated_at)
     VALUES (?, ?, ?, 'Customer', ?, ?, 'raw', 1, 'unmatched', ?, ?)`,
    id,
    provider,
    amount,
    reference,
    receivedAt,
    receivedAt,
    receivedAt
  );
  return id;
}

async function saleStatus(saleId: string) {
  return (await db.getFirstAsync<{ s: string }>('SELECT reconcile_status AS s FROM sale WHERE id = ?', saleId))?.s;
}

async function txnStatus(txnId: string) {
  return (await db.getFirstAsync<{ s: string }>('SELECT status AS s FROM mobile_money_txn WHERE id = ?', txnId))?.s;
}

describe('IT-DB migrations and schema', () => {
  it('IT-DB-01 brings a fresh database to the latest version', async () => {
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(row?.user_version).toBe(migrations.length);
  });

  it('IT-DB-02 is safe to run again on every app start', async () => {
    await initializeDatabase(db);
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(row?.user_version).toBe(migrations.length);
  });

  it('IT-DB-03 refuses a database from a newer build', async () => {
    await db.execAsync(`PRAGMA user_version = ${migrations.length + 1}`);
    await expect(initializeDatabase(db)).rejects.toThrow(/newer than this build/);
  });

  it('IT-DB-04 rolls back a failed migration so the phone is never half-upgraded', async () => {
    const blank = openBlankDb();
    migrations.push('CREATE TABLE broken (;');
    try {
      await expect(initializeDatabase(blank)).rejects.toThrow();
      const row = await blank.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      expect(row?.user_version).toBe(migrations.length - 1);
    } finally {
      migrations.pop();
      blank.close();
    }
  });

  it('IT-DB-04b upgrades a v9 phone and backfills each shop profile from its type', async () => {
    const old = openBlankDb();
    try {
      await old.execAsync('PRAGMA foreign_keys = ON;');
      for (let version = 0; version < 9; version += 1) await old.execAsync(migrations[version]);
      await old.execAsync('PRAGMA user_version = 9;');
      const insert = (id: string, type: string) =>
        old.runAsync(
          `INSERT INTO shop (id, name, type, town, created_at, updated_at) VALUES (?, 'Shop', ?, 'Lusaka', 'x', 'x')`,
          id,
          type
        );
      await insert('s_clothes', 'clothes');
      await insert('s_shoes', 'shoes');
      await insert('s_general', 'general');
      await insert('s_other', 'other');

      await initializeDatabase(old);

      const rows = await old.getAllAsync<{ id: string; profile_id: string }>(
        'SELECT id, profile_id FROM shop ORDER BY id'
      );
      expect(rows).toEqual([
        { id: 's_clothes', profile_id: 'fashion' },
        { id: 's_general', profile_id: 'general' },
        { id: 's_other', profile_id: 'general' },
        { id: 's_shoes', profile_id: 'fashion' },
      ]);
    } finally {
      old.close();
    }
  });

  it('IT-DB-05 rejects a zero stock movement and an unknown reason', async () => {
    const { variantId } = await product();
    const insert = (qty: number, reason: string) =>
      db.runAsync(
        `INSERT INTO stock_movement (id, variant_id, quantity_change, reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'x', 'x')`,
        `m${Math.random()}`,
        variantId,
        qty,
        reason
      );
    await expect(insert(0, 'restock')).rejects.toThrow();
    await expect(insert(1, 'theft')).rejects.toThrow();
  });

  it('IT-DB-06 keeps barcodes unique but allows many products without one', async () => {
    await product(1, { barcode: '6001234500018' });
    await product(1, { name: 'No code A' });
    await product(1, { name: 'No code B' });
    await expect(
      db.runAsync(
        `INSERT INTO product_variant (id, product_id, barcode, buy_price, sell_price, created_at, updated_at)
         SELECT 'dup', product_id, '6001234500018', 0, 0, 'x', 'x' FROM product_variant LIMIT 1`
      )
    ).rejects.toThrow();
  });

  it('IT-DB-07 refuses a stock movement for a variant that does not exist', async () => {
    await expect(
      db.runAsync(
        `INSERT INTO stock_movement (id, variant_id, quantity_change, reason, created_at, updated_at)
         VALUES ('m1', 'nope', 1, 'opening', 'x', 'x')`
      )
    ).rejects.toThrow();
  });
});

describe('IT-ONB onboarding and account', () => {
  it('IT-ONB-01 creates the shop once and updates the same row afterwards', async () => {
    const first = await saveShopDetails(db, { name: ' Shop ', profileId: 'general', town: ' Ndola ', language: 'en', usesBarcodes: false });
    const second = await saveShopDetails(db, { name: 'Shop 2', profileId: 'fashion', town: 'Kitwe', language: 'ny', usesBarcodes: true });
    expect(second).toBe(first);
    expect(await count(db, 'shop')).toBe(1);
    expect(await getShop(db)).toMatchObject({ name: 'Shop 2', type: 'clothes', profileId: 'fashion', town: 'Kitwe', language: 'ny', usesBarcodes: true, onboardingCompleted: false });
    expect(await count(db, 'sync_queue', "entity = 'shop' AND operation = 'create'")).toBe(1);
    expect(await count(db, 'sync_queue', "entity = 'shop' AND operation = 'update'")).toBe(1);
  });

  it('IT-ONB-01b stores the profile and writes its legacy type for sync and USSD', async () => {
    await saveShopDetails(db, { name: 'Glow', profileId: 'health_beauty', town: 'Lusaka', language: 'en', usesBarcodes: true });
    expect(await getShop(db)).toMatchObject({ type: 'other', profileId: 'health_beauty' });
    const create = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'shop' AND operation = 'create'"
    );
    expect(JSON.parse(create?.payload ?? '{}')).toMatchObject({ type: 'other', profileId: 'health_beauty' });

    // A later edit (Settings) changes the profile and keeps the legacy mirror in step.
    await saveShopDetails(db, { name: 'Glow', profileId: 'bar', town: 'Lusaka', language: 'en', usesBarcodes: true });
    expect(await getShop(db)).toMatchObject({ type: 'other', profileId: 'bar' });
    const update = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'shop' AND operation = 'update'"
    );
    expect(JSON.parse(update?.payload ?? '{}')).toMatchObject({ type: 'other', profileId: 'bar' });
  });

  it('IT-ONB-01c falls back from the legacy type when a row has no usable profile', async () => {
    await saveShopDetails(db, { name: 'Old', profileId: 'fashion', town: 'Lusaka', language: 'en', usesBarcodes: false });
    await db.runAsync('UPDATE shop SET profile_id = NULL');
    expect((await getShop(db))?.profileId).toBe('fashion');
    await db.runAsync("UPDATE shop SET profile_id = 'restaurant', type = 'general'");
    expect((await getShop(db))?.profileId).toBe('general');
  });

  it('IT-ONB-02 requires the shop name; the town is optional', async () => {
    await expect(saveShopDetails(db, { name: '  ', profileId: 'general', town: 'Lusaka', language: 'en', usesBarcodes: false })).rejects.toThrow('Shop name');
    expect(await count(db, 'shop')).toBe(0);
    await saveShopDetails(db, { name: ' A ', profileId: 'general', town: ' ', language: 'en', usesBarcodes: false });
    const shop = await db.getFirstAsync<{ name: string; town: string; providers: string }>(
      'SELECT name, town, providers_json AS providers FROM shop'
    );
    expect(shop).toEqual({ name: 'A', town: '', providers: '["MTN","Airtel","Zamtel"]' });
  });

  it('IT-ONB-03 needs the shop before money settings', async () => {
    await expect(saveMoneySettings(db, { providers: ['MTN'], turnoverTaxRegistered: false })).rejects.toThrow();
  });

  it('IT-ONB-04 keeps only known providers, once each, and a blank TPIN as none', async () => {
    await shop();
    await saveMoneySettings(db, { providers: ['MTN', 'MTN', 'Bank', 'Zamtel'], turnoverTaxRegistered: true, tpin: '  ' });
    expect(await getShop(db)).toMatchObject({ providers: ['MTN', 'Zamtel'], turnoverTaxRegistered: true, tpin: undefined });
  });

  it('IT-ONB-05 rejects a TPIN that is not 10 digits', async () => {
    await shop();
    await expect(saveMoneySettings(db, { providers: [], turnoverTaxRegistered: true, tpin: '12345' })).rejects.toThrow('TPIN');
  });

  it('IT-ONB-06 creates one tax period per month however often it is asked', async () => {
    await ensureTaxPeriod(db, rules, DAY);
    await ensureTaxPeriod(db, rules, '2026-11-30');
    expect(await count(db, 'tax_period')).toBe(1);
    await ensureTaxPeriod(db, rules, '2026-12-01');
    expect(await count(db, 'tax_period')).toBe(2);
  });

  it('IT-ONB-06b names the period tax_<shopId>_<YYYY-MM>, the id the backend and USSD use', async () => {
    await shop();
    const shopRow = await db.getFirstAsync<{ id: string }>('SELECT id FROM shop');
    await ensureTaxPeriod(db, rules, DAY);
    const row = await db.getFirstAsync<{ id: string }>('SELECT id FROM tax_period');
    expect(row?.id).toBe(`tax_${shopRow?.id}_${DAY.slice(0, 7)}`);
  });

  it('IT-ONB-07 tracks onboarding progress through to completion', async () => {
    expect(await getOnboardingState(db)).toEqual({ hasShop: false, onboardingComplete: false, hasProducts: false });
    await expect(completeOnboarding(db)).rejects.toThrow();
    await shop();
    await product();
    await completeOnboarding(db);
    expect(await getOnboardingState(db)).toEqual({ hasShop: true, onboardingComplete: true, hasProducts: true });
  });

  it('IT-ONB-07b syncs the finished-setup flag so a restored shop does not repeat setup', async () => {
    await shop();
    await product();
    const before = await count(db, 'sync_queue', "entity = 'shop' AND operation = 'update'");

    await completeOnboarding(db);

    expect(await count(db, 'sync_queue', "entity = 'shop' AND operation = 'update'")).toBe(before + 1);
    const queued = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'shop' AND operation = 'update' ORDER BY created_at DESC, rowid DESC LIMIT 1"
    );
    expect(JSON.parse(queued?.payload ?? '{}')).toMatchObject({ onboardingCompleted: true });
  });

  it('IT-ONB-08 allows one owner per phone and does not queue it for sync', async () => {
    await createOwner(db, { id: 'owner_1', name: ' Elton ', phone: '0971234567', pinHash: 'h' });
    expect(await getOwner(db)).toEqual({ id: 'owner_1', name: 'Elton', phone: '0971234567', pinHash: 'h' });
    await expect(createOwner(db, { id: 'owner_2', name: 'B', phone: '0961234567', pinHash: 'h' })).rejects.toThrow();
    expect(await count(db, 'sync_queue', "entity = 'owner'")).toBe(0);
  });

  it('IT-ONB-09 replaces the local PIN hash after an online reset', async () => {
    await createOwner(db, { id: 'owner_1', name: 'Elton', phone: '0971234567', pinHash: 'old' });
    await updateOwnerPinHash(db, 'owner_1', 'new');
    expect((await getOwner(db))?.pinHash).toBe('new');
    await expect(updateOwnerPinHash(db, 'missing', 'new')).rejects.toThrow();
  });

  it('IT-ONB-20 gives an unsaved owner another phone number', async () => {
    await createOwner(db, { id: 'owner_1', name: 'Elton', phone: '0971234567', pinHash: 'h' });
    await updateOwnerPhone(db, 'owner_1', '0961234567');
    expect((await getOwner(db))?.phone).toBe('0961234567');
    await expect(updateOwnerPhone(db, 'missing', '0961234567')).rejects.toThrow();
  });

  it('IT-ONB-21 moves an owner saved online to the server id everywhere, queue included', async () => {
    await saveShopDetails(db, { name: 'Shop', profileId: 'general', town: '', language: 'en', usesBarcodes: false });
    await createOwner(db, { id: 'owner_phone', name: 'Elton', phone: '0971234567', pinHash: 'h' });
    const product = await createProductWithVariants(db, {
      name: 'Bread',
      variants: [{ attributes: [], buyPrice: 0, sellPrice: 1000, openingQuantity: 5 }],
    });
    await recordSale(db, { ...cashSale(product.variantIds[0]), recordedBy: 'owner_phone' });
    await rekeyOwner(db, 'owner_phone', '42');
    expect((await getOwner(db))?.id).toBe('42');
    expect(await count(db, 'sale', 'recorded_by = ?', '42')).toBe(1);
    expect(await count(db, 'sync_queue', "payload LIKE '%owner_phone%'")).toBe(0);
    expect(await count(db, 'sync_queue', `payload LIKE '%"42"%'`)).toBeGreaterThan(0);
    await expect(rekeyOwner(db, 'missing', '43')).rejects.toThrow();
  });

  it('IT-ONB-10 caches the owner email with the local account', async () => {
    await createOwner(db, {
      id: 'owner_1',
      name: 'Elton',
      phone: '0971234567',
      email: 'Elton@Example.com',
      pinHash: 'h',
    });

    expect(await getOwner(db)).toMatchObject({
      id: 'owner_1',
      email: 'elton@example.com',
      pinHash: 'h',
    });
  });

  it('IT-ONB-11 replaces a cached identity after an email login on another phone', async () => {
    await createOwner(db, {
      id: 'owner_1',
      name: 'Elton',
      phone: '0971234567',
      email: 'old@example.com',
      pinHash: 'old',
    });

    const owner = await upsertOwnerFromServer(db, {
      id: 'owner_1',
      name: 'Elton C.',
      phone: '0971234567',
      email: 'new@example.com',
      pinHash: 'new',
    });

    expect(owner).toMatchObject({
      id: 'owner_1',
      name: 'Elton C.',
      email: 'new@example.com',
      pinHash: 'new',
    });
    expect(await count(db, 'owner')).toBe(1);
    expect((await getOwner(db))?.email).toBe('new@example.com');
  });

  it('IT-ONB-12 refuses to replace a different owner already on the phone', async () => {
    await createOwner(db, {
      id: 'owner_1',
      name: 'Owner A',
      phone: '0971234567',
      email: 'a@example.com',
      pinHash: 'a',
    });

    await expect(
      upsertOwnerFromServer(db, {
        id: 'owner_2',
        name: 'Owner B',
        phone: '0965551122',
        email: 'b@example.com',
        pinHash: 'b',
      })
    ).rejects.toThrow('belongs to another shop');

    expect(await getOwner(db)).toMatchObject({ id: 'owner_1', email: 'a@example.com' });
  });
});

describe('IT-STAFF staff identity', () => {
  const owner = { id: 'owner_1', name: 'Elton', phone: '0971234567', pinHash: 'owner-hash' };
  const staff = { id: 'staff_1', name: 'Given', phone: '0965551122', pinHash: 'staff-hash' };

  beforeEach(async () => {
    await createOwner(db, owner);
  });

  it('IT-STAFF-01 caches a staff member without writing to the outbox', async () => {
    const created = await createStaff(db, staff);

    expect(created).toEqual({ ...staff, role: 'staff' });
    expect(await listStaff(db)).toEqual([{ ...staff, role: 'staff' }]);
    expect(await count(db, 'staff')).toBe(1);
    expect(await count(db, 'sync_queue')).toBe(0);
  });

  it('IT-STAFF-02 rejects a phone already used on this phone', async () => {
    await createStaff(db, staff);

    await expect(createStaff(db, { ...staff, id: 'staff_2', phone: '0971234567' })).rejects.toThrow(
      'owner'
    );
    await expect(createStaff(db, { ...staff, id: 'staff_3' })).rejects.toThrow('staff account');
    await expect(createStaff(db, { ...staff, id: 'staff_4', phone: '0960000000', name: '  ' })).rejects.toThrow(
      'name'
    );
  });

  it('IT-STAFF-03 lists everyone who can unlock the phone, owner first', async () => {
    await createStaff(db, staff);

    const identities = await listIdentities(db);

    expect(identities.map((identity) => [identity.role, identity.name])).toEqual([
      ['owner', 'Elton'],
      ['staff', 'Given'],
    ]);
    expect(identities[1].firstSignedInAt).toBeUndefined();
  });

  it('IT-STAFF-04 records the online first check once and can re-cache after a server sign-in', async () => {
    await createStaff(db, staff);
    await markStaffFirstSignIn(db, 'staff_1', '2026-11-17T08:00:00.000Z');
    await markStaffFirstSignIn(db, 'staff_1', '2026-11-17T09:00:00.000Z');

    expect((await listStaff(db))[0].firstSignedInAt).toBe('2026-11-17T08:00:00.000Z');

    const upserted = await upsertStaffFromServer(db, {
      ...staff,
      name: 'Given P.',
      pinHash: 'new-staff-hash',
    });

    expect(upserted.name).toBe('Given P.');
    expect(upserted.pinHash).toBe('new-staff-hash');
    expect(await listStaff(db)).toHaveLength(1);
    expect((await listStaff(db))[0].firstSignedInAt).toBe('2026-11-17T08:00:00.000Z');
  });

  it('IT-STAFF-04b stores a new hash after an owner resets a staff PIN', async () => {
    await createStaff(db, staff);

    await updateStaffPinHash(db, 'staff_1', 'reset-staff-hash');

    expect((await listStaff(db))[0].pinHash).toBe('reset-staff-hash');
    await expect(updateStaffPinHash(db, 'staff_missing', 'x')).rejects.toThrow('not found');
  });

  it('IT-STAFF-05 names the owner or staff member who recorded each sale', async () => {
    await createStaff(db, staff);
    await shop();
    const { variantId } = await product(5);

    const ownerSale = await recordSale(db, {
      ...cashSale(variantId, 1, at(DAY, '09:00')),
      recordedBy: owner.id,
    });
    const staffSale = await recordSale(db, {
      ...cashSale(variantId, 1, at(DAY, '10:00')),
      recordedBy: staff.id,
    });

    expect((await getSaleDetail(db, ownerSale.saleId))?.recordedByName).toBe('Elton');
    expect((await getSaleDetail(db, staffSale.saleId))?.recordedByName).toBe('Given');
    expect((await listSales(db)).map((sale) => sale.recordedByName).sort()).toEqual(['Elton', 'Given']);
    // The sales list says how each sale was paid, and stock history says who sold.
    expect((await listSales(db)).map((sale) => sale.paymentMethod)).toEqual(['cash', 'cash']);
    const sold = (await listMovements(db, variantId)).filter((m) => m.reason === 'sale');
    expect(sold.map((m) => m.byName).sort()).toEqual(['Elton', 'Given']);
  });
});

describe('IT-PROD products and stock', () => {
  it('IT-PROD-00 stores the profile axis values in the legacy size and colour slots', async () => {
    const { variantId } = await product(2, { name: 'Castle Lager', barcode: '6001234500018', size: ' Crate ', colour: '330 ml' });
    const row = await db.getFirstAsync<{ size: string; colour: string }>(
      'SELECT size, colour FROM product_variant WHERE id = ?',
      variantId
    );
    expect(row).toEqual({ size: 'Crate', colour: '330 ml' });
    const queued = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product_variant' AND entity_id = ?",
      variantId
    );
    expect(JSON.parse(queued?.payload ?? '{}')).toMatchObject({ size: 'Crate', colour: '330 ml' });
    expect((await findVariantByBarcode(db, '6001234500018'))?.variantLabel).toBe('Crate · 330 ml');
  });

  it('IT-PROD-01 records opening stock as a movement and queues the product, variant and movement', async () => {
    const { productId, variantId } = await product(12);
    expect(await stockOf(db, variantId)).toBe(12);
    expect(await count(db, 'stock_movement', "reason = 'opening'")).toBe(1);
    expect(await count(db, 'sync_queue', 'entity_id IN (?, ?)', productId, variantId)).toBe(2);
    // The opening stock is queued as well, so a restored shop keeps its quantities.
    const openingId = (await db.getFirstAsync<{ id: string }>("SELECT id FROM stock_movement WHERE reason = 'opening'"))?.id;
    expect(await count(db, 'sync_queue', "entity = 'stock_movement' AND entity_id = ?", openingId)).toBe(1);
  });

  it('IT-PROD-02 writes no movement for zero opening stock', async () => {
    const { variantId } = await product(0);
    expect(await count(db, 'stock_movement')).toBe(0);
    expect(await stockOf(db, variantId)).toBe(0);
  });

  it('IT-PROD-03 validates name, prices and opening quantity before writing', async () => {
    await expect(product(1, { name: ' ' })).rejects.toThrow();
    await expect(product(1, { sellPrice: -1 })).rejects.toThrow();
    await expect(product(1.5)).rejects.toThrow();
    await expect(product(-1)).rejects.toThrow();
    expect(await count(db, 'product')).toBe(0);
  });

  it('IT-PROD-04 gives an in-store barcode only to shops that use barcodes', async () => {
    await shop(false);
    expect((await product()).barcode).toBeUndefined();
    await shop(true);
    const { barcode } = await product(1, { name: 'Belt' });
    expect(barcode && isInStoreBarcode(barcode)).toBe(true);
  });

  it('IT-PROD-05 refuses a barcode that another product already has', async () => {
    await product(1, { barcode: '6001234500018' });
    await expect(product(1, { name: 'Other', barcode: '600 1234 500018' })).rejects.toThrow('already belongs');
  });

  it('IT-PROD-06 finds a product by its EAN-13 or the scanner\'s 12-digit UPC-A form', async () => {
    const { variantId } = await product(1, { barcode: '0012345678905' });
    expect((await findVariantByBarcode(db, '012345678905'))?.variantId).toBe(variantId);
    expect((await findVariantByBarcode(db, '0012345678905'))?.variantLabel).toBe('Single');
    expect(await findVariantByBarcode(db, '9999999999994')).toBeNull();
  });

  it('IT-PROD-07 adds a barcode later and refuses one already in use', async () => {
    await shop(true);
    const taken = await product(1, { barcode: '6001234500018' });
    const { variantId } = await product(1, { name: 'Cap', barcode: '' });
    // A shop with barcodes on gets one automatically; replace it by hand.
    await expect(setVariantBarcode(db, variantId, '6001234500018')).rejects.toThrow();
    expect(await setVariantBarcode(db, variantId, '4006381333931')).toBe('4006381333931');
    expect(taken.variantId).not.toBe(variantId);
  });

  it('IT-PROD-08 refuses to invent a barcode for a shop without barcodes', async () => {
    await shop(false);
    const { variantId } = await product();
    await expect(setVariantBarcode(db, variantId)).rejects.toThrow('does not use barcodes');
  });

  it('IT-PROD-09 restocks and changes the buy price for future sales only', async () => {
    const { variantId } = await product(2);
    await recordSale(db, cashSale(variantId));
    const restocked = await restockVariant(db, { variantId, quantity: 5, buyPrice: 5500, note: 'Supplier A' });
    expect(restocked).toEqual({ variantId, quantityAdded: 5, buyPrice: 5500, quantityOnHand: 6 });
    const line = await db.getFirstAsync<{ buy_price: number }>('SELECT buy_price FROM sale_line');
    expect(line?.buy_price).toBe(5000);
    const movements = await listMovements(db, variantId);
    expect(movements.find((m) => m.reason === 'restock')).toMatchObject({ quantityChange: 5, note: 'Supplier A' });
  });

  it('IT-PROD-10 rejects a bad restock without writing anything', async () => {
    const { variantId } = await product(2);
    await expect(restockVariant(db, { variantId, quantity: 0 })).rejects.toThrow();
    await expect(restockVariant(db, { variantId: 'missing', quantity: 1 })).rejects.toThrow('not found');
    expect(await count(db, 'stock_movement', "reason = 'restock'")).toBe(0);
  });

  it('IT-PROD-11 lists stock state and low-stock alerts at the inclusive level', async () => {
    await product(10, { name: 'Plenty', lowStockLevel: 3 });
    await product(3, { name: 'Low', lowStockLevel: 3 });
    await product(0, { name: 'Out', lowStockLevel: 3 });
    const states = Object.fromEntries((await listProductsWithStock(db)).map((p) => [p.name, p.variants[0].state]));
    expect(states).toEqual({ Plenty: 'ok', Low: 'low', Out: 'out' });
    expect((await lowStockVariants(db)).map((row) => row.label)).toEqual(['Out', 'Low']);
  });

  it('IT-PROD-12 survives a corrupt discount on one product', async () => {
    const { productId } = await product();
    await db.runAsync("UPDATE product SET discount_json = '{oops' WHERE id = ?", productId);
    const [listed] = await listProductsWithStock(db);
    expect(listed.discount).toBeUndefined();
  });
});

describe('IT-PRODF trade-specific product fields', () => {
  it('IT-PRODF-01 stores unit, sale warning, expiry and batch, and reads them back', async () => {
    const { productId, variantId } = await product(5, {
      name: 'Amoxil',
      size: '500 mg',
      colour: 'Strip of 10',
      unit: 'strip',
      saleWarning: ' Rx only ',
      expiryDate: '2027-06-30',
      batchNo: 'B12',
    });
    const listed = (await listProductsWithStock(db)).find((item) => item.id === productId);
    expect(listed).toMatchObject({ unit: 'strip', saleWarning: 'Rx only' });
    expect(listed?.variants[0]).toMatchObject({ id: variantId, expiryDate: '2027-06-30', batchNo: 'B12' });

    const queuedProduct = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product' AND entity_id = ?",
      productId
    );
    expect(JSON.parse(queuedProduct?.payload ?? '{}')).toMatchObject({ unit: 'strip', saleWarning: 'Rx only' });
    const queuedVariant = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product_variant' AND entity_id = ?",
      variantId
    );
    expect(JSON.parse(queuedVariant?.payload ?? '{}')).toMatchObject({ expiryDate: '2027-06-30', batchNo: 'B12' });
  });

  it('IT-PRODF-02 gives older products a piece unit and no expiry', async () => {
    const { productId } = await product(2);
    await db.runAsync('UPDATE product SET unit = NULL WHERE id = ?', productId);
    const listed = (await listProductsWithStock(db)).find((item) => item.id === productId);
    expect(listed).toMatchObject({ unit: 'piece' });
    expect(listed?.saleWarning).toBeUndefined();
    expect(listed?.variants[0].expiryDate).toBeUndefined();
  });

  it('IT-PRODF-04 refuses an impossible expiry date and saves nothing', async () => {
    await expect(product(1, { name: 'Bad date', expiryDate: '2027-02-30' })).rejects.toThrow('Expiry date');
    expect(await count(db, 'product')).toBe(0);
  });

  it('IT-PRODF-05 restock sets the new delivery expiry and batch, and queues only what changed', async () => {
    const { variantId } = await product(3, { name: 'Panadol', expiryDate: '2026-12-01', batchNo: 'OLD' });
    await restockVariant(db, { variantId, quantity: 10, expiryDate: '2027-12-01', batchNo: 'NEW' });
    const row = await db.getFirstAsync<{ expiry_date: string; batch_no: string; buy_price: number }>(
      'SELECT expiry_date, batch_no, buy_price FROM product_variant WHERE id = ?',
      variantId
    );
    expect(row).toEqual({ expiry_date: '2027-12-01', batch_no: 'NEW', buy_price: 5000 });
    const update = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product_variant' AND operation = 'update' AND entity_id = ?",
      variantId
    );
    const payload = JSON.parse(update?.payload ?? '{}');
    expect(payload).toMatchObject({ id: variantId, expiryDate: '2027-12-01', batchNo: 'NEW' });
    expect(payload).not.toHaveProperty('buyPrice');

    await expect(restockVariant(db, { variantId, quantity: 1, expiryDate: 'next year' })).rejects.toThrow('Expiry date');
  });

  it('IT-PRODF-06 upgrades a v10 phone without touching its products', async () => {
    const old = openBlankDb();
    try {
      await old.execAsync('PRAGMA foreign_keys = ON;');
      for (let version = 0; version < 10; version += 1) await old.execAsync(migrations[version]);
      await old.execAsync('PRAGMA user_version = 10;');
      await old.runAsync(
        `INSERT INTO product (id, name, default_buy_price, default_sell_price, created_at, updated_at)
         VALUES ('p1', 'Old shirt', 100, 200, 'x', 'x')`
      );
      await old.runAsync(
        `INSERT INTO product_variant (id, product_id, size, buy_price, sell_price, created_at, updated_at)
         VALUES ('v1', 'p1', 'M', 100, 200, 'x', 'x')`
      );

      await initializeDatabase(old);

      expect(
        await old.getFirstAsync('SELECT unit, sale_warning FROM product WHERE id = ?', 'p1')
      ).toEqual({ unit: null, sale_warning: null });
      expect(
        await old.getFirstAsync('SELECT size, expiry_date, batch_no FROM product_variant WHERE id = ?', 'v1')
      ).toEqual({ size: 'M', expiry_date: null, batch_no: null });
    } finally {
      old.close();
    }
  });
});

describe('IT-VAR products with several variants', () => {
  const pack = (value: string, size = '') => [
    { key: 'pack', value },
    { key: 'size', value: size },
  ];
  const lager = (variants: Parameters<typeof createProductWithVariants>[1]['variants']) =>
    createProductWithVariants(db, { name: 'Castle Lager', category: 'Beer', unit: 'bottle', saleWarning: '18+', variants });

  it('IT-VAR-01 saves each variant with its own price, stock, barcode and attributes', async () => {
    await shop();
    const { productId, variantIds } = await lager([
      { attributes: pack('Shot'), buyPrice: 300, sellPrice: 500, openingQuantity: 0 },
      { attributes: pack('Bottle', '330 ml'), barcode: '6001234500018', buyPrice: 1200, sellPrice: 1800, openingQuantity: 24 },
      { attributes: pack('Crate'), buyPrice: 26000, sellPrice: 36000, openingQuantity: 3, lowStockLevel: 1 },
    ]);
    expect(variantIds).toHaveLength(3);

    const listed = (await listProductsWithStock(db)).find((item) => item.id === productId);
    // Variants come back in the order they were entered; the first sets the default prices.
    expect(listed).toMatchObject({ name: 'Castle Lager', unit: 'bottle', saleWarning: '18+', defaultSellPrice: 500, stock: 27 });
    expect(listed?.variants.map((variant) => [variant.attributes, variant.sellPrice, variant.quantity])).toEqual([
      [[{ key: 'pack', value: 'Shot' }], 500, 0],
      [[{ key: 'pack', value: 'Bottle' }, { key: 'size', value: '330 ml' }], 1800, 24],
      [[{ key: 'pack', value: 'Crate' }], 36000, 3],
    ]);

    // Legacy mirrors follow axis position; attributes_json keeps the keys.
    const rows = await db.getAllAsync<{ size: string | null; colour: string | null; attributes_json: string }>(
      'SELECT size, colour, attributes_json FROM product_variant WHERE product_id = ? ORDER BY created_at, size',
      productId
    );
    expect(rows.map((row) => [row.size, row.colour])).toEqual(
      expect.arrayContaining([['Bottle', '330 ml'], ['Crate', null], ['Shot', null]])
    );
    expect(await count(db, 'stock_movement', "reason = 'opening'")).toBe(2);
    expect(await count(db, 'sync_queue', "entity = 'product_variant'")).toBe(3);
    const queued = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product_variant' AND entity_id = ?",
      variantIds[2]
    );
    expect(JSON.parse(queued?.payload ?? '{}')).toMatchObject({
      productId,
      size: 'Crate',
      colour: null,
      attributes: [{ key: 'pack', value: 'Crate' }],
      lowStockLevel: 1,
    });
  });

  it('IT-VAR-02 selling one variant takes stock from that variant only', async () => {
    await shop();
    const { variantIds } = await lager([
      { attributes: pack('Bottle'), buyPrice: 5000, sellPrice: 8000, openingQuantity: 10 },
      { attributes: pack('Crate'), buyPrice: 5000, sellPrice: 8000, openingQuantity: 4 },
      { attributes: pack('Can'), buyPrice: 5000, sellPrice: 8000, openingQuantity: 6 },
    ]);
    await recordSale(db, cashSale(variantIds[1], 2));
    expect([await stockOf(db, variantIds[0]), await stockOf(db, variantIds[1]), await stockOf(db, variantIds[2])]).toEqual([10, 2, 6]);
  });

  it('IT-VAR-03 refuses the same variant twice, ignoring case, and saves nothing', async () => {
    await shop();
    await expect(
      lager([
        { attributes: pack('Crate'), buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
        { attributes: pack(' crate '), buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
      ])
    ).rejects.toThrow('Two variants are the same: crate');
    await expect(
      createProductWithVariants(db, {
        name: 'Plain',
        variants: [
          { attributes: [], buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
          { attributes: [], buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
        ],
      })
    ).rejects.toThrow('Each variant needs its own size or type');
    await expect(createProductWithVariants(db, { name: 'Empty', variants: [] })).rejects.toThrow('at least one variant');
    expect(await count(db, 'product')).toBe(0);
    expect(await count(db, 'sync_queue', "entity <> 'shop'")).toBe(0);
  });

  it('IT-VAR-04 refuses a barcode used twice in the form or already in the shop', async () => {
    await shop();
    await expect(
      lager([
        { attributes: pack('Bottle'), barcode: '012345678905', buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
        { attributes: pack('Can'), barcode: '0012345678905', buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
      ])
    ).rejects.toThrow('Two variants have the same barcode');
    await product(1, { barcode: '6001234500018' });
    await expect(
      lager([
        { attributes: pack('Bottle'), buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
        { attributes: pack('Can'), barcode: '6001234500018', buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
      ])
    ).rejects.toThrow('already belongs to another product');
    expect(await count(db, 'product')).toBe(1);
  });

  it('IT-VAR-05 gives each variant its own barcode when the shop uses barcodes', async () => {
    await shop(true);
    const { barcodes } = await lager([
      { attributes: pack('Bottle'), buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
      { attributes: pack('Crate'), buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
      { attributes: pack('Can'), barcode: '6001234500018', buyPrice: 1, sellPrice: 2, openingQuantity: 1 },
    ]);
    expect(barcodes[2]).toBe('6001234500018');
    expect(isInStoreBarcode(barcodes[0]!)).toBe(true);
    expect(isInStoreBarcode(barcodes[1]!)).toBe(true);
    expect(new Set(barcodes).size).toBe(3);
  });

  it('IT-VAR-06 labels low stock, scans and sale lines from the attributes', async () => {
    await shop();
    const { variantIds } = await lager([
      { attributes: pack('Crate', '330 ml'), barcode: '6001234500018', buyPrice: 5000, sellPrice: 8000, openingQuantity: 1, lowStockLevel: 2 },
    ]);
    expect((await lowStockVariants(db)).map((row) => row.label)).toEqual(['Castle Lager · Crate · 330 ml']);
    expect((await findVariantByBarcode(db, '6001234500018'))?.variantLabel).toBe('Crate · 330 ml');
    const { saleId } = await recordSale(db, cashSale(variantIds[0]));
    expect((await getSaleDetail(db, saleId))?.lines[0].label).toBe('Castle Lager · Crate · 330 ml');
  });

  it('IT-VAR-07 still reads older variants that only have size and colour', async () => {
    await shop();
    const { productId, variantId } = await product(1, { size: 'M', colour: 'Blue' });
    await db.runAsync('UPDATE product_variant SET attributes_json = NULL WHERE id = ?', variantId);
    const listed = (await listProductsWithStock(db)).find((item) => item.id === productId);
    expect(listed?.variants[0].attributes).toEqual([
      { key: 'size', value: 'M' },
      { key: 'colour', value: 'Blue' },
    ]);
    expect((await lowStockVariants(db)).map((row) => row.label)).toEqual(['School shirt · M · Blue']);
  });

  it('IT-VAR-08 keeps an empty first axis out of the size column', async () => {
    await shop();
    const { variantId } = await product(1, { colour: 'Red' });
    expect(
      await db.getFirstAsync('SELECT size, colour, attributes_json FROM product_variant WHERE id = ?', variantId)
    ).toEqual({ size: null, colour: 'Red', attributes_json: '[{"key":"colour","value":"Red"}]' });
  });

  it('IT-VAR-09 upgrades a v11 phone without touching its variants', async () => {
    const old = openBlankDb();
    try {
      await old.execAsync('PRAGMA foreign_keys = ON;');
      for (let version = 0; version < 11; version += 1) await old.execAsync(migrations[version]);
      await old.execAsync('PRAGMA user_version = 11;');
      await old.runAsync(
        `INSERT INTO product (id, name, default_buy_price, default_sell_price, created_at, updated_at)
         VALUES ('p1', 'Old shirt', 100, 200, 'x', 'x')`
      );
      await old.runAsync(
        `INSERT INTO product_variant (id, product_id, size, colour, buy_price, sell_price, created_at, updated_at)
         VALUES ('v1', 'p1', 'M', 'Blue', 100, 200, 'x', 'x')`
      );
      await initializeDatabase(old);
      expect(
        await old.getFirstAsync('SELECT size, colour, attributes_json FROM product_variant WHERE id = ?', 'v1')
      ).toEqual({ size: 'M', colour: 'Blue', attributes_json: null });
    } finally {
      old.close();
    }
  });
});

describe('IT-PHOTO product photos', () => {
  it('IT-PHOTO-01 saves a photo with a new product and reads it back', async () => {
    await shop();
    const { productId } = await createProductWithVariants(db, {
      name: 'Dress',
      photoUri: 'file:///data/product-photos/p1.jpg',
      variants: [{ attributes: [], buyPrice: 10000, sellPrice: 15000, openingQuantity: 5 }],
    });
    const listed = (await listProductsWithStock(db)).find((item) => item.id === productId);
    expect(listed?.photoUri).toBe('file:///data/product-photos/p1.jpg');
    const queued = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product' AND entity_id = ?",
      productId
    );
    expect(JSON.parse(queued?.payload ?? '{}')).toMatchObject({ photoUri: 'file:///data/product-photos/p1.jpg' });
  });

  it('IT-PHOTO-02 adds a photo later and syncs only that change', async () => {
    await shop();
    const { productId } = await product(2);
    expect((await listProductsWithStock(db)).find((item) => item.id === productId)?.photoUri).toBeUndefined();

    await setProductPhoto(db, productId, ' file:///x/p2.jpg ');
    expect((await listProductsWithStock(db)).find((item) => item.id === productId)?.photoUri).toBe('file:///x/p2.jpg');
    const update = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product' AND operation = 'update' AND entity_id = ?",
      productId
    );
    const payload = JSON.parse(update?.payload ?? '{}');
    expect(payload).toMatchObject({ id: productId, photoUri: 'file:///x/p2.jpg' });
    expect(payload).not.toHaveProperty('name');

    await expect(setProductPhoto(db, productId, '  ')).rejects.toThrow('No photo');
    await expect(setProductPhoto(db, 'missing', 'file:///y.jpg')).rejects.toThrow('not found');
  });
});

describe('IT-EDIT editing and removing products', () => {
  it('IT-EDIT-01 changes name and prices; past sales keep their price', async () => {
    const { productId, variantId } = await product(5);
    const { saleId } = await recordSale(db, cashSale(variantId, 1));
    const soldFor = (await getSaleDetail(db, saleId))!.lines[0].finalPrice;

    await updateProduct(db, {
      productId,
      name: ' Renamed ',
      category: 'Shoes',
      variants: [{ id: variantId, buyPrice: 9000, sellPrice: 20000, lowStockLevel: 1 }],
    });

    const listed = (await listProductsWithStock(db)).find((item) => item.id === productId)!;
    expect(listed).toMatchObject({ name: 'Renamed', category: 'Shoes', defaultSellPrice: 20000 });
    expect(listed.variants[0]).toMatchObject({ buyPrice: 9000, sellPrice: 20000, lowStockLevel: 1, quantity: 4 });
    expect((await getSaleDetail(db, saleId))!.lines[0].finalPrice).toBe(soldFor);

    const variantUpdate = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product_variant' AND operation = 'update' AND entity_id = ?",
      variantId
    );
    expect(JSON.parse(variantUpdate!.payload)).toMatchObject({ sellPrice: 20000, buyPrice: 9000, lowStockLevel: 1 });
  });

  it('IT-EDIT-02 queues no variant change when only the name changes, and refuses bad input', async () => {
    const { productId, variantId } = await product(2);
    const listed = (await listProductsWithStock(db)).find((item) => item.id === productId)!;
    const v = listed.variants[0];
    await updateProduct(db, {
      productId,
      name: 'Only the name',
      variants: [{ id: variantId, buyPrice: v.buyPrice, sellPrice: v.sellPrice, lowStockLevel: v.lowStockLevel }],
    });
    expect(await count(db, 'sync_queue', "entity = 'product_variant' AND operation = 'update'")).toBe(0);
    await expect(updateProduct(db, { productId, name: '  ', variants: [] })).rejects.toThrow('name');
    await expect(
      updateProduct(db, { productId, name: 'X', variants: [{ id: 'var_other', buyPrice: 1, sellPrice: 1, lowStockLevel: 0 }] })
    ).rejects.toThrow('not part');
  });

  it('IT-EDIT-03 removing a product hides it but keeps its sales and history', async () => {
    const { productId, variantId } = await product(5);
    const { saleId } = await recordSale(db, cashSale(variantId, 1));
    await archiveProduct(db, productId);

    expect((await listProductsWithStock(db)).some((item) => item.id === productId)).toBe(false);
    expect((await lowStockVariants(db)).some((row) => row.productId === productId)).toBe(false);
    expect(await getSaleDetail(db, saleId)).not.toBeNull();
    expect((await getSaleDetail(db, saleId))!.lines).toHaveLength(1);
    expect((await listMovements(db, variantId)).length).toBeGreaterThan(0);

    const queued = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'product' AND operation = 'update' AND entity_id = ?",
      productId
    );
    expect(JSON.parse(queued!.payload)).toHaveProperty('archivedAt');
    await expect(archiveProduct(db, productId)).rejects.toThrow('not found');
    await expect(
      updateProduct(db, { productId, name: 'Back', variants: [] })
    ).rejects.toThrow('not found');
  });
});

describe('IT-EXP expiring stock', () => {
  const today = '2026-11-27';

  it('IT-EXP-01 lists stock on hand that has expired or expires within 30 days, soonest first', async () => {
    await shop();
    const { variantIds } = await createProductWithVariants(db, {
      name: 'Panadol',
      variants: [
        { attributes: [{ key: 'pack', value: 'Strip' }], buyPrice: 1, sellPrice: 2, openingQuantity: 4, expiryDate: '2026-12-20' },
        { attributes: [{ key: 'pack', value: 'Box' }], buyPrice: 1, sellPrice: 2, openingQuantity: 2, expiryDate: '2026-11-01' },
        { attributes: [{ key: 'pack', value: 'Bottle' }], buyPrice: 1, sellPrice: 2, openingQuantity: 5, expiryDate: '2027-06-30' },
        { attributes: [{ key: 'pack', value: 'Sachet' }], buyPrice: 1, sellPrice: 2, openingQuantity: 0, expiryDate: '2026-11-02' },
      ],
    });
    await product(3, { name: 'No expiry' });

    expect(await expiringVariants(db, today)).toEqual([
      { variantId: variantIds[1], productId: expect.any(String), label: 'Panadol · Box', expiryDate: '2026-11-01', quantity: 2 },
      { variantId: variantIds[0], productId: expect.any(String), label: 'Panadol · Strip', expiryDate: '2026-12-20', quantity: 4 },
    ]);

    // Once sold out it drops off the list.
    await recordSale(db, cashSale(variantIds[1], 2));
    expect((await expiringVariants(db, today)).map((row) => row.variantId)).toEqual([variantIds[0]]);
  });
});

describe('IT-HOME home pulse', () => {
  it('IT-HOME-01 totals yesterday and finds the best seller of the week, skipping voided sales', async () => {
    const shirt = await product(20);
    const shoes = await createProduct(db, { name: 'School shoes', buyPrice: 9000, sellPrice: 15000, openingQuantity: 20 });
    await recordSale(db, cashSale(shirt.variantId, 1, at('2026-11-16', '09:00')));
    await recordSale(db, cashSale(shirt.variantId, 1, at('2026-11-16', '23:30')));
    await recordSale(db, cashSale(shoes.variantId, 3, at(DAY, '10:00')));
    // Older than seven days: not this week's best seller.
    await recordSale(db, cashSale(shirt.variantId, 9, at('2026-11-10', '10:00')));
    const voided = await recordSale(db, cashSale(shirt.variantId, 5, at(DAY, '11:00')));
    await voidSale(db, voided.saleId, 'Mistake');

    const pulse = await homePulse(db, DAY);
    expect(pulse.yesterdayTotal).toBe(16000);
    expect(pulse.hot).toMatchObject({ productId: shoes.productId, name: 'School shoes', units: 3 });
  });

  it('IT-HOME-02 has nothing to show before the first sale', async () => {
    expect(await homePulse(db, DAY)).toEqual({ yesterdayTotal: 0, hot: null });
  });
});

describe('IT-SALE recording and voiding sales', () => {
  it('IT-SALE-01 writes sale, line, payment and movement together and queues one sync row', async () => {
    const { variantId } = await product(5);
    const { saleId, total } = await recordSale(db, cashSale(variantId, 2));
    expect(total).toBe(16000);
    expect(await stockOf(db, variantId)).toBe(3);
    expect(await count(db, 'sale_line', 'sale_id = ?', saleId)).toBe(1);
    expect(await count(db, 'payment', 'sale_id = ?', saleId)).toBe(1);
    const queued = await db.getAllAsync<{ payload: string }>("SELECT payload FROM sync_queue WHERE entity = 'sale'");
    expect(queued).toHaveLength(1);
    const payload = JSON.parse(queued[0].payload);
    expect(payload.sale.id).toBe(saleId);
    expect(payload.lines).toHaveLength(1);
    expect(payload.payments).toHaveLength(1);
    expect(payload.stockMovements[0].quantityChange).toBe(-2);
  });

  it('IT-SALE-02 writes nothing when payments do not add up', async () => {
    const { variantId } = await product(5);
    await expect(
      recordSale(db, { ...cashSale(variantId), payments: [{ method: 'cash', amount: 100 }] })
    ).rejects.toThrow('does not match');
    expect(await count(db, 'sale')).toBe(0);
    expect(await stockOf(db, variantId)).toBe(5);
  });

  it('IT-SALE-03 blocks selling past stock and rolls the whole sale back', async () => {
    const { variantId } = await product(1);
    const error = await recordSale(db, cashSale(variantId, 2)).catch((e) => e);
    expect(error).toBeInstanceOf(InsufficientStockError);
    expect(error.shortfalls).toEqual([{ variantId, onHand: 1, requested: 2 }]);
    expect(await count(db, 'sale')).toBe(0);
    expect(await count(db, 'sync_queue', "entity = 'sale'")).toBe(0);
  });

  it('IT-SALE-04 sums the same variant across lines before checking stock', async () => {
    const { variantId } = await product(2);
    const input = cashSale(variantId);
    input.lines = [input.lines[0], input.lines[0], input.lines[0]];
    input.payments = [{ method: 'cash', amount: 24000 }];
    await expect(recordSale(db, input)).rejects.toBeInstanceOf(InsufficientStockError);
  });

  it('IT-SALE-05 sells past stock with an approved override and notes who approved it', async () => {
    const { variantId } = await product(1);
    await recordSale(db, { ...cashSale(variantId, 3), override: { approvedBy: 'owner_1', shortfalls: [{ variantId, onHand: 1, requested: 3 }] } });
    expect(await stockOf(db, variantId)).toBe(-2);
    const movement = await db.getFirstAsync<{ note: string }>("SELECT note FROM stock_movement WHERE reason = 'sale'");
    expect(movement?.note).toContain('Override by owner_1');
  });

  it('IT-SALE-06 does not stretch an override to a bigger quantity than was approved', async () => {
    const { variantId } = await product(1);
    await expect(
      recordSale(db, { ...cashSale(variantId, 4), override: { approvedBy: 'owner_1', shortfalls: [{ variantId, onHand: 1, requested: 3 }] } })
    ).rejects.toBeInstanceOf(InsufficientStockError);
  });

  it('IT-SALE-07 reports a loss-making line without blocking the sale', async () => {
    const { variantId } = await product(1);
    const input = cashSale(variantId);
    input.lines[0].lineDiscount = 4000;
    input.payments = [{ method: 'cash', amount: 4000 }];
    const recorded = await recordSale(db, input);
    expect(recorded.belowCost).toEqual([{ variantId, finalPrice: 4000 }]);
  });

  it('IT-SALE-08 voids once, restores stock, and refuses a second void', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, cashSale(variantId, 2));
    await voidSale(db, saleId, 'Wrong size');
    expect(await stockOf(db, variantId)).toBe(5);
    await expect(voidSale(db, saleId, 'again')).rejects.toThrow('already void');
    expect(await stockOf(db, variantId)).toBe(5);
    expect(await getSaleDetail(db, saleId)).toMatchObject({ status: 'void', voidReason: 'Wrong size' });
    await expect(voidSale(db, 'missing', 'x')).rejects.toThrow('not found');
  });

  it('IT-SALE-09 counts only active sales of the local day in the totals', async () => {
    const { variantId } = await product(20);
    await recordSale(db, cashSale(variantId, 1, at(DAY, '00:30')));
    await recordSale(db, cashSale(variantId, 2, at(DAY, '23:30')));
    await recordSale(db, cashSale(variantId, 1, at('2026-11-16', '23:59')));
    const voided = await recordSale(db, cashSale(variantId, 1, at(DAY, '12:00')));
    await voidSale(db, voided.saleId, 'test');
    expect(await totalsForDay(db, DAY)).toEqual({
      salesTotal: 24000,
      saleCount: 2,
      discounts: 0,
      cost: 15000,
      grossProfit: 9000,
      unknownCostLines: 0,
    });
  });

  it('IT-SALE-10 shows a split sale with both payments in its detail', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, {
      ...cashSale(variantId),
      payments: [
        { method: 'cash', amount: 3000 },
        { method: 'mobile_money', amount: 5000, provider: 'Airtel' },
      ],
    });
    const detail = await getSaleDetail(db, saleId);
    expect(detail?.lines[0].label).toBe('School shirt');
    expect(detail?.payments.map((p) => p.method).sort()).toEqual(['cash', 'mobile_money']);
    expect(await getSaleDetail(db, 'missing')).toBeNull();
  });
});

describe('IT-REC reconciliation', () => {
  it('IT-REC-00 a pasted message with a reference pairs with a sale that has none', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const txn = await addPaymentMessage(db, {
      provider: 'MTN',
      amount: 8000,
      reference: '8812345678',
      sender: 'JOHN BANDA',
      receivedAt: at(DAY, '10:02'),
      rawMessage: 'You have received ZMW 80.00 from JOHN BANDA. Financial Transaction Id: 8812345678.',
      parsed: true,
    });
    const result = await reconcileDay(db, DAY);
    expect(result.matched).toEqual([expect.objectContaining({ saleId, txnId: txn })]);
    const queued = await db.getFirstAsync<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sync_queue WHERE entity = 'mobile_money_txn' AND entity_id = ? AND operation = 'create'",
      txn
    );
    expect(queued?.n).toBe(1);
  });

  it('IT-REC-00b refuses the same reference pasted twice', async () => {
    const input = {
      provider: 'Airtel' as const,
      amount: 5000,
      reference: 'PP261117.A1',
      receivedAt: at(DAY, '11:00'),
      rawMessage: 'x',
      parsed: true,
    };
    await addPaymentMessage(db, input);
    await expect(addPaymentMessage(db, { ...input, reference: ' pp261117.a1 ' })).rejects.toBeInstanceOf(
      DuplicateMessageError
    );
  });

  it('IT-REC-01 matches a sale to its message and persists both statuses', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const txn = await message(8000, at(DAY, '10:04'));
    const result = await reconcileDay(db, DAY);
    expect(result.matched).toEqual([expect.objectContaining({ saleId, txnId: txn, amount: 8000 })]);
    expect(await saleStatus(saleId)).toBe('matched');
    expect(await txnStatus(txn)).toBe('matched');
  });

  it('IT-REC-02 reports a sale with no message and a message with no sale', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId));
    const orphan = await message(45000, at(DAY, '11:00'), 'ZM123', 'Zamtel');
    const result = await reconcileDay(db, DAY);
    expect(result.salesWithoutPayment.map((s) => s.saleId)).toEqual([saleId]);
    expect(result.paymentsWithoutSale.map((p) => p.txnId)).toEqual([orphan]);
    expect(await saleStatus(saleId)).toBe('sale_no_payment');
  });

  it('IT-REC-03 leaves cash sales out of message matching', async () => {
    const { variantId } = await product(5);
    await recordSale(db, cashSale(variantId));
    await message(8000, at(DAY, '10:01'));
    const result = await reconcileDay(db, DAY);
    expect(result.matched).toEqual([]);
    expect(result.salesWithoutPayment).toEqual([]);
    expect(result.paymentsWithoutSale).toHaveLength(1);
  });

  it('IT-REC-04 sends two fitting sales to review instead of guessing', async () => {
    const { variantId } = await product(5);
    const a = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const b = await recordSale(db, mobileSale(variantId, at(DAY, '10:10')));
    await message(8000, at(DAY, '10:05'));
    const result = await reconcileDay(db, DAY);
    expect(result.needsReview.map((s) => s.saleId).sort()).toEqual([a.saleId, b.saleId].sort());
    expect(await saleStatus(a.saleId)).toBe('unresolved');
  });

  it('IT-REC-04b does not offer a message up for choosing as money with no sale', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const first = await message(8000, at(DAY, '10:02'));
    const second = await message(8000, at(DAY, '10:06'));
    const result = await reconcileDay(db, DAY);
    expect(result.needsReview).toHaveLength(1);
    expect(result.needsReview[0].messages.map((m) => m.txnId)).toEqual([first, second]);
    expect(result.paymentsWithoutSale).toEqual([]);

    await pairPayment(db, result.needsReview[0].paymentId, second);
    const after = await reconcileDay(db, DAY);
    expect(after.matched).toEqual([expect.objectContaining({ saleId, txnId: second })]);
    expect(after.needsReview).toEqual([]);
    // The other message belongs to something else, so now it is asked about.
    expect(after.paymentsWithoutSale.map((p) => p.txnId)).toEqual([first]);
    expect(await saleStatus(saleId)).toBe('matched');
    expect(await txnStatus(second)).toBe('matched');
    expect(await count(db, 'sync_queue', "entity = 'payment' AND payload LIKE ?", `%${second}%`)).toBe(1);
  });

  it('IT-REC-04c one message for two sales pays only the sale it is picked for', async () => {
    const { variantId } = await product(5);
    const a = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const b = await recordSale(db, mobileSale(variantId, at(DAY, '10:10')));
    const txn = await message(8000, at(DAY, '10:05'));
    const result = await reconcileDay(db, DAY);
    expect(result.paymentsWithoutSale).toEqual([]);
    const choice = (saleId: string) => result.needsReview.find((sale) => sale.saleId === saleId)!;

    await pairPayment(db, choice(b.saleId).paymentId, txn);
    const after = await reconcileDay(db, DAY);
    expect(after.matched).toEqual([expect.objectContaining({ saleId: b.saleId, txnId: txn })]);
    // The other sale is still unpaid; one message never settles both.
    expect(after.salesWithoutPayment.map((sale) => sale.saleId)).toEqual([a.saleId]);
    await expect(pairPayment(db, choice(a.saleId).paymentId, txn)).rejects.toThrow('cannot pay');
    await expect(pairPayment(db, choice(b.saleId).paymentId, txn)).rejects.toThrow('no mobile money payment waiting');
  });

  it('IT-REC-04d cancelling the sale hands its messages back', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const first = await message(8000, at(DAY, '10:02'));
    const second = await message(8000, at(DAY, '10:06'));
    await reconcileDay(db, DAY);
    await voidSale(db, saleId, 'No payment received');
    const result = await reconcileDay(db, DAY);
    expect(result.needsReview).toEqual([]);
    expect(result.paymentsWithoutSale.map((p) => p.txnId).sort()).toEqual([first, second].sort());
  });

  it('IT-REC-04e asks on the next day about a sale whose messages straddle midnight', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at(DAY, '23:50')));
    await message(8000, at(DAY, '23:55'));
    await message(8000, at('2026-11-18', '00:05'));
    const nextDay = await reconcileDay(db, '2026-11-18');
    expect(nextDay.needsReview.map((sale) => sale.saleId)).toEqual([saleId]);
    expect(nextDay.paymentsWithoutSale).toEqual([]);
  });

  it('IT-REC-05 keeps a hand confirmation after the matcher runs again', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId));
    await reconcileDay(db, DAY);
    await markSalePaid(db, saleId);
    const result = await reconcileDay(db, DAY);
    expect(await saleStatus(saleId)).toBe('matched');
    expect(result.matched).toEqual([expect.objectContaining({ saleId, txnId: '' })]);
    expect(await count(db, 'payment', 'sale_id = ?', saleId)).toBe(1);
    await expect(markSalePaid(db, saleId)).rejects.toThrow('no mobile money payment waiting');
  });

  it('IT-REC-06 keeps an ignored message out of later runs', async () => {
    const txn = await message(1000, at(DAY, '09:00'));
    await ignorePayment(db, txn);
    const result = await reconcileDay(db, DAY);
    expect(result.paymentsWithoutSale).toEqual([]);
    expect(await txnStatus(txn)).toBe('ignored');
  });

  it('IT-REC-07 matches a payment that arrives just after midnight to the sale before it', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at(DAY, '23:50')));
    const txn = await message(8000, at('2026-11-18', '00:05'));
    await reconcileDay(db, DAY);
    expect(await saleStatus(saleId)).toBe('matched');
    expect(await txnStatus(txn)).toBe('matched');
  });

  it('IT-REC-07b keeps a cross-midnight match when the next day is reconciled', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at(DAY, '23:50')));
    const txn = await message(8000, at('2026-11-18', '00:05'));
    await reconcileDay(db, DAY);
    const nextDay = await reconcileDay(db, '2026-11-18');
    expect(nextDay.paymentsWithoutSale).toEqual([]);
    expect(await txnStatus(txn)).toBe('matched');
    expect(await saleStatus(saleId)).toBe('matched');
  });

  it('IT-REC-07c keeps a match when the sale is after midnight and the message before', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at('2026-11-18', '00:05')));
    const txn = await message(8000, at(DAY, '23:55'));
    await reconcileDay(db, DAY);
    const nextDay = await reconcileDay(db, '2026-11-18');
    expect(nextDay.matched).toEqual([expect.objectContaining({ saleId, txnId: txn })]);
    expect(nextDay.salesWithoutPayment).toEqual([]);
    expect(await saleStatus(saleId)).toBe('matched');
    // Running the first day again does not disturb it either.
    expect((await reconcileDay(db, DAY)).paymentsWithoutSale).toEqual([]);
  });

  it('IT-REC-07d does not let a later run hand a matched message to another sale', async () => {
    const { variantId } = await product(5);
    const first = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const txn = await message(8000, at(DAY, '10:05'));
    await reconcileDay(db, DAY);
    // A second identical sale recorded later would make the pair ambiguous if
    // the matcher started over; the earlier decision stands instead.
    const second = await recordSale(db, mobileSale(variantId, at(DAY, '10:10')));
    const result = await reconcileDay(db, DAY);
    expect(result.matched).toEqual([expect.objectContaining({ saleId: first.saleId, txnId: txn })]);
    expect(result.salesWithoutPayment.map((s) => s.saleId)).toEqual([second.saleId]);
  });

  it('IT-REC-07e releases the message when its matched sale is voided', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId));
    const txn = await message(8000, at(DAY, '10:05'));
    await reconcileDay(db, DAY);
    await voidSale(db, saleId, 'Customer cancelled');
    const result = await reconcileDay(db, DAY);
    expect(result.paymentsWithoutSale.map((p) => p.txnId)).toEqual([txn]);
    expect(await txnStatus(txn)).toBe('unmatched');
  });

  it('IT-REC-08 queues a status change once, not on every rerun', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId));
    await reconcileDay(db, DAY);
    const after = await count(db, 'sync_queue', "entity = 'sale' AND entity_id = ? AND operation = 'update'", saleId);
    await reconcileDay(db, DAY);
    expect(await count(db, 'sync_queue', "entity = 'sale' AND entity_id = ? AND operation = 'update'", saleId)).toBe(after);
  });

  it('IT-REC-09 computes expected cash and keeps one cash count per day', async () => {
    await shop();
    await saveCashFloat(db, 5000);
    const { variantId } = await product(5);
    await recordSale(db, cashSale(variantId, 2));
    expect(await saveCashCount(db, DAY, 20000, 'short')).toEqual({ expected: 21000, variance: -1000 });
    await expect(saveCashCount(db, DAY, 21000)).rejects.toThrow('already been saved');
    expect(await saveCashCount(db, DAY, 21000, undefined, true)).toEqual({ expected: 21000, variance: 0 });
    expect(await count(db, 'reconciliation')).toBe(1);
    expect((await reconcileDay(db, DAY)).cash).toMatchObject({ openingFloat: 5000, expected: 21000, countedCash: 21000, variance: 0 });
  });

  async function queuedCounts() {
    const rows = await db.getAllAsync<{ entityId: string; payload: string }>(
      "SELECT entity_id AS entityId, payload FROM sync_queue WHERE entity = 'reconciliation' ORDER BY created_at, rowid"
    );
    return rows.map((row) => ({ entityId: row.entityId, payload: JSON.parse(row.payload) as Record<string, unknown> }));
  }

  it('IT-REC-09b queues a cash count for the server, one record id per shop and day', async () => {
    await shop();
    const shopId = (await getShop(db))!.id;
    await reconcileDay(db, DAY);
    // Opening the Money tab is not a count, so nothing is sent.
    expect(await queuedCounts()).toEqual([]);

    await saveCashCount(db, DAY, 12000, 'blind');
    const [staff] = await queuedCounts();
    expect(staff.entityId).toBe(`rec_${shopId}_${DAY}`);
    // Exactly what the server lets a staff phone send: no expected figure.
    expect(Object.keys(staff.payload).sort()).toEqual(
      ['countedCash', 'createdAt', 'day', 'id', 'note', 'openingFloat', 'updatedAt']
    );

    await saveCashCount(db, DAY, 13000, undefined, true);
    const [, owner] = await queuedCounts();
    expect(owner.payload).toMatchObject({ id: staff.entityId, countedCash: 13000, expectedCash: 0, note: '' });
  });

  it('IT-REC-09c judges a count against the drawer as it was when counted', async () => {
    // The count is stamped "now", so this runs on today's real date.
    const today = todayLocal();
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    await shop();
    await saveCashFloat(db, 5000);
    const { variantId } = await product(5);
    await recordSale(db, cashSale(variantId, 1, new Date().toISOString()));
    await saveCashCount(db, today, 13000, undefined, true);
    const counted = (await reconcileDay(db, today)).cash;
    expect(counted).toMatchObject({ openingFloat: 5000, expected: 13000, variance: 0 });

    // A later sale leaves the saved answer alone.
    await tick();
    await recordSale(db, cashSale(variantId, 1, new Date().toISOString()));
    expect((await reconcileDay(db, today)).cash).toEqual(counted);

    // Correcting the drawer change checks the same count again, still without
    // the later sale, and sends the new figures.
    await saveCashFloat(db, 9000);
    const corrected = (await reconcileDay(db, today)).cash;
    expect(corrected).toMatchObject({
      drawerChange: 9000,
      openingFloat: 9000,
      expected: 17000,
      countedCash: 13000,
      variance: -4000,
      countedAt: counted.countedAt,
    });
    expect((await queuedCounts()).at(-1)?.payload).toMatchObject({
      openingFloat: 9000,
      expectedCash: 17000,
      countedCash: 13000,
      updatedAt: counted.countedAt,
    });

    // Counting again takes the later sale into account.
    expect(await saveCashCount(db, today, 25000, undefined, true)).toEqual({ expected: 25000, variance: 0 });
  });

  it('IT-REC-09d syncs the drawer change set in Settings', async () => {
    await shop();
    await saveCashFloat(db, 10000);
    expect((await getShop(db))?.cashFloat).toBe(10000);
    expect((await reconcileDay(db, DAY)).cash).toMatchObject({ openingFloat: 10000, expected: 10000 });
    const row = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'shop' AND payload LIKE '%cashFloat%'"
    );
    expect(JSON.parse(row!.payload)).toMatchObject({ cashFloat: 10000 });
    await expect(saveCashFloat(db, -1)).rejects.toThrow('K0 or more');
  });

  it('IT-REC-11 keeps unpaid sales from earlier days answerable', async () => {
    const LATER = '2026-11-19';
    const { variantId } = await product(20);
    const unpaid = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const withMessage = await recordSale(db, mobileSale(variantId, at('2026-11-18', '14:00')));
    // Not waiting for anything: cash, voided, and one already settled elsewhere.
    await recordSale(db, cashSale(variantId));
    const voided = await recordSale(db, mobileSale(variantId, at(DAY, '12:00')));
    await voidSale(db, voided.saleId, 'test');
    const settled = await recordSale(db, mobileSale(variantId, at(DAY, '16:00')));
    await db.runAsync("UPDATE sale SET reconcile_status = 'matched' WHERE id = ?", settled.saleId);
    // A message that arrived for a past day and was never matched.
    const txn = await message(8000, at('2026-11-18', '14:05'));

    const first = await reconcileDay(db, LATER);
    expect(first.earlier.map((sale) => sale.saleId)).toEqual([withMessage.saleId, unpaid.saleId]);
    expect(first.earlier.map((sale) => sale.messages.map((m) => m.txnId))).toEqual([[txn], []]);
    // Reading them changes nothing about those days.
    expect(await saleStatus(settled.saleId)).toBe('matched');
    expect(await saleStatus(withMessage.saleId)).toBe('unresolved');
    expect(await txnStatus(txn)).toBe('unmatched');

    await pairPayment(db, first.earlier[0].paymentId, txn);
    await markSalePaid(db, unpaid.saleId);
    expect((await reconcileDay(db, LATER)).earlier).toEqual([]);
    // A sale of the day being looked at is that day's question, not an earlier one.
    await recordSale(db, mobileSale(variantId, at(LATER, '09:00')));
    expect((await reconcileDay(db, LATER)).earlier).toEqual([]);
  });

  it('IT-REC-12 counts the questions for the tab badge without writing anything', async () => {
    const { variantId } = await product(5);
    const paid = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    await recordSale(db, mobileSale(variantId, at(DAY, '14:00')));
    const txn = await message(8000, at(DAY, '10:02'));
    await message(45000, at(DAY, '15:00'));
    const queued = await count(db, 'sync_queue');

    const read = await reconcileDay(db, DAY, 30, { save: false });
    // One sale with no message and one message with no sale.
    expect(openQuestionCount(read)).toBe(2);
    expect(await saleStatus(paid.saleId)).toBe('unresolved');
    expect(await txnStatus(txn)).toBe('unmatched');
    expect(await count(db, 'sync_queue')).toBe(queued);
    expect(await count(db, 'reconciliation')).toBe(0);

    expect(openQuestionCount(await reconcileDay(db, DAY))).toBe(2);
    expect(await saleStatus(paid.saleId)).toBe('matched');
  });

  it('IT-REC-10 demo messages match the newest open sale and add one orphan only', async () => {
    const { variantId } = await product(5);
    const { saleId } = await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    // The demo stamps messages with "now", so run it on today's real date.
    await db.runAsync('UPDATE sale SET created_at = ?', new Date().toISOString());
    expect(await injectDemoMessages(db)).toEqual({ matched: 1, orphan: 1 });
    expect(await injectDemoMessages(db)).toEqual({ matched: 0, orphan: 0 });
    await reconcileDay(db);
    expect(await saleStatus(saleId)).toBe('matched');
  });
});

describe('IT-TAX tax and TaxPot', () => {
  beforeEach(async () => {
    await ensureTaxPeriod(db, rules, DAY);
  });

  async function periodId() {
    return (await taxSnapshot(db, DAY)).period!.id;
  }

  it('IT-TAX-01 sums only this period\'s active sales as turnover', async () => {
    const { variantId } = await product(20);
    await recordSale(db, cashSale(variantId, 1, at('2026-11-01', '00:10')));
    await recordSale(db, cashSale(variantId, 1, at('2026-11-30', '23:50')));
    await recordSale(db, cashSale(variantId, 1, at('2026-10-31', '23:50')));
    const voided = await recordSale(db, cashSale(variantId, 1, at(DAY, '10:00')));
    await voidSale(db, voided.saleId, 'x');
    expect((await taxSnapshot(db, DAY)).turnover).toBe(16000);
  });

  it('IT-TAX-02 counts only unreconciled mobile money sales as unresolved', async () => {
    const { variantId } = await product(20);
    await recordSale(db, cashSale(variantId));
    await recordSale(db, mobileSale(variantId));
    expect((await taxSnapshot(db, DAY)).unresolvedSales).toBe(1);
  });

  it('IT-TAX-03 records a payment made elsewhere and marks the period paid', async () => {
    const id = await periodId();
    await expect(recordTaxPaidElsewhere(db, id, 0)).rejects.toThrow();
    expect((await taxSnapshot(db, DAY)).period?.paid).toBe(false);
    expect(await recordTaxPaidElsewhere(db, id, 7500)).toMatchObject({ amount: 7500 });
    expect((await taxSnapshot(db, DAY)).period?.paid).toBe(true);
    const queued = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM sync_queue WHERE entity = 'tax_period' AND operation = 'update'"
    );
    expect(JSON.parse(queued!.payload)).toMatchObject({ id, paid: true, amountPaid: 7500 });
  });

  it('IT-TAX-05 shows an empty snapshot before any tax period exists', async () => {
    const fresh = await openTestDb();
    expect(await taxSnapshot(fresh, DAY)).toEqual({ turnover: 0, yearToDate: 0, period: null, unresolvedSales: 0, atRisk: 0 });
    fresh.close();
  });
});

describe('IT-MONEY expenses, review, close and answers', () => {
  const owner: Actor = { id: 'owner-1', name: 'Mercy Banda', role: 'owner' };
  const staff: Actor = { id: 'staff-1', name: 'Given Phiri', role: 'staff' };
  let variantId: string;

  beforeEach(async () => {
    await shop();
    ({ variantId } = await product(20));
  });

  const spend = (actor: Actor, amount: number, extra: Partial<ExpenseInput> = {}) =>
    createExpense(db, actor, { category: 'transport', amount, paidFrom: 'cash', spentAt: at(DAY, '11:00'), ...extra });

  const expectedCash = async () => (await reconcileDay(db, DAY)).cash.expected;

  const queued = async (entity: string) =>
    (await db.getAllAsync<{ payload: string }>('SELECT payload FROM sync_queue WHERE entity = ? ORDER BY rowid', entity)).map(
      (row) => JSON.parse(row.payload) as Record<string, unknown>
    );

  const dayRow = () => db.getFirstAsync<Record<string, unknown>>('SELECT * FROM reconciliation WHERE day = ?', DAY);

  const mobilePayments = async () =>
    (
      await db.getAllAsync<{ id: string }>(
        `SELECT p.id FROM payment p JOIN sale s ON s.id = p.sale_id
          WHERE p.method = 'mobile_money' ORDER BY s.created_at`
      )
    ).map((row) => row.id);

  it('IT-MONEY-01 takes cash expenses from the drawer at once, and leaves mobile money out of it', async () => {
    await recordSale(db, cashSale(variantId, 2));
    expect(await expectedCash()).toBe(16_000);

    const claim = await spend(staff, 3_000, { note: '  bus to market  ' });
    await spend(staff, 5_000, { paidFrom: 'mobile_money', provider: 'MTN', category: 'airtime' });

    expect(claim).toMatchObject({ status: 'pending', note: 'bus to market', createdByName: 'Given Phiri', provider: null });
    expect(await expectedCash()).toBe(13_000);
    expect(await queued('expense')).toEqual([
      expect.objectContaining({ id: claim.id, amount: 3_000, status: 'pending', updatedAt: claim.updatedAt }),
      expect.objectContaining({ paidFrom: 'mobile_money', provider: 'MTN' }),
    ]);
  });

  it('IT-MONEY-02 approves the owner’s own entry and shows staff only theirs', async () => {
    const mine = await spend(owner, 1_000);
    const theirs = await spend(staff, 2_000);
    expect(mine).toMatchObject({ status: 'approved', reviewedBy: 'owner-1' });
    expect((await listExpensesForDay(db, DAY, owner)).map((row) => row.id).sort()).toEqual([mine.id, theirs.id].sort());
    expect((await listExpensesForDay(db, DAY, staff)).map((row) => row.id)).toEqual([theirs.id]);
    expect((await listPendingExpenses(db, owner)).map((row) => row.id)).toEqual([theirs.id]);
  });

  it('IT-MONEY-03 lets only the owner decide, and keeps a rejected claim in the cash', async () => {
    await recordSale(db, cashSale(variantId));
    const claim = await spend(staff, 2_000);
    await expect(reviewExpense(db, staff, claim.id, 'approved')).rejects.toThrow(PermissionError);

    await reviewExpense(db, owner, claim.id, 'rejected');
    expect((await listExpensesForDay(db, DAY, owner))[0]).toMatchObject({ status: 'rejected', reviewedBy: 'owner-1' });
    expect(await expectedCash()).toBe(6_000);
    expect(await listPendingExpenses(db, owner)).toEqual([]);
    expect((await queued('expense')).at(-1)).toMatchObject({ id: claim.id, status: 'rejected', createdBy: 'staff-1' });
  });

  it('IT-MONEY-04 takes the owner’s own money from the drawer, for the owner only', async () => {
    await recordSale(db, cashSale(variantId));
    await expect(createOwnerDrawing(db, staff, { amount: 500 })).rejects.toThrow(PermissionError);
    await createOwnerDrawing(db, owner, { amount: 3_000, at: at(DAY, '12:00') });
    expect(await expectedCash()).toBe(5_000);
    expect(await listDrawingsForDay(db, DAY)).toHaveLength(1);
    expect(await queued('money_movement')).toEqual([expect.objectContaining({ kind: 'owner_drawing', amount: 3_000 })]);
  });

  it('IT-MONEY-05 refuses amounts that are not a whole number above zero', async () => {
    for (const amount of [0, -5, 10.5]) {
      await expect(spend(staff, amount)).rejects.toThrow('above K0');
    }
    expect(await count(db, 'expense')).toBe(0);
  });

  it('IT-MONEY-06 locks a closed day until the owner opens it again', async () => {
    await saveCashFloat(db, 1_000, DAY);
    await recordSale(db, cashSale(variantId));
    await spend(staff, 2_000);
    await expect(closeDay(db, owner, DAY)).rejects.toThrow('Count the cash');
    await saveCashCount(db, DAY, 7_000, undefined, true, 'owner-1');
    await expect(closeDay(db, staff, DAY)).rejects.toThrow(PermissionError);

    await closeDay(db, owner, DAY);
    const closed = await dayRow();
    expect(closed).toMatchObject({
      status: 'closed',
      closed_by: 'owner-1',
      counted_by: 'owner-1',
      tolerance: 0,
      expected_cash: 7_000,
      counted_cash: 7_000,
    });
    expect((await queued('reconciliation')).at(-1)).toMatchObject({
      status: 'closed',
      closedBy: 'owner-1',
      countedBy: 'owner-1',
      expectedCash: 7_000,
      tolerance: 0,
    });

    // Nothing rewrites a closed day: not matching, a recount, new change or new spending.
    await recordSale(db, cashSale(variantId, 1, at(DAY, '10:30')));
    const day = await reconcileDay(db, DAY);
    expect(day.cash).toMatchObject({ closed: true, expected: 7_000, countedCash: 7_000 });
    await expect(saveCashCount(db, DAY, 1, undefined, true)).rejects.toThrow(DayClosedError);
    await saveCashFloat(db, 9_000, DAY);
    await expect(spend(staff, 100)).rejects.toThrow(DayClosedError);
    await expect(createOwnerDrawing(db, owner, { amount: 100, at: at(DAY, '12:00') })).rejects.toThrow(DayClosedError);
    expect(await dayRow()).toEqual(closed);

    await expect(reopenDay(db, staff, DAY)).rejects.toThrow(PermissionError);
    await reopenDay(db, owner, DAY);
    expect(await dayRow()).toMatchObject({ status: 'open', closed_at: null, closed_by: null, counted_cash: 7_000 });
    expect((await queued('reconciliation')).at(-1)).toMatchObject({ status: 'open', closedAt: null });
    await spend(staff, 100);
  });

  it('IT-MONEY-07 asks for a new count when cash moved after the last one', async () => {
    const today = todayLocal();
    await saveCashCount(db, today, 0, undefined, true);
    await createExpense(db, staff, {
      category: 'other',
      amount: 500,
      paidFrom: 'cash',
      spentAt: new Date(Date.now() + 1_000).toISOString(),
    });
    expect((await reconcileDay(db, today)).movedAfterCount).toBe(true);
    await expect(closeDay(db, owner, today)).rejects.toThrow(RecountNeededError);
  });

  it('IT-MONEY-08 answers items with a reason, and keeps who and when', async () => {
    const paid = await recordSale(db, mobileSale(variantId, at(DAY, '09:00')));
    const wrong = await recordSale(db, mobileSale(variantId, at(DAY, '14:00')));
    const txn = await message(45_000, at(DAY, '16:00'));
    const [first, second] = await mobilePayments();

    await expect(
      resolveReconciliationItem(db, staff, { kind: 'sale_no_payment', refId: first, reason: 'customer_paid' })
    ).rejects.toThrow(PermissionError);

    await resolveReconciliationItem(db, owner, { kind: 'sale_no_payment', refId: first, reason: 'customer_paid' });
    expect(await saleStatus(paid.saleId)).toBe('matched');

    const before = await stockOf(db, variantId);
    await resolveReconciliationItem(db, owner, {
      kind: 'sale_no_payment',
      refId: second,
      reason: 'staff_error',
      note: 'rung up by mistake',
    });
    expect(await stockOf(db, variantId)).toBe(before + 1);
    expect(await count(db, 'sale', "id = ? AND status = 'void'", wrong.saleId)).toBe(1);

    await resolveReconciliationItem(db, owner, { kind: 'payment_no_sale', refId: txn, reason: 'not_a_sale' });
    expect(await txnStatus(txn)).toBe('ignored');

    const items = await listReconciliationItems(db, { day: DAY });
    expect(items).toHaveLength(3);
    expect(items.find((item) => item.refId === second)).toMatchObject({
      id: `ri_${second}`,
      kind: 'sale_no_payment',
      status: 'resolved',
      reason: 'staff_error',
      note: 'rung up by mistake',
      resolvedBy: 'owner-1',
    });
    expect(await queued('reconciliation_item')).toHaveLength(3);
  });

  it('IT-MONEY-09 writes nothing when an answer cannot be applied', async () => {
    await recordSale(db, mobileSale(variantId));
    const [payment] = await mobilePayments();
    await expect(
      resolveReconciliationItem(db, owner, { kind: 'needs_review', refId: payment, reason: 'customer_paid' })
    ).rejects.toThrow('Pick the message');
    await expect(
      resolveReconciliationItem(db, owner, { kind: 'needs_review', refId: payment, reason: 'customer_paid', txnId: 'mm_gone' })
    ).rejects.toThrow('cannot pay');
    expect(await count(db, 'reconciliation_item')).toBe(0);
  });

  it('IT-MONEY-11 puts money in, money out, the drawer and open items on the receipt', async () => {
    await saveCashFloat(db, 1_000, DAY);
    await recordSale(db, cashSale(variantId, 2));
    await recordSale(db, mobileSale(variantId, at(DAY, '12:00')));
    await spend(owner, 2_000, { category: 'rent' });
    const claim = await spend(staff, 500);
    await reviewExpense(db, owner, claim.id, 'rejected');
    await spend(staff, 700, { paidFrom: 'mobile_money' });
    await createOwnerDrawing(db, owner, { amount: 1_500, at: at(DAY, '13:00') });
    await reconcileDay(db, DAY);
    await saveCashCount(db, DAY, 12_000, 'short', true, 'owner-1');

    await expect(dayReceipt(db, DAY, staff)).rejects.toThrow(PermissionError);
    const receipt = await dayReceipt(db, DAY, owner);
    expect(receipt).toMatchObject({
      closed: false,
      openingFloat: 1_000,
      cashSales: 16_000,
      mobileSales: 8_000,
      drawerSales: 16_000,
      // Rent, the rejected claim and the drawing; not the mobile money claim.
      drawerOut: 4_000,
      expected: 13_000,
      countedCash: 12_000,
      difference: -1_000,
      status: 'short',
      changedAfter: false,
    });
    expect(receipt.expenses.map((expense) => expense.status).sort()).toEqual(['approved', 'pending', 'rejected']);
    expect(receipt.stillOpen).toEqual([expect.objectContaining({ kind: 'sale_no_payment', amount: 8_000, day: DAY })]);

    const [item] = receipt.stillOpen;
    await closeDay(db, owner, DAY, { accept: [{ kind: item.kind, refId: item.refId, reason: 'other', note: 'will pay' }] });
    const closed = await dayReceipt(db, DAY, owner);
    expect(closed).toMatchObject({ closed: true, expected: 13_000, difference: -1_000, stillOpen: [] });
    expect(closed.accepted).toEqual([
      expect.objectContaining({ amount: 8_000, provider: 'MTN', item: expect.objectContaining({ reason: 'other' }) }),
    ]);
    // An accepted item is no longer asked about.
    expect((await reconcileDay(db, DAY)).salesWithoutPayment).toEqual([]);

    // A sale that reaches a closed day is flagged, and the closed figures stay.
    await recordSale(db, cashSale(variantId, 1, at(DAY, '09:00')));
    expect(await dayReceipt(db, DAY, owner)).toMatchObject({ expected: 13_000, changedAfter: true });
  });

  it('IT-MONEY-13 keeps unanswered sales and money from earlier days until they are answered', async () => {
    await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const txn = await message(45_000, at(DAY, '15:00'));
    await reconcileDay(db, DAY);

    const later = await reconcileDay(db, '2026-11-19');
    expect(later.earlier).toHaveLength(1);
    expect(later.earlierPayments).toEqual([expect.objectContaining({ txnId: txn, amount: 45_000, provider: 'MTN' })]);
    expect(openQuestionCount(later)).toBe(2);
    expect((await listOpenItems(db)).map((item) => [item.kind, item.day])).toEqual([
      ['sale_no_payment', DAY],
      ['payment_no_sale', DAY],
    ]);

    await resolveReconciliationItem(db, owner, { kind: 'payment_no_sale', refId: txn, reason: 'provider_charge' });
    await resolveReconciliationItem(db, owner, {
      kind: 'sale_no_payment',
      refId: later.earlier[0].paymentId,
      reason: 'wrong_number',
    });
    const after = await reconcileDay(db, '2026-11-19');
    expect(after.earlier).toEqual([]);
    expect(after.earlierPayments).toEqual([]);
    expect(await listOpenItems(db)).toEqual([]);
    // A charge leaves the message on file, so a sale could still claim it.
    expect(await txnStatus(txn)).toBe('unmatched');
  });

  it('IT-MONEY-16 frees the messages of a sale that is answered without them', async () => {
    await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    const one = await message(8000, at(DAY, '10:01'));
    const two = await message(8000, at(DAY, '10:02'));
    const [open] = (await reconcileDay(db, DAY)).needsReview;
    expect((await listOpenItems(db)).map((item) => item.kind)).toEqual(['needs_review']);

    await resolveReconciliationItem(db, owner, { kind: 'needs_review', refId: open.paymentId, reason: 'wrong_number' });
    const day = await reconcileDay(db, DAY);
    expect(day.needsReview).toEqual([]);
    expect(day.salesWithoutPayment).toEqual([]);
    expect(day.paymentsWithoutSale.map((row) => row.txnId).sort()).toEqual([one, two].sort());
    expect((await listOpenItems(db)).map((item) => item.refId).sort()).toEqual([one, two].sort());
  });

  it('IT-MONEY-14 shows tax how much is at risk, without the answered sales', async () => {
    await ensureTaxPeriod(db, rules, DAY);
    await recordSale(db, mobileSale(variantId, at(DAY, '10:00')));
    await recordSale(db, mobileSale(variantId, at(DAY, '14:00')));
    expect(await taxSnapshot(db, DAY)).toMatchObject({ unresolvedSales: 2, atRisk: 16_000 });

    const [first] = await mobilePayments();
    await resolveReconciliationItem(db, owner, { kind: 'sale_no_payment', refId: first, reason: 'other' });
    expect(await taxSnapshot(db, DAY)).toMatchObject({ unresolvedSales: 1, atRisk: 8_000 });
  });

  it('IT-MONEY-15 states money in and out for the owner only', async () => {
    await recordSale(db, cashSale(variantId, 3));
    await spend(owner, 4_000, { category: 'rent' });
    await spend(staff, 1_000);
    await createOwnerDrawing(db, owner, { amount: 2_000, at: at(DAY, '12:00') });
    // The day after is outside the period.
    await spend(owner, 9_999, { spentAt: at('2026-11-18', '10:00') });

    await expect(moneyStatement(db, staff, DAY, DAY)).rejects.toThrow(PermissionError);
    expect(await moneyStatement(db, owner, '2026-11-11', DAY)).toEqual({
      moneyIn: 24_000,
      moneyOut: 7_000,
      left: 17_000,
      // Three shirts at K80, bought at K50.
      grossProfit: 9_000,
      expenses: 4_000,
      stockBought: 0,
      byCategory: [{ category: 'rent', total: 4_000 }],
      netProfit: 5_000,
      drawings: 2_000,
      notShop: 0,
      waiting: 1_000,
    });
  });

  it('IT-MONEY-12 lists past days with their difference and open items', async () => {
    await recordSale(db, cashSale(variantId));
    await saveCashCount(db, DAY, 8_000, undefined, true);
    await closeDay(db, owner, DAY);
    await recordSale(db, mobileSale(variantId, at('2026-11-16', '10:00')));
    // A day that was only looked at is not history.
    await reconcileDay(db, '2026-11-15');

    expect(await listDayHistory(db, '2026-11-19')).toEqual([
      { day: DAY, closed: true, difference: 0, status: 'balanced', openCount: 0 },
      { day: '2026-11-16', closed: false, difference: null, status: null, openCount: 1 },
    ]);
  });

  it('IT-MONEY-10 accepts open items at closing and opens them again with the day', async () => {
    await recordSale(db, mobileSale(variantId));
    await reconcileDay(db, DAY);
    const [payment] = await mobilePayments();
    await saveCashCount(db, DAY, 0, undefined, true);
    await closeDay(db, owner, DAY, {
      accept: [{ kind: 'sale_no_payment', refId: payment, reason: 'wrong_number' }],
    });
    expect(await listReconciliationItems(db, { status: 'accepted' })).toEqual([
      expect.objectContaining({ refId: payment, reason: 'wrong_number', resolvedBy: 'owner-1' }),
    ]);

    await reopenDay(db, owner, DAY);
    expect(await listReconciliationItems(db)).toEqual([
      expect.objectContaining({ refId: payment, status: 'open', resolvedBy: null, resolvedAt: null }),
    ]);
  });
});

describe('TaxMate chat on this phone', () => {
  it('IT-TM-1 keeps chats per owner, names a chat after the first question and keeps order', async () => {
    await createOwner(db, { id: 'owner_1', name: 'Elton', phone: '0971234567', pinHash: 'h' });
    const chat = await createTaxMateConversation(db, 'owner_1');
    expect((await listTaxMateConversations(db, 'owner_1'))[0]).toMatchObject({ id: chat, title: '' });

    await appendTaxMateMessage(db, 'owner_1', chat, { role: 'assistant', content: 'Hello.' });
    await appendTaxMateMessage(db, 'owner_1', chat, { role: 'user', content: 'How are my sales?' });
    await appendTaxMateMessage(db, 'owner_1', chat, {
      role: 'assistant',
      content: 'Synced sales: K10.00.',
      suggestions: [{ id: 3, question: 'What is a TPIN?' }],
    });

    expect((await listTaxMateConversations(db, 'owner_1'))[0].title).toBe('How are my sales?');
    const messages = await loadTaxMateMessages(db, 'owner_1', chat);
    expect(messages.map((m) => m.content)).toEqual(['Hello.', 'How are my sales?', 'Synced sales: K10.00.']);
    expect(messages[2].suggestions).toEqual([{ id: 3, question: 'What is a TPIN?' }]);

    expect(await loadTaxMateMessages(db, 'someone_else', chat)).toEqual([]);
    await expect(appendTaxMateMessage(db, 'someone_else', chat, { role: 'user', content: 'Hi' })).rejects.toThrow();
  });

  it('IT-TM-3 keeps both messages when the question and answer are saved at the same time', async () => {
    // The chat screen saves the question and, moments later, the answer without
    // waiting for the first write; both must survive.
    await createOwner(db, { id: 'owner_1', name: 'Elton', phone: '0971234567', pinHash: 'h' });
    const chat = await createTaxMateConversation(db, 'owner_1');
    await Promise.all([
      appendTaxMateMessage(db, 'owner_1', chat, { role: 'user', content: 'When is my tax due?' }),
      appendTaxMateMessage(db, 'owner_1', chat, { role: 'assistant', content: 'Due dates are set by ZRA.' }),
    ]);
    const saved = await loadTaxMateMessages(db, 'owner_1', chat);
    expect(saved.map((m) => m.content).sort()).toEqual(['Due dates are set by ZRA.', 'When is my tax due?']);
    expect((await listTaxMateConversations(db, 'owner_1'))[0].title).toBe('When is my tax due?');
  });

  it('IT-TM-2 moves chats with the owner when the shop is saved online', async () => {
    await createOwner(db, { id: 'owner_phone', name: 'Elton', phone: '0971234567', pinHash: 'h' });
    const chat = await createTaxMateConversation(db, 'owner_phone');
    await appendTaxMateMessage(db, 'owner_phone', chat, { role: 'user', content: 'Hi' });

    await rekeyOwner(db, 'owner_phone', '42');

    expect(await listTaxMateConversations(db, 'owner_phone')).toEqual([]);
    expect((await loadTaxMateMessages(db, '42', chat)).map((m) => m.content)).toEqual(['Hi']);
  });
});
