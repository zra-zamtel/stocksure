// Saving a shop that was made offline, against a real backend.
//
// Skipped unless LIVE_API_URL points at a backend you can write to. Never
// point it at a shared or production database: it registers a new owner.
//
//   LIVE_API_URL=http://127.0.0.1:8765 npx vitest run src/system/save-shop.live.system.test.ts
//
// The phone side is the app's own code: the shop and owner are made on the
// phone with no server call (as setup's "Your shop" step does), a week of
// sales is recorded offline, then "Save my shop" registers that same owner ID
// and the upload queue sends everything. A second, blank phone then restores
// from the server, which proves every sale arrived.
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newId } from '@/core';
import {
  completeOnboarding,
  createOwner,
  createProductWithVariants,
  ensureTaxPeriod,
  getOwner,
  recordSale,
  rekeyOwner,
  saveShopDetails,
} from '@/db/repos';
import { pendingCount, restoreFromServer, syncNow } from '@/db/sync';
import { taxRules } from '@/data/fake';
import { count, openTestDb, type TestDb } from '@/test/sqlite';

// The API base URL is fixed when the module first loads, so set it before any import.
vi.hoisted(() => {
  if (process.env.LIVE_API_URL) process.env.EXPO_PUBLIC_API_URL = process.env.LIVE_API_URL;
});

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { hostUri: '127.0.0.1:8081' } } }));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, data: string) => createHash('sha256').update(data).digest('hex'),
  getRandomBytes: (size: number) => new Uint8Array(randomBytes(size)),
}));

const LIVE = process.env.LIVE_API_URL?.trim();
const DAYS = 7;
const SALES_PER_DAY = 20;

describe.skipIf(!LIVE)('save a shop made offline (live backend)', () => {
  let phone: TestDb;
  let fresh: TestDb;

  beforeAll(async () => {
    phone = await openTestDb();
    fresh = await openTestDb();
  });

  afterAll(() => {
    phone?.close();
    fresh?.close();
  });

  it('uploads a week of offline sales once the shop is saved', { timeout: 120_000 }, async () => {
    const { hashPin } = await import('@/lib/pin');
    const { registerOwnerOnServer } = await import('@/lib/api');

    // Setup: shop first, then the owner, all on the phone.
    await saveShopDetails(phone, {
      name: 'Live Test Grocer',
      town: '',
      profileId: 'grocery',
      language: 'en',
      usesBarcodes: false,
    });
    const ownerPhone = `097${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`;
    const owner = await createOwner(phone, {
      id: newId('owner'),
      name: 'Live Tester',
      phone: ownerPhone,
      pinHash: await hashPin('2468'),
    });
    const bread = await createProductWithVariants(phone, {
      name: 'Bread',
      category: 'Food',
      unit: 'piece',
      variants: [{ attributes: [], buyPrice: 0, sellPrice: 1_000, openingQuantity: DAYS * SALES_PER_DAY }],
    });
    await ensureTaxPeriod(phone, taxRules);
    await completeOnboarding(phone);

    // A week of sales, recorded with no account and no internet.
    const today = new Date();
    let expectedTotal = 0;
    for (let day = DAYS - 1; day >= 0; day -= 1) {
      for (let n = 0; n < SALES_PER_DAY; n += 1) {
        const at = new Date(today.getTime() - day * 86_400_000 - (SALES_PER_DAY - n) * 60_000);
        await recordSale(phone, {
          recordedBy: owner.id,
          createdAt: at.toISOString(),
          lines: [{ variantId: bread.variantIds[0], quantity: 1, buyPrice: 0, sellPrice: 1_000, lineDiscount: 0 }],
          payments: [{ method: 'cash', amount: 1_000 }],
        });
        expectedTotal += 1_000;
      }
    }
    const queued = await pendingCount(phone);
    expect(await count(phone, 'sale')).toBe(DAYS * SALES_PER_DAY);

    // "Save my shop": register the owner already on the phone, same ID.
    const email = `live-${Math.random().toString(16).slice(2, 10)}@example.test`;
    const session = await registerOwnerOnServer({
      id: owner.id,
      name: owner.name,
      phone: owner.phone,
      email,
      password: 'live-test-password',
      pinHash: owner.pinHash,
    });
    // As saveShopOnline does: take the server's owner id before uploading.
    const serverId = String(session.owner.id);
    await rekeyOwner(phone, owner.id, serverId);
    expect((await getOwner(phone))?.id).toBe(serverId);

    // The app syncs in runs; each run sends one batch. Count how many it takes.
    let runs = 0;
    let rejected = 0;
    while ((await pendingCount(phone)) > 0 && runs < 50) {
      const result = await syncNow(phone, session.deviceToken);
      rejected += result.rejected;
      if (result.rejected > 0) {
        const why = await phone.getAllAsync<{ entity: string; operation: string; last_error: string }>(
          'SELECT entity, operation, last_error FROM sync_queue WHERE last_error IS NOT NULL'
        );
        console.log(`run ${runs + 1} rejected:`, JSON.stringify(why));
      }
      runs += 1;
    }
    console.log(`queued ${queued} changes; uploaded in ${runs} sync runs; rejected ${rejected}`);
    expect(rejected).toBe(0);
    expect(await pendingCount(phone)).toBe(0);

    // A blank phone signed in to the same account gets every sale back.
    await restoreFromServer(fresh, session.deviceToken);
    expect(await count(fresh, 'sale')).toBe(DAYS * SALES_PER_DAY);
    const restored = await fresh.getFirstAsync<{ total: number }>('SELECT SUM(total) AS total FROM sale');
    expect(restored?.total).toBe(expectedTotal);
    // Every sale names the owner by the server's id, not the phone's first one.
    const sellers = await fresh.getAllAsync<{ who: string }>('SELECT DISTINCT recorded_by AS who FROM sale');
    expect(sellers).toEqual([{ who: serverId }]);
    const shop = await fresh.getFirstAsync<{ name: string }>('SELECT name FROM shop');
    expect(shop?.name).toBe('Live Test Grocer');
  });
});
