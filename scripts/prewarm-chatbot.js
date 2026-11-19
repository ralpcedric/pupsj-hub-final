/* eslint-disable no-console */
/**
 * Pre-warms `chatbot_answer_cache` in MySQL for the most common PUP San Juan FAQs
 * so everyday student traffic hits the DB cache (0 LLM tokens).
 *
 * Usage:
 *   node scripts/prewarm-chatbot.js [--delay=4500]
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const dbPool = require('../BACKEND/config/database');

const BASE_URL = process.env.PREWARM_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
const delayArg = process.argv.find((a) => a.startsWith('--delay='));
const DELAY_MS = Math.max(500, parseInt(delayArg ? delayArg.split('=')[1] : '4500', 10) || 4500);

const COMMON_FAQS = [
  'What is the PUP Vision and Mission?',
  'What are the PUP Core Values?',
  'What is the PUP grading system?',
  'What are the requirements for Latin Honors at PUP?',
  'What is the attendance policy at PUP?',
  'What happens if I fail subjects or get scholastic delinquency?',
  'How does the Free Higher Education RA 10931 rule work at PUP?',
  'What is the maximum residency rule (MRR) at PUP?',
  'What is the PUP dress code policy?',
  'What is the campus curfew at PUP?',
  'What are the student rights in the PUP Student Handbook?',
  'What are the penalties for cheating or plagiarism?',
  'What is the PUP policy on random drug testing?',
  'How do I apply for a Leave of Absence (LOA)?',
  'What are the requirements for shifting to another program?',
  'How do transferees accredit subjects at PUP?',
  'What are the steps for freshman admission at PUP San Juan?',
  'What scholarships are available at PUP San Juan?',
  'What is the difference between Inc and W grades?',
  'How long do I have to complete an Incomplete (Inc) grade?',
  'What is the history of PUP San Juan Campus?',
  'What are the student councils and publications at PUP?',
  'Ano ang Vision at Mission ng PUP?',
  'Ano ang grading system sa PUP?',
  'Paano makakuha ng Latin Honors sa PUP?',
  'Ilang absences bago ma-drop sa klase?',
  'Paano mag-file ng Leave of Absence (LOA)?',
  'Anong mga scholarship ang pwede sa PUP San Juan?',
  'Ano ang dress code sa PUP San Juan?',
  'Paano ayusin ang Incomplete (Inc) na grade?',
];

async function main() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not set in .env');
  }

  const [users] = await dbPool.query(
    `SELECT id, email, role, first_name, last_name, department
     FROM users
     WHERE is_active = true AND role IN ('admin', 'superadmin')
     ORDER BY FIELD(role, 'superadmin', 'admin')
     LIMIT 1`
  );
  if (!users.length) {
    throw new Error('No active admin user found in database to authenticate prewarm requests.');
  }
  const admin = users[0];
  const token = jwt.sign(
    {
      id: admin.id,
      email: admin.email,
      role: admin.role,
      first_name: admin.first_name,
      last_name: admin.last_name,
      department: admin.department,
    },
    secret,
    { expiresIn: '2h' }
  );

  console.log(`Pre-warming ${COMMON_FAQS.length} FAQs against ${BASE_URL} (delay=${DELAY_MS}ms)...`);
  let ok = 0;
  let failed = 0;
  const createdIds = [];

  for (let i = 0; i < COMMON_FAQS.length; i++) {
    const q = COMMON_FAQS[i];
    try {
      const res = await fetch(`${BASE_URL}/api/chatbot/message`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: q, history: [] }),
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data.id) createdIds.push(data.id);
      const tier = data.meta?.sourceTier || 'unknown';
      const cached = tier.includes('cached');
      ok++;
      console.log(`[${i + 1}/${COMMON_FAQS.length}] OK (${tier}) — ${q}`);
      if (!cached && i < COMMON_FAQS.length - 1) {
        await new Promise((r) => setTimeout(r, DELAY_MS));
      }
    } catch (err) {
      failed++;
      console.warn(`[${i + 1}/${COMMON_FAQS.length}] FAIL (${err.message}) — ${q}`);
    }
  }

  if (createdIds.length > 0) {
    const placeholders = createdIds.map(() => '?').join(',');
    await dbPool.query(`DELETE FROM chatbot_logs WHERE id IN (${placeholders})`, createdIds).catch(() => {});
  }

  await dbPool.end();
  console.log(`\nDone. Warmed=${ok}, Failed=${failed}`);
  if (failed > 0 && ok === 0) process.exit(1);
}

main().catch(async (err) => {
  console.error('Prewarm failed:', err.message);
  try { await dbPool.end(); } catch (_) {}
  process.exit(1);
});
