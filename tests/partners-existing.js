// Existing customers using a partner code in the cart (first order only). LOCAL stack: API :3000 with SIGNUP_OTP=off,
// shop :3001, local DB. Cleans up.
const { chromium } = require('playwright');
const BE = __dirname + '/../cafeFresco-backend/';
require(BE + 'node_modules/dotenv').config({ path: BE + '.env' });
const m = require(BE + 'node_modules/mongoose');
const A = 'http://localhost:3000';
const SHOP = 'http://localhost:3001';
const T = Date.now();
let fails = 0;
const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) fails++; };
const em = (n) => `pex-${n}-${T}@example.com`;
const ADDRESS = { fullName: 'Pex Buyer', phone: '03001234567', city: 'Lahore', zip: '54000', line1: '1 Pex Road, DHA' };
const post = async (p, b, cookie = '') => {
    const r = await fetch(A + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b || {}) });
    let j = {};
    try { j = await r.json(); } catch { /* empty */ }
    return { s: r.status, j, cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
};

(async () => {
    await m.connect('mongodb://127.0.0.1:27017/cafefresco');
    const db = m.connection.db;
    const U = db.collection('users');
    const admin = (await post('/admin/login', { email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD })).cookie;
    await fetch(A + '/partners/admin/program', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: admin }, body: JSON.stringify({ customerDiscount: 10, customerDiscountScope: 'first', commissionRate: 10, enabled: true }) });
    const reg = async (n, extra = {}) => (await post('/user/register', { name: 'Pex ' + n, email: em(n), password: 'Test@12345', ...extra })).cookie;
    const product = (await (await fetch(A + '/product/featured')).json())[0];

    // two approved partners
    const mkPartner = async (n) => {
        const c = await reg(n);
        await post('/partners/apply', { name: 'Pex ' + n, email: em(n), socials: [{ platform: 'x', url: `https://x.com/${n}`, followers: 9 }] }, c);
        const p = await db.collection('partners').findOne({ email: em(n) });
        return { id: p._id, code: (await post(`/partners/admin/partners/${p._id}/approve`, {}, admin)).j.partner.code, cookie: c };
    };
    const P1 = await mkPartner('partnerone');
    const P2 = await mkPartner('partnertwo');

    // 1. existing customer, no orders → code works in the cart
    const c1 = await reg('cust1');
    await post('/cart/add', { productId: product._id, quantity: 2 }, c1);
    let x = await post('/discount/apply', { code: P1.code.toLowerCase() }, c1);
    ok(x.s === 200 && x.j.partner && x.j.percent === 10 && Math.abs(x.j.discountAmount - Math.round(x.j.subtotal * 10) / 100) < 0.011, `existing customer, no orders: partner code → 10% (${x.j.message})`);
    const u1 = await U.findOne({ email: em('cust1') });
    ok(String(u1.referredBy) === String(P1.id) && u1.referredAt, 'customer now linked to the partner');
    ok((await post('/discount/apply', { code: P1.code }, c1)).s === 200, 'applying the same code again is fine');
    ok((await post('/discount/apply', { code: P2.code }, c1)).s === 409, "a second partner's code is refused");
    x = await post('/order/create', { shippingAddress: ADDRESS, paymentMethod: 'cod' }, c1);
    ok(x.j.order?.referralCode === P1.code && x.j.order.referralPercent === 10, 'first order gets the partner discount');
    await post('/order/update-status', { orderId: x.j.order._id, orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    const com = await db.collection('commissions').findOne({ order: new m.Types.ObjectId(x.j.order._id) });
    ok(com && String(com.partner) === String(P1.id) && com.status === 'approved', 'partner earns commission on that order');
    await post('/cart/add', { productId: product._id, quantity: 1 }, c1);
    x = await post('/order/create', { shippingAddress: ADDRESS, paymentMethod: 'cod' }, c1);
    ok(!x.j.order?.referralCode && x.j.order?.discountAmount === 0, 'second order: no partner discount');
    await post('/order/update-status', { orderId: x.j.order._id, orderStatus: 'cancelled' }, admin);

    // 2. customer who already ordered → refused
    const c2 = await reg('cust2');
    await post('/cart/add', { productId: product._id, quantity: 1 }, c2);
    const prev = await post('/order/create', { shippingAddress: ADDRESS, paymentMethod: 'cod' }, c2);
    await post('/cart/add', { productId: product._id, quantity: 1 }, c2);
    x = await post('/discount/apply', { code: P1.code }, c2);
    ok(x.s === 409 && /first order/.test(x.j.message) && !(await U.findOne({ email: em('cust2') })).referredBy, 'customer with an order: "Partner codes are for your first order only", not linked');
    // …but a cancelled order doesn't count
    await post('/order/update-status', { orderId: prev.j.order._id, orderStatus: 'cancelled' }, admin);
    x = await post('/discount/apply', { code: P1.code }, c2);
    ok(x.s === 200 && x.j.partner, 'only cancelled orders → code accepted');

    // 3. own code refused
    await post('/cart/add', { productId: product._id, quantity: 1 }, P2.cookie);
    x = await post('/discount/apply', { code: P2.code }, P2.cookie);
    ok(x.s === 400 && /own partner code/.test(x.j.message), "partner can't use their own code");

    // 4. typed straight into checkout (not applied first) still works
    const c3 = await reg('cust3');
    await post('/cart/add', { productId: product._id, quantity: 1 }, c3);
    x = await post('/order/create', { shippingAddress: ADDRESS, paymentMethod: 'cod', discountCode: P2.code }, c3);
    ok(x.j.order?.referralCode === P2.code && !x.j.discountDropped, 'partner code sent with the order → linked + discounted');
    await post('/order/update-status', { orderId: x.j.order._id, orderStatus: 'cancelled' }, admin);

    // 5. normal discount codes unaffected, unknown codes still invalid
    const dc = (await db.collection('discountcodes').insertOne({ code: `PEX${String(T).slice(-6)}`, discountPercentage: 20, expiryDate: new Date(Date.now() + 864e5), minPurchase: 0, maxUses: 5, usedCount: 0, isActive: true, autoApply: false, usedBy: [] })).insertedId;
    const c4 = await reg('cust4');
    await post('/cart/add', { productId: product._id, quantity: 1 }, c4);
    x = await post('/discount/apply', { code: `PEX${String(T).slice(-6)}` }, c4);
    ok(x.s === 200 && !x.j.partner && x.j.code === `PEX${String(T).slice(-6)}`, 'normal discount code still works');
    ok((await post('/discount/apply', { code: 'NOSUCH123' }, c4)).s === 400, 'unknown code → invalid');
    ok(!(await U.findOne({ email: em('cust4') })).referredBy, 'normal code does not link a partner');

    // 6. browser: existing customer types the partner code in the cart
    const c5 = await reg('cust5');
    await post('/cart/add', { productId: product._id, quantity: 1 }, c5);
    const b = await chromium.launch();
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addCookies(c5.split('; ').map((kv) => { const [name, ...v] = kv.split('='); return { name, value: v.join('='), domain: 'localhost', path: '/' }; }));
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(`${SHOP}/cart`);
    await page.waitForTimeout(3500);
    await page.fill('#discountCode', P1.code);
    await page.locator('.fk-code button[type=submit]').click();
    await page.waitForTimeout(3000);
    const row = await page.getByTestId('referral-row').innerText().catch(() => '');
    ok(new RegExp(`Partner discount \\(${P1.code} · 10%\\)`).test(row), 'browser: cart shows "Partner discount (CODE · 10%)"');
    ok((await page.getByTestId('cart-breakdown').count()) === 0, 'browser: no separate discount-code row');
    await page.screenshot({ path: `${process.env.S || '.'}/pex-cart.png` });
    ok(errs.length === 0, 'browser: no page errors ' + JSON.stringify(errs));
    await b.close();

    // cleanup
    const uids = (await U.find({ email: new RegExp(`^pex-.*-${T}@example\\.com$`) }).toArray()).map((u) => u._id);
    for (const o of await db.collection('orders').find({ userId: { $in: uids }, orderStatus: { $nin: ['cancelled', 'completed'] } }).toArray()) await post('/order/update-status', { orderId: String(o._id), orderStatus: 'cancelled' }, admin);
    for (const k of ['commissions', 'payouts', 'partnerclicks']) await db.collection(k).deleteMany({ partner: { $in: [P1.id, P2.id] } });
    await db.collection('partners').deleteMany({ _id: { $in: [P1.id, P2.id] } });
    await db.collection('discountcodes').deleteOne({ _id: dc });
    for (const k of ['payments', 'orders', 'carts']) await db.collection(k).deleteMany({ userId: { $in: uids } });
    await db.collection('notifications').deleteMany({ $or: [{ name: /^Pex / }, { message: /Pex / }] });
    await U.deleteMany({ _id: { $in: uids } });
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    await m.disconnect();
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
