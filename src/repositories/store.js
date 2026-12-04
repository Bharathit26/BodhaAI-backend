const mongoose = require('mongoose');
const { isMongoConnected } = require('../config/db');
const User = require('../models/User');
const Document = require('../models/Document');
const ProcessingJob = require('../models/ProcessingJob');
const QuizSession = require('../models/QuizSession');
const CodeReviewSession = require('../models/CodeReviewSession');
const Subscription = require('../models/Subscription');
const UsageTransaction = require('../models/UsageTransaction');

/**
 * Unified Data Repository with seamless MongoDB <-> In-Memory Fallback support.
 *
 * WHY THIS PATTERN:
 * - In local development and automated tests without a running MongoDB server,
 *   every endpoint, ownership check, atomic credit deduction, and idempotent ledger
 *   write still runs end-to-end against an in-memory store.
 * - When MongoDB is connected, identical methods execute real Mongoose queries and
 *   atomic conditional updates (`findOneAndUpdate` with `credits: { $gte: cost }`).
 */

function createMemoryCollections() {
  return {
    users: new Map(),
    documents: new Map(),
    jobs: new Map(),
    quizzes: new Map(),
    codeReviews: new Map(),
    subscriptions: new Map(),
    transactions: new Map(),
  };
}

const memory = createMemoryCollections();

function newId() {
  return new mongoose.Types.ObjectId().toString();
}

function clone(obj) {
  if (!obj) return null;
  return JSON.parse(JSON.stringify(obj));
}

function toSafeUser(userDoc) {
  if (!userDoc) return null;
  const obj = typeof userDoc.toJSON === 'function' ? userDoc.toJSON() : clone(userDoc);
  obj.id = String(obj._id || obj.id);
  delete obj.passwordHash;
  delete obj.emailVerificationTokenHash;
  delete obj.passwordResetTokenHash;
  delete obj.__v;
  return obj;
}

function normalizeRecord(doc) {
  if (!doc) return null;
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : clone(doc);
  obj.id = String(obj._id || obj.id);
  if (obj.userId) obj.userId = String(obj.userId);
  if (obj.documentId) obj.documentId = String(obj.documentId);
  if (obj.latestJobId) obj.latestJobId = String(obj.latestJobId);
  delete obj.__v;
  return obj;
}

function resetMemoryStore() {
  memory.users.clear();
  memory.documents.clear();
  memory.jobs.clear();
  memory.quizzes.clear();
  memory.codeReviews.clear();
  memory.subscriptions.clear();
  memory.transactions.clear();
}

/* ---------------------------------- USERS --------------------------------- */

async function createUser(data) {
  if (isMongoConnected()) {
    const created = await User.create(data);
    return toSafeUser(created);
  }

  const normalizedEmail = String(data.email).toLowerCase().trim();
  for (const existing of memory.users.values()) {
    if (existing.email === normalizedEmail && !existing.deletedAt) {
      const err = new Error('Duplicate email');
      err.code = 11000;
      throw err;
    }
  }

  const now = new Date();
  const id = newId();
  const record = {
    _id: id,
    id,
    name: String(data.name).trim(),
    email: normalizedEmail,
    passwordHash: data.passwordHash,
    role: data.role || 'student',
    plan: data.plan || 'free',
    credits: typeof data.credits === 'number' ? data.credits : 50,
    preferredProvider: data.preferredProvider || 'auto',
    emailVerified: Boolean(data.emailVerified),
    emailVerificationTokenHash: data.emailVerificationTokenHash || null,
    emailVerificationExpiresAt: data.emailVerificationExpiresAt || null,
    passwordResetTokenHash: data.passwordResetTokenHash || null,
    passwordResetExpiresAt: data.passwordResetExpiresAt || null,
    lastLoginAt: data.lastLoginAt || null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  memory.users.set(id, record);
  return toSafeUser(record);
}

async function findUserByEmail(email, { includeSecrets = false } = {}) {
  const normalized = String(email || '').toLowerCase().trim();
  if (isMongoConnected()) {
    const query = User.findOne({ email: normalized, deletedAt: null });
    if (includeSecrets) {
      query.select('+passwordHash +emailVerificationTokenHash +passwordResetTokenHash');
    }
    const doc = await query.exec();
    if (!doc) return null;
    if (includeSecrets) {
      const raw = doc.toObject();
      raw.id = String(raw._id);
      return raw;
    }
    return toSafeUser(doc);
  }

  for (const u of memory.users.values()) {
    if (u.email === normalized && !u.deletedAt) {
      return includeSecrets ? clone(u) : toSafeUser(u);
    }
  }
  return null;
}

async function findUserById(userId, { includeDeleted = false } = {}) {
  const id = String(userId || '');
  if (!id) return null;

  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const filter = includeDeleted ? { _id: id } : { _id: id, deletedAt: null };
    const doc = await User.findOne(filter).exec();
    return toSafeUser(doc);
  }

  const u = memory.users.get(id);
  if (!u) return null;
  if (!includeDeleted && u.deletedAt) return null;
  return toSafeUser(u);
}

