# StockSure demo video script

For the ZRA–Zamtel Innovation Challenge 2026, Theme 2. Target length: about
4 minutes (around 560 words of voiceover).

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

## Part 1: The problem

### Scene 1. Mary's shop (0:00–0:20)

**Screen:** Title card: a simple drawing or photo of a small shoe shop and an
open exercise book.

**Voiceover:**
> This is Mary. She runs a small shoe shop in Kabwe. Every sale goes into an
> exercise book, and she counts her stock by hand.

**On-screen text:** _Mary, shoe shop owner, Kabwe_

### Scene 2. Three questions (0:20–0:40)

**Screen:** Title card. The three questions appear one at a time.

**Voiceover:**
> But Mary can't answer three simple questions. What is about to run out? What
> did she really earn, after costs and discounts? And does the mobile money on
> her phone match her sales book?

**On-screen text:**
1. _What is running out?_
2. _What did I really earn?_
3. _Does my mobile money add up?_

### Scene 3. The tax surprise, and who it affects (0:40–1:00)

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

### Scene 4. Introducing StockSure (1:00–1:20)

**Screen:** Both windows side by side and zoomed out. The app on **Today** on
the left, the simulator on the right. Switch the app language to Nyanja and
back, or show the language screen.

**Voiceover:**
> Meet StockSure. It tracks stock, sales and tax for small shops, in English
> and Nyanja. Owners with a smartphone use the app. Owners with a basic phone
> dial a short code. Both sides use the same records and the same tax rules,
> so the numbers always match.

**On-screen text:** label over the left window _App_, over the right window
_USSD: any phone_

---

## Part 3: The app side

From here, Cursorful zooms into the left window.

### Scene 5. Stock and selling, offline (1:20–2:00)

**Screen:**
1. **Stock** tab: add a pair of shoes with buy price, sell price and quantity.
   Tap **Generate barcode** and show the label.
2. Cut to the laptop's Wi-Fi turning off. The app shows **Offline**.
3. **Sell** tab: three sales, one cash, one mobile money, one with a discount.
4. Go to **Today**: the stock has dropped and the low-stock alert shows.

**Voiceover:**
> Mary adds her shoes with what they cost and what they sell for. No barcode?
> StockSure makes one.
>
> Now the internet is gone. It doesn't matter. Mary keeps selling, stock goes
> down, and StockSure warns her that size 42 is running low. Everything runs on
> the device, because a shop can't stop selling when the network drops.

**On-screen text:** _No internet_ → _Still selling_

### Scene 6. Checking the money (2:00–2:30)

Still offline.

**Screen:** Paste a sample mobile money message. Open the **Money** tab: one
sale matched, one sale with no payment, one payment with no sale. Answer each,
then type the cash counted. The day closes.

**Voiceover:**
> At closing time, StockSure checks the mobile money messages from MTN, Airtel
> and Zamtel against her sales. This one matches. This sale was never paid.
> This money came in with no sale. Mary answers each one and counts her cash.
> When the app isn't sure, it asks her instead of guessing, because a wrong
> match would change her tax.

**On-screen text:** _Matched · Not paid · No sale recorded_

### Scene 7. Tax with no surprises (2:30–2:55)

Still offline.

**Screen:** **Tax** tab: turnover this month, the 5% estimate, due date the
14th. Open the **TaxPot**, put money aside, and show the balance as covered.

**Voiceover:**
> Mary sees the turnover tax she will likely owe this month, worked out from
> the sales she checked. She sets the money aside in her TaxPot as she goes,
> ready for the 14th. The rules come from ZRA and live in a file, so a rate
> change needs no new app. And sales are never deleted, so her records stay
> honest.

**On-screen text:** _5% turnover tax · Due on the 14th · An estimate, not a
tax return_

### Scene 8. Back online, and TaxMate (2:55–3:15)

**Screen:** Wi-Fi back on. The sync indicator moves to **synced**. Tap the
TaxMate button and ask "How much tax do I owe this month?" The answer appears
with the shop's own figures.

**Voiceover:**
> When the internet returns, everything backs up on its own. And if a tax word
> confuses her, Mary asks TaxMate in plain language. It answers from reviewed
> tax guidance and her own figures, and says so when it doesn't know.

**On-screen text:** _Synced_ · _TaxMate: answers from reviewed guidance_

---

## Part 4: The USSD side

Cursorful zooms into the right window.

### Scene 9. Any phone (3:15–3:40)

**Screen:** In the simulator, dial the short code and enter the USSD PIN. The
menu opens with the shop name. Choose **Check stock**, then go back and choose
**Tax estimate**.

**Voiceover:**
> Now picture an owner with a basic phone. They dial a short code and enter
> their PIN. No app, no data bundle, and the same stock and tax figures as the
> app.

**On-screen text:** _Any phone · No app · No data bundle_

### Scene 10. Both sides together (3:40–3:58)

**Screen:** In the simulator, choose **Record a sale** and pay with cash. Then
let Cursorful zoom out to both windows. On the app side, open the sales list:
the USSD sale appears, and the stock count has dropped.

**Voiceover:**
> A sale on the basic phone shows up in the app, and stock goes down on both
> sides. One shop, one set of records, two ways in.

**On-screen text:** _Sold on USSD → seen in the app_

> _Check before recording: the sale reaches the app on its next sync, so
> allow a few seconds, or pull to refresh. Cut the wait in editing._

---

## Part 5: Close

### Scene 11. Close (3:58–4:15)

**Screen:** Both windows zoomed out, then fade to the StockSure title card.

**Voiceover:**
> Mary knows what to restock, what she earned, that her money adds up, and
> what to set aside for tax. For ZRA, honest records from shops that were
> invisible. For Zamtel, a service for every subscriber, on any phone.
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
