# Test accounts

Owner accounts for trying the app on a phone. Made by:

```bash
cd backend
python manage.py seed_test_accounts           # adds what is missing; run again if it stops
python manage.py seed_test_accounts --reset   # deletes and rebuilds all three
```

The local `.env` points at the shared database, so running it from a laptop
sets the accounts up on the live server. Only test data: the emails use the
reserved `.test` domain, which never receives mail.

All three share one password. It is not written here because this repo is
public: it is `TEST_ACCOUNTS_PASSWORD` in `backend/.env` on the machine that
ran the command. Ask whoever ran it.

| Email | What it is for |
| --- | --- |
| `tax.ready@stocksure.test` | Mwila Shoes, Lusaka. 3 months of sales, TPIN set. Pay ZRA goes straight to the payment and the practice Zamtel Money prompt. Request to pay on a sale. Insights and the Trading Record have history. |
| `no.tpin@stocksure.test` | Chanda Fashion, Kabwe. Last month and this month of sales, no TPIN. Pay ZRA asks for the TPIN first. |
| `new.shop@stocksure.test` | No shop yet. Signing in starts setup from the beginning. |

## Signing in

1. Install the latest APK.
2. Sign in with email and password, then choose a PIN for this phone.
3. The first two accounts restore their shop from the server. Wait for the
   "restoring" screen to finish.

One phone holds one shop. To switch account on the same phone, use
Settings, Hand over this phone, first.

## For Pay ZRA and request to pay

- Zamtel Money number for Pay ZRA: any Zamtel number, e.g. `0955 123 456`.
- The practice prompt asks Approve or Decline. Nothing asks for a PIN.
- Each sale's history runs to yesterday, so the current month has an estimate
  to pay. After paying, `--reset` brings the unpaid state back.
