// Partner program API. Customers: apply, see their partner dashboard. Public: click tracking, code check.
// Admins (admin role only): review applications, settings, commissions and payouts.
const express = require('express');
const router = express.Router();
const Partner = require('../models/partner');
const Commission = require('../models/commission');
const Payout = require('../models/payout');
const User = require('../models/user');
const isLogged = require('../middleware/isLogged');
const { isAdmin, authorizeRoles } = require('../middleware/isAdmin');
const { isObjectId, escapeRegex } = require('../utils/validation');
const createLimiter = require('../middleware/loginLimiter').createLimiter || null;
const svc = require('../services/partners');

const admins = [isAdmin, authorizeRoles('admin')];
const fail = (res, err, what) => {
    if (err instanceof svc.PartnerError) return res.status(err.status).json({ message: err.message, ...(err.fields ? { fields: err.fields } : {}) });
    console.error(`${what} failed:`, err);
    return res.status(500).json({ message: `Could not ${what}` });
};
const limit = (max) => (createLimiter ? createLimiter({ windowMs: 60 * 60 * 1000, max, message: 'Too many requests, please try again later.' }) : (req, res, next) => next());
const publicPartner = (p) => ({ _id: p._id, name: p.name, email: p.email, socials: p.socials, about: p.about, status: p.status, code: p.code || null, rejectionReason: p.status === 'rejected' || p.status === 'suspended' ? p.rejectionReason : '', createdAt: p.createdAt, approvedAt: p.approvedAt });

// ---------- public ----------
router.get('/program', async (req, res) => {
    try {
        const p = await svc.getProgram();
        res.json({ enabled: p.enabled, commissionRate: p.commissionRate, cookieDays: p.cookieDays, windowDays: p.windowDays, minPayout: p.minPayout, customerDiscount: p.customerDiscount, customerDiscountScope: p.customerDiscountScope });
    } catch (err) {
        fail(res, err, 'load the program');
    }
});

// The shop calls this once when someone arrives with ?ref=CODE
router.post('/click', limit(120), async (req, res) => {
    try {
        res.json(await svc.recordClick(req.body.code, req));
    } catch (err) {
        fail(res, err, 'record the click');
    }
});

router.get('/check/:code', limit(120), async (req, res) => {
    try {
        res.json({ valid: await svc.isValidCode(req.params.code) });
    } catch (err) {
        fail(res, err, 'check the code');
    }
});

// ---------- the logged-in customer / partner ----------
// The referred customer's automatic discount for the cart and checkout (null when none applies)
router.get('/my-offer', isLogged, async (req, res) => {
    try {
        res.json({ offer: await svc.referralOffer(req.user.userId) });
    } catch (err) {
        fail(res, err, 'load your discount');
    }
});

router.post('/apply', isLogged, limit(10), async (req, res) => {
    try {
        const p = await svc.apply(req.user.userId, req.body);
        res.status(201).json({ message: "Thanks! We'll review your application and email you.", partner: publicPartner(p) });
    } catch (err) {
        fail(res, err, 'send the application');
    }
});

// Application status, and the full dashboard once approved
router.get('/me', isLogged, async (req, res) => {
    try {
        const p = await Partner.findOne({ user: req.user.userId }).lean();
        if (!p) return res.json({ partner: null });
        const out = { partner: publicPartner(p) };
        if (p.status === 'approved' || p.status === 'suspended') {
            const program = await svc.getProgram();
            const [stats, commissions, payouts] = await Promise.all([
                svc.partnerStats(p._id),
                Commission.find({ partner: p._id }).sort({ createdAt: -1 }).limit(50).populate('order', 'orderStatus createdAt').lean(),
                Payout.find({ partner: p._id }).sort({ paidAt: -1 }).limit(50).lean(),
            ]);
            Object.assign(out, {
                link: `${svc.shopUrl()}/?ref=${p.code}`,
                rate: p.commissionRate ?? program.commissionRate,
                program: { cookieDays: program.cookieDays, windowDays: program.windowDays, minPayout: program.minPayout, customerDiscount: program.customerDiscount, customerDiscountScope: program.customerDiscountScope },
                stats,
                // no customer names or emails: order reference, amounts and status only
                commissions: commissions.map((c) => ({ _id: c._id, order: `#${String(c.order?._id || c.order).slice(-6).toUpperCase()}`, orderStatus: c.order?.orderStatus || null, orderTotal: c.orderTotal, rate: c.rate, amount: c.amount, status: c.status, voidReason: c.voidReason, createdAt: c.createdAt })),
                payouts: payouts.map((x) => ({ _id: x._id, amount: x.amount, method: x.method, reference: x.reference, note: x.note, count: x.commissions.length, paidAt: x.paidAt })),
            });
        }
        res.json(out);
    } catch (err) {
        fail(res, err, 'load your partner account');
    }
});

