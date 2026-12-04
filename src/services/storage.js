const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const env = require('../config/env');
const logger = require('../utils/logger');
const { resolveSafePath, sanitizeFilename } = require('../utils/fileValidation');

/**
 * Object Storage Service (Cloudflare R2 / S3-compatible with Local Disk Fallback).
 *
 * ARCHITECTURE RULE:
 * - Raw uploaded files (PDFs, images, text files) are NEVER stored inside MongoDB
 *   documents (which have a 16 MB BSON limit and bloat database backups/memory).
 * - Instead, files are persisted in R2/S3 (production) or `backend/storage/uploads/<userId>/`
 *   (local dev), and MongoDB stores only the `storageKey` pointer.
 */

function isR2Configured() {
  return Boolean(
    env.R2_ENDPOINT &&
      env.R2_BUCKET &&
      env.R2_ACCESS_KEY_ID &&
      env.R2_SECRET_ACCESS_KEY
  );
}

function getStorageMode() {
  return isR2Configured() ? 'r2' : 'local';
}

function buildStorageKey(userId, sanitizedName) {
  const uniquePrefix = crypto.randomUUID();
  const safeUser = String(userId).replace(/[^a-zA-Z0-9_-]/g, '');
  const safeName = sanitizeFilename(sanitizedName);
  return `${safeUser}/${uniquePrefix}-${safeName}`;
}

/* --------------------- AWS Signature V4 Helper for R2 --------------------- */

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function signR2Request({ method, storageKey, payload = Buffer.alloc(0), contentType = '' }) {
  const endpointUrl = new URL(env.R2_ENDPOINT);
  const encodedKey = storageKey
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const canonicalUri = `/${encodeURIComponent(env.R2_BUCKET)}/${encodedKey}`;
  const targetUrl = `${endpointUrl.origin}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = env.R2_REGION || 'auto';
  const service = 's3';
  const payloadHash = sha256Hex(payload);

  const headers = {
    host: endpointUrl.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    headers['content-type'] = contentType;
  }

  const sortedHeaderKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${env.R2_SECRET_ACCESS_KEY}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  headers.authorization = `AWS4-HMAC-SHA256 Credential=${env.R2_ACCESS_KEY_ID}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return { targetUrl, headers };
}

/* ----------------------------- Public Interface --------------------------- */

async function putObject({ userId, filename, buffer, contentType }) {
  const storageKey = buildStorageKey(userId, filename);

  if (isR2Configured()) {
    const { targetUrl, headers } = signR2Request({
      method: 'PUT',
      storageKey,
      payload: buffer,
      contentType: contentType || 'application/octet-stream',
    });

    const response = await fetch(targetUrl, {
      method: 'PUT',
      headers,
      body: buffer,
    });

    if (!response.ok) {
      throw new Error(`R2 upload failed with status ${response.status}`);
    }

    return { storageProvider: 'r2', storageKey };
  }

  const fullPath = resolveSafePath(env.STORAGE_LOCAL_DIR, storageKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, buffer);
  return { storageProvider: 'local', storageKey };
}

async function getObject({ storageProvider, storageKey }) {
  if (storageProvider === 'r2' && isR2Configured()) {
    const { targetUrl, headers } = signR2Request({
      method: 'GET',
      storageKey,
    });
    const response = await fetch(targetUrl, { method: 'GET', headers });
    if (!response.ok) {
      throw new Error(`R2 getObject failed with status ${response.status}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  const fullPath = resolveSafePath(env.STORAGE_LOCAL_DIR, storageKey);
  return fs.readFile(fullPath);
}

async function deleteObject({ storageProvider, storageKey }) {
  if (!storageKey) return;

  try {
    if (storageProvider === 'r2' && isR2Configured()) {
      const { targetUrl, headers } = signR2Request({
        method: 'DELETE',
        storageKey,
      });
      await fetch(targetUrl, { method: 'DELETE', headers });
      return;
    }

    const fullPath = resolveSafePath(env.STORAGE_LOCAL_DIR, storageKey);
    await fs.unlink(fullPath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      logger.warn('Failed to delete stored file object', {
        storageProvider,
        storageKey,
        error: err.message,
      });
    }
  }
}

module.exports = {
  isR2Configured,
  getStorageMode,
  putObject,
  getObject,
  deleteObject,
};
