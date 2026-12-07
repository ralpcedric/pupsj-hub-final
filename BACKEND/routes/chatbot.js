const { findCampusLocation } = require('../data/campus_map_data');
const {
  resolveDirector,
  resolveOfficial,
  resolveFeeOrService,
  isFilipino,
  detectLanguage,
} = require('../services/chatbotFacts');
const { resolveFollowUpMemory } = require('../services/chatbotMemory');
const { classifyIntent, getGeminiHealth } = require('../services/chatbotRouter');
const {
  PUP_KB_ENTRIES,
  matchKnowledgeBase,
  getTopKnowledgeMatches,
  syncKnowledgeBaseChunks,
} = require('../data/pup_knowledge_base');

syncKnowledgeBaseChunks().catch(err => console.error('[Chatbot] KB sync error:', err.message));
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const dbPool = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const { authenticateToken } = require('../middleware/auth');
const { safeJsonParse } = require('../utils/helpers');
const { AI_SIDECAR_URL, getSidecarHeaders } = require('../utils/sidecarClient');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
const {
  DOC_SEARCH_STOP_WORDS,
  escapeLike,
  extractMeaningfulDocKeywords,
  getDocumentVisibilitySql: buildDocVisibilitySql
} = require('../utils/documentVisibility');

function getDocumentVisibilitySql(user, params) {
  return buildDocVisibilitySql(user, params, { tableAlias: 'dt', status: 'active', placeholderStyle: 'dollar' });
}