// ---------- admin ----------
router.get('/admin/overview', ...admins, async (req, res) => {
    try {
        const [counts, program, totals, due] = await Promise.all([
            Partner.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
            svc.getProgram(),
            Commission.aggregate([{ $match: { status: { $ne: 'void' } } }, { $group: { _id: '$status', sales: { $sum: '$orderTotal' }, amount: { $sum: '$amount' }, n: { $sum: 1 } } }]),
            Commission.aggregate([{ $match: { status: 'approved' } }, { $group: { _id: '$partner', amount: { $sum: '$amount' }, n: { $sum: 1 } } }]),
        ]);
        const t = Object.fromEntries(totals.map((x) => [x._id, x]));
        res.json({
            partners: Object.fromEntries(['pending', 'approved', 'rejected', 'suspended'].map((k) => [k, counts.find((c) => c._id === k)?.n || 0])),
            program,
            sales: Math.round(totals.reduce((s, x) => s + x.sales, 0) * 100) / 100,
            orders: totals.reduce((s, x) => s + x.n, 0),
            commission: { pending: t.pending?.amount || 0, approved: t.approved?.amount || 0, paid: t.paid?.amount || 0 },
            readyToPay: due.filter((d) => d.amount >= program.minPayout).length,
        });
    } catch (err) {
        fail(res, err, 'load the overview');
    }
});

router.get('/admin/partners', ...admins, async (req, res) => {
    try {
        const q = {};
        if (['pending', 'approved', 'rejected', 'suspended'].includes(req.query.status)) q.status = req.query.status;
        if (req.query.q) {
            const rx = new RegExp(escapeRegex(String(req.query.q).slice(0, 60)), 'i');
            q.$or = [{ name: rx }, { email: rx }, { code: rx }];
        }
        const rows = await Partner.find(q).sort({ status: 1, createdAt: -1 }).limit(200).lean();
        const ids = rows.map((p) => p._id);
        const [signups, earned] = await Promise.all([
            User.aggregate([{ $match: { referredBy: { $in: ids } } }, { $group: { _id: '$referredBy', n: { $sum: 1 } } }]),
            Commission.aggregate([{ $match: { partner: { $in: ids }, status: { $ne: 'void' } } }, { $group: { _id: '$partner', sales: { $sum: '$orderTotal' }, amount: { $sum: '$amount' }, due: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, '$amount', 0] } } } }]),
        ]);
        const map = (arr) => new Map(arr.map((x) => [String(x._id), x]));
        const s = map(signups), e = map(earned);
        res.json(rows.map((p) => ({
            ...publicPartner(p),
            rejectionReason: p.rejectionReason,
            commissionRate: p.commissionRate,
            followers: p.socials.reduce((n, x) => n + (x.followers || 0), 0),
            signups: s.get(String(p._id))?.n || 0,
            sales: Math.round((e.get(String(p._id))?.sales || 0) * 100) / 100,
            earned: Math.round((e.get(String(p._id))?.amount || 0) * 100) / 100,
            due: Math.round((e.get(String(p._id))?.due || 0) * 100) / 100,
        })));
    } catch (err) {
        fail(res, err, 'load partners');
    }
});

