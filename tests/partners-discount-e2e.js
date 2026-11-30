// Browser check: a customer who signs up through a partner link sees the partner discount in the cart,
// pays the same total the cart showed, and sees it on My orders. LOCAL stack only (shop :3001, API :3000, local DB).
const { chromium } = require('playwright');
const BE = __dirname + '/../cafeFresco-backend/';
require(BE + 'node_modules/dotenv').config({ path: BE + '.env' });
const m = require(BE + 'node_modules/mongoose');
const SHOP = 'http://localhost:3001';
const API = 'http://localhost:3000';
const T = Date.now();
let fails = 0;
const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) fails++; };
const money = (s) => Number(String(s).replace(/[^\d.]/g, ''));

(async () => {
    await m.connect('mongodb://127.0.0.1:27017/cafefresco');
    const db = m.connection.db;
    const j = (r) => r.json();
    const post = (p, body, cookie = '') => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    const ck = (r) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const admin = ck(await post('/admin/login', { email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD }));
    const pc = ck(await post('/user/register', { name: 'Disc Partner', email: `pde-partner-${T}@example.com`, password: 'Test@12345' }));
    await post('/partners/apply', { name: 'Disc Partner', email: `pde-partner-${T}@example.com`, socials: [{ platform: 'tiktok', url: 'https://tiktok.com/@disc', followers: 5000 }] }, pc);
    const pid = (await db.collection('partners').findOne({ email: `pde-partner-${T}@example.com` }))._id;
    const code = (await j(await post(`/partners/admin/partners/${pid}/approve`, {}, admin))).partner.code;

    const b = await chromium.launch();
    const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${SHOP}/?ref=${code}`);
    await p.waitForTimeout(2500);
    await p.goto(`${SHOP}/signup`);
    await p.waitForTimeout(1500);
    await p.fill('#signup-name', 'Fan Buyer');
    await p.fill('#signup-email', `pde-fan-${T}@example.com`);
    await p.fill('#signup-password', 'Test@12345');
    await p.fill('#signup-confirm', 'Test@12345');
    await p.waitForTimeout(1200);
    ok(/Code applied: 10% off your first order/.test(await p.innerText('form')), 'signup hint: "✓ Code applied: 10% off your first order"');
    await p.locator('button[type=submit]').click();
    await p.waitForTimeout(3500);

    const product = (await j(await fetch(API + '/product/featured')))[0];
    await p.request.post(`${API}/cart/add`, { data: { productId: product._id, quantity: 2 } });
    await p.goto(`${SHOP}/cart`);
    await p.waitForTimeout(4000);
    const row = await p.getByTestId('referral-row').innerText().catch(() => '');
    ok(new RegExp(`Partner discount \\(${code} · 10%\\)`).test(row), 'cart shows "Partner discount (' + code + ' · 10%)"');
    const sub = money((await p.locator('.fk-row').first().innerText()).split('\n').pop());
    const off = money(row.split('\n').pop());
    ok(Math.abs(off - Math.round(sub * 10) / 100) < 0.011, `cart discount is 10% of ${sub} = ${off}`);
    ok(/10% partner discount from/.test(await p.getByTestId('referral-note').innerText()), 'cart note explains the partner discount');
    await p.screenshot({ path: `${process.env.S}/pd-cart.png`, fullPage: true });

    // a bigger discount code wins in the cart too, and the partner row disappears
    const big = (await db.collection('discountcodes').insertOne({ code: `PDE25X${String(T).slice(-5)}`, discountPercentage: 25, expiryDate: new Date(Date.now() + 864e5), minPurchase: 0, maxUses: 5, usedCount: 0, isActive: true, autoApply: false, usedBy: [] })).insertedId;
    await p.fill('#discountCode', `PDE25X${String(T).slice(-5)}`);
    await p.locator('.fk-code button[type=submit]').click();
    await p.waitForTimeout(2500);
    ok((await p.getByTestId('referral-row').count()) === 0 && (await p.getByTestId('cart-breakdown').count()) === 1, 'a bigger code (25%) replaces the partner discount');
    await p.locator('.fk-code .is-remove').click();
    await p.waitForTimeout(2000);
    ok((await p.getByTestId('referral-row').count()) === 1, 'removing the code brings the partner discount back');

    // place the order (same request the checkout makes) and compare with the cart total
    const cartTotal = money(await p.locator('.fk-panel h3, .fk-total h3, [data-testid="cart-total"]').first().innerText().catch(() => '0'));
    const res = await p.request.post(`${API}/order/create`, { data: { shippingAddress: { fullName: 'Fan Buyer', phone: '03001234567', city: 'Lahore', zip: '54000', line1: '1 Test Road, DHA' }, paymentMethod: 'cod' } });
    const order = (await res.json()).order;
    ok(order.referralCode === code && Math.abs(order.totalAmount - (sub - off)) < 0.011, `order total ${order.totalAmount} = cart ${sub} − ${off}` + (cartTotal ? ` (cart showed ${cartTotal})` : ''));
    await p.goto(`${SHOP}/track`);
    await p.waitForTimeout(3500);
    ok(/10% partner discount/.test(await p.innerText('body')), 'My orders shows "10% partner discount"');

    // second order: the cart no longer shows the discount (first order only)
    await p.request.post(`${API}/cart/add`, { data: { productId: product._id, quantity: 1 } });
    await p.goto(`${SHOP}/cart`);
    await p.waitForTimeout(3500);
    ok((await p.getByTestId('referral-row').count()) === 0, 'next order: no partner discount in the cart');
    ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
    await b.close();

    const uids = (await db.collection('users').find({ email: new RegExp(`^pde-.*-${T}@example\\.com$`) }).toArray()).map((u) => u._id);
    for (const o of await db.collection('orders').find({ userId: { $in: uids }, orderStatus: 'pending' }).toArray()) await post('/order/update-status', { orderId: String(o._id), orderStatus: 'cancelled' }, admin);
    for (const c of ['commissions', 'payouts', 'partnerclicks']) await db.collection(c).deleteMany({ partner: pid });
    await db.collection('partners').deleteOne({ _id: pid });
    await db.collection('discountcodes').deleteOne({ _id: big });
    for (const c of ['payments', 'orders', 'carts']) await db.collection(c).deleteMany({ userId: { $in: uids } });
    await db.collection('notifications').deleteMany({ $or: [{ type: 'partner', name: 'Disc Partner' }, { message: /Fan Buyer/ }] });
    await db.collection('users').deleteMany({ _id: { $in: uids } });
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    await m.disconnect();
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });
