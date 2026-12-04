# StockSure demo script

For the ZRA–Zamtel Innovation Challenge 2026, Theme 2. Runs about 8 minutes:
problem, who it affects, the two ways in (app and USSD), then the app one part at
a time, with the reason behind each part.

**How to read this.** **SAY** is spoken. **DO** is what the person at the phone
does. **WHY** is the reason for our approach: say it in one sentence, or keep it
back for questions if time is short.

**Before going on stage**

- Seed the demo shop: `python manage.py seed_demo --reset` (owner 0970000001 / demo1234, assistant 0970000002 / 1234).
- Sync the phone once while online, so the USSD menus have today's data.
- Open the Africa's Talking simulator in a browser tab.
- Have the sample mobile money messages ready to paste.
- Check the phone shows Nyanja or English as planned.

---

## 1. The problem (about 1 minute)

**SAY**

> Meet Mary. She runs a small shoe shop in Kabwe. Every sale goes into an
> exercise book, and once a week she counts what is on the shelf by hand.
>
> Mary works hard, but she cannot answer three simple questions:
>
> 1. **What is about to run out?** She finds out when a customer asks for size
>    42 and the box is empty.
> 2. **What did I really earn?** Her book shows what she sold. It does not show
>    what the shoes cost her or the discounts she gave.
> 3. **Does my mobile money match my book?** Customers pay by MTN, Airtel and
>    Zamtel. The messages pile up on her phone and nobody checks them against
>    the sales.
>
> Then the turnover tax bill comes, and it is a surprise. She has not set money
> aside, she is not sure the figure is right, and she has no records to show if
> ZRA asks.

## 2. Who it affects (about 30 seconds)

**SAY**

> - **Shop owners** like Mary lose stock, profit and sleep. Many pay penalties
>   because they file late or cannot back up their numbers.
> - **Shop assistants** handle money with no clear record of who sold what, so
>   when cash is short, there is no way to clear their name.
> - **ZRA** cannot see what small shops really sell. ZRA told us its biggest
>   worry is understated turnover, and that stock records are a weak spot.
> - **Lenders** cannot give these shops credit, because there is no trading
>   history to look at.

> _Pitch lead: add one real figure here if we have a source (for example, the
> number of turnover tax businesses in Zambia). Do not use a number we cannot
> back up in front of ZRA._

## 3. Introducing StockSure (about 30 seconds)

**SAY**

> StockSure is a stock, sales and tax companion for small shops. It works with
> no internet, in English and Nyanja, and it reaches every owner in two ways:
>
> - **The mobile app**, on an ordinary Android phone, for the shop owner and
>   staff at the counter.
> - **USSD**, by dialling a short code, for owners who have a basic phone and
>   no smartphone at all.
>
> Both read the same shop records and use the same tax rules, so the numbers
> always agree.

**WHY two channels:** many owners still use basic phones. USSD means nobody is
left out because of the phone in their pocket.

---

## 4. Walking through the app (about 5 minutes)

Follow one day in Mary's shop. Each step below is a part of the app.

### 4.1 Setting up the shop (Today tab)

**DO** Show the three setup screens: language, the shop, then starter items.
Tap two or three starter item pictures, type a price and a count. Land on
**Today**.

**SAY**

> Setup is three short screens. Mary picks Nyanja, says she sells shoes, and
> taps the items she already stocks from pictures. She is selling within a few
> minutes. A short tour on the first visit shows her where everything is.

**WHY:** owners give up on apps that ask for everything at once. We ask only
what is needed to make the first sale, and the rest can wait.

### 4.2 Products and stock (Stock tab)

**DO** Add a product by scanning its barcode. Enter buy price, sell price and
quantity. Turn on a discount. For an item with no barcode, tap **Generate
barcode** and show the label.

**SAY**

> Every product knows what it cost Mary, what she sells it for, how many are on
> the shelf and when to warn her. No barcode on a pair of shoes? The app makes
> one she can print and stick on.

**WHY:** stock is never typed over. Each sale, restock or correction is a
separate entry, and the count is the total of those entries. Two phones in the
same shop can never wipe out each other's numbers, and every change can be
traced.

### 4.3 Selling with no signal (Sell tab)

**DO** Turn on **airplane mode** and say so out loud. Record three sales: one
cash, one mobile money, one with a discount. Show the stock count drop and a
**low-stock alert** appear.

**SAY**

> The signal in the market is gone, and it does not matter. Mary sells, stock
> goes down, and the phone warns her that size 42 is running low, all with no
> internet. Each sale also saves who made it, the cost price and the discount,
> so profit is worked out for her.

**WHY offline-first:** connections in many shops are weak or data is expensive.
All the business logic, pricing, stock, profit and tax, runs on the phone
itself. The internet is only used for backup and sync. A shop cannot stop
selling because the network is down.

### 4.4 Checking the money (Money tab, our MerchantMatch feature)

**DO** Paste the sample mobile money messages. Open the **Money** tab: one sale
matched, one sale with no payment, one payment with no sale. Answer each, then
count the cash in the drawer.

**SAY**

> At the end of the day, StockSure reads the "you have received" messages from
> MTN, Airtel and Zamtel and checks them against the sales book. This one
> matches. This sale says mobile money, but no money came. This money came in,
> but nobody recorded a sale. Mary answers each one, counts her cash, and the
> day is closed.

