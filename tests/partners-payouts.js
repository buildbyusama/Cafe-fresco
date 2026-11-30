// Partner payouts: payable once the order is Completed, payout requests with bank / wallet details, admin pay / reject, partner cancel.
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
const em = (n) => `pp-${n}-${T}@example.com`;
const BANK = { method: 'bank', accountTitle: 'Ayesha Khan', bankName: 'Meezan Bank', accountNumber: 'PK36 MEZN 0001 2345 6789 0123' };

(async () => {
    await m.connect('mongodb://127.0.0.1:27017/cafefresco');
    const db = m.connection.db;
    const admin = ck((await req('POST', '/admin/login', { email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD })).r);
    await req('PUT', '/partners/admin/program', { commissionRate: 10, minPayout: 10, customerDiscount: 0, enabled: true }, admin);
    const reg = async (n, ref) => ck((await req('POST', '/user/register', { name: 'Test ' + n, email: em(n), password: 'Test@12345', ref })).r);

    // partner + referred customer + 3 delivered orders (10% of 100, 50, 30)
    const pc = await reg('partner');
    await req('POST', '/partners/apply', { name: 'Ayesha Khan', email: em('partner'), socials: [{ platform: 'instagram', url: 'https://instagram.com/ak', followers: 5000 }] }, pc);
    const pid = (await db.collection('partners').findOne({ email: em('partner') }))._id;
    const code = (await req('POST', `/partners/admin/partners/${pid}/approve`, {}, admin)).j.partner.code;
    await reg('fan', code);
    const fan = await db.collection('users').findOne({ email: em('fan') });
    const tpl = await db.collection('orders').findOne();
    const orders = [];
    const mkOrder = async (total) => (await db.collection('orders').insertOne({ ...tpl, _id: undefined, idempotencyKey: undefined, statusHistory: [], stockRestored: false, discountCode: null, referralCode: null, userId: fan._id, products: [tpl.products[0]], subtotal: total, totalAmount: total, orderStatus: 'pending', paymentStatus: 'unpaid', paymentMethod: 'cod', paymentId: null, stripePaymentIntentId: null, createdAt: new Date(), updatedAt: new Date() })).insertedId;
    for (const total of [100, 50, 30]) orders.push(await mkOrder(total));

    // 1. paid but not delivered yet: nothing to withdraw
    for (const id of orders) await req('POST', '/order/update-status', { orderId: String(id), orderStatus: 'preparing' }, admin);
    const cardPaid = await mkOrder(40);
    await require(BE + 'services/orderService').markOrderPaid(cardPaid, { id: 'pi_pp_' + T, status: 'succeeded', amount_received: 4000, currency: 'usd' });
    let me = (await req('GET', '/partners/me', null, pc)).j;
    ok(me.stats.commission.pending === 4 && me.stats.commission.available === 0, 'paid, not delivered: 4 pending, 0 available');
    ok(me.commissions.some((c) => c.stage === 'pending'), 'commission shows "Pending" until delivery');
    let x = await req('POST', '/partners/me/payouts', BANK, pc);
    ok(x.s === 409 && /Nothing is available/.test(x.j.message), 'request before delivery refused');
    x = await req('POST', `/partners/admin/partners/${pid}/payout`, { reference: 'X' }, admin);
    ok(x.s === 409, 'admin cannot pay undelivered commission either');
    await req('POST', '/order/update-status', { orderId: String(cardPaid), orderStatus: 'cancelled' }, admin);

    // 2. marked Completed: available right away (no hold)
    await req('POST', '/order/update-status', { orderId: String(orders[0]), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    await req('POST', '/order/update-status', { orderId: String(orders[1]), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    me = (await req('GET', '/partners/me', null, pc)).j;
    ok(me.stats.commission.available === 15 && me.commissions.filter((c) => c.stage === 'available').length === 2, 'completed orders: 15 available immediately');
    ok(!('onHold' in me.stats.commission) && !('holdDays' in me.program), 'no hold in the API');

    // 3. validation
    x = await req('POST', '/partners/me/payouts', {}, pc);
    ok(x.s === 400 && x.j.fields.method, 'method required');
    x = await req('POST', '/partners/me/payouts', { ...BANK, accountNumber: '12' }, pc);
    ok(x.s === 400 && x.j.fields.accountNumber, 'bad account number rejected');
    x = await req('POST', '/partners/me/payouts', { method: 'jazzcash', accountTitle: 'Ayesha Khan', mobile: '12345' }, pc);
    ok(x.s === 400 && x.j.fields.mobile, 'bad wallet number rejected');
    const cust = await reg('notpartner');
    ok((await req('POST', '/partners/me/payouts', BANK, cust)).s === 403, 'non-partner cannot request');
    await req('PUT', '/partners/admin/program', { minPayout: 20 }, admin);
    x = await req('POST', '/partners/me/payouts', BANK, pc);
    ok(x.s === 409 && /minimum/.test(x.j.message), 'below minimum payout refused');
    await req('PUT', '/partners/admin/program', { minPayout: 10 }, admin);

    // 4. bank request
    x = await req('POST', '/partners/me/payouts', BANK, pc);
    const r1 = x.j.request;
    ok(x.s === 201 && r1.status === 'requested' && r1.amount === 15 && r1.method === 'Bank transfer' && r1.details.accountNumber === 'PK36MEZN0001234567890123', 'request 15 by bank, IBAN normalised');
    ok((await db.collection('notifications').countDocuments({ type: 'partner', link: '/admin/partners?tab=requests' })) >= 1, 'admin bell notified');
    ok((await req('POST', '/partners/me/payouts', BANK, pc)).s === 409, 'one open request at a time');
    me = (await req('GET', '/partners/me', null, pc)).j;
    ok(me.openRequest?.amount === 15 && me.stats.commission.requested === 15 && me.stats.commission.available === 0 && me.payoutDetails?.bankName === 'Meezan Bank', 'partner sees request, details saved');
    ok(me.commissions.filter((c) => c.stage === 'requested').length === 2, 'two commissions shown as "requested"');
    ok((await req('POST', `/partners/admin/partners/${pid}/payout`, { reference: 'X' }, admin)).s === 409, 'admin manual payout blocked while a request waits');

    // 5. admin sees and pays it
    let list = (await req('GET', '/partners/admin/payout-requests', null, admin)).j;
    const row = list.find((y) => y._id === r1._id);
    ok(row && row.partner.name === 'Ayesha Khan' && row.details.bankName === 'Meezan Bank' && row.details.accountTitle === 'Ayesha Khan', 'admin list shows partner + bank details');
    const ov = (await req('GET', '/partners/admin/overview', null, admin)).j;
    ok(ov.requests.count >= 1 && ov.requests.amount >= 15, 'overview counts waiting requests');
    ok((await req('POST', `/partners/admin/payout-requests/${r1._id}/pay`, { reference: '' }, admin)).s === 400, 'paying needs a transfer reference');
    x = await req('POST', `/partners/admin/payout-requests/${r1._id}/pay`, { reference: 'IBFT-55021', note: 'Sent' }, admin);
    ok(x.s === 200 && x.j.request.status === 'paid' && x.j.request.reference === 'IBFT-55021', 'marked paid with reference');
    ok((await db.collection('commissions').countDocuments({ partner: pid, status: 'paid' })) === 2, 'its 2 commissions are paid');
    ok((await req('POST', `/partners/admin/payout-requests/${r1._id}/pay`, { reference: 'AGAIN' }, admin)).s === 409, 'cannot pay the same request twice');
    me = (await req('GET', '/partners/me', null, pc)).j;
    ok(me.stats.commission.paid === 15 && !me.openRequest && me.payouts[0].status === 'paid' && me.payouts[0].reference === 'IBFT-55021', 'partner sees it paid with the reference');

    // 6. wallet request → rejected → available again; cancel by partner
    await req('POST', '/order/update-status', { orderId: String(orders[2]), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    const o4 = (await db.collection('orders').insertOne({ ...tpl, _id: undefined, idempotencyKey: undefined, statusHistory: [], userId: fan._id, products: [tpl.products[0]], subtotal: 200, totalAmount: 200, orderStatus: 'pending', paymentStatus: 'unpaid', paymentMethod: 'cod', paymentId: null, stripePaymentIntentId: null, discountCode: null, createdAt: new Date(), updatedAt: new Date() })).insertedId;
    await req('POST', '/order/update-status', { orderId: String(o4), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    x = await req('POST', '/partners/me/payouts', { method: 'jazzcash', accountTitle: 'Ayesha Khan', mobile: '0300-1234567' }, pc);
    ok(x.s === 201 && x.j.request.amount === 23 && x.j.request.details.mobile === '03001234567', 'JazzCash request 23 (3 + 20)');
    x = await req('POST', `/partners/admin/payout-requests/${x.j.request._id}/reject`, { reason: 'Wallet name does not match' }, admin);
    ok(x.s === 200 && x.j.request.status === 'rejected', 'admin rejects with a reason');
    me = (await req('GET', '/partners/me', null, pc)).j;
    ok(me.stats.commission.available === 23 && me.payouts.some((p) => p.status === 'rejected' && p.rejectReason === 'Wallet name does not match'), 'balance available again; partner sees the reason');
    x = await req('POST', '/partners/me/payouts', { method: 'easypaisa', accountTitle: 'Ayesha Khan', mobile: '+923001234567' }, pc);
    ok(x.s === 201, 'EasyPaisa request');
    ok((await req('POST', `/partners/me/payouts/${x.j.request._id}/cancel`, {}, cust)).s === 404, "someone else can't cancel it");
    ok((await req('POST', `/partners/me/payouts/${x.j.request._id}/cancel`, {}, pc)).s === 200, 'partner cancels own request');
    me = (await req('GET', '/partners/me', null, pc)).j;
    ok(me.stats.commission.available === 23 && !me.openRequest && !me.payouts.some((p) => p.status === 'cancelled'), 'cancelled: balance back, not listed in history');

    // 7. voiding a commission inside a request shrinks it
    x = await req('POST', '/partners/me/payouts', BANK, pc);
    const r3 = x.j.request;
    const c20 = await db.collection('commissions').findOne({ order: o4 });
    await req('POST', `/partners/admin/commissions/${c20._id}/void`, { reason: 'Refunded' }, admin);
    let r3db = await db.collection('payouts').findOne({ _id: new m.Types.ObjectId(r3._id) });
    ok(r3db.status === 'requested' && r3db.amount === 3 && r3db.commissions.length === 1, 'voided commission leaves the request (23 → 3)');
    const c3 = await db.collection('commissions').findOne({ order: orders[2] });
    await req('POST', `/partners/admin/commissions/${c3._id}/void`, { reason: 'Refunded' }, admin);
    r3db = await db.collection('payouts').findOne({ _id: new m.Types.ObjectId(r3._id) });
    ok(r3db.status === 'rejected' && r3db.amount === 0, 'request with nothing left is closed');

    // 8. admin manual payout pays only cleared commission, using saved details
    const o5 = (await db.collection('orders').insertOne({ ...tpl, _id: undefined, idempotencyKey: undefined, statusHistory: [], userId: fan._id, products: [tpl.products[0]], subtotal: 150, totalAmount: 150, orderStatus: 'pending', paymentStatus: 'unpaid', paymentMethod: 'cod', paymentId: null, stripePaymentIntentId: null, discountCode: null, createdAt: new Date(), updatedAt: new Date() })).insertedId;
    await req('POST', '/order/update-status', { orderId: String(o5), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    x = await req('POST', `/partners/admin/partners/${pid}/payout`, { reference: 'CASH-1' }, admin);
    ok(x.s === 201 && x.j.payout.amount === 15 && x.j.payout.method === 'Bank transfer' && x.j.payout.details.bankName === 'Meezan Bank', 'admin direct payout 15 using saved bank details');
    const paidTab = (await req('GET', `/partners/admin/payouts?partner=${pid}`, null, admin)).j;
    ok(paidTab.length === 2 && paidTab.every((p) => p.status === 'paid'), 'Payouts tab lists paid only');

    // cleanup
    const uids = (await db.collection('users').find({ email: new RegExp(`^pp-.*-${T}@example\\.com$`) }).toArray()).map((u) => u._id);
    for (const c of ['commissions', 'payouts', 'partnerclicks']) await db.collection(c).deleteMany({ partner: pid });
    await db.collection('partners').deleteOne({ _id: pid });
    for (const c of ['payments', 'orders', 'carts']) await db.collection(c).deleteMany({ userId: { $in: uids } });
    await db.collection('notifications').deleteMany({ type: 'partner', name: 'Ayesha Khan' });
    await db.collection('users').deleteMany({ _id: { $in: uids } });
    await req('PUT', '/partners/admin/program', { customerDiscount: 10 }, admin);
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    await m.disconnect();
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
