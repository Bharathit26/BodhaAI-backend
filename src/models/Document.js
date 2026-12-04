const mongoose = require('mongoose');

/**
 * Document metadata & extracted text model.
 * SECURITY / ARCHITECTURE: Raw file binaries (PDF/images) are NEVER stored in MongoDB;
 * they live in object storage (R2/S3) or local disk and are referenced via `storageKey`.
 */
const documentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    originalName: {
      type: String,
      required: true,
      trim: true,
    },
    mimeType: {
      type: String,
      required: true,
    },
    fileExtension: {
      type: String,
      required: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 1,
    },
    storageProvider: {
      type: String,
      enum: ['local', 'r2'],
      default: 'local',
    },
    storageKey: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'failed'],
      default: 'pending',
      index: true,
    },
    extractedText: {
      type: String,
      default: '',
    },
    editedText: {
      type: String,
      default: null,
    },
    pageCount: {
      type: Number,
      default: 1,
    },
    wordCount: {
      type: Number,
      default: 0,
    },
    extractionMethod: {
      type: String,
      default: null,
    },
    ocrNotice: {
      type: String,
      default: null,
    },
    errorMessage: {
      type: String,
      default: null,
    },
    latestJobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProcessingJob',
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
        if (ret.latestJobId) ret.latestJobId = String(ret.latestJobId);
        delete ret.__v;
        return ret;
      },
    },
  }
);

documentSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models.Document || mongoose.model('Document', documentSchema);
