// Influencer & social media partner program: applications, referral codes, click/signup attribution,
// commissions on referred orders and payouts.
//
// Rules (shown to partners on the shop and to admins on the dashboard):
// - A customer is credited to a partner when they sign up with the partner's code, or within `cookieDays`
//   of clicking the partner's link. Only new accounts; a partner can't refer their own account or email.
// - Orders the referred customer places within `windowDays` of signing up earn `rate`% of what the customer
//   paid (after discounts), once the order is paid. The rate is fixed when the order is paid.
// - pending (paid, not delivered) → approved (delivered: can be requested right away) →
//   requested by the partner (with bank / wallet details) → paid by an admin (or the request is rejected).
// - A cancelled order (including one cancelled after payment, i.e. refunded) voids its commission.
//   Admins can void an unpaid commission by hand (e.g. a refund made outside the system). Paid commissions are final.
// - Only approved partners earn. Suspending a partner stops new clicks, signups and commissions.
const crypto = require('crypto');
const Partner = require('../models/partner');
const PartnerClick = require('../models/partnerClick');
const Commission = require('../models/commission');
const Payout = require('../models/payout');
const Program = require('../models/partnerProgram');
const User = require('../models/user');
const Order = require('../models/order');
const { now } = require('./stats');

class PartnerError extends Error {
    constructor(message, status = 400, fields) {
        super(message);
        this.status = status;
        this.fields = fields;
    }
}

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
// money as the shop shows it (CURRENCY from the environment, e.g. usd → $12.50)
const money = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: (process.env.CURRENCY || 'usd').toUpperCase() }).format(Number(n) || 0);