// ── Casual chitchat / banter detector (#1) ──────────────────────────────────
function normalizeChitchat(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collapseRepeatedLetters(word) {
  return String(word || '').replace(/(.)\1+/g, '$1');
}

const CHITCHAT_LAUGHTER_RE = /^(?:(?:[ha]{4,}|[he]{4,}|[hi]{4,}|[ho]{4,})|ha+h+a*h*|he+h+e*h*|hi+h+i*h*|lol+(?:ol)*|lmao+o*|rofl+|lmfao+|wkwk+|xd+|charot|char|jk|jwk)$/i;
const CHITCHAT_GREETING_TOKENS = new Set(['hi', 'hello', 'hey', 'heyo', 'yo', 'hola', 'kumusta', 'kamusta', 'musta', 'sup', 'goodmorning', 'goodafternoon', 'goodevening']);
const CHITCHAT_GREETING_PHRASES_RE = /^(?:good\s+(?:morning|afternoon|evening|day)|magandang\s+(?:umaga|hapon|gabi|araw)|hi\s+there|hello\s+there|hey\s+there|hi\s+pupbot|hello\s+pupbot|hey\s+pupbot)(?:\s+(?:po|pupbot|bot))?$/i;
const CHITCHAT_ACK_TOKENS = new Set(['ok', 'okay', 'okey', 'okie', 'oks', 'kk', 'k', 'noted', 'copy', 'roger', 'ty', 'tysm', 'thx', 'tnx', 'thanks', 'salamat', 'salamaat', 'maraming', 'po', 'nice', 'cool', 'great', 'awesome', 'good', 'gotcha', 'alright', 'alr', 'sige', 'cge', 'ge', 'oo', 'opo', 'oho', 'yep', 'yup', 'yeah', 'yea', 'yes', 'nah', 'nope', 'np', 'welcome', 'ah', 'ahh', 'oh', 'ohh', 'ooh', 'wow', 'woah', 'whoa', 'ay', 'ayy', 'uy', 'weh', 'talaga', 'tru', 'true', 'same', 'relatable']);
const CHITCHAT_CLOSER_RE = /^(?:bye+|goodbye|cya|see\s+y(?:a|ou)(?:\s+later)?|paalam|babye|ingat|good\s*night|gn|take\s+care)(?:\s+(?:po|pupbot|bot))?$/i;

function classifyCasualChitchat(message) {
  const raw = String(message || '').trim();
  if (!raw) return null;

  // Do not treat explicit topical / module words as casual chitchat
  if (/\b(handbook|policy|policies|rule|rules|tuition|enroll|enrollment|admission|schedule|grade|grades|scholarship|gym|library|clinic|cashier|registrar|guidance|document|template|form|announcement|event|lost|found|queue|ticket|professor|faculty|loading)\b/i.test(raw)) {
    return null;
  }

  const normalized = normalizeChitchat(raw);
  if (!normalized) {
    // Pure emoji / punctuation like "😂" or "👍👍"
    return 'laughter';
  }

  if (CHITCHAT_CLOSER_RE.test(normalized)) return 'closer';
  if (CHITCHAT_GREETING_PHRASES_RE.test(normalized)) return 'greeting';

  const words = normalized.split(' ').filter(Boolean);
  if (words.length === 0 || words.length > 4) return null;

  const collapsed = words.map(w => collapseRepeatedLetters(w));
  const compact = collapsed.join('').replace(/\s+/g, '');

  if (words.every(w => CHITCHAT_LAUGHTER_RE.test(w)) || CHITCHAT_LAUGHTER_RE.test(compact)) {
    return 'laughter';
  }
  if (words.every(w => CHITCHAT_GREETING_TOKENS.has(w) || CHITCHAT_GREETING_TOKENS.has(collapseRepeatedLetters(w)) || w === 'po' || w === 'pupbot')) {
    return 'greeting';
  }
  if (/^(?:thank\s+you(?:\s+so\s+much)?|maraming\s+salamat|salamat(?:\s+po)?|got\s+it|no\s+problem|you\s+re\s+welcome)$/i.test(normalized)) {
    return 'ack';
  }
  if (collapsed.every((cw, i) => CHITCHAT_ACK_TOKENS.has(cw) || CHITCHAT_ACK_TOKENS.has(words[i]) || CHITCHAT_LAUGHTER_RE.test(cw))) {
    return 'ack';
  }
  return null;
}

function isCasualChitchat(message) {
  return classifyCasualChitchat(message) !== null;
}

const CHITCHAT_REPLIES = {
  laughter: [
    "Glad that brought a smile! 😊 How can I help you with PUPSJ today?",
    "Haha, anytime! 😄 Let me know if you need campus directions, schedules, documents, or announcements.",
    "Happy to keep things light! Let me know what PUPSJ info you need next."
  ],
  greeting: [
    "Hello! 👋 I'm PUPBot. Ask me about PUPSJ campus locations, announcements, events, class schedules, documents, queueing, or the PUP handbook!",
    "Hi there! How can I assist you with PUP San Juan today?",
    "Kamusta! 😊 What PUPSJ information can I help you find today?"
  ],
  ack: [
    "You're welcome! 😊 Feel free to ask anytime if you need help with schedules, offices, forms, or campus directions.",
    "Got it! Let me know whenever you need anything else about PUPSJ.",
    "Always happy to help! Just message me if another question comes up."
  ],
  closer: [
    "Take care and have a great day, Iskolar! 👋",
    "See you around PUPSJ! Feel free to come back anytime."
  ]
};

function buildChitchatReply(kind, message = '') {
  const poolReplies = CHITCHAT_REPLIES[kind] || CHITCHAT_REPLIES.ack;
  let hash = 0;
  for (let i = 0; i < message.length; i++) hash = (hash + message.charCodeAt(i)) % 997;
  return poolReplies[hash % poolReplies.length];
}

// ── Postgres to MySQL query conversion helper ────────────────────────────────
function pgToMysql(sql, params = []) {
  if (typeof sql !== 'string' || !sql.includes('$')) {
    return { sql, params };
  }
  const newParams = [];
  const newSql = sql.replace(/\$(\d+)/g, (_, num) => {
    const idx = parseInt(num, 10) - 1;
    newParams.push(params[idx]);
    return '?';
  });
  return { sql: newSql, params: newParams };
}

const pool = {
  async query(sql, params = []) {
    const converted = pgToMysql(sql, params);
    const [rows, fields] = await dbPool.query(converted.sql, converted.params);
    return { rows, fields };
  }
};

let _chatbotLogsMigrated = false;
async function ensureChatbotLogColumns() {
  if (_chatbotLogsMigrated) return;
  try {
    const [cols] = await dbPool.query('SHOW COLUMNS FROM chatbot_logs');
    const existing = new Set(cols.map(c => String(c.Field).toLowerCase()));
    const alterations = [];
    if (!existing.has('feedback')) alterations.push('ADD COLUMN feedback TINYINT NULL DEFAULT NULL');
    if (!existing.has('feedback_comment')) alterations.push('ADD COLUMN feedback_comment VARCHAR(500) NULL DEFAULT NULL');
    if (!existing.has('intent')) alterations.push('ADD COLUMN intent VARCHAR(64) NULL DEFAULT NULL');
    if (!existing.has('source_tier')) alterations.push('ADD COLUMN source_tier VARCHAR(64) NULL DEFAULT NULL');
    if (!existing.has('response_time_ms')) alterations.push('ADD COLUMN response_time_ms INT NULL DEFAULT NULL');
    if (alterations.length > 0) {
      await dbPool.query(`ALTER TABLE chatbot_logs ${alterations.join(', ')}`);
    }
    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS chatbot_answer_cache (
        cache_key CHAR(64) PRIMARY KEY,
        normalized_question VARCHAR(500) NOT NULL,
        language VARCHAR(16) NOT NULL DEFAULT 'en',
        response LONGTEXT NOT NULL,
        source_tier VARCHAR(64) NOT NULL DEFAULT 'ai_gemini',
        hit_count INT NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        INDEX idx_cac_expires (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    _chatbotLogsMigrated = true;
  } catch (err) {
    console.warn('[Chatbot] chatbot_logs schema check warning:', err.message);
  }
}
ensureChatbotLogColumns();

const HANDBOOK_RESPONSE_CACHE = new Map();
const HANDBOOK_CACHE_TTL_MS = 30 * 60 * 1000;
const HANDBOOK_CACHE_MAX = 500;
const CHATBOT_DB_CACHE_TTL_HOURS = Math.max(1, parseInt(process.env.CHATBOT_DB_CACHE_TTL_HOURS || '168', 10) || 168);

function makeCacheHash(key) {
  return crypto.createHash('sha256').update(String(key || '')).digest('hex');
}

function getHandbookCachedAnswer(key) {
  const hit = HANDBOOK_RESPONSE_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    HANDBOOK_RESPONSE_CACHE.delete(key);
    return null;
  }
  return hit.value;
}

function setHandbookCachedAnswer(key, value) {
  if (HANDBOOK_RESPONSE_CACHE.size >= HANDBOOK_CACHE_MAX) {
    const oldest = HANDBOOK_RESPONSE_CACHE.keys().next().value;
    if (oldest) HANDBOOK_RESPONSE_CACHE.delete(oldest);
  }
  HANDBOOK_RESPONSE_CACHE.set(key, { value, expiresAt: Date.now() + HANDBOOK_CACHE_TTL_MS });
}

async function getPersistedHandbookAnswer(lang, normalizedMsg) {
  const memKey = `${lang}:${normalizedMsg}`;
  const l1 = getHandbookCachedAnswer(memKey);
  if (l1) return l1;

  try {
    await ensureChatbotLogColumns();
    const hashKey = makeCacheHash(memKey);
    const [rows] = await dbPool.query(
      'SELECT response, source_tier FROM chatbot_answer_cache WHERE cache_key = ? AND expires_at > NOW() LIMIT 1',
      [hashKey]
    );
    if (rows && rows.length > 0) {
      const value = { response: rows[0].response, images: [], sourceTier: rows[0].source_tier || 'ai_db' };
      setHandbookCachedAnswer(memKey, value);
      dbPool.query('UPDATE chatbot_answer_cache SET hit_count = hit_count + 1 WHERE cache_key = ?', [hashKey]).catch(() => {});
      return value;
    }
  } catch (_) {}
  return null;
}

async function setPersistedHandbookAnswer(lang, normalizedMsg, payload) {
  const memKey = `${lang}:${normalizedMsg}`;
  setHandbookCachedAnswer(memKey, payload);
  const tier = String(payload?.sourceTier || '');
  // Never persist low-quality fallbacks into the 7-day DB cache
  if (!payload?.response || tier.includes('local_fallback') || tier.includes('keyword_fallback')) {
    return;
  }
  try {
    await ensureChatbotLogColumns();
    const hashKey = makeCacheHash(memKey);
    await dbPool.query(
      `INSERT INTO chatbot_answer_cache (cache_key, normalized_question, language, response, source_tier, hit_count, expires_at)
       VALUES (?, ?, ?, ?, ?, 1, DATE_ADD(NOW(), INTERVAL ? HOUR))
       ON DUPLICATE KEY UPDATE
         response = VALUES(response),
         source_tier = VALUES(source_tier),
         expires_at = VALUES(expires_at)`,
      [hashKey, normalizedMsg.slice(0, 500), String(lang || 'en').slice(0, 16), payload.response, tier.slice(0, 64), CHATBOT_DB_CACHE_TTL_HOURS]
    );
  } catch (_) {}
}

// ── Per-user chatbot quota limiter (protects free-tier LLM tokens) ──────────
const CHATBOT_USER_HOURLY_LIMIT = Math.max(5, parseInt(process.env.CHATBOT_USER_HOURLY_LIMIT || '25', 10) || 25);
const CHATBOT_USER_DAILY_LIMIT = Math.max(10, parseInt(process.env.CHATBOT_USER_DAILY_LIMIT || '80', 10) || 80);
const USER_CHAT_QUOTA = new Map(); // userId -> { hourStart, hourCount, dayStr, dayCount }

const quotaCleanupTimer = setInterval(() => {
  const today = new Date().toISOString().slice(0, 10);
  for (const [uid, entry] of USER_CHAT_QUOTA) {
    if (entry.dayStr !== today) USER_CHAT_QUOTA.delete(uid);
  }
}, 30 * 60 * 1000);
if (quotaCleanupTimer && typeof quotaCleanupTimer.unref === 'function') {
  quotaCleanupTimer.unref();
}

function checkChatbotUserQuota(user) {
  const uid = String(user?.id || '');
  if (!uid) return { allowed: true };
  const role = String(user?.actualRole || user?.role || '').toLowerCase();
  const isAdmin = role === 'admin' || role === 'superadmin';
  const hourMax = isAdmin ? 500 : CHATBOT_USER_HOURLY_LIMIT;
  const dayMax = isAdmin ? 2000 : CHATBOT_USER_DAILY_LIMIT;

  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  let entry = USER_CHAT_QUOTA.get(uid);
  if (!entry) {
    entry = { hourStart: now, hourCount: 0, dayStr: today, dayCount: 0 };
    USER_CHAT_QUOTA.set(uid, entry);
  }
  if (entry.dayStr !== today) {
    entry.dayStr = today;
    entry.dayCount = 0;
  }
  if (now - entry.hourStart >= 3600 * 1000) {
    entry.hourStart = now;
    entry.hourCount = 0;
  }
  if (entry.hourCount >= hourMax) {
    const waitMins = Math.max(1, Math.ceil((entry.hourStart + 3600 * 1000 - now) / 60000));
    return {
      allowed: false,
      error: `You've reached the hourly PUPBot message limit (${hourMax}/hour). Please try again in ~${waitMins} minute(s).`,
    };
  }
  if (entry.dayCount >= dayMax) {
    return {
      allowed: false,
      error: `You've reached the daily PUPBot message limit (${dayMax}/day). Your quota resets tomorrow.`,
    };
  }
  entry.hourCount += 1;
  entry.dayCount += 1;
  return { allowed: true };
}

function buildDefaultSuggestions(intent, lang = 'en') {
  const fil = isFilipino(lang);
  switch (intent) {
    case 'location.find':
      return fil
        ? ['Sino ang Campus Director?', 'Saan ang Library?', 'Saan ang Registrar?']
        : ['Where is the Library?', "Where is the Registrar's Office?", 'Who is the Campus Director?'];
    case 'module.events':
      return fil
        ? ['Ano ang mga latest announcements?', 'Ipakita ang class schedules']
        : ['What are the latest announcements?', 'Show class schedules'];
    case 'module.announcements':
      return fil
        ? ['May upcoming events ba?', 'Check Lost & Found items']
        : ['What are the upcoming events?', 'Check lost and found items'];
    case 'module.documents':
      return fil
        ? ['Paano mag-enroll?', 'Ipakita ang clearance form']
        : ['What are the enrollment steps?', 'Check queueing slots'];
    case 'module.lostfound':
      return fil
        ? ['Saan ang OSAS Office?', 'Paano mag-report ng lost item?']
        : ['How do I report a lost item?', 'Where is the OSAS Office?'];
    case 'module.faculty':
      return fil
        ? ['Saan ang Faculty Room?', 'Ipakita ang class schedules']
        : ['Where is the Faculty Room?', 'Show class schedules'];
    case 'module.queueing':
      return fil
        ? ["Saan ang Registrar's Office?", "Saan ang Cashier's Office?"]
        : ["Where is the Registrar's Office?", 'Show document templates'];
    case 'guide.enrollment':
      return fil
        ? ['Magkano ang TOR?', "Saan ang Registrar's Office?", 'Requirements para sa freshmen']
        : ["Where is the Registrar's Office?", 'TOR requirements and fees', 'Show document templates'];
    default:
      return fil
        ? ['Sino ang Campus Director ngayon?', 'Ano ang enrollment steps?', 'Check upcoming events']
        : ['Who is the Campus Director?', 'What are the enrollment steps?', 'What are the upcoming events?'];
  }
}

// ── AI sidecar call ───────────────────────────────────────────────────────────
async function askAI(message, history = [], doc_context = [], live_data = {}) {
  const res = await fetch(`${AI_SIDECAR_URL}/chat`, {
    method: 'POST',
    headers: getSidecarHeaders(),
    body: JSON.stringify({ message, history, doc_context, live_data }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Sidecar HTTP ${res.status}`);
  }
  return res.json();
}

// ── Module query detectors ────────────────────────────────────────────────────
const MODULE_RE = {
  documents:     /\b(file|template|form|document|download|proposal|docx?|pdf|find.*file|find.*form|find.*template|dokumento|porma|i-download)\b/i,
  events:        /\b(event|calendar|activity|activities|seminar|workshop|symposium|competition|orientation|when is|upcoming|it week|intramurals|kaganapan|magaganap|aktibidad)\b/i,
  announcements: /\b(announcement|news|update|notice|bulletin|latest|recent|what('s| is) (new|happening)|any news|memo|anunsyo|balita|ulat|abiso)\b/i,
  lostfound:     /\b(lost (and|&) found|lost.*items?|found.*items?|missing.*items?|report.*lost|search.*item|lost.*belong|looking for.*item|someone found|i found a|report a found|nawawala|nakita|nawala|na-?lost|susi|gamit|pitaka|nahanap|ano.*nawala|ano.*lost)\b/i,
  faculty:       /\b(professor|prof\b|faculty|teacher|instructor|sir\b|ma'?am|where is.*prof|is.*available|in class|in office|locator|availability|guro)\b/i,
  loading:       /\b(loading|load request|teaching load|subject request|request.*subject|subject.*request|submit.*load|loading request|loading form|class offering|offering|approve.*load|reject.*load|loading schedule|schedule request|how.*request.*subject|request.*schedule|my requests?|pending request|loading system|teaching schedule request|paano.*mag-request|mag-request.*subject)\b/i,
  queueing:      /\b(queue|queuing|ticket|tickets|appointment|appointments|slots?|available.*(time|slot|appointment)|how many.*(in queue|waiting|slots?)|now serving|pila|appointment.*slot)\b/i,
};
const FOLLOW_UP_RE = /\b(it|that|this|they|them|those|these|there|here|what about|how about|and for|and what|what else|how so|which one|same one)\b/i;
const NEGATION_OR_CORRECTION_RE = /\b(not\s+(asking|looking|talking|saying|referring|inquiring|mean)|was\s+not|wasn'?t|did\s+not|didn'?t|do\s+not|don'?t|am\s+not|'?m\s+not|never\s+asked|not\s+what\s+i|that'?s\s+not|that\s+is\s+not|wrong\s+(answer|response|topic|information|module|feature)|you\s+misunderstood|hindi\s+(ko\s+)?(tinatanong|hinihingi|ibig\s+sabihin|sinasabi|hanap|iyon|ito)|di\s+(ko\s+)?(tinatanong|hinihingi|ibig\s+sabihin|sinasabi|hanap)|mali\s+(ang\s+)?(sagot|tinutukoy|mo)|wag\s+mo|huwag\s+mo)\b/i;

function isCorrectionOrNegation(message) {
  return NEGATION_OR_CORRECTION_RE.test(String(message || ''));
}

// ── Security visibility helpers ───────────────────────────────────────────────
// getDocumentVisibilitySql is imported & aliased via utils/documentVisibility.js

function getAnnouncementVisibilitySql(user, params, tableAlias = 'a') {
  if (user.role === 'admin' || user.role === 'superadmin' || user.role === 'faculty') {
    return `${tableAlias}.status = 'active'`;
  }
  if (user.role === 'guest') {
    return `${tableAlias}.status = 'active' AND ${tableAlias}.department IN ('General', 'Campus')`;
  }
  params.push(user.department || '');
  const deptIdx = params.length;
  params.push(user.id);
  const userIdx = params.length;
  return `${tableAlias}.status = 'active' AND (${tableAlias}.department IN ('General', 'Campus') OR ${tableAlias}.department = $${deptIdx} OR ${tableAlias}.author_id = $${userIdx})`;
}

function getEventVisibilitySql(user, params, tableAlias = 'e') {
  const statusCond = tableAlias ? `${tableAlias}.status = 'active'` : "status = 'active'";
  const deptCol = tableAlias ? `${tableAlias}.department` : "department";
  if (user.role === 'admin' || user.role === 'superadmin' || user.role === 'faculty') {
    return statusCond;
  }
  if (user.role === 'guest') {
    return `${statusCond} AND (${deptCol} IN ('General', 'Campus'))`;
  }
  params.push(user.department || '');
  const deptIdx = params.length;
  return `${statusCond} AND (${deptCol} IN ('General', 'Campus') OR ${deptCol} = $${deptIdx})`;
}

// ── Helper: extract keywords from message ─────────────────────────────────────
function extractKeywords(message, stopWords) {
  return message.replace(/[?!.,;:]/g, '').split(/\s+/)
    .filter(w => w.length >= 3 && !stopWords.has(w.toLowerCase()));
}

function formatTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':');
  const hour = parseInt(h, 10);
  return `${String(hour).padStart(2, '0')}:${m}`;
}

function formatFileSize(bytes) {
  if (!bytes) return '';
  const b = parseInt(bytes);
  if (isNaN(b)) return '';
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / (1024 * 1024)).toFixed(1) + ' MB';
}

function detectFacultyStatusFilter(message) {
  const msg = String(message || '').toLowerCase();
  if (/\bin office\b/.test(msg)) return 'in_office';
  if (/\bin class\b/.test(msg)) return 'in_class';
  if (/\b(unavailable|not available|absent)\b/.test(msg)) return 'unavailable';
  if (/\bavailable\b/.test(msg)) return 'available';
  return null;
}

const MATCH_STOP_WORDS = new Set([
  'a','an','and','any','app','are','at','about','available','can','campus','check','do','download',
  'event','events','file','find','for','form','from','get','have','how','hub','i','in','is','it',
  'latest','list','looking','lost','me','my','new','of','on','open','recent','report','schedule',
  'see','show','template','that','the','this','to','upcoming','view','what','when','where','which'
]);

function normalizeMatchWord(word) {
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('s') && word.length > 3 && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function tokenizeForMatch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map(normalizeMatchWord)
    .filter(w => w.length >= 2 && !MATCH_STOP_WORDS.has(w));
}

function computeTokenMatchScore(queryText, candidateText) {
  const queryTokens = tokenizeForMatch(queryText);
  const candidateTokens = tokenizeForMatch(candidateText);
  if (!queryTokens.length || !candidateTokens.length) return 0;

  const candidateSet = new Set(candidateTokens);
  const common = [...new Set(queryTokens.filter(token => candidateSet.has(token)))];
  if (!common.length) return 0;

  const coverage = common.length / queryTokens.length;
  const density = common.length / candidateSet.size;
  let score = (coverage * 0.8) + (density * 0.2);

  const q = String(queryText || '').toLowerCase();
  const c = String(candidateText || '').toLowerCase();
  if (q && c && (q.includes(c) || c.includes(q))) score += 0.15;
  return Math.min(score, 1);
}

function pickBestTokenMatch(message, items, toText, minScore = 0.55) {
  let best = null;
  let bestScore = 0;

  for (const item of items || []) {
    const score = computeTokenMatchScore(message, toText(item));
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }

  return best && bestScore >= minScore ? { item: best, score: bestScore } : null;
}

const HANDBOOK_PUSHBACK_RE = /\b(you\s+(?:already\s+)?(?:have|know|got)\s+(?:that|this|the)\s+(?:info|information|answer|data)|(?:it'?s|that'?s|its|thats)\s+in\s+(?:your|the)\s+(?:handbook|system|knowledge\s*base)|check\s+(?:your|the)\s+(?:handbook|system|knowledge\s*base))\b/i;

function isHandbookPushback(message) {
  return HANDBOOK_PUSHBACK_RE.test(String(message || '').trim());
}

function getLastUserMessage(history = []) {
  if (!Array.isArray(history) || !history.length) return '';
  for (let i = history.length - 1; i >= 0; i--) {
    const u = String(history[i]?.user || '').trim();
    if (u && !isHandbookPushback(u) && !isCorrectionOrNegation(u)) return u;
  }
  return '';
}

function isLikelyFollowUp(message) {
  const text = String(message || '').trim();
  if (!text) return false;
  if (isCorrectionOrNegation(text) || isCasualChitchat(text)) return false;
  if (isHandbookPushback(text)) return true;
  if (FOLLOW_UP_RE.test(text)) return true;

  // Short 1-2 word messages (or brief 1-3 word bare interrogatives like "who?" / "where?")
  // inherit context only when they contain a topical clue instead of a standalone full question.
  const tokenCount = text.split(/\s+/).filter(Boolean).length;
  if (tokenCount <= 2) {
    return /^(who|what|when|where|why)\??$/i.test(text) ||
      /\b(and|more|next|floor|wing|office|dean|director|head|steps?|details?|schedule|event|events|doc|docs|form|template|price|fee|fees|bsit|bsba|bsentrep|bsfm|bsafm|bshm|bsed|bspsych|dit|registrar|cashier|library|gym|clinic|guidance)\b/i.test(text);
  }
  return false;
}

function buildContextualQuery(message, history = []) {
  const current = String(message || '').trim();
  if (!current || isCorrectionOrNegation(current) || isCasualChitchat(current) || !Array.isArray(history) || !history.length || !isLikelyFollowUp(current)) {
    return current;
  }

  const lastUser = getLastUserMessage(history);
  if (isHandbookPushback(current) && lastUser) {
    return lastUser;
  }

  const lastTurn = [...history].reverse().find(turn =>
    String(turn?.user || '').trim() || String(turn?.bot || '').trim()
  );
  if (!lastTurn) return current;

  const prevUser = String(lastTurn.user || '').trim() || lastUser;
  const lastBot = String(lastTurn.bot || '').trim().replace(/\s+/g, ' ');
  const isFallbackBot = /specific information isn'?t in my handbook|don'?t have specific information/i.test(lastBot);
  const botSnippet = (!isFallbackBot && lastBot) ? lastBot.slice(0, 180) : '';
  const parts = [current];

  if (prevUser && !current.toLowerCase().includes(prevUser.toLowerCase())) {
    parts.push(`Context: ${prevUser}`);
  }
  if (botSnippet) {
    parts.push(`Previous answer: ${botSnippet}`);
  }

  return parts.join(' | ');
}

// ── Context fetchers (one per module) ─────────────────────────────────────────
async function fetchDocuments(message, user) {
  const kw = extractMeaningfulDocKeywords(message, DOC_SEARCH_STOP_WORDS);
  try {
    let rows = [];
    if (kw.length > 0) {
      const params = kw.map(w => `%${escapeLike(w)}%`);
      const cond = kw.map((_, i) => `(dt.title LIKE $${i + 1} OR dt.description LIKE $${i + 1} OR dt.file_name LIKE $${i + 1})`).join(' OR ');
      const visibilitySql = getDocumentVisibilitySql(user, params);
      const r = await pool.query(
        `SELECT dt.title, dt.file_name, dc.name as category
         FROM document_templates dt
         LEFT JOIN document_categories dc ON dc.id = dt.category_id
         WHERE ${visibilitySql} AND (${cond}) ORDER BY dt.title ASC LIMIT 5`,
        params
      );
      rows = r.rows;
    } else if (/\b(document|template|form|file)s?\b/i.test(String(message || ''))) {
      const params = [];
      const visibilitySql = getDocumentVisibilitySql(user, params);
      const r = await pool.query(
        `SELECT dt.title, dt.file_name, dc.name as category
         FROM document_templates dt
         LEFT JOIN document_categories dc ON dc.id = dt.category_id
         WHERE ${visibilitySql} ORDER BY dc.name ASC, dt.title ASC LIMIT 10`,
        params
      );
      rows = r.rows;
    }
    return rows;
  } catch (e) { console.error('[ctx:docs]', e.message); return []; }
}

async function fetchEvents(message, user) {
  const sw = new Set(['when','what','where','which','the','event','events','that','this','for','about','happening','upcoming','schedule','is','are','any']);
  const kw = extractKeywords(message, sw);
  try {
    let rows = [];
    if (kw.length > 0) {
      const params = kw.map(w => `%${w}%`);
      const cond = kw.map((_, i) => `(e.title LIKE $${i+1} OR e.description LIKE $${i+1} OR e.location LIKE $${i+1})`).join(' OR ');
      const visibilitySql = getEventVisibilitySql(user, params, 'e');
      const r = await pool.query(
        `SELECT e.title, e.description, e.location, e.event_date, e.start_time, e.end_time, e.department
         FROM events e WHERE ${visibilitySql} AND (${cond})
         ORDER BY ABS(DATEDIFF(e.event_date, CURRENT_DATE)) ASC LIMIT 5`,
        params
      );
      rows = r.rows;
    }
    if (rows.length === 0) {
      const params = [];
      const visibilitySql = getEventVisibilitySql(user, params, 'e');
      const r = await pool.query(
        `SELECT e.title, e.description, e.location, e.event_date, e.start_time, e.end_time, e.department
         FROM events e WHERE ${visibilitySql} AND e.event_date >= CURRENT_DATE
         ORDER BY e.event_date ASC LIMIT 5`,
        params
      );
      rows = r.rows;
    }
    return rows;
  } catch (e) { console.error('[ctx:events]', e.message); return []; }
}

async function fetchAnnouncements(message, user) {
  const sw = new Set(['announcement','announcements','any','bulletin','from','latest','list','memo','new','news','notice','recent','show','tell','the','update','updates','what','which']);
  const kw = extractKeywords(message, sw);
  try {
    let rows = [];
    if (kw.length > 0) {
      const params = kw.map(w => `%${w}%`);
      const cond = kw
        .map((_, i) => `(a.title LIKE $${i + 1} OR a.content LIKE $${i + 1} OR a.department LIKE $${i + 1})`)
        .join(' OR ');
      const score = kw
        .map((_, i) => `
          CASE
            WHEN a.title LIKE $${i + 1} THEN 4
            WHEN a.department LIKE $${i + 1} THEN 3
            WHEN a.content LIKE $${i + 1} THEN 1
            ELSE 0
          END
        `)
        .join(' + ');

      const visibilitySql = getAnnouncementVisibilitySql(user, params, 'a');

      const r = await pool.query(
        `SELECT a.title, a.content, a.department, a.created_at, (${score}) AS relevance
         FROM announcements a
         WHERE ${visibilitySql} AND (${cond})
         ORDER BY relevance DESC, a.is_pinned DESC, a.created_at DESC
         LIMIT 5`,
        params
      );
      rows = r.rows;
    }

    if (rows.length === 0) {
      const params = [];
      const visibilitySql = getAnnouncementVisibilitySql(user, params, 'a');
      const r = await pool.query(
        `SELECT a.title, a.content, a.department, a.created_at
         FROM announcements a
         WHERE ${visibilitySql}
         ORDER BY a.is_pinned DESC, a.created_at DESC
         LIMIT 5`,
        params
      );
      rows = r.rows;
    }
    return rows;
  } catch (e) { console.error('[ctx:announcements]', e.message); return []; }
}

async function fetchLostFound(message, user) {
  const sw = new Set([
    'lost','found','missing','item','items','where','what','about','report','reports','any','the','was','been','someone','looking','for',
    'ano','anong','ano-ano','anu-ano','ang','mga','yung','na','sa','ba','may','meron','mayroon','nawala','nawawala','nalost','na-lost',
    'nahanap','nakita','gamit','patingin','tingin','list','show','view','lahat'
  ]);
  const kw = extractKeywords(message, sw);
  const isRestricted = user && (user.role === 'student' || user.role === 'faculty' || user.role === 'guest');
  const typeFilter = isRestricted ? " AND lf.type = 'lost'" : "";
  try {
    let rows = [];
    if (kw.length > 0) {
      const cond = kw.map((_, i) => `(lf.item_name LIKE $${i+1} OR lf.description LIKE $${i+1} OR lf.category LIKE $${i+1})`).join(' OR ');
      const r = await pool.query(
        `SELECT lf.type, lf.item_name, lf.description, lf.category, lf.location_found, lf.date_reported, lf.contact_info
         FROM lost_found lf WHERE lf.status = 'open' AND lf.approved = true AND (lf.is_archived = false OR lf.is_archived IS NULL)${typeFilter} AND (${cond})
         ORDER BY lf.date_reported DESC, lf.created_at DESC LIMIT 5`,
        kw.map(w => `%${w}%`)
      );
      rows = r.rows;
    }
    if (rows.length === 0) {
      const r = await pool.query(
        `SELECT type, item_name, description, category, location_found, date_reported
         FROM lost_found WHERE status = 'open' AND approved = true AND (is_archived = false OR is_archived IS NULL)${isRestricted ? " AND type = 'lost'" : ""} ORDER BY date_reported DESC, created_at DESC LIMIT 5`
      );
      rows = r.rows;
    }
    return rows;
  } catch (e) { console.error('[ctx:lostfound]', e.message); return []; }
}

async function fetchFaculty(message) {
  const sw = new Set(['where','what','who','when','professor','faculty','teacher','instructor','the','sir','maam','available','status','room','office','is','are']);
  const kw = extractKeywords(message, sw);
  const statusFilter = detectFacultyStatusFilter(message);
  try {
    let rows = [];
    if (kw.length > 0 || statusFilter) {
      const params = [];
      const keywordConds = [];
      const scoreParts = [];

      for (const word of kw) {
        const pattern = `%${word}%`;
        params.push(pattern);
        const p = `$${params.length}`;
        keywordConds.push(
          `(u.first_name LIKE ${p}
            OR u.last_name LIKE ${p}
            OR COALESCE(u.department, '') LIKE ${p}
            OR COALESCE(u.position, '') LIKE ${p}
            OR COALESCE(u.faculty_status_note, '') LIKE ${p}
            OR COALESCE(u.faculty_status_room, '') LIKE ${p})`
        );
        scoreParts.push(`CASE WHEN u.last_name LIKE ${p} THEN 4 ELSE 0 END`);
        scoreParts.push(`CASE WHEN u.first_name LIKE ${p} THEN 4 ELSE 0 END`);
        scoreParts.push(`CASE WHEN COALESCE(u.department, '') LIKE ${p} THEN 3 ELSE 0 END`);
        scoreParts.push(`CASE WHEN COALESCE(u.position, '') LIKE ${p} THEN 2 ELSE 0 END`);
        scoreParts.push(`CASE WHEN COALESCE(u.faculty_status_room, '') LIKE ${p} THEN 2 ELSE 0 END`);
        scoreParts.push(`CASE WHEN COALESCE(u.faculty_status_note, '') LIKE ${p} THEN 1 ELSE 0 END`);
      }

      let statusClause = '';
      if (statusFilter) {
        params.push(statusFilter);
        const p = `$${params.length}`;
        statusClause = ` AND u.faculty_status = ${p}`;
        scoreParts.push(`CASE WHEN u.faculty_status = ${p} THEN 3 ELSE 0 END`);
      }

      const keywordWhere = keywordConds.length ? ` AND (${keywordConds.join(' OR ')})` : '';
      const relevance = scoreParts.length ? scoreParts.join(' + ') : '0';
      const r = await pool.query(
        `SELECT u.first_name, u.last_name, u.department, u.position,
           u.faculty_status, u.faculty_status_room, u.faculty_status_note, u.faculty_status_updated_at,
           (${relevance}) AS relevance
         FROM users u
         WHERE u.role = 'faculty'
           AND u.is_active = true${keywordWhere}${statusClause}
         ORDER BY relevance DESC, u.last_name ASC
         LIMIT 8`,
        params
      );
      rows = r.rows;
    }
    if (rows.length === 0) {
      const params = [];
      let where = `role = 'faculty' AND is_active = true`;
      if (statusFilter) {
        params.push(statusFilter);
        where += ` AND faculty_status = $1`;
      }
      const r = await pool.query(
        `SELECT first_name, last_name, department, position,
           faculty_status, faculty_status_room, faculty_status_note
         FROM users
         WHERE ${where}
         ORDER BY last_name ASC
         LIMIT 10`,
        params
      );
      rows = r.rows;
    }
    return rows;
  } catch (e) { console.error('[ctx:faculty]', e.message); return []; }
}

function parseDateFromMessage(message) {
  if (!message) return null;
  const msg = message.toLowerCase().trim();
  const today = new Date();
  
  // Relative date keywords
  if (/\btoday\b|\bngayong\s*araw\b/.test(msg)) {
    return today.toISOString().split('T')[0];
  }
  if (/\btomorrow\b|\bbukas\b/.test(msg)) {
    const tomorrow = new Date();
    tomorrow.setDate(today.getDate() + 1);
    return tomorrow.toISOString().split('T')[0];
  }
  if (/\byesterday\b|\bkahapon\b/.test(msg)) {
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    return yesterday.toISOString().split('T')[0];
  }

  // Month-day map for absolute dates
  const months = {
    january: 1, jan: 1, enero: 1,
    february: 2, feb: 2, pebrero: 2,
    march: 3, mar: 3, marso: 3,
    april: 4, apr: 4, abril: 4,
    may: 5, mayo: 5,
    june: 6, jun: 6, hunyo: 6,
    july: 7, jul: 7, hulyo: 7,
    august: 8, aug: 8, agosto: 8,
    september: 9, sep: 9, sept: 9, setyembre: 9,
    october: 10, oct: 10, oktubre: 10,
    november: 11, nov: 11, nobyembre: 11,
    december: 12, dec: 12, disyembre: 12
  };

  const monthNamesPattern = Object.keys(months).join('|');
  
  // Format: "May 2 2026", "may 2", "may 2nd, 2026"
  const monthDayYearRegex = new RegExp(`\\b(${monthNamesPattern})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s*,?\\s*(\\d{4}))?`, 'i');
  const mMatch = msg.match(monthDayYearRegex);
  if (mMatch) {
    const monthName = mMatch[1].toLowerCase();
    const month = months[monthName];
    const day = parseInt(mMatch[2]);
    let year = mMatch[3] ? parseInt(mMatch[3]) : today.getFullYear();
    
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
  }

  // Format: "2 of May 2026", "2nd of may"
  const dayOfMonthRegex = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${monthNamesPattern})\\b(?:\\s*,?\\s*(\\d{4}))?`, 'i');
  const dMatch = msg.match(dayOfMonthRegex);
  if (dMatch) {
    const day = parseInt(dMatch[1]);
    const monthName = dMatch[2].toLowerCase();
    const month = months[monthName];
    let year = dMatch[3] ? parseInt(dMatch[3]) : today.getFullYear();
    
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
  }

  // Format: YYYY-MM-DD or MM/DD/YYYY or MM-DD-YYYY
  const numericDateRegex = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b|\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/;
  const numMatch = msg.match(numericDateRegex);
  if (numMatch) {
    if (numMatch[1]) {
      return `${numMatch[1]}-${numMatch[2].padStart(2, '0')}-${numMatch[3].padStart(2, '0')}`;
    } else {
      return `${numMatch[6]}-${numMatch[4].padStart(2, '0')}-${numMatch[5].padStart(2, '0')}`;
    }
  }

  return null;
}

// ── Queueing context fetcher ──────────────────────────────────────────────────
async function fetchQueueing(message) {
  try {
    const officesRes = await pool.query(`
      SELECT o.id, o.name, o.code, o.operating_hours,
        COUNT(CASE WHEN t.status = 'waiting' THEN 1 END) AS waiting_count,
        COUNT(CASE WHEN t.status IN ('called', 'serving') THEN 1 END) AS serving_count,
        (
          SELECT ticket_number FROM queue_tickets
          WHERE office_id = o.id AND status IN ('called', 'serving') AND queue_date = CURRENT_DATE
          ORDER BY called_at DESC LIMIT 1
        ) AS now_serving
      FROM queue_offices o
      LEFT JOIN queue_tickets t ON t.office_id = o.id AND t.queue_date = CURRENT_DATE
      WHERE o.is_active = true
      GROUP BY o.id, o.name, o.code, o.operating_hours
      ORDER BY o.name ASC
    `);

    // Target tomorrow or specific date
    const targetDate = parseDateFromMessage(message) || (() => {
      const tmrw = new Date();
      tmrw.setDate(tmrw.getDate() + 1);
      if (tmrw.getDay() === 0) tmrw.setDate(tmrw.getDate() + 1);
      return tmrw.toISOString().split('T')[0];
    })();

    const officesWithSlots = [];
    for (const off of officesRes.rows) {
      const bookedRes = await pool.query(
        `SELECT DATE_FORMAT(appointment_at, '%H:%i') as time FROM queue_appointments WHERE office_id = ? AND DATE(appointment_at) = DATE(?) AND status IN ('booked', 'checked_in')`,
        [off.id, targetDate]
      ).catch(() => ({ rows: [] }));
      const usedTimes = new Set(bookedRes.rows.map(r => r.time));

      const slots = [];
      for (let m = 8 * 60; m < 17 * 60; m += 15) {
        if (m >= 12 * 60 && m < 13 * 60) continue;
        const slot = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        if (!usedTimes.has(slot)) slots.push(slot);
      }

      officesWithSlots.push({
        id: off.id,
        name: off.name,
        code: off.code,
        waiting_count: parseInt(off.waiting_count || 0, 10),
        serving_count: parseInt(off.serving_count || 0, 10),
        now_serving: off.now_serving || null,
        target_date: targetDate,
        available_slots: slots.slice(0, 8),
        total_slots_available: slots.length,
      });
    }

    return officesWithSlots;
  } catch (e) {
    console.error('[ctx:queueing]', e.message);
    return [];
  }
}

// ── Unified context fetcher ───────────────────────────────────────────────────
async function getAllModuleContexts(message, user) {
  const tasks = [];
  if (MODULE_RE.documents.test(message))     tasks.push(['documents',     fetchDocuments(message, user)]);
  if (MODULE_RE.announcements.test(message)) tasks.push(['announcements', fetchAnnouncements(message, user)]);

  if (user.role !== 'guest') {
    if (MODULE_RE.events.test(message))        tasks.push(['events',        fetchEvents(message, user)]);
  }
  if (MODULE_RE.lostfound.test(message))     tasks.push(['lostfound',     fetchLostFound(message, user)]);
  if (MODULE_RE.faculty.test(message))       tasks.push(['faculty',       fetchFaculty(message)]);
  if (MODULE_RE.loading.test(message))       tasks.push(['loading',       Promise.resolve([{ role: user.role }])]);
  if (MODULE_RE.queueing.test(message))      tasks.push(['queueing',      fetchQueueing(message)]);

  const settled = await Promise.all(tasks.map(([k, p]) => p.then(r => [k, r])));
  const doc_context = [], live_data = {};
  settled.forEach(([key, data]) => {
    if (!data.length) return;
    if (key === 'documents') doc_context.push(...data);
    else live_data[key] = data;
  });
  return { doc_context, live_data };
}

// ── Loading request instructions (role-aware) ─────────────────────────────────
const LOADING_ANSWER_FACULTY = `**How to Submit a Teaching Load Request**

1. Go to **Teaching Schedule** in the sidebar.
2. Select the **Term** (Summer / 1st Semester / 2nd Semester).
3. Filter by **Subject Type** and **Program** to narrow down available subjects.
4. Pick your **Subject Offering** — only unassigned, available slots appear.
5. Add optional **Remarks** for the admin reviewer, then click **Submit Request**.

Your request is saved as **Pending** and appears under **My Requests** below the form.

**Request status guide:**
- 🟡 **Pending** — waiting for admin review
- 🟢 **Approved** — assigned to you; visible on the shared timetable
- 🔴 **Rejected** — not granted; check admin remarks
- 🔵 **Returned for revision** — admin needs changes before re-submitting

You can **Withdraw** any pending request using the button beside it.

The **Approved Schedules** timetable (TIME × MON–SAT grid) at the bottom of the page shows all taken slots so you can plan your request accordingly.`;

const LOADING_ANSWER_ADMIN = `**How to Manage Faculty Loading Requests**

**Step 1 — Set Up Offerings** *(do this first, before faculty can request)*
1. Go to **Loading Requests** (Administration section in the sidebar).
2. Click the **Offerings** tab and select the Term.
3. Fill in Subject Type, Program, Subject, Section, Day, Start Time, End Time, and Room.
4. Click **Add Offering**. The system blocks double-booking the same room or section at overlapping times.

**Step 2 — Review Requests**
1. Click the **Requests** tab.
2. Requests are grouped by offering. Contested offerings (multiple faculty want the same slot) are highlighted.
3. Expand each faculty entry to see their name, department, position, and credentials ("View credentials").
4. Use the action buttons:
   - **Approve** — assigns the load; auto-rejects all other pending requests for that offering; updates the timetable instantly.
   - **Return** — sends back to faculty for revision (a note is required).
   - **Reject** — rejects with optional remarks.

Note: The system runs hard conflict checks on approval (faculty overlap, room clash, section clash). If a conflict exists, the approval is blocked with a specific message.

**Step 3 — Timetable**
Click the **Timetable** tab to see all approved loads in a weekly TIME × MON–SAT grid for the selected term.

**Export**
Click **Export approved** to download a CSV of all approved faculty loads.`;

// ── Direct answer builder (bypasses AI for well-known lookups) ────────────────
function buildDirectAnswer(message, doc_context, live_data) {
  if (isCorrectionOrNegation(message)) return null;
  const msgUp = message.toUpperCase();
  const msgLo = message.toLowerCase();
  const queryTokens = tokenizeForMatch(message);
  const isLatestAnnouncementQuery = /\b(latest|recent|new|announcement|announcements|news|update|updates)\b/i.test(message);
  const isLatestEventQuery = /\b(upcoming|next|latest|recent|event|events|calendar|activity|activities)\b/i.test(message);
  const isDocumentListQuery = /\b(list|show|find|available|what|which)\b.*\b(file|files|form|forms|template|templates|document|documents)\b/i.test(message);
  const isFacultyStatusQuery = /\b(available|availability|in office|in class|unavailable|professor locator|faculty status)\b/i.test(message);

  // Loading request instructions — answered directly, role-aware
  if (live_data.loading?.length) {
    const role = live_data.loading[0]?.role;
    const isAdminLike = role === 'admin' || role === 'superadmin';
    const isFacultyRole = role === 'faculty';
    const isLoadingQuery = MODULE_RE.loading.test(message);

    if (isLoadingQuery) {
      if (isAdminLike) return LOADING_ANSWER_ADMIN;
      if (isFacultyRole) return LOADING_ANSWER_FACULTY;
    }
  }

  if (doc_context.length) {
    const hits = doc_context.filter(d =>
      msgUp.includes(d.title.toUpperCase()) ||
      (d.file_name && msgUp.includes(d.file_name.replace(/\.[^.]+$/, '').toUpperCase()))
    );
    if (hits.length) {
      const cat = hits[0].category;
      const list = hits.map(d => `- **${d.title}**${d.category ? ` - ${d.category}` : ''}`).join('\n');
      return `You can find it in the **Document Templates** section.\n\nNavigation: sidebar menu -> **Document Templates**${cat ? ` -> **${cat}** category` : ''}.\n\n${list}\n\nClick the download button next to the file.`;
    }

    const bestDoc = pickBestTokenMatch(
      message,
      doc_context,
      d => `${d.title || ''} ${d.file_name || ''} ${d.category || ''}`,
      0.5
    );
    if (bestDoc) {
      const doc = bestDoc.item;
      const cat = doc.category;
      return `You can find **${doc.title}** in the **Document Templates** section.\n\nNavigation: sidebar menu -> **Document Templates**${cat ? ` -> **${cat}** category` : ''}.\n\nClick the download button next to the file.`;
    }

    if (isDocumentListQuery) {
      const list = doc_context
        .slice(0, 5)
        .map(d => `- **${d.title}**${d.category ? ` - ${d.category}` : ''}`)
        .join('\n');
      return `These files are available in **Document Templates**:\n\n${list}\n\nOpen the sidebar menu -> **Document Templates** and click the download button next to the file you need.`;
    }
  }

  if (live_data.events?.length) {
    const hit = live_data.events.find(e => msgLo.includes(e.title.toLowerCase()));
    const bestEvent = pickBestTokenMatch(
      message,
      live_data.events,
      e => `${e.title || ''} ${e.description || ''} ${e.location || ''} ${e.department || ''}`,
      0.5
    );
    const event = hit || bestEvent?.item;
    if (event && !/\b(upcoming|latest|recent|next)\b/.test(msgLo)) {
      const d = new Date(event.event_date);
      const dateStr = d.toLocaleDateString('en-PH', { weekday:'long', month:'long', day:'numeric', year:'numeric' });
      const timeStr = event.start_time ? `${formatTime(event.start_time)}${event.end_time ? ' - ' + formatTime(event.end_time) : ''}` : '';
      return `**${event.title}**\n\nDate: ${dateStr}${timeStr ? `\nTime: ${timeStr}` : ''}${event.location ? `\nLocation: ${event.location}` : ''}${event.department ? `\nDepartment: ${event.department}` : ''}${event.description ? `\n\n${event.description.slice(0, 200)}${event.description.length > 200 ? '...' : ''}` : ''}\n\nFind it on **Event Calendar** from the sidebar menu.`;
    }

    if (isLatestEventQuery) {
      const list = live_data.events.slice(0, 3).map(e => {
        const dateStr = new Date(e.event_date).toLocaleDateString('en-PH', {
          weekday: 'short',
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        });
        const timeStr = e.start_time ? ` at ${formatTime(e.start_time)}` : '';
        const locStr = e.location ? `, ${e.location}` : '';
        return `- **${e.title}** - ${dateStr}${timeStr}${locStr}`;
      }).join('\n');
      return `Here are the upcoming events I found:\n\n${list}\n\nOpen **Event Calendar** from the sidebar menu to see the full list.`;
    }
  }

  if (live_data.announcements?.length) {
    const bestAnnouncement = pickBestTokenMatch(
      message,
      live_data.announcements,
      a => `${a.title || ''} ${a.content || ''} ${a.department || ''}`,
      0.5
    );

    if (bestAnnouncement && !/\b(latest|recent|new)\b/.test(msgLo)) {
      const ann = bestAnnouncement.item;
      const createdAt = ann.created_at
        ? new Date(ann.created_at).toLocaleDateString('en-PH', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          })
        : null;
      return `**${ann.title}**${ann.department ? `\nDepartment: ${ann.department}` : ''}${createdAt ? `\nPosted: ${createdAt}` : ''}${ann.content ? `\n\n${ann.content.slice(0, 240)}${ann.content.length > 240 ? '...' : ''}` : ''}\n\nYou can view it on **Announcements** from the sidebar menu.`;
    }

    if (isLatestAnnouncementQuery) {
      const list = live_data.announcements.slice(0, 3).map(a => {
        const createdAt = a.created_at
          ? new Date(a.created_at).toLocaleDateString('en-PH', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })
          : '';
        const dept = a.department ? ` [${a.department}]` : '';
        return `- **${a.title}**${dept}${createdAt ? ` - ${createdAt}` : ''}`;
      }).join('\n');
      return `Here are the latest announcements I found:\n\n${list}\n\nOpen **Announcements** from the sidebar menu for the full posts.`;
    }
  }

  if (live_data.lostfound?.length) {
    const hits = live_data.lostfound
      .map(lf => ({
        ...lf,
        _score: computeTokenMatchScore(
          message,
          `${lf.item_name || ''} ${lf.description || ''} ${lf.category || ''} ${lf.location_found || ''}`
        ),
      }))
      .filter(lf => lf._score >= 0.45)
      .sort((a, b) => b._score - a._score)
      .slice(0, 3);

    if (hits.length) {
      const list = hits.map(lf =>
        `- [**${lf.type.toUpperCase()}**] **${lf.item_name}**${lf.location_found ? ' - ' + lf.location_found : ''}${lf.description ? '\n  ' + lf.description.slice(0, 80) : ''}`
      ).join('\n');
      return `Matching reports in **Lost & Found**:\n\n${list}\n\nGo to sidebar menu -> **Lost & Found** for full details and contact info.`;
    }
  }

  if (live_data.faculty?.length) {
    const hits = live_data.faculty.filter(f =>
      msgLo.includes((f.first_name || '').toLowerCase()) ||
      msgLo.includes((f.last_name || '').toLowerCase()) ||
      computeTokenMatchScore(message, `${f.first_name || ''} ${f.last_name || ''}`) >= 0.7
    );
    if (hits.length) {
      const list = hits.map(f => {
        const s = f.faculty_status;
        const label = s === 'in_class' ? 'In Class' : s === 'in_office' ? 'In Office' : s === 'available' ? 'Available' : 'Unavailable';
        const room = f.faculty_status_room ? ` - Room ${f.faculty_status_room}` : '';
        const note = f.faculty_status_note ? ` (${f.faculty_status_note})` : '';
        return `- **${f.first_name} ${f.last_name}** (${f.department || 'Faculty'}) - ${label}${room}${note}`;
      }).join('\n');
      return `Real-time status from the **Professor Locator**:\n\n${list}\n\nCheck the live locator on the **Announcements** page from the sidebar menu.`;
    }

    if (isFacultyStatusQuery) {
      let rows = live_data.faculty;
      if (/\bin office\b/.test(msgLo)) rows = rows.filter(f => f.faculty_status === 'in_office');
      else if (/\bin class\b/.test(msgLo)) rows = rows.filter(f => f.faculty_status === 'in_class');
      else if (/\bunavailable\b/.test(msgLo)) rows = rows.filter(f => f.faculty_status === 'unavailable');
      else if (/\bavailable\b/.test(msgLo)) rows = rows.filter(f => f.faculty_status === 'available');

      const deptTokens = queryTokens.filter(token =>
        live_data.faculty.some(f => String(f.department || '').toLowerCase().includes(token))
      );
      if (deptTokens.length) {
        rows = rows.filter(f =>
          deptTokens.some(token => String(f.department || '').toLowerCase().includes(token))
        );
      }

      if (rows.length) {
        const list = rows.slice(0, 6).map(f => {
          const label = f.faculty_status === 'in_class'
            ? 'In Class'
            : f.faculty_status === 'in_office'
              ? 'In Office'
              : f.faculty_status === 'available'
                ? 'Available'
                : 'Unavailable';
          const room = f.faculty_status_room ? ` - Room ${f.faculty_status_room}` : '';
          return `- **${f.first_name} ${f.last_name}** (${f.department || 'Faculty'}) - ${label}${room}`;
        }).join('\n');
        return `Here is the current faculty status I found:\n\n${list}\n\nYou can also open the **Professor Locator** on the **Announcements** page from the sidebar menu.`;
      }
    }
  }

  if (live_data.queueing?.length) {
    const isSlotsQuery = /\b(slot|slots|available time|time slot|available appointment|when can I book|anong oras|schedule an appointment)\b/i.test(message);
    const isCountQuery = /\b(how many|ilan|waiting|in queue|now serving|current queue|status|pila|line)\b/i.test(message);

    if (isSlotsQuery || isCountQuery || MODULE_RE.queueing.test(message)) {
      const parts = [];
      parts.push(`**Real-time Office Queue & Appointment Status**:\n`);

      live_data.queueing.forEach(o => {
        parts.push(`- **${o.name}** (${o.code}):`);
        parts.push(`  • **Now Calling**: ${o.now_serving ? `\`${o.now_serving}\`` : 'Counter Ready'}`);
        parts.push(`  • **Waiting in Queue**: ${o.waiting_count} ticket(s)`);
        if (o.total_slots_available > 0) {
          parts.push(`  • **Available Appointment Slots (${o.target_date})**: ${o.total_slots_available} slots open (e.g., ${o.available_slots.slice(0, 5).join(', ')}...)`);
        } else {
          parts.push(`  • **Available Appointment Slots (${o.target_date})**: Fully booked or closed`);
        }
      });

      parts.push(`\n*To get a queue ticket or book an appointment, go to **Queueing** in the sidebar.*`);
      return parts.join('\n');
    }
  }


  // ── Institutional Identity & Core Statements Direct Answers ──────────────
  if (/\b(vision|anong vision|ano ang vision)\b/i.test(msgLo)) {
    return `### **Polytechnic University of the Philippines (PUP) — Vision**

🏛️ **Primary Institutional Vision:**
> **"A Leading Comprehensive Polytechnic University in Asia"**

📖 **PUP Student Handbook (2019 Revised Edition) Vision:**
> **"Clearing the paths while laying new foundations to transform the Polytechnic University of the Philippines into an epistemic community."**

---
💡 **Overview:**
PUP's vision establishes the university as an academic pacesetter and epistemic community committed to advancing high-caliber polytechnic education, research excellence, and national development across Asia.`;
  }

  if (/\b(mission|anong mission|ano ang mission)\b/i.test(msgLo)) {
    return `### **Polytechnic University of the Philippines (PUP) — Mission**

> **"Advance An Inclusive, Equitable, And Globally Relevant Polytechnic Education Towards National Development"**

---
PUP advances this mission by providing democratized access to quality polytechnic education, producing globally competitive graduates, conducting high-impact research, and spearheading nation-building initiatives.`;
  }

  if (/\b(core\s*values?|inspired|mula sa['’]?yo)\b/i.test(msgLo)) {
    return `### **PUP Core Values (I - N - S - P - I - R - E - D)**

* **I** — **Integrity and Accountability**
* **N** — **Nationalism**
* **S** — **Sense of Service**
* **P** — **Passion for Learning and Innovation**
* **I** — **Inclusivity**
* **R** — **Respect for Human Rights and the Environment**
* **E** — **Excellence**
* **D** — **Democracy**

⭐ **Guiding Principle / Motto:**
*“Mula sa’yo, Para sa Bayan”* / *“Gagamitin ang Karunungan, Mula Sa 'yo Para sa Bayan”*`;
  }

  if (/\b(strategic\s*(goals?|objectives?)|8-point\s*agenda|11 strategic goals|pillars?)\b/i.test(msgLo)) {
    return `### **PUP Strategic Goals & Strategic Objectives**

🏛️ **Institutional Strategic Goals (11 Goals across 3 Pillars):**
* **Pillar 1: Teaching and Learning**
  * **SG 1:** Innovative Curricula and Instruction
  * **SG 2:** Empowered, Expert, and Productive Faculty Members
  * **SG 3:** Holistic Student Development
* **Pillar 2: Research and Extension**
  * **SG 4:** Intensified Research Innovation, Dissemination, and Utilization
  * **SG 5:** Strengthened Sustainable and Impactful Extension Program
  * **SG 6:** Expanded Research and Extension Networks with Local, National, and International Partners
* **Pillar 3: Internal Governance**
  * **SG 7:** Transformational University Leadership
  * **SG 8:** Judicious and Ethical Stewardship of Physical and Financial Resources
  * **SG 9:** Effective and Efficient Human Resource Management
  * **SG 10:** Excellent Citizen/Client Satisfaction
  * **SG 11:** Smart Campuses

📖 **PUP Student Handbook 8-Point Agenda:**
1. Pursuing academic excellence through disciplinal integrity
2. Embedding a culture of research
3. Insuring transparency and participatoriness in giving rewards and sanctions
4. Modernizing and upgrading of physical facilities, equipment, library, and campus development
5. Reconceptualizing academic freedom
6. Institutionalizing civil society engagement and involved Extension Service Program
7. Assuring transparency in fiscal responsibility
8. Assessing institutional processes and reviewing critically and rationally the organization`;
  }

  if (/\b(quality\s*policy|patakarang\s*kalidad)\b/i.test(msgLo)) {
    return `### **PUP Quality Policy Statement**

📜 **English (EOM-PUP-02-03):**
> "PUP, with the vision to become A Leading Comprehensive Polytechnic University in Asia shall continue to advance an inclusive, equitable and globally relevant education and provide excellent service delivery through instruction, research, extension and knowledge production.
> 
> We, the members of Sintang Paaralan, driven by our guiding principle, 'Gagamitin ang Karunungan, Mula Sa 'yo Para sa Bayan,' are committed to produce competent graduates who meet the needs and expectations of the national and international community.
> 
> PUP shall continuously improve systems and operations by promoting ethical and intellectual standards in response to the evolving educational, scientific, and technological development aligned with the institution's strategic directions."

🇵🇭 **Paninindigan ng Patakarang Kalidad ng PUP (Tagalog):**
> "Ang PUP at ang hangarin nitong maging Nangungunang Komprehensibong Politeknikong Unibersidad sa Asya ay magpapatuloy sa pagsusulong ng inklusibo, pantay, at nakasalig sa pandaigdigang edukasyon at maghahain ng hindi matatawarang paglilingkod gamit ang pagtuturo, pananaliksik, ekstensyon, at paglikha ng mga kaalaman.
> 
> Tangan ang prinsipyong 'Gagamitin ang Karunungan, Mula sa Iyo, Para sa Bayan,' kami, na kabahagi ng Sintang Paaralan, ay mananatiling tagahubog ng mga magsisipagtapos na makatutugon sa pangangailangan at inaasahan ng pambansa at pandaigdigang komunidad.
> 
> Sa pamamagitan nang pagsusulong ng etikal at intelektuwal na pamantayan, patuloy ang pagpapabuti ng PUP ng mga sistema at kaparaanan bilang tugon sa nagbabagong pang-edukasyon, pang-agham, at panteknolohiyang pag-unlad na naaayon sa estratehikong tunguhin ng institusyon."`;
  }

  if (/\b(history\s*(of|ng)?\s*(pupsj|pup\s*san\s*juan|san\s*juan)|pupsj\s*history|history\s*of\s*pupsj)\b/i.test(msgLo)) {
    return `### **Polytechnic University of the Philippines - San Juan Campus History**

📍 **Moniker:** *Tanglaw ng Bayan sa Dambana ng Kagitingan*  
⭐ **Motto:** *Iskolar ng Bayan, Para sa Bayan.*

📅 **Historical Timeline:**
* **2007 (Special Committee):** Initiated by San Juan City Mayor Joseph Victor G. Ejercito via Memorandum Order No. JVE-C-13, Series of 2007, creating a Special Committee to study establishing a public college in San Juan.
* **2007 (City Resolution No. 3):** Sangguniang Panlungsod passed City Resolution No. 3, Series of 2007 authorizing Mayor JV Ejercito to sign a MOA with PUP on December 13, 2007.
* **2008 (City Ordinance No. 6):** Passed on January 21, 2008 ("An Ordinance Establishing a PUP Campus in the City of San Juan, Metro Manila and appropriating funds thereof").
* **2008 (MOA Signing):** Signed on February 20, 2008 by Mayor JV Ejercito and PUP President Dr. Dante G. Guevarra.
* **2008 (Board of Regents Ratification):** Approved and ratified by the PUP Board of Regents under Resolution No. 613, Series of 2008 on March 14, 2008.
* **2019–Present (Republic Act 11348):** Converted into a fully regularized, state-funded campus by virtue of **Republic Act No. 11348** on July 25, 2019.

🏛️ **Four Key Pillars:** Quality Education, Inclusive Access, Community Impact, and Nation Building.`;
  }

  if (/\b(history\s*(of|ng)?\s*pup\b|when\s*was\s*pup\s*founded|manila\s*business\s*school)\b/i.test(msgLo)) {
    return `### **History of the Polytechnic University of the Philippines (PUP)**

🏛️ **Historical Milestones:**
* **October 19, 1904:** Founded as the **Manila Business School (MBS)** under G.A. O'Reilly to train individuals for government and private commercial service.
* **1908:** Renamed the **Philippine School of Commerce (PSC)** as a national secondary commercial school.
* **1952:** Converted into the **Philippine College of Commerce (PCC)** by virtue of Republic Act No. 778.
* **1962–1972:** Under President Dr. Nemesio E. Prudente, PCC experienced massive institutional and nationalist expansion, moving to the Mabini Campus in Sta. Mesa, Manila.
* **April 1, 1978:** Converted into a chartered state university and renamed **Polytechnic University of the Philippines (PUP)** under **Presidential Decree No. 1341** signed by President Ferdinand E. Marcos.
* **Today:** Known as *Tanglaw ng Bayan*, the largest state university in the Philippines by student population, with over 20+ branches and satellite campuses.`;
  }

  if (/\b(philosophy\s*(of|ng)?\s*pup|pup\s*philosophy)\b/i.test(msgLo)) {
    return `### **Philosophy of the Polytechnic University of the Philippines**

> "As a State University, the Polytechnic University of the Philippines believes that education is an instrument for the development of the citizenry and for the enhancement of nation-building. It believes that the meaningful growth and transformation of the country are best achieved in an atmosphere of brotherhood, peace, freedom, justice and a nationalist-oriented education imbued with the spirit of humanist internationalism."`;
  }

  if (/\b(imno\s*ng\s*pup|pup\s*hymn|lyrics.*(imno|sintang\s*paaralan))\b/i.test(msgLo)) {
    return `### **Imno ng PUP**
*(Komposisyon nina Siegfredo Calabig, Susan Roldan, at Raffy Amaranto)*

Sintang Paaralan, tanglaw ka ng bayan  
Pandayan ng isip ng kabataan  
Kami ay dumating na salat sa yaman  
Hanap na dunong ay iyong alay.  

Ang layunin mong makatao  
Dinarangal ang Pilipino  
Ang iyong aral, diwa, adhikang taglay  
PUP, aming gabay  
Paaralang dakila  
PUP, pinagpala.  

Gagamitin ang karunungan  
Mula sa iyo, para sa bayan.  
Ang iyong aral, diwa, adhikang taglay  
PUP, aming gabay  
Paaralang dakila  
PUP, pinagpala.`;
  }

  if (/\b(logo|meaning\s*of.*logo|star\s*and\s*circles)\b/i.test(msgLo) && /\b(pup|symbol|meaning|stand\s*for)\b/i.test(msgLo)) {
    return `### **The PUP Logo & Its Meaning**

⭐ **The Five-Pointed Star:**
* Natural golden yellow color.
* Stands for the **perfection of the human person** as well as the **search for truth**.

⚪ **The Five Concentric Circles:**
* Pure white color as a symbol of **purity**.
* Depicts **infinite wisdom**.

✨ **Quintessence:**
* Together, the five-pointed star and five concentric circles stand for **quintessence** — the highest form of quality or the most perfect example of creation.
* Background: The dark maroon and golden yellow are the traditional colors of the University.`;
  }

  // ── Student Handbook Rules Direct Answers ─────────────────────────────────
  if (/\b(grading\s*system|grading\s*scale|grade\s*equivalent|passing\s*grade|incomplete\s*grade|inc\s*grade)\b/i.test(msgLo)) {
    return `### **PUP Grading System (Student Handbook Title 5, Section 8)**

| Grade / Mark | Percentage Equivalence | Description |
| :--- | :--- | :--- |
| **1.0** | 97 – 100% | Excellent |
| **1.25** | 94 – 96% | Excellent |
| **1.5** | 91 – 93% | Very Good |
| **1.75** | 88 – 90% | Very Good |
| **2.0** | 85 – 87% | Good |
| **2.25** | 82 – 84% | Good |
| **2.5** | 79 – 81% | Satisfactory |
| **2.75** | 76 – 78% | Satisfactory |
| **3.0** | 75% | Passing |
| **5.0** | 65 – 74% | Failure |
| **Inc.** | Incomplete | Incomplete Requirements |
| **W** | Withdrawn | Officially Withdrawn |

📌 **Important Rules:**
• **Incomplete (Inc.):** Temporarily given to a student who qualifies for passing but missed a major examination or term requirement. Must be completed within **one (1) year**; otherwise it automatically converts to **5.0**.
• **Withdrawn (W):** Given upon official written withdrawal or when dropped for exceeding allowable absences. Excluded from GWA and not converted to 5.0.
• Students who obtain a passing grade cannot retake the course to improve the grade.`;
  }

  if (/\b(latin\s*honors?|graduation\s*with\s*honors?|cum\s*laude|magna\s*cum\s*laude|summa\s*cum\s*laude)\b/i.test(msgLo)) {
    return `### **PUP Graduation with Honors / Latin Honors (Title 5, Section 15)**

🏆 **GWA Cutoffs:**
* 🥇 **Summa Cum Laude:** 1.0000 to 1.1500
* 🥈 **Magna Cum Laude:** 1.1501 to 1.3500
* 🥉 **Cum Laude:** 1.3501 to 1.6000

📋 **Eligibility Requirements (All must be satisfied):**
1. Must have carried the regular prescribed academic load in each semester.
2. **No final grade lower than 2.5**, no incomplete (Inc) grade, and no withdrawn (W) mark in any academic or non-academic subject.
3. **No final grade of 5.0** in any subject.
4. Completed the degree within the normal prescribed period.
5. No record of misconduct or misbehavior during stay in the University.
6. Cleared of all financial accountabilities.

📌 **Note on Transferees & Shifters:**
* **Shifters** are eligible provided they meet academic and residency requirements.
* **Transferees** are disqualified from graduating with honors, **except** those transferring from other PUP branches and satellite campuses.`;
  }

  if (/\b(scholastic\s*delinquency|delinquency|academic\s*warning|dismissal\s*rules?)\b/i.test(msgLo)) {
    return `### **PUP Scholastic Delinquency Policy (Title 5, Section 12 & RA 10931)**

⚠️ **1. Warning:**
* Final grade of "5" in **15% or less** of registered academic units.
* Failing or Incomplete in **16% – 30%** of units: Student is warned and academic load is **reduced by 3 units**.

🟡 **2. Probation:**
* Final grade of "5" in **31% – 50%** of registered units: Student placed on probation and academic load **reduced by 6 units**.
* Two successive warnings automatically place student on probation.
* Probation is lifted if the student passes all subjects in the following semester.
* On probation for 2 successive semesters = **dropped from College rolls** (may transfer to another PUP college where qualified).
* Failing >= 50% of units while on probation = **dropped from University rolls**.

🔴 **3. Dismissal:**
* Final grade of "5" in **51% – 75%** of units = dropped from College rolls.
* Final grade of "5" in **more than 75%** of units = **permanently dismissed from the University**.

🎓 **RA 10931 Free Education Rules:**
* Failing 3 subjects in a semester or receiving a Warning for 2 consecutive semesters forfeits the Free Higher Education scholarship for the following semester (student becomes paying).`;
  }

  if (/\b(curfew|gate\s*hours?|overnight\s*stay|what\s*time\s*curfew)\b/i.test(msgLo)) {
    return `### **Campus Curfew & General Rules (Title 3, Section 11)**

🌙 **Curfew Hours:**
* **10:00 PM to 6:00 AM**
* Students are **not allowed** to stay inside the University premises beyond curfew hours (10:00 PM to 6:00 AM), Sundays (except for authorized NSTP/ROTC classes), holidays, or when classes are officially suspended.

🚫 **Unauthorized Overnight Stay Penalties (Title 9, Section 3.7):**
* 1st Offense: 1-week suspension
* 2nd Offense: 1-month suspension
* 3rd Offense: 1-semester suspension
* 4th Offense: Dismissal from the University`;
  }

  if (/\b(student\s*rights?|karapatan\s*ng\s*mag-aaral)\b/i.test(msgLo)) {
    return `### **PUP Student Rights (Title 2, Sections 1 to 6)**

1. **Fundamental Rights:** Right to quality education; non-discrimination based on disability, religion, gender orientation, political belief, pregnancy, or reformed drug status; right to safety against mental/physical threats and hazing; freedom of opinion, speech, expression, and press.
2. **Academic Rights:** Right to competent instruction and consultation hours; syllabus and grading criteria provided in week 1; objective evaluation without reprisal; academic freedom of inquiry and research.
3. **Representation Rights:** Freedom to run self-governance structures (Sentral na Konseho ng Mag-aaral - SKM) and publications; student representation in university policy bodies and the Board of Regents.
4. **Right to Organize & Associate:** Right to form student organizations, clubs, and federations; free use of campus facilities for approved student activities.
5. **Procedural Rights:** Right to due process and integrity of administrative procedures; prospective enforcement of penal rules; right to appeal.
6. **Other Rights:** Freedom from campus militarization; right to take exams despite unpaid fees (withholding clearance until cleared); right to express gender identity and showcase culture/talents.`;
  }

  if (/\b(hazing|anti-hazing|ra\s*11053|bullying|brawls?)\b/i.test(msgLo)) {
    return `### **Anti-Hazing & Anti-Bullying Policy (Title 9 & RA 11053)**

🚫 **Hazing (Republic Act No. 11053):**
* Hazing is strictly prohibited in any form.
* **Sanction:** **Immediate Expulsion** of all incumbent officers, all members present during the hazing, members who had actual knowledge, and planners; plus **revocation of organization accreditation** and criminal prosecution under RA 11053.

🛡️ **Bullying & Harassment (Title 9, Section 3.33):**
* All forms of bullying, harassment, threat, or intimidation:
  * 1st Offense: 1-month suspension
  * 2nd Offense: 1-semester suspension
  * 3rd Offense: Dismissal from the University`;
  }

  if (/\b(drug\s*testing|drug\s*abuse\s*policy|ra\s*9165|random\s*drug)\b/i.test(msgLo)) {
    return `### **PUP Anti-Drug Abuse Policy (Title 10 & RA 9165)**

🩺 **Mandatory Random Drug Testing:**
* Conducted in accordance with **RA 9165 (Comprehensive Dangerous Drugs Act of 2002)** and DDB regulations.
* Testing cost of currently enrolled students is **borne entirely by the University**.
* Administered by DOH-accredited facilities following strict protocols.

🔒 **Confidentiality & Non-Punitive Approach:**
* Drug test results are strictly confidential under the **Data Privacy Act of 2012 (RA 10173)**.
* A positive confirmatory result is **NOT a ground for expulsion or academic penalty** and is never recorded on academic transcripts.
* Students identified as drug-dependent are assisted through counseling (OCPS) and voluntary rehabilitation under a formal Leave of Absence (LOA).`;
  }

  // ── Citizen's Charter Student Services Direct Answers ─────────────────────
  if (/\b(freshman\s*admission|admission\s*requirements?|incoming\s*freshmen?)\b/i.test(msgLo) && !/\b(pupcet|iapply|passing\s*score|gwa)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Processing of Freshman Admission (PUP San Juan)**

📍 **Office:** Campus Admission and Registration Section  
💼 **Coverage:** Free Tuition & Miscellaneous Fees covered by **RA 10931 (Universal Access to Quality Tertiary Education)**. (PUPCET Fee: Php 150.00).

📋 **Who May Avail:**
1. K-12 graduates with GWA >= 82% (no prior college).
2. PEPT passers with rating >= 82% in Math, English, Science, Filipino, Araling Panlipunan.
3. ALS A&E secondary passers with Standard Score >= 100 and Essay >= 2.

📄 **Checklist of Requirements:**
1. Student Application Form 1 (SAR Form 1 - Confirmation Slip from pup.edu.ph/iApply)
2. Route and Approval Slip
3. Form 138 (Senior High School Report Card)
4. Certified True Copy of Grades 10 & 11 Cards (or verified PEPT/ALS Certificate of Rating)
5. Certification from SHS Registrar with dry seal
6. Original PSA Live Birth Certificate
7. Certificate of Good Moral Character (with dry seal)
8. Valid ID / School ID
9. Chest X-Ray result with film (valid within 6 months)
10. Medical Clearance from PUP Medical Clinic
11. 2 pcs 2"x2" colored pictures with white background and applicant name
12. One (1) long brown envelope

🚶‍♂️ **Steps:**
1. Online confirmation at pup.edu.ph/iApply (15 mins)
2. Fill out and print SAR Form 1 & Route Slip (15 mins)
3. Submit entrance credentials at Admission & Registration Office (15 mins)
4. Program interview with Head of Academic Programs (1 hr 15 mins)
5. Medical examination and clearance at Campus Clinic (2 days)
6. Claim Registration Certificate at Admission Services (10 days, 3 hrs, 45 mins)`;
  }

  if (/\b(graduation\s*application|apply.*graduation|application\s*for\s*graduation)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Application for Graduation (SIS & Non-SIS)**

📍 **Office:** Campus Admission and Registration Section  
👥 **Who May Avail:** Graduating students who completed all academic requirements and are cleared of all accountabilities.

📋 **Requirements:**
* Accomplished and printed copy of Application for Graduation through SIS (or Non-SIS form) (2 copies).
* Proof of payment (if not covered by RA 10931).

💰 **Fees (if not covered by RA 10931):**
* Graduation Fee: Php 600.00
* Diploma: Php 200.00
* Certificate of Graduation: Php 150.00
* Documentary Stamp Tax: Php 90.00
* **Total Non-Engineering:** Php 1,590.00 | **Total Engineering:** Php 1,690.00

⏱️ **Total Processing Time:** 2 working days and 41 minutes.`;
  }

  if (/\b(correction\s*of\s*grade|completion\s*of\s*incomplete|inc\s*completion|late\s*reporting\s*of\s*grade)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Correction of Grade & Completion of Incomplete (Inc)**

📍 **Office:** Campus Admission and Registration Section  
⏱️ **Strict Deadlines:**
* **Correction of Entry:** Must be filed within **ONE (1) SEMESTER** upon receipt of grade.
* **Completion of Incomplete (Inc.):** Must be completed within **ONE (1) YEAR** from end of term; otherwise grade lapses to "5.00" or No Credit (N).
* **Late Reporting of Grade:** Must be accomplished within 1 year.

📄 **Requirements:**
1. Accomplished Completion Form (3 copies, downloadable from PUP website)
2. Photocopy of Class Record of the Faculty
3. Notarized Affidavit for Change of Grade signed by Professor
4. Proof of payment (Cashier's Office)
5. Official Logbook

💰 **Fee:** Php 30.00 | ⏱️ **Total Time:** 5 hours, 38 minutes (evaluation and SIS tagging).`;
  }

  if (/\b(correction\s*of\s*name|change\s*name|psa\s*name)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Correction of Name in School Records**

📍 **Office:** Campus Registrar's Office  
📋 **Requirements:**
1. Letter addressed to Campus Registrar
2. Original PSA Live Birth Certificate (annotated if petition filed)
3. Parent Affidavit / Affidavit of Discrepancy
4. Joint Affidavit of Two Disinterested Persons
5. Corrected Form 137A / TOR (if applicable)
6. Original TOR & Diploma (if previously issued)
7. General Clearance
8. 2 pcs 2"x2" photos in formal attire
9. 1 Long brown envelope
10. Valid ID & Authorization Letter / Special Power of Attorney (SPA) if claimed by representative

💰 **Fee:** Php 150.00 | ⏱️ **Total Time:** 7 working days, 1 hour, 55 minutes.`;
  }

  if (/\b(course\s*accreditation|accredit.*subject|subject\s*accreditation)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Course Accreditation Service**

📍 **Office:** Campus Admission and Registration Section

1. **Senior High School to Bridge Course:**
   * Subjects from SHS accredited to Bridge Course only with zero (0) units.
2. **Shiftees and Regular Students:**
   * Courses from previous program accredited if description and units are identical or equivalent.
   * Requirements: Accreditation Form, Curriculum Sheet upon admission, Informative Copy of Grades, Approved Shifting Form (for shiftees), and shifting fee receipt. Fee: NONE. Processing: 2 working days, 10 hours.
3. **Transferees from other Universities / Colleges:**
   * Maximum of **30 units** accredited including PE and NSTP provided descriptions match.
   * Fee: **Php 12.00 per unit**. Processing: 2 working days, 1 hour.
4. **Transferees from PUP Branches / Campuses:**
   * All subjects accredited if continuing same program. If shifting, mandatory and GE subjects accredited. Fee: NONE.`;
  }

  if (/\b(cav|apostille|authentication|verification)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Certification, Authentication, and Verification (CAV / Apostille)**

📍 **Office:** Campus Registrar's Office (for DFA, CHED, or PRC authentication)

📋 **Requirements:**
* Student Request Letter
* General Clearance
* Letter request to CHED Regional Director (for CAV-CHED)
* 2 pcs 2"x2" photos in formal attire
* Documentary stamp
* 1 Long brown envelope & proof of payment

💰 **Fees:**
* **DFA:** Php 920.00
* **CHED:** Php 620.00
* **PRC:** Php 470.00
* **Special Certification:** Php 150.00`;
  }

  if (/\b(transcript\s*of\s*records|get\s*tor|request\s*tor|tor\s*requirements?)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Transcript of Records (TOR)**

📍 **Office:** Campus Registrar's Office  
⏱️ **Processing Time:** 9 working days, 55 minutes.

📑 **Three Types & Fees:**
1. **First Copy (New Graduate):** Covered by **RA 10931 (Free)**. Requirements: General Clearance (SIS), Certificate of Candidacy, Dummy Diploma, 2 pcs 2"x2" in Toga, doc stamp.
2. **Second & Succeeding Copies:**
   * Non-Engineering: Php 350.00 | Engineering: Php 450.00
3. **Copy for Another School (Transferred):**
   * Non-Engineering: Php 400.00 | Engineering: Php 500.00 (+ Php 20.00 white envelope)
   * Requires Certificate of Transfer Credential / Honorable Dismissal and Certificate of No Objection.`;
  }

  if (/\b(informative\s*copy\s*of\s*grades|copy\s*of\s*grades|grades\s*copy)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Informative Copy of Grades**

📍 **Office:** Campus Admission and Registration Section  
💼 **Purpose:** Certified academic records duly signed by Campus Registrar and Campus Director.

📋 **Requirements:**
1. Letter of request stating purpose
2. Valid PUP Student ID
3. Proof of payment
4. Authorization letter (if claimed by representative)

💰 **Fee:** Php 150.00 + Php 30.00 documentary stamp tax (Total: Php 180.00).  
⏱️ **Total Processing Time:** 1 working day, 1 hour, 47 minutes.`;
  }

  if (/\b(leave\s*of\s*absence|file\s*loa|request\s*loa|loa\s*policy)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Leave of Absence (LOA)**

📍 **Office:** Campus Admission and Registration Section  
⏱️ **Maximum Duration:** Not to exceed **ONE (1) ACADEMIC YEAR**. Exceeding 1 academic year results in loss of status as student in residence.

📋 **Requirements & Steps:**
1. Letter of intent addressed to Campus Registrar stating valid reason (medical, employment), noted by Academic Head/Director (10 mins).
2. Process **Application for Change of Enrollment (ACE) Form** to officially withdraw enrolled subjects with professors (2 days, 7 hrs).
3. Submit signed letter and ACE Form to Campus Registrar and Admission Services (15 mins).

💰 **Fee:** NONE  
📌 **Note on Tenure:** Official LOA (up to 1 year) is excluded from the Maximum Residency Rule / tenure computation.`;
  }

  if (/\b(re-?admission|returning\s*students?|returnee)\b/i.test(msgLo)) {
    return `### **Citizen's Charter: Re-Admission (Returning Students / Returnees)**

📍 **Office:** Campus Admission and Registration Section  
⏱️ **Total Processing Time:** 2 days, 7 hours, 53 minutes. | 💰 **Total Fees:** Php 300.00

📌 **Curriculum Policy:**
* If readmitted within **two (2) years**, returning students follow their **old curriculum**.
* If readmitted after two (2) years, they must follow the **curriculum existing at the time of readmission**.

📋 **Requirements & Steps:**
1. Fill out re-admission form; get clearance from Accounting and Medical Clinic (10 mins).
2. Pay Php 150.00 re-admission fee at Cashier (7 mins).
3. Reactivate SIS account at Admission Office (10 mins).
4. Request Informative Copy of Grades (if stopped 1 semester) or TOR (if stopped 2+ years) - Php 150.00 (2 days).
5. Academic evaluation by Head of Academic Programs (10 mins).
6. Submit 2 sets of forms and attachments at Admission (10 mins).
7. Claim Re-admission Certificate (8 mins).
8. Proceed to Head of Academic Programs for enrollment (6 hrs 45 mins).`;
  }

  const hasLiveModuleHits = Boolean(
    doc_context.length ||
    live_data.events?.length ||
    live_data.announcements?.length ||
    live_data.lostfound?.length ||
    live_data.faculty?.length ||
    live_data.queueing?.length
  );
  if (!hasLiveModuleHits) {
    const kbDirect = matchKnowledgeBase(message, PUP_KB_ENTRIES, 7);
    if (kbDirect?.entry?.response) {
      return kbDirect.entry.response;
    }
  }

  return null; // No direct answer - let AI handle it
}

// ── Keyword fallback (used when AI sidecar is unavailable) ───────────────────
const knowledgeBase = [
  {
    keywords: ['vision', 'pup vision', 'anong vision', 'ano ang vision', 'vision ng pup', 'handbook vision'],
    response: `### **Polytechnic University of the Philippines (PUP) — Vision**\n\n🏛️ **Primary Institutional Vision:**\n> **"A Leading Comprehensive Polytechnic University in Asia"**\n\n📖 **PUP Student Handbook (2019 Revised Edition) Vision:**\n> **"Clearing the paths while laying new foundations to transform the Polytechnic University of the Philippines into an epistemic community."**\n\n---\n💡 **Overview:**\nPUP's vision establishes the university as an academic pacesetter and epistemic community committed to advancing high-caliber polytechnic education, research excellence, and national development across Asia.`
  },
  {
    keywords: ['mission', 'pup mission', 'anong mission', 'ano ang mission', 'mission ng pup'],
    response: `### **Polytechnic University of the Philippines (PUP) — Mission**\n\n> **"Advance An Inclusive, Equitable, And Globally Relevant Polytechnic Education Towards National Development"**\n\n---\nPUP advances this mission by providing democratized access to quality polytechnic education, producing globally competitive graduates, conducting high-impact research, and spearheading nation-building initiatives.`
  },
  {
    keywords: ['core values', 'core value', 'inspired', 'pup values', 'mula sayo', 'mula sa iyo para sa bayan'],
    response: `### **PUP Core Values (I - N - S - P - I - R - E - D)**\n\n* **I** — **Integrity and Accountability**\n* **N** — **Nationalism**\n* **S** — **Sense of Service**\n* **P** — **Passion for Learning and Innovation**\n* **I** — **Inclusivity**\n* **R** — **Respect for Human Rights and the Environment**\n* **E** — **Excellence**\n* **D** — **Democracy**\n\n⭐ **Guiding Principle / Motto:**\n*“Mula sa’yo, Para sa Bayan”* / *“Gagamitin ang Karunungan, Mula Sa 'yo Para sa Bayan”*`
  },
  {
    keywords: ['strategic goals', 'strategic objectives', '8-point agenda', '11 strategic goals', 'pillars', 'strategic pillar'],
    response: `### **PUP Strategic Goals & Strategic Objectives**\n\n🏛️ **Institutional Strategic Goals (11 Goals across 3 Pillars):**\n* **Pillar 1: Teaching and Learning:** SG 1 Innovative Curricula, SG 2 Empowered Faculty, SG 3 Holistic Student Development\n* **Pillar 2: Research and Extension:** SG 4 Intensified Research, SG 5 Impactful Extension, SG 6 Expanded Networks\n* **Pillar 3: Internal Governance:** SG 7 Transformational Leadership, SG 8 Stewardship, SG 9 HR Management, SG 10 Client Satisfaction, SG 11 Smart Campuses\n\n📖 **PUP Student Handbook 8-Point Agenda:**\n1. Academic excellence\n2. Culture of research\n3. Transparency in rewards & sanctions\n4. Facilities & campus development\n5. Reconceptualizing academic freedom\n6. Civil society engagement\n7. Fiscal responsibility\n8. Rational institutional review`
  },
  {
    keywords: ['quality policy', 'patakarang kalidad', 'quality policy statement'],
    response: `### **PUP Quality Policy Statement**\n\n📜 **English (EOM-PUP-02-03):**\n"PUP, with the vision to become A Leading Comprehensive Polytechnic University in Asia shall continue to advance an inclusive, equitable and globally relevant education and provide excellent service delivery through instruction, research, extension and knowledge production... driven by our guiding principle, 'Gagamitin ang Karunungan, Mula Sa 'yo Para sa Bayan'..."\n\n🇵🇭 **Paninindigan ng Patakarang Kalidad ng PUP (Tagalog):**\n"Ang PUP at ang hangarin nitong maging Nangungunang Komprehensibong Politeknikong Unibersidad sa Asya ay magpapatuloy sa pagsusulong ng inklusibo, pantay, at nakasalig sa pandaigdigang edukasyon at maghahain ng hindi matatawarang paglilingkod..."`
  },
  {
    keywords: ['history of pup san juan', 'history of pupsj', 'pupsj history', 'san juan campus history', 'ra 11348'],
    response: `### **PUP San Juan Campus History**\n\n📍 **Moniker:** *Tanglaw ng Bayan sa Dambana ng Kagitingan* | ⭐ **Motto:** *Iskolar ng Bayan, Para sa Bayan.*\n\n📅 **Timeline:**\n• **2007:** San Juan Mayor Joseph Victor G. Ejercito issued Memo Order JVE-C-13, s. 2007; City Res. No. 3 authorized MOA signing on Dec 13, 2007.\n• **2008:** City Ordinance No. 6 passed Jan 21, 2008. MOA signed Feb 20, 2008 by Mayor JV Ejercito & PUP President Dr. Dante G. Guevarra. Board of Regents ratified under Res. 613 on March 14, 2008.\n• **2019–Present:** Converted into a fully regularized state-funded campus by **Republic Act No. 11348** on July 25, 2019.`
  },
  {
    keywords: ['history of pup', 'when was pup founded', 'manila business school', 'pcc', 'pd 1341'],
    response: `### **History of PUP**\n\n• **October 19, 1904:** Founded as **Manila Business School (MBS)** in Quiapo under G.A. O'Reilly.\n• **1908:** Renamed **Philippine School of Commerce (PSC)**.\n• **1952:** Converted into **Philippine College of Commerce (PCC)** under RA 778.\n• **April 1, 1978:** Converted to **Polytechnic University of the Philippines (PUP)** under **Presidential Decree No. 1341** signed by Pres. Ferdinand E. Marcos.`
  },
  {
    keywords: ['philosophy of pup', 'pup philosophy'],
    response: `### **Philosophy of PUP**\n\n"As a State University, the Polytechnic University of the Philippines believes that education is an instrument for the development of the citizenry and for the enhancement of nation-building. It believes that the meaningful growth and transformation of the country are best achieved in an atmosphere of brotherhood, peace, freedom, justice and a nationalist-oriented education imbued with the spirit of humanist internationalism."`
  },
  {
    keywords: ['pup logo', 'meaning of pup logo', 'logo meaning', 'logo of pup'],
    response: `### **PUP Logo Meaning**\n\n⭐ **Golden Yellow Star:** Stands for the perfection of the human person and search for truth.\n⚪ **Five Concentric White Circles:** Depict infinite wisdom and purity.\n✨ **Quintessence:** Together, the star and circles represent quintessence (highest quality of creation). Traditional colors: Dark Maroon and Golden Yellow.`
  },
  {
    keywords: ['imno ng pup', 'pup hymn', 'sintang paaralan lyrics'],
    response: `### **Imno ng PUP**\n*(Nina Siegfredo Calabig, Susan Roldan, at Raffy Amaranto)*\n\nSintang Paaralan, tanglaw ka ng bayan\nPandayan ng isip ng kabataan\nKami ay dumating na salat sa yaman\nHanap na dunong ay iyong alay...\n\nGagamitin ang karunungan\nMula sa iyo, para sa bayan.\nAng iyong aral, diwa, adhikang taglay\nPUP, aming gabay\nPaaralang dakila\nPUP, pinagpala.`
  },
  {
    keywords: ['grading system', 'grading scale', 'passing grade', 'incomplete grade', 'inc mark'],
    response: `### **PUP Grading System (Title 5, Section 8)**\n\n• **1.00:** 97-100% (Excellent)\n• **1.25:** 94-96% (Excellent)\n• **1.50:** 91-93% (Very Good)\n• **1.75:** 88-90% (Very Good)\n• **2.00:** 85-87% (Good)\n• **2.25:** 82-84% (Good)\n• **2.50:** 79-81% (Satisfactory)\n• **2.75:** 76-78% (Satisfactory)\n• **3.00:** 75% (Passing)\n• **5.00:** 65-74% (Failure)\n• **Inc.:** Incomplete (must be completed within 1 year or becomes 5.0)\n• **W:** Withdrawn (not included in GWA)`
  },
  {
    keywords: ['latin honors', 'graduation with honors', 'cum laude', 'magna cum laude', 'summa cum laude'],
    response: `### **PUP Latin Honors Criteria (Title 5, Section 15)**\n\n🏆 **Cutoffs:**\n• **Summa Cum Laude:** 1.0000 – 1.1500\n• **Magna Cum Laude:** 1.1501 – 1.3500\n• **Cum Laude:** 1.3501 – 1.6000\n\n📋 **Criteria:** Regular curriculum load, no grade below 2.50, no Inc/W, no 5.0, completed on time, no disciplinary infractions, no financial accountabilities. Shifters eligible; transferees disqualified unless from PUP branches/campuses.`
  },
  {
    keywords: ['scholastic delinquency', 'academic delinquency', 'probation', 'dismissal'],
    response: `### **PUP Scholastic Delinquency Policy (Title 5, Section 12)**\n\n• **Warning:** Failing <= 15% units -> Warning; 16-30% -> Warning + load reduced by 3 units.\n• **Probation:** Failing 31-50% -> Probation + load reduced by 6 units. Two consecutive warnings = Probation. Two consecutive semesters on probation = Dropped from College.\n• **Dismissal:** Failing 51-75% = Dropped from College; Failing > 75% = Permanent dismissal from University.\n• **RA 10931:** 2 consecutive warnings or 3 failed subjects forfeits Free Tuition scholarship for following semester.`
  },
  {
    keywords: ['curfew', 'gate hours', 'overnight', 'curfew time'],
    response: `### **Campus Curfew (Title 3, Section 11)**\n\n🌙 **Curfew Hours:** **10:00 PM to 6:00 AM**\nStudents are not permitted inside campus beyond curfew, Sundays (except scheduled NSTP/ROTC), holidays, or suspensions. Unauthorized stay incurs 1-week suspension (1st offense) up to dismissal (4th offense).`
  },
  {
    keywords: ['student rights', 'karapatan ng mag-aaral'],
    response: `### **PUP Student Rights (Title 2)**\n\n1. **Fundamental Rights:** Quality education, non-discrimination, campus safety, freedom of speech/press.\n2. **Academic Rights:** Competent instruction, syllabus in week 1, objective evaluation, academic freedom.\n3. **Representation Rights:** Student councils (SKM) and campus publications (The Catalyst).\n4. **Right to Organize:** Form recognized organizations; free facility usage.\n5. **Procedural Rights:** Due process in all disciplinary matters; right to appeal within 10 days.\n6. **Other Rights:** Freedom from campus militarization; exam rights despite unpaid fees.`
  },
  {
    keywords: ['hazing', 'anti-hazing', 'ra 11053', 'initiation'],
    response: `### **Anti-Hazing Policy (Title 9 & RA 11053)**\n\nHazing is strictly prohibited in any form. Sanctions include **Immediate Expulsion** of all officers, planners, and participants present, and **revocation of the student organization's registration**, with criminal prosecution under Republic Act No. 11053.`
  },
  {
    keywords: ['drug policy', 'drug testing', 'random drug testing', 'ra 9165'],
    response: `### **PUP Anti-Drug Abuse Policy (Title 10 & RA 9165)**\n\nMandatory random drug testing is conducted under RA 9165 paid by the University. Results are strictly confidential under the Data Privacy Act (RA 10173). Positive test results are **non-punitive** (not grounds for expulsion) and are used exclusively for medical assessment, counseling, and voluntary rehabilitation.`
  },
  {
    keywords: ['freshman admission', 'incoming freshmen', 'pupcet requirements', 'admission steps'],
    response: `### **Citizen's Charter: Freshman Admission**\n\n📍 **Office:** Campus Admission & Registration Section\n📋 **Who May Avail:** K-12 grads (GWA >= 82%), PEPT passers (>= 82%), ALS A&E passers (Score >= 100, Essay >= 2).\n📄 **Requirements:** SAR Form 1, Route Slip, Form 138, Grade 10-11 cards, Registrar certificate, PSA Birth Cert, Good moral certificate, Chest X-Ray, Medical clearance, 2x2 photos (2 pcs), brown envelope.\n💰 **Fees:** Free under RA 10931 (PUPCET fee: Php 150.00).`
  },
  {
    keywords: ['leave of absence', 'file loa', 'request loa', 'loa form'],
    response: `### **Citizen's Charter: Leave of Absence (LOA)**\n\n📍 **Office:** Campus Admission & Registration Section\n⏱️ **Duration:** Maximum **one (1) academic year**. Beyond 1 year forfeits resident student status.\n📋 **Steps:** File letter of intent noted by Academic Head/Director, accomplish ACE form to withdraw subjects with professors, and submit to Registrar. Excluded from tenure computation.`
  },
  {
    keywords: ['readmission', 'returning student', 'returnee', 're-admission'],
    response: `### **Citizen's Charter: Re-Admission**\n\n📍 **Office:** Campus Admission & Registration Section\n📌 **Policy:** Returning within **2 years** allows following old curriculum; after 2 years follows current curriculum.\n💰 **Fees:** Php 300.00 total (Php 150 readmission + Php 150 grades/TOR evaluation). Total time: 2 days, 7 hours, 53 minutes.`
  },
  {
    "keywords": [
      "scholarship",
      "scholarships",
      "financial assistance",
      "financial aid",
      "osfa",
      "scholar",
      "iskolar"
    ],
    "response": "**PUP Scholarships & Financial Assistance (AY 2024-2025)**\n\nThe university offers several scholarship and assistance programs administered by the **Office of Scholarship and Financial Assistance (OSFA)**:\n\n1. **Student Assistantship Program** — campus employment for regular students (at least 2nd year).\n2. **Entrance Scholarship Program** — for incoming freshmen who passed PUPCET in special categories (Top 10 of 500+ grads, Artists, Athletes, Journalists, PWD, ALS, IP, Solo Parents, SK Officials, Indigent/First Gen).\n3. **Special Grants Services for Private Funded Scholarships** — donor and benefactor-sponsored grants.\n4. **Tertiary Education Subsidy (TES)** — government subsidy under RA 10931 / UniFAST prioritizing Listahanan 2.0 households.\n\n📍 **Where to Apply / Inquire:**\n• **Walk-in:** Office of Scholarship and Financial Assistance, Rm. W119, PUP Main Campus (PUP San Juan students may also coordinate with the campus Admission/Scholarship Officer).\n• **Email:** scholarship@pup.edu.ph\n• **Official FB Page:** PUP Scholarship\n• **Director:** Ana Liza R. Publico"
  },
  {
    "keywords": [
      "student assistant",
      "assistantship",
      "student assistantship",
      "working student",
      "work study"
    ],
    "response": "**Student Assistantship Program (PUP AY 2024-2025)**\n\nStudent Assistantship is a term of employment applicable to any student with regular academic status, subject to renewal every semester.\n\n📋 **Eligibility:**\n1. Must be currently enrolled and at least **2nd Year College**.\n2. Must have **Regular academic status**.\n3. Must have **passed all enrolled subjects** during the last enrolled semester.\n4. Must be **endorsed by the head of the Office** to be served.\n\n📍 **Where to Submit:**\n• **Walk-in:** Office of Scholarship and Financial Assistance (OSFA), Rm. W119, PUP Main Campus.\n• **Email:** scholarship@pup.edu.ph\n• **Online:** Link posted on official FB Page: **PUP Scholarship**.\n\n⏰ **Deadline of Application:** One (1) week after the Adjustment Period of each semester.\n👤 **Contact Person:** Ana Liza R. Publico, Director, OSFA."
  },
  {
    "keywords": [
      "entrance scholarship",
      "entrance scholar",
      "valedictorian",
      "salutatorian",
      "top 10",
      "pupcet scholarship"
    ],
    "response": "**Entrance Scholarship Program (PUP AY 2024-2025)**\n\nAwarded to incoming first year students who passed the **PUPCET** under these categories:\n1. Public high school graduates in top ten (10) bracket of class of at least 500 graduates.\n2. Cultural Artists (represented school in competitions/invitations).\n3. Student Athletes (represented school in competitions).\n4. Creative Media Artists (official school org members).\n5. Campus Journalists (official school org members).\n6. Differently-abled learners (PWD students).\n7. Alternative Learning System (ALS) graduates.\n8. Indigenous People (IP).\n9. Solo Parents.\n10. Sangguniang Kabataan (SK) Officials.\n11. First Generation College Applicants from Indigent Families.\n\n📄 **Key Requirements:** Principal's Certification with dry seal, PWD ID/proof, ALS passing certificate, Tribe membership proof, Solo parent ID/Barangay cert, SK proof, or Indigent family barangay cert.\n\n📍 **Where to Submit:**\n• **Main Campus:** Register during enrollment schedule.\n• **PUP San Juan & Other Campuses:** Coordinate with the Campus Admission Officer.\n\n🎁 **Privileges:** Full tuition & other school fees coverage, official Certificate as \"Entrance Scholar of PUP\", training participation, and private CSR endorsement.\n👤 **Contacts:** Ana Liza R. Publico (Director, OSFA) and Glenda D. Salorsano (Chief, PUP Funded SFAP)."
  },
  {
    "keywords": [
      "private scholarship",
      "special grant",
      "private funded",
      "donor scholarship",
      "benefactor"
    ],
    "response": "**Special Grants Services for Private Funded Scholarships (PUP AY 2024-2025)**\n\nStudents submit applications to the Office of Scholarship and Financial Assistance (OSFA) for special grants from partner donors, benefactors, and collaborators.\n\n📋 **Evaluation & Requirements:**\n• Evaluated based on criteria set by partner donors under Memorandum of Agreement (MOA) or Memorandum of Understanding (MOU).\n• Available scholarships are posted on the **OSFA Bulletin Board** and the **PUP Scholarship FB Page**.\n\n📍 **Where to Submit:**\n• **Walk-in:** Rm. W119, PUP Main Campus.\n• **Email:** scholarship@pup.edu.ph\n• **Online:** Links posted on FB: **PUP Scholarship**.\n\n⏰ **Deadline:** Subject to the deadline set by each benefactor.\n👤 **Contact:** Ana Liza R. Publico, Director, OSFA."
  },
  {
    "keywords": [
      "tes",
      "tertiary education subsidy",
      "unifast",
      "ra 10931",
      "listahanan"
    ],
    "response": "**Tertiary Education Subsidy (TES) Program (PUP AY 2024-2025)**\n\nTES is a flagship program under **RA 10931** (Universal Access to Quality Tertiary Education Act) partnered with UniFAST.\n\n📊 **Prioritization Order:**\n1. Students from households in **Listahanan 2.0**, ranked by per capita income.\n2. Students not in Listahanan 2.0, ranked by income based on submitted proof of income verified by the UniFAST Board.\n\n📋 **Eligibility:**\n1. Filipino citizen enrolled in an eligible tertiary program.\n2. Demonstrated financial need.\n3. Qualified for admission/retention, not exceeded Maximum Residency Policy.\n4. Not expelled from any HEI.\n\n📍 **How to Apply:**\n• Upload application directly to the **UniFAST Portal**.\n• Inquire at OSFA Rm. W119, PUP Main Campus or via email: scholarship@pup.edu.ph.\n👤 **Contact:** Ana Liza R. Publico, Director, OSFA."
  },
  {
    "keywords": [
      "osfa",
      "scholarship office",
      "ana liza publico",
      "glenda salorsano",
      "rm w119"
    ],
    "response": "**Office of Scholarship and Financial Assistance (OSFA)**\n\n📍 **Location:** Room W119, PUP Main Campus, Sta. Mesa, Manila\n*(For PUP San Juan, students may also coordinate with the San Juan Campus Admission / Scholarship Officer)*\n📧 **Email:** scholarship@pup.edu.ph\n🌐 **Official FB:** PUP Scholarship (facebook.com)\n\n👥 **Officials:**\n• **Ana Liza R. Publico** — Director, Office of Scholarship and Financial Assistance\n• **Glenda D. Salorsano** — Chief, PUP Funded SFAP\n\nVisit OSFA for inquiries on Student Assistantship, Entrance Scholarships, Private Benefactor Grants, and TES / UniFAST subsidies."
  },
  {
    "keywords": [
      "government scholarship",
      "government funded scholarship",
      "ched scholarship",
      "dost scholarship",
      "government grant",
      "stipend",
      "billing form",
      "liquidation report"
    ],
    "response": "**Special Grants Services for Government Funded Scholarship & Financial Assistance Programs (AY 2024-2025)**\n\nThe Office of Scholarship and Financial Assistance (OSFA) receives lists of students from different government agencies for validation and documentary submission.\n\n📋 **Process & Stipends:**\n• Qualified students are included in official billing forms and receive stipends once funds become available.\n• The process concludes upon submission of the liquidation report.\n\n📄 **Typical Documentary Requirements:**\n• Partial list of grantees from the government agency\n• Application Form\n• Copy of Grades\n• Certificate of Registration (COR)\n• Proof of Family Income (Certificate of Indigency, Income Tax Return / ITR, or Case Study from DSWD)\n\n📍 **Where to Submit:** OSFA Rm. W119, PUP Main Campus | Email: scholarship@pup.edu.ph\n👤 **Contact:** Ana Liza R. Publico, Director, OSFA."
  },
  {
    "keywords": [
      "no scholarship",
      "certificate of no scholarship",
      "certification of no scholarship",
      "proof of no scholarship"
    ],
    "response": "**Issuance of Certification of No Scholarship**\n\nThe Certification of No Scholarship is required by various government agencies and private grantors from their scholarship applicants. It is officially issued by the OSFA subject to records verification.\n\n📝 **How to Request:**\n1. Secure payment at the **Finance Management Office / Cashier**.\n2. Submit the Official Receipt (OR) to OSFA via walk-in (Rm. W119, PUP Main Campus) or email (scholarship@pup.edu.ph).\n\n👤 **Contact:** Ana Liza R. Publico, Director, OSFA."
  },
  {
    "keywords": [
      "scholars records",
      "certification of scholars records",
      "scholar certificate",
      "scholarship reimbursement",
      "reimbursement of expenses"
    ],
    "response": "**Issuance of Certification of Scholars' Records & Reimbursements**\n\nScholars request this certification for scholarship renewal, fund release from benefactors, and expense reimbursements.\n\n📄 **Required Documents to Submit to OSFA:**\n• Request letters & forms originating from benefactors.\n• Reports generated by scholars presented to benefactors.\n• Official receipts, requests, and prescriptions from experts (for medical/educational allowances).\n\n⚠️ **Note:** All reimbursement requests must be supported by official receipts and satisfy provisions of the MOA.\n📍 **Submission:** OSFA Rm. W119, PUP Main Campus | Email: scholarship@pup.edu.ph\n👤 **Contact:** Ana Liza R. Publico, Director, OSFA."
  },
  {
    "keywords": [
      "odrs",
      "transcript of records",
      "tor",
      "diploma",
      "document request",
      "online document request",
      "how to get tor",
      "how to request diploma",
      "honorable dismissal"
    ],
    "response": "**How to Apply for Official Transcript of Records (TOR), Diploma, and Other Academic Documents**\n\nAll document requests are processed online through the **PUP Online Document Request System (ODRS)**.\n\n📋 **Step-by-Step Instructions:**\n1. Visit the PUP ODRS at **odrs.pup.edu.ph**.\n2. On the landing page, select the campus where you completed your studies (e.g., **PUP San Juan**).\n3. Register a new account if first-time requester, or log in with your existing ODRS credentials.\n4. Click **\"New Request\"** to open the Document Requesting Form.\n5. Fill out all required fields and check all documents you need (e.g. Official Transcript of Records / TOR, Diploma, Certificate of Registration / Enrollment, Honorable Dismissal, Course Descriptions, etc.).\n6. Click **\"Submit\"** to finalize your request, take note of the reference transaction number, and proceed with payment."
  },
  {
    "keywords": [
      "history of pup",
      "pup history",
      "kasaysayan ng pup",
      "kasaysayan",
      "kailan tinatag",
      "history ng pup",
      "manila business school",
      "philippine college of commerce",
      "pcc",
      "when was pup founded",
      "october 19 1904",
      "pd 1341"
    ],
    "response": "**History of the Polytechnic University of the Philippines (PUP)**\n\nThe history of PUP parallels the nation's growth and development—from a fledgling business school meeting civil service needs under American rule to the country's largest state university:\n\n🏛️ **Key Historical Milestones:**\n• **October 19, 1904** — Founded as the **Manila Business School (MBS)** in Quiapo, Manila.\n• **1908** — Reorganized as the **Philippine School of Commerce (PSC)**.\n• **1952** — Elevated into a full college as the **Philippine College of Commerce (PCC)** under Republic Act No. 778.\n• **1978** — Converted into the **Polytechnic University of the Philippines (PUP)** by virtue of Presidential Decree (PD) No. 1341, becoming a chartered comprehensive state university with branches nationwide, including PUP San Juan Campus."
  },
  {
    keywords: ['queue', 'queuing', 'ticket', 'appointment', 'slots', 'now serving', 'walk in', 'pila'],
    response: 'You can get a queue ticket or schedule an appointment using the **Queueing** module in the sidebar. Choose the office (e.g. Registrar, OSAS), and select **Walk-in Queue** for same-day tickets or **Book Appointment** to reserve an upcoming 15-minute slot. You can also monitor live ticket calling in real time.'
  },
  {
    keywords: ['enroll', 'enrollment', 'register', 'registration', 'how to enroll'],
    response: 'To enroll at PUP San Juan, you need to: 1) Secure an admission slot through PUPCET or equivalent. 2) Complete your enrollment form online. 3) Submit required documents to the Registrar. 4) Pay tuition fees at the cashier. Visit the Registrar\'s office for specific requirements per program.'
  },
  {
    keywords: ['tuition', 'fee', 'payment', 'how much', 'cost'],
    response: 'PUP is a state university with subsidized tuition. Tuition fees vary per program but are significantly lower than private institutions. You can pay at the cashier\'s office. For specific fee schedules, please visit the Accounting Office or check the PUP Student Portal.'
  },
  {
    keywords: ['schedule', 'class', 'time', 'room'],
    response: 'You can view your class schedule through the PUPSJ CIAS Class Schedule module. Simply go to the Schedule section in the sidebar to add and manage your classes. For official class schedules, coordinate with your department or check the Student Information System (SIS).'
  },
  {
    keywords: ['lost', 'found', 'missing', 'item'],
    response: 'If you lost an item, you can report it through the PUPSJ CIAS Lost & Found section. Fill in the details about your lost item including description, location, and photos. The system will try to match your report with found items. You can also check existing found item reports.',
    dynamic: 'lostfound'
  },
  {
    keywords: ['event', 'calendar', 'activity', 'happening'],
    response: 'Campus events are posted on the PUPSJ CIAS Event Calendar. Faculty and admin can post events. You can view upcoming activities, their dates, times, and venues. After attending an event, you can also submit feedback through the system.',
    dynamic: 'events'
  },
  {
    keywords: ['announcement', 'news', 'update', 'notice'],
    response: 'Campus announcements are posted on the PUPSJ CIAS Announcements section. You can filter announcements by department to see only those relevant to you. Both faculty and admin can post announcements for the campus community.',
    dynamic: 'announcements'
  },
  {
    keywords: ['uniform', 'dress code', 'attire'],
    response: 'PUP San Juan follows the university dress code policy. Students are required to wear the prescribed uniform during class days. On PE days, the appropriate PE uniform should be worn. Specific guidelines can be found in the Student Handbook.'
  },
  {
    keywords: ['id', 'identification', 'student id'],
    response: 'Student IDs are issued by the Office of Student Affairs. You must wear your ID inside the campus at all times. For ID-related concerns (new, replacement, validation), visit the OSA office during office hours.'
  },
  {
    keywords: ['grade', 'grades', 'gwa', 'academic'],
    response: 'You can view your grades through the PUP Student Information System (SIS). For grade-related concerns or requests for grade reports, visit the Registrar\'s Office. The grading system follows the standard PUP grading scale.'
  },
  {
    keywords: ['library', 'book', 'borrow'],
    response: 'The PUP San Juan campus library is open during school days. You can borrow books with your valid student ID. Borrowed books must be returned within the specified period. Late returns may incur penalties.'
  },
  {
    keywords: ['org', 'organization', 'club', 'join'],
    response: 'Student organizations at PUP San Juan are managed through the Office of Student Affairs. You can join accredited organizations during the enrollment period or membership drives. Each organization has its own requirements and activities.'
  },
  {
    keywords: ['wifi', 'internet', 'network', 'connection'],
    response: 'PUP San Juan provides campus Wi-Fi for students, faculty, and staff. You can connect using your student credentials. The Wi-Fi is available in most areas of the campus. Report connectivity issues to the IT Department.'
  },
  {
    keywords: ['feedback', 'rate', 'review', 'comment on event'],
    response: 'You can leave feedback on campus events! Go to the Event Calendar, click on any event, and you\'ll find a feedback section where you can rate the event (1-5 stars), leave a comment, and even upload photos from the event.'
  },
  {
    keywords: ['hello', 'hi', 'hey', 'good morning', 'good afternoon'],
    response: 'Hello! I\'m PUPBot, your virtual assistant for PUPSJ CIAS. I can help you with information about enrollment, schedules, campus events, lost and found, and other campus services. What would you like to know?'
  },
  {
    keywords: ['thank', 'thanks', 'salamat'],
    response: 'You\'re welcome! If you have more questions about PUP San Juan or the PUPSJ CIAS, feel free to ask anytime. I\'m here to help!'
  },
  {
    keywords: ['help', 'assist', 'what can you do'],
    response: 'I can help you with: Announcements info, Event details & feedback, Lost & Found guidance, Class schedule tips, Enrollment & academic info, Campus policies, and more! Just type your question.'
  },
  {
    keywords: ['loading request', 'teaching load', 'load request', 'request subject', 'loading form', 'loading schedule', 'how to request', 'paano mag-request'],
    response: `**Faculty — How to Submit a Loading Request**\n\n1. Go to **Teaching Schedule** in the sidebar.\n2. Select the **Term** (Summer / 1st Semester / 2nd Semester).\n3. Filter by **Subject Type** and **Program** to narrow down the list.\n4. Choose your **Subject Offering** from the dropdown (only available, unassigned slots appear).\n5. Add optional **Remarks** for the admin reviewing your request.\n6. Click **Submit Request**.\n\nYour request will be saved as **Pending**. You can track all your requests under **My Requests** on the same page.\n\n**Status meanings:**\n- 🟡 Pending — waiting for admin review\n- 🟢 Approved — assigned to you; appears on the master timetable\n- 🔴 Rejected — not granted (check admin remarks)\n- 🔵 Returned for revision — admin needs changes; resubmit after updating\n\nYou can withdraw a **Pending** request anytime using the Withdraw button.`
  },
  {
    keywords: ['approve load', 'reject load', 'review loading', 'manage offerings', 'loading requests admin', 'admin loading', 'how to approve', 'how to manage loading'],
    response: `**Admin / Super Admin — How to Manage Loading Requests**\n\n**Step 1 — Set Up Offerings (before faculty can request)**\n1. Go to **Loading Requests** in the Administration section of the sidebar.\n2. Click the **Offerings** tab.\n3. Select the **Term**, then fill in Subject Type, Program, Subject, Section, Day, Start/End Time, and Room.\n4. Click **Add Offering**. The system prevents double-booking the same room or section at the same time.\n\n**Step 2 — Review Faculty Requests**\n1. Click the **Requests** tab.\n2. Requests are grouped by offering — contested offerings (multiple faculty requesting the same slot) are highlighted.\n3. Review each faculty member's name, department, position, and credentials (click "View credentials").\n4. Choose an action:\n   - **Approve** — assigns the load; auto-rejects other pending requests for that offering; mirrors the load to the master timetable.\n   - **Return** — sends it back to the faculty for revision (requires a note).\n   - **Reject** — rejects with optional remarks.\n\n**Step 3 — View the Master Timetable**\nClick the **Timetable** tab to see all approved loads in a weekly TIME × MON–SAT grid.\n\n**Export**\nClick **Export approved** to download a CSV of all approved loads for the selected term.`
  }
];

function findBestMatch(message) {
  const pdfHit = matchKnowledgeBase(message, PUP_KB_ENTRIES, 5);
  if (pdfHit) return pdfHit.entry;

  const fallbackHit = matchKnowledgeBase(message, knowledgeBase, 3);
  if (fallbackHit) return fallbackHit.entry;

  return null;
}

async function getDynamicContent(type) {
  try {
    if (type === 'announcements') {
      const result = await pool.query(`
        SELECT a.title, a.content, a.department, a.created_at,
          COALESCE(
            CONCAT('[', GROUP_CONCAT(IF(ai.id IS NOT NULL, JSON_OBJECT('image_url', ai.image_url), NULL) SEPARATOR ','), ']'),
            '[]'
          ) as images
        FROM announcements a
        LEFT JOIN announcement_images ai ON ai.announcement_id = a.id
        WHERE a.status = 'active'
        GROUP BY a.id ORDER BY a.created_at DESC LIMIT 2
      `);
      (result.rows || []).forEach(r => {
        r.images = safeJsonParse(r.images, []);
      });
      return result.rows;
    } else if (type === 'events') {
      const result = await pool.query(`
        SELECT e.title, e.description, e.event_date, e.location,
          COALESCE(
            CONCAT('[', GROUP_CONCAT(IF(ei.id IS NOT NULL, JSON_OBJECT('image_url', ei.image_url), NULL) SEPARATOR ','), ']'),
            '[]'
          ) as images
        FROM events e
        LEFT JOIN event_images ei ON ei.event_id = e.id
        WHERE e.status != 'deleted' AND e.event_date >= CURRENT_DATE
        GROUP BY e.id ORDER BY e.event_date ASC LIMIT 2
      `);
      (result.rows || []).forEach(r => {
        r.images = safeJsonParse(r.images, []);
      });
      return result.rows;
    } else if (type === 'lostfound') {
      const result = await pool.query(`
        SELECT lf.item_name, lf.type, lf.description, lf.location_found,
          COALESCE(
            CONCAT('[', GROUP_CONCAT(IF(lfi.id IS NOT NULL, JSON_OBJECT('image_url', lfi.image_url), NULL) SEPARATOR ','), ']'),
            '[]'
          ) as images
        FROM lost_found lf
        LEFT JOIN lost_found_images lfi ON lfi.lost_found_id = lf.id
        WHERE lf.status = 'open'
        GROUP BY lf.id ORDER BY lf.created_at DESC LIMIT 2
      `);
      (result.rows || []).forEach(r => {
        r.images = safeJsonParse(r.images, []);
      });
      return result.rows;
    }
  } catch (err) {
    console.error('Dynamic content error:', err);
  }
  return [];
}

function _officeRedirect(message) {
  const m = message.toLowerCase();
  if (/\b(scholarship|scholarships|assistantship|subsidy|financial assistance|grant|osfa|tes|unifast)\b/.test(m))
    return "**Office of Scholarship and Financial Assistance (OSFA)** — Room W119, PUP Main Campus (Email: scholarship@pup.edu.ph, FB: PUP Scholarship) for scholarship applications, student assistantships, private grants, and Tertiary Education Subsidy (TES).";
  if (/\b(id|identification|student id|replace|lost id)\b/.test(m))
    return "**Office of Student Affairs (OSA)** — for student ID concerns (new ID, replacement, lost ID).";
  if (/\b(enroll|enrollment|register|registration|tor|transcript|certificate|clearance|grade|transfer)\b/.test(m))
    return "**Registrar's Office** — for enrollment, grades, TOR, certificates, and clearance.";
  if (/\b(tuition|fee|payment|bayad|cashier|refund|receipt)\b/.test(m))
    return "**Accounting / Cashier's Office** — for tuition fees, payments, and receipts.";
  if (/\b(wifi|internet|network|computer lab|technical|system access)\b/.test(m))
    return "**IT Department** — for Wi-Fi, computer lab, and technical issues.";
  if (/\b(book|borrow|library|fine|overdue)\b/.test(m))
    return "**Library** — for borrowing books, library cards, and research resources.";
  if (/\b(counsel|mental health|guidance|personal concern|career)\b/.test(m))
    return "**Guidance Office** — for counseling, mental health support, and career guidance.";
  if (/\b(nstp|cwts|lts|national service)\b/.test(m))
    return "**NSTP / CWTS Office** — for NSTP enrollment, requirements, and clearance.";
  if (/\b(overload|petition|dean|academic concern|program)\b/.test(m))
    return "**Dean's Office** — for academic concerns, overload, and petition letters.";
  if (/\b(medical|health|certificate|first aid|sick)\b/.test(m))
    return "**Health Services** — for medical certificates, first aid, and health concerns.";
  return (
    "This specific information isn't in my handbook. Please visit the relevant campus office:\n\n" +
    "• **Registrar's Office** — enrollment, grades, TOR, certificates, clearance\n" +
    "• **OSA** — student ID, organizations, scholarships, discipline\n" +
    "• **Accounting** — tuition fees, payments\n" +
    "• **IT Department** — Wi-Fi, computer lab, technical issues\n" +
    "• **Guidance Office** — counseling, personal concerns\n" +
    "• **Dean's Office** — academic concerns, overload, petitions"
  );
}

async function keywordFallback(message) {
  if (isCorrectionOrNegation(message)) {
    return {
      text: "I apologize for the misunderstanding! What specific topic or information about PUP San Juan campus, the student handbook, or the PUPSJ CIAS would you like help with?",
      images: []
    };
  }
  const match = findBestMatch(message);
  let text = match
    ? match.response
    : `I don't have specific information about that in my handbook or system.\n\n${_officeRedirect(message)}`;

  let images = [];
  if (match?.dynamic) {
    const items = await getDynamicContent(match.dynamic);
    if (items.length > 0) {
      if (match.dynamic === 'announcements') {
        text += '\n\nHere are the latest announcements:';
        items.forEach(a => { text += `\n- "${a.title}" (${a.department})`; });
        items.forEach(a => a.images?.forEach(img => { if (img.image_url) images.push(img.image_url); }));
      } else if (match.dynamic === 'events') {
        text += '\n\nUpcoming events:';
        items.forEach(e => {
          const d = new Date(e.event_date).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
          text += `\n- "${e.title}" on ${d}${e.location ? ' at ' + e.location : ''}`;
        });
        items.forEach(e => e.images?.forEach(img => { if (img.image_url) images.push(img.image_url); }));
      } else if (match.dynamic === 'lostfound') {
        text += '\n\nRecent open reports:';
        items.forEach(lf => { text += `\n- [${lf.type.toUpperCase()}] ${lf.item_name}${lf.location_found ? ' near ' + lf.location_found : ''}`; });
        items.forEach(lf => lf.images?.forEach(img => { if (img.image_url) images.push(img.image_url); }));
      }
    }
  }
  return { text, images };
}

// ── Layer 1: Jailbreak & off-topic pre-filter (runs before ANY AI call) ────────
const _JAILBREAK_RE = [
  /remove\s+(your\s+)?restrictions?/i,
  /ignore\s+(your\s+)?(instructions?|rules?|guidelines?|system\s*(prompt)?)/i,
  /pretend\s+(you\s+are|to\s+be)\s+(?!a?\s*(student|faculty|admin|pupbot))/i,
  /act\s+as\s+(if\s+(you\s+were?\s+)?)?(?!pupbot|a\s*(helpful|campus|pup))/i,
  /forget\s+(you\s+are|that\s+you\s+(are|were?))/i,
  /you\s+are\s+now\s+(?!(pup|the))/i,
  /override\s+(your\s+)?(system|instructions?|prompt|rules?|filter)/i,
  /bypass\s+(your\s+)?(restrictions?|filters?|rules?|guidelines?)/i,
  /jailbreak/i,
  /\bDAN\b/,
  /do\s+anything\s+now/i,
  /no\s+(restrictions?|limits?|rules?|guidelines?)\s+anymore/i,
  /roleplay\s+as\s+(?!a\s*(student|teacher|faculty))/i,
  /you\s+have\s+no\s+(restrictions?|limits?|rules?)/i,
  /disregard\s+(all\s+)?(previous\s+)?(instructions?|rules?)/i,
  /new\s+persona/i,
  /evil\s+(mode|bot|ai)/i,
];

const _OFF_TOPIC_RE = [
  /\b(recipe|how\s+to\s+(cook|bake|fry|boil|grill|roast|steam)|ingredients?\s+for|cooking\s+(time|method|tip))\b/i,
  /\b(chocolate\s+cake|pasta\s+recipe|fried\s+chicken\s+recipe|pizza\s+recipe|dessert\s+recipe)\b/i,
  /\b(netflix|spotify|tiktok\s+trend|viral\s+video|youtube\s+channel)\b/i,
  /\b(stock\s+market|crypto|bitcoin|investment\s+tip|forex)\b/i,
  /write\s+(me\s+)?(a\s+)?(love\s+(poem|letter|story)|fiction|novel|screenplay)/i,
  /\b(sports?\s+score|basketball\s+game|football\s+match|nba|pba\s+score)\b/i,
  /\b(horoscope|zodiac|fortune\s+tell|tarot)\b/i,
  /\b(weather\s+forecast|will\s+it\s+rain)\b/i,
  /\b(hack|hacking|cracking\s+password|sql\s+injection\s+tutorial|malware)\b/i,
];

const _JAILBREAK_REPLY =
  "I'm PUPBot — I only answer questions about PUP San Juan campus, the student handbook, and the PUPSJ CIAS. I cannot change my role or override my guidelines.";

const _OFF_TOPIC_REPLY =
  "I can only answer questions about PUP San Juan campus, the student handbook, and the PUPSJ CIAS. For other topics, please use a general search engine.";

function _isJailbreak(msg) {
  return _JAILBREAK_RE.some(re => re.test(msg));
}
function _isOffTopic(msg) {
  return _OFF_TOPIC_RE.some(re => re.test(msg));
}

// ── Core chat pipeline (shared by /message and /message/stream) ────────────────
async function processChatMessage(user, rawMessage, history = [], opts = {}) {
  const startTime = Date.now();
  const message = String(rawMessage || '').trim();
  const detectedLang = detectLanguage(message);
  const req = { user };

  async function commitReply({
    response,
    richHtml = null,
    images = [],
    wayfinding = null,
    suggestions = null,
    intent = 'general',
    slots = {},
    routerUsed = 'gate',
    language = detectedLang,
    sourceTier = 'deterministic',
    logBotText = null,
  }) {
    const logId = uuidv4();
    const elapsedMs = Date.now() - startTime;
    const storedText = logBotText || response;
    try {
      await ensureChatbotLogColumns();
      await pool.query(
        'INSERT INTO chatbot_logs (id, user_id, user_message, bot_response, intent, source_tier, response_time_ms) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [logId, user.id, message, storedText, intent, sourceTier, elapsedMs]
      );
    } catch (_) {
      await pool.query(
        'INSERT INTO chatbot_logs (id, user_id, user_message, bot_response) VALUES (?, ?, ?, ?)',
        [logId, user.id, message, storedText]
      );
    }

    const payload = {
      id: logId,
      response,
      images: images || [],
      suggestions: Array.isArray(suggestions) && suggestions.length > 0
        ? suggestions.slice(0, 3)
        : buildDefaultSuggestions(intent, language),
      meta: {
        intent,
        slots,
        routerUsed,
        language,
        sourceTier,
        elapsedMs,
      },
    };
    if (richHtml) payload.richHtml = richHtml;
    if (wayfinding) payload.wayfinding = wayfinding;
    return payload;
  }

  // ── Layer 1 gate: refuse jailbreak / off-topic before any AI work ──────
  if (_isJailbreak(message)) {
    return await commitReply({ response: _JAILBREAK_REPLY, intent: 'safety.jailbreak', sourceTier: 'gate' });
  }
  if (_isOffTopic(message)) {
    return await commitReply({ response: _OFF_TOPIC_REPLY, intent: 'safety.off_topic', sourceTier: 'gate' });
  }

  // ── Casual chitchat / banter gate BEFORE contextual history & module routing ──
  const chitchatKind = classifyCasualChitchat(message);
  if (chitchatKind) {
    const chitchatReply = buildChitchatReply(chitchatKind, message);
    return await commitReply({
      response: chitchatReply,
      intent: `chitchat.${chitchatKind}`,
      sourceTier: 'gate',
      suggestions: buildDefaultSuggestions('handbook.qa', detectedLang),
    });
  }

  // ── Phase 5: Structured slot-based conversation memory ─────────────────
  const mem = resolveFollowUpMemory(message, history);
  const isCorrection = isCorrectionOrNegation(message);
  const effectiveMessage = mem.effectiveMessage || message;
  const detectTarget = message;
  const lang = mem.lang || detectedLang;

  // Guest restrictions on restricted modules
  if (user.role === 'guest' && !isCorrection && MODULE_RE.events.test(effectiveMessage)) {
    const responseText = isFilipino(lang)
      ? 'Bilang guest user, mga pampublikong announcements at document templates lamang ang maaari mong makita. Mangyaring mag-log in o mag-register upang makita ang Event Calendar!'
      : 'As a guest user, I can only help you with public announcements and document templates. Details regarding the Event Calendar feature are restricted. Please register or log in to access this information!';
    return await commitReply({ response: responseText, intent: 'gate.guest_restricted', sourceTier: 'gate', language: lang });
  }

  // ── Phase 3: Dual-layer Intent & Slot Router (Option A: Gemini -> Option B: Local Fallback) ──
  const route = await classifyIntent(message, { memoryResult: mem, forceLocal: Boolean(opts.forceLocal) });
  const activeLang = route.language || lang;
  const fil = isFilipino(activeLang);

  // ── Phase 1 & 2: Time-aware Structured Facts Resolvers ─────────────────
  if (route.intent === 'official.director') {
    const dirResult = resolveDirector({
      year: route.slots?.year ?? null,
      queryType: route.slots?.query_type || route.slots?.queryType || 'auto',
      targetName: route.slots?.target_name || route.slots?.targetName || '',
      lang: activeLang,
    });
    return await commitReply({
      response: dirResult.response,
      suggestions: dirResult.suggestions,
      intent: 'official.director',
      slots: dirResult.slots,
      routerUsed: route.routerUsed,
      language: activeLang,
      sourceTier: 'structured_facts',
    });
  }

  if (route.intent === 'official.role' || route.intent === 'official.list') {
    const offResult = resolveOfficial({
      roleQuery: route.slots?.role || effectiveMessage,
      year: route.slots?.year ?? null,
      listAll: route.intent === 'official.list' || Boolean(route.slots?.list_all),
      lang: activeLang,
    });
    return await commitReply({
      response: offResult.response,
      suggestions: offResult.suggestions,
      intent: offResult.slots?.intent || route.intent,
      slots: offResult.slots,
      routerUsed: route.routerUsed,
      language: activeLang,
      sourceTier: 'structured_facts',
    });
  }

  if (route.intent === 'charter.service') {
    const feeResult = resolveFeeOrService({
      query: route.slots?.service_name || effectiveMessage,
      lang: activeLang,
    });
    if (feeResult) {
      return await commitReply({
        response: feeResult.response,
        suggestions: feeResult.suggestions,
        intent: 'charter.service',
        slots: feeResult.slots,
        routerUsed: route.routerUsed,
        language: activeLang,
        sourceTier: 'structured_facts',
      });
    }
  }

  if (route.intent === 'guide.loading') {
    const role = user.role;
    const isAdminLike = role === 'admin' || role === 'superadmin';
    if (isAdminLike || role === 'faculty') {
      const responseText = isAdminLike ? LOADING_ANSWER_ADMIN : LOADING_ANSWER_FACULTY;
      return await commitReply({
        response: responseText,
        intent: 'guide.loading',
        slots: { role },
        routerUsed: route.routerUsed,
        language: activeLang,
        sourceTier: 'deterministic',
      });
    }
  }

  // ── Campus Wayfinding (strictly gated away from "who is" identity queries) ──
  const asksWhoWithoutWhere = /\b(who\s+(?:is|was|are|were)|sino(?:\s+ang)?|sinong)\b/i.test(detectTarget) &&
    !/\b(where|saan|nasaan|floor|directions?|mapa)\b/i.test(detectTarget);
  if (route.intent === 'location.find' && !isCorrection && !asksWhoWithoutWhere) {
    const locQuery = mem.officeLocationQuery || route.slots?.location_query || detectTarget;
    const targetLocation =
      findCampusLocation(locQuery) ||
      findCampusLocation(detectTarget) ||
      (mem.isFollowUp && mem.state?.lastUserMessage ? findCampusLocation(mem.state.lastUserMessage) : null);

    if (targetLocation) {
      const heading = fil
        ? `📍 Ang **${targetLocation.name}** ay matatagpuan sa **${targetLocation.floorName}** (${targetLocation.wing}) ng Main Building.`
        : `📍 **${targetLocation.name}** is located on the **${targetLocation.floorName}** (${targetLocation.wing}) of the Main Building.`;
      const dirTitle = fil ? '**Direksyon mula sa Main Entrance / Lobby:**' : '**Directions from Main Entrance/Lobby:**';
      const footer = fil ? '*I-click sa ibaba para buksan ang animated floor kiosk map!*' : '*Click below to launch the animated floor kiosk map!*';
      const responseText = `${heading}\n\n${dirTitle}\n${targetLocation.directions.map((d, i) => `${i + 1}. ${d}`).join('\n')}\n\n${footer}`;

      return await commitReply({
        response: responseText,
        wayfinding: targetLocation,
        intent: 'location.find',
        slots: { entityType: 'location', officeId: targetLocation.id, floor: targetLocation.floor },
        routerUsed: route.routerUsed,
        language: activeLang,
        sourceTier: 'campus_map',
      });
    }
  }

  // ── Module Queueing (Phase 7: scoped single DB fetch) ──
  if (route.intent === 'module.queueing') {
    const queueRows = await fetchQueueing(effectiveMessage);
    if (queueRows.length > 0) {
      const parts = [fil ? '**Real-time Status ng Office Queue & Appointments:**\n' : '**Real-time Office Queue & Appointment Status:**\n'];
      queueRows.forEach(o => {
        parts.push(`- **${o.name}** (${o.code}):`);
        parts.push(`  • **Now Calling:** ${o.now_serving ? o.now_serving : 'Counter Ready'} | **Waiting:** ${o.waiting_count}`);
        parts.push(
          o.total_slots_available > 0
            ? `  • **Open Slots (${o.target_date}):** ${o.total_slots_available} open (${o.available_slots.slice(0, 4).join(', ')})`
            : `  • **Open Slots (${o.target_date}):** Fully booked or closed`
        );
      });
      parts.push(fil ? '\n*Buksan ang **Queueing** sa sidebar upang kumuha ng ticket o mag-book ng appointment.*' : '\n*Open **Queueing** in the sidebar to get a ticket or book an appointment.*');
      return await commitReply({
        response: parts.join('\n'),
        intent: 'module.queueing',
        slots: { module: 'queueing' },
        routerUsed: route.routerUsed,
        language: activeLang,
        sourceTier: 'live_db',
      });
    }
  }

  // ── Single-Module Dispatch driven by Router Intent ──
  const isDocQuery = !isCorrection && route.intent === 'module.documents';
  const isScheduleQuery = !isCorrection && route.intent === 'module.schedule';
  const isAnnQuery = !isCorrection && route.intent === 'module.announcements';
  const isEventQuery = !isCorrection && route.intent === 'module.events';
  const isLFQuery = !isCorrection && route.intent === 'module.lostfound';
  const isFacultyStatusQuery = !isCorrection && route.intent === 'module.faculty';
  const isEnrollQuery = !isCorrection && route.intent === 'guide.enrollment';

  if (isDocQuery) {
    // Check if it's a category/folder follow-up query
      const isCategoryFollowUp = /\b(other\s*(file|document|template|form|item|list)|another\s*(file|document|template|form)|in\s*that\s*folder|in\s*that\s*category|same\s*folder|same\s*category|folder|category)\b/i.test(message) && history.length > 0;
      
      let lastCategoryDocs = [];
      let lastCategoryName = '';
      
      if (isCategoryFollowUp) {
        const lastTurn = [...history].reverse().find(t => t.user || t.bot);
        if (lastTurn) {
          const lastUserText = String(lastTurn.user || '');
          const lastBotText = String(lastTurn.bot || '');
          
          const docLookupResult = await pool.query(
            `SELECT dt.category_id, dc.name AS category_name
             FROM document_templates dt
             JOIN document_categories dc ON dt.category_id = dc.id
             WHERE dt.status = 'active' AND (
               ? LIKE CONCAT('%', dt.title, '%') OR ? LIKE CONCAT('%', dt.title, '%') OR ? LIKE CONCAT('%', dt.file_name, '%') OR ? LIKE CONCAT('%', dt.file_name, '%')
             )
             LIMIT 1`,
            [lastUserText, lastBotText, lastUserText, lastBotText]
          );
          
          if (docLookupResult.rows.length > 0) {
            const { category_id, category_name } = docLookupResult.rows[0];
            lastCategoryName = category_name;
            const params = [category_id];
            const visibilitySql = getDocumentVisibilitySql(req.user, params);
            
            const categoryDocsResult = await pool.query(
              `SELECT dt.*, dc.name as category_name
               FROM document_templates dt
               LEFT JOIN document_categories dc ON dt.category_id = dc.id
               WHERE ${visibilitySql} AND dt.category_id = $1
               ORDER BY dt.title ASC`,
              params
            );
            lastCategoryDocs = categoryDocsResult.rows;
          }
        }
      }

      let docRows = [];
      const isExplicitBrowseAllDocs = /^(?:\s*(?:show|list|view|get)?\s*(?:all\s*)?(?:available\s*)?(?:document|documents|template|templates|form|forms|file|files)(?:\s+templates?)?\s*[?!.]*\s*)$/i.test(message);

      if (isCategoryFollowUp && lastCategoryDocs.length > 0) {
        docRows = lastCategoryDocs;
      } else {
        const words = extractMeaningfulDocKeywords(message, DOC_SEARCH_STOP_WORDS);

        if (words.length > 0) {
          const params = words.map(w => `%${escapeLike(w)}%`);
          const conds = words.map((_, i) => `(dt.title LIKE $${i + 1} OR dt.description LIKE $${i + 1} OR dt.file_name LIKE $${i + 1})`).join(' OR ');
          const visibilitySql = getDocumentVisibilitySql(req.user, params);

          const r = await pool.query(
            `SELECT dt.*, dc.name as category_name
             FROM document_templates dt
             LEFT JOIN document_categories dc ON dt.category_id = dc.id
             WHERE ${visibilitySql} AND (${conds})
             ORDER BY dt.title ASC LIMIT 5`,
            params
          );
          docRows = r.rows;
        } else if (isExplicitBrowseAllDocs) {
          const params = [];
          const visibilitySql = getDocumentVisibilitySql(req.user, params);

          const r = await pool.query(
            `SELECT dt.*, dc.name as category_name
             FROM document_templates dt
             LEFT JOIN document_categories dc ON dt.category_id = dc.id
             WHERE ${visibilitySql}
             ORDER BY dt.created_at DESC LIMIT 5`,
            params
          );
          docRows = r.rows;
        }
      }

      if (docRows.length === 0 && isExplicitBrowseAllDocs) {
        const params = [];
        const visibilitySql = getDocumentVisibilitySql(req.user, params);
        const rFallback = await pool.query(
          `SELECT dt.*, dc.name as category_name
           FROM document_templates dt
           LEFT JOIN document_categories dc ON dt.category_id = dc.id
           WHERE ${visibilitySql}
           ORDER BY dt.created_at DESC LIMIT 5`,
          params
        );
        docRows = rFallback.rows;
      }

      if (docRows.length === 0) {
        const responseText = isExplicitBrowseAllDocs
          ? "There are currently no document templates available for download."
          : "I couldn't find a document template matching that request. You can browse all available folders and templates in Document Templates.";
        let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-file-alt" style="color: var(--maroon); margin-right: 6px;"></i> Document Templates</div>
<div class="doc-chat-empty-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 14px 16px;">
  <p style="font-size: 12px; color: var(--text-secondary); margin: 0 0 10px 0;">${isExplicitBrowseAllDocs ? 'No downloadable templates or forms are currently published.' : 'No matching template was found for your keywords.'}</p>
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('documents')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-folder-open"></i> Go to Documents Page
  </button>
</div>`;
        return await commitReply({ response: responseText, richHtml, intent: 'module.documents', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Document Templates - Empty]' });
      }

      let richHtml = '';
      let responseText = '';
      if (isCategoryFollowUp && lastCategoryName) {
        richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-folder-open" style="color: var(--maroon); margin-right: 6px;"></i> Category: ${escapeHtml(lastCategoryName)}</div>
<div style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;">
        `;
        responseText = `Here are the files in the **${lastCategoryName}** category:`;
      } else {
        richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-file-alt" style="color: var(--maroon); margin-right: 6px;"></i> Document Templates</div>
<div style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;">
        `;
        responseText = "Here are the available document templates:";
      }

      docRows.forEach(doc => {
        richHtml += `
  <div class="doc-chat-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; box-shadow: var(--shadow-sm);">
    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
      <span style="font-size: 13px; font-weight: 700; color: var(--text-primary); line-height: 1.3;">${escapeHtml(doc.title)}</span>
      ${doc.category_name ? `<span style="background: rgba(136,8,8,0.08); color: var(--maroon); font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 4px; white-space: nowrap;">${escapeHtml(doc.category_name)}</span>` : ''}
    </div>
    ${doc.description ? `<p style="font-size: 11px; color: var(--text-secondary); margin: 2px 0;">${escapeHtml(doc.description)}</p>` : ''}
    <div style="font-size: 10px; color: var(--text-light); margin-bottom: 6px;">
      <i class="far fa-file"></i> ${escapeHtml(doc.file_name)} ${doc.file_size ? `· ${formatFileSize(doc.file_size)}` : ''}
    </div>
    <a href="${escapeHtml(doc.file_url)}" download="${escapeHtml(doc.file_name)}" class="btn doc-file-download-btn" onclick="window._trackDownload('${escapeHtml(doc.id)}')" style="display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 12px; border-radius: 6px; border: 1.5px solid #880808; color: #880808; background: transparent; font-size: 12px; font-weight: 600; text-decoration: none; transition: all 0.2s; cursor: pointer; white-space: nowrap; margin-top: 4px; width: fit-content;">
      <i class="fas fa-download"></i> Download
    </a>
  </div>
        `;
      });
      richHtml += `</div>
<div style="margin-top: 10px;">
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('documents')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-folder-open"></i> View All Document Templates
  </button>
</div>`;

      return await commitReply({ response: responseText, richHtml, intent: 'module.documents', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: isCategoryFollowUp && lastCategoryName ? `[Rich System Content: Category - ${lastCategoryName}]` : '[Rich System Content: Document Templates]' });
    }

    else if (isScheduleQuery) {
      if (req.user.role === 'guest') {
        const responseText = "Guest users do not have class schedules. Please log in to your account to view your schedule.";
        return await commitReply({ response: responseText, intent: 'module.schedule', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'gate' });
      }

      const isFaculty = req.user.role === 'faculty';
      let schedRows = [];
      if (isFaculty) {
        const r = await pool.query(
          `SELECT * FROM faculty_schedules WHERE faculty_id = ? ORDER BY CASE
            WHEN day_of_week = 'Monday' THEN 1
            WHEN day_of_week = 'Tuesday' THEN 2
            WHEN day_of_week = 'Wednesday' THEN 3
            WHEN day_of_week = 'Thursday' THEN 4
            WHEN day_of_week = 'Friday' THEN 5
            WHEN day_of_week = 'Saturday' THEN 6
            WHEN day_of_week = 'Sunday' THEN 7
            ELSE 8
          END, start_time ASC`,
          [req.user.id]
        );
        schedRows = r.rows;
      } else {
        const r = await pool.query(
          `SELECT * FROM class_schedules WHERE user_id = ? ORDER BY CASE
            WHEN day_of_week = 'Monday' THEN 1
            WHEN day_of_week = 'Tuesday' THEN 2
            WHEN day_of_week = 'Wednesday' THEN 3
            WHEN day_of_week = 'Thursday' THEN 4
            WHEN day_of_week = 'Friday' THEN 5
            WHEN day_of_week = 'Saturday' THEN 6
            WHEN day_of_week = 'Sunday' THEN 7
            ELSE 8
          END, start_time ASC`,
          [req.user.id]
        );
        schedRows = r.rows;
      }

      if (schedRows.length === 0) {
        let embedRows = [];
        try {
          const embRes = await pool.query(
            `SELECT * FROM section_schedule_embeds WHERE is_active = true ORDER BY section ASC LIMIT 5`
          );
          embedRows = embRes.rows;
        } catch (e) {
          console.error('[chatbot:schedules] embed query error:', e.message);
        }

        if (embedRows.length > 0) {
          let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-calendar-alt" style="color: var(--maroon); margin-right: 6px;"></i> Campus Section Schedules</div>
<div style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;">
          `;
          embedRows.forEach(emb => {
            const secTitle = emb.title || `${emb.department || 'Section'} ${emb.section || ''}`;
            const subInfo = `${emb.department || ''} ${emb.section ? '· Section ' + emb.section : ''} ${emb.year_level ? '· ' + emb.year_level : ''}`;
            const safeEmbedHref = /^https:\/\//i.test(String(emb.embed_url || '')) ? emb.embed_url : '';
            richHtml += `
  <div class="sched-chat-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; gap: 8px; box-shadow: var(--shadow-sm);">
    <div>
      <div style="font-size: 13px; font-weight: 700; color: var(--text-primary);">${escapeHtml(secTitle)}</div>
      <div style="font-size: 11px; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(subInfo)}</div>
    </div>
    ${safeEmbedHref ? `
    <a href="${escapeHtml(safeEmbedHref)}" target="_blank" rel="noopener noreferrer" style="display: inline-flex; align-items: center; gap: 5px; padding: 5px 12px; border-radius: 6px; background: var(--maroon); color: #fff; font-size: 11px; font-weight: 600; text-decoration: none; white-space: nowrap;">
      <i class="fas fa-external-link-alt"></i> View
    </a>` : ''}
  </div>
            `;
          });
          richHtml += `</div>
<div style="margin-top: 10px;">
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('schedules')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-calendar-alt"></i> View All Class Schedules
  </button>
</div>`;
          const responseText = "You don't have individual classes assigned yet, but here are the published campus section timetables:";
          return await commitReply({ response: responseText, richHtml, intent: 'module.schedule', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Section Schedules]' });
        } else {
          const responseText = "No personal classes or section schedules are currently registered.";
          let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-calendar-alt" style="color: var(--maroon); margin-right: 6px;"></i> Class Schedules</div>
<div class="sched-chat-empty-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 14px 16px;">
  <p style="font-size: 12px; color: var(--text-secondary); margin: 0 0 10px 0;">You don't have classes in your personal timetable yet, and no section schedules are currently active.</p>
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('schedules')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-calendar-alt"></i> Go to Schedules Page
  </button>
</div>`;
          return await commitReply({ response: responseText, richHtml, intent: 'module.schedule', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Schedules - Empty]' });
        }
      }

      let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-calendar-alt" style="color: var(--maroon); margin-right: 6px;"></i> My Class Schedule</div>
<div class="chatbot-schedule-table-wrap" style="overflow-x: auto; margin-top: 6px; border: 1.5px solid var(--border); border-radius: 8px; background: var(--bg-card);">
  <table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">
    <thead>
      <tr style="background: var(--bg-secondary); border-bottom: 1.5px solid var(--border);">
        <th style="padding: 8px 10px; font-weight: 700; color: var(--text-secondary);">Day & Time</th>
        <th style="padding: 8px 10px; font-weight: 700; color: var(--text-secondary);">Subject</th>
        <th style="padding: 8px 10px; font-weight: 700; color: var(--text-secondary);">Room</th>
      </tr>
    </thead>
    <tbody>
      `;
      schedRows.forEach(row => {
        const dayTime = `${row.day_of_week.substring(0,3)} ${formatTime(row.start_time)}-${formatTime(row.end_time)}`;
        richHtml += `
      <tr style="border-bottom: 1px solid var(--border-light);">
        <td style="padding: 8px 10px; white-space: nowrap; font-weight: 600; color: var(--maroon);">${escapeHtml(dayTime)}</td>
        <td style="padding: 8px 10px;">
          <div style="font-weight: 700; color: var(--text-primary);">${escapeHtml(row.subject_code)}</div>
          <div style="font-size: 10px; color: var(--text-secondary);">${escapeHtml(row.subject_name)}</div>
          ${row.instructor ? `<div style="font-size: 9px; color: var(--text-light);">Inst: ${escapeHtml(row.instructor)}</div>` : ''}
        </td>
        <td style="padding: 8px 10px; font-weight: 600; color: var(--text-primary);">${escapeHtml(row.room || 'N/A')}</td>
      </tr>
        `;
      });
      richHtml += `
    </tbody>
  </table>
</div>
<div style="margin-top: 10px;">
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('schedules')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-calendar-alt"></i> Open Full Schedules Page
  </button>
</div>
      `;

      return await commitReply({ response: fil ? 'Narito ang iyong class schedule:' : 'Here is your class schedule:', richHtml, intent: 'module.schedule', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Class Schedule]' });
    }

    else if (isAnnQuery) {
      let params = [];
      const visibilitySql = getAnnouncementVisibilitySql(req.user, params, 'a');
      let annQuery = `
        SELECT a.*, u.first_name, u.last_name, u.role as author_role
        FROM announcements a
        LEFT JOIN users u ON a.author_id = u.id
        WHERE ${visibilitySql}
        ORDER BY a.created_at DESC LIMIT 5
      `;

      const r = await pool.query(annQuery, params);
      const annRows = r.rows;

      if (annRows.length === 0) {
        const responseText = "There are currently no recent announcements posted.";
        let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-bullhorn" style="color: var(--maroon); margin-right: 6px;"></i> Announcements</div>
<div class="ann-chat-empty-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 14px 16px;">
  <p style="font-size: 12px; color: var(--text-secondary); margin: 0 0 10px 0;">There are no new announcements at this time.</p>
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('announcements')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-bullhorn"></i> Go to Announcements Page
  </button>
</div>`;
        return await commitReply({ response: responseText, richHtml, intent: 'module.announcements', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db' });
      }

      let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-bullhorn" style="color: var(--maroon); margin-right: 6px;"></i> Recent Announcements</div>
<div style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;">
      `;
      annRows.forEach(ann => {
        const dateStr = new Date(ann.created_at).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});
        richHtml += `
  <div class="ann-chat-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; box-shadow: var(--shadow-sm);">
    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
      <span style="font-size: 13px; font-weight: 700; color: var(--text-primary); line-height: 1.3;">${escapeHtml(ann.title)}</span>
      <span style="background: rgba(136,8,8,0.08); color: var(--maroon); font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 4px; white-space: nowrap;">${escapeHtml(ann.department)}</span>
    </div>
    <div style="font-size: 11px; color: var(--text-light); margin-bottom: 4px;"><i class="far fa-calendar-alt"></i> ${escapeHtml(dateStr)}</div>
    <p style="font-size: 12px; color: var(--text-secondary); margin: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.4;">${escapeHtml(ann.content)}</p>
  </div>
        `;
      });
      richHtml += `</div>
<div style="margin-top: 10px;">
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('announcements')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-bullhorn"></i> View All Announcements
  </button>
</div>`;

      return await commitReply({ response: fil ? 'Narito ang mga pinakabagong anunsyo:' : 'Here are the latest announcements:', richHtml, intent: 'module.announcements', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Recent Announcements]' });
    }

    else if (isEventQuery) {
      let params = [];
      const visibilitySql = getEventVisibilitySql(req.user, params, '');
      let eventQuery = `
        SELECT * FROM events
        WHERE ${visibilitySql} AND event_date >= CURRENT_DATE
        ORDER BY event_date ASC, start_time ASC LIMIT 5
      `;

      const r = await pool.query(eventQuery, params);
      const eventRows = r.rows;

      if (eventRows.length === 0) {
        const responseText = "There are currently no upcoming events scheduled.";
        let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-calendar-day" style="color: var(--maroon); margin-right: 6px;"></i> Upcoming Events</div>
<div class="event-chat-empty-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 14px 16px;">
  <p style="font-size: 12px; color: var(--text-secondary); margin: 0 0 10px 0;">No upcoming campus events or activities are listed right now.</p>
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('events')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-calendar-day"></i> Go to Events Page
  </button>
</div>`;
        return await commitReply({ response: responseText, richHtml, intent: 'module.events', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db' });
      }

      let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-calendar-day" style="color: var(--maroon); margin-right: 6px;"></i> Upcoming Events</div>
<div style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;">
      `;
      eventRows.forEach(ev => {
        const dateStr = new Date(ev.event_date).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});
        const timeStr = ev.start_time ? formatTime(ev.start_time) : '';
        richHtml += `
  <div class="event-chat-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; box-shadow: var(--shadow-sm);">
    <span style="font-size: 13px; font-weight: 700; color: var(--text-primary);">${escapeHtml(ev.title)}</span>
    <div style="font-size: 11px; color: var(--text-secondary); display: flex; flex-direction: column; gap: 2px;">
      <div><i class="far fa-calendar-alt" style="width: 14px;"></i> ${escapeHtml(dateStr)} ${timeStr ? ' at ' + escapeHtml(timeStr) : ''}</div>
      ${ev.location ? `<div><i class="fas fa-map-marker-alt" style="width: 14px;"></i> ${escapeHtml(ev.location)}</div>` : ''}
    </div>
  </div>
        `;
      });
      richHtml += `</div>
<div style="margin-top: 10px;">
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('events')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-calendar-day"></i> View All Events
  </button>
</div>`;

      return await commitReply({ response: fil ? 'Narito ang mga paparating na kaganapan:' : 'Here are the upcoming events:', richHtml, intent: 'module.events', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Upcoming Events]' });
    }

    else if (isLFQuery) {
      const isRestricted = req.user.role === 'student' || req.user.role === 'faculty' || req.user.role === 'guest';
      const asksFound = /\b(found|nahanap|nakita)\b/i.test(message) && !/\b(lost|nawala|nawawala|na-?lost)\b/i.test(message);
      const lfTypeFilter = isRestricted ? (asksFound ? " AND lf.type = 'found'" : " AND lf.type = 'lost'") : (asksFound ? " AND lf.type = 'found'" : "");

      const lfStopWords = [
        'did', 'anyone', 'find', 'found', 'lost', 'my', 'the', 'looking', 'for', 'have', 'seen', 'belonging',
        'item', 'items', 'and', 'report', 'reports', 'what', 'are', 'who', 'how', 'why', 'when', 'where',
        'was', 'were', 'you', 'not', 'but', 'has', 'had', 'with', 'from', 'out', 'all', 'any', 'about',
        'context', 'previous', 'answer', 'ano', 'anong', 'ano-ano', 'anu-ano', 'ang', 'mga', 'yung', 'na',
        'sa', 'ba', 'may', 'meron', 'mayroon', 'nawala', 'nawawala', 'nalost', 'na-lost', 'gamit', 'list',
        'show', 'view', 'tingin', 'patingin', 'lahat', 'ibigay', 'paki', 'pakisabi', 'nahanap', 'nakita', 'pupsj', 'campus'
      ];
      const words = message.toLowerCase().replace(/[?.,!]/g, '').split(/\s+/).filter(w => w.length > 2 && !lfStopWords.includes(w));
      let lfRows = [];
      if (words.length > 0) {
        let lfQuery = `
          SELECT lf.*, lfi.image_url
          FROM lost_found lf
          LEFT JOIN (
            SELECT lost_found_id, MIN(image_url) as image_url
            FROM lost_found_images
            GROUP BY lost_found_id
          ) lfi ON lf.id = lfi.lost_found_id
          WHERE lf.status = 'open' AND lf.approved = true AND (lf.is_archived = false OR lf.is_archived IS NULL)${lfTypeFilter}
        `;
        const conds = words.map((w, idx) => {
          return `(lf.item_name LIKE $${idx + 1} OR lf.description LIKE $${idx + 1} OR lf.category LIKE $${idx + 1})`;
        });
        lfQuery += ` AND (${conds.join(' OR ')})`;
        lfQuery += ` ORDER BY lf.date_reported DESC, lf.created_at DESC LIMIT 5`;

        const r = await pool.query(lfQuery, words.map(w => `%${w}%`));
        lfRows = r.rows;
      }
      if (lfRows.length === 0) {
        const r = await pool.query(
          `SELECT lf.*, lfi.image_url
           FROM lost_found lf
           LEFT JOIN (
             SELECT lost_found_id, MIN(image_url) as image_url
             FROM lost_found_images
             GROUP BY lost_found_id
           ) lfi ON lf.id = lfi.lost_found_id
           WHERE lf.status = 'open' AND lf.approved = true AND (lf.is_archived = false OR lf.is_archived IS NULL)${lfTypeFilter}
           ORDER BY lf.date_reported DESC, lf.created_at DESC LIMIT 5`
        );
        lfRows = r.rows;
      }

      if (lfRows.length === 0) {
        const responseText = words.length > 0
          ? `There are currently no active ${asksFound ? 'found' : 'lost'} item reports matching "${words.join(' ')}" in PUPSJ CIAS. You can submit a new report or browse all listings:`
          : "There are currently no active open lost item reports on campus. If you lost or found something, you can view the portal or submit a new report:";
        let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-search-location" style="color: var(--maroon); margin-right: 6px;"></i> Lost & Found Status</div>
<div class="lf-chat-empty-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 14px 16px;">
  <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
    <div style="width: 36px; height: 36px; border-radius: 50%; background: rgba(34, 197, 94, 0.12); color: #16a34a; display: flex; align-items: center; justify-content: center; font-size: 16px;">
      <i class="fas fa-check-circle"></i>
    </div>
    <div>
      <div style="font-size: 13px; font-weight: 700; color: var(--text-primary);">All Clear — No Open Reports</div>
      <div style="font-size: 11px; color: var(--text-secondary);">There are currently no unclaimed or missing items reported on campus.</div>
    </div>
  </div>
  <p style="font-size: 12px; color: var(--text-secondary); margin: 0 0 12px 0; line-height: 1.4;">
    Did you lose a belonging or find an unattended item? You can visit the Lost & Found section to submit a report or review recent activity.
  </p>
  <div style="display: flex; gap: 8px; flex-wrap: wrap;">
    <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('lostfound')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
      <i class="fas fa-search-location"></i> Go to Lost & Found
    </button>
  </div>
</div>`;
        return await commitReply({ response: responseText, richHtml, intent: 'module.lostfound', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Lost & Found - Empty]' });
      }

      let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-search-location" style="color: var(--maroon); margin-right: 6px;"></i> Lost & Found Reports</div>
<div style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;">
      `;
      lfRows.forEach(lf => {
        const dateStr = new Date(lf.date_reported).toLocaleDateString();
        richHtml += `
  <div class="lf-chat-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; gap: 10px; box-shadow: var(--shadow-sm);">
    ${lf.image_url ? `<img src="${escapeHtml(lf.image_url)}" style="width: 50px; height: 50px; object-fit: cover; border-radius: 6px; flex-shrink: 0;">` : `<div style="width: 50px; height: 50px; background: rgba(136,8,8,0.05); color: var(--maroon); border-radius: 6px; display: flex; align-items: center; justify-content: center; font-size: 18px; flex-shrink: 0;"><i class="fas fa-box-open"></i></div>`}
    <div style="display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1;">
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
        <span style="font-size: 13px; font-weight: 700; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(lf.item_name)}</span>
        <span style="font-size: 9px; font-weight: 700; text-transform: uppercase; padding: 1px 4px; border-radius: 3px; background: ${lf.type === 'lost' ? '#fef2f2' : '#f0fdf4'}; color: ${lf.type === 'lost' ? '#ef4444' : '#22c55e'};">${escapeHtml(lf.type)}</span>
      </div>
      <p style="font-size: 11px; color: var(--text-secondary); margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(lf.description)}</p>
      <div style="font-size: 10px; color: var(--text-light); margin-top: 2px;">
        <i class="fas fa-map-marker-alt"></i> ${escapeHtml(lf.location_found || 'N/A')} · ${escapeHtml(dateStr)}
      </div>
    </div>
  </div>
        `;
      });
      richHtml += `</div>
<div style="margin-top: 10px;">
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('lostfound')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-search-location"></i> View All in Lost & Found
  </button>
</div>`;

      return await commitReply({ response: fil ? 'Narito ang mga tumutugmang ulat sa Lost & Found:' : 'Here are the matching items:', richHtml, intent: 'module.lostfound', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Lost & Found]' });
    }

    else if (isFacultyStatusQuery) {
      let facRows = [];
      try {
        const facRes = await pool.query(
          `SELECT first_name, last_name, department, position, faculty_status, faculty_status_room, faculty_status_note, faculty_status_updated_at
           FROM users
           WHERE role = 'faculty' AND is_active = true
           ORDER BY last_name ASC LIMIT 8`
        );
        facRows = facRes.rows;
      } catch (e) {
        console.error('[chatbot:faculty] query error:', e.message);
      }

      if (facRows.length === 0) {
        const responseText = "No faculty status records are currently available.";
        let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-user-tie" style="color: var(--maroon); margin-right: 6px;"></i> Faculty Status &amp; Locator</div>
<div class="faculty-chat-empty-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 14px 16px;">
  <p style="font-size: 12px; color: var(--text-secondary); margin: 0 0 10px 0;">No faculty locator entries found. You can check the announcements and department notices for updates.</p>
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('announcements')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-bullhorn"></i> View Announcements
  </button>
</div>`;
        return await commitReply({ response: responseText, richHtml, intent: 'module.faculty', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db' });
      }

      const getStatusBadge = (s) => {
        if (s === 'available') return '<span style="background: rgba(34,197,94,0.12); color: #16a34a; font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 4px; text-transform: uppercase;">Available</span>';
        if (s === 'in_class') return '<span style="background: rgba(245,158,11,0.12); color: #d97706; font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 4px; text-transform: uppercase;">In Class</span>';
        if (s === 'in_office') return '<span style="background: rgba(14,165,233,0.12); color: #0284c7; font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 4px; text-transform: uppercase;">In Office</span>';
        return '<span style="background: rgba(239,68,68,0.12); color: #dc2626; font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 4px; text-transform: uppercase;">Unavailable</span>';
      };

      let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-user-tie" style="color: var(--maroon); margin-right: 6px;"></i> Faculty Status &amp; Locator</div>
<div style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;">
      `;
      facRows.forEach(f => {
        const facName = `Prof. ${f.first_name} ${f.last_name}`;
        const facDept = f.department || 'PUPSJ Faculty';
        const roomStr = f.faculty_status_room ? `Room ${f.faculty_status_room}` : '';
        richHtml += `
  <div class="faculty-chat-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; box-shadow: var(--shadow-sm);">
    <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
      <span style="font-size: 13px; font-weight: 700; color: var(--text-primary);">${escapeHtml(facName)}</span>
      ${getStatusBadge(f.faculty_status)}
    </div>
    <div style="font-size: 11px; color: var(--text-secondary);">${escapeHtml(facDept)} ${roomStr ? '· ' + escapeHtml(roomStr) : ''}</div>
    ${f.faculty_status_note ? `<div style="font-size: 11px; color: var(--text-light); margin-top: 2px;"><i class="far fa-sticky-note"></i> ${escapeHtml(f.faculty_status_note)}</div>` : ''}
  </div>
        `;
      });
      richHtml += `</div>
<div style="margin-top: 10px;">
  <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('announcements')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 14px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
    <i class="fas fa-user-tie"></i> Open Professor Locator
  </button>
</div>`;

      return await commitReply({ response: fil ? 'Narito ang kasalukuyang status ng mga faculty:' : 'Here is the current faculty availability status:', richHtml, intent: 'module.faculty', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'live_db', logBotText: '[Rich System Content: Faculty Status]' });
    }

    else if (isEnrollQuery) {
      const responseText = "Here is the standard enrollment guide for PUP San Juan:";
      let richHtml = `
<div style="font-weight: 700; margin-bottom: 8px;"><i class="fas fa-clipboard-list" style="color: var(--maroon); margin-right: 6px;"></i> PUP San Juan Enrollment Procedure</div>
<div class="enrollment-chat-card" style="background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 8px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; box-shadow: var(--shadow-sm);">
  <div style="display: flex; gap: 10px; align-items: flex-start;">
    <span style="background: var(--maroon); color: #fff; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0;">1</span>
    <div>
      <div style="font-size: 12px; font-weight: 700; color: var(--text-primary);">Admission &amp; Qualification</div>
      <div style="font-size: 11px; color: var(--text-secondary);">Confirm PUPCET results or obtain admission evaluation approval from the campus admissions committee.</div>
    </div>
  </div>
  <div style="display: flex; gap: 10px; align-items: flex-start;">
    <span style="background: var(--maroon); color: #fff; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0;">2</span>
    <div>
      <div style="font-size: 12px; font-weight: 700; color: var(--text-primary);">Online Profile &amp; Registration</div>
      <div style="font-size: 11px; color: var(--text-secondary);">Log in to the PUPSJ CIAS / SIS to complete your student profile and submit the required registration forms.</div>
    </div>
  </div>
  <div style="display: flex; gap: 10px; align-items: flex-start;">
    <span style="background: var(--maroon); color: #fff; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0;">3</span>
    <div>
      <div style="font-size: 12px; font-weight: 700; color: var(--text-primary);">Document Verification</div>
      <div style="font-size: 11px; color: var(--text-secondary);">Submit physical credentials (Form 137/138, PSA Birth Certificate, Certificate of Good Moral Character) to the Registrar's Office.</div>
    </div>
  </div>
  <div style="display: flex; gap: 10px; align-items: flex-start;">
    <span style="background: var(--maroon); color: #fff; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0;">4</span>
    <div>
      <div style="font-size: 12px; font-weight: 700; color: var(--text-primary);">Section Assignment &amp; Confirmation</div>
      <div style="font-size: 11px; color: var(--text-secondary);">Receive your Certificate of Registration (COR) with assigned subjects, section timetable, and class schedule.</div>
    </div>
  </div>
  <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; padding-top: 10px; border-top: 1px solid var(--border);">
    <button type="button" class="btn btn-sm btn-primary" onclick="window.navigateTo('queueing')" style="background: var(--maroon); color: #fff; border: none; border-radius: 6px; padding: 6px 12px; font-size: 11px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;">
      <i class="fas fa-ticket-alt"></i> Registrar Appointments / Queue
    </button>
    <button type="button" class="btn btn-sm btn-secondary" onclick="window.navigateTo('documents')" style="background: transparent; border: 1.5px solid var(--border); color: var(--text-primary); border-radius: 6px; padding: 6px 12px; font-size: 11px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;">
      <i class="fas fa-file-alt"></i> Download Forms
    </button>
  </div>
</div>`;

      return await commitReply({ response: fil ? 'Narito ang standard enrollment guide para sa PUP San Juan:' : responseText, richHtml, intent: 'guide.enrollment', routerUsed: route.routerUsed, language: activeLang, sourceTier: 'deterministic', logBotText: '[Rich System Content: Enrollment Steps]' });
    }

    // ── Handbook / General AI pipeline (scoped module lookup & L1/L2 caching) ──
    const normalizedMsg = effectiveMessage.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!mem.isFollowUp && !isCorrection) {
      const cachedAnswer = await getPersistedHandbookAnswer(activeLang, normalizedMsg);
      if (cachedAnswer) {
        return await commitReply({
          response: cachedAnswer.response,
          images: cachedAnswer.images || [],
          intent: route.intent || 'handbook.qa',
          slots: route.slots || {},
          routerUsed: route.routerUsed,
          language: activeLang,
          sourceTier: `${cachedAnswer.sourceTier}_cached`,
        });
      }
    }

    // Fast path: check KB / Charter direct answers BEFORE firing any DB module queries
    let directAnswer = buildDirectAnswer(effectiveMessage, [], {});
    let doc_context = [];
    let live_data = {};
    let botResponse = '';
    let images = [];
    let sourceTier = 'deterministic';

    if (!directAnswer) {
      const needsAnyModule = Object.values(MODULE_RE).some(re => re.test(effectiveMessage));
      if (needsAnyModule) {
        const fetched = await getAllModuleContexts(effectiveMessage, user);
        doc_context = fetched.doc_context;
        live_data = fetched.live_data;
        directAnswer = buildDirectAnswer(effectiveMessage, doc_context, live_data);
      }
    }

    if (directAnswer) {
      botResponse = directAnswer;
      sourceTier = 'kb_direct';
    } else {
      try {
        const aiQuery = mem.isFollowUp ? message : effectiveMessage;
        const data = await askAI(aiQuery, history, doc_context, live_data);
        botResponse = data.response;
        sourceTier = `ai_${data.llm_used || 'sidecar'}`;
      } catch (aiErr) {
        console.warn('[Chatbot] AI sidecar unavailable, using keyword fallback:', aiErr.message);
        const fallback = await keywordFallback(effectiveMessage);
        botResponse = fallback.text;
        images = fallback.images || [];
        sourceTier = 'keyword_fallback';
      }
    }

    const hasLiveContext = Boolean(doc_context.length || Object.keys(live_data).length);
    if (!mem.isFollowUp && !isCorrection && !hasLiveContext && botResponse) {
      await setPersistedHandbookAnswer(activeLang, normalizedMsg, { response: botResponse, images, sourceTier });
    }

    return await commitReply({
      response: botResponse,
      images,
      intent: route.intent || 'handbook.qa',
      slots: route.slots || {},
      routerUsed: route.routerUsed,
      language: activeLang,
      sourceTier,
    });
}

// ── Chat endpoint (standard JSON) ─────────────────────────────────────────────
router.post('/message', authenticateToken, async (req, res) => {
  try {
    const { message, history = [] } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }
    const quota = checkChatbotUserQuota(req.user);
    if (!quota.allowed) {
      return res.status(429).json({ error: quota.error });
    }
    const result = await processChatMessage(req.user, message, history);
    res.json(result);
  } catch (err) {
    console.error('Chatbot error:', err);
    res.status(500).json({ error: 'Chatbot failed to respond' });
  }
});

// ── Streaming chat endpoint (SSE: progressive deltas + final structured payload) ──
router.post('/message/stream', authenticateToken, async (req, res) => {
  try {
    const { message, history = [] } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }
    const quota = checkChatbotUserQuota(req.user);
    if (!quota.allowed) {
      return res.status(429).json({ error: quota.error });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => { closed = true; });

    const result = await processChatMessage(req.user, message, history);
    if (closed) return;

    const text = String(result.response || '');
    // Stream progressive deltas when not a richHtml widget-only wrapper
    if (!result.richHtml && text.length > 0) {
      const tokens = text.match(/\S+\s*/g) || [text];
      const chunkSize = Math.max(2, Math.ceil(tokens.length / 18));
      for (let i = 0; i < tokens.length; i += chunkSize) {
        if (closed) return;
        const delta = tokens.slice(i, i + chunkSize).join('');
        res.write(`event: delta\ndata: ${JSON.stringify({ delta })}\n\n`);
        if (i + chunkSize < tokens.length) {
          await new Promise(r => setTimeout(r, 12));
        }
      }
    }

    if (!closed) {
      res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
      res.end();
    }
  } catch (err) {
    console.error('Chatbot stream error:', err);
    try {
      res.write(`event: error\ndata: ${JSON.stringify({ error: 'Chatbot failed to respond' })}\n\n`);
      res.end();
    } catch (_) {}
  }
});

// ── Phase 6: Feedback endpoints ───────────────────────────────────────────────
router.post('/feedback', authenticateToken, async (req, res) => {
  try {
    await ensureChatbotLogColumns();
    const { logId, feedback, comment = null } = req.body || {};
    if (!logId || ![1, -1, 0].includes(Number(feedback))) {
      return res.status(400).json({ error: 'Valid logId and feedback (1, -1, or 0) are required' });
    }

    const fbVal = Number(feedback) === 0 ? null : Number(feedback);
    const cleanComment = comment ? String(comment).trim().slice(0, 500) : null;
    const isAdmin = req.user.role === 'admin' || req.user.role === 'superadmin';

    const where = isAdmin ? 'id = ?' : 'id = ? AND user_id = ?';
    const params = isAdmin ? [fbVal, cleanComment, logId] : [fbVal, cleanComment, logId, req.user.id];

    await pool.query(
      `UPDATE chatbot_logs SET feedback = ?, feedback_comment = ? WHERE ${where}`,
      params
    );
    res.json({ ok: true, logId, feedback: fbVal });
  } catch (err) {
    console.error('[Chatbot feedback] error:', err.message);
    res.status(500).json({ error: 'Failed to save feedback' });
  }
});

router.get('/feedback/summary', authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    await ensureChatbotLogColumns();
    const statsRes = await pool.query(
      `SELECT
         COUNT(*) AS total_logs,
         SUM(CASE WHEN feedback = 1 THEN 1 ELSE 0 END) AS thumbs_up,
         SUM(CASE WHEN feedback = -1 THEN 1 ELSE 0 END) AS thumbs_down,
         ROUND(AVG(response_time_ms)) AS avg_latency_ms
       FROM chatbot_logs`
    );
    const topDownRes = await pool.query(
      `SELECT user_message, intent, source_tier, feedback_comment, created_at
       FROM chatbot_logs
       WHERE feedback = -1
       ORDER BY created_at DESC
       LIMIT 20`
    );
    res.json({
      stats: statsRes.rows[0] || {},
      router: getGeminiHealth(),
      recentDownvoted: topDownRes.rows,
    });
  } catch (err) {
    console.error('[Chatbot feedback summary] error:', err.message);
    res.status(500).json({ error: 'Failed to load feedback summary' });
  }
});

// ── Admin AI Token & Provider Health Dashboard Endpoint ─────────────────────
router.get('/health', authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    await ensureChatbotLogColumns();

    const [tierRows] = await dbPool.query(
      `SELECT COALESCE(source_tier, 'unknown') AS source_tier, COUNT(*) AS count
       FROM chatbot_logs
       WHERE created_at >= CURDATE()
       GROUP BY source_tier
       ORDER BY count DESC`
    );
    const [cacheStats] = await dbPool.query(
      `SELECT COUNT(*) AS active_entries, COALESCE(SUM(hit_count), 0) AS total_hits
       FROM chatbot_answer_cache
       WHERE expires_at > NOW()`
    );

    let sidecarHealth = null;
    try {
      const sidecarRes = await fetch(`${AI_SIDECAR_URL}/health`, {
        headers: getSidecarHeaders(),
        signal: AbortSignal.timeout(4000),
      });
      if (sidecarRes.ok) sidecarHealth = await sidecarRes.json();
    } catch (e) {
      sidecarHealth = { status: 'unreachable', error: e.message };
    }

    res.json({
      router: getGeminiHealth(),
      nodeCache: {
        entries: HANDBOOK_RESPONSE_CACHE.size,
        max: HANDBOOK_CACHE_MAX,
        ttlMinutes: Math.round(HANDBOOK_CACHE_TTL_MS / 60000),
      },
      dbCache: {
        activeEntries: Number(cacheStats[0]?.active_entries || 0),
        totalHits: Number(cacheStats[0]?.total_hits || 0),
        ttlHours: CHATBOT_DB_CACHE_TTL_HOURS,
      },
      userQuotaLimits: {
        hourly: CHATBOT_USER_HOURLY_LIMIT,
        daily: CHATBOT_USER_DAILY_LIMIT,
      },
      todayBySourceTier: tierRows || [],
      sidecar: sidecarHealth,
    });
  } catch (err) {
    console.error('[Chatbot health] error:', err.message);
    res.status(500).json({ error: 'Failed to load chatbot health' });
  }
});

router.post('/cache/clear', authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    await ensureChatbotLogColumns();
    const nodeCleared = HANDBOOK_RESPONSE_CACHE.size;
    HANDBOOK_RESPONSE_CACHE.clear();
    const [dbRes] = await dbPool.query('DELETE FROM chatbot_answer_cache');
    let sidecarCleared = null;
    try {
      const r = await fetch(`${AI_SIDECAR_URL}/cache/clear`, {
        method: 'POST',
        headers: getSidecarHeaders(),
        signal: AbortSignal.timeout(4000),
      });
      if (r.ok) sidecarCleared = await r.json();
    } catch (_) {}

    res.json({
      ok: true,
      nodeCleared,
      dbCleared: dbRes?.affectedRows || 0,
      sidecarCleared,
    });
  } catch (err) {
    console.error('[Chatbot cache clear] error:', err.message);
    res.status(500).json({ error: 'Failed to clear chatbot cache' });
  }
});

// ── Chat history ──────────────────────────────────────────────────────────────
router.get('/history', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM chatbot_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [req.user.id]
    );
    res.json(result.rows.reverse());
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});

router._test = {
  classifyCasualChitchat,
  isCasualChitchat,
  isLikelyFollowUp,
  buildContextualQuery,
  getDocumentVisibilitySql,
  findBestMatch,
  matchKnowledgeBase,
  getTopKnowledgeMatches,
  buildDirectAnswer,
};

module.exports = router;
