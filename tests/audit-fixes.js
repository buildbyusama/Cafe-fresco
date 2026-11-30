// Checks for the fixes in docs/LOGIC_BUG_AUDIT.md. LOCAL stack only (API :3000, shop :3001, local DB). Cleans up.
const { chromium } = require('playwright');
const BE = __dirname + '/../cafeFresco-backend/';
require(BE + 'node_modules/dotenv').config({ path: BE + '.env' });
const m = require(BE + 'node_modules/mongoose');
const A = 'http://localhost:3000';
const SHOP = 'http://localhost:3001';
const T = Date.now();
let fails = 0;
const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) fails++; };
const ck = (r) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const post = (p, b, c = '') => fetch(A + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify(b || {}) });
const get = async (p, c = '') => (await fetch(A + p, { headers: { cookie: c } })).json();
const ADDRESS = { fullName: 'Fix Tester', phone: '03001234567', city: 'Lahore', zip: '54000', line1: '1 Fix Road, DHA' };

(async () => {
    // #1: .env is local now, and the test helper refuses a remote database
    ok(/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(process.env.DB_URI), '#1 .env DB_URI is the local database');
    const { execSync } = require('child_process');
    let refused = false;
    try {
        execSync('node -e "require(\'./lib\').connect()"', { cwd: __dirname, env: { ...process.env, DB_URI: 'mongodb+srv://u:p@cluster.example.mongodb.net/x' }, stdio: 'pipe' });
    } catch (e) {
        refused = /only run against a local database/.test(String(e.stderr));
    }
    ok(refused, '#1 test helper refuses a remote DB_URI');

    await m.connect('mongodb://127.0.0.1:27017/cafefresco');
    const db = m.connection.db;
    const admin = ck(await post('/admin/login', { email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD }));
    const product = (await (await fetch(A + '/product/featured')).json())[0];

    // partner + referred customer + plain customer
    const pc = ck(await post('/user/register', { name: 'Fix Partner', email: `fix-p-${T}@example.com`, password: 'Test@12345' }));
    await post('/partners/apply', { name: 'Fix Partner', email: `fix-p-${T}@example.com`, socials: [{ platform: 'x', url: 'https://x.com/fix', followers: 10 }] }, pc);
    const pid = (await db.collection('partners').findOne({ email: `fix-p-${T}@example.com` }))._id;
    const code = (await (await post(`/partners/admin/partners/${pid}/approve`, {}, admin)).json()).partner.code;
    const rc = ck(await post('/user/register', { name: 'Fix Referred', email: `fix-r-${T}@example.com`, password: 'Test@12345', ref: code }));
    const nc = ck(await post('/user/register', { name: 'Fix Plain', email: `fix-n-${T}@example.com`, password: 'Test@12345' }));
    const refUser = await db.collection('users').findOne({ email: `fix-r-${T}@example.com` });
    const plainUser = await db.collection('users').findOne({ email: `fix-n-${T}@example.com` });

    // #4: a used code no longer blocks checkout
    const usedCode = `FIXU${String(T).slice(-6)}`;
    const used = (await db.collection('discountcodes').insertOne({ code: usedCode, discountPercentage: 5, expiryDate: new Date(Date.now() + 864e5), minPurchase: 0, maxUses: 5, usedCount: 2, isActive: true, autoApply: false, usedBy: [refUser._id, plainUser._id] })).insertedId;
    await post('/cart/add', { productId: product._id, quantity: 1 }, rc);
    let j = await (await post('/order/create', { shippingAddress: ADDRESS, paymentMethod: 'cod', discountCode: usedCode }, rc)).json();
    ok(j.order && j.order.referralCode === code && j.discountDropped?.code === usedCode, `#4 referred + used code → order placed with the partner discount (${j.order?.totalAmount}), code reported as dropped`);
    const refOrder = j.order;
    await post('/cart/add', { productId: product._id, quantity: 1 }, nc);
    j = await (await post('/order/create', { shippingAddress: ADDRESS, paymentMethod: 'cod', discountCode: usedCode }, nc)).json();
    ok(j.order && j.order.discountAmount === 0 && !j.order.discountCode && /already used/.test(j.discountDropped?.reason || ''), '#4 plain customer + used code → order placed at full price, reason given');
    const plainOrder = j.order;

    // #2: open orders include preparing / on the way
    const before = (await get('/api/dashboard', admin)).totalPendingOrders;
    await post('/order/update-status', { orderId: plainOrder._id, orderStatus: 'preparing' }, admin);
    const mid = (await get('/api/dashboard', admin)).totalPendingOrders;
    await post('/order/update-status', { orderId: plainOrder._id, orderStatus: 'on_the_way' }, admin);
    const after = (await get('/api/dashboard', admin)).totalPendingOrders;
    ok(before === mid && mid === after, `#2 open orders unchanged through Preparing / On the way (${before} → ${mid} → ${after})`);

    // #5: COD paid → payment record Completed
    await post('/order/update-status', { orderId: plainOrder._id, orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    const pay = await db.collection('payments').findOne({ orderId: new m.Types.ObjectId(plainOrder._id) });
    ok(pay?.paymentStatus === 'Completed', '#5 COD marked paid → payment record Completed');
    ok((await get('/api/dashboard', admin)).totalPendingOrders === before - 1, '#2 a delivered order leaves the open count');

    // #6: fallback wording
    const fb = require(BE + 'services/ai/fallback');
    const text = fb.answer([{ name: 'get_order_status', data: { orders: [{ shortId: 'ABC123', status: 'on_the_way', payment: 'unpaid', total: 10 }] } }]);
    ok(/is \*\*on the way\*\*/.test(text) && !/on_the_way/.test(text), '#6 fallback says "on the way"');

    // #7: order email text
    const mail = require('fs').readFileSync(BE + 'config/sendMail.js', 'utf8');
    ok(!/notify you when your order is shipped/.test(mail) && /\/track">My orders/.test(mail), '#7 email links to My orders instead of promising a shipping email');

    // #8: money in partner messages
    await post('/partners/admin/program', {}, admin);
    await fetch(A + '/partners/admin/program', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: admin }, body: JSON.stringify({ minPayout: 1000 }) });
    await post('/order/update-status', { orderId: refOrder._id, orderStatus: 'completed', paymentStatus: 'paid' }, admin);
    const r8 = await (await post('/partners/me/payouts', { method: 'bank', accountTitle: 'Fix Partner', bankName: 'HBL', accountNumber: 'PK00HABB0000001234567890' }, pc)).json();
    ok(/\$\d+\.\d\d\) is below the minimum payout \(\$1,000\.00\)/.test(r8.message), `#8 money formatted: "${r8.message}"`);
    await fetch(A + '/partners/admin/program', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: admin }, body: JSON.stringify({ minPayout: 10 }) });

    // #3 and #9 in the browser
    const b = await chromium.launch();
    // #3: a paid card order that is still pending shows step 1, not "Preparing"
    const ctx = await b.newContext();
    await ctx.addCookies(nc.split('; ').map((kv) => { const [name, ...v] = kv.split('='); return { name, value: v.join('='), domain: 'localhost', path: '/' }; }));
    const tpl = await db.collection('orders').findOne({ _id: new m.Types.ObjectId(plainOrder._id) });
    const paidPending = (await db.collection('orders').insertOne({ ...tpl, _id: undefined, idempotencyKey: undefined, statusHistory: [], paymentMethod: 'card', paymentStatus: 'paid', orderStatus: 'pending', paymentId: null, createdAt: new Date(), updatedAt: new Date() })).insertedId;
    const p = await ctx.newPage();
    await p.goto(`${SHOP}/track`);
    await p.waitForTimeout(4000);
    const art = p.locator(`[data-order="${paidPending}"]`);
    const current = await art.locator('.fx-track li[aria-current="step"]').innerText().catch(() => '');
    ok(/Placed/.test(current), `#3 paid card order still pending shows "Placed" as the current step (got "${current.trim()}")`);
    // #9: referred customer with an auto-apply code smaller than the partner discount: no code applied
    const auto = (await db.collection('discountcodes').insertOne({ code: `FIXA${String(T).slice(-6)}`, discountPercentage: 5, expiryDate: new Date(Date.now() + 864e5), minPurchase: 0, maxUses: 50, usedCount: 0, isActive: true, autoApply: true, usedBy: [] })).insertedId;
    const rc2 = ck(await post('/user/register', { name: 'Fix Referred Two', email: `fix-r2-${T}@example.com`, password: 'Test@12345', ref: code }));
    await post('/cart/add', { productId: product._id, quantity: 1 }, rc2);
    const ctx2 = await b.newContext();
    await ctx2.addCookies(rc2.split('; ').map((kv) => { const [name, ...v] = kv.split('='); return { name, value: v.join('='), domain: 'localhost', path: '/' }; }));
    const p2 = await ctx2.newPage();
    const toasts = [];
    await p2.exposeFunction('noop', () => {});
    await p2.goto(`${SHOP}/cart`);
    for (let i = 0; i < 8; i++) {
        toasts.push(...(await p2.locator('[role="status"]').allInnerTexts().catch(() => [])));
        await p2.waitForTimeout(500);
    }
    ok((await p2.getByTestId('referral-row').count()) === 1 && (await p2.getByTestId('cart-breakdown').count()) === 0 && !toasts.some((t) => /We applied/.test(t)), '#9 referred customer: partner discount shown, smaller auto code not applied, no "We applied" toast');
    // a plain customer still gets the auto code
    const ctx3 = await b.newContext();
    const nc2 = ck(await post('/user/register', { name: 'Fix Plain Two', email: `fix-n2-${T}@example.com`, password: 'Test@12345' }));
    await post('/cart/add', { productId: product._id, quantity: 1 }, nc2);
    await ctx3.addCookies(nc2.split('; ').map((kv) => { const [name, ...v] = kv.split('='); return { name, value: v.join('='), domain: 'localhost', path: '/' }; }));
    const p3 = await ctx3.newPage();
    await p3.goto(`${SHOP}/cart`);
    await p3.waitForTimeout(4500);
    ok((await p3.getByTestId('cart-breakdown').count()) === 1, '#9 non-referred customer still gets the auto-applied code');
    await b.close();

    // cleanup
    const uids = (await db.collection('users').find({ email: new RegExp(`^fix-.*-${T}@example\\.com$`) }).toArray()).map((u) => u._id);
    for (const o of await db.collection('orders').find({ userId: { $in: uids }, orderStatus: { $nin: ['cancelled', 'completed'] }, paymentMethod: 'cod' }).toArray()) await post('/order/update-status', { orderId: String(o._id), orderStatus: 'cancelled' }, admin);
    for (const c of ['commissions', 'payouts', 'partnerclicks']) await db.collection(c).deleteMany({ partner: pid });
    await db.collection('partners').deleteOne({ _id: pid });
    await db.collection('discountcodes').deleteMany({ _id: { $in: [used, auto] } });
    for (const c of ['payments', 'orders', 'carts']) await db.collection(c).deleteMany({ userId: { $in: uids } });
    await db.collection('notifications').deleteMany({ $or: [{ name: /^Fix / }, { message: /Fix (Partner|Referred|Plain)/ }] });
    await db.collection('users').deleteMany({ _id: { $in: uids } });
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    await m.disconnect();
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
