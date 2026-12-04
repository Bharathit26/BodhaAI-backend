const mongoose = require('mongoose');

const processingJobSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['document_extract'],
      default: 'document_extract',
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'failed'],
      default: 'pending',
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    creditsCharged: {
      type: Number,
      default: 1,
    },
    creditsRefunded: {
      type: Boolean,
      default: false,
    },
    errorCode: {
      type: String,
      default: null,
    },
    errorMessage: {
      type: String,
      default: null,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc, ret) => {
        ret.id = String(ret._id);
        ret.userId = String(ret.userId);
        ret.documentId = String(ret.documentId);
        delete ret.__v;
        return ret;
      },
    },
  }
);

module.exports = mongoose.models.ProcessingJob || mongoose.model('ProcessingJob', processingJobSchema);