**WHY:** the payment message is already on Mary's phone, so we read it there,
and it works offline. We match on amount, network and time, because cashiers
cannot copy a long reference from a customer's phone while a queue is waiting.
When two payments could fit one sale, the app asks Mary instead of guessing,
because a wrong match changes her tax.

### 4.5 Tax and the TaxPot (Tax tab)

**DO** Open **Tax**: show turnover so far, the estimate at 5%, the due date
(the 14th) and the warning about unanswered items. Open the **TaxPot**, put
money aside, and show the reminder.

**SAY**

> Now the surprise is gone. StockSure shows Mary the turnover tax she will
> likely owe this month, worked out from sales she has checked. She puts the
> money aside in her TaxPot as she goes, and the phone reminds her before the
> 14th, when the return is due.

**WHY:**

- The rules (5% rate, the K5 million yearly limit, the 1st–14th filing window)
  come from ZRA staff we spoke with on 18 November 2026. They live in a rules
  file, not in the code, so ZRA can change a rate without a new app release.
- The tax figure is built only from checked sales. If something is still
  unanswered, the app says so, rather than quietly showing a wrong number.
- Sales are never deleted. A cancelled sale keeps its record, reason and who
  did it, which answers ZRA's concern about understated turnover.
- The screen says clearly it is an estimate, not a tax return. Payments to ZRA
  are simulated in this prototype.

### 4.6 TaxMate, the AI helper

**DO** Tap the TaxMate button. Ask, in Nyanja or English: "How much tax do I owe
this month?" then "When do I file?"

**SAY**

> Not every owner is comfortable with tax words. TaxMate lets Mary ask in plain
> language and get an answer that uses her own shop's numbers.

**WHY:** a chatbot that makes up tax advice is dangerous. TaxMate answers from
tax guidance our team reviewed, plus the shop's own synced records. When it
cannot answer, it says so and offers topics instead of guessing. It needs a
connection; the rest of the app does not.

### 4.7 Records that open doors (Insights, Smart Invoice, Trading Record)

**DO** Briefly show **Insights** (best sellers, busy hours), then the **Smart
Invoice** and **Trading Record** screens. Keep this under 45 seconds.

**SAY**

> Because every sale is recorded properly, Mary gets more than a tax figure.
> Insights shows what sells and when. Her sales can feed ZRA's Smart Invoice.
> And a Trading Record gives her a sealed summary of her sales to show a bank or
> microfinance lender, which she controls and can withdraw.

**WHY:** good records should pay the owner back. If keeping books only helps
the tax office, owners stop. When it helps them get a loan or restock the right
shoes, they keep going, and ZRA gets better data as a result.

### 4.8 Staff and roles

**DO** Sign in as the assistant (0970000002 / PIN 1234). Show that buy prices,
profit and the Tax tab are hidden.

**SAY**

> Mary's assistant signs in with their own PIN. They can sell and count cash,
> but they cannot see what Mary paid for stock or cancel a sale. Every sale
> shows who made it.

**WHY:** clear records protect honest staff as well as the owner.

---

## 5. The basic phone: USSD (about 1 minute)

**DO** In the Africa's Talking simulator, dial the short code. Enter the USSD
PIN. Choose **Check stock**, then **Today's summary**, then **Tax estimate**.

**SAY**

> Now picture an owner with a basic phone. They dial a short code, enter their
> PIN, and get the same numbers: what is in stock, today's sales and the tax
> estimate. They can record a sale and save to the TaxPot too.

**WHY:** USSD needs no app and no data bundle, and it runs on any phone.
Because it uses the same records and the same tax rules file as the app, the
answers match what the smartphone shows.

## 6. Back online (about 15 seconds)

**DO** Turn off airplane mode. Show the sync indicator change to **synced**.

**SAY**

> Mary's signal comes back. Everything she did today is backed up on its own.
> If her phone is lost or stolen, her shop is not.

**WHY:** every change waits in a queue on the phone and is sent when there is a
connection. Each record has an ID made on the phone, so sending it twice does
no harm and nothing is duplicated.

## 7. Close (about 30 seconds)

**SAY**

> Mary started the day with an exercise book and a tax surprise. She ends it
> knowing what to restock, what she earned, that her mobile money adds up, and
> how much to set aside for ZRA, on any phone, with or without internet.
>
> For ZRA, that means honest, complete records from shops that were invisible
> before. For Zamtel, it means a service that reaches every subscriber, from
> smartphones to basic phones.
>
> **StockSure: know your stock, trust your money, be ready for tax.**

---

## Quick answers for judges

| Question | Short answer |
| --- | --- |
| What if there is no internet? | Selling, stock, alerts, money checks and the tax estimate all work offline. Only sign-up, backup, USSD and TaxMate need a connection. |
| Is the tax figure official? | No. It is an estimate based on ZRA's rules, clearly labelled. Filing and payment are simulated in the prototype. |
| What if ZRA changes the rate? | It is in a rules file. We update the file and phones pick it up next time they are online. |
| Can the owner hide sales? | Sales cannot be deleted. A cancelled sale keeps its record, its reason and who did it. |
| How do you get mobile money data? | From the payment confirmation messages already on the shop phone, with the owner's permission. No provider integration is needed for the prototype. |
| Why not just use Smart Invoice? | StockSure covers the daily work Smart Invoice does not: stock alerts, profit, matching mobile money and saving for tax. Its records can feed Smart Invoice. |
| Can TaxMate give wrong advice? | It answers from reviewed guidance and the shop's own figures, and says when it does not know. |