router.get('/admin/partners/:id', ...admins, async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
        const p = await Partner.findById(req.params.id).lean();
        if (!p) return res.status(404).json({ message: 'Partner not found' });
        const program = await svc.getProgram();
        const [stats, payouts] = await Promise.all([svc.partnerStats(p._id), Payout.find({ partner: p._id }).sort({ paidAt: -1 }).limit(50).lean()]);
        res.json({ partner: { ...publicPartner(p), rejectionReason: p.rejectionReason, commissionRate: p.commissionRate }, link: p.code ? `${svc.shopUrl()}/?ref=${p.code}` : null, rate: p.commissionRate ?? program.commissionRate, stats, payouts });
    } catch (err) {
        fail(res, err, 'load the partner');
    }
});

// approve | reject | suspend
router.post('/admin/partners/:id/:action(approve|reject|suspend)', ...admins, async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
        const p = await svc.review(req.params.id, req.params.action, req.admin.userId, { reason: req.body?.reason });
        res.json({ message: `Partner ${p.status}`, partner: publicPartner(p) });
    } catch (err) {
        fail(res, err, 'update the partner');
    }
});

// Per-partner commission rate (null = program default)
router.patch('/admin/partners/:id', ...admins, async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
        const raw = req.body.commissionRate;
        const rate = raw === null || raw === '' ? null : Number(raw);
        if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 50)) return res.status(400).json({ message: 'Rate must be 0–50%', fields: { commissionRate: '0–50' } });
        const p = await Partner.findByIdAndUpdate(req.params.id, { $set: { commissionRate: rate === null ? null : Math.round(rate * 100) / 100 } }, { new: true });
        if (!p) return res.status(404).json({ message: 'Partner not found' });
        res.json({ message: 'Rate saved. It applies to orders paid from now on.', commissionRate: p.commissionRate });
    } catch (err) {
        fail(res, err, 'save the rate');
    }
});

router.get('/admin/commissions', ...admins, async (req, res) => {
    try {
        const q = {};
        if (['pending', 'approved', 'paid', 'void'].includes(req.query.status)) q.status = req.query.status;
        if (req.query.partner && isObjectId(req.query.partner)) q.partner = req.query.partner;
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const lim = 15;
        const [total, rows] = await Promise.all([
            Commission.countDocuments(q),
            Commission.find(q).sort({ createdAt: -1 }).skip((page - 1) * lim).limit(lim).populate('partner', 'name code').populate('customer', 'name').populate('order', 'orderStatus paymentStatus createdAt').lean(),
        ]);
        res.json({ total, page, totalPages: Math.max(1, Math.ceil(total / lim)), commissions: rows });
    } catch (err) {
        fail(res, err, 'load commissions');
    }
});

router.post('/admin/commissions/:id/void', ...admins, async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
        res.json({ message: 'Commission voided', commission: await svc.voidCommission(req.params.id, req.body?.reason) });
    } catch (err) {
        fail(res, err, 'void the commission');
    }
});

router.get('/admin/payouts', ...admins, async (req, res) => {
    try {
        res.json(await Payout.find(req.query.partner && isObjectId(req.query.partner) ? { partner: req.query.partner } : {}).sort({ paidAt: -1 }).limit(100).populate('partner', 'name code').lean());
    } catch (err) {
        fail(res, err, 'load payouts');
    }
});

router.post('/admin/partners/:id/payout', ...admins, async (req, res) => {
    try {
        if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
        const payout = await svc.createPayout(req.params.id, req.admin.userId, req.body || {});
        res.status(201).json({ message: "Payout recorded. The partner can see it on their dashboard.", payout });
    } catch (err) {
        fail(res, err, 'record the payout');
    }
});

router.put('/admin/program', ...admins, async (req, res) => {
    try {
        res.json({ message: 'Program settings saved', program: await svc.updateProgram(req.body || {}) });
    } catch (err) {
        fail(res, err, 'save the settings');
    }
});

module.exports = router;