async function updateUserById(userId, updates) {
  const id = String(userId);
  if (isMongoConnected()) {
    const doc = await User.findOneAndUpdate(
      { _id: id, deletedAt: null },
      { $set: updates },
      { new: true, runValidators: true }
    ).exec();
    return toSafeUser(doc);
  }

  const u = memory.users.get(id);
  if (!u || u.deletedAt) return null;
  Object.assign(u, updates, { updatedAt: new Date() });
  return toSafeUser(u);
}

async function findUserByVerificationTokenHash(tokenHash) {
  if (isMongoConnected()) {
    const doc = await User.findOne({
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: { $gt: new Date() },
      deletedAt: null,
    }).exec();
    return toSafeUser(doc);
  }

  const now = Date.now();
  for (const u of memory.users.values()) {
    if (
      !u.deletedAt &&
      u.emailVerificationTokenHash === tokenHash &&
      u.emailVerificationExpiresAt &&
      new Date(u.emailVerificationExpiresAt).getTime() > now
    ) {
      return toSafeUser(u);
    }
  }
  return null;
}

async function findUserByResetTokenHash(tokenHash) {
  if (isMongoConnected()) {
    const doc = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() },
      deletedAt: null,
    }).exec();
    return toSafeUser(doc);
  }

  const now = Date.now();
  for (const u of memory.users.values()) {
    if (
      !u.deletedAt &&
      u.passwordResetTokenHash === tokenHash &&
      u.passwordResetExpiresAt &&
      new Date(u.passwordResetExpiresAt).getTime() > now
    ) {
      return toSafeUser(u);
    }
  }
  return null;
}

/**
 * Atomically deducts `amount` credits ONLY IF `credits >= amount`.
 * Prevents concurrent race conditions (double-spending) in both MongoDB and memory.
 */
async function deductUserCreditsAtomic(userId, amount) {
  const id = String(userId);
  if (isMongoConnected()) {
    const updated = await User.findOneAndUpdate(
      { _id: id, deletedAt: null, credits: { $gte: amount } },
      { $inc: { credits: -amount } },
      { new: true }
    ).exec();
    return toSafeUser(updated);
  }

  const u = memory.users.get(id);
  if (!u || u.deletedAt || u.credits < amount) {
    return null;
  }
  u.credits -= amount;
  u.updatedAt = new Date();
  return toSafeUser(u);
}

async function incrementUserCredits(userId, amount, extraUpdates = {}) {
  const id = String(userId);
  if (isMongoConnected()) {
    const updateDoc = { $inc: { credits: amount } };
    if (Object.keys(extraUpdates).length > 0) {
      updateDoc.$set = extraUpdates;
    }
    const updated = await User.findOneAndUpdate(
      { _id: id, deletedAt: null },
      updateDoc,
      { new: true }
    ).exec();
    return toSafeUser(updated);
  }

  const u = memory.users.get(id);
  if (!u || u.deletedAt) return null;
  u.credits += amount;
  Object.assign(u, extraUpdates, { updatedAt: new Date() });
  return toSafeUser(u);
}

/* ---------------------------- USAGE TRANSACTIONS -------------------------- */

async function findTransactionByIdempotencyKey(idempotencyKey) {
  if (!idempotencyKey) return null;
  if (isMongoConnected()) {
    const doc = await UsageTransaction.findOne({ idempotencyKey }).exec();
    return normalizeRecord(doc);
  }
  for (const tx of memory.transactions.values()) {
    if (tx.idempotencyKey === idempotencyKey) return normalizeRecord(tx);
  }
  return null;
}

