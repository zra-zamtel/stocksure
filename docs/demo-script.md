# StockSure demo video script

For the ZRA–Zamtel Innovation Challenge 2026, Theme 2.

Length: **7 minutes or less**. The scenes below add up to about 6:40, which
leaves 20 seconds of room for pauses and transitions (around 950 words of
voiceover at a calm pace). If a take runs long, cut scene 13 first, then
scene 12.

The video shows **two sides of one shop**:

- **App side:** the StockSure app (web build at stocksure.pages.dev) in a
  phone-sized Chrome window.
- **USSD side:** the Africa's Talking simulator, standing in for a basic phone.

Everything is recorded in Chrome with **Cursorful**, so there is no camera
footage. The story is told through title cards, the two screens, and the
voiceover. The story follows one shop owner, Mary, through one day.

**How to read this.** Each scene has:

- **Screen:** what is on screen and what to click.
- **Voiceover:** read word for word, recorded afterwards and laid over the clip.
- **On-screen text:** a caption or label added in editing.

---

## Screen setup

Arrange the screen once and keep it the same for every clip, so the cuts match.

```
┌──────────────────────────────────────────────────────────────┐
│  ┌────────────┐                  ┌──────────────────────┐    │
│  │            │                  │                      │    │
│  │  APP SIDE  │                  │      USSD SIDE       │    │
│  │ StockSure  │                  │  Africa's Talking    │    │
│  │ web app    │                  │  simulator           │    │
│  │ ~420 wide  │                  │                      │    │
│  │            │                  │                      │    │
│  └────────────┘                  └──────────────────────┘    │
└──────────────────────────────────────────────────────────────┘
```

- **Two Chrome windows side by side:** the app on the left, sized like a phone
  (about 420 × 860), and the simulator on the right.
- **Title cards:** make them in Google Slides or Canva and record them in the
  same Chrome window, or add them in editing.
- Use a clean Chrome profile: no bookmarks bar, no other tabs, no extension
  icons except Cursorful, and browser zoom at 100%.
- Never show DevTools on screen.

## Cursorful tips

- **Test first.** Record a 30-second clip that clicks in both windows. Check
  that the auto-zoom follows the cursor from the app window to the simulator
  window. If it only zooms inside one tab, record the app side and the USSD
  side as separate tab recordings, and put them side by side in editing.
- Record each scene as its own clip. Short clips are easier to redo.
- Move the mouse slowly and pause for about a second after each click, so the
  zoom settles before the next action.
- Keep the cursor still while the voiceover explains something. Cursorful
  zooms out when nothing happens, which is useful for showing both sides.
- Export at 1080p or higher.

## Before recording

- Seed the demo shop: `python manage.py seed_demo --reset`
  (owner 0970000001 / demo1234, assistant 0970000002 / 1234).
- Point the web app and the Africa's Talking sandbox at **the same backend**,
  so both sides show the same shop.
- Set the owner's **USSD PIN** in the app (**Settings > USSD PIN**) and note
  the sandbox short code (`*384*<number>#`).
- In the simulator, call from the **owner's phone number**.
- Have the sample "you have received" mobile money messages ready to paste.
- **Going offline:** turn off the laptop's Wi-Fi. The app notices from the
  browser and shows **Offline**. Load the app fully before going offline, and
  do not reload the page while offline.
- Low-stock alerts show inside the app on the web (on **Today** and **Stock**),
  not as phone notifications. Plan the shots around that.
- Do not plan on scanning a barcode in the browser. Show **Generate barcode**
  or type the product instead.
- Decide the language: record the app in English with one Nyanja moment in
  scene 4, or in Nyanja with English subtitles. Get the Nyanja wording checked
  by a native speaker first.

---

## Running order

| Time | Part | Scenes |
| --- | --- | --- |
| 0:00–1:05 | 1. The problem | 1–3 |
| 1:05–1:30 | 2. Two sides, one shop | 4 |
| 1:30–5:30 | 3. The app side | 5–13 |
| 5:30–6:20 | 4. The USSD side | 14–15 |
| 6:20–6:40 | 5. Close | 16 |

---

## Part 1: The problem

### Scene 1. Mary's shop (0:00–0:20)

**Screen:** Title card: a simple drawing or photo of a small shoe shop and an
open exercise book.

**Voiceover:**
> This is Mary. She runs a small shoe shop in Kabwe. Every sale goes into an
> exercise book, and once a week she counts her stock by hand. Her customers
> pay in cash, and more and more by mobile money.

**On-screen text:** _Mary, shoe shop owner, Kabwe_

### Scene 2. Three questions (0:20–0:45)

**Screen:** Title card. The three questions appear one at a time.

**Voiceover:**
> Mary works hard, but she can't answer three simple questions. What is about
> to run out? She finds out when a customer asks for size 42 and the box is
> empty. What did she really earn, after what the shoes cost her and the
> discounts she gave? And does the mobile money on her phone match her sales
> book?

