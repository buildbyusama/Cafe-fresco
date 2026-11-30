// Signup email code (OTP): rules via the API + the screens in a browser.
// LOCAL stack: API :3000 started with MAIL_DISABLED=true (codes are stored for tests, no email sent), shop :3001, local DB.
const { chromium } = require('playwright');
const BE = __dirname + '/../cafeFresco-backend/';
require(BE + 'node_modules/dotenv').config({ path: BE + '.env' });
const m = require(BE + 'node_modules/mongoose');
const A = 'http://localhost:3000';
const SHOP = 'http://localhost:3001';
const T = Date.now();
let fails = 0;
const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) fails++; };
const em = (n) => `otp-${n}-${T}@example.com`;
const post = async (p, b, cookie = '') => {
    const r = await fetch(A + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b || {}) });
    let j = {};
    try { j = await r.json(); } catch { /* empty */ }
    return { s: r.status, j, cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
};
const reg = (n, extra = {}) => post('/user/register', { name: 'Otp ' + n, email: em(n), password: 'Test@12345', ...extra });

(async () => {
    await m.connect('mongodb://127.0.0.1:27017/cafefresco');
    const db = m.connection.db;
    const P = db.collection('pendingsignups');
    const U = db.collection('users');
    const codeOf = async (n) => (await P.findOne({ email: em(n) }))?.devCode;

    // 1. step one sends a code, no account yet
    let x = await reg('a');
    ok(x.s === 202 && x.j.pending && x.j.email === em('a') && x.j.resendIn === 60 && !x.cookie.includes('userToken'), 'register → 202, code sent, not signed in');
    ok(!(await U.findOne({ email: em('a') })), 'no account before the code is verified');
    const pend = await P.findOne({ email: em('a') });
    ok(/^[a-f0-9]{64}$/.test(pend.codeHash) && pend.passwordHash.startsWith('$2') && !JSON.stringify(pend).includes('Test@12345'), 'code hashed, password hashed (never plain)');
    const code1 = await codeOf('a');
    ok(/^\d{6}$/.test(code1), 'code is 6 digits');
    x = await reg('a');
    ok(x.s === 202 && (await codeOf('a')) === code1, 'clicking Register again within 60 s keeps the same code');

    // 2. wrong codes, attempt limit
    x = await post('/user/register/verify', { email: em('a'), code: '12' });
    ok(x.s === 400 && x.j.fields?.code, 'short code rejected');
    const wrong = code1 === '000000' ? '111111' : '000000';
    x = await post('/user/register/verify', { email: em('a'), code: wrong });
    ok(x.s === 400 && /4 tries left/.test(x.j.message), 'wrong code → "4 tries left"');
    for (let i = 0; i < 4; i++) x = await post('/user/register/verify', { email: em('a'), code: wrong });
    ok(x.s === 429, '5th wrong code → locked');
    x = await post('/user/register/verify', { email: em('a'), code: code1 });
    ok(x.s === 429 && !(await U.findOne({ email: em('a') })), 'even the right code is refused after 5 wrong ones');

    // 3. resend: cooldown, new code, attempts reset
    x = await post('/user/register/resend', { email: em('a') });
    ok(x.s === 429 && x.j.resendIn > 0, 'resend within 60 s refused with a countdown');
    await P.updateOne({ email: em('a') }, { $set: { lastSentAt: new Date(Date.now() - 61000) } });
    x = await post('/user/register/resend', { email: em('a') });
    const code2 = await codeOf('a');
    ok(x.s === 200 && code2 !== code1 && (await P.findOne({ email: em('a') })).attempts === 0, 'resend after 60 s → new code, attempts reset');
    x = await post('/user/register/verify', { email: em('a'), code: code1 });
    ok(x.s === 400, 'old code no longer works');

    // 4. right code → account created and signed in
    x = await post('/user/register/verify', { email: em('a'), code: code2.slice(0, 3) + ' ' + code2.slice(3) });
    ok(x.s === 201 && x.cookie.includes('userToken'), 'right code (spaces ignored) → 201, signed in');
    ok(Boolean(await U.findOne({ email: em('a') })) && !(await P.findOne({ email: em('a') })), 'account created, pending signup removed');
    const me = await fetch(A + '/user/me', { headers: { cookie: x.cookie } });
    ok(me.status === 200 && (await me.json()).user?.email === em('a'), 'session works (/user/me)');
    const login = await post('/user/login', { email: em('a'), password: 'Test@12345' });
    ok(login.s === 200, 'can log in with the chosen password');
    x = await post('/user/register/verify', { email: em('a'), code: code2 });
    ok(x.s === 404 && x.j.restart, 'using the code again → expired / start over');
    x = await reg('a');
    ok(x.s === 409, 'registering the same email again → already exists, no code sent');

    // 5. expiry
    await reg('b');
    await P.updateOne({ email: em('b') }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    x = await post('/user/register/verify', { email: em('b'), code: await codeOf('b') });
    ok(x.s === 410 && !(await U.findOne({ email: em('b') })), 'expired code (10 min) refused');

    // 6. send limit: 5 per hour per email
    for (let i = 0; i < 5; i++) {
        await P.updateOne({ email: em('b') }, { $set: { lastSentAt: new Date(Date.now() - 61000) } });
        x = await post('/user/register/resend', { email: em('b') });
    }
    ok(x.s === 429 && /Too many codes/.test(x.j.message), '6th code within an hour refused');

    // 7. validation, unknown email
    ok((await post('/user/register', { name: 'X', email: 'bad', password: '1' })).s === 400, 'invalid form → 400, no code');
    x = await post('/user/register/resend', { email: em('nobody') });
    ok(x.s === 404 && x.j.restart, 'resend for an unknown email → start over');

    // 8. referral code carries through
    const pc = (await (async () => { await reg('partner'); return (await post('/user/register/verify', { email: em('partner'), code: await codeOf('partner') })).cookie; })());
    await post('/partners/apply', { name: 'Otp Partner', email: em('partner'), socials: [{ platform: 'x', url: 'https://x.com/otp', followers: 5 }] }, pc);
    const pid = (await db.collection('partners').findOne({ email: em('partner') }))._id;
    const admin = (await post('/admin/login', { email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD })).cookie;
    const pcode = (await post(`/partners/admin/partners/${pid}/approve`, {}, admin)).j.partner.code;
    await reg('fan', { ref: pcode });
    await post('/user/register/verify', { email: em('fan'), code: await codeOf('fan') });
    ok(String((await U.findOne({ email: em('fan') }))?.referredBy) === String(pid), 'partner code entered at step 1 is credited after verify');

    // 9. two verifies at the same time → one account
    await reg('race');
    const c = await codeOf('race');
    const both = await Promise.all([post('/user/register/verify', { email: em('race'), code: c }), post('/user/register/verify', { email: em('race'), code: c })]);
    ok(both.filter((r) => r.s === 201).length === 1 && (await U.countDocuments({ email: em('race') })) === 1, 'parallel verifies → exactly one account');

    // 10. production can't switch the code off
    const env = { ...process.env };
    process.env.SIGNUP_OTP = 'off';
    process.env.NODE_ENV = 'production';
    delete require.cache[require.resolve(BE + 'services/signupOtp')];
    const prodOn = require(BE + 'services/signupOtp').otpEnabled();
    process.env.NODE_ENV = 'development';
    process.env.VERCEL = '1';
    const vercelOn = require(BE + 'services/signupOtp').otpEnabled();
    Object.keys(process.env).forEach((k) => { if (!(k in env)) delete process.env[k]; });
    Object.assign(process.env, env);
    ok(prodOn && vercelOn, 'SIGNUP_OTP=off is ignored in production and on Vercel');

    // 11. browser: the code screen
    const b = await chromium.launch();
    const page = await b.newPage({ viewport: { width: 1280, height: 860 } });
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(`${SHOP}/signup`);
    await page.waitForTimeout(1500);
    await page.fill('#signup-name', 'Otp Browser');
    await page.fill('#signup-email', em('web'));
    await page.fill('#signup-password', 'Test@12345');
    await page.fill('#signup-confirm', 'Test@12345');
    await page.locator('button[type=submit]').click();
    await page.waitForTimeout(2500);
    ok((await page.getByTestId('otp-form').count()) === 1 && new RegExp(em('web').replace(/[.]/g, '\\.')).test(await page.innerText('body')), 'browser: "Check your email" screen with the address');
    ok(/Send a new code in \d+s/.test(await page.getByTestId('otp-resend').innerText()) && (await page.getByTestId('otp-resend').isDisabled()), 'browser: resend button counts down');
    await page.fill('#signup-code', '000001');
    await page.locator('button[type=submit]').click();
    await page.waitForTimeout(1500);
    ok(/isn't right/.test(await page.innerText('form')), 'browser: wrong code shows an error');
    await page.screenshot({ path: `${process.env.S || '.'}/otp-screen.png` });
    await page.fill('#signup-code', await codeOf('web'));
    await page.locator('button[type=submit]').click();
    await page.waitForTimeout(3500);
    ok(!/signup/.test(page.url()) && (await U.findOne({ email: em('web') })) && /Otp|OB/.test(await page.locator('nav').innerText()), 'browser: right code → signed in and redirected');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${SHOP}/signup`);
    ok(errs.length === 0, 'browser: no page errors ' + JSON.stringify(errs));
    await b.close();

    // cleanup
    const uids = (await U.find({ email: new RegExp(`^otp-.*-${T}@example\\.com$`) }).toArray()).map((u) => u._id);
    await P.deleteMany({ email: new RegExp(`^otp-.*-${T}@example\\.com$`) });
    for (const k of ['commissions', 'payouts', 'partnerclicks']) await db.collection(k).deleteMany({ partner: pid });
    await db.collection('partners').deleteOne({ _id: pid });
    await db.collection('carts').deleteMany({ userId: { $in: uids } });
    await db.collection('notifications').deleteMany({ name: 'Otp Partner' });
    await U.deleteMany({ _id: { $in: uids } });
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    await m.disconnect();
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