async function createTransaction(data) {
  if (isMongoConnected()) {
    const doc = await UsageTransaction.create(data);
    return normalizeRecord(doc);
  }
  if (data.idempotencyKey) {
    const existing = await findTransactionByIdempotencyKey(data.idempotencyKey);
    if (existing) {
      const err = new Error('Duplicate idempotencyKey');
      err.code = 11000;
      throw err;
    }
  }
  const id = newId();
  const now = new Date();
  const record = {
    _id: id,
    id,
    ...data,
    userId: String(data.userId),
    createdAt: now,
    updatedAt: now,
  };
  memory.transactions.set(id, record);
  return normalizeRecord(record);
}

async function listUserTransactions(userId, { page = 1, limit = 20 } = {}) {
  const uid = String(userId);
  const skip = (page - 1) * limit;

  if (isMongoConnected()) {
    const [items, total] = await Promise.all([
      UsageTransaction.find({ userId: uid })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      UsageTransaction.countDocuments({ userId: uid }),
    ]);
    return { items: items.map(normalizeRecord), total, page, limit };
  }

  const all = Array.from(memory.transactions.values())
    .filter((t) => String(t.userId) === uid)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  return {
    items: all.slice(skip, skip + limit).map(normalizeRecord),
    total: all.length,
    page,
    limit,
  };
}

/* -------------------------------- DOCUMENTS ------------------------------- */

async function createDocument(data) {
  if (isMongoConnected()) {
    const doc = await Document.create(data);
    return normalizeRecord(doc);
  }
  const id = newId();
  const now = new Date();
  const record = {
    _id: id,
    id,
    extractedText: '',
    editedText: null,
    pageCount: 1,
    wordCount: 0,
    extractionMethod: null,
    ocrNotice: null,
    errorMessage: null,
    latestJobId: null,
    ...data,
    userId: String(data.userId),
    createdAt: now,
    updatedAt: now,
  };
  memory.documents.set(id, record);
  return normalizeRecord(record);
}

async function findDocumentByIdForUser(docId, userId) {
  const id = String(docId || '');
  const uid = String(userId || '');
  if (!id || !uid) return null;

  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const doc = await Document.findOne({ _id: id, userId: uid }).exec();
    return normalizeRecord(doc);
  }

  const doc = memory.documents.get(id);
  if (!doc || String(doc.userId) !== uid) return null;
  return normalizeRecord(doc);
}

async function updateDocumentById(docId, updates) {
  const id = String(docId);
  if (isMongoConnected()) {
    const doc = await Document.findByIdAndUpdate(id, { $set: updates }, { new: true }).exec();
    return normalizeRecord(doc);
  }
  const doc = memory.documents.get(id);
  if (!doc) return null;
  Object.assign(doc, updates, { updatedAt: new Date() });
  return normalizeRecord(doc);
}

async function listDocumentsForUser(userId, { page = 1, limit = 20 } = {}) {
  const uid = String(userId);
  const skip = (page - 1) * limit;
  if (isMongoConnected()) {
    const [items, total] = await Promise.all([
      Document.find({ userId: uid }).sort({ createdAt: -1 }).skip(skip).limit(limit).exec(),
      Document.countDocuments({ userId: uid }),
    ]);
    return { items: items.map(normalizeRecord), total, page, limit };
  }

  const all = Array.from(memory.documents.values())
    .filter((d) => String(d.userId) === uid)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return {
    items: all.slice(skip, skip + limit).map(normalizeRecord),
    total: all.length,
    page,
    limit,
  };
}

async function deleteDocumentForUser(docId, userId) {
  const id = String(docId);
  const uid = String(userId);
  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const deleted = await Document.findOneAndDelete({ _id: id, userId: uid }).exec();
    return normalizeRecord(deleted);
  }
  const doc = memory.documents.get(id);
  if (!doc || String(doc.userId) !== uid) return null;
  memory.documents.delete(id);
  return normalizeRecord(doc);
}

/* ----------------------------- PROCESSING JOBS ---------------------------- */

async function createProcessingJob(data) {
  if (isMongoConnected()) {
    const doc = await ProcessingJob.create(data);
    return normalizeRecord(doc);
  }
  const id = newId();
  const now = new Date();
  const record = {
    _id: id,
    id,
    attempts: 0,
    creditsCharged: 1,
    creditsRefunded: false,
    errorCode: null,
    errorMessage: null,
    startedAt: null,
    completedAt: null,
    ...data,
    userId: String(data.userId),
    documentId: String(data.documentId),
    createdAt: now,
    updatedAt: now,
  };
  memory.jobs.set(id, record);
  return normalizeRecord(record);
}

