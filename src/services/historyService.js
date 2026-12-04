const AppError = require('../utils/AppError');
const store = require('../repositories/store');
const storageService = require('./storage');

/**
 * Unified User History Service across Documents, Quizzes, and Code Reviews.
 * Strictly scopes all queries and deletes to `userId` so users cannot enumerate
 * or delete other users' records.
 */

function toHistoryEntry(moduleType, record) {
  if (moduleType === 'document') {
    return {
      id: record.id,
      module: 'document',
      title: record.originalName,
      subtitle: `${record.fileExtension.toUpperCase()} • ${record.status}`,
      status: record.status,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      metadata: {
        fileExtension: record.fileExtension,
        pageCount: record.pageCount,
        wordCount: record.wordCount,
      },
    };
  }

  if (moduleType === 'quiz') {
    return {
      id: record.id,
      module: 'quiz',
      title: record.title,
      subtitle: `${record.difficulty} • ${record.questions?.length || 0} questions`,
      status: record.lastScore !== null ? 'completed' : 'generated',
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      metadata: {
        topic: record.topic,
        difficulty: record.difficulty,
        bestScore: record.bestScore,
        lastScore: record.lastScore,
        provider: record.provider,
      },
    };
  }

  return {
    id: record.id,
    module: 'code',
    title: record.title,
    subtitle: `${record.language} • Score ${record.overallScore}/100`,
    status: 'completed',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    metadata: {
      language: record.language,
      focusArea: record.focusArea,
      overallScore: record.overallScore,
      issueCount: record.issues?.length || 0,
      provider: record.provider,
    },
  };
}

async function listHistory(userId, { page = 1, limit = 20, search = '', module = 'all', from = null, to = null } = {}) {
  const [docsRes, quizzes, reviewsRes] = await Promise.all([
    module === 'all' || module === 'document'
      ? store.listDocumentsForUser(userId, { page: 1, limit: 1000 })
      : Promise.resolve({ items: [] }),
    module === 'all' || module === 'quiz'
      ? store.listQuizSessionsForUser(userId)
      : Promise.resolve([]),
    module === 'all' || module === 'code'
      ? store.listCodeReviewsForUser(userId, { page: 1, limit: 1000 })
      : Promise.resolve({ items: [] }),
  ]);

  let combined = [
    ...docsRes.items.map((d) => toHistoryEntry('document', d)),
    ...quizzes.map((q) => toHistoryEntry('quiz', q)),
    ...reviewsRes.items.map((r) => toHistoryEntry('code', r)),
  ];

  const q = String(search || '').trim().toLowerCase();
  if (q) {
    combined = combined.filter((item) => {
      const haystack = [
        item.title,
        item.subtitle,
        item.metadata?.topic,
        item.metadata?.language,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }

  if (from) {
    const fromTime = new Date(from).getTime();
    if (!Number.isNaN(fromTime)) {
      combined = combined.filter((item) => new Date(item.createdAt).getTime() >= fromTime);
    }
  }

  if (to) {
    const toTime = new Date(to).getTime();
    if (!Number.isNaN(toTime)) {
      combined = combined.filter((item) => new Date(item.createdAt).getTime() <= toTime);
    }
  }

  combined.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const total = combined.length;
  const skip = (page - 1) * limit;
  const items = combined.slice(skip, skip + limit);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function getHistoryItem(userId, id) {
  const [doc, quiz, review] = await Promise.all([
    store.findDocumentByIdForUser(id, userId),
    store.findQuizSessionByIdForUser(id, userId),
    store.findCodeReviewByIdForUser(id, userId),
  ]);

  if (doc) return { module: 'document', item: doc };
  if (quiz) return { module: 'quiz', item: quiz };
  if (review) return { module: 'code', item: review };

  throw AppError.notFound('History item not found', 'HISTORY_ITEM_NOT_FOUND');
}

async function deleteHistoryItem(userId, id) {
  const deletedDoc = await store.deleteDocumentForUser(id, userId);
  if (deletedDoc) {
    await storageService.deleteObject({
      storageProvider: deletedDoc.storageProvider,
      storageKey: deletedDoc.storageKey,
    });
    return { module: 'document', deletedId: deletedDoc.id };
  }

  const deletedQuiz = await store.deleteQuizSessionForUser(id, userId);
  if (deletedQuiz) {
    return { module: 'quiz', deletedId: deletedQuiz.id };
  }

  const deletedReview = await store.deleteCodeReviewForUser(id, userId);
  if (deletedReview) {
    if (deletedReview.screenshotStorageKey) {
      await storageService
        .deleteObject({
          storageProvider: deletedReview.screenshotStorageProvider || 'local',
          storageKey: deletedReview.screenshotStorageKey,
        })
        .catch(() => {});
    }
    return { module: 'code', deletedId: deletedReview.id };
  }

  throw AppError.notFound('History item not found', 'HISTORY_ITEM_NOT_FOUND');
}

module.exports = {
  listHistory,
  getHistoryItem,
  deleteHistoryItem,
};
