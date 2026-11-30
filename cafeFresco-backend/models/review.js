const mongoose = require('mongoose');

const reviewSchema = mongoose.Schema({

    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'user',
        required: true
    },
    product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'product',
        required: true
    },

    review: {
        type: String,
        trim: true,
        minlength: 3,
        maxlength: 1000,
    },

    rating: {
        type: Number,
        required: true,
        min: 1,
        max: 5,
    },

    // AI (or rule-based) reading of the review, for the Customer Feedback page
    analysis: {
        sentiment: { type: String, enum: ['positive', 'neutral', 'negative'] },
        score: { type: Number, min: -1, max: 1 }, // -1 very negative … +1 very positive
        topics: [{ type: String }], // what the review talks about
        complaints: [{ type: String }], // topics the customer is unhappy about
        summary: { type: String, maxlength: 160 },
        by: { type: String, enum: ['ai', 'rules'] },
        at: { type: Date },
    },

}, { timestamps: true })

// One review per customer per product (rule C6)
reviewSchema.index({ user: 1, product: 1 }, { unique: true });
reviewSchema.index({ createdAt: -1 });
reviewSchema.index({ product: 1, createdAt: -1 });

module.exports = mongoose.model('review', reviewSchema);