async function findProcessingJobByIdForUser(jobId, userId) {
  const id = String(jobId || '');
  const uid = String(userId || '');
  if (!id || !uid) return null;

  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const doc = await ProcessingJob.findOne({ _id: id, userId: uid }).exec();
    return normalizeRecord(doc);
  }
  const job = memory.jobs.get(id);
  if (!job || String(job.userId) !== uid) return null;
  return normalizeRecord(job);
}

async function updateProcessingJobById(jobId, updates) {
  const id = String(jobId);
  if (isMongoConnected()) {
    const doc = await ProcessingJob.findByIdAndUpdate(id, { $set: updates }, { new: true }).exec();
    return normalizeRecord(doc);
  }
  const job = memory.jobs.get(id);
  if (!job) return null;
  Object.assign(job, updates, { updatedAt: new Date() });
  return normalizeRecord(job);
}

/* ------------------------------ QUIZ SESSIONS ----------------------------- */

async function createQuizSession(data) {
  if (isMongoConnected()) {
    const doc = await QuizSession.create(data);
    return normalizeRecord(doc);
  }
  const id = newId();
  const now = new Date();
  const record = {
    _id: id,
    id,
    submissions: [],
    bestScore: null,
    lastScore: null,
    ...data,
    userId: String(data.userId),
    documentId: data.documentId ? String(data.documentId) : null,
    createdAt: now,
    updatedAt: now,
  };
  memory.quizzes.set(id, record);
  return normalizeRecord(record);
}

async function findQuizSessionByIdForUser(quizId, userId) {
  const id = String(quizId || '');
  const uid = String(userId || '');
  if (!id || !uid) return null;

  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const doc = await QuizSession.findOne({ _id: id, userId: uid }).exec();
    return normalizeRecord(doc);
  }
  const quiz = memory.quizzes.get(id);
  if (!quiz || String(quiz.userId) !== uid) return null;
  return normalizeRecord(quiz);
}

async function updateQuizSessionByIdForUser(quizId, userId, updates) {
  const id = String(quizId);
  const uid = String(userId);
  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const doc = await QuizSession.findOneAndUpdate(
      { _id: id, userId: uid },
      updates,
      { new: true }
    ).exec();
    return normalizeRecord(doc);
  }

  const quiz = memory.quizzes.get(id);
  if (!quiz || String(quiz.userId) !== uid) return null;
  if (updates.$push && updates.$push.submissions) {
    quiz.submissions.push(updates.$push.submissions);
  }
  if (updates.$set) {
    Object.assign(quiz, updates.$set);
  } else if (!updates.$push) {
    Object.assign(quiz, updates);
  }
  quiz.updatedAt = new Date();
  return normalizeRecord(quiz);
}

async function listQuizSessionsForUser(userId) {
  const uid = String(userId);
  if (isMongoConnected()) {
    const docs = await QuizSession.find({ userId: uid }).sort({ createdAt: -1 }).exec();
    return docs.map(normalizeRecord);
  }
  return Array.from(memory.quizzes.values())
    .filter((q) => String(q.userId) === uid)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(normalizeRecord);
}

async function deleteQuizSessionForUser(quizId, userId) {
  const id = String(quizId);
  const uid = String(userId);
  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const deleted = await QuizSession.findOneAndDelete({ _id: id, userId: uid }).exec();
    return normalizeRecord(deleted);
  }
  const quiz = memory.quizzes.get(id);
  if (!quiz || String(quiz.userId) !== uid) return null;
  memory.quizzes.delete(id);
  return normalizeRecord(quiz);
}

/* --------------------------- CODE REVIEW SESSIONS ------------------------- */

async function createCodeReviewSession(data) {
  if (isMongoConnected()) {
    const doc = await CodeReviewSession.create(data);
    return normalizeRecord(doc);
  }
  const id = newId();
  const now = new Date();
  const record = {
    _id: id,
    id,
    ...data,
    userId: String(data.userId),
    createdAt: now,
    updatedAt: now,
  };
  memory.codeReviews.set(id, record);
  return normalizeRecord(record);
}

