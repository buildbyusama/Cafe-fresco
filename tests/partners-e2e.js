// Browser walk-through of the partner program against the LOCAL stack (shop :3001, dashboard :5173, API :3000, local DB)
const { chromium } = require('playwright');
const BE = 'C:/Users/USAMA/Desktop/FYP/cafeFresco-backend/';
require(BE + 'node_modules/dotenv').config({ path: BE + '.env' });
const m = require(BE + 'node_modules/mongoose');
const SHOP = 'http://localhost:3001';
const DASH = 'http://localhost:5173';
const API = 'http://localhost:3000';
const SHOT = process.env.S;
const T = Date.now();
let fails = 0;
const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) fails++; };
const wait = (p, ms = 2500) => p.waitForTimeout(ms);

async function signup(page, name, email, next = '/') {
    await page.goto(`${SHOP}/signup?next=${encodeURIComponent(next)}`);
    await wait(page, 2000);
    await page.fill('#signup-name', name);
    await page.fill('#signup-email', email);
    await page.fill('#signup-password', 'Test@12345');
    await page.fill('#signup-confirm', 'Test@12345');
}

(async () => {
    await m.connect('mongodb://127.0.0.1:27017/cafefresco');
    const db = m.connection.db;
    const b = await chromium.launch();
    const errs = [];
    const watch = (p, who) => p.on('pageerror', (e) => errs.push(`${who}: ${e.message}`));

    // known program settings for this walk-through (14-day hold, 10% / 10%)
    {
        const lr = await fetch(API + '/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD }) });
        await fetch(API + '/partners/admin/program', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: lr.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') }, body: JSON.stringify({ holdDays: 14, commissionRate: 10, customerDiscount: 10, customerDiscountScope: 'first', minPayout: 10, enabled: true }) });
    }

    // ---- influencer applies on the shop
    const inf = await b.newPage({ viewport: { width: 1366, height: 900 } });
    watch(inf, 'influencer');
    await inf.goto(SHOP);
    await wait(inf, 3000);
    ok((await inf.locator('nav').getByRole('link', { name: 'Partner Program' }).count()) > 0, 'header has "Partner Program"');
    ok((await inf.locator('footer').getByRole('link', { name: 'Join Partner Program' }).count()) === 1, 'footer has "Join Partner Program"');
    await inf.goto(`${SHOP}/partners`);
    await wait(inf);
    ok(/Sign in to apply/.test(await inf.innerText('body')), 'guest sees "Sign in to apply"');
    await inf.screenshot({ path: `${SHOT}/pp-landing.png`, fullPage: true });
    await signup(inf, 'Ayesha Khan', `pe-ayesha-${T}@example.com`, '/partners');
    await inf.locator('button[type=submit]').click();
    await wait(inf, 4000);
    ok(inf.url().endsWith('/partners'), 'after signup back on /partners');
    ok((await inf.inputValue('#pp-name')) === 'Ayesha Khan', 'form prefilled from account');
    await inf.locator('button:has-text("Send application")').click();
    await wait(inf, 1500);
    ok((await inf.locator('.fc-err').count()) > 0, 'empty profile link shows an error');
    const row = inf.getByTestId('social-row').first();
    await row.locator('input[aria-label="Profile link"]').fill('https://instagram.com/ayesha.eats');
    await row.locator('input[aria-label="Followers or subscribers"]').fill('12,500');
    await inf.locator('button:has-text("Add another platform")').click();
    const row2 = inf.getByTestId('social-row').nth(1);
    await row2.locator('select').selectOption('tiktok');
    await row2.locator('input[aria-label="Profile link"]').fill('https://tiktok.com/@ayesha.eats');
    await row2.locator('input[aria-label="Followers or subscribers"]').fill('30000');
    await inf.fill('#pp-about', 'Lahore food reels and honest reviews');
    await inf.locator('button:has-text("Send application")').click();
    await wait(inf, 3000);
    ok(/Application received/.test(await inf.getByTestId('partner-status').innerText()), 'application received');
    const app = await db.collection('partners').findOne({ email: `pe-ayesha-${T}@example.com` });
    ok(app?.socials.length === 2 && app.socials[0].followers === 12500, 'saved with 2 platforms, followers 12500');

    // ---- admin approves on the dashboard
    const adm = await b.newPage({ viewport: { width: 1366, height: 900 } });
    watch(adm, 'admin');
    await adm.goto(`${DASH}/admin/login`);
    await adm.fill('input[name=email]', process.env.ADMIN_SEED_EMAIL);
    await adm.fill('input[type=password]', process.env.ADMIN_SEED_PASSWORD);
    await adm.locator('button[type=submit]').click();
    await wait(adm, 5000);
    await adm.goto(`${DASH}/admin/partners`);
    await wait(adm, 4000);
    ok(/Partner program/i.test(await adm.innerText('nav, aside, body')), 'menu shows Partner program');
    const r = adm.getByTestId('partner-row').filter({ hasText: 'Ayesha Khan' });
    ok((await r.count()) === 1, 'pending application listed');
    await adm.screenshot({ path: `${SHOT}/pp-admin-list.png`, fullPage: true });
    await r.click();
    await wait(adm, 2500);
    await adm.screenshot({ path: `${SHOT}/pp-admin-drawer-pending.png` });
    await adm.getByRole('button', { name: 'Approve', exact: true }).click();
    await wait(adm, 3000);
    const code = (await db.collection('partners').findOne({ _id: app._id })).code;
    ok(/^AYESHAKH\d+$/.test(code) && (await adm.getByText(code, { exact: true }).count()) > 0, 'approved in dashboard, code ' + code);

    // ---- partner dashboard
    await inf.goto(`${SHOP}/partners`);
    await wait(inf, 3000);
    ok(/You're a partner/.test(await inf.innerText('body')), 'shop shows "You\'re a partner"');
    await inf.getByRole('link', { name: 'Open my partner dashboard' }).click();
    await wait(inf, 3000);
    const link = await inf.getByTestId('ref-link').inputValue();
    ok(link === `${SHOP}/?ref=${code}` && (await inf.getByTestId('ref-code').inputValue()) === code, 'dashboard shows link ' + link);

    // ---- a follower clicks the link and signs up
    const fanCtx = await b.newContext({ userAgent: 'FanBrowser/1.0' });
    const fan = await fanCtx.newPage();
    watch(fan, 'fan');
    await fan.goto(link);
    await wait(fan, 3000);
    await signup(fan, 'Bilal Fan', `pe-fan-${T}@example.com`);
    ok((await fan.inputValue('#signup-ref')) === code, 'signup referral code prefilled from the link');
    await wait(fan, 1200);
    ok(/Code applied/.test(await fan.innerText('form')), 'code shows "✓ Code applied"');
    await fan.locator('button[type=submit]').click();
    await wait(fan, 4000);
    const fanUser = await db.collection('users').findOne({ email: `pe-fan-${T}@example.com` });
    ok(String(fanUser?.referredBy) === String(app._id), 'fan credited to the partner');

    // ---- fan's order is delivered and paid (admin API), commission appears
    const tpl = await db.collection('orders').findOne();
    const orderId = (await db.collection('orders').insertOne({ ...tpl, _id: undefined, idempotencyKey: undefined, statusHistory: [], stockRestored: false, discountCode: null, userId: fanUser._id, products: [tpl.products[0]], subtotal: 120, totalAmount: 120, orderStatus: 'pending', paymentStatus: 'unpaid', paymentMethod: 'cod', stripePaymentIntentId: null, paymentId: null, createdAt: new Date(), updatedAt: new Date() })).insertedId;
    const lr = await fetch(`${API}/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD }) });
    const ac = lr.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    await fetch(`${API}/order/update-status`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: ac }, body: JSON.stringify({ orderId: String(orderId), orderStatus: 'completed', paymentStatus: 'paid' }) });
    const com = await db.collection('commissions').findOne({ order: orderId });
    ok(com?.status === 'approved' && com.amount === 12, 'commission approved: 10% of 120 = ' + com?.amount);

    await inf.reload();
    await wait(inf, 3000);
    const stats = await inf.locator('.pp-stat').allInnerTexts();
    const val = (label) => stats.find((s) => s.includes(label))?.split('\n').find((l) => /\d/.test(l) && !/%|per|pending|ready|minimum|waiting/i.test(l)) || '';
    ok(/\b1\b/.test(val('Link clicks')) && /\b1\b/.test(val('Signups')) && /\b1\b/.test(val('Orders')), 'dashboard: 1 click, 1 signup, 1 order');
    ok(stats.some((s) => s.includes('Sales generated') && s.includes('120')) && stats.some((s) => s.includes('Earned') && s.includes('12')), 'dashboard: $120 sales, $12 earned');
    ok((await inf.locator('.pp-table tbody tr').count()) === 1 && /On hold until/.test(await inf.locator('.pp-table').innerText()), 'referred order shows "On hold until …" (14-day hold)');
    ok((await inf.locator('.pp-req-btn').isDisabled()) && /On hold/.test(await inf.getByTestId('payout-panel').innerText()), 'Request payout disabled while on hold');

    // ---- 14 days later: the partner requests a payout to their bank
    await db.collection('commissions').updateOne({ order: orderId }, { $set: { availableAt: new Date(Date.now() - 1000) } });
    await inf.reload();
    await wait(inf, 3000);
    ok(/\$12\.00/.test(await inf.getByTestId('bal-available').innerText()) && /Available/.test(await inf.locator('.pp-table').innerText()), 'after the hold: $12 available');
    await inf.locator('.pp-req-btn').click();
    await wait(inf, 800);
    const form = inf.getByTestId('payout-form');
    await form.locator('select').selectOption('jazzcash');
    ok((await form.getByText('JazzCash mobile number').count()) === 1, 'dropdown switches the form to a wallet number');
    await form.locator('select').selectOption('bank');
    await form.getByLabel('Account holder name').fill('Ayesha Khan');
    await form.getByLabel('Bank name').fill('Meezan Bank');
    await form.getByLabel('Account number or IBAN').fill('12');
    await form.locator('button[type=submit]').click();
    await wait(inf, 1500);
    ok(/account number or IBAN/i.test(await form.innerText()), 'bad account number shows an error');
    await form.getByLabel('Account number or IBAN').fill('PK36 MEZN 0001 2345 6789 0123');
    await inf.screenshot({ path: `${SHOT}/pp-payout-form.png`, fullPage: true });
    await form.locator('button[type=submit]').click();
    await wait(inf, 3000);
    ok(/Payout of \$12\.00 requested/.test(await inf.getByTestId('open-request').innerText()), 'request sent: "Payout of $12.00 requested"');

    // ---- admin sees the request with the bank details and pays it
    await adm.goto(`${DASH}/admin/partners?tab=requests`);
    await wait(adm, 4000);
    const card = adm.getByTestId('payout-request').filter({ hasText: 'Ayesha Khan' });
    const cardText = await card.innerText();
    ok(/Meezan Bank/.test(cardText) && /PK36MEZN0001234567890123/.test(cardText) && /\$12\.00/.test(cardText), 'admin sees request: $12, Meezan Bank, IBAN');
    await adm.screenshot({ path: `${SHOT}/pp-admin-requests.png`, fullPage: true });
    await card.getByRole('button', { name: 'Mark as paid' }).click();
    await wait(adm, 1000);
    await adm.getByLabel('Transfer reference / transaction ID').fill('IBFT-7781');
    await adm.getByRole('dialog').getByRole('button', { name: 'Mark as paid' }).click();
    await wait(adm, 3000);
    ok((await db.collection('commissions').findOne({ order: orderId })).status === 'paid', 'request paid: commission paid');
    await adm.getByRole('tab', { name: 'Settings & rules' }).click();
    await wait(adm, 1500);
    ok(/Payout requests:/.test(await adm.innerText('body')) && /Hold before payout/.test(await adm.innerText('body')), 'settings tab shows the hold and payout rules');
    await adm.screenshot({ path: `${SHOT}/pp-admin-settings.png`, fullPage: true });

    await inf.reload();
    await wait(inf, 3000);
    const hist = await inf.getByTestId('payout-history').innerText();
    ok(/IBFT-7781/.test(hist) && /Paid/.test(hist) && /•••• 0123/.test(hist), 'partner sees it paid, with reference and masked account');
    await inf.screenshot({ path: `${SHOT}/pp-dashboard.png`, fullPage: true });

    // ---- phone width
    for (const [pg, url, name] of [[inf, `${SHOP}/partner/dashboard`, 'dashboard'], [inf, `${SHOP}/partners`, 'program page']]) {
        await pg.setViewportSize({ width: 390, height: 844 });
        await pg.goto(url);
        await wait(pg, 3000);
        ok(!(await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), `phone: ${name} has no sideways scroll`);
    }
    await inf.screenshot({ path: `${SHOT}/pp-phone.png`, fullPage: true });
    ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs));

    await b.close();
    // cleanup
    const uids = (await db.collection('users').find({ email: new RegExp(`^pe-.*-${T}@example\\.com$`) }).toArray()).map((x) => x._id);
    const pids = (await db.collection('partners').find({ user: { $in: uids } }).toArray()).map((p) => p._id);
    for (const c of ['commissions', 'payouts', 'partnerclicks']) await db.collection(c).deleteMany({ partner: { $in: pids } });
    await db.collection('partners').deleteMany({ _id: { $in: pids } });
    await db.collection('orders').deleteMany({ userId: { $in: uids } });
    await db.collection('notifications').deleteMany({ type: 'partner', name: 'Ayesha Khan' });
    await db.collection('users').deleteMany({ _id: { $in: uids } });
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    await m.disconnect();
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });
