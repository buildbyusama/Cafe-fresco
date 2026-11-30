# Cafe Fresco: Logic Bug Audit

**Date:** 30 Nov 2026
**Scope:** whole project (backend API, customer shop, admin dashboard): logical errors only, no styling or wording polish.
**Status:** all 9 fixed and tested locally (see Fix log at the end). Not deployed yet.

## How it was tested

- Ran the core regression suite (auth, catalogue, cart, wishlist, discount codes, COD orders and cancel, stock, roles, security, page-error sweep of both front ends) against the local stack and local database: **0 failures**.
- Ran the five partner-program suites (partner rules 45 checks, customer discount 18, payouts 36, two browser walk-throughs 32 + 10): **all pass**.
- Reviewed the order, payment, discount, partner, review and dashboard code paths, then ran targeted probes against the local API to confirm each suspected bug. All test data was removed afterwards; the live site was not touched.

## Summary

| # | Severity | Area | Bug |
|---|---|---|---|
| 1 | **High** | Setup / data safety | Local development and the test helpers use the **live** database |
| 2 | Medium | Admin dashboard | "Total Pending Order" stops counting orders once they are Preparing / On the way |
| 3 | Medium | Customer order tracking | A paid card order shows the **Preparing** step while its status is still Pending |
| 4 | Medium | Checkout | A code that stopped being valid blocks the whole order, even for a customer whose partner discount would apply |
| 5 | Low | Payments data | Cash-on-delivery payment records stay "Pending" after the order is marked paid |
| 6 | Low | Chatbot (fallback mode) | Order status shown as the raw value `on_the_way` |
| 7 | Low | Emails | Order email promises a shipping update that is never sent |
| 8 | Low | Partner emails | Payout emails show raw numbers ("We sent 12.5") instead of money |
| 9 | Low | Cart | "We applied CODE for you" toast shows even when that code isn't used |

---

## 1. Local development and the test helpers use the live database (High)

**What happens:** `cafeFresco-backend/.env` now has `DB_URI` set to the **Atlas production** cluster (it was switched during the Atlas migration). As a result:
- `npm run dev` on this computer reads and writes **live** customers, orders and stock.
- `tests/lib.js` loads that same `.env` and connects with `process.env.DB_URI`. Running any of the older test suites (`regression.js`, `chat33.js`, …) without overriding `DB_URI` **creates and deletes test users, products, orders and discount codes in the live database**, and the local API it calls (port 3000, started normally) also writes to live.

**Evidence:** `.env` line 4 points at `ac-8pg9yel-…rzpbhvn.mongodb.net`; `tests/lib.js` lines 5 and 19 load that `.env` and connect to `process.env.DB_URI`. During this audit every run was forced to `mongodb://127.0.0.1:27017/cafefresco` by hand.

**Impact:** one forgotten environment variable puts test data in front of real customers, or deletes real data during test cleanup.

**Proposed fix:**
- Point `.env` `DB_URI` back at the local database. Production already gets its own `DB_URI` from Vercel's settings, so the live site is unaffected.
- Make `tests/lib.js` (and `scripts/seedReviews.js`, which already does this) refuse to run against a non-local database.

---

## 2. "Total Pending Order" ignores Preparing and On-the-way orders (Medium)

**What happens:** the dashboard card counts `orderStatus: "pending"` only (`routes/dashboard.js` line 35). Since the Preparing and On-the-way statuses were added, an order the kitchen is working on is counted as neither pending nor completed, so it disappears from the home screen numbers.

**Evidence:** probe: moving one order from Pending to Preparing changed the card from **10 → 9**, while Completed stayed at 5.

**Proposed fix:** count all open orders (`pending`, `preparing`, `on_the_way`) and rename the card to "Open orders", or show Pending and In progress separately.

---

## 3. Track page shows "Preparing" for a paid order that is still Pending (Medium)

**What happens:** `Track.jsx` `progress()` puts an order on the **Preparing** step if `paymentStatus === 'paid'`, a rule from before the shop had a real Preparing status. A card order that's paid but not yet started shows the status pill **"pending"** and the progress bar at **"Preparing"** at the same time.

**Impact:** the customer is told the kitchen started when it hasn't; the two indicators contradict each other.

**Proposed fix:** drive the progress bar from `orderStatus` only (Pending → step 1, Preparing → 2, On the way → 3, Completed → 4).

---

## 4. A code that stopped being valid blocks checkout, even with a partner discount (Medium)

**What happens:** `createOrderFromCart` validates the discount code sent with the order **before** checking the partner discount. If the code is no longer valid when the customer pays (already used in another order or tab, expired, usage limit reached, or the cart dropped below its minimum), the whole order is rejected. This happens even when the customer's partner discount is bigger and the code wouldn't have been used.

**Evidence:** probe: referred customer (10% partner discount) + an already-used 5% code → **400 "You have already used this discount code"**, no order.