// ---------- settings ----------
async function getProgram() {
    return (await Program.findOneAndUpdate({ key: 'program' }, { $setOnInsert: { key: 'program' } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean());
}

async function updateProgram(body) {
    const set = {};
    const num = (k, min, max) => {
        if (body[k] === undefined) return;
        const v = Number(body[k]);
        if (!Number.isFinite(v) || v < min || v > max) throw new PartnerError(`${k} must be between ${min} and ${max}`, 400, { [k]: `Between ${min} and ${max}` });
        set[k] = ['commissionRate', 'minPayout', 'customerDiscount'].includes(k) ? round2(v) : Math.round(v);
    };
    num('commissionRate', 0, 50);
    num('cookieDays', 1, 365);
    num('windowDays', 1, 3650);
    num('minPayout', 0, 100000);
    num('customerDiscount', 0, 50);
    if (body.customerDiscountScope !== undefined) {
        if (!['first', 'window'].includes(body.customerDiscountScope)) throw new PartnerError('Choose first order or every order', 400, { customerDiscountScope: 'Invalid' });
        set.customerDiscountScope = body.customerDiscountScope;
    }
    if (body.enabled !== undefined) set.enabled = Boolean(body.enabled);
    return Program.findOneAndUpdate({ key: 'program' }, { $set: set }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
}

// ---------- applications ----------
const PLATFORMS = ['instagram', 'tiktok', 'youtube', 'facebook', 'x', 'snapchat', 'other'];

function validateApplication(body) {
    const fields = {};
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const about = String(body.about || '').trim();
    if (name.length < 2 || name.length > 60) fields.name = 'Name must be 2–60 characters';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = 'Enter a valid email';
    if (about.length > 500) fields.about = 'At most 500 characters';
    const socials = (Array.isArray(body.socials) ? body.socials : []).slice(0, 6).map((s) => ({
        platform: String(s?.platform || '').toLowerCase(),
        url: String(s?.url || '').trim(),
        followers: Math.max(0, Math.round(Number(s?.followers) || 0)),
    }));
    if (!socials.length) fields.socials = 'Add at least one social media profile';
    socials.forEach((s, i) => {
        if (!PLATFORMS.includes(s.platform)) fields[`socials.${i}.platform`] = 'Choose a platform';
        if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(s.url) || s.url.length > 300) fields[`socials.${i}.url`] = 'Enter the full profile link (https://…)';
        if (s.followers > 1e10) fields[`socials.${i}.followers`] = 'Enter a real number';
    });
    if (Object.keys(fields).length) throw new PartnerError(Object.values(fields)[0], 400, fields);
    return { name, email, about, socials };
}

async function apply(userId, body) {
    const program = await getProgram();
    if (!program.enabled) throw new PartnerError('The partner program is not taking applications right now.', 403);
    const data = validateApplication(body);
    const existing = await Partner.findOne({ user: userId });
    if (existing && existing.status !== 'rejected') throw new PartnerError(existing.status === 'approved' ? 'You are already a partner.' : existing.status === 'suspended' ? 'Your partner account is suspended. Please contact us.' : 'Your application is already being reviewed.', 409);
    // a rejected applicant may apply again
    const partner = existing
        ? await Partner.findByIdAndUpdate(existing._id, { $set: { ...data, status: 'pending', rejectionReason: '', reviewedAt: null, reviewedBy: null } }, { new: true })
        : await Partner.create({ user: userId, ...data });
    await require('./alerts').alert({ type: 'partner', name: data.name, message: `${data.name} applied to the partner program`, link: `/admin/partners?id=${partner._id}`, key: `apply:${partner._id}`, windowMs: 60 * 1000 });
    return partner;
}

// Unique, readable code from the partner's name: "Ayesha Khan" → AYESHA27
async function makeCode(name) {
    const base = String(name).normalize('NFKD').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 8) || 'PARTNER';
    for (let i = 0; i < 20; i++) {
        const code = `${base}${crypto.randomInt(10, i < 10 ? 100 : 10000)}`;
        if (!(await Partner.exists({ code }))) return code;
    }
    return `${base}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function review(partnerId, action, adminId, { reason = '' } = {}) {
    const p = await Partner.findById(partnerId);
    if (!p) throw new PartnerError('Partner not found', 404);
    const allowed = { approve: ['pending', 'rejected', 'suspended'], reject: ['pending'], suspend: ['approved'] };
    if (!allowed[action]) throw new PartnerError('Unknown action');
    if (!allowed[action].includes(p.status)) throw new PartnerError(`A ${p.status} partner can't be ${action === 'approve' ? 'approved' : action + 'ed'}`, 409);
    const set = { reviewedBy: adminId, reviewedAt: new Date() };
    if (action === 'approve') Object.assign(set, { status: 'approved', rejectionReason: '', approvedAt: p.approvedAt || new Date(), code: p.code || (await makeCode(p.name)) });
    if (action === 'reject') Object.assign(set, { status: 'rejected', rejectionReason: String(reason).trim().slice(0, 300) });
    if (action === 'suspend') Object.assign(set, { status: 'suspended', rejectionReason: String(reason).trim().slice(0, 300) });
    const updated = await Partner.findByIdAndUpdate(p._id, { $set: set }, { new: true });
    notifyPartner(updated, action);
    return updated;
}

function notifyPartner(p, action) {
    if (process.env.MAIL_DISABLED === 'true' || !process.env.EMAIL) return;
    const shop = process.env.EMAIL_USER_URL || '';
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const body = {
        approve: [`You're in! Welcome to the Cafe Fresco partner program`, `<p>Hi ${esc(p.name)},</p><p>Your application was approved. Your code is <b>${esc(p.code)}</b> and your link is <a href="${shop}/?ref=${esc(p.code)}">${shop}/?ref=${esc(p.code)}</a>.</p><p>See your clicks, signups and earnings on your <a href="${shop}/partner/dashboard">partner dashboard</a>.</p>`],
        reject: ['Your Cafe Fresco partner application', `<p>Hi ${esc(p.name)},</p><p>Thanks for applying. We can't approve your application right now.${p.rejectionReason ? ` Reason: ${esc(p.rejectionReason)}` : ''}</p><p>You're welcome to apply again later.</p>`],
        suspend: ['Your Cafe Fresco partner account is paused', `<p>Hi ${esc(p.name)},</p><p>Your partner account has been paused, so your link and code stop earning for now.${p.rejectionReason ? ` Reason: ${esc(p.rejectionReason)}` : ''} Please contact us with any questions.</p>`],
    }[action];
    if (!body) return;
    require('../config/mailer').sendMail({ from: `"Cafe Fresco" <${process.env.EMAIL}>`, to: p.email, subject: body[0], html: body[1] }).catch((err) => console.error('Partner email failed:', err.message));
}

// ---------- tracking ----------
const visitorHash = (req) => crypto.createHash('sha256').update(`${req.ip}|${req.get('user-agent') || ''}|${process.env.SECRET_KEY || ''}`).digest('hex').slice(0, 32);

async function recordClick(code, req) {
    const partner = await Partner.findOne({ code: String(code || '').trim().toUpperCase(), status: 'approved' }).select('_id').lean();
    if (!partner) return { valid: false };
    try {
        await PartnerClick.create({ partner: partner._id, visitor: visitorHash(req), day: now().format('YYYY-MM-DD') });
    } catch (err) {
        if (err?.code !== 11000) throw err; // same visitor already counted today
    }
    return { valid: true };
}

// Called right after a new account is created. Never throws (signup must not fail because of a referral).
async function attachReferral(user, code) {
    try {
        const c = String(code || '').trim().toUpperCase();
        if (!c || !/^[A-Z0-9]{3,20}$/.test(c)) return null;
        const partner = await Partner.findOne({ code: c, status: 'approved' }).lean();
        if (!partner) return null;
        if (String(partner.user) === String(user._id) || partner.email === user.email) return null; // no self-referral
        await User.updateOne({ _id: user._id, referredBy: null }, { $set: { referredBy: partner._id, referredAt: new Date() } });
        return partner._id;
    } catch (err) {
        console.error('Referral attach failed:', err.message);
        return null;
    }
}

// An existing customer enters a partner's code in the cart (instead of at signup). Allowed only before their
// first order; links them to the partner from now on (commission window starts now) so the partner discount applies.
// Returns null when the code isn't a partner code (it may be a normal discount code); throws PartnerError when refused.
async function linkCustomer(userId, code) {
    const c = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{3,20}$/.test(c)) return null;
    const partner = await Partner.findOne({ code: c, status: 'approved' }).lean();
    if (!partner) return null;
    const user = await User.findById(userId).select('email referredBy').lean();
    if (!user) throw new PartnerError('Please log in again', 401);
    if (String(partner.user) === String(userId) || partner.email === user.email) throw new PartnerError("You can't use your own partner code", 400);
    if (user.referredBy && String(user.referredBy) !== String(partner._id)) throw new PartnerError("Your account already uses another partner's code", 409);
    if (!user.referredBy) {
        if (await Order.exists({ userId, orderStatus: { $ne: 'cancelled' } })) throw new PartnerError('Partner codes are for your first order only', 409);
        const linked = await User.updateOne({ _id: userId, referredBy: null }, { $set: { referredBy: partner._id, referredAt: new Date() } });
        if (!linked.modifiedCount) throw new PartnerError("Your account already uses another partner's code", 409);
    }
    return { partner, offer: await referralOffer(userId) };
}

