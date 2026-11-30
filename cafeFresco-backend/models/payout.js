const mongoose = require('mongoose');

// Money sent to a partner for approved commissions
const payoutSchema = new mongoose.Schema({
    partner: { type: mongoose.Schema.Types.ObjectId, ref: 'partner', required: true, index: true },
    amount: { type: Number, required: true },
    commissions: [{ type: mongoose.Schema.Types.ObjectId, ref: 'commission' }],
    method: { type: String, maxlength: 60, default: '' }, // e.g. bank transfer, JazzCash, EasyPaisa
    reference: { type: String, maxlength: 120, default: '' },
    note: { type: String, maxlength: 300, default: '' },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'admin' },
    paidAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('payout', payoutSchema);
