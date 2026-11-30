// Partner program API rules (45 checks). Needs a local backend on :3090 with DB_URI=mongodb://127.0.0.1:27017/cafefresco MAIL_DISABLED=true; cleans up after itself.
process.chdir(__dirname + "/../cafeFresco-backend");
require('C:/Users/USAMA/Desktop/FYP/cafeFresco-backend/node_modules/dotenv').config({ path: 'C:/Users/USAMA/Desktop/FYP/cafeFresco-backend/.env', override: false });
const BE = 'C:/Users/USAMA/Desktop/FYP/cafeFresco-backend/';
const m = require(BE + 'node_modules/mongoose');
const bc = require(BE + 'node_modules/bcryptjs');
const B = 'http://localhost:3090';
let fails = 0;
const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) fails++; };
const ck = (r) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const req = async (method, p, body, cookie = '', headers = {}) => {
    const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
    let j = null;
    try { j = await r.json(); } catch { /* empty */ }
    return { s: r.status, j, r };
};
const T = Date.now();
const em = (n) => `pt-${n}-${T}@example.com`;

(async () => {
    await m.connect('mongodb://127.0.0.1:27017/cafefresco'); // always the local database, never .env (which may point at Atlas)
    const db = m.connection.db;
    const reg = async (n, ref) => { const x = await req('POST', '/user/register', { name: 'Test ' + n, email: em(n), password: 'Test@12345', ref }); return { ...x, c: ck(x.r) }; };
    const u = async (n) => db.collection('users').findOne({ email: em(n) });
    const admin = ck((await req('POST', '/admin/login', { email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD })).r);
    await req('PUT', '/partners/admin/program', { commissionRate: 10, cookieDays: 30, windowDays: 60, minPayout: 10, holdDays: 0, enabled: true }, admin);

    // 1. apply
    const A = await reg('influencer');
    let x = await req('POST', '/partners/apply', { name: 'Ayesha Khan', email: em('influencer'), socials: [] }, A.c);
    ok(x.s === 400 && x.j.fields.socials, 'apply without socials rejected');
    x = await req('POST', '/partners/apply', { name: 'Ayesha Khan', email: em('influencer'), socials: [{ platform: 'instagram', url: 'instagram.com/x', followers: 5 }] }, A.c);
    ok(x.s === 400 && x.j.fields['socials.0.url'], 'bad profile link rejected');
    x = await req('POST', '/partners/apply', { name: 'Ayesha Khan', email: em('influencer'), about: 'Food vlogger', socials: [{ platform: 'instagram', url: 'https://instagram.com/ayesha', followers: 12000 }, { platform: 'tiktok', url: 'https://tiktok.com/@ayesha', followers: 30000 }] }, A.c);
    ok(x.s === 201 && x.j.partner.status === 'pending' && !x.j.partner.code, 'application submitted (pending, no code yet)');
    x = await req('POST', '/partners/apply', { name: 'Ayesha Khan', email: em('influencer'), socials: [{ platform: 'instagram', url: 'https://instagram.com/a', followers: 1 }] }, A.c);
    ok(x.s === 409, 'duplicate application blocked');
    x = await req('POST', '/partners/apply', {}, '');
    ok(x.s === 401, 'apply needs login');
    const pid = (await db.collection('partners').findOne({ email: em('influencer') }))._id;
    ok((await db.collection('notifications').countDocuments({ type: 'partner', link: `/admin/partners?id=${pid}` })) === 1, 'admin notified of new application');
    x = await req('GET', '/partners/me', null, A.c);
    ok(x.j.partner.status === 'pending' && !x.j.stats, 'pending partner sees status, no dashboard yet');

    // 2. approve
    x = await req('POST', `/partners/admin/partners/${pid}/suspend`, {}, admin);
    ok(x.s === 409, 'cannot suspend a pending partner');
    x = await req('POST', `/partners/admin/partners/${pid}/approve`, {}, admin);
    const code = x.j.partner.code;
    ok(x.s === 200 && /^AYESHAKH\d{2,4}$/.test(code), 'approved, code generated: ' + code);
    x = await req('GET', '/partners/me', null, A.c);
    ok(x.j.link?.endsWith(`/?ref=${code}`) && x.j.rate === 10 && x.j.stats.clicks === 0, 'dashboard: link ' + x.j.link);

    // 3. clicks
    x = await req('POST', '/partners/click', { code }, '', { 'user-agent': 'UA-1' });
    ok(x.j.valid, 'click recorded');
    await req('POST', '/partners/click', { code }, '', { 'user-agent': 'UA-1' });
    await req('POST', '/partners/click', { code: code.toLowerCase() }, '', { 'user-agent': 'UA-2' });
    x = await req('POST', '/partners/click', { code: 'NOPE123' });
    ok(x.j.valid === false, 'unknown code not counted');
    ok((await req('GET', '/partners/check/' + code)).j.valid && !(await req('GET', '/partners/check/NOPE1')).j.valid, 'code check');

    // 4. signups
    await reg('cust1', code);
    const C2 = await reg('cust2', 'nope999');
    await reg('cust3', code.toLowerCase());
    ok(String((await u('cust1')).referredBy) === String(pid) && !(await u('cust2')).referredBy && String((await u('cust3')).referredBy) === String(pid), 'signups credited (bad code ignored)');
    ok(C2.s === 201, 'signup with invalid code still succeeds');
    await db.collection('partners').updateOne({ _id: pid }, { $set: { email: em('selfalt') } });
    await reg('selfalt', code);
    ok(!(await u('selfalt')).referredBy, 'self-referral (same email as partner) not credited');
    await db.collection('partners').updateOne({ _id: pid }, { $set: { email: em('influencer') } });

    // 5. orders -> commissions
    const tpl = await db.collection('orders').findOne();
    const prod = tpl.products[0];
    const mkOrder = async (user, extra = {}) => (await db.collection('orders').insertOne({ ...tpl, _id: undefined, idempotencyKey: undefined, statusHistory: [], stockRestored: false, discountCode: null, userId: user._id, products: [prod], subtotal: 50, totalAmount: 45, orderStatus: 'pending', paymentStatus: 'unpaid', paymentMethod: 'cod', stripePaymentIntentId: null, paymentId: null, createdAt: new Date(), updatedAt: new Date(), ...extra })).insertedId;
    const c1 = await u('cust1');
    const o1 = await mkOrder(c1);
    await req('POST', '/order/update-status', { orderId: String(o1), orderStatus: 'preparing' }, admin);
    ok(!(await db.collection('commissions').findOne({ order: o1 })), 'unpaid order: no commission yet');
    await req('POST', '/order/update-status', { orderId: String(o1), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    let com = await db.collection('commissions').findOne({ order: o1 });
    ok(com?.status === 'approved' && com.amount === 4.5 && com.rate === 10, 'COD delivered + paid -> approved 10% of 45 = ' + com?.amount);
    const { markOrderPaid } = require(BE + 'services/orderService');
    const o2 = await mkOrder(c1, { paymentMethod: 'card', totalAmount: 80 });
    await markOrderPaid(o2, { id: 'pi_test_' + T, status: 'succeeded', amount_received: 8000, currency: 'usd' });
    com = await db.collection('commissions').findOne({ order: o2 });
    ok(com?.status === 'pending' && com.amount === 8, 'card paid, not delivered -> pending 8');
    await req('POST', '/order/update-status', { orderId: String(o2), orderStatus: 'completed' }, admin);
    ok((await db.collection('commissions').findOne({ order: o2 })).status === 'approved', 'delivered -> approved');
    const o3 = await mkOrder(c1, { paymentMethod: 'card', totalAmount: 30 });
    await markOrderPaid(o3, { id: 'pi_test3_' + T, status: 'succeeded', amount_received: 3000, currency: 'usd' });
    await req('POST', '/order/update-status', { orderId: String(o3), orderStatus: 'cancelled' }, admin);
    com = await db.collection('commissions').findOne({ order: o3 });
    ok(com?.status === 'void' && /refunded/.test(com.voidReason), 'paid then cancelled -> void (' + com?.voidReason + ')');
    const c3 = await u('cust3');
    await db.collection('users').updateOne({ _id: c3._id }, { $set: { referredAt: new Date(Date.now() - 61 * 864e5) } });
    const o4 = await mkOrder(c3);
    await req('POST', '/order/update-status', { orderId: String(o4), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    ok(!(await db.collection('commissions').findOne({ order: o4 })), 'order after the 60-day window earns nothing');
    const o5 = await mkOrder(await u('cust2'));
    await req('POST', '/order/update-status', { orderId: String(o5), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    ok(!(await db.collection('commissions').findOne({ order: o5 })), 'non-referred customer earns nothing');
    await req('PATCH', `/partners/admin/partners/${pid}`, { commissionRate: 15 }, admin);
    const o6 = await mkOrder(c1, { totalAmount: 20 });
    await req('POST', '/order/update-status', { orderId: String(o6), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    com = await db.collection('commissions').findOne({ order: o6 });
    ok(com?.rate === 15 && com.amount === 3, 'partner rate override 15% -> 3');
    ok((await db.collection('commissions').findOne({ order: o1 })).rate === 10, 'earlier commission keeps its rate');
    const svc = require(BE + 'services/partners');
    await svc.syncOrder(o6);
    await svc.syncOrder(o6);
    ok((await db.collection('commissions').countDocuments({ order: o6 })) === 1, 'sync is idempotent');

    // 6. dashboard stats
    x = await req('GET', '/partners/me', null, A.c);
    const st = x.j.stats;
    ok(st.clicks === 2 && st.signups === 2 && st.orders === 3 && st.sales === 145 && st.commission.approved === 15.5 && st.commission.void === 1, 'stats: ' + JSON.stringify(st));
    ok(x.j.commissions.every((c) => !('customer' in c)) && x.j.commissions[0].order.startsWith('#'), 'partner sees order refs, no customer details');

    // 7. void + payout
    const list = (await req('GET', `/partners/admin/commissions?partner=${pid}&status=approved`, null, admin)).j;
    ok(list.total === 3, 'admin lists 3 approved');
    const toVoid = list.commissions.find((c) => c.amount === 3);
    x = await req('POST', `/partners/admin/commissions/${toVoid._id}/void`, { reason: 'Refunded by phone' }, admin);
    ok(x.j.commission.status === 'void', 'admin voids an approved commission');
    await req('PUT', '/partners/admin/program', { minPayout: 100 }, admin);
    x = await req('POST', `/partners/admin/partners/${pid}/payout`, { method: 'Bank transfer' }, admin);
    ok(x.s === 409 && /minimum/.test(x.j.message), 'below minimum payout blocked');
    await req('PUT', '/partners/admin/program', { minPayout: 10 }, admin);
    x = await req('POST', `/partners/admin/partners/${pid}/payout`, { method: 'Bank transfer', reference: 'TX-1' }, admin);
    ok(x.s === 201 && x.j.payout.amount === 12.5 && x.j.payout.commissions.length === 2, 'payout 12.5 for 2 commissions');
    x = await req('POST', `/partners/admin/partners/${pid}/payout`, {}, admin);
    ok(x.s === 409, 'nothing left to pay');
    const paidOne = list.commissions.find((c) => c.amount !== 3);
    x = await req('POST', `/partners/admin/commissions/${paidOne._id}/void`, {}, admin);
    ok(x.s === 409, 'paid commission cannot be voided');
    x = await req('GET', '/partners/me', null, A.c);
    ok(x.j.stats.commission.paid === 12.5 && x.j.payouts.length === 1 && x.j.payouts[0].reference === 'TX-1', 'partner sees payment history');

    // 8. suspend
    await req('POST', `/partners/admin/partners/${pid}/suspend`, { reason: 'Spam' }, admin);
    x = await req('POST', '/partners/click', { code }, '', { 'user-agent': 'UA-9' });
    ok(x.j.valid === false, 'suspended: link stops counting');
    await reg('cust4', code);
    ok(!(await u('cust4')).referredBy, 'suspended: code stops crediting signups');
    const o7 = await mkOrder(c1);
    await req('POST', '/order/update-status', { orderId: String(o7), orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    ok(!(await db.collection('commissions').findOne({ order: o7 })), 'suspended: no new commission');
    x = await req('GET', '/partners/me', null, A.c);
    ok(x.j.partner.status === 'suspended' && x.j.partner.rejectionReason === 'Spam' && x.j.stats, 'suspended partner still sees history + reason');

    // 9. access
    const tplA = await db.collection('admins').findOne({ role: 'manager' });
    const mid = (await db.collection('admins').insertOne({ ...tplA, _id: undefined, isRoot: false, email: `pt-mgr-${T}@x.com`, password: await bc.hash('Test@12345', 10) })).insertedId;
    const mgr = ck((await req('POST', '/admin/login', { email: `pt-mgr-${T}@x.com`, password: 'Test@12345' })).r);
    ok((await req('GET', '/partners/admin/partners', null, mgr)).s === 403, 'manager blocked from partner admin');
    ok((await req('GET', '/partners/admin/partners', null, A.c)).s === 401, 'customer blocked from partner admin');
    ok((await req('PUT', '/partners/admin/program', { commissionRate: 90 }, admin)).s === 400, 'rate above 50% rejected');

    // 10. reject + re-apply; closed program
    const R = await reg('rejectme');
    await req('POST', '/partners/apply', { name: 'Rej Ect', email: em('rejectme'), socials: [{ platform: 'youtube', url: 'https://youtube.com/@r', followers: 10 }] }, R.c);
    const rid = (await db.collection('partners').findOne({ email: em('rejectme') }))._id;
    await req('POST', `/partners/admin/partners/${rid}/reject`, { reason: 'Too few followers' }, admin);
    x = await req('GET', '/partners/me', null, R.c);
    ok(x.j.partner.status === 'rejected' && x.j.partner.rejectionReason === 'Too few followers', 'rejected applicant sees reason');
    x = await req('POST', '/partners/apply', { name: 'Rej Ect', email: em('rejectme'), socials: [{ platform: 'youtube', url: 'https://youtube.com/@r', followers: 5000 }] }, R.c);
    ok(x.s === 201 && x.j.partner.status === 'pending', 'rejected applicant can re-apply');
    await req('PUT', '/partners/admin/program', { enabled: false }, admin);
    const Z = await reg('closed');
    x = await req('POST', '/partners/apply', { name: 'Zed Closed', email: em('closed'), socials: [{ platform: 'x', url: 'https://x.com/z', followers: 1 }] }, Z.c);
    ok(x.s === 403, 'closed program refuses applications');
    await req('PUT', '/partners/admin/program', { enabled: true }, admin);

    // cleanup
    const users = await db.collection('users').find({ email: new RegExp(`-${T}@example\\.com$`) }).toArray();
    const uids = users.map((y) => y._id);
    const pids = (await db.collection('partners').find({ user: { $in: uids } }).toArray()).map((p) => p._id);
    await db.collection('commissions').deleteMany({ partner: { $in: pids } });
    await db.collection('payouts').deleteMany({ partner: { $in: pids } });
    await db.collection('partnerclicks').deleteMany({ partner: { $in: pids } });
    await db.collection('partners').deleteMany({ _id: { $in: pids } });
    await db.collection('orders').deleteMany({ userId: { $in: uids } });
    await db.collection('payments').deleteMany({ userId: { $in: uids } });
    await db.collection('notifications').deleteMany({ type: 'partner', name: { $in: ['Ayesha Khan', 'Rej Ect'] } });
    await db.collection('users').deleteMany({ _id: { $in: uids } });
    await db.collection('admins').deleteOne({ _id: mid });
    await req('PUT', '/partners/admin/program', { holdDays: 14, customerDiscount: 10, customerDiscountScope: 'first', minPayout: 10, commissionRate: 10, enabled: true }, admin); // leave the program at its defaults
    console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
    await m.disconnect();
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