**On-screen text:**
1. _What is running out?_
2. _What did I really earn?_
3. _Does my mobile money add up?_

### Scene 3. The tax surprise, and who it affects (0:45–1:05)

**Screen:** Title card: "Turnover tax due". Then four icons appear: shop owner,
shop assistant, ZRA, lender.

**Voiceover:**
> Then turnover tax is due, and it comes as a surprise. Thousands of small
> shops are in the same place. Owners lose stock and money. Staff have no
> record when cash is short. ZRA can't see what small shops really sell. And
> lenders can't lend to a shop with no records.

**On-screen text:** _Shop owners · Staff · ZRA · Lenders_

> _Pitch lead: swap "thousands" for a real, sourced figure if we have one. Do
> not use a number we cannot back up._

---

## Part 2: Two sides, one shop

### Scene 4. Introducing StockSure (1:05–1:30)

**Screen:** Both windows side by side and zoomed out. The app on **Today** on
the left, the simulator on the right.

**Voiceover:**
> Meet StockSure: stock, sales and tax for small shops, in English and Nyanja,
> with or without internet. It has two sides. Owners with a smartphone use the
> app. Owners with a basic phone dial a short code. Both sides use the same
> records and the same tax rules, so the numbers always match.

**On-screen text:** label over the left window _App_, over the right window
_USSD: any phone_

---

## Part 3: The app side

From here, Cursorful zooms into the left window.

### Scene 5. Setting up the shop (1:30–1:55)

**Screen:** Start from a fresh sign-up. Choose **Nyanja** on the first screen,
then the shop screen, then the starter items: tap two or three shoe pictures,
type a price and how many are on hand. Land on **Today** and let the first
tour step show. Speed up the typing in editing.

**Voiceover:**
> Mary picks Nyanja and sets up her shop on three short screens. She taps the
> items she already sells and types what they cost and how many she has. A
> short tour shows her around. We only ask what she needs to make her first
> sale; everything else can wait.

**On-screen text:** _Three screens to a working shop_

> _If the fresh sign-up is slow to record, use the seeded shop and show only
> the starter items screen._

### Scene 6. Products and stock (1:55–2:20)

**Screen:** **Stock** tab. Add "Black school shoes" with sizes 40 to 42, buy
price, sell price and quantity. Turn on a 10% discount. For one pair, tap
**Generate barcode** and show the label.

**Voiceover:**
> Every product knows what it cost, what it sells for, how many are left, and
> when to warn her. Each size has its own stock. No barcode on the box?
> StockSure makes one she can print. Stock is never typed over: each sale or
> restock is its own entry, so the count can always be traced.

**On-screen text:** _Every change is recorded, never overwritten_

### Scene 7. Selling with no internet (2:20–3:00)

**Screen:**
1. Cut to the laptop's Wi-Fi turning off. The app shows **Offline**.
2. **Sell** tab: three sales, one cash, one mobile money (MTN), one where the
   discount applies. Pause on the line that shows list price, discount and
   final price.
3. Go to **Today**: the totals, the profit, and the low-stock alert for size 42.

**Voiceover:**
> Now the internet is gone. It doesn't matter. Mary sells a pair for cash,
> one by MTN mobile money, and one with the discount. The price, the discount
> and the profit are worked out for her. Stock goes down, and StockSure warns
> her that size 42 is running low.
>
> All of this runs on the device itself. In many shops the signal is weak and
> data is expensive, so a shop must never stop selling because the network is
> down.

**On-screen text:** _No internet_ → _Still selling_

### Scene 8. A cancelled sale is never deleted (3:00–3:15)

**Screen:** Open the sales list, choose a sale, tap **Cancel sale**, type a
reason. The sale stays in the list marked **Cancelled**, and the stock comes
back.

**Voiceover:**
> If a sale was a mistake, Mary cancels it with a reason. The stock comes back,
> but the sale is never deleted. ZRA told us its biggest worry is hidden
> sales, so every record stays.

**On-screen text:** _Cancelled, never deleted_

### Scene 9. Checking the money (3:15–3:50)

Still offline.

**Screen:** Paste a sample mobile money message. Open the **Money** tab: one
sale matched, one sale with no payment, one payment with no sale. Answer each,
then type the cash counted and show the difference. The day closes.

**Voiceover:**
> At closing time, StockSure checks the mobile money messages from MTN, Airtel
> and Zamtel against her sales. This one matches. This sale says mobile money,
> but no money arrived. This money came in, but nobody recorded a sale. Mary
> answers each one, then counts the cash in her drawer.
>
> We match on amount, network and time, because a cashier can't copy a long
> reference from a customer's phone while a queue waits. When two payments
> could fit, the app asks Mary instead of guessing, because a wrong match would
> change her tax.

**On-screen text:** _Matched · Not paid · No sale recorded_

### Scene 10. Tax with no surprises (3:50–4:20)

Still offline.

**Screen:** **Tax** tab: turnover this month, the 5% estimate, the due date of
the 14th. Open the **TaxPot**, put money aside, and show the balance as
covered.

