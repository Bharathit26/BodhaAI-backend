process.env.NODE_ENV = 'test';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');

const app = require('../src/app');
const env = require('../src/config/env');
const store = require('../src/repositories/store');
const queue = require('../src/jobs/queue');
const llmService = require('../src/services/ai/llmService');
const paymentService = require('../src/services/paymentService');

let server;
let baseUrl;
const createdUserIds = [];

function extractSfTokenCookie(res) {
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);

  for (const raw of setCookies) {
    const match = String(raw).match(/sf_token=([^;]+)/);
    if (match) {
      return {
        cookieHeader: `sf_token=${match[1]}`,
        rawSetCookie: raw,
      };
    }
  }
  return null;
}

async function apiRequest(endpoint, { method = 'GET', cookie = null, body = undefined, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (cookie) {
    reqHeaders.Cookie = cookie;
  }

  let payload = body;
  if (body !== undefined && !(body instanceof FormData) && !Buffer.isBuffer(body) && typeof body !== 'string') {
    reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
    payload = JSON.stringify(body);
  }

  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: reqHeaders,
    body: payload,
  });

  const json = await res.json().catch(() => null);
  return { res, status: res.status, body: json };
}

async function registerUser({ name, email, password = 'Password123!', role = 'student' }) {
  const { res, status, body } = await apiRequest('/api/auth/register', {
    method: 'POST',
    body: { name, email, password, role },
  });
  assert.equal(status, 201);
  const extracted = extractSfTokenCookie(res);
  assert.ok(extracted, 'Expected sf_token Set-Cookie header on register');
  createdUserIds.push(body.data.user.id);
  return {
    user: body.data.user,
    cookie: extracted.cookieHeader,
    rawSetCookie: extracted.rawSetCookie,
  };
}

