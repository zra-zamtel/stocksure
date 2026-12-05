import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closeDay,
  createExpense,
  createOwnerDrawing,
  enqueueSync,
  getSmartInvoiceLink,
  listTaxPotEntries,
  listSmartInvoiceReceipts,
  reopenDay,
  resolveReconciliationItem,
  reviewExpense,
  saveCashCount,
} from './repos';
import {
  applyPulledChange,
  applyServerChanges,
  pullChanges,
  pushOutbox,
  rememberShopOwnerId,
  shopOwnerId,
} from './sync';
import { count, openTestDb, type TestDb } from '@/test/sqlite';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { hostUri: '192.168.1.20:8081' } },
}));

const NOW = '2026-11-18T08:00:00Z';

function respond(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function echoAccepted() {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as {
      changes: { queueId: string }[];
    };
    return new Response(
      JSON.stringify({
        accepted: body.changes.map((change) => change.queueId),
        rejected: [],
        serverTime: NOW,
        cursor: '1',
      }),
      { status: 200 }
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

let db: TestDb;

beforeEach(async () => {
  db = await openTestDb();
});

afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
});

describe('IT-SYNC outbox push', () => {
  it('uploads the queue, deletes accepted rows and records the sync time', async () => {
    await enqueueSync(db, 'shop', 'shop_1', 'create', { id: 'shop_1', name: 'Test Shop' });
    const fetchMock = echoAccepted();

    const result = await pushOutbox(db, 'jwt');

    expect(result).toEqual({ pushed: 1, rejected: 0, pending: 0 });
    expect(await count(db, 'sync_queue')).toBe(0);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://192.168.1.20:8000/api/v1/sync/push');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt');
    const body = JSON.parse(init.body as string);
    expect(body.changes[0]).toMatchObject({
      entity: 'shop',
      entityId: 'shop_1',
      operation: 'create',
      payload: { id: 'shop_1', name: 'Test Shop' },
    });
    const meta = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = 'lastPushAt'"
    );
    expect(meta?.value).toBeTruthy();
  });

  it('keeps rejected rows and stores the reason for the next attempt', async () => {
    await enqueueSync(db, 'product', 'prod_1', 'create', { id: 'prod_1' });
    const row = await db.getFirstAsync<{ id: string }>('SELECT id FROM sync_queue');
    respond(200, {
      accepted: [],
      rejected: [{ queueId: row?.id, reason: 'productId does not exist' }],
      serverTime: NOW,
      cursor: '1',
    });

    const result = await pushOutbox(db, 'jwt');

    expect(result).toEqual({ pushed: 0, rejected: 1, pending: 1 });
    const queued = await db.getFirstAsync<{ attempts: number; last_error: string }>(
      'SELECT attempts, last_error FROM sync_queue'
    );
    expect(queued).toMatchObject({ attempts: 1, last_error: 'productId does not exist' });
  });
});

