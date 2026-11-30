// Email code (OTP) for new customer signups: send, resend, verify. The account is created only after verify.
const crypto = require('crypto');
const PendingSignup = require('../models/pendingSignup');

const CODE_TTL_MS = 10 * 60 * 1000; // code valid 10 minutes
const MAX_ATTEMPTS = 5; // wrong guesses per code
const RESEND_AFTER_MS = 60 * 1000; // wait between sends
const MAX_SENDS_PER_HOUR = 5;

class OtpError extends Error {
    constructor(message, status = 400, extra = {}) {
        super(message);
        this.status = status;
        Object.assign(this, extra);
    }
}

const hash = (code) => crypto.createHash('sha256').update(`${code}|${process.env.SECRET_KEY || ''}`).digest('hex');
const newCode = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0');
const isProduction = () => process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
// Local test servers can skip the code step (old test suites sign up directly). Never in production.
const otpEnabled = () => isProduction() || process.env.SIGNUP_OTP !== 'off';
const mailOff = () => !isProduction() && process.env.MAIL_DISABLED === 'true';

async function sendCodeEmail(to, name, code) {
    if (mailOff()) return;
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    await require('../config/mailer').sendMail({
        from: `"Cafe Fresco" <${process.env.EMAIL}>`,
        to,
        subject: `${code} is your Cafe Fresco verification code`,
        html: `<p>Hi ${esc(name.split(' ')[0])},</p>
               <p>Use this code to finish creating your Cafe Fresco account:</p>
               <p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>
               <p>It expires in 10 minutes. If you didn't try to sign up, you can ignore this email.</p>`,
    });
}

// Store (or replace) the pending signup with a fresh code and email it. `data` is already validated.
async function start({ email, name, passwordHash, phone, address, ref }) {
    const now = Date.now();
    const existing = await PendingSignup.findOne({ email });
    if (existing && now - existing.lastSentAt.getTime() < RESEND_AFTER_MS) {
        // a second click on Register: keep the code already sent
        return { resendIn: Math.ceil((RESEND_AFTER_MS - (now - existing.lastSentAt.getTime())) / 1000), reused: true };
    }
    const sends = (existing?.sends || []).filter((t) => now - t.getTime() < 60 * 60 * 1000);
    if (sends.length >= MAX_SENDS_PER_HOUR) throw new OtpError('Too many codes sent to this email. Please try again in an hour.', 429);
    const code = newCode();
    const doc = {
        email, name, passwordHash, phone: phone || '', address: address || '', ref: ref || '',
        codeHash: hash(code), expiresAt: new Date(now + CODE_TTL_MS), attempts: 0, lastSentAt: new Date(now), sends: [...sends, new Date(now)],
        ...(mailOff() ? { devCode: code } : { devCode: undefined }),
    };
    await PendingSignup.findOneAndUpdate({ email }, { $set: doc }, { upsert: true, new: true, setDefaultsOnInsert: true });
    try {
        await sendCodeEmail(email, name, code);
    } catch (err) {
        console.error('Signup code email failed:', err.message);
        throw new OtpError("We couldn't send the code to this email. Check the address and try again.", 502);
    }
    return { resendIn: RESEND_AFTER_MS / 1000 };
}

// New code for a pending signup (same details)
async function resend(email) {
    const p = await PendingSignup.findOne({ email });
    if (!p) throw new OtpError('Your signup has expired. Please fill in the form again.', 404, { restart: true });
    const wait = RESEND_AFTER_MS - (Date.now() - p.lastSentAt.getTime());
    if (wait > 0) throw new OtpError(`Please wait ${Math.ceil(wait / 1000)} seconds before asking for a new code.`, 429, { resendIn: Math.ceil(wait / 1000) });
    return start({ email: p.email, name: p.name, passwordHash: p.passwordHash, phone: p.phone, address: p.address, ref: p.ref });
}

// Check the code. Returns the pending signup (removed) when it matches.
async function verify(email, code) {
    const clean = String(code || '').replace(/\D/g, '');
    if (clean.length !== 6) throw new OtpError('Enter the 6-digit code from the email.', 400, { fields: { code: 'Enter the 6-digit code' } });
    // count the attempt atomically, so parallel guesses can't exceed the limit
    const p = await PendingSignup.findOneAndUpdate({ email, attempts: { $lt: MAX_ATTEMPTS } }, { $inc: { attempts: 1 } }, { new: true });
    if (!p) {
        if (await PendingSignup.exists({ email })) throw new OtpError('Too many wrong codes. Ask for a new code.', 429, { fields: { code: 'Ask for a new code' } });
        throw new OtpError('Your signup has expired. Please fill in the form again.', 404, { restart: true });
    }
    if (p.expiresAt < new Date()) throw new OtpError('This code has expired. Ask for a new code.', 410, { fields: { code: 'Code expired' } });
    const a = Buffer.from(hash(clean));
    const b = Buffer.from(p.codeHash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        const left = MAX_ATTEMPTS - p.attempts;
        throw new OtpError(left > 0 ? `That code isn't right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Ask for a new code.', left > 0 ? 400 : 429, { fields: { code: 'Wrong code' } });
    }
    // claim it once: a second parallel verify finds nothing
    const claimed = await PendingSignup.findOneAndDelete({ _id: p._id, codeHash: p.codeHash });
    if (!claimed) throw new OtpError('This code was already used. Please sign in.', 409);
    return claimed;
}

module.exports = { OtpError, otpEnabled, start, resend, verify, CODE_TTL_MS, MAX_ATTEMPTS, RESEND_AFTER_MS, MAX_SENDS_PER_HOUR };
