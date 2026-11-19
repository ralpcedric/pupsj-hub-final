const {
  detectLanguage,
  extractYearFromText,
  findOfficialByQuery,
} = require('./chatbotFacts');

const GEMINI_TIMEOUT_MS = parseInt(process.env.GEMINI_ROUTER_TIMEOUT_MS || '5500', 10);
const CIRCUIT_OPEN_MS = 60 * 1000;
const QUOTA_CIRCUIT_OPEN_MS = 15 * 60 * 1000; // Open longer on RPD/quota exhaustion
const FAILURE_THRESHOLD = 3;
const LOCAL_CONFIDENCE_THRESHOLD = Math.min(1, Math.max(0, parseFloat(process.env.ROUTER_LOCAL_CONFIDENCE_THRESHOLD || '0.85') || 0.85));

const geminiCircuit = {
  failures: 0,
  openUntil: 0,
  lastError: null,
};

const routerMetrics = {
  date: new Date().toISOString().slice(0, 10),
  localRouted: 0,
  geminiRouted: 0,
  cacheHits: 0,
  geminiErrors: 0,
};

function rolloverRouterMetrics() {
  const today = new Date().toISOString().slice(0, 10);
  if (routerMetrics.date !== today) {
    routerMetrics.date = today;
    routerMetrics.localRouted = 0;
    routerMetrics.geminiRouted = 0;
    routerMetrics.cacheHits = 0;
    routerMetrics.geminiErrors = 0;
  }
}

function isGeminiHealthy() {
  if (process.env.ENABLE_GEMINI_ROUTER === 'false') return false;
  if (!process.env.GEMINI_API_KEY) return false;
  if (Date.now() < geminiCircuit.openUntil) return false;
  return true;
}

function recordGeminiSuccess() {
  geminiCircuit.failures = 0;
  geminiCircuit.openUntil = 0;
  geminiCircuit.lastError = null;
}

function recordGeminiFailure(errMsg, hardOpen = false, cooldownMs = CIRCUIT_OPEN_MS) {
  rolloverRouterMetrics();
  routerMetrics.geminiErrors += 1;
  geminiCircuit.lastError = errMsg || 'unknown';
  geminiCircuit.failures += 1;
  if (hardOpen || geminiCircuit.failures >= FAILURE_THRESHOLD) {
    geminiCircuit.openUntil = Math.max(geminiCircuit.openUntil, Date.now() + cooldownMs);
  }
}

// Small bounded TTL cache for intent classification of stateless standalone messages
const ROUTE_CACHE = new Map();
const ROUTE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const ROUTE_CACHE_MAX = 1000;