describe('IT-SYNC pull and apply', () => {
  it('applies a shop and advances the cursor', async () => {
    respond(200, {
      changes: [
        {
          entity: 'shop',
          entityId: 'shop_1',
          operation: 'create',
          payload: {
            id: 'shop_1',
            name: 'Pulled Shop',
            type: 'shoes',
            town: 'Kabwe',
            currency: 'ZMW',
            language: 'en',
            usesBarcodes: false,
            lowStockDefault: 3,
            turnoverTaxRegistered: false,
            providersJson: [],
            onboardingCompleted: true,
            createdAt: NOW,
            updatedAt: NOW,
          },
          cursor: '1',
          clientCreatedAt: NOW,
        },
      ],
      nextCursor: '1',
      serverTime: NOW,
    });

    const result = await pullChanges(db, 'jwt');

    expect(result).toEqual({ applied: 1, nextCursor: '1' });
    const shop = await db.getFirstAsync<{ name: string; onboarding_completed: number }>(
      'SELECT name, onboarding_completed FROM shop WHERE id = ?',
      'shop_1'
    );
    expect(shop).toEqual({ name: 'Pulled Shop', onboarding_completed: 1 });
    const meta = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = 'cursor'"
    );
    expect(meta?.value).toBe('1');
  });

  it('restores mobile money providers sent under the phone\'s own key, `providers`', async () => {
    respond(200, {
      changes: [
        {
          entity: 'shop',
          entityId: 'shop_1',
          operation: 'create',
          payload: { id: 'shop_1', name: 'Pulled Shop', type: 'shoes', town: 'Kabwe', providers: [], createdAt: NOW, updatedAt: NOW },
          cursor: '1',
          clientCreatedAt: NOW,
        },
        {
          entity: 'shop',
          entityId: 'shop_1',
          operation: 'update',
          payload: { id: 'shop_1', providers: ['MTN', 'Airtel'], turnoverTaxRegistered: true, tpin: '1002003004', updatedAt: NOW },
          cursor: '2',
          clientCreatedAt: NOW,
        },
      ],
      nextCursor: '2',
      serverTime: NOW,
    });

    await pullChanges(db, 'jwt');

    const shop = await db.getFirstAsync<{ name: string; providers_json: string; tpin: string }>(
      'SELECT name, providers_json, tpin FROM shop WHERE id = ?',
      'shop_1'
    );
    expect(shop?.name).toBe('Pulled Shop');
    expect(JSON.parse(shop?.providers_json ?? '[]')).toEqual(['MTN', 'Airtel']);
    expect(shop?.tpin).toBe('1002003004');
  });

  it('applies a pulled shop profile, and keeps it when a later change leaves it out', async () => {
    respond(200, {
      changes: [
        {
          entity: 'shop',
          entityId: 'shop_1',
          operation: 'create',
          payload: { id: 'shop_1', name: 'Glow', type: 'other', profileId: 'health_beauty', town: 'Kabwe', providers: [], createdAt: NOW, updatedAt: NOW },
          cursor: '1',
          clientCreatedAt: NOW,
        },
        {
          // An older server or phone that does not know about profiles.
          entity: 'shop',
          entityId: 'shop_1',
          operation: 'update',
          payload: { id: 'shop_1', name: 'Glow Beauty', type: 'other', updatedAt: NOW },
          cursor: '2',
          clientCreatedAt: NOW,
        },
      ],
      nextCursor: '2',
      serverTime: NOW,
    });

    await pullChanges(db, 'jwt');

    const shop = await db.getFirstAsync<{ name: string; type: string; profile_id: string }>(
      'SELECT name, type, profile_id FROM shop WHERE id = ?',
      'shop_1'
    );
    expect(shop).toEqual({ name: 'Glow Beauty', type: 'other', profile_id: 'health_beauty' });
  });

  it('accepts the snake_case profile_id spelling', async () => {
    respond(200, {
      changes: [
        {
          entity: 'shop',
          entityId: 'shop_1',
          operation: 'create',
          payload: { id: 'shop_1', name: 'Bar', type: 'other', profile_id: 'bar', town: 'Kabwe', providers: [], createdAt: NOW, updatedAt: NOW },
          cursor: '1',
          clientCreatedAt: NOW,
        },
      ],
      nextCursor: '1',
      serverTime: NOW,
    });

    await pullChanges(db, 'jwt');

    const shop = await db.getFirstAsync<{ profile_id: string }>('SELECT profile_id FROM shop WHERE id = ?', 'shop_1');
    expect(shop?.profile_id).toBe('bar');
  });

  it('applies pulled product fields for unit, warning, expiry and batch', async () => {
    await applyPulledChange(db, {
      entity: 'shop',
      entityId: 'shop_1',
      operation: 'create',
      payload: { id: 'shop_1', name: 'Glow', type: 'other', profileId: 'health_beauty', town: 'Kabwe', providers: [], createdAt: NOW, updatedAt: NOW },
      cursor: '1',
      clientCreatedAt: NOW,
    });
    await applyPulledChange(db, {
      entity: 'product',
      entityId: 'prod_1',
      operation: 'create',
      payload: {
        id: 'prod_1',
        name: 'Amoxil',
        defaultBuyPrice: 1000,
        defaultSellPrice: 2000,
        unit: 'strip',
        sale_warning: 'Rx only',
        createdAt: NOW,
        updatedAt: NOW,
      },
      cursor: '2',
      clientCreatedAt: NOW,
    });
    await applyPulledChange(db, {
      entity: 'product_variant',
      entityId: 'var_1',
      operation: 'create',
      payload: {
        id: 'var_1',
        productId: 'prod_1',
        buyPrice: 1000,
        sellPrice: 2000,
        lowStockLevel: 1,
        expiryDate: '2027-06-30',
        batchNo: 'B12',
        createdAt: NOW,
        updatedAt: NOW,
      },
      cursor: '3',
      clientCreatedAt: NOW,
    });
    // A later restock update sends only what changed; the rest stays.
    await applyPulledChange(db, {
      entity: 'product_variant',
      entityId: 'var_1',
      operation: 'update',
      payload: { id: 'var_1', expiry_date: '2028-01-31', updatedAt: NOW },
      cursor: '4',
      clientCreatedAt: NOW,
    });
    expect(
      await db.getFirstAsync('SELECT unit, sale_warning FROM product WHERE id = ?', 'prod_1')
    ).toEqual({ unit: 'strip', sale_warning: 'Rx only' });
    expect(
      await db.getFirstAsync('SELECT expiry_date, batch_no, buy_price FROM product_variant WHERE id = ?', 'var_1')
    ).toEqual({ expiry_date: '2028-01-31', batch_no: 'B12', buy_price: 1000 });
  });

  it('stores an empty pulled barcode as none, so two variants without one both fit', async () => {
    await applyPulledChange(db, {
      entity: 'product',
      entityId: 'prod_1',
      operation: 'create',
      payload: { id: 'prod_1', name: 'Sneaker', defaultBuyPrice: 1000, defaultSellPrice: 2000, createdAt: NOW, updatedAt: NOW },
      cursor: '1',
      clientCreatedAt: NOW,
    });
    for (const id of ['var_1', 'var_2']) {
      await applyPulledChange(db, {
        entity: 'product_variant',
        entityId: id,
        operation: 'create',
        payload: { id, productId: 'prod_1', size: id, barcode: '', buyPrice: 1000, sellPrice: 2000, createdAt: NOW, updatedAt: NOW },
        cursor: id,
        clientCreatedAt: NOW,
      });
    }
    expect(await count(db, 'product_variant', 'barcode IS NULL')).toBe(2);
  });

  it('stores a pulled variant\'s attributes, and keeps them when an update leaves them out', async () => {
    await applyPulledChange(db, {
      entity: 'shop',
      entityId: 'shop_1',
      operation: 'create',
      payload: { id: 'shop_1', name: 'Bar', type: 'other', profileId: 'bar', town: 'Kabwe', providers: [], createdAt: NOW, updatedAt: NOW },
      cursor: '1',
      clientCreatedAt: NOW,
    });
    await applyPulledChange(db, {
      entity: 'product',
      entityId: 'prod_1',
      operation: 'create',
      payload: { id: 'prod_1', name: 'Castle Lager', defaultBuyPrice: 1, defaultSellPrice: 2, createdAt: NOW, updatedAt: NOW },
      cursor: '2',
      clientCreatedAt: NOW,
    });
    const attributes = [
      { key: 'pack', value: 'Crate' },
      { key: 'size', value: '330 ml' },
    ];
    await applyPulledChange(db, {
      entity: 'product_variant',
      entityId: 'var_1',
      operation: 'create',
      payload: { id: 'var_1', productId: 'prod_1', size: 'Crate', colour: '330 ml', attributes, buyPrice: 1, sellPrice: 2, createdAt: NOW, updatedAt: NOW },
      cursor: '3',
      clientCreatedAt: NOW,
    });
    await applyPulledChange(db, {
      entity: 'product_variant',
      entityId: 'var_1',
      operation: 'update',
      payload: { id: 'var_1', buyPrice: 3, updatedAt: NOW },
      cursor: '4',
      clientCreatedAt: NOW,
    });

    const row = await db.getFirstAsync<{ attributes_json: string; buy_price: number }>(
      'SELECT attributes_json, buy_price FROM product_variant WHERE id = ?',
      'var_1'
    );
    expect(JSON.parse(row?.attributes_json ?? 'null')).toEqual(attributes);
    expect(row?.buy_price).toBe(3);
  });

  it('applies a sale with its lines, payment and stock movement', async () => {
    const shop = {
      id: 'shop_1',
      name: 'Shop',
      type: 'shoes',
      town: '',
      currency: 'ZMW',
      language: 'en',
      usesBarcodes: false,
      lowStockDefault: 3,
      turnoverTaxRegistered: false,
      providersJson: [],
      onboardingCompleted: true,
      createdAt: NOW,
      updatedAt: NOW,
    };
    await applyPulledChange(db, {
      entity: 'shop',
      entityId: 'shop_1',
      operation: 'create',
      payload: shop,
      cursor: '1',
      clientCreatedAt: NOW,
    });
    await applyPulledChange(db, {
      entity: 'product',
      entityId: 'prod_1',
      operation: 'create',
      payload: {
        id: 'prod_1',
        name: 'Sneaker',
        defaultBuyPrice: 30000,
        defaultSellPrice: 45000,
        createdAt: NOW,
        updatedAt: NOW,
      },
      cursor: '2',
      clientCreatedAt: NOW,
    });
    await applyPulledChange(db, {
      entity: 'product_variant',
      entityId: 'var_1',
      operation: 'create',
      payload: {
        id: 'var_1',
        productId: 'prod_1',
        size: '41',
        colour: 'Black',
        barcode: '',
        buyPrice: 30000,
        sellPrice: 45000,
        lowStockLevel: 1,
        createdAt: NOW,
        updatedAt: NOW,
      },
      cursor: '3',
      clientCreatedAt: NOW,
    });

    await applyPulledChange(db, {
      entity: 'sale',
      entityId: 'sale_1',
      operation: 'create',
      payload: {
        sale: {
          id: 'sale_1',
          recordedBy: 'owner_1',
          subtotal: 45000,
          discountTotal: 0,
          total: 45000,
          status: 'active',
          reconcileStatus: 'unresolved',
          createdAt: NOW,
          updatedAt: NOW,
        },
        lines: [
          {
            id: 'line_1',
            variantId: 'var_1',
            quantity: 1,
            buyPrice: 30000,
            listPrice: 45000,
            discount: 0,
            finalPrice: 45000,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        payments: [
          {
            id: 'pay_1',
            saleId: 'sale_1',
            method: 'cash',
            amount: 45000,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        stockMovements: [
          {
            id: 'mv_1',
            variantId: 'var_1',
            quantityChange: -1,
            reason: 'sale',
            saleId: 'sale_1',
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
      cursor: '4',
      clientCreatedAt: NOW,
    });

    expect(await count(db, 'sale')).toBe(1);
    expect(await count(db, 'sale_line')).toBe(1);
    expect(await count(db, 'payment')).toBe(1);
    expect(await count(db, 'stock_movement')).toBe(1);
    const stock = await db.getFirstAsync<{ quantity: number }>(
      'SELECT quantity FROM variant_stock WHERE variant_id = ?',
      'var_1'
    );
    expect(stock?.quantity).toBe(-1);
  });
});

describe('IT-SYNC cash counts', () => {
  const change = (entity: string, entityId: string, payload: Record<string, unknown>) => ({
    entity,
    entityId,
    operation: 'update' as const,
    payload,
    cursor: '1',
    clientCreatedAt: NOW,
  });

  it("a staff phone's count replaces the owner's own row for that day", async () => {
    // A row the owner's phone made just by opening the Money tab.
    await db.runAsync(
      "INSERT INTO reconciliation (id, day, created_at, updated_at) VALUES ('rec_old', '2026-11-18', ?, ?)",
      NOW,
      NOW
    );

    await applyPulledChange(
      db,
      change('reconciliation', 'rec_shop_1_2026-11-18', {
        id: 'rec_shop_1_2026-11-18',
        day: '2026-11-18',
        openingFloat: 10000,
        countedCash: 25000,
        note: '',
        createdAt: NOW,
        updatedAt: NOW,
      })
    );

    expect(await db.getAllAsync('SELECT id, opening_float, counted_cash FROM reconciliation')).toEqual([
      { id: 'rec_shop_1_2026-11-18', opening_float: 10000, counted_cash: 25000 },
    ]);
  });

  it('applies the drawer change to the shop and leaves it alone otherwise', async () => {
    await applyPulledChange(
      db,
      change('shop', 'shop_1', { id: 'shop_1', name: 'Shop', type: 'other', town: 'Kabwe', createdAt: NOW, updatedAt: NOW })
    );
    await applyPulledChange(db, change('shop', 'shop_1', { id: 'shop_1', cashFloat: 10000, updatedAt: NOW }));
    await applyPulledChange(db, change('shop', 'shop_1', { id: 'shop_1', name: 'New name', updatedAt: NOW }));

    expect(await db.getFirstAsync('SELECT name, cash_float FROM shop')).toEqual({ name: 'New name', cash_float: 10000 });
  });
});

describe('IT-SYNC money out, closes and answers', () => {
  const owner = { id: 'owner-1', name: 'Mercy', role: 'owner' as const };
  const staff = { id: 'staff-1', name: 'Given', role: 'staff' as const };
  const DAY = '2026-11-17';

  /** Applies everything one phone queued to another, as a pull would. */
  async function replay(from: TestDb, to: TestDb) {
    const queued = await from.getAllAsync<{ entity: string; entity_id: string; operation: string; payload: string }>(
      'SELECT entity, entity_id, operation, payload FROM sync_queue ORDER BY rowid'
    );
    for (const row of queued) {
      await applyPulledChange(to, {
        entity: row.entity,
        entityId: row.entity_id,
        operation: row.operation as 'create' | 'update',
        payload: JSON.parse(row.payload),
      } as Parameters<typeof applyPulledChange>[1]);
    }
  }

  const tables = ['expense', 'money_movement', 'reconciliation_item', 'reconciliation'] as const;
  const dump = (target: TestDb) =>
    Promise.all(tables.map((table) => target.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table} ORDER BY id`)));

  it('gives a second phone the same expenses, takings, answers and close', async () => {
    const claim = await createExpense(db, staff, {
      category: 'transport',
      amount: 500,
      paidFrom: 'cash',
      spentAt: `${DAY}T11:00:00+02:00`,
    });
    await reviewExpense(db, owner, claim.id, 'rejected');
    await createOwnerDrawing(db, owner, { amount: 300, at: `${DAY}T12:00:00+02:00` });
    await db.runAsync(
      `INSERT INTO mobile_money_txn (id, provider, amount, received_at, raw_message, created_at, updated_at)
       VALUES ('mm_1', 'MTN', 900, ?, 'raw', ?, ?)`,
      `${DAY}T13:00:00+02:00`,
      NOW,
      NOW
    );
    await resolveReconciliationItem(db, owner, { kind: 'payment_no_sale', refId: 'mm_1', reason: 'other' });
    await saveCashCount(db, DAY, 0, 'counted', true, owner.id);
    await closeDay(db, owner, DAY);

    const other = await openTestDb();
    await replay(db, other);
    const [expenses, movements, items, closes] = await dump(db);
    const [theirExpenses, theirMovements, theirItems, theirCloses] = await dump(other);
    expect(theirExpenses).toEqual(expenses);
    expect(theirMovements).toEqual(movements);
    expect(theirItems).toEqual(items);
    expect(theirCloses[0]).toMatchObject({
      status: 'closed',
      closed_by: 'owner-1',
      counted_by: 'owner-1',
      counted_cash: closes[0].counted_cash,
      expected_cash: closes[0].expected_cash,
      updated_at: closes[0].updated_at,
    });

    // Opening the day again clears who closed it on the other phone too.
    await db.runAsync('DELETE FROM sync_queue');
    await reopenDay(db, owner, DAY);
    await replay(db, other);
    expect((await dump(other))[3][0]).toMatchObject({ status: 'open', closed_at: null, closed_by: null });
    other.close();
  });
});

describe('IT-SYNC Smart Invoice receipts', () => {
  it('stores the ZRA receipt for a sale and marks the shop as connected', async () => {
    expect(await getSmartInvoiceLink(db)).toBeNull();

    await applyPulledChange(db, {
      entity: 'smart_invoice_receipt',
      entityId: 'sale_1:S',
      operation: 'create',
      cursor: '9',
      clientCreatedAt: '2026-11-23T10:00:00+02:00',
      payload: {
        id: 'sale_1:S',
        saleId: 'sale_1',
        receiptType: 'S',
        invoiceNo: 1,
        originalInvoiceNo: 0,
        resultCode: '000',
        resultMessage: 'It is succeeded',
        receiptNo: 1,
        receiptSignature: 'TQZMKL57AGBMSTPO',
        internalData: 'X',
        sdcId: 'SDC-SIM-ABC123',
        mrcNo: 'SIM1234',
        publishedAt: '2026-11-23T10:00:00+02:00',
        simulated: true,
      },
    });

    const receipts = await listSmartInvoiceReceipts(db, 'sale_1');
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ receiptType: 'S', receiptNo: 1, simulated: true });
    expect((await getSmartInvoiceLink(db))?.sdcId).toBe('SDC-SIM-ABC123');
  });
});

describe('IT-SYNC one shop per phone', () => {
  const shop = {
    entity: 'shop',
    entityId: 'shop_1',
    operation: 'create' as const,
    payload: {
      id: 'shop_1',
      name: 'Phone Shop',
      type: 'shoes',
      town: 'Kabwe',
      currency: 'ZMW',
      language: 'en',
      usesBarcodes: false,
      lowStockDefault: 3,
      turnoverTaxRegistered: false,
      providersJson: [],
      onboardingCompleted: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
    cursor: '1',
    clientCreatedAt: NOW,
  };

  it("sends this phone's shop with every push and pull", async () => {
    await applyPulledChange(db, shop);
    await enqueueSync(db, 'product', 'prod_1', 'create', { id: 'prod_1' });
    const pushMock = echoAccepted();
    await pushOutbox(db, 'jwt');
    const [, pushInit] = pushMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((pushInit.headers as Record<string, string>)['X-Shop-ID']).toBe('shop_1');

    const pullMock = respond(200, { changes: [], nextCursor: '1', serverTime: NOW });
    await pullChanges(db, 'jwt');
    const [, pullInit] = pullMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((pullInit.headers as Record<string, string>)['X-Shop-ID']).toBe('shop_1');
  });

  it('sends no shop header from a phone with no shop yet', async () => {
    await enqueueSync(db, 'shop', 'shop_1', 'create', { id: 'shop_1' });
    const fetchMock = echoAccepted();
    await pushOutbox(db, 'jwt');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-Shop-ID']).toBeUndefined();
  });

  it("knows which owner's shop a staff-only phone belongs to", async () => {
    expect(await shopOwnerId(db)).toBeNull();
    await rememberShopOwnerId(db, 'owner_1');
    expect(await shopOwnerId(db)).toBe('owner_1');
  });
});

describe('IT-SYNC a ZRA payment from the server', () => {
  it('lands at once with its PRN, and the same rows pulled again change nothing', async () => {
    const period = {
      id: 'tax_1', startsOn: '2026-11-01', endsOn: '2026-11-30', turnover: 45000, rateUsed: 0.05,
      estimatedTax: 2250, dueOn: '2026-12-14', paid: false, createdAt: NOW, updatedAt: NOW,
    };
    const paid = {
      id: 'pot_zra_212310068614', periodId: 'tax_1', amount: 2250, kind: 'paid',
      reference: '212310068614', createdAt: NOW, updatedAt: NOW,
    };
    const changes = [
      { entity: 'tax_period', entityId: 'tax_1', operation: 'create' as const, payload: period },
      { entity: 'tax_pot_entry', entityId: paid.id, operation: 'create' as const, payload: paid },
      { entity: 'tax_period', entityId: 'tax_1', operation: 'update' as const, payload: { ...period, paid: true } },
    ];

    await applyServerChanges(db, changes);
    await applyServerChanges(db, changes);

    const entries = await listTaxPotEntries(db, 'tax_1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'paid', amount: 2250, reference: '212310068614' });
    const row = await db.getFirstAsync<{ paid: number }>('SELECT paid FROM tax_period WHERE id = ?', 'tax_1');
    expect(row?.paid).toBe(1);
  });
});
