const mongoose = require('mongoose');

// Partner program settings (one document)
const partnerProgramSchema = new mongoose.Schema({
    key: { type: String, default: 'program', unique: true },
    enabled: { type: Boolean, default: true }, // accepting new applications
    commissionRate: { type: Number, min: 0, max: 50, default: 10 }, // %
    cookieDays: { type: Number, min: 1, max: 365, default: 30 }, // a click counts if the signup follows within this many days
    windowDays: { type: Number, min: 1, max: 3650, default: 60 }, // orders within this many days of signup earn commission
    minPayout: { type: Number, min: 0, default: 10 }, // smallest available balance a partner can request / an admin pays out
    holdDays: { type: Number, min: 0, max: 90, default: 14 }, // commission becomes payable this many days after delivery (refund window)
    customerDiscount: { type: Number, min: 0, max: 50, default: 10 }, // % off for customers who signed up with a partner (0 = off)
    customerDiscountScope: { type: String, enum: ['first', 'window'], default: 'first' }, // first order only, or every order within windowDays
}, { timestamps: true });

module.exports = mongoose.model('partnerProgram', partnerProgramSchema);
