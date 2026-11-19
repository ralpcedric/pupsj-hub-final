const { detectLanguage, extractYearFromText, findOfficialByQuery } = require('./chatbotFacts');

const CORRECTION_OR_NEGATION_RE = /\b(not\s+(asking|looking|talking|saying|referring|inquiring|mean)|was\s+not|wasn'?t|did\s+not|didn'?t|do\s+not|don'?t|am\s+not|'?m\s+not|never\s+asked|not\s+what\s+i|that'?s\s+not|that\s+is\s+not|wrong\s+(answer|response|topic|information|module|feature)|you\s+misunderstood|hindi\s+(ko\s+)?(tinatanong|hinihingi|ibig\s+sabihin|sinasabi|hanap|iyon|ito)|di\s+(ko\s+)?(tinatanong|hinihingi|ibig\s+sabihin|sinasabi|hanap)|mali\s+(ang\s+)?(sagot|tinutukoy|mo)|wag\s+mo|huwag\s+mo)\b/i;
const HANDBOOK_PUSHBACK_RE = /\b(you\s+(?:already\s+)?(?:have|know|got)\s+(?:that|this|the)\s+(?:info|information|answer|data)|(?:it'?s|that'?s|its|thats)\s+in\s+(?:your|the)\s+(?:handbook|system|knowledge\s*base)|check\s+(?:your|the)\s+(?:handbook|system|knowledge\s*base))\b/i;

const PRONOUN_OR_ELLIPSIS_RE = /\b(it|that|this|they|them|those|these|there|here|him|his|her|niya|nito|niyon|doon|dyan|jan|what about|how about|eh\s+(?:noong|nung|si|sa|ang|yung)|and\s+(?:in|for|noong|what|who|where)|what else|how so|which one|same one|before\s+(?:him|her|that)|after\s+(?:him|her|that)|pinalitan|sumunod)\b/i;
const LOCATION_FOLLOWUP_RE = /\b(where\s+is\s+(?:his|her|their|its|that|the)?\s*office|saan\s+(?:ang\s+)?(?:office|opisina|room|kuwarto)\s*(?:niya|nila|nito|noon)?|where\s+is\s+(?:that|it)|saan\s+(?:yon|yun|iyon|ito)|saan\s+office|what\s+floor|which\s+floor|anong\s+floor|saang\s+floor)\b/i;

const OFFICE_TO_LOCATION_TEXT = {
  director_office: "Director's Office",
  guidance: 'Academic Head Office',
  reception: 'OSAS / Office of Student Affairs',
  records: "Records Room / Registrar's Office",
  faculty_room: 'Faculty Room',
  cashier: "Cashier's Office",
  oss: 'Office of Student Services (OSS)',
  oss_head: "OSS Head's Office",
  computer_office: 'Guidance Office',
};

/**
 * Derive structured slot state from conversation history.
 * Works both with explicit turn.meta returned by newer clients AND via text inference from legacy turns.
 */
function extractConversationState(history = []) {
  if (!Array.isArray(history) || history.length === 0) {
    return { lastIntent: null, lastSlots: {}, lastUserMessage: '', lastBotMessage: '' };
  }

  // Find most recent substantive user turn (skip pushback / pure negations)
  let lastUserMessage = '';
  let lastBotMessage = '';
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    const u = String(turn?.user || '').trim();
    const b = String(turn?.bot || '').trim();
    if (!lastBotMessage && b) lastBotMessage = b;
    if (u && !HANDBOOK_PUSHBACK_RE.test(u) && !CORRECTION_OR_NEGATION_RE.test(u)) {
      lastUserMessage = u;
      if (turn?.meta && typeof turn.meta === 'object') {
        return {
          lastIntent: turn.meta.intent || null,
          lastSlots: turn.meta.slots || {},
          lastUserMessage: u,
          lastBotMessage: b,
        };
      }
      break;
    }
  }

  // Check if any recent turn carries structured meta
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]?.meta;
    if (m && typeof m === 'object' && (m.intent || m.slots)) {
      return {
        lastIntent: m.intent || null,
        lastSlots: m.slots || {},
        lastUserMessage: lastUserMessage || String(history[i]?.user || '').trim(),
        lastBotMessage,
      };
    }
  }

  // Fallback inference when client did not attach `meta`
  const inferredSlots = {};
  let inferredIntent = null;
  const combined = `${lastUserMessage} ${lastBotMessage}`.toLowerCase();

  if (/\bdirector\b/i.test(combined) && !/\b(where|saan|floor|corridor)\b/i.test(lastUserMessage.toLowerCase())) {
    inferredIntent = 'official.director';
    inferredSlots.entityType = 'director';
    inferredSlots.officeId = 'director_office';
    const yr = extractYearFromText(lastUserMessage) || extractYearFromText(lastBotMessage);
    if (yr) inferredSlots.year = yr;
  } else {
    const off = findOfficialByQuery(lastUserMessage);
    if (off) {
      inferredIntent = 'official.role';
      inferredSlots.entityType = 'official';
      inferredSlots.officialId = off.id;
      inferredSlots.officeId = off.officeId;
    }
  }

  return {
    lastIntent: inferredIntent,
    lastSlots: inferredSlots,
    lastUserMessage,
    lastBotMessage,
  };
}

/**
 * Determine whether current message is a contextual follow-up and resolve inherited slots cleanly.
 * Returns { isFollowUp, resolvedIntent, resolvedSlots, effectiveMessage, officeLocationQuery }.
 */
