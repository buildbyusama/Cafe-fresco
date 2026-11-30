const mongoose = require('mongoose');

// One row per visitor per partner per day (repeat clicks the same day count once)
const partnerClickSchema = new mongoose.Schema({
    partner: { type: mongoose.Schema.Types.ObjectId, ref: 'partner', required: true },
    visitor: { type: String, required: true }, // hash of IP + browser, never the raw values
    day: { type: String, required: true }, // YYYY-MM-DD
    at: { type: Date, default: Date.now },
});
partnerClickSchema.index({ partner: 1, visitor: 1, day: 1 }, { unique: true });

module.exports = mongoose.model('partnerClick', partnerClickSchema);