const isValidCode = async (code) => Boolean(await Partner.exists({ code: String(code || '').trim().toUpperCase(), status: 'approved' }));

// ---------- customer discount ----------
// The automatic discount a referred customer gets right now, or null. Same rules as commission eligibility
// (approved partner, within windowDays of signup), plus "first order only" when the scope says so.
async function referralOffer(userId) {
    const customer = await User.findById(userId).select('referredBy referredAt').lean();
    if (!customer?.referredBy) return null;
    const [partner, program] = await Promise.all([Partner.findById(customer.referredBy).select('code status').lean(), getProgram()]);
    if (!partner || partner.status !== 'approved' || !(program.customerDiscount > 0)) return null;
    const endsAt = new Date(new Date(customer.referredAt).getTime() + program.windowDays * 864e5);
    if (endsAt < new Date()) return null;
    // an earlier order that wasn't cancelled uses up a first-order discount (abandoned card orders get cancelled)
    if (program.customerDiscountScope === 'first' && (await Order.exists({ userId, orderStatus: { $ne: 'cancelled' } }))) return null;
    return { code: partner.code, percent: program.customerDiscount, scope: program.customerDiscountScope, endsAt };
}

// ---------- commissions ----------
// Brings the order's commission in line with the order. Idempotent; call after any payment/status change. Never throws.
async function syncOrder(orderOrId) {
    try {
        const order = orderOrId?._id ? orderOrId : await Order.findById(orderOrId).lean();
        if (!order?.userId) return null;
        const existing = await Commission.findOne({ order: order._id });
        if (existing?.status === 'paid') return existing; // final

        if (order.orderStatus === 'cancelled') {
            if (existing && existing.status !== 'void') {
                existing.status = 'void';
                existing.voidReason = order.paymentStatus === 'paid' ? 'Order cancelled after payment (refunded)' : 'Order cancelled';
                await existing.save();
            }
            return existing;
        }
        if (order.paymentStatus !== 'paid') return existing;

        if (!existing) {
            const customer = await User.findById(order.userId).select('referredBy referredAt email').lean();
            if (!customer?.referredBy) return null;
            const partner = await Partner.findById(customer.referredBy).lean();
            if (!partner || partner.status !== 'approved' || String(partner.user) === String(order.userId)) return null;
            const program = await getProgram();
            const placed = new Date(order.createdAt || Date.now());
            if (placed - new Date(customer.referredAt) > program.windowDays * 864e5) return null; // outside the window
            const rate = partner.commissionRate ?? program.commissionRate;
            const total = round2(order.totalAmount);
            try {
                return await Commission.create({
                    partner: partner._id,
                    order: order._id,
                    customer: order.userId,
                    orderTotal: total,
                    rate,
                    amount: round2((total * rate) / 100),
                    status: order.orderStatus === 'completed' ? 'approved' : 'pending',
                    approvedAt: order.orderStatus === 'completed' ? new Date() : undefined,
                });
            } catch (err) {
                if (err?.code === 11000) return Commission.findOne({ order: order._id }); // a parallel call created it
                throw err;
            }
        }
        if (existing.status === 'pending' && order.orderStatus === 'completed') {
            existing.status = 'approved';
            existing.approvedAt = new Date();
            await existing.save();
        }
        return existing;
    } catch (err) {
        console.error('Commission sync failed:', err.message);
        return null;
    }
}