async function pollDocumentUntilDone(documentId, cookie, maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i += 1) {
    const { status, body } = await apiRequest(`/api/documents/${documentId}/status`, { cookie });
    assert.equal(status, 200);
    if (body.data.status === 'completed' || body.data.status === 'failed') {
      return body.data;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for document ${documentId} extraction to finish`);
}

describe('BodhaAI v1.0 HTTP API Integration Suite', () => {
  before(async () => {
    store.resetMemoryStore();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await queue.waitForAllJobs();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    // Clean up any test-uploaded files in local storage directory
    for (const userId of createdUserIds) {
      const userDir = path.join(env.STORAGE_LOCAL_DIR, String(userId));
      await fs.rm(userDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('GET /api/health and GET /api/health/ready return 200 with diagnostics', async () => {
    const health = await apiRequest('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.success, true);
    assert.equal(health.body.data.status, 'ok');
    assert.equal(health.body.data.version, '1.0.0');

    const ready = await apiRequest('/api/health/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.body.success, true);
    assert.equal(ready.body.data.status, 'ready');
    assert.equal(ready.body.data.dbMode, 'memory-fallback');
    assert.equal(ready.body.data.billingMode, 'test-mode');
  });

  it('Auth lifecycle: register (50 credits + httpOnly cookie), duplicate 409, login, /me, PATCH /me, logout', async () => {
    const unauthSession = await apiRequest('/api/auth/session');
    assert.equal(unauthSession.status, 200);
    assert.equal(unauthSession.body.data.authenticated, false);
    assert.equal(unauthSession.body.data.user, null);

    const unauth = await apiRequest('/api/auth/me');
    assert.equal(unauth.status, 401);
    assert.equal(unauth.body.error.code, 'UNAUTHENTICATED');

    // Also verify role='admin' self-registration is downgraded to 'student'
    const reg = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Alice Learner',
        email: 'alice@bodha.test',
        password: 'StrongPassword9!',
        role: 'admin',
      },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.success, true);
    assert.equal(reg.body.data.user.credits, 50);
    assert.equal(reg.body.data.user.plan, 'free');
    assert.equal(reg.body.data.user.role, 'student');
    assert.equal(reg.body.data.user.passwordHash, undefined);

    createdUserIds.push(reg.body.data.user.id);
    const regCookie = extractSfTokenCookie(reg.res);
    assert.ok(regCookie);
    assert.match(regCookie.rawSetCookie, /HttpOnly/i);

    // Duplicate email -> 409
    const dup = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Alice Duplicate',
        email: 'alice@bodha.test',
        password: 'StrongPassword9!',
      },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'EMAIL_ALREADY_EXISTS');

    // Wrong password -> 401
    const badLogin = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@bodha.test', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    // Valid login -> 200
    const login = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@bodha.test', password: 'StrongPassword9!' },
    });
    assert.equal(login.status, 200);
    const loginCookie = extractSfTokenCookie(login.res);
    assert.ok(loginCookie);

    // Authenticated GET /api/auth/me -> 200
    const me = await apiRequest('/api/auth/me', { cookie: loginCookie.cookieHeader });
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.email, 'alice@bodha.test');

    // PATCH /api/auth/me updates name and role
    const patched = await apiRequest('/api/auth/me', {
      method: 'PATCH',
      cookie: loginCookie.cookieHeader,
      body: { name: 'Alice Engineer', role: 'developer' },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.data.user.name, 'Alice Engineer');
    assert.equal(patched.body.data.user.role, 'developer');

    // Logout clears cookie
    const logout = await apiRequest('/api/auth/logout', {
      method: 'POST',
      cookie: loginCookie.cookieHeader,
    });
    assert.equal(logout.status, 200);
    assert.equal(logout.body.data.loggedOut, true);
  });

  it('Document upload (.txt & .png), async extraction polling, content edit, magic-byte rejection & ownership isolation', async () => {
    const owner = await registerUser({ name: 'Doc Owner', email: 'docowner@bodha.test' });
    const other = await registerUser({ name: 'Other User', email: 'otherdoc@bodha.test' });

    // 1. Upload .txt document -> 202 (deducts 1 credit -> 49 remaining)
    const txtForm = new FormData();
    txtForm.append(
      'file',
      new Blob(
        [
          'Binary search trees maintain sorted keys so average lookup, insertion, and deletion run in O(log n) time. Self-balancing AVL and Red-Black trees prevent worst-case linear degeneration.',
        ],
        { type: 'text/plain' }
      ),
      'bst-notes.txt'
    );

    const txtUpload = await apiRequest('/api/documents/upload', {
      method: 'POST',
      cookie: owner.cookie,
      body: txtForm,
    });
    assert.equal(txtUpload.status, 202);
    assert.equal(txtUpload.body.data.creditsRemaining, 49);
    const txtDocId = txtUpload.body.data.document.id;

    const txtStatus = await pollDocumentUntilDone(txtDocId, owner.cookie);
    assert.equal(txtStatus.status, 'completed');

    const txtContent = await apiRequest(`/api/documents/${txtDocId}/content`, { cookie: owner.cookie });
    assert.equal(txtContent.status, 200);
    assert.equal(txtContent.body.data.extractionMethod, 'utf8-text');
    assert.ok(txtContent.body.data.extractedText.includes('Binary search trees'));

    // 2. Upload valid .png image -> 202 (deducts 1 credit -> 48 remaining)
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const pngForm = new FormData();
    pngForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'diagram.png');

    const pngUpload = await apiRequest('/api/documents/upload', {
      method: 'POST',
      cookie: owner.cookie,
      body: pngForm,
    });
    assert.equal(pngUpload.status, 202);
    assert.equal(pngUpload.body.data.creditsRemaining, 48);
    const pngDocId = pngUpload.body.data.document.id;

    const pngStatus = await pollDocumentUntilDone(pngDocId, owner.cookie);
    assert.equal(pngStatus.status, 'completed');

    const pngContent = await apiRequest(`/api/documents/${pngDocId}/content`, { cookie: owner.cookie });
    assert.equal(pngContent.status, 200);
    assert.equal(pngContent.body.data.extractionMethod, 'demo-ocr-preview');
    assert.ok(pngContent.body.data.ocrNotice);

    // 3. Spoofed PNG (MZ bytes) rejected with 400
    const spoofForm = new FormData();
    spoofForm.append(
      'file',
      new Blob([new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03])], { type: 'image/png' }),
      'spoofed.png'
    );
    const spoofUpload = await apiRequest('/api/documents/upload', {
      method: 'POST',
      cookie: owner.cookie,
      body: spoofForm,
    });
    assert.equal(spoofUpload.status, 400);
    assert.equal(spoofUpload.body.error.code, 'INVALID_FILE_SIGNATURE');

    // 4. PATCH /api/documents/:id/content updates editedText
    const updatedText = 'Edited notes: Red-Black trees guarantee O(log n) worst-case height.';
    const patchRes = await apiRequest(`/api/documents/${txtDocId}/content`, {
      method: 'PATCH',
      cookie: owner.cookie,
      body: { content: updatedText },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.data.document.editedText, updatedText);
    assert.equal(patchRes.body.data.content, updatedText);

    // 5. Ownership checks: another user cannot access or mutate owner's document
    for (const [method, endpoint, body] of [
      ['GET', `/api/documents/${txtDocId}`, undefined],
      ['GET', `/api/documents/${txtDocId}/status`, undefined],
      ['GET', `/api/documents/${txtDocId}/content`, undefined],
      ['PATCH', `/api/documents/${txtDocId}/content`, { content: 'Hacked content' }],
      ['DELETE', `/api/documents/${txtDocId}`, undefined],
    ]) {
      const res = await apiRequest(endpoint, { method, cookie: other.cookie, body });
      assert.ok(res.status === 403 || res.status === 404, `Expected 403/404, got ${res.status}`);
    }
  });

  it('Quiz generation from documentId, server-side grading, and automatic credit refund on AI failure', async () => {
    const user = await registerUser({ name: 'Quiz User', email: 'quiz@bodha.test' });

    // Upload a study document first (50 -> 49 credits)
    const form = new FormData();
    form.append(
      'file',
      new Blob(
        [
          'Dijkstra algorithm computes shortest paths in weighted graphs with non-negative edges using a min-priority queue. Breadth-first search solves unweighted shortest paths in linear time.',
        ],
        { type: 'text/plain' }
      ),
      'graphs.txt'
    );
    const up = await apiRequest('/api/documents/upload', { method: 'POST', cookie: user.cookie, body: form });
    assert.equal(up.status, 202);
    const docId = up.body.data.document.id;
    await pollDocumentUntilDone(docId, user.cookie);

    // 1. Generate mixed quiz (mcq, true_false, short_answer) -> 201 (49 -> 47 credits)
    const gen = await apiRequest('/api/study/generate-quiz', {
      method: 'POST',
      cookie: user.cookie,
      body: {
        documentId: docId,
        topic: 'Graph Algorithms',
        difficulty: 'medium',
        questionCount: 6,
        questionType: 'mixed',
      },
    });
    assert.equal(gen.status, 201);
    assert.equal(gen.body.data.creditsRemaining, 47);
    assert.equal(gen.body.data.logicInspector.groundedInDocument, true);
    assert.equal(gen.body.data.logicInspector.delimiterProtected, true);
    assert.equal(gen.body.data.logicInspector.validationPassed, true);

    const questions = gen.body.data.quizSession.questions;
    assert.equal(questions.length, 6);
    const types = new Set(questions.map((q) => q.type));
    assert.ok(types.has('mcq'));
    assert.ok(types.has('true_false'));
    assert.ok(types.has('short_answer'));

    // 2. Submit quiz answers: answer first 4 correctly, last 2 incorrectly
    const answers = {};
    questions.forEach((q, idx) => {
      answers[q.id] = idx < 4 ? q.correctAnswer : 'definitely_wrong_answer_xyz';
    });

    const sub = await apiRequest('/api/study/submit-quiz', {
      method: 'POST',
      cookie: user.cookie,
      body: {
        quizSessionId: gen.body.data.quizSession.id,
        answers,
      },
    });
    assert.equal(sub.status, 200);
    assert.equal(sub.body.data.score, 4);
    assert.equal(sub.body.data.totalQuestions, 6);
    assert.equal(sub.body.data.percentage, 67);
    assert.equal(sub.body.data.bestScore, 67);
    assert.equal(sub.body.data.results.length, 6);
    assert.equal(sub.body.data.results[0].isCorrect, true);
    assert.equal(sub.body.data.results[5].isCorrect, false);

    // 3. Trigger live AI failure and verify credits are refunded & refund UsageTransaction recorded
    const originalGenQuiz = llmService.generateQuiz;
    llmService.generateQuiz = async () => {
      const AppError = require('../src/utils/AppError');
      throw AppError.badGateway('Simulated live provider failure', 'AI_PROVIDER_ERROR');
    };

    try {
      const failedQuiz = await apiRequest('/api/study/generate-quiz', {
        method: 'POST',
        cookie: user.cookie,
        body: {
          text: 'Dynamic programming memoizes solutions to overlapping subproblems.',
          questionCount: 3,
          questionType: 'mcq',
        },
      });
      assert.equal(failedQuiz.status, 502);
      assert.equal(failedQuiz.body.error.code, 'AI_PROVIDER_ERROR');
    } finally {
      llmService.generateQuiz = originalGenQuiz;
    }

    // Balance must still be 47 after deduction + automatic refund
    const meAfterFail = await apiRequest('/api/auth/me', { cookie: user.cookie });
    assert.equal(meAfterFail.status, 200);
    assert.equal(meAfterFail.body.data.user.credits, 47);

    // Usage ledger must contain a `refund` transaction
    const usageRes = await apiRequest('/api/billing/usage', { cookie: user.cookie });
    assert.equal(usageRes.status, 200);
    const refundTx = usageRes.body.data.transactions.find((t) => t.type === 'refund');
    assert.ok(refundTx, 'Expected a refund UsageTransaction after AI failure');
    assert.equal(refundTx.action, 'ai_failure_refund');
    assert.equal(refundTx.delta, 2);

    // 4. Insufficient credits enforcement (402 INSUFFICIENT_CREDITS)
    await store.updateUserById(user.user.id, { credits: 1 });
    const noCredits = await apiRequest('/api/study/generate-quiz', {
      method: 'POST',
      cookie: user.cookie,
      body: {
        text: 'Sufficiently long study text about operating systems and virtual memory.',
        questionCount: 2,
      },
    });
    assert.equal(noCredits.status, 402);
    assert.equal(noCredits.body.error.code, 'INSUFFICIENT_CREDITS');
  });

  it('Code review detects eval/innerHTML/secrets and enforces ownership on /api/code/reviews/:id', async () => {
    const dev = await registerUser({ name: 'Dev User', email: 'dev@bodha.test', role: 'developer' });
    const intruder = await registerUser({ name: 'Intruder', email: 'intruder@bodha.test' });

    const snippet = [
      'const apiKey = "sk-1234567890abcdef";',
      'function render(input) {',
      '  document.body.innerHTML = input;',
      '  return eval(input);',
      '}',
    ].join('\n');

    const reviewRes = await apiRequest('/api/code/review', {
      method: 'POST',
      cookie: dev.cookie,
      body: {
        title: 'Unsafe Render Review',
        language: 'javascript',
        code: snippet,
        focusArea: 'security',
      },
    });

    assert.equal(reviewRes.status, 201);
    assert.equal(reviewRes.body.data.creditsRemaining, 48);
    assert.equal(reviewRes.body.data.logicInspector.executedUserCode, false);

    const issues = reviewRes.body.data.review.issues;
    const titles = issues.map((i) => i.title).join(' | ');
    assert.match(titles, /eval/i);
    assert.match(titles, /innerHTML/i);
    assert.match(titles, /credential|secret/i);

    const reviewId = reviewRes.body.data.review.id;

    const ownerGet = await apiRequest(`/api/code/reviews/${reviewId}`, { cookie: dev.cookie });
    assert.equal(ownerGet.status, 200);
    assert.equal(ownerGet.body.data.review.id, reviewId);

    const intruderGet = await apiRequest(`/api/code/reviews/${reviewId}`, { cookie: intruder.cookie });
    assert.ok(intruderGet.status === 403 || intruderGet.status === 404);

    // Screenshot-only multipart upload on POST /api/code/review
    const shotForm = new FormData();
    shotForm.append('language', 'javascript');
    shotForm.append('focus', 'security');
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    shotForm.append('screenshot', new Blob([pngBytes], { type: 'image/png' }), 'code-shot.png');

    const shotRes = await apiRequest('/api/code/review', {
      method: 'POST',
      cookie: dev.cookie,
      body: shotForm,
    });
    assert.equal(shotRes.status, 201);
    assert.equal(shotRes.body.data.review.isScreenshotOnly, true);
    assert.equal(shotRes.body.data.review.findings[0].location.approximate, true);
    assert.ok(typeof shotRes.body.data.review.improvedCode === 'string');
    assert.ok(Array.isArray(shotRes.body.data.review.strengths));
  });

  it('Paginated History returns user-specific searchable items and supports deletion', async () => {
    const userA = await registerUser({ name: 'History A', email: 'hista@bodha.test' });
    const userB = await registerUser({ name: 'History B', email: 'histb@bodha.test' });

    const quizA = await apiRequest('/api/study/generate-quiz', {
      method: 'POST',
      cookie: userA.cookie,
      body: {
        text: 'Quantum entanglement links states of separated particles across distance.',
        topic: 'Quantum Mechanics',
        questionCount: 2,
      },
    });
    assert.equal(quizA.status, 201);
    const quizAId = quizA.body.data.quizSession.id;

    const codeA = await apiRequest('/api/code/review', {
      method: 'POST',
      cookie: userA.cookie,
      body: {
        title: 'Python Merge Sort',
        language: 'python',
        code: 'def merge_sort(arr):\n    return sorted(arr)\n',
      },
    });
    assert.equal(codeA.status, 201);

    const quizB = await apiRequest('/api/study/generate-quiz', {
      method: 'POST',
      cookie: userB.cookie,
      body: {
        text: 'Thermodynamics entropy increases in isolated macroscopic systems.',
        topic: 'Thermodynamics',
        questionCount: 2,
      },
    });
    assert.equal(quizB.status, 201);
    const quizBId = quizB.body.data.quizSession.id;

    // Search scoped to userA
    const histA = await apiRequest('/api/history?page=1&limit=5&search=Quantum', { cookie: userA.cookie });
    assert.equal(histA.status, 200);
    assert.equal(histA.body.data.items.length, 1);
    assert.equal(histA.body.data.items[0].id, quizAId);
    assert.equal(histA.body.data.pagination.total, 1);

    // userA must not see userB's item
    const histBFromA = await apiRequest('/api/history?page=1&limit=5&search=Thermodynamics', {
      cookie: userA.cookie,
    });
    assert.equal(histBFromA.status, 200);
    assert.equal(histBFromA.body.data.items.length, 0);

    const crossGet = await apiRequest(`/api/history/${quizBId}`, { cookie: userA.cookie });
    assert.ok(crossGet.status === 403 || crossGet.status === 404);

    // Owner deletes item
    const delRes = await apiRequest(`/api/history/${quizAId}`, {
      method: 'DELETE',
      cookie: userA.cookie,
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.data.deletedId, quizAId);

    const afterDel = await apiRequest(`/api/history/${quizAId}`, { cookie: userA.cookie });
    assert.equal(afterDel.status, 404);
  });

  it('Billing, Razorpay HMAC payment verification, idempotent webhook replay & cancellation', async () => {
    const buyer = await registerUser({ name: 'Pro Buyer', email: 'buyer@bodha.test' });

    // 1. Plans catalog
    const plansRes = await apiRequest('/api/billing/plans');
    assert.equal(plansRes.status, 200);
    assert.ok(plansRes.body.data.plans.some((p) => p.id === 'student_pro' && p.monthlyCredits === 400));

    // 2. Checkout order creation
    const checkoutRes = await apiRequest('/api/billing/checkout', {
      method: 'POST',
      cookie: buyer.cookie,
      body: { planId: 'student_pro' },
    });
    assert.equal(checkoutRes.status, 201);
    assert.equal(checkoutRes.body.data.mode, 'test');
    assert.equal(checkoutRes.body.data.amountPaise, 14900);
    const { orderId, testPaymentPayload } = checkoutRes.body.data;
    assert.ok(orderId);
    assert.ok(testPaymentPayload);

    // 3. Tampered signature rejected
    const badVerify = await apiRequest('/api/billing/verify-payment', {
      method: 'POST',
      cookie: buyer.cookie,
      body: {
        planId: 'student_pro',
        razorpayOrderId: testPaymentPayload.razorpayOrderId,
        razorpayPaymentId: testPaymentPayload.razorpayPaymentId,
        razorpaySignature: '0'.repeat(64),
      },
    });
    assert.equal(badVerify.status, 400);
    assert.equal(badVerify.body.error.code, 'INVALID_PAYMENT_SIGNATURE');

    // 4. Valid HMAC signature upgrades plan and grants 400 credits (50 + 400 = 450)
    const goodVerify = await apiRequest('/api/billing/verify-payment', {
      method: 'POST',
      cookie: buyer.cookie,
      body: testPaymentPayload,
    });
    assert.equal(goodVerify.status, 200);
    assert.equal(goodVerify.body.data.creditsGranted, 400);
    assert.equal(goodVerify.body.data.user.plan, 'student_pro');
    assert.equal(goodVerify.body.data.user.credits, 450);
    assert.equal(goodVerify.body.data.idempotentReplay, false);

    // 5. Webhook verification with raw JSON body & HMAC signature + idempotency
    const webhookPayloadObj = {
      id: 'evt_test_001',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_webhook_unique_001',
            order_id: orderId,
            notes: {
              userId: buyer.user.id,
              planId: 'student_pro',
            },
          },
        },
      },
    };
    const rawWebhookBody = Buffer.from(JSON.stringify(webhookPayloadObj), 'utf8');
    const validWebhookSig = paymentService.computeWebhookSignature(
      rawWebhookBody,
      paymentService.LOCAL_TEST_WEBHOOK_SECRET
    );

    // Invalid webhook signature rejected
    const badWebhook = await apiRequest('/api/billing/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': 'deadbeef',
      },
      body: rawWebhookBody,
    });
    assert.equal(badWebhook.status, 400);
    assert.equal(badWebhook.body.error.code, 'INVALID_WEBHOOK_SIGNATURE');

    // First valid webhook delivery grants credits
    const firstWebhook = await apiRequest('/api/billing/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': validWebhookSig,
      },
      body: rawWebhookBody,
    });
    assert.equal(firstWebhook.status, 200);
    assert.equal(firstWebhook.body.data.processed, true);
    assert.equal(firstWebhook.body.data.idempotentReplay, false);

    // Second delivery of the exact same webhook is idempotent (no double credit grant)
    const secondWebhook = await apiRequest('/api/billing/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': validWebhookSig,
      },
      body: rawWebhookBody,
    });
    assert.equal(secondWebhook.status, 200);
    assert.equal(secondWebhook.body.data.processed, true);
    assert.equal(secondWebhook.body.data.idempotentReplay, true);

    const meAfterWebhook = await apiRequest('/api/auth/me', { cookie: buyer.cookie });
    assert.equal(meAfterWebhook.status, 200);
    assert.equal(meAfterWebhook.body.data.user.credits, 850);

    // 6. Cancel subscription
    const cancelRes = await apiRequest('/api/billing/cancel', {
      method: 'POST',
      cookie: buyer.cookie,
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.data.subscription.status, 'cancelled');
    assert.equal(cancelRes.body.data.subscription.cancelAtPeriodEnd, true);
  });
});
