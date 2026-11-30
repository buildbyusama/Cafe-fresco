// Customer feedback analysis for the dashboard (admin + manager): sentiment, complaint topics, problem dishes,
// weekly satisfaction report with suggested improvements, and complaint-spike checks.
const express = require('express');
const router = express.Router();
const Review = require('../models/review');
const { isAdmin, authorizeRoles } = require('../middleware/isAdmin');
const { isObjectId } = require('../utils/validation');
const feedback = require('../services/feedback');

const viewers = [isAdmin, authorizeRoles('admin', 'manager')];
const RANGES = ['7d', '30d', '90d'];

router.get('/summary', ...viewers, async (req, res) => {
    try {
        const range = RANGES.includes(req.query.range) ? req.query.range : '30d';
        res.json(await feedback.summary(range));
    } catch (err) {
        console.error('Feedback summary failed:', err);
        res.status(500).json({ message: 'Could not load feedback figures' });
    }
});

// ?week=0 this week so far, 1 last week (default), up to 12 weeks back
router.get('/report', ...viewers, async (req, res) => {
    try {
        const week = Math.min(12, Math.max(0, Number.isNaN(parseInt(req.query.week, 10)) ? 1 : parseInt(req.query.week, 10)));
        res.json(await feedback.weeklyReport(week));
    } catch (err) {
        console.error('Feedback report failed:', err);
        res.status(500).json({ message: 'Could not build the report' });
    }
});

// Reviews with their analysis; filters: sentiment, topic (complaint), product, range
router.get('/reviews', ...viewers, async (req, res) => {
    try {
        const q = {};
        if (['positive', 'neutral', 'negative'].includes(req.query.sentiment)) q['analysis.sentiment'] = req.query.sentiment;
        if (feedback.TOPICS.includes(req.query.topic)) q['analysis.complaints'] = req.query.topic;
        if (req.query.product) {
            if (!isObjectId(req.query.product)) return res.status(400).json({ message: 'Invalid product id' });
            q.product = req.query.product;
        }
        if (RANGES.includes(req.query.range)) q.createdAt = { $gte: feedback.rangeStart(req.query.range) };
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = 10;
        const [total, rows] = await Promise.all([
            Review.countDocuments(q),
            Review.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('product', 'title image').populate('user', 'name').lean(),
        ]);
        res.json({
            total,
            page,
            totalPages: Math.max(1, Math.ceil(total / limit)),
            reviews: rows.map((r) => ({
                _id: r._id,
                review: r.review,
                rating: r.rating,
                createdAt: r.createdAt,
                customer: (r.user?.name || 'Customer').split(/\s+/)[0],
                product: r.product ? { _id: r.product._id, title: r.product.title, image: r.product.image } : null,
                analysis: r.analysis || null,
            })),
        });
    } catch (err) {
        console.error('Feedback reviews failed:', err);
        res.status(500).json({ message: 'Could not load reviews' });
    }
});

// Analyse older reviews that have no analysis yet (one batch per call; the page repeats until done)
router.post('/analyze-pending', ...viewers, async (req, res) => {
    try {
        res.json(await feedback.analyzePending(20));
    } catch (err) {
        console.error('Feedback analyze failed:', err);
        res.status(500).json({ message: 'Could not analyse reviews' });
    }
});

// Re-read one review (e.g. after the AI was off when it came in)
router.post('/reviews/:id/reanalyze', ...viewers, async (req, res) => {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid review id' });
    const review = await Review.findById(req.params.id).lean();
    if (!review) return res.status(404).json({ message: 'Review not found' });
    const analysis = await feedback.analyzeReview(review);
    if (!analysis) return res.status(500).json({ message: 'Could not analyse the review' });
    res.json({ analysis });
});

module.exports = router;