async function findCodeReviewByIdForUser(reviewId, userId) {
  const id = String(reviewId || '');
  const uid = String(userId || '');
  if (!id || !uid) return null;

  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const doc = await CodeReviewSession.findOne({ _id: id, userId: uid }).exec();
    return normalizeRecord(doc);
  }
  const review = memory.codeReviews.get(id);
  if (!review || String(review.userId) !== uid) return null;
  return normalizeRecord(review);
}

async function listCodeReviewsForUser(userId, { page = 1, limit = 20 } = {}) {
  const uid = String(userId);
  const skip = (page - 1) * limit;
  if (isMongoConnected()) {
    const [items, total] = await Promise.all([
      CodeReviewSession.find({ userId: uid }).sort({ createdAt: -1 }).skip(skip).limit(limit).exec(),
      CodeReviewSession.countDocuments({ userId: uid }),
    ]);
    return { items: items.map(normalizeRecord), total, page, limit };
  }
  const all = Array.from(memory.codeReviews.values())
    .filter((r) => String(r.userId) === uid)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return {
    items: all.slice(skip, skip + limit).map(normalizeRecord),
    total: all.length,
    page,
    limit,
  };
}

async function deleteCodeReviewForUser(reviewId, userId) {
  const id = String(reviewId);
  const uid = String(userId);
  if (isMongoConnected()) {
    if (!mongoose.isValidObjectId(id)) return null;
    const deleted = await CodeReviewSession.findOneAndDelete({ _id: id, userId: uid }).exec();
    return normalizeRecord(deleted);
  }
  const review = memory.codeReviews.get(id);
  if (!review || String(review.userId) !== uid) return null;
  memory.codeReviews.delete(id);
  return normalizeRecord(review);
}

/* ------------------------------ SUBSCRIPTIONS ----------------------------- */

async function findSubscriptionByUserId(userId) {
  const uid = String(userId);
  if (isMongoConnected()) {
    const doc = await Subscription.findOne({ userId: uid }).exec();
    return normalizeRecord(doc);
  }
  for (const sub of memory.subscriptions.values()) {
    if (String(sub.userId) === uid) return normalizeRecord(sub);
  }
  return null;
}

async function upsertSubscriptionForUser(userId, updates) {
  const uid = String(userId);
  if (isMongoConnected()) {
    const doc = await Subscription.findOneAndUpdate(
      { userId: uid },
      { $set: { ...updates, userId: uid } },
      { new: true, upsert: true }
    ).exec();
    return normalizeRecord(doc);
  }

  let existing = null;
  for (const sub of memory.subscriptions.values()) {
    if (String(sub.userId) === uid) {
      existing = sub;
      break;
    }
  }
  if (existing) {
    Object.assign(existing, updates, { updatedAt: new Date() });
    return normalizeRecord(existing);
  }

  const id = newId();
  const now = new Date();
  const record = {
    _id: id,
    id,
    userId: uid,
    plan: 'free',
    status: 'active',
    provider: 'internal',
    razorpayOrderId: null,
    razorpayPaymentId: null,
    razorpaySubscriptionId: null,
    currentPeriodStart: now,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    processedEventIds: [],
    ...updates,
    createdAt: now,
    updatedAt: now,
  };
  memory.subscriptions.set(id, record);
  return normalizeRecord(record);
}

module.exports = {
  newId,
  resetMemoryStore,
  // Users
  createUser,
  findUserByEmail,
  findUserById,
  updateUserById,
  findUserByVerificationTokenHash,
  findUserByResetTokenHash,
  deductUserCreditsAtomic,
  incrementUserCredits,
  // Transactions
  findTransactionByIdempotencyKey,
  createTransaction,
  listUserTransactions,
  // Documents
  createDocument,
  findDocumentByIdForUser,
  updateDocumentById,
  listDocumentsForUser,
  deleteDocumentForUser,
  // Jobs
  createProcessingJob,
  findProcessingJobByIdForUser,
  updateProcessingJobById,
  // Quizzes
  createQuizSession,
  findQuizSessionByIdForUser,
  updateQuizSessionByIdForUser,
  listQuizSessionsForUser,
  deleteQuizSessionForUser,
  // Code Reviews
  createCodeReviewSession,
  findCodeReviewByIdForUser,
  listCodeReviewsForUser,
  deleteCodeReviewForUser,
  // Subscriptions
  findSubscriptionByUserId,
  upsertSubscriptionForUser,
};
