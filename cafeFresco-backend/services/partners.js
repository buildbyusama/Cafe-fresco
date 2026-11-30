// Influencer & social media partner program: applications, referral codes, click/signup attribution,
// commissions on referred orders and payouts.
//
// Rules (shown to partners on the shop and to admins on the dashboard):
// - A customer is credited to a partner when they sign up with the partner's code, or within `cookieDays`
//   of clicking the partner's link. Only new accounts; a partner can't refer their own account or email.
// - Orders the referred customer places within `windowDays` of signing up earn `rate`% of what the customer
//   paid (after discounts), once the order is paid. The rate is fixed when the order is paid.
// - pending (paid, not delivered) → approved (delivered) → paid (included in a payout).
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
    await c.save();
    return c;
}

// Pay every approved, unpaid commission of one partner in a single payout
async function createPayout(partnerId, adminId, { method = '', reference = '', note = '' } = {}) {
    const partner = await Partner.findById(partnerId).lean();
    if (!partner) throw new PartnerError('Partner not found', 404);
    const program = await getProgram();
    const due = await Commission.find({ partner: partnerId, status: 'approved', payout: null }).lean();
    const amount = round2(due.reduce((s, c) => s + c.amount, 0));
    if (!due.length) throw new PartnerError('Nothing to pay: this partner has no approved commission', 409);
    if (amount < program.minPayout) throw new PartnerError(`The approved balance (${amount}) is below the minimum payout (${program.minPayout})`, 409);
    const payout = await Payout.create({ partner: partnerId, amount, commissions: due.map((c) => c._id), method: String(method).slice(0, 60), reference: String(reference).slice(0, 120), note: String(note).slice(0, 300), paidBy: adminId });
    // only commissions still approved+unpaid are claimed (a parallel payout can't pay the same one twice)
    const res = await Commission.updateMany({ _id: { $in: due.map((c) => c._id) }, status: 'approved', payout: null }, { $set: { status: 'paid', payout: payout._id } });
    if (res.modifiedCount !== due.length) {
        const claimed = await Commission.find({ payout: payout._id }).lean();
        payout.commissions = claimed.map((c) => c._id);
        payout.amount = round2(claimed.reduce((s, c) => s + c.amount, 0));
        if (!claimed.length) {
            await Payout.deleteOne({ _id: payout._id });
            throw new PartnerError('These commissions were just paid by someone else', 409);
        }
        await payout.save();
    }
    return payout;
}

// ---------- figures ----------
async function partnerStats(partnerId) {
    const id = typeof partnerId === 'string' ? new (require('mongoose').Types.ObjectId)(partnerId) : partnerId;
    const [clicks, signups, byStatus] = await Promise.all([
        PartnerClick.countDocuments({ partner: id }),
        User.countDocuments({ referredBy: id }),
        Commission.aggregate([{ $match: { partner: id } }, { $group: { _id: '$status', n: { $sum: 1 }, sales: { $sum: '$orderTotal' }, amount: { $sum: '$amount' } } }]),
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
            approved: round2(s.approved?.amount || 0), // earned, not paid yet
            paid: round2(s.paid?.amount || 0),
            earned: round2((s.approved?.amount || 0) + (s.paid?.amount || 0)),
            void: s.void?.n || 0,
        },
        conversion: clicks ? Math.round((signups / clicks) * 1000) / 10 : 0,
    };
}

const shopUrl = () => (process.env.EMAIL_USER_URL || process.env.CLIENT_URL || '').replace(/\/+$/, '');

module.exports = { referralOffer, PartnerError, PLATFORMS, getProgram, updateProgram, apply, review, makeCode, recordClick, attachReferral, isValidCode, syncOrder, voidCommission, createPayout, partnerStats, shopUrl };
