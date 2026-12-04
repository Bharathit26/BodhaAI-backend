const mongoose = require('mongoose');
const env = require('./env');
const logger = require('../utils/logger');

let dbMode = 'memory-fallback';
let lastConnectionError = null;

/**
 * Connects Mongoose to MongoDB with a short serverSelectionTimeoutMS (2500ms).
 *
 * WHY THIS DESIGN:
 * - In development/test, a local developer should be able to boot and test the full
 *   API even if a MongoDB daemon isn't running yet, so we gracefully switch to
 *   `memory-fallback` when NODE_ENV !== 'production'.
 * - In production, silently running in-memory would lose customer data on restart,
 *   so production fails fast if MongoDB cannot be reached.
 */
async function connectDB() {
  if (!env.MONGODB_URI) {
    if (env.IS_PRODUCTION) {
      throw new Error('MONGODB_URI is required in production');
    }
    dbMode = 'memory-fallback';
    logger.warn('MONGODB_URI not configured; using in-memory fallback store');
    return { dbMode };
  }

  // Skip real network attempt in NODE_ENV=test unless explicitly opted in
  if (env.IS_TEST && process.env.FORCE_MONGODB_IN_TEST !== 'true') {
    dbMode = 'memory-fallback';
    return { dbMode };
  }

  try {
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 2500,
    });
    dbMode = 'mongodb';
    lastConnectionError = null;
    logger.info('Connected to MongoDB', { dbMode });
    return { dbMode };
  } catch (err) {
    lastConnectionError = err.message;
    if (env.IS_PRODUCTION) {
      logger.error('MongoDB connection failed in production', { error: err.message });
      throw err;
    }

    dbMode = 'memory-fallback';
    logger.warn('MongoDB unreachable in non-production; falling back to in-memory store', {
      dbMode,
      reason: err.message,
    });
    return { dbMode, fallbackReason: err.message };
  }
}

async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  dbMode = 'memory-fallback';
}

function isMongoConnected() {
  return dbMode === 'mongodb' && mongoose.connection.readyState === 1;
}

function getDbStatus() {
  return {
    dbMode: isMongoConnected() ? 'mongodb' : 'memory-fallback',
    connected: isMongoConnected(),
    readyState: mongoose.connection.readyState,
    lastConnectionError,
  };
}

module.exports = {
  connectDB,
  disconnectDB,
  isMongoConnected,
  getDbStatus,
};
