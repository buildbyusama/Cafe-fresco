const mongoose = require('mongoose');

// Commission on one referred order. pending (paid, not delivered) → approved (delivered) → paid (in a payout); void = cancelled/refunded
const commissionSchema = new mongoose.Schema({
    partner: { type: mongoose.Schema.Types.ObjectId, ref: 'partner', required: true, index: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'order', required: true, unique: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'user', required: true },
    orderTotal: { type: Number, required: true }, // what the customer paid (after discounts)
    rate: { type: Number, required: true }, // % at the time the order was paid
    amount: { type: Number, required: true },
    status: { type: String, enum: ['pending', 'approved', 'paid', 'void'], default: 'pending', index: true },
    voidReason: { type: String, default: '' },
    approvedAt: { type: Date },
    availableAt: { type: Date }, // approvedAt + hold: from then on it can be requested / paid
    payout: { type: mongoose.Schema.Types.ObjectId, ref: 'payout', default: null }, // the request or payout holding it
}, { timestamps: true });

module.exports = mongoose.model('commission', commissionSchema);
