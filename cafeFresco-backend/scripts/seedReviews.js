// Sample reviews for the Customer Feedback page: ~6 weeks of mixed feedback, plus a complaint spike on one dish
// in the last 7 days (to show the owner alert). Each review is analysed as it is saved.
//   node scripts/seedReviews.js            add the samples (local database only)
//   node scripts/seedReviews.js --clear    remove the samples again
//   add --allow-remote to run against a non-local database (e.g. Atlas)
require('dotenv').config();
const mongoose = require('mongoose');

const POSITIVE = [
    'Absolutely delicious, fresh and full of flavour. Will order again!',
    'Great value for money and the portion was generous.',
    'Arrived hot and on time, the rider was very polite.',
    'Best dish on the menu, perfectly cooked and tasty.',
    'Lovely taste, fresh ingredients, highly recommend.',
    'Quick delivery and the food was amazing.',
    'Really tasty and well packed, nothing spilled.',
];
const NEUTRAL = ['It was okay, nothing special but fine for the price.', 'Decent taste but a bit pricey for the portion.', 'Good food, delivery was a little slow though.'];
const NEGATIVE = [
    'Food arrived cold and the delivery took over an hour.',
    'Too salty and the sauce was bland. Disappointed.',
    'Overpriced for such a small portion.',
    'The rider was rude and the order was missing an item.',
    'Undercooked chicken, not acceptable.',
    'Soggy fries and stale bread, poor quality.',
];
const SPIKE = ['Way too salty this time, could not finish it.', 'Tasted burnt and dry, really disappointing.', 'Cold and greasy when it arrived, worst one yet.', 'Bland and overcooked, not like before.', 'Found a hair in it. Disgusting.'];
const ALL = [...POSITIVE, ...NEUTRAL, ...NEGATIVE, ...SPIKE];

(async () => {
    const uri = process.env.DB_URI || '';
    if (!/127\.0\.0\.1|localhost/.test(uri) && !process.argv.includes('--allow-remote')) {
        console.error('DB_URI is not a local database. Add --allow-remote to seed it anyway.');
        process.exit(1);
    }
    await mongoose.connect(uri);
    const Review = require('../models/review');
    const Product = require('../models/product');
    const User = require('../models/user');
    const { analyzeReview } = require('../services/feedback');
    const { recalcProductRating } = require('../routes/review');

    if (process.argv.includes('--clear')) {
        const gone = await Review.find({ review: { $in: ALL } }).select('product').lean();
        await Review.deleteMany({ _id: { $in: gone.map((r) => r._id) } });
        for (const id of new Set(gone.map((r) => String(r.product)))) await recalcProductRating(id);
        console.log(`Removed ${gone.length} sample reviews.`);
        return mongoose.disconnect();
    }

    // real menu dishes only (visible, with a picture; skips leftovers from automated tests)
    const products = await Product.find({ isActive: { $ne: false }, image: { $regex: /^(https:\/\/res\.cloudinary|\/images\/product\/)/ }, title: { $not: /^(qa|e2e|test)/i } }).select('title').sort({ createdAt: 1 }).limit(12).lean();
    const users = await User.find().select('_id').limit(60).lean();
    if (products.length < 4 || users.length < 10) throw new Error('Need at least 4 products and 10 users');
    const spikeDish = products[0];
    const used = new Set((await Review.find().select('user product').lean()).map((r) => `${r.user}:${r.product}`));
    const pickUser = (productId) => users.find((u) => !used.has(`${u._id}:${productId}`));
    const day = 864e5;
    const plan = [];
    // 6 weeks of background feedback: mostly positive, some neutral and negative
    for (let i = 0; i < 48; i++) {
        const roll = i % 8;
        const [pool, rating] = roll < 5 ? [POSITIVE, 4 + (i % 2)] : roll < 6 ? [NEUTRAL, 3] : [NEGATIVE, 1 + (i % 2)];
        plan.push({ product: products[1 + (i % (products.length - 1))], text: pool[i % pool.length], rating, at: new Date(Date.now() - (2 + ((i * 7) % 40)) * day) });
    }
    // the spike dish: fine before, then a burst of complaints in the last 7 days
    for (let i = 0; i < 3; i++) plan.push({ product: spikeDish, text: POSITIVE[i], rating: 5, at: new Date(Date.now() - (12 + i * 6) * day) });
    for (let i = 0; i < SPIKE.length; i++) plan.push({ product: spikeDish, text: SPIKE[i], rating: 1 + (i % 2), at: new Date(Date.now() - (1 + i) * day) });

    let added = 0;
    for (const p of plan.sort((a, b) => a.at - b.at)) {
        const user = pickUser(p.product._id);
        if (!user) continue;
        used.add(`${user._id}:${p.product._id}`);
        const r = await Review.create({ user: user._id, product: p.product._id, rating: p.rating, review: p.text, createdAt: p.at, updatedAt: p.at });
        await analyzeReview(r.toObject(), { dish: p.product.title });
        added++;
    }
    for (const p of products) await recalcProductRating(p._id);
    console.log(`Added ${added} sample reviews. Spike dish: ${spikeDish.title}`);
    await mongoose.disconnect();
})().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