async function voidCommission(id, reason) {
    const c = await Commission.findById(id);
    if (!c) throw new PartnerError('Commission not found', 404);
    if (c.status === 'paid') throw new PartnerError('A paid commission is final', 409);
    if (c.status === 'void') return c;
    c.status = 'void';
    c.voidReason = String(reason || 'Voided by admin').trim().slice(0, 200);
    const inRequest = c.payout;
    c.payout = null;
    await c.save();
    // a voided commission leaves an open payout request (the request shrinks; an empty one is rejected)
    if (inRequest) {
        const reqDoc = await Payout.findOne({ _id: inRequest, status: 'requested' });
        if (reqDoc) {
            reqDoc.commissions = reqDoc.commissions.filter((x) => String(x) !== String(c._id));
            reqDoc.amount = round2(reqDoc.amount - c.amount);
            if (!reqDoc.commissions.length) Object.assign(reqDoc, { status: 'rejected', rejectReason: 'The commission in this request was voided', amount: 0 });
            await reqDoc.save();
        }
    }
    return c;
}

// ---------- payouts ----------
// delivered (approved) commission that isn't in a request or payout yet: the partner can withdraw it
const availableQuery = (partnerId) => ({ partner: partnerId, status: 'approved', payout: null });

const METHODS = { bank: 'Bank transfer', jazzcash: 'JazzCash', easypaisa: 'EasyPaisa' };
function validatePayoutDetails(body) {
    const fields = {};
    const method = String(body?.method || '');
    const clean = (v, n) => String(v || '').trim().slice(0, n);
    const d = { method, accountTitle: clean(body?.accountTitle, 60), bankName: '', accountNumber: '', mobile: '' };
    if (!METHODS[method]) fields.method = 'Choose how you want to be paid';
    if (d.accountTitle.length < 2) fields.accountTitle = 'Enter the account holder name';
    if (method === 'bank') {
        d.bankName = clean(body?.bankName, 60);
        d.accountNumber = clean(body?.accountNumber, 40).replace(/\s+/g, '').toUpperCase();
        if (d.bankName.length < 2) fields.bankName = 'Enter the bank name';
        if (!/^[A-Z0-9-]{6,34}$/.test(d.accountNumber)) fields.accountNumber = 'Enter the account number or IBAN (6–34 letters/digits)';
    } else if (METHODS[method]) {
        d.mobile = clean(body?.mobile, 20).replace(/[\s-]/g, '');
        if (!/^(\+92|0)3\d{9}$/.test(d.mobile)) fields.mobile = 'Enter the mobile account number, e.g. 03001234567';
    }
    if (Object.keys(fields).length) throw new PartnerError(Object.values(fields)[0], 400, fields);
    return d;
}

