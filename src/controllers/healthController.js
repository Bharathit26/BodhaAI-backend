const { getDbStatus } = require('../config/db');
const { getAIReadiness } = require('../services/ai/providerResolver');
const { getStorageMode } = require('../services/storage');
const { isBillingTestMode } = require('../services/paymentService');
const { isRedisQueueConfigured } = require('../jobs/queue');
const { sendSuccess } = require('../utils/responseFormatter');

function getHealth(_req, res) {
  return sendSuccess(res, {
    status: 'ok',
    service: 'bodha-ai-backend',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
}

function getReadiness(_req, res) {
  const db = getDbStatus();
  const ai = getAIReadiness();

  return sendSuccess(res, {
    status: 'ready',
    dbMode: db.dbMode,
    database: db,
    ai,
    storageMode: getStorageMode(),
    queueMode: isRedisQueueConfigured() ? 'redis-hook' : 'in-process',
    billingMode: isBillingTestMode() ? 'test-mode' : 'razorpay-live',
    timestamp: new Date().toISOString(),
  });
}

module.exports = {
  getHealth,
  getReadiness,
};