**Voiceover:**
> Now Mary sees the turnover tax she will likely owe this month: five percent
> of her checked sales, due on the 14th. She sets the money aside in her
> TaxPot as she goes, so the bill is ready when it comes.
>
> These rules came from ZRA staff we spoke to. They live in a file, not in
> the code, so if a rate changes, the app updates without a new release.

**On-screen text:** _5% turnover tax · Due on the 14th · An estimate, not a
tax return_

### Scene 11. Back online, and TaxMate (4:20–4:50)

**Screen:** Wi-Fi back on. The sync indicator moves to **synced**. Tap the
TaxMate button and ask "How much tax do I owe this month?" The answer appears
with the shop's own figures. Ask one more: "When do I file?"

**Voiceover:**
> When the internet returns, everything backs up on its own. If her phone is
> lost, her shop is not.
>
> And when a tax word confuses her, Mary asks TaxMate, our AI helper, in plain
> language. It answers from tax guidance our team reviewed and from her own
> figures, and it says so when it doesn't know. A helper that makes up tax
> advice would do more harm than good.

**On-screen text:** _Synced_ · _TaxMate: answers from reviewed guidance_

### Scene 12. The staff side (4:50–5:05)

**Screen:** Sign out, and sign in as the assistant (0970000002 / PIN 1234).
Show the **Sell** tab working, and that buy prices, profit and the **Tax** tab
are hidden.

**Voiceover:**
> Mary's assistant signs in with their own PIN. They can sell and count cash,
> but can't see what Mary paid or cancel a sale. Every sale shows who made it,
> which protects honest staff too.

**On-screen text:** _Owner and staff each have their own PIN_

### Scene 13. Records that open doors (5:05–5:30)

**Screen:** Back as the owner. Quick cuts: **Insights** (best sellers, when
you sell), the **Smart Invoice** screen, then the **Trading Record** screen.

**Voiceover:**
> Because every sale is recorded properly, the records pay Mary back. Insights
> shows what sells and when. Her sales are ready for ZRA's Smart Invoice. And a
> Trading Record gives her a sealed summary of her sales to show a bank or
> lender, which she controls.

**On-screen text:** _Insights · Smart Invoice (simulated) · Trading Record_

---

## Part 4: The USSD side

Cursorful zooms into the right window.

### Scene 14. Any phone (5:30–5:55)

**Screen:** In the simulator, dial the short code and enter the USSD PIN. The
menu opens with the shop name. Choose **Check stock**, then **Today's
summary**, then **Tax estimate**.

**Voiceover:**
> Now picture an owner with a basic phone. They dial a short code and enter
> their PIN. No app and no data bundle. They check stock, today's sales and
> the tax estimate, and the figures are the same as in the app.

**On-screen text:** _Any phone · No app · No data bundle_

### Scene 15. Both sides together (5:55–6:20)

**Screen:** In the simulator, choose **Record a sale** and pay with cash. Then
let Cursorful zoom out to both windows. On the app side, open the sales list:
the USSD sale appears, and the stock count has dropped.

**Voiceover:**
> A sale made on the basic phone shows up in the app, and stock goes down on
> both sides. One shop, one set of records, two ways in.

**On-screen text:** _Sold on USSD → seen in the app_

> _Check before recording: the sale reaches the app on its next sync, so
> allow a few seconds, or pull to refresh. Cut the wait in editing._

---

## Part 5: Close

### Scene 16. Close (6:20–6:40)

**Screen:** Both windows zoomed out, then fade to the StockSure title card.

**Voiceover:**
> Mary started the day with an exercise book and a tax surprise. Now she knows
> what to restock, what she earned, that her money adds up, and what to set
> aside for tax. For ZRA, honest records from shops that were invisible. For
> Zamtel, a service for every subscriber, on any phone.
>
> StockSure. Know your stock, trust your money, be ready for tax.

**On-screen text:** _StockSure_ · _ZRA–Zamtel Innovation Challenge 2026_

---

## Why we built it this way (for captions or the pitch deck)

| Part | Approach | Why |
| --- | --- | --- |
| Whole app | Offline-first: all logic runs on the device | Signal in many shops is weak and data is costly. Selling must never wait on the network. |
| Two channels | The app and USSD share one backend and one tax rules file | Owners with basic phones get the same answers as owners with smartphones. |
| Stock | Each change is its own entry, never typed over | Two devices can't overwrite each other's counts, and every change can be traced. |
| Money check | Reads payment messages; matches on amount, network and time | No provider integration needed, and cashiers don't have to copy long references. |
| Tax | Rules in a file, built from checked sales only | ZRA can change a rate without a new app, and the estimate isn't built on unchecked sales. |
| Sales records | Never deleted, only cancelled with a reason | Answers ZRA's concern about understated turnover. |
| TaxMate | Reviewed answers plus shop data | An AI that makes up tax advice is dangerous. |
| Sync | Queue on the device with IDs made on the device | Nothing is lost or duplicated when the connection comes and goes. |
