/* eslint-disable no-console */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const jwt = require('jsonwebtoken');
const dbPool = require('../config/database');
const { resolveDirector, resolveOfficial, detectLanguage } = require('../services/chatbotFacts');
const { classifyIntent, classifyWithLocalScorer } = require('../services/chatbotRouter');
const { resolveFollowUpMemory } = require('../services/chatbotMemory');

const BASE_URL = process.env.TEST_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;

function assertCase(testId, text, payload, spec) {
  const failures = [];
  const low = String(text || '').toLowerCase();

  for (const needle of spec.mustInclude || []) {
    if (!low.includes(String(needle).toLowerCase())) {
      failures.push(`Missing required substring "${needle}" in response: ${text.slice(0, 140)}`);
    }
  }
  for (const forbidden of spec.mustNotInclude || []) {
    if (low.includes(String(forbidden).toLowerCase())) {
      failures.push(`Found forbidden substring "${forbidden}" in response`);
    }
  }
  if (spec.noTrailingAsterisk && /\)\*\s*$/.test(text.split('\n')[0] || '')) {
    failures.push('Detected stray trailing asterisk after parenthesis');
  }
  if (spec.expectWayfinding === false && payload.wayfinding) {
    failures.push(`Expected NO wayfinding card, but got ${payload.wayfinding.id}`);
  }
  if (typeof spec.expectWayfinding === 'string') {
    if (!payload.wayfinding || payload.wayfinding.id !== spec.expectWayfinding) {
      failures.push(`Expected wayfinding "${spec.expectWayfinding}", got "${payload.wayfinding?.id || 'none'}"`);
    }
  }
  if (spec.expectRichHtml && !payload.richHtml) {
    failures.push('Expected richHtml widget in response');
  }
  if (spec.expectIntent && payload.meta?.intent !== spec.expectIntent) {
    failures.push(`Expected intent "${spec.expectIntent}", got "${payload.meta?.intent}"`);
  }
  if (Array.isArray(spec.expectLanguageAny) && !spec.expectLanguageAny.includes(payload.meta?.language)) {
    failures.push(`Expected language in [${spec.expectLanguageAny.join(', ')}], got "${payload.meta?.language}"`);
  }
  if (!payload.id) {
    failures.push('Expected chatbot_logs id on response payload');
  }
  if (!Array.isArray(payload.suggestions) || payload.suggestions.length === 0) {
    failures.push('Expected 1-3 follow-up suggestion chips');
  }
  return failures;
}

async function runUnitChecks() {
  // Verify deterministic facts & Option B local fallback directly
  const d2017 = resolveDirector({ year: 2017, queryType: 'year', lang: 'en' });
  assert(d2017.response.includes('Jaime P. Gutierrez, Jr.'), '2017 director should be Gutierrez');
  assert(!d2017.response.includes('Alagon'), '2017 director should not return Alagon');

  const d2023 = resolveDirector({ year: 2023, queryType: 'year', lang: 'tl' });
  assert(d2023.response.includes('Edgardo S. Delmo'), '2023 director should be Delmo');
  assert(d2023.response.startsWith('Noong **2023**'), 'Tagalog year reply should echo Noong 2023');

  const off2017 = resolveOfficial({ roleQuery: 'registrar', year: 2017, lang: 'en' });
  assert(off2017.response.includes('Campus Directors'), 'Non-director historical query must state director-only limitation');

  const localRoute = classifyWithLocalScorer('who is the director of pup san juan the year 2017');
  assert.strictEqual(localRoute.intent, 'official.director');
  assert.strictEqual(localRoute.slots.year, 2017);

  const memFollowUp = resolveFollowUpMemory('how about 2023?', [
    {
      user: 'who is the director of pup san juan the year 2017',
      bot: d2017.response,
      meta: { intent: 'official.director', slots: d2017.slots },
    },
  ]);
  assert.strictEqual(memFollowUp.isFollowUp, true);
  assert.strictEqual(memFollowUp.resolvedIntent, 'official.director');
  assert.strictEqual(memFollowUp.resolvedSlots.year, 2023);

  assert.strictEqual(detectLanguage('saan makikita ang aklatan?'), 'tl');
  assert(['tl', 'taglish'].includes(detectLanguage('sino ang director noong 2017?')));
  assert.strictEqual(detectLanguage('who was the director nung 2017?'), 'taglish');
  console.log('[Unit] Deterministic facts, memory, and Option B fallback router passed.');
}