// Partner asks to be paid their available balance to the given account
async function requestPayout(userId, body) {
    const partner = await Partner.findOne({ user: userId });
    if (!partner || !['approved', 'suspended'].includes(partner.status)) throw new PartnerError('Only partners can request a payout', 403);
    const details = validatePayoutDetails(body);
    if (await Payout.exists({ partner: partner._id, status: 'requested' })) throw new PartnerError('You already have a payout request waiting. We will pay it soon.', 409);
    const program = await getProgram();
    const due = await Commission.find(availableQuery(partner._id)).lean();
    const amount = round2(due.reduce((n, c) => n + c.amount, 0));
    if (!due.length) throw new PartnerError('Nothing is available to withdraw yet', 409);
    if (amount < program.minPayout) throw new PartnerError(`Your available balance (${money(amount)}) is below the minimum payout (${money(program.minPayout)})`, 409);
    const reqDoc = await Payout.create({ partner: partner._id, status: 'requested', amount, commissions: due.map((c) => c._id), method: METHODS[details.method], details, requestedAt: new Date() });
    const res = await Commission.updateMany({ _id: { $in: due.map((c) => c._id) }, status: 'approved', payout: null }, { $set: { payout: reqDoc._id } });
    if (res.modifiedCount !== due.length) {
        const claimed = await Commission.find({ payout: reqDoc._id }).lean();
        if (!claimed.length) {
            await Payout.deleteOne({ _id: reqDoc._id });
            throw new PartnerError('Your balance just changed. Please try again.', 409);
        }
        reqDoc.commissions = claimed.map((c) => c._id);
        reqDoc.amount = round2(claimed.reduce((n, c) => n + c.amount, 0));
        await reqDoc.save();
    }
    if (body.save !== false) {
        partner.payoutDetails = details;
        await partner.save();
    }
    await require('./alerts').alert({ type: 'partner', name: partner.name, message: `${partner.name} requested a payout of ${money(reqDoc.amount)} (${reqDoc.method})`, link: '/admin/partners?tab=requests', key: `payout:${reqDoc._id}`, windowMs: 60 * 1000 });
    return reqDoc;
}

// release the commissions of a request that won't be paid
const release = (reqDoc) => Commission.updateMany({ payout: reqDoc._id, status: 'approved' }, { $set: { payout: null } });

async function cancelRequest(userId, requestId) {
    const partner = await Partner.findOne({ user: userId }).select('_id').lean();
    const reqDoc = partner && (await Payout.findOneAndUpdate({ _id: requestId, partner: partner._id, status: 'requested' }, { $set: { status: 'cancelled' } }, { new: true }));
    if (!reqDoc) throw new PartnerError('No open request to cancel', 404);
    await release(reqDoc);
    return reqDoc;
}

async function rejectRequest(requestId, adminId, reason) {
    const reqDoc = await Payout.findOneAndUpdate({ _id: requestId, status: 'requested' }, { $set: { status: 'rejected', rejectReason: String(reason || '').trim().slice(0, 300), paidBy: adminId } }, { new: true });
    if (!reqDoc) throw new PartnerError('This request is no longer open', 409);
    await release(reqDoc);
    mailPartner(reqDoc.partner, 'Your Cafe Fresco payout request', `<p>We couldn't process your payout request of ${money(reqDoc.amount)}.${reqDoc.rejectReason ? ` Reason: ${esc(reqDoc.rejectReason)}` : ''}</p><p>Your balance is available again on your partner dashboard.</p>`);
    return reqDoc;
}

// Admin sent the money for a request: mark it and its commissions paid
async function payRequest(requestId, adminId, { reference = '', note = '' } = {}) {
    if (String(reference).trim().length < 3) throw new PartnerError('Enter the transfer reference / transaction ID', 400, { reference: 'Required' });
    const reqDoc = await Payout.findOneAndUpdate(
        { _id: requestId, status: 'requested' },
        { $set: { status: 'paid', reference: String(reference).trim().slice(0, 120), note: String(note).slice(0, 300), paidBy: adminId, paidAt: new Date() } },
        { new: true }
    );
    if (!reqDoc) throw new PartnerError('This request is no longer open', 409);
    await Commission.updateMany({ payout: reqDoc._id, status: 'approved' }, { $set: { status: 'paid' } });
    const paid = await Commission.find({ payout: reqDoc._id, status: 'paid' }).select('amount').lean();
    reqDoc.commissions = paid.map((c) => c._id);
    reqDoc.amount = round2(paid.reduce((n, c) => n + c.amount, 0));
    await reqDoc.save();
    mailPartner(reqDoc.partner, 'You got paid by Cafe Fresco', `<p>We sent <b>${money(reqDoc.amount)}</b> by ${esc(reqDoc.method)}. Reference: <b>${esc(reqDoc.reference)}</b>.</p><p>It may take a little while to show in your account.</p>`);
    return reqDoc;
}

