# StockSure demo video script

For the ZRA–Zamtel Innovation Challenge 2026, Theme 2. Target length: about
4 minutes (around 600 words of voiceover). If the challenge sets a different
limit, cut scene 9 first, then scene 10.

**How to read this.** Each scene has:

- **Visual:** what the viewer sees. "Screen" means a phone screen recording;
  "Shot" means camera footage.
- **Voiceover:** read word for word.
- **On-screen text:** a caption or label added in editing.

The story follows one shop owner, Mary, through one day.

---

## Recording checklist

- Seed the demo shop: `python manage.py seed_demo --reset`
  (owner 0970000001 / demo1234, assistant 0970000002 / 1234).
- Record the phone at full resolution with a clean status bar: full battery, no
  personal notifications, Do Not Disturb on.
- The airplane mode icon must be visible in the status bar during scene 5.
- Sync once while online before recording scene 11, so USSD shows today's data.
- Have the sample mobile money messages ready to paste for scene 6.
- Record the Africa's Talking simulator as a separate screen capture.
- Record each scene separately; the voiceover is recorded afterwards and laid
  over the footage.
- Decide the language: record in Nyanja with English subtitles, or English
  with Nyanja shown in scene 4. Get the Nyanja wording checked by a native
  speaker first.

---

## Part 1: The problem

### Scene 1. Mary's shop (0:00–0:20)

**Visual:** Shot of a small shoe shop. Mary writes a sale in an exercise book.
Close-up of messy handwritten pages. A customer asks for a size; Mary searches
an empty box.

**Voiceover:**
> This is Mary. She runs a small shoe shop in Kabwe. Every sale goes into an
> exercise book, and she counts her stock by hand.

**On-screen text:** _Mary, shoe shop owner, Kabwe_

### Scene 2. Three questions she can't answer (0:20–0:45)

**Visual:** Shot of Mary looking at her book, then her phone full of mobile
money messages. Each question appears as text over the footage.

**Voiceover:**
> But Mary can't answer three simple questions. What is about to run out? What
> did she really earn, after costs and discounts? And does the mobile money on
> her phone match her sales book?

**On-screen text** (one at a time):
1. _What is running out?_
2. _What did I really earn?_
3. _Does my mobile money add up?_

### Scene 3. The tax surprise, and who it affects (0:45–1:05)

**Visual:** Shot of Mary reading a tax notice with a worried face. Then four
quick icons or short shots: an owner, a shop assistant, the ZRA logo, a bank.

**Voiceover:**
> Then turnover tax is due, and it comes as a surprise. Thousands of small
> shops are in the same place. Owners lose stock and money. Staff have no
> record to clear their name when cash is short. ZRA can't see what small
> shops really sell. And lenders can't give credit to a shop with no records.

**On-screen text:** _Shop owners · Staff · ZRA · Lenders_

> _Pitch lead: swap "thousands" for a real, sourced figure if we have one. Do
> not use a number we cannot back up._

---

## Part 2: Introducing StockSure

### Scene 4. One shop, two ways in (1:05–1:25)

**Visual:** StockSure logo. Split screen: an Android phone showing the
**Today** screen on the left, a basic keypad phone showing a USSD menu on the
right.

**Voiceover:**
> Meet StockSure. It tracks stock, sales and tax for small shops, in English
> and Nyanja, with or without internet. Owners with a smartphone use the app.
> Owners with a basic phone dial a short code. Both use the same records and
> the same tax rules, so the numbers always match.

**On-screen text:** _Mobile app · USSD for any phone_

---

## Part 3: The app, step by step

### Scene 5. Set up and sell, with no signal (1:25–2:05)

**Visual (screen):**
1. Setup: language, shop type, then tap shoe pictures and type a price and a
   count. Land on **Today**. (Speed up to about 8 seconds.)
2. **Stock** tab: scan a barcode on a shoe box; tap **Generate barcode** for a
   pair without one.
3. Zoom in on the status bar as airplane mode turns on.
4. **Sell** tab: three sales, one cash, one mobile money, one with a discount.
5. The stock count drops and a **low-stock alert** appears.

**Voiceover:**
> Mary sets up her shop in a few minutes by tapping the items she already
> sells. She scans barcodes, or makes one for shoes that have none.
>
> Now the signal is gone. It doesn't matter. Mary keeps selling, stock goes
> down, and StockSure warns her that size 42 is running low. Everything runs on
> the phone itself, because a shop can't stop selling when the network drops.

**On-screen text:** _Airplane mode on_ → _Works with no internet_