async function main() {
  await runUnitChecks();

  const casesPath = path.join(__dirname, 'chatbot_golden.json');
  const goldenCases = JSON.parse(fs.readFileSync(casesPath, 'utf8'));

  // Find a real active admin/student user for JWT-authenticated live API calls
  const [users] = await dbPool.query(
    `SELECT id, email, role, first_name, last_name, department
     FROM users
     WHERE is_active = true AND role IN ('admin', 'superadmin', 'student')
     ORDER BY FIELD(role, 'admin', 'superadmin', 'student')
     LIMIT 1`
  );
  if (!users.length) {
    throw new Error('No active user found in DB to run HTTP golden evaluation');
  }
  const testUser = users[0];
  const secret = process.env.JWT_SECRET;
  const token = jwt.sign(
    {
      id: testUser.id,
      email: testUser.email,
      role: testUser.role,
      firstName: testUser.first_name,
      lastName: testUser.last_name,
      department: testUser.department,
    },
    secret,
    { expiresIn: '1h' }
  );

  // Check Option A Gemini router probe once
  const optAProbe = await classifyIntent('who is the director of pup san juan the year 2017');
  console.log(`[Router Probe] intent=${optAProbe.intent}, routerUsed=${optAProbe.routerUsed}, year=${optAProbe.slots?.year}`);

  const createdLogIds = [];
  let passed = 0;
  let failed = 0;

  async function sendTurn(prompt, history) {
    const res = await fetch(`${BASE_URL}/api/chatbot/message`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message: prompt, history }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from /api/chatbot/message: ${await res.text()}`);
    }
    const data = await res.json();
    if (data.id) createdLogIds.push(data.id);
    return data;
  }

  for (const tc of goldenCases) {
    try {
      if (Array.isArray(tc.turns)) {
        const history = [];
        let turnErrors = [];
        for (let idx = 0; idx < tc.turns.length; idx++) {
          const turn = tc.turns[idx];
          const data = await sendTurn(turn.prompt, history);
          const errs = assertCase(`${tc.id}#${idx + 1}`, data.response, data, turn);
          if (errs.length) turnErrors.push(`Turn ${idx + 1} (${turn.prompt}): ${errs.join('; ')}`);
          history.push({ user: turn.prompt, bot: data.response, meta: data.meta || null });
        }
        if (turnErrors.length) {
          failed++;
          console.error(`FAIL [${tc.id}] -> ${turnErrors.join(' | ')}`);
        } else {
          passed++;
          console.log(`PASS [${tc.id}] (${tc.turns.length} turns)`);
        }
      } else {
        const data = await sendTurn(tc.prompt, []);
        const errs = assertCase(tc.id, data.response, data, tc);
        if (errs.length) {
          failed++;
          console.error(`FAIL [${tc.id}] (${tc.prompt}) -> ${errs.join('; ')}`);
        } else {
          passed++;
          console.log(`PASS [${tc.id}] (${data.meta?.routerUsed}, ${data.meta?.elapsedMs}ms)`);
        }
      }
    } catch (err) {
      failed++;
      console.error(`ERROR [${tc.id}] -> ${err.message}`);
    }
  }

  // Test feedback endpoint & SSE stream endpoint
  if (createdLogIds.length > 0) {
    const fbRes = await fetch(`${BASE_URL}/api/chatbot/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ logId: createdLogIds[0], feedback: 1 }),
    });
    assert(fbRes.ok, 'Feedback endpoint should return 200 OK');
    const fbJson = await fbRes.json();
    assert.strictEqual(fbJson.ok, true);
    passed++;
    console.log('PASS [api_feedback_endpoint]');
  }

  const sseRes = await fetch(`${BASE_URL}/api/chatbot/message/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message: 'who is the director of pup san juan the year 2017', history: [] }),
  });
  const sseText = await sseRes.text();
  assert(sseRes.ok && sseText.includes('event: delta') && sseText.includes('event: done') && sseText.includes('Jaime P. Gutierrez, Jr.'), 'SSE stream endpoint should emit delta and done events');
  try {
    const doneMatch = sseText.match(/event: done\ndata: (.+)\n/);
    if (doneMatch) {
      const doneObj = JSON.parse(doneMatch[1]);
      if (doneObj.id) createdLogIds.push(doneObj.id);
    }
  } catch (_) {}
  passed++;
  console.log('PASS [api_sse_stream_endpoint]');

  // Clean up test rows from chatbot_logs
  if (createdLogIds.length > 0) {
    const placeholders = createdLogIds.map(() => '?').join(',');
    await dbPool.query(`DELETE FROM chatbot_logs WHERE id IN (${placeholders})`, createdLogIds);
  }

  await dbPool.end();
  console.log(`\n=== Chatbot Golden Evaluation Summary: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error('Golden evaluation crashed:', err);
  try { await dbPool.end(); } catch (_) {}
  process.exit(1);
});
