const mongoose = require('mongoose');

const quizQuestionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    type: { type: String, enum: ['mcq', 'true_false', 'short_answer'], required: true },
    question: { type: String, required: true },
    options: { type: [String], default: [] },
    correctAnswer: { type: String, required: true },
    explanation: { type: String, default: '' },
    topicTag: { type: String, default: 'General' },
  },
  { _id: false }
);

const quizSubmissionSchema = new mongoose.Schema(
  {
    submittedAt: { type: Date, default: Date.now },
    answers: { type: mongoose.Schema.Types.Mixed, default: {} },
    score: { type: Number, required: true },
    totalQuestions: { type: Number, required: true },
    percentage: { type: Number, required: true },
    results: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { _id: false }
);

const quizSessionSchema = new mongoose.Schema(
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
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    topic: {
      type: String,
      default: '',
      trim: true,
    },
    difficulty: {
      type: String,
      enum: ['easy', 'medium', 'hard'],
      default: 'medium',
    },
    questionType: {
      type: String,
      enum: ['mcq', 'true_false', 'short_answer', 'mixed'],
      default: 'mcq',
    },
    sourceTextPreview: {
      type: String,
      default: '',
    },
    questions: {
      type: [quizQuestionSchema],
      default: [],
    },
    submissions: {
      type: [quizSubmissionSchema],
      default: [],
    },
    bestScore: {
      type: Number,
      default: null,
    },
    lastScore: {
      type: Number,
      default: null,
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
        if (ret.documentId) ret.documentId = String(ret.documentId);
        delete ret.__v;
        return ret;
      },
    },
  }
);

quizSessionSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models.QuizSession || mongoose.model('QuizSession', quizSessionSchema);
