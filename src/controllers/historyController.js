const historyService = require('../services/historyService');
const { sendSuccess } = require('../utils/responseFormatter');

function normalizeModule(raw) {
  if (!raw || raw === 'all') return 'all';
  if (raw === 'study' || raw === 'quiz') return 'quiz';
  if (raw === 'code' || raw === 'code_review') return 'code';
  return raw;
}

async function getHistory(req, res, next) {
  try {
    const result = await historyService.listHistory(req.user.id, {
      page: req.query.page,
      limit: req.query.limit,
      search: req.query.search || req.query.q || '',
      module: normalizeModule(req.query.type || req.query.module),
      from: req.query.from || req.query.startDate || null,
      to: req.query.to || req.query.endDate || null,
    });

    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
}

async function getHistoryItem(req, res, next) {
  try {
    const result = await historyService.getHistoryItem(req.user.id, req.params.id);
    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
}

async function deleteHistoryItem(req, res, next) {
  try {
    const result = await historyService.deleteHistoryItem(req.user.id, req.params.id);
    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getHistory,
  getHistoryItem,
  deleteHistoryItem,
};