function getCachedRoute(key) {
  const entry = ROUTE_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    ROUTE_CACHE.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedRoute(key, value) {
  if (ROUTE_CACHE.size >= ROUTE_CACHE_MAX) {
    const oldestKey = ROUTE_CACHE.keys().next().value;
    if (oldestKey) ROUTE_CACHE.delete(oldestKey);
  }
  ROUTE_CACHE.set(key, { value, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS });
}

const TOOL_DECLARATIONS = [
  {
    name: 'lookup_campus_director',
    description: 'Look up current, historical (by year 2008-present), first, predecessor/successor, tenure, or full list of PUP San Juan Campus Directors. NEVER use for office directions.',
    parameters: {
      type: 'OBJECT',
      properties: {
        year: { type: 'INTEGER', description: 'Four-digit year asked by user (e.g., 2017, 2023), if any.' },
        query_type: { type: 'STRING', enum: ['year', 'current', 'first', 'list', 'before', 'after', 'tenure'] },
        target_name: { type: 'STRING', description: 'Director surname/name if comparing before/after/tenure (e.g., Alagon, Delmo, Gutierrez, Sarmiento).' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['query_type', 'language'],
    },
  },
  {
    name: 'lookup_campus_official',
    description: 'Look up who holds a PUP San Juan official role (Academic Head, OSAS Head, Registrar, Guidance Counselor, Admissions Head, OJT Coordinator, Cashier, Cultural, Research, Extension) or list all officials.',
    parameters: {
      type: 'OBJECT',
      properties: {
        role: { type: 'STRING', description: 'Requested official role or surname.' },
        year: { type: 'INTEGER', description: 'Optional historical year mentioned by user.' },
        list_all: { type: 'BOOLEAN', description: 'True if asking for full list of PUP San Juan officials.' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'find_campus_location',
    description: 'Find where a room, office, facility, floor, restroom, lab, clinic, library, gym, or building area is located and show campus map directions. NEVER use when asking "who is" a person.',
    parameters: {
      type: 'OBJECT',
      properties: {
        location_query: { type: 'STRING', description: 'Room or office name (e.g. Director\'s Office, Records Room, Gym, Library, Room 205, OSAS, Guidance Office, Academic Head Office).' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['location_query', 'language'],
    },
  },
  {
    name: 'search_documents',
    description: 'Search downloadable forms, accreditation documents, clearance forms, or templates in Document Templates.',
    parameters: {
      type: 'OBJECT',
      properties: {
        keywords: { type: 'STRING' },
        is_category_followup: { type: 'BOOLEAN' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'get_events',
    description: 'Fetch upcoming campus events, activities, seminars, or calendar schedules from live database.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'get_announcements',
    description: 'Fetch recent campus announcements, news, updates, or memos from live database.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'get_faculty_status',
    description: 'Check live Professor Locator status (Available, In Class, In Office, Unavailable) or room of faculty members.',
    parameters: {
      type: 'OBJECT',
      properties: {
        professor_name: { type: 'STRING' },
        status_filter: { type: 'STRING', enum: ['available', 'in_class', 'in_office', 'unavailable', 'any'] },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'search_lost_found',
    description: 'Search reported lost or found items in PUPSJ HUB (not how-to instructions for posting).',
    parameters: {
      type: 'OBJECT',
      properties: {
        item_query: { type: 'STRING' },
        type_filter: { type: 'STRING', enum: ['lost', 'found', 'any'] },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'get_queueing_status',
    description: 'Check live registrar/cashier queue numbers, waiting count, or available appointment slots.',
    parameters: {
      type: 'OBJECT',
      properties: {
        asks_slots: { type: 'BOOLEAN' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'get_class_schedule',
    description: 'Look up student or section class schedules / timetables.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'get_enrollment_guide',
    description: 'Explain enrollment steps, freshmen enrollment requirements, or admission procedure.',
    parameters: {
      type: 'OBJECT',
      properties: {
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'get_loading_instructions',
    description: 'Explain how faculty submit teaching load requests or how admins manage loading requests.',
    parameters: {
      type: 'OBJECT',
      properties: {
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['language'],
    },
  },
  {
    name: 'get_charter_service',
    description: 'Look up Citizen Charter fees, requirements, and processing times (TOR, Informative Copy of Grades, CAV/Apostille, INC completion, LOA, Re-admission, Name Correction, Graduation).',
    parameters: {
      type: 'OBJECT',
      properties: {
        service_name: { type: 'STRING' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['service_name', 'language'],
    },
  },
  {
    name: 'search_handbook',
    description: 'Answer general PUP Student Handbook, vision/mission/core values, hymn, history, grading/academic rules, scholarship/OSFA, or other PUPSJ questions not covered by other tools.',
    parameters: {
      type: 'OBJECT',
      properties: {
        topic_query: { type: 'STRING' },
        language: { type: 'STRING', enum: ['en', 'tl', 'taglish'] },
      },
      required: ['topic_query', 'language'],
    },
  },
];

const TOOL_TO_INTENT = {
  lookup_campus_director: 'official.director',
  lookup_campus_official: 'official.role',
  find_campus_location: 'location.find',
  search_documents: 'module.documents',
  get_events: 'module.events',
  get_announcements: 'module.announcements',
  get_faculty_status: 'module.faculty',
  search_lost_found: 'module.lostfound',
  get_queueing_status: 'module.queueing',
  get_class_schedule: 'module.schedule',
  get_enrollment_guide: 'guide.enrollment',
  get_loading_instructions: 'guide.loading',
  get_charter_service: 'charter.service',
  search_handbook: 'handbook.qa',
};

const ROUTER_SYSTEM_PROMPT = `You are the strict intent & slot router for PUPBot (PUP San Juan Campus AI Assistant).
Choose the single best tool call for the user's latest message.
Rules:
1. "who is the director..." / "sino ang director..." (with or without a year like 2017) -> ALWAYS call lookup_campus_director. NEVER call find_campus_location for "who is" questions.
2. If a 4-digit year is present (e.g. 2017, 2008, 2023), set query_type="year" and extract the integer year.
3. Questions about past/former/all directors -> lookup_campus_director(query_type="list"); first director -> query_type="first"; before/after someone -> query_type="before" or "after".
4. Questions about who holds other official roles (Academic Head, OSAS Head, Registrar, Guidance Counselor, Admissions, OJT, Cashier) -> lookup_campus_official.
5. Questions asking "where is / saan ang / directions / what floor / nasaan" a room or office -> find_campus_location.
6. Set language to "en" (English), "tl" (pure Tagalog/Filipino), or "taglish" (mixed Filipino + English).`;

/**
 * Option A: Gemini function-calling intent & slot router.
 */
async function classifyWithGemini(message, memoryState = null) {
  if (!isGeminiHealthy()) return null;

  const apiKey = process.env.GEMINI_API_KEY;
  const envModel = (process.env.GEMINI_ROUTER_MODEL || '').replace(/^models\//, '');
  const models = Array.from(new Set([envModel || 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite']));

  let contextHint = '';
  if (memoryState?.lastIntent || memoryState?.lastUserMessage) {
    contextHint = `\nPrior conversation context: lastIntent=${memoryState.lastIntent || 'none'}, lastSlots=${JSON.stringify(memoryState.lastSlots || {})}, lastUser="${(memoryState.lastUserMessage || '').slice(0, 120)}"`;
  }

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: ROUTER_SYSTEM_PROMPT + contextHint }] },
          contents: [{ role: 'user', parts: [{ text: message }] }],
          tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
          toolConfig: { functionCallingConfig: { mode: 'ANY' } },
          generationConfig: { temperature: 0, maxOutputTokens: 200 },
        }),
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      });

      if (res.status === 404) {
        continue; // Try fallback model name
      }
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        let bodyText = '';
        try { bodyText = await res.text(); } catch (_) {}
        const isDailyQuota = /quota|perday|exceeded|resource_exhausted/i.test(bodyText);
        recordGeminiFailure(
          `HTTP ${res.status}${isDailyQuota ? ' (quota)' : ''}`,
          true,
          isDailyQuota ? QUOTA_CIRCUIT_OPEN_MS : CIRCUIT_OPEN_MS
        );
        return null;
      }
      if (!res.ok) {
        recordGeminiFailure(`HTTP ${res.status}`, false);
        continue;
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const fnCall = parts.find(p => p.functionCall)?.functionCall;
      if (!fnCall || !fnCall.name || !TOOL_TO_INTENT[fnCall.name]) {
        recordGeminiFailure('No valid functionCall in Gemini response', false);
        return null;
      }

      recordGeminiSuccess();
      rolloverRouterMetrics();
      routerMetrics.geminiRouted += 1;
      const args = fnCall.args || {};
      const lang = args.language || detectLanguage(message);
      let intent = TOOL_TO_INTENT[fnCall.name];
      if (fnCall.name === 'lookup_campus_official' && args.list_all) {
        intent = 'official.list';
      }

      return {
        intent,
        toolName: fnCall.name,
        slots: args,
        language: lang,
        routerUsed: 'gemini',
        confidence: 0.92,
      };
    } catch (err) {
      recordGeminiFailure(err.message, false);
    }
  }
  return null;
}

const EXPLICIT_LOCATION_RE = /\b(where\s*(is|are|can\s*i\s*find)|saan\s*(ang|banda|makikita|matatagpuan|pumunta|yung)|how\s*to\s*(go|get)\s*to|location\s*of|directions?\s*to|nasaan\s*(ang|si|yung)?|mapa\s*ng|floorplan|papunta|what\s+floor|which\s+floor|anong\s+floor|saang\s+floor)\b/i;
const LOCATION_NOUN_RE = /\b(office|room|rm|hall|wing|floor|building|bldg|lobby|hallway|entrance|exit|stairs|elevator|cr|restroom|toilet|banyo)\b/i;
const PERSON_WHO_RE = /\b(who\s+(?:is|was|are|were|became|served)|sino(?:\s+ang)?|sinong|pangalan\s+ng|name\s+of)\b/i;
const LOCATION_FACILITY_RE = /\b(gym|gymnasium|court|basketball|library|aklatan|comlab|avr|clinic|cashier|guidance|mph|osas|office\s+of\s+student\s+affairs|records\s*room|faculty\s*room|security\s*room|maintenance\s*room|conference\s*room|room\s*\d{3}|mb\s*\d{3})\b/i;

function detectDirectorQueryType(low, year = null) {
  if (year !== null) return 'year';
  if (/\b(first|una|unang|kauna-unahan|founder\s+director)\b/i.test(low)) return 'first';
  if (/\b(before|predecessor|previous\s+to|pinalitan\s+ni|bago\s+si)\b/i.test(low)) return 'before';
  if (/\b(after|successor|succeeded|sumunod)\b/i.test(low)) return 'after';
  if (/\b(how\s+long|tenure|ilang\s+taon|gaano\s+katagal|terms?)\b/i.test(low)) return 'tenure';
  if (/\b(directors|list|all|former|past|previous|history|timeline|lahat|mga\s+(?:naging|nakaraang|dating)|dating\s+director)\b/i.test(low)) return 'list';
  return 'current';
}

/**
 * Option B: Deterministic local scored classifier & slot extractor (fallback and safety cross-validator).
 */
function classifyWithLocalScorer(message, memoryResult = null) {
  const text = String(message || '').trim();
  const low = text.toLowerCase();
  const lang = detectLanguage(text);
  const year = extractYearFromText(text);

  // Respect resolved follow-up memory if deterministic
  if (memoryResult?.isFollowUp && memoryResult.resolvedIntent) {
    return {
      intent: memoryResult.resolvedIntent,
      slots: { ...memoryResult.resolvedSlots, language: lang },
      language: lang,
      routerUsed: 'local_fallback_memory',
      confidence: 0.95,
    };
  }

  // 1. Person vs Location disambiguation (CRITICAL: "who is ..." never becomes location.find unless explicit location phrase)
  const asksLocationExplicitly = EXPLICIT_LOCATION_RE.test(text);
  const asksWhoPerson = PERSON_WHO_RE.test(text);
  const mentionsDirector = /\b(?:campus\s*)?directors?\b/i.test(low) && !/\b(osfa|scholarship|ched\s+regional)\b/i.test(low);
  const matchedOfficial = findOfficialByQuery(low);
  const asksOfficialsList = /\b(officials?|office\s+heads?|faculty\s+heads?|administrators?|administration\s+officers)\b/i.test(low) &&
    !/\b(where|saan|floor|room)\b/i.test(low);

  // Director queries (identity, year, list, first, before/after, tenure)
  if (mentionsDirector && !asksLocationExplicitly && !/\bdirector(?:'?s)?\s+office\b/i.test(low)) {
    const queryType = detectDirectorQueryType(low, year);
    let targetName = '';
    for (const candidate of ['sarmiento', 'gutierrez', 'delmo', 'alagon']) {
      if (low.includes(candidate)) targetName = candidate;
    }

    return {
      intent: 'official.director',
      slots: { year, query_type: queryType, target_name: targetName, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.96,
    };
  }

  if (asksOfficialsList) {
    return {
      intent: 'official.list',
      slots: { list_all: true, year, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.94,
    };
  }

  if (matchedOfficial && !asksLocationExplicitly && (asksWhoPerson || !LOCATION_NOUN_RE.test(low))) {
    if (matchedOfficial.id === 'campus_director') {
      return {
        intent: 'official.director',
        slots: { year, query_type: detectDirectorQueryType(low, year), target_name: matchedOfficial.name, language: lang },
        language: lang,
        routerUsed: 'local_fallback',
        confidence: 0.95,
      };
    }
    return {
      intent: 'official.role',
      slots: { role: matchedOfficial.aliases[0], year, list_all: false, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.93,
    };
  }

  // 2. Wayfinding / Campus Location (strictly blocked when asking "who is" without explicit "where/saan")
  const hasLocationCue = asksLocationExplicitly || (!asksWhoPerson && LOCATION_FACILITY_RE.test(low)) ||
    (!asksWhoPerson && LOCATION_NOUN_RE.test(low) && /\b(director|academic\s*head|acad\s*head|registrar|oss|osas|osa|room\s*\d{3}|mb\s*\d{3})\b/i.test(low));
  if (hasLocationCue && !asksWhoPerson && !/\b(fee|fees|requirements?|magkano|kailangan|steps?|how\s+to\s+(?:request|get|file|apply|post|report))\b/i.test(low)) {
    return {
      intent: 'location.find',
      slots: { location_query: text, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.91,
    };
  }

  // 3. Loading instructions
  if (/\b(loading|load\s+request|teaching\s+load|subject\s+request|submit.*load|class\s+offering|approve.*load|reject.*load|paano.*mag-request.*subject)\b/i.test(low)) {
    return {
      intent: 'guide.loading',
      slots: { language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.92,
    };
  }

  // 4. Faculty status / Professor locator
  if (/\b(faculty\s*status|professor\s*locator|prof\s*locator|faculty\s*locator|professor\s*status|faculty\s*availability|where\s*is\s*(prof|professor|teacher|faculty))\b/i.test(low) ||
      (/\b(professor|prof|faculty|guro|teacher|instructor)\b/i.test(low) && /\b(status|locator|where|saan|nasaan|available|availability|office|room|in class|in office)\b/i.test(low))) {
    return {
      intent: 'module.faculty',
      slots: { professor_name: text, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.9,
    };
  }

  // 5. Enrollment steps
  if (/\b(enrollment\s*steps|enrollment\s*guide|enrollment\s*process|enrollment\s*procedure|how\s*to\s*enroll|paano\s*mag-?enroll|enrollment\s*requirements)\b/i.test(low) ||
      (/\b(enroll|enrollment)\b/i.test(low) && /\b(step|steps|guide|process|procedure|how|requirements|paano)\b/i.test(low))) {
    return {
      intent: 'guide.enrollment',
      slots: { language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.9,
    };
  }

  // 6. Charter fee / service lookup
  if (/\b(tor|transcript\s*of\s*records|informative\s*copy\s*of\s*grades|copy\s*of\s*grades|cav|apostille|inc\s*completion|completion\s*of\s*incomplete|correction\s*of\s*grade|leave\s*of\s*absence|\bloa\b|re-?admission|returnee|correction\s*of\s*name|graduation\s*application)\b/i.test(low)) {
    return {
      intent: 'charter.service',
      slots: { service_name: text, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.9,
    };
  }

  // 7. Live DB Modules (Queueing, Documents, Schedule, Announcements, Events, Lost & Found)
  if (/\b(queue|queuing|ticket|tickets|appointment|appointments|slots?|now serving|pila)\b/i.test(low)) {
    return {
      intent: 'module.queueing',
      slots: { asks_slots: /\b(slot|slots|oras|time)\b/i.test(low), language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.89,
    };
  }

  if (/\b(clearance\s*form|accreditation\s*(document|template|form|files)|document\s*templates?|templates?|download.*form|porma|dokumento)\b/i.test(low) &&
      !/\b(schedule|announcement|event|lost|found|faculty|enroll)\b/i.test(low)) {
    return {
      intent: 'module.documents',
      slots: { keywords: text, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.88,
    };
  }

  if (/\b(class\s*schedule|my\s*schedule|timetable|schedules?)\b/i.test(low) && !/\b(lost|found|faculty\s*status|enroll)\b/i.test(low)) {
    return {
      intent: 'module.schedule',
      slots: { query: text, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.88,
    };
  }

  if ((/\b(latest|new|recent|any|what|check|show|anong)\b/i.test(low) && /\b(announcements?|news|updates?|anunsyo|balita|abiso)\b/i.test(low)) ||
      /^\s*(latest\s*)?announcements?\s*$/i.test(low)) {
    return {
      intent: 'module.announcements',
      slots: { query: text, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.88,
    };
  }

  if ((/\b(upcoming|coming|next|any|what|check|show|kailan|anong)\b/i.test(low) && /\b(events?|calendar|activit(?:y|ies)|kaganapan|aktibidad)\b/i.test(low)) ||
      /^\s*(upcoming\s*)?events?\s*$/i.test(low)) {
    return {
      intent: 'module.events',
      slots: { query: text, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.88,
    };
  }

  const asksHowToPostLF = /\b(how\s+to|where\s+can\s+i|how\s+do\s+i|paano)\s+(post|report|submit|create|claim|mag-report|ireport)\b/i.test(low);
  if (!asksHowToPostLF && (
    /\b(lost\s*(&|and)?\s*found|lost\s*items?|found\s*items?|missing\s*items?|nawawala|nawala|na-?lost|nahanap|nakita)\b/i.test(low) ||
    (/\b(keys|phone|wallet|bag|card|tumbler|bottle|id|umbrella|gamit|pitaka|susi)\b/i.test(low) && /\b(lost|found|missing|check|ano|may|meron|someone)\b/i.test(low))
  )) {
    return {
      intent: 'module.lostfound',
      slots: { item_query: text, language: lang },
      language: lang,
      routerUsed: 'local_fallback',
      confidence: 0.88,
    };
  }

  return {
    intent: 'handbook.qa',
    slots: { topic_query: text, language: lang },
    language: lang,
    routerUsed: 'local_fallback',
    confidence: 0.65,
  };
}

/**
 * Dual-layer router:
 * 1. Option A: Gemini function-calling router (when GEMINI_API_KEY is healthy & not a deterministic memory follow-up)
 * 2. Cross-validate Option A output against deterministic safety/time-awareness rules
 * 3. Option B: Local scored classifier automatic fallback when Gemini fails/times out/unavailable
 */
async function classifyIntent(message, { memoryResult = null, forceLocal = false } = {}) {
  rolloverRouterMetrics();
  const effectiveText = memoryResult?.effectiveMessage || String(message || '').trim();
  const localDecision = classifyWithLocalScorer(effectiveText, memoryResult);

  // Local-first fast path: skip Gemini whenever deterministic follow-up memory resolved
  // OR local classifier confidence clears the threshold (saves 60-75% of Gemini router calls).
  if (
    forceLocal ||
    (memoryResult?.isFollowUp && memoryResult.resolvedIntent) ||
    localDecision.confidence >= LOCAL_CONFIDENCE_THRESHOLD
  ) {
    routerMetrics.localRouted += 1;
    return localDecision;
  }

  const cacheKey = effectiveText.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!memoryResult?.isFollowUp) {
    const cached = getCachedRoute(cacheKey);
    if (cached) {
      routerMetrics.cacheHits += 1;
      return { ...cached, routerUsed: `${cached.routerUsed}_cached` };
    }
  }

  const geminiDecision = await classifyWithGemini(effectiveText, memoryResult?.state);
  if (!geminiDecision) {
    routerMetrics.localRouted += 1;
    return localDecision;
  }

  // Guardrail cross-check:
  // 1) Never allow Gemini to route a "who is / sino ang" question into location.find when local scorer detected an official/director.
  if (geminiDecision.intent === 'location.find' && PERSON_WHO_RE.test(effectiveText) && !EXPLICIT_LOCATION_RE.test(effectiveText)) {
    return localDecision;
  }
  // 2) Ensure year extracted in query is never lost for director/official lookups
  const yearInText = extractYearFromText(effectiveText);
  if (yearInText && !geminiDecision.slots?.year) {
    geminiDecision.slots = { ...geminiDecision.slots, year: yearInText };
    if (geminiDecision.intent === 'official.director' && geminiDecision.slots.query_type === 'current') {
      geminiDecision.slots.query_type = 'year';
    }
  }
  // 3) If user asks about campus directors or another high-confidence structured domain that Gemini misrouted to generic handbook
  if (geminiDecision.intent === 'handbook.qa' && localDecision.confidence >= 0.9) {
    return localDecision;
  }

  if (!memoryResult?.isFollowUp) {
    setCachedRoute(cacheKey, geminiDecision);
  }
  return geminiDecision;
}

module.exports = {
  TOOL_DECLARATIONS,
  classifyIntent,
  classifyWithGemini,
  classifyWithLocalScorer,
  getGeminiHealth: () => {
    rolloverRouterMetrics();
    return {
      ...geminiCircuit,
      healthy: isGeminiHealthy(),
      localConfidenceThreshold: LOCAL_CONFIDENCE_THRESHOLD,
      routeCacheSize: ROUTE_CACHE.size,
      metricsToday: { ...routerMetrics },
    };
  },
  resetGeminiCircuitForTest: () => {
    geminiCircuit.failures = 0;
    geminiCircuit.openUntil = 0;
    geminiCircuit.lastError = null;
    ROUTE_CACHE.clear();
  },
};
