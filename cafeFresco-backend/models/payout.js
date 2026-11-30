const mongoose = require('mongoose');

// A partner's payout request, and the payment that settles it. Admin-recorded payouts are created as 'paid'.
// requested → paid | rejected | cancelled (by the partner)
const payoutSchema = new mongoose.Schema({
    partner: { type: mongoose.Schema.Types.ObjectId, ref: 'partner', required: true, index: true },
    status: { type: String, enum: ['requested', 'paid', 'rejected', 'cancelled'], default: 'paid', index: true },
    amount: { type: Number, required: true },
    commissions: [{ type: mongoose.Schema.Types.ObjectId, ref: 'commission' }],
    method: { type: String, maxlength: 60, default: '' }, // e.g. Bank transfer, JazzCash, EasyPaisa
    // where the money goes (snapshot at request time)
    details: {
        accountTitle: { type: String, default: '' },
        bankName: { type: String, default: '' },
        accountNumber: { type: String, default: '' },
        mobile: { type: String, default: '' },
    },
    reference: { type: String, maxlength: 120, default: '' }, // transaction id of the transfer
    note: { type: String, maxlength: 300, default: '' },
    rejectReason: { type: String, maxlength: 300, default: '' },
    requestedAt: { type: Date },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'admin' },
    paidAt: { type: Date },
}, { timestamps: true });

module.exports = mongoose.model('payout', payoutSchema);