### Scene 6. Checking the money (2:05–2:35)

**Visual (screen):** Paste a sample "you have received" message. Open the
**Money** tab: one sale matched (green), one sale with no payment, one payment
with no sale. Mary answers each, then types the cash she counted. The day
closes.

**Voiceover:**
> At closing time, StockSure reads the mobile money messages from MTN, Airtel
> and Zamtel, right there on the phone, and checks them against her sales. This
> one matches. This sale was never paid. This money came in with no sale
> recorded. Mary answers each one and counts her cash. When the app isn't sure,
> it asks her instead of guessing, because a wrong match would change her tax.

**On-screen text:** _Matched · Not paid · No sale recorded_

### Scene 7. Tax with no surprises (2:35–3:05)

**Visual (screen):** **Tax** tab: turnover this month, the estimate at 5%, the
due date of the 14th. Open the **TaxPot**, put money aside, the balance turns
to covered. Show the reminder notification.

**Voiceover:**
> Now Mary sees the turnover tax she will likely owe this month, worked out
> from the sales she has checked. She puts money aside in her TaxPot as she
> goes, and gets a reminder before the 14th. The rules come from ZRA and live
> in a file, so a rate change doesn't need a new app. And sales are never
> deleted, so her records stay complete and honest.

**On-screen text:** _5% turnover tax · Due on the 14th · Estimate, not a tax return_

### Scene 8. TaxMate, the AI helper (3:05–3:20)

**Visual (screen):** Tap the TaxMate button. Type "How much tax do I owe this
month?" The answer appears, using the shop's own figures.

**Voiceover:**
> Not sure about a tax word? Mary asks TaxMate in plain language. It answers
> from reviewed tax guidance and her own shop figures, and it says so when it
> doesn't know.

**On-screen text:** _Answers from reviewed guidance, not guesses_

### Scene 9. Staff and records that open doors (3:20–3:35)

**Visual (screen):** Quick cuts: the assistant signs in with a PIN and the
profit figures are hidden; **Insights** showing best sellers; the **Trading
Record** screen.

**Voiceover:**
> Staff sign in with their own PIN, so every sale shows who made it. And good
> records pay Mary back: she sees what sells best, and can share a trading
> record with a lender.

---

## Part 4: Any phone, always backed up

### Scene 10. USSD on a basic phone (3:35–3:50)

**Visual (screen):** Africa's Talking simulator. Dial the short code, enter
the PIN, choose **Check stock**, then **Tax estimate**. The figures match the
app.

**Voiceover:**
> No smartphone? Dial the short code on any phone. No app and no data bundle,
> and the same stock and tax figures as the app.

**On-screen text:** _Works on any phone_

### Scene 11. Back online (3:50–3:58)

**Visual (screen):** Airplane mode off. The sync indicator moves from
**offline** to **synced**.

**Voiceover:**
> When the signal returns, everything backs up on its own.

### Scene 12. Close (3:58–4:15)

**Visual:** Shot of Mary smiling at the counter, phone in hand, a full shelf
behind her. Fade to the StockSure logo and the team name.

**Voiceover:**
> Mary knows what to restock, what she earned, that her money adds up, and
> what to set aside for tax. For ZRA, honest records from shops that were
> invisible. For Zamtel, a service for every subscriber.
>
> StockSure. Know your stock, trust your money, be ready for tax.

**On-screen text:** _StockSure_ · _ZRA–Zamtel Innovation Challenge 2026_

---

## Why we built it this way (for captions or the pitch deck)

If a scene needs a longer reason than the voiceover gives, use these.

| Part | Approach | Why |
| --- | --- | --- |
| Whole app | Offline-first: all logic runs on the phone | Signal in many shops is weak and data is costly. Selling must never wait on the network. |
| Stock | Each change is its own entry, never typed over | Two phones can't overwrite each other's counts, and every change can be traced. |
| Money check | Reads payment messages on the phone; matches on amount, network and time | No provider integration needed, works offline, and cashiers don't have to copy long references. |
| Tax | Rules in a file, built from checked sales only | ZRA can change a rate without a new app, and the estimate isn't built on unchecked sales. |
| Sales records | Never deleted, only cancelled with a reason | Answers ZRA's concern about understated turnover. |
| TaxMate | Reviewed answers plus shop data | An AI that makes up tax advice is dangerous. |
| USSD | Same records and rules as the app | Owners with basic phones get the same answers. |
| Sync | Queue on the phone with IDs made on the phone | Nothing is lost or duplicated when the connection comes and goes. |