// Admin pays a partner's available balance without a request (uses their saved details if any)
async function createPayout(partnerId, adminId, { method = '', reference = '', note = '' } = {}) {
    const partner = await Partner.findById(partnerId).lean();
    if (!partner) throw new PartnerError('Partner not found', 404);
    if (await Payout.exists({ partner: partnerId, status: 'requested' })) throw new PartnerError('This partner has a payout request waiting: pay it from Payout requests', 409);
    const program = await getProgram();
    const due = await Commission.find(availableQuery(partnerId)).lean();
    const amount = round2(due.reduce((n, c) => n + c.amount, 0));
    if (!due.length) throw new PartnerError('Nothing to pay: no delivered commission waiting', 409);
    if (amount < program.minPayout) throw new PartnerError(`The available balance (${money(amount)}) is below the minimum payout (${money(program.minPayout)})`, 409);
    const d = partner.payoutDetails || {};
    const payout = await Payout.create({ partner: partnerId, status: 'paid', amount, commissions: due.map((c) => c._id), method: String(method || METHODS[d.method] || '').slice(0, 60), details: { accountTitle: d.accountTitle || '', bankName: d.bankName || '', accountNumber: d.accountNumber || '', mobile: d.mobile || '' }, reference: String(reference).slice(0, 120), note: String(note).slice(0, 300), paidBy: adminId, paidAt: new Date() });
    // only commissions still available are claimed (a parallel payout can't pay the same one twice)
    const res = await Commission.updateMany({ _id: { $in: due.map((c) => c._id) }, status: 'approved', payout: null }, { $set: { status: 'paid', payout: payout._id } });
    if (res.modifiedCount !== due.length) {
        const claimed = await Commission.find({ payout: payout._id }).lean();
        payout.commissions = claimed.map((c) => c._id);
        payout.amount = round2(claimed.reduce((n, c) => n + c.amount, 0));
        if (!claimed.length) {
            await Payout.deleteOne({ _id: payout._id });
            throw new PartnerError('These commissions were just paid by someone else', 409);
        }
        await payout.save();
    }
    return payout;
}

const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
async function mailPartner(partnerId, subject, html) {
    if (process.env.MAIL_DISABLED === 'true' || !process.env.EMAIL) return;
    const p = await Partner.findById(partnerId).select('email name').lean();
    if (!p) return;
    require('../config/mailer').sendMail({ from: `"Cafe Fresco" <${process.env.EMAIL}>`, to: p.email, subject, html: `<p>Hi ${esc(p.name)},</p>${html}` }).catch((err) => console.error('Partner email failed:', err.message));
}

// ---------- figures ----------
async function partnerStats(partnerId) {
    const id = typeof partnerId === 'string' ? new (require('mongoose').Types.ObjectId)(partnerId) : partnerId;
    const [clicks, signups, byStatus, available, requested] = await Promise.all([
        PartnerClick.countDocuments({ partner: id }),
        User.countDocuments({ referredBy: id }),
        Commission.aggregate([{ $match: { partner: id } }, { $group: { _id: '$status', n: { $sum: 1 }, sales: { $sum: '$orderTotal' }, amount: { $sum: '$amount' } } }]),
        Commission.aggregate([{ $match: availableQuery(id) }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
        Commission.aggregate([{ $match: { partner: id, status: 'approved', payout: { $ne: null } } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
    ]);
    const s = Object.fromEntries(byStatus.map((x) => [x._id, x]));
    const live = ['pending', 'approved', 'paid'];
    return {
        clicks,
        signups,
        orders: live.reduce((n, k) => n + (s[k]?.n || 0), 0),
        sales: round2(live.reduce((n, k) => n + (s[k]?.sales || 0), 0)),
        commission: {
            pending: round2(s.pending?.amount || 0),
            approved: round2(s.approved?.amount || 0), // earned (delivered), not paid yet: available + requested
            available: round2(available[0]?.amount || 0), // delivered, can be requested now
            requested: round2(requested[0]?.amount || 0), // in an open payout request
            paid: round2(s.paid?.amount || 0),
            earned: round2((s.approved?.amount || 0) + (s.paid?.amount || 0)),
            void: s.void?.n || 0,
        },
        conversion: clicks ? Math.round((signups / clicks) * 1000) / 10 : 0,
    };
}

const shopUrl = () => (process.env.EMAIL_USER_URL || process.env.CLIENT_URL || '').replace(/\/+$/, '');

module.exports = { linkCustomer, requestPayout, cancelRequest, rejectRequest, payRequest, validatePayoutDetails, availableQuery, METHODS, referralOffer, PartnerError, PLATFORMS, getProgram, updateProgram, apply, review, makeCode, recordClick, attachReferral, isValidCode, syncOrder, voidCommission, createPayout, partnerStats, shopUrl };
