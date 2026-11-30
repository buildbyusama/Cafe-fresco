// Partner program: automatic discount for referred customers, through the real cart → order → status flow.
// Needs a local backend on :3090 with DB_URI=mongodb://127.0.0.1:27017/cafefresco MAIL_DISABLED=true. Cleans up after itself.
const BE = __dirname + '/../cafeFresco-backend/';
require(BE + 'node_modules/dotenv').config({ path: BE + '.env' });
const m = require(BE + 'node_modules/mongoose');
const B = 'http://localhost:3090';
let fails = 0;
const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) fails++; };
const ck = (r) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const req = async (method, p, body, cookie = '') => {
    const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    let j = null;
    try { j = await r.json(); } catch { /* empty */ }
    return { s: r.status, j, r };
};
const T = Date.now();
const em = (n) => `pd-${n}-${T}@example.com`;
const ADDRESS = { fullName: 'Test Buyer', phone: '03001234567', city: 'Lahore', zip: '54000', line1: '12 Test Street, Gulberg' };

(async () => {
    await m.connect('mongodb://127.0.0.1:27017/cafefresco');
    const db = m.connection.db;
    const admin = ck((await req('POST', '/admin/login', { email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD })).r);
    const program = async (body) => req('PUT', '/partners/admin/program', body, admin);
    await program({ commissionRate: 10, cookieDays: 30, windowDays: 60, minPayout: 10, holdDays: 0, enabled: true, customerDiscount: 10, customerDiscountScope: 'first' });
    const reg = async (n, ref) => { const x = await req('POST', '/user/register', { name: 'Test ' + n, email: em(n), password: 'Test@12345', ref }); return ck(x.r); };
    const product = (await (await fetch(B + '/product/featured')).json())[0];
    const order = async (cookie, extra = {}) => {
        await req('POST', '/cart/add', { productId: product._id, quantity: 2 }, cookie);
        return req('POST', '/order/create', { shippingAddress: ADDRESS, paymentMethod: 'cod', ...extra }, cookie);
    };

    // a partner
    const pc = await reg('partner');
    await req('POST', '/partners/apply', { name: 'Promo Partner', email: em('partner'), socials: [{ platform: 'instagram', url: 'https://instagram.com/promo', followers: 900 }] }, pc);
    const pid = (await db.collection('partners').findOne({ email: em('partner') }))._id;
    const code = (await req('POST', `/partners/admin/partners/${pid}/approve`, {}, admin)).j.partner.code;

    // referred customer: first order gets 10% off, automatically
    const c1 = await reg('cust1', code);
    let x = await req('GET', '/partners/my-offer', null, c1);
    ok(x.j.offer?.code === code && x.j.offer.percent === 10 && x.j.offer.scope === 'first', 'my-offer: 10% on first order');
    x = await order(c1);
    const o1 = x.j.order;
    ok(x.s === 201 && o1.referralCode === code && o1.referralPercent === 10, 'first order carries the partner discount');
    ok(Math.abs(o1.discountAmount - Math.round(o1.subtotal * 10) / 100) < 0.011 && Math.abs(o1.totalAmount - (o1.subtotal - o1.discountAmount)) < 0.011, `10% off: ${o1.subtotal} - ${o1.discountAmount} = ${o1.totalAmount}`);
    ok((await req('GET', '/partners/my-offer', null, c1)).j.offer === null, 'offer gone after the first order');
    await req('POST', '/order/update-status', { orderId: o1._id, orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    const com = await db.collection('commissions').findOne({ order: new m.Types.ObjectId(o1._id) });
    ok(com && com.orderTotal === o1.totalAmount && Math.abs(com.amount - Math.round(o1.totalAmount * 10) / 100) < 0.011, `commission on the discounted total: 10% of ${o1.totalAmount} = ${com?.amount}`);
    x = await order(c1);
    ok(x.j.order.discountAmount === 0 && !x.j.order.referralCode, 'second order: no discount (first order only)');
    await req('POST', '/order/update-status', { orderId: x.j.order._id, orderStatus: 'cancelled' }, admin);

    // cancelled first order gives the discount back
    const c2 = await reg('cust2', code);
    x = await order(c2);
    const o2 = x.j.order;
    ok(o2.referralCode === code, 'customer 2 first order discounted');
    await req('POST', `/order/cancel/${o2._id}`, {}, c2).then((r) => (r.s === 404 ? req('POST', '/order/cancel', { orderId: o2._id }, c2) : r));
    if ((await db.collection('orders').findOne({ _id: new m.Types.ObjectId(o2._id) })).orderStatus !== 'cancelled') await req('POST', '/order/update-status', { orderId: o2._id, orderStatus: 'cancelled' }, admin);
    ok((await req('GET', '/partners/my-offer', null, c2)).j.offer?.percent === 10, 'cancelled first order: discount available again');

    // discount codes: no stacking, bigger wins; a code that loses is not used up
    const mk = async (pct) => (await db.collection('discountcodes').insertOne({ code: `PD${pct}X${String(T).slice(-6)}`, discountPercentage: pct, expiryDate: new Date(Date.now() + 864e5), minPurchase: 0, maxUses: 5, usedCount: 0, isActive: true, autoApply: false, usedBy: [] })).insertedId;
    const small = await mk(5);
    const big = await mk(25);
    const smallCode = (await db.collection('discountcodes').findOne({ _id: small })).code;
    const bigCode = (await db.collection('discountcodes').findOne({ _id: big })).code;
    x = await order(c2, { discountCode: smallCode });
    ok(x.j.order.referralCode === code && !x.j.order.discountCode && (await db.collection('discountcodes').findOne({ _id: small })).usedCount === 0, '5% code vs 10% partner: partner wins, code not used up');
    await req('POST', '/order/update-status', { orderId: x.j.order._id, orderStatus: 'cancelled' }, admin);
    x = await order(c2, { discountCode: bigCode });
    ok(x.j.order.discountCode === bigCode && !x.j.order.referralCode && Math.abs(x.j.order.discountAmount - Math.round(x.j.order.subtotal * 25) / 100) < 0.011, '25% code vs 10% partner: code wins');
    ok((await db.collection('discountcodes').findOne({ _id: big })).usedCount === 1, 'winning code is redeemed');

    // scope: every order in the window
    await program({ customerDiscountScope: 'window' });
    x = await order(c1);
    ok(x.j.order.referralCode === code, 'scope "window": later orders discounted too');
    await req('POST', '/order/update-status', { orderId: x.j.order._id, orderStatus: 'cancelled' }, admin);
    // after the window
    await db.collection('users').updateOne({ email: em('cust1') }, { $set: { referredAt: new Date(Date.now() - 61 * 864e5) } });
    ok((await req('GET', '/partners/my-offer', null, c1)).j.offer === null, 'after the 60-day window: no discount');
    // discount switched off
    await program({ customerDiscount: 0 });
    ok((await req('GET', '/partners/my-offer', null, c2)).j.offer === null, 'customer discount 0%: off');
    await program({ customerDiscount: 10, customerDiscountScope: 'first' });
    // not referred / suspended partner
    const c3 = await reg('cust3');
    ok((await req('GET', '/partners/my-offer', null, c3)).j.offer === null, 'non-referred customer: no discount');
    const c4 = await reg('cust4', code);
    await req('POST', `/partners/admin/partners/${pid}/suspend`, { reason: 'test' }, admin);
    x = await order(c4);
    ok(!x.j.order.referralCode && x.j.order.discountAmount === 0, 'suspended partner: customers lose the discount');
    ok((await req('PUT', '/partners/admin/program', { customerDiscount: 80 }, admin)).s === 400, 'discount above 50% rejected');
    ok((await req('GET', '/partners/my-offer')).s === 401, 'my-offer needs login');

    // cleanup (orders' stock goes back through cancel; remove the rest directly)
    const uids = (await db.collection('users').find({ email: new RegExp(`^pd-.*-${T}@example\\.com$`) }).toArray()).map((u) => u._id);
    for (const o of await db.collection('orders').find({ userId: { $in: uids }, orderStatus: { $nin: ['cancelled', 'completed'] } }).toArray()) await req('POST', '/order/update-status', { orderId: String(o._id), orderStatus: 'cancelled' }, admin);
    const pids = (await db.collection('partners').find({ user: { $in: uids } }).toArray()).map((p) => p._id);
    for (const c of ['commissions', 'payouts', 'partnerclicks']) await db.collection(c).deleteMany({ partner: { $in: pids } });
    await db.collection('partners').deleteMany({ _id: { $in: pids } });
    await db.collection('discountcodes').deleteMany({ _id: { $in: [small, big] } });
    await db.collection('payments').deleteMany({ userId: { $in: uids } });
    await db.collection('orders').deleteMany({ userId: { $in: uids } });
    await db.collection('carts').deleteMany({ userId: { $in: uids } });
    await db.collection('notifications').deleteMany({ $or: [{ type: 'partner', name: 'Promo Partner' }, { type: 'order', message: /Test cust/ }] });
    await db.collection('users').deleteMany({ _id: { $in: uids } });
    await req('PUT', '/partners/admin/program', { holdDays: 14, customerDiscount: 10, customerDiscountScope: 'first', minPayout: 10, commissionRate: 10, enabled: true }, admin); // leave the program at its defaults
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    await m.disconnect();
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
