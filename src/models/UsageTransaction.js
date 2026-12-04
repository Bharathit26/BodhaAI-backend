const mongoose = require('mongoose');

/**
 * Immutable credit ledger entry.
 * Every debit, refund, signup bonus, or subscription credit grant creates a row
 * so balances can be audited and webhook/refund operations remain idempotent.
 */
const usageTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['debit', 'refund', 'grant', 'subscription_grant', 'signup_bonus'],
      required: true,
    },
    action: {
      type: String,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    delta: {
      type: Number,
      required: true,
    },
    balanceAfter: {
      type: Number,
      required: true,
      min: 0,
    },
    referenceType: {
      type: String,
      default: null,
    },
    referenceId: {
      type: String,
      default: null,
    },
    idempotencyKey: {
      type: String,
      default: null,
      sparse: true,
      unique: true,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc, ret) => {
        ret.id = String(ret._id);
        ret.userId = String(ret.userId);
        delete ret.__v;
        return ret;
      },
    },
  }
);

usageTransactionSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models.UsageTransaction || mongoose.model('UsageTransaction', usageTransactionSchema);
