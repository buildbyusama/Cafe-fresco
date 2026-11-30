const mongoose = require('mongoose');

// Influencer / creator in the partner program. One per customer account.
const partnerSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'user', required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    email: { type: String, required: true, trim: true, lowercase: true },
    socials: [{
        platform: { type: String, enum: ['instagram', 'tiktok', 'youtube', 'facebook', 'x', 'snapchat', 'other'], required: true },
        url: { type: String, required: true, maxlength: 300 },
        followers: { type: Number, min: 0, default: 0 },
    }],
    about: { type: String, maxlength: 500, default: '' },
    status: { type: String, enum: ['pending', 'approved', 'rejected', 'suspended'], default: 'pending', index: true },
    code: { type: String, unique: true, sparse: true, uppercase: true }, // set on approval
    commissionRate: { type: Number, min: 0, max: 50, default: null }, // % override; null = program default
    rejectionReason: { type: String, maxlength: 300, default: '' },
    // where the partner wants to be paid (saved from their last payout request)
    payoutDetails: {
        method: { type: String, enum: ['bank', 'jazzcash', 'easypaisa'] },
        accountTitle: { type: String, maxlength: 60 },
        bankName: { type: String, maxlength: 60 },
        accountNumber: { type: String, maxlength: 34 }, // account number or IBAN
        mobile: { type: String, maxlength: 15 }, // JazzCash / EasyPaisa number
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'admin' },
    reviewedAt: { type: Date },
    approvedAt: { type: Date },
}, { timestamps: true });

module.exports = mongoose.model('partner', partnerSchema);
