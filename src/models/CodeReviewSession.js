const mongoose = require('mongoose');

const codeIssueSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    severity: { type: String, enum: ['critical', 'high', 'medium', 'low', 'info'], default: 'medium' },
    category: { type: String, enum: ['bug', 'security', 'performance', 'maintainability', 'style'], default: 'maintainability' },
    title: { type: String, required: true },
    lineRange: { type: String, default: '1' },
    description: { type: String, required: true },
    suggestion: { type: String, default: '' },
  },
  { _id: false }
);

const codeReviewSessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      default: 'Code Review',
      trim: true,
    },
    language: {
      type: String,
      required: true,
      trim: true,
    },
    codeSnippet: {
      type: String,
      default: '',
    },
    originalCode: {
      type: String,
      default: '',
    },
    focusArea: {
      type: String,
      default: 'all',
    },
    focus: {
      type: String,
      default: 'all',
    },
    isScreenshotOnly: {
      type: Boolean,
      default: false,
    },
    screenshotStorageProvider: {
      type: String,
      default: null,
    },
    screenshotStorageKey: {
      type: String,
      default: null,
    },
    summary: {
      type: String,
      default: '',
    },
    overallScore: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    complexity: {
      type: mongoose.Schema.Types.Mixed,
      default: { time: 'N/A', space: 'N/A', notes: '' },
    },
    complexityNotes: {
      type: mongoose.Schema.Types.Mixed,
      default: { time: 'N/A', space: 'N/A', notes: '' },
    },
    issues: {
      type: [codeIssueSchema],
      default: [],
    },
    findings: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    refactoredCode: {
      type: String,
      default: '',
    },
    improvedCode: {
      type: String,
      default: '',
    },
    positiveHighlights: {
      type: [String],
      default: [],
    },
    strengths: {
      type: [String],
      default: [],
    },
    provider: {
      type: String,
      default: 'demo',
    },
    model: {
      type: String,
      default: 'demo',
    },
    logicInspector: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    creditsCharged: {
      type: Number,
      default: 2,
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

codeReviewSessionSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models.CodeReviewSession || mongoose.model('CodeReviewSession', codeReviewSessionSchema);
