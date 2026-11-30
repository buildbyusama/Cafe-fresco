const mongoose = require('mongoose');

// A signup waiting for its email code. The account is created only after the code is verified.
// Removed automatically an hour after the last change (TTL index on updatedAt).
const pendingSignupSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true },
    passwordHash: { type: String, required: true }, // bcrypt; the plain password is never stored
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
    ref: { type: String, default: '' }, // partner code, attached when the account is created
    codeHash: { type: String, required: true }, // sha256 of the 6-digit code
    expiresAt: { type: Date, required: true }, // code valid until
    attempts: { type: Number, default: 0 }, // wrong guesses for the current code
    lastSentAt: { type: Date, required: true },
    sends: [{ type: Date }], // send times in the last hour (resend limit)
    devCode: { type: String, select: false }, // local tests only (never set in production)
}, { timestamps: true });

pendingSignupSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 60 * 60 });

module.exports = mongoose.model('pendingSignup', pendingSignupSchema);
