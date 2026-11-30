// One-time repair: cash-on-delivery orders marked paid before the fix kept a "Pending" payment record.
//   node scripts/fixCodPayments.js                 dry run (local database)
//   node scripts/fixCodPayments.js --apply         fix them
//   add --allow-remote to run against a non-local database (e.g. Atlas)
require('dotenv').config();
const mongoose = require('mongoose');

(async () => {
    const uri = process.env.DB_URI || '';
    if (!/127\.0\.0\.1|localhost/.test(uri) && !process.argv.includes('--allow-remote')) {
        console.error('DB_URI is not a local database. Add --allow-remote to run it anyway.');
        process.exit(1);
    }
    await mongoose.connect(uri);
    const Order = require('../models/order');
    const Payment = require('../models/payment');
    const paid = await Order.find({ paymentMethod: 'cod', paymentStatus: 'paid', paymentId: { $ne: null } }).select('paymentId').lean();
    const stale = await Payment.find({ _id: { $in: paid.map((o) => o.paymentId) }, paymentStatus: 'Pending' }).select('_id').lean();
    if (process.argv.includes('--apply')) {
        const r = await Payment.updateMany({ _id: { $in: stale.map((p) => p._id) }, paymentStatus: 'Pending' }, { $set: { paymentStatus: 'Completed' } });
        console.log(`Fixed ${r.modifiedCount} of ${stale.length} COD payment record(s).`);
    } else {
        console.log(`${stale.length} paid COD order(s) still have a Pending payment record (dry run; add --apply).`);
    }
    await mongoose.disconnect();
})().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