**Impact:** a customer who sees a valid total in the cart can be stopped at the last step. It also affects non-referred customers when a code expires between "Apply" and "Pay".

**Proposed fix:** if the code fails at checkout, drop it and continue with the partner discount, or no discount. Show the customer the corrected total; the card flow already shows "Total updated to …". Keep the hard error only when the customer explicitly typed a code on that same request.

---

## 5. Cash-on-delivery payment records never become "Completed" (Low)

**What happens:** a COD order creates a Payment record with status `Pending`. When an admin marks the order **paid**, only the order is updated (`routes/order.js` update-status); the Payment record stays `Pending` forever. Card payments are fine (`markOrderPaid` sets `Completed`).

**Evidence:** local database: **3 of 3** paid COD orders still have a `Pending` payment record.

**Impact:** nothing on screen uses these records today, so no wrong number is shown yet, but the payments collection contradicts the orders. Any future payments report or export would be wrong.

**Proposed fix:** when an admin marks a COD order paid, set its Payment record to `Completed`. When a paid order is cancelled, mark it `Refund due`.

---

## 6. Chatbot fallback shows `on_the_way` (Low)

**What happens:** when OpenAI is off or over budget, the rule-based fallback answers "Order **#ABC123** is **on_the_way**" (`services/ai/fallback.js` line 97 prints the raw status). The AI mode rephrases it; the fallback doesn't.

**Proposed fix:** map statuses to words (`on_the_way` → "on the way").

---

## 7. Order email promises an update that never comes (Low)

**What happens:** the order confirmation email says "We'll notify you when your order is shipped" (`config/sendMail.js` line 14), but no email is sent when an order becomes Preparing, On the way or Completed.

**Proposed fix:** either send a short email on status changes (On the way / Completed), or change the sentence to point to My orders ("Track it any time in My orders").

---

## 8. Partner payout emails show raw numbers (Low)

**What happens:** the "You got paid" and "payout request" emails use the stored number directly ("We sent **12.5**"), not the shop's money format ("$12.50"). The same applies to the "below the minimum payout" messages.

**Proposed fix:** format amounts with the shop currency, as the dashboard does.

---

## 9. "We applied CODE for you" when the code isn't used (Low)

**What happens:** for a referred customer, the cart still auto-applies the best discount code and shows the toast "We applied CODE for you". When the partner discount is bigger, the order uses the partner discount and the code isn't used. The cart summary is correct (it shows the partner discount), but the toast is misleading.

**Proposed fix:** skip the auto-apply toast, or the auto-apply itself, when the partner discount is already bigger than the best code.

---

## Checked and working correctly

Order creation with stock reservation and rollback; one-cancel-path stock return; card payment amount and owner checks; Stripe webhook amount check; stale unpaid card order sweep; order status rules (forward only, card orders need payment before Preparing / On the way / Completed); customer cancel only while pending and unpaid; reviews only after delivery, one per dish; partner attribution (link window, code, no self-referral, new accounts only); commission create / approve / void; customer discount (first order, no stacking, given back on cancel); payout requests (one open, cancel, pay, reject, void inside a request, minimum); role access on every admin endpoint tested.

## Proposed order of fixes

1. **#1 now**: protects live data.
2. #2, #3, #4: wrong numbers or blocked checkout for real users.
3. #5 to #9: small and quick, can go together in one change.

Each fix will be built and tested locally first, and pushed only with your approval.

---

## Fix log (30 Nov 2026)

| # | Fix | Verified by |
|---|---|---|
| 1 | `.env` uses the local database; the Atlas line is kept as a comment (Vercel has its own `DB_URI`). `tests/lib.js` refuses any non-local database. | Plain `node app.js` connects locally; the helper rejects a remote URI |
| 2 | Dashboard card counts open orders (pending, preparing, on the way); renamed "Open Orders (not delivered yet)". | Count stays 11 → 11 → 11 through the statuses, drops when delivered |
| 3 | Track progress follows the order status only. | Paid card order still pending shows "Placed" |
| 4 | A code that stopped applying at checkout is dropped (order goes ahead with the partner discount or none); the shop shows why and the new total. | Referred + used code → order with 10% partner discount; plain customer → full price, reason returned |
| 5 | Marking a COD order paid also completes its payment record. `scripts/fixCodPayments.js` repairs older records (dry run by default; local only unless `--allow-remote`). | New COD order → payment Completed; local repair fixed 3 of 3 |
| 6 | Fallback chatbot says "on the way". | Fallback answer text |
| 7 | Order email links to My orders instead of promising a shipping email. | Email template |
| 8 | Partner payout emails and messages show money ("$1.15", "$1,000.00"). | Request below minimum message |
| 9 | Referred customers don't get a smaller auto code applied (no misleading toast); others still do. | Browser: referred cart shows only the partner discount; plain cart gets the code |

Regression after the fixes: core suite 0 failures; partner suites 45 + 18 + 36 checks and browser walk-throughs 32 + 10 all pass; new `tests/audit-fixes.js` 13 checks pass.