function resolveFollowUpMemory(message, history = []) {
  const text = String(message || '').trim();
  const state = extractConversationState(history);
  const lang = detectLanguage(text);

  if (!text || !Array.isArray(history) || history.length === 0) {
    return { isFollowUp: false, state, lang, resolvedIntent: null, resolvedSlots: {}, effectiveMessage: text };
  }
  if (CORRECTION_OR_NEGATION_RE.test(text)) {
    return { isFollowUp: false, state, lang, resolvedIntent: null, resolvedSlots: {}, effectiveMessage: text };
  }

  // Explicit pushback ("you have that info"): replay previous substantive user turn
  if (HANDBOOK_PUSHBACK_RE.test(text) && state.lastUserMessage) {
    return {
      isFollowUp: true,
      isPushback: true,
      state,
      lang,
      resolvedIntent: state.lastIntent,
      resolvedSlots: { ...state.lastSlots },
      effectiveMessage: state.lastUserMessage,
    };
  }

  const yearInMsg = extractYearFromText(text);
  const tokenCount = text.split(/\s+/).filter(Boolean).length;

  // "where is his/her/that office?" -> resolve officeId from previous entity slot!
  if (LOCATION_FOLLOWUP_RE.test(text) && state.lastSlots?.officeId) {
    const locName = OFFICE_TO_LOCATION_TEXT[state.lastSlots.officeId] || state.lastSlots.officeId;
    return {
      isFollowUp: true,
      state,
      lang,
      resolvedIntent: 'location.find',
      resolvedSlots: { ...state.lastSlots, locationQuery: locName },
      effectiveMessage: `where is ${locName}`,
      officeLocationQuery: locName,
    };
  }

  // Year-only or "how about 2023?" / "eh noong 2009?" follow-up on previous director/official query
  const hasExplicitNewEntity = /\b(event|events|announcement|lost|found|document|template|queue|schedule|enroll|professor|prof|faculty|vision|mission|hymn|logo|gym|library|clinic|cashier|guidance|comlab|avr)\b/i.test(text);
  const isBareYearFollowUp =
    Boolean(yearInMsg) &&
    tokenCount <= 6 &&
    !hasExplicitNewEntity &&
    (state.lastIntent === 'official.director' || state.lastIntent === 'official.role' || state.lastSlots?.entityType === 'director' || state.lastSlots?.entityType === 'official');

  if (isBareYearFollowUp) {
    return {
      isFollowUp: true,
      state,
      lang,
      resolvedIntent: state.lastIntent || 'official.director',
      resolvedSlots: { ...state.lastSlots, year: yearInMsg, queryType: 'year' },
      effectiveMessage: state.lastSlots?.entityType === 'official' && state.lastSlots?.officialId !== 'campus_director'
        ? `who was the ${state.lastSlots.officialId.replace(/_/g, ' ')} in ${yearInMsg}`
        : `who was the campus director in ${yearInMsg}`,
    };
  }

  // "who was before him?" / "before Alagon?" / "who succeeded him?"
  const beforeAfterFollowUp =
    /\b(before|after|predecessor|successor|previous|next|bago|sumunod|pinalitan)\b/i.test(text) &&
    /\b(him|her|that|them|niya|siya)\b/i.test(text) &&
    (state.lastIntent === 'official.director' || state.lastSlots?.entityType === 'director');

  if (beforeAfterFollowUp) {
    const queryType = /\b(after|successor|next|sumunod)\b/i.test(text) ? 'after' : 'before';
    return {
      isFollowUp: true,
      state,
      lang,
      resolvedIntent: 'official.director',
      resolvedSlots: {
        ...state.lastSlots,
        year: null,
        queryType,
        query_type: queryType,
        targetName: state.lastSlots.directorId || '',
        target_name: state.lastSlots.directorId || '',
      },
      effectiveMessage: `${queryType} ${state.lastSlots.directorId || 'current'} campus director`,
    };
  }

  // "and the registrar?" / "how about the academic head?"
  const officialInFollowUp = findOfficialByQuery(text);
  const isOfficialSwapFollowUp =
    Boolean(officialInFollowUp) &&
    tokenCount <= 6 &&
    (PRONOUN_OR_ELLIPSIS_RE.test(text) || !/\b(where|saan|floor|room|office\s+location)\b/i.test(text)) &&
    (state.lastIntent === 'official.director' || state.lastIntent === 'official.role' || state.lastIntent === 'official.list');

  if (isOfficialSwapFollowUp) {
    return {
      isFollowUp: true,
      state,
      lang,
      resolvedIntent: officialInFollowUp.id === 'campus_director' ? 'official.director' : 'official.role',
      resolvedSlots: {
        entityType: officialInFollowUp.id === 'campus_director' ? 'director' : 'official',
        officialId: officialInFollowUp.id,
        officeId: officialInFollowUp.officeId,
        year: yearInMsg || null,
      },
      effectiveMessage: text,
    };
  }

  const isGenericFollowUp =
    PRONOUN_OR_ELLIPSIS_RE.test(text) ||
    (tokenCount <= 2 && /^(who|what|when|where|why|and|more|next|details?|list)\??$/i.test(text));

  if (isGenericFollowUp && state.lastUserMessage) {
    return {
      isFollowUp: true,
      state,
      lang,
      resolvedIntent: null,
      resolvedSlots: { ...state.lastSlots },
      effectiveMessage: `${text} (context: ${state.lastUserMessage})`,
    };
  }

  return { isFollowUp: false, state, lang, resolvedIntent: null, resolvedSlots: {}, effectiveMessage: text };
}

module.exports = {
  CORRECTION_OR_NEGATION_RE,
  HANDBOOK_PUSHBACK_RE,
  extractConversationState,
  resolveFollowUpMemory,
  OFFICE_TO_LOCATION_TEXT,
};
