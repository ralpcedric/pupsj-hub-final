const fs = require('fs');
const path = require('path');

const FACTS_DIR = path.join(__dirname, '..', 'data', 'facts');

function loadJson(fileName) {
  const fullPath = path.join(FACTS_DIR, fileName);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

const DIRECTORS_DATA = loadJson('directors.json');
const OFFICIALS_DATA = loadJson('officials.json');
const CAMPUS_DATA = loadJson('campus.json');

const TAGALOG_WORDS = new Set([
  'sino', 'sinong', 'saan', 'nasaan', 'kailan', 'paano', 'ano', 'anong', 'ano-ano', 'anu-ano',
  'bakit', 'magkano', 'ilan', 'ilang', 'nung', 'noong', 'ngayon', 'dati', 'una', 'unang',
  'bago', 'pagkatapos', 'ang', 'ng', 'sa', 'si', 'ni', 'kay', 'mga', 'ba', 'po', 'yung',
  'ito', 'iyan', 'iyon', 'pwede', 'puwede', 'meron', 'may', 'mayroon', 'wala', 'nawawala',
  'nawala', 'nahanap', 'nakita', 'guro', 'aklatan', 'banyo', 'pila', 'bayad', 'oras',
  'taon', 'taong', 'kumusta', 'kamusta', 'salamat', 'oo', 'opo', 'hindi', 'di', 'paki',
  'pakisabi', 'tingin', 'patingin', 'hanap', 'gamit', 'susi', 'pitaka', 'mag-request',
  'kaganapan', 'anunsyo', 'balita', 'dokumento', 'tanggapan', 'banda', 'makikita',
]);

const ENGLISH_CONTENT_WORDS = new Set([
  'who', 'what', 'when', 'where', 'why', 'how', 'is', 'are', 'was', 'were', 'the', 'of',
  'in', 'for', 'to', 'from', 'with', 'about', 'year', 'current', 'present', 'now', 'first',
  'former', 'past', 'previous', 'list', 'all', 'before', 'after', 'campus', 'director',
  'officials', 'office', 'room', 'floor', 'building', 'enroll', 'enrollment', 'schedule',
  'event', 'events', 'announcement', 'announcements', 'document', 'documents', 'template',
  'lost', 'found', 'faculty', 'professor', 'queue', 'fee', 'fees', 'requirements',
]);

/**
 * Detect prompt language ('en', 'tl', or 'taglish').
 */
function detectLanguage(text) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\-\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (!words.length) return 'en';

  let tlHits = 0;
  let enHits = 0;
  for (const w of words) {
    if (TAGALOG_WORDS.has(w)) tlHits++;
    if (ENGLISH_CONTENT_WORDS.has(w)) enHits++;
  }

  if (tlHits === 0) return 'en';
  if (tlHits >= 2 && enHits === 0) return 'tl';
  if (tlHits >= 1 && enHits >= 1) return 'taglish';
  return tlHits >= 1 ? 'tl' : 'en';
}

function isFilipino(lang) {
  return lang === 'tl' || lang === 'taglish';
}

function formatYearRange(term, lang = 'en') {
  const endLabel = term.endYear ? String(term.endYear) : (lang === 'tl' ? 'Kasalukuyan' : 'Present');
  return `${term.startYear} – ${endLabel}`;
}

function extractYearFromText(text) {
  const m = String(text || '').match(/\b(19\d{2}|20\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function resolveDirector({ year = null, queryType = 'auto', targetName = '', lang = 'en' } = {}) {
  const terms = DIRECTORS_DATA.terms || [];
  const currentYear = new Date().getFullYear();
  const fil = isFilipino(lang);
  const currentDirector = terms.find(t => t.current) || terms[terms.length - 1];
  const explicitStructuralQuery = ['first', 'before', 'after', 'list', 'tenure'].includes(queryType);

  // 1. Specific year lookup (skipped when explicitly asking before/after/first/list/tenure)
  if (!explicitStructuralQuery && year !== null && year !== undefined && !Number.isNaN(Number(year))) {
    const y = Number(year);
    if (y < DIRECTORS_DATA.establishedYear) {
      const response = fil
        ? `Noong **${y}**, hindi pa naitatatag ang **PUP San Juan Campus** (opisyal itong itinatag noong **February 20, 2008**).\n\nAng unang Campus Director ay si **${terms[0].name}** (${formatYearRange(terms[0], lang)}).`
        : `In **${y}**, **PUP San Juan Campus** did not yet exist — the campus was officially established on **February 20, 2008**.\n\nThe first Campus Director was **${terms[0].name}** (${formatYearRange(terms[0], 'en')}).`;
      return {
        response,
        source: DIRECTORS_DATA.source,
        suggestions: fil
          ? ['Sino-sino ang mga naging Campus Director?', 'Sino ang kasalukuyang Campus Director?', 'Kasaysayan ng PUP San Juan']
          : ['List all PUP San Juan directors', 'Who is the current Campus Director?', 'History of PUP San Juan'],
        slots: { entityType: 'director', intent: 'official.director', year: y, directorId: terms[0].id, officeId: 'director_office' },
      };
    }

    if (y > currentYear) {
      const response = fil
        ? `Para sa taong **${y}** (hinaharap), ang pinakahuling nakatala ay ang kasalukuyang Campus Director na si **${currentDirector.name}** (${currentDirector.rank}, ${formatYearRange(currentDirector, lang)}).\n\nSource: ${DIRECTORS_DATA.source}`
        : `Records are only verified up to **${currentYear}**. As of the latest directory, the Campus Director is **${currentDirector.name}** (${currentDirector.rank}, ${formatYearRange(currentDirector, 'en')}).\n\nSource: ${DIRECTORS_DATA.source}`;
      return {
        response,
        source: DIRECTORS_DATA.source,
        suggestions: fil
          ? ['Sino-sino ang mga naging Campus Director?', 'Saan ang Director\'s Office?']
          : ['List all Campus Directors (2008–Present)', "Where is the Director's Office?"],
        slots: { entityType: 'director', intent: 'official.director', year: y, directorId: currentDirector.id, officeId: 'director_office' },
      };
    }

    const matches = terms.filter(t => y >= t.startYear && (t.endYear === null ? y <= currentYear : y <= t.endYear));
    if (matches.length === 1) {
      const d = matches[0];
      const rankNote = d.rank ? `, ${d.rank}` : '';
      const response = fil
        ? `Noong **${y}**, ang Campus Director ng PUP San Juan ay si **${d.name}** (nagsilbi **${formatYearRange(d, lang)}**${rankNote}).\n\nSource: ${DIRECTORS_DATA.source}`
        : `In **${y}**, the Campus Director of PUP San Juan was **${d.name}** (served **${formatYearRange(d, 'en')}**${rankNote}).\n\nSource: ${DIRECTORS_DATA.source}`;
      return {
        response,
        source: DIRECTORS_DATA.source,
        suggestions: fil
          ? ['Sino ang kasalukuyang Campus Director?', 'Lahat ng Campus Director (2008–Present)', `Sino ang pinalitan o sumunod kay ${d.name.split(' ').slice(-1)[0]}?`]
          : ['Who is the current Campus Director?', 'List all Campus Directors (2008–Present)', "Where is the Director's Office?"],
        slots: { entityType: 'director', intent: 'official.director', year: y, directorId: d.id, officeId: 'director_office' },
      };
    }

    if (matches.length > 1) {
      const sorted = [...matches].sort((a, b) => a.order - b.order);
      const outgoing = sorted[0];
      const incoming = sorted[sorted.length - 1];
      const response = fil
        ? `Ang **${y}** ay transition year sa PUP San Juan — nagsimula si **${outgoing.name}** (${formatYearRange(outgoing, lang)}) hanggang sa pinalitan siya ni **${incoming.name}** (${formatYearRange(incoming, lang)}).\n\nSource: ${DIRECTORS_DATA.source}`
        : `**${y}** was a leadership transition year at PUP San Juan: **${outgoing.name}** (${formatYearRange(outgoing, 'en')}) concluded their term and was succeeded by **${incoming.name}** (${formatYearRange(incoming, 'en')}).\n\nSource: ${DIRECTORS_DATA.source}`;
      return {
        response,
        source: DIRECTORS_DATA.source,
        suggestions: fil
          ? ['Lahat ng Campus Director (2008–Present)', 'Sino ang director noong 2017?', 'Saan ang Director\'s Office?']
          : ['List all Campus Directors (2008–Present)', 'Who was the director in 2017?', 'Who is the current Campus Director?'],
        slots: { entityType: 'director', intent: 'official.director', year: y, directorId: incoming.id, officeId: 'director_office' },
      };
    }
  }

  // 2. First director
  if (queryType === 'first') {
    const first = terms[0];
    const response = fil
      ? `Ang kauna-unahang Campus Director ng PUP San Juan ay si **${first.name}**, na nagsilbi mula **${formatYearRange(first, lang)}**.\n\nSource: ${DIRECTORS_DATA.source}`
      : `The first Campus Director of PUP San Juan was **${first.name}**, who served from **${formatYearRange(first, 'en')}**.\n\nSource: ${DIRECTORS_DATA.source}`;
    return {
      response,
      source: DIRECTORS_DATA.source,
      suggestions: fil
        ? ['Sino ang kasalukuyang Campus Director?', 'Lahat ng Campus Director (2008–Present)']
        : ['List all Campus Directors (2008–Present)', 'Who is the current Campus Director?'],
      slots: { entityType: 'director', intent: 'official.director', directorId: first.id, officeId: 'director_office' },
    };
  }

  // 3. Before / after a named or current director
  if (queryType === 'before' || queryType === 'after') {
    const refText = String(targetName || '').toLowerCase();
    let refTerm = terms.find(t =>
      refText && (t.name.toLowerCase().includes(refText) || refText.includes(t.id))
    );
    if (!refTerm) refTerm = currentDirector;

    const idx = terms.findIndex(t => t.id === refTerm.id);
    if (queryType === 'before') {
      if (idx <= 0) {
        const response = fil
          ? `Walang naunang Campus Director bago si **${refTerm.name}** (${formatYearRange(refTerm, lang)}), dahil siya ang pinakaunang Campus Director ng PUP San Juan.\n\nSource: ${DIRECTORS_DATA.source}`
          : `There was no Campus Director before **${refTerm.name}** (${formatYearRange(refTerm, 'en')}), as they were PUP San Juan's first Campus Director.\n\nSource: ${DIRECTORS_DATA.source}`;
        return {
          response,
          source: DIRECTORS_DATA.source,
          suggestions: fil ? ['Lahat ng Campus Director (2008–Present)'] : ['List all Campus Directors (2008–Present)'],
          slots: { entityType: 'director', intent: 'official.director', directorId: refTerm.id, officeId: 'director_office' },
        };
      }
      const prev = terms[idx - 1];
      const response = fil
        ? `Ang Campus Director bago si **${refTerm.name}** ay si **${prev.name}** (nagsilbi **${formatYearRange(prev, lang)}**).\n\nSource: ${DIRECTORS_DATA.source}`
        : `The Campus Director immediately before **${refTerm.name}** was **${prev.name}** (served **${formatYearRange(prev, 'en')}**).\n\nSource: ${DIRECTORS_DATA.source}`;
      return {
        response,
        source: DIRECTORS_DATA.source,
        suggestions: fil
          ? ['Lahat ng Campus Director (2008–Present)', 'Sino ang unang Campus Director?']
          : ['List all Campus Directors (2008–Present)', 'Who was the first Campus Director?'],
        slots: { entityType: 'director', intent: 'official.director', directorId: prev.id, officeId: 'director_office' },
      };
    }

    if (queryType === 'after') {
      if (idx < 0 || idx >= terms.length - 1) {
        const response = fil
          ? `Si **${refTerm.name}** (${formatYearRange(refTerm, lang)}) ang kasalukuyang Campus Director — wala pang sumunod sa kanya.\n\nSource: ${DIRECTORS_DATA.source}`
          : `**${refTerm.name}** (${formatYearRange(refTerm, 'en')}) is the incumbent Campus Director, so no successor has followed yet.\n\nSource: ${DIRECTORS_DATA.source}`;
        return {
          response,
          source: DIRECTORS_DATA.source,
          suggestions: fil ? ['Lahat ng Campus Director (2008–Present)'] : ['List all Campus Directors (2008–Present)'],
          slots: { entityType: 'director', intent: 'official.director', directorId: refTerm.id, officeId: 'director_office' },
        };
      }
      const next = terms[idx + 1];
      const response = fil
        ? `Ang sumunod kay **${refTerm.name}** ay si **${next.name}** (${formatYearRange(next, lang)}).\n\nSource: ${DIRECTORS_DATA.source}`
        : `**${refTerm.name}** was succeeded by **${next.name}** (${formatYearRange(next, 'en')}).\n\nSource: ${DIRECTORS_DATA.source}`;
      return {
        response,
        source: DIRECTORS_DATA.source,
        suggestions: fil ? ['Lahat ng Campus Director (2008–Present)'] : ['List all Campus Directors (2008–Present)'],
        slots: { entityType: 'director', intent: 'official.director', directorId: next.id, officeId: 'director_office' },
      };
    }
  }

  // 4. Tenure duration query
  if (queryType === 'tenure') {
    const refText = String(targetName || '').toLowerCase();
    const refTerm = terms.find(t =>
      refText && (t.name.toLowerCase().includes(refText) || refText.includes(t.id))
    ) || currentDirector;
    const endYr = refTerm.endYear || currentYear;
    const yearsCount = Math.max(1, endYr - refTerm.startYear);
    const response = fil
      ? `Si **${refTerm.name}** ay nagsilbi bilang Campus Director mula **${formatYearRange(refTerm, lang)}** (humigit-kumulang **${yearsCount} ${yearsCount === 1 ? 'taon' : 'taon'}**).\n\nSource: ${DIRECTORS_DATA.source}`
      : `**${refTerm.name}** served as Campus Director from **${formatYearRange(refTerm, 'en')}** (approximately **${yearsCount} ${yearsCount === 1 ? 'year' : 'years'}**).\n\nSource: ${DIRECTORS_DATA.source}`;
    return {
      response,
      source: DIRECTORS_DATA.source,
      suggestions: fil ? ['Lahat ng Campus Director (2008–Present)'] : ['List all Campus Directors (2008–Present)'],
      slots: { entityType: 'director', intent: 'official.director', directorId: refTerm.id, officeId: 'director_office' },
    };
  }

  // 5. Full list / timeline of Campus Directors
  if (queryType === 'list') {
    const header = fil
      ? 'Narito ang kumpletong talaan ng mga **PUP San Juan Campus Directors (2008–Kasalukuyan)**:'
      : 'Here is the complete list of **PUP San Juan Campus Directors (2008–Present)**:';
    const items = terms.map(t => {
      const tag = t.current ? (fil ? ' *(Kasalukuyan)*' : ' *(Current)*') : '';
      return `${t.order}. **${t.name}** — ${formatYearRange(t, lang)}${tag}`;
    }).join('\n');
    return {
      response: `${header}\n\n${items}\n\nSource: ${DIRECTORS_DATA.source}`,
      source: DIRECTORS_DATA.source,
      suggestions: fil
        ? ['Sino ang Academic Head?', 'Saan ang Director\'s Office?', 'Listahan ng lahat ng officials']
        : ['Who are the current PUP San Juan officials?', "Where is the Director's Office?", 'Who is the Academic Head?'],
      slots: { entityType: 'director', intent: 'official.director', queryType: 'list', officeId: 'director_office' },
    };
  }

  // 6. Default: Current Campus Director (clean non-nested markdown!)
  const response = fil
    ? `Ang kasalukuyang Campus Director ng PUP San Juan ay si **${currentDirector.name}** (${currentDirector.rank}, **${formatYearRange(currentDirector, lang)}**).\n\nSource: ${DIRECTORS_DATA.source}`
    : `The current Campus Director of PUP San Juan is **${currentDirector.name}** (${currentDirector.rank}, **${formatYearRange(currentDirector, 'en')}**).\n\nSource: ${DIRECTORS_DATA.source}`;

  return {
    response,
    source: DIRECTORS_DATA.source,
    suggestions: fil
      ? ['Sino-sino ang mga naging Campus Director?', "Saan ang Director's Office?", 'Sino-sino ang iba pang campus officials?']
      : ['List past Campus Directors (2008–Present)', "Where is the Director's Office?", 'Who are the other PUP San Juan officials?'],
    slots: { entityType: 'director', intent: 'official.director', queryType: 'current', directorId: currentDirector.id, officeId: 'director_office' },
  };
}

function findOfficialByQuery(roleQuery = '') {
  const q = String(roleQuery || '').toLowerCase().trim();
  if (!q) return null;
  let best = null;
  let bestScore = 0;

  for (const off of OFFICIALS_DATA.officials) {
    let score = 0;
    for (const alias of off.aliases || []) {
      const a = alias.toLowerCase();
      if (q === a) score = Math.max(score, 100 + a.length);
      else if (q.includes(a)) score = Math.max(score, 50 + a.length);
    }
    if (off.role.toLowerCase().includes(q) && q.length >= 4) {
      score = Math.max(score, 40 + q.length);
    }
    if (score > bestScore) {
      bestScore = score;
      best = off;
    }
  }
  return bestScore > 0 ? best : null;
}

function resolveOfficial({ roleQuery = '', year = null, listAll = false, lang = 'en' } = {}) {
  const fil = isFilipino(lang);
  const matched = roleQuery ? findOfficialByQuery(roleQuery) : null;

  // If specifically about Campus Director, delegate to time-aware director resolver
  if (matched?.id === 'campus_director' && !listAll) {
    return resolveDirector({ year, queryType: year ? 'year' : 'current', targetName: roleQuery, lang });
  }

  // Honest historical limitation for non-director posts when a past year is asked
  if (year !== null && year !== undefined && Number(year) < new Date().getFullYear()) {
    const roleLabel = matched ? matched.role : (fil ? 'opisyal na ito' : 'this campus post');
    const currentLine = matched
      ? (fil
        ? `\n\nAng kasalukuyang nakatalaga bilang **${matched.role}** ay si **${matched.name}** (${matched.rank}).`
        : `\n\nThe current **${matched.role}** on record is **${matched.name}** (${matched.rank}).`)
      : '';
    const msg = fil
      ? `Pasensya na, wala akong historical record para sa **${roleLabel}** noong **${year}**. Ang nakaraang taon-taong rekord sa sistema ay para lamang sa **Campus Directors (2008–Present)**.${currentLine}\n\nMaaari kang magtanong sa **${matched?.officeName || "Director's Office / Registrar"}** para sa lumang roster records.\n\nSource: ${OFFICIALS_DATA.source}`
      : `I don't have historical year-by-year records for **${roleLabel}** in **${year}** — historical term records are only available for **PUP San Juan Campus Directors (2008–Present)**.${currentLine}\n\nYou may inquire at the **${matched?.officeName || "Director's Office / Records Room"}** for past rosters.\n\nSource: ${OFFICIALS_DATA.source}`;
    return {
      response: msg,
      source: OFFICIALS_DATA.source,
      suggestions: fil
        ? ['Sino ang Campus Director noong 2017?', 'Listahan ng kasalukuyang officials']
        : ['Who was the Campus Director in 2017?', 'List all current PUP San Juan officials'],
      slots: { entityType: 'official', intent: 'official.role', officialId: matched?.id || null, officeId: matched?.officeId || 'director_office', year: Number(year) },
    };
  }

  if (matched && !listAll) {
    const officeHint = matched.officeName ? ` (${matched.officeName})` : '';
    const response = fil
      ? `Ang kasalukuyang **${matched.role}** ng PUP San Juan ay si **${matched.name}** (${matched.rank}).\n* **Opisina:** ${matched.officeName}\n\nSource: ${OFFICIALS_DATA.source}`
      : `The current **${matched.role}** of PUP San Juan is **${matched.name}** (${matched.rank}).\n* **Office:** ${matched.officeName}\n\nSource: ${OFFICIALS_DATA.source}`;
    return {
      response,
      source: OFFICIALS_DATA.source,
      suggestions: fil
        ? [`Saan ang ${matched.officeId === 'records' ? 'Registrar' : matched.role.split(',')[0]} office?`, 'Listahan ng lahat ng officials']
        : [`Where is ${matched.officeName.split('(')[0].trim()}?`, 'List all PUP San Juan officials', 'Who is the Campus Director?'],
      slots: { entityType: 'official', intent: 'official.role', officialId: matched.id, officeId: matched.officeId || null },
    };
  }

  // Full list of officials
  const header = fil
    ? 'Narito ang talaan ng mga kasalukuyang **Opisyal at Pinuno ng Tanggapan ng PUP San Juan**:'
    : 'Here are the current **PUP San Juan Campus Officials & Office Heads**:';
  const rows = OFFICIALS_DATA.officials.map(o => `- **${o.role}:** ${o.name} (${o.rank})`).join('\n');
  return {
    response: `${header}\n\n${rows}\n\nSource: ${OFFICIALS_DATA.source}`,
    source: OFFICIALS_DATA.source,
    suggestions: fil
      ? ['Sino-sino ang mga naging Campus Director (2008–Present)?', "Saan ang OSAS Office?", "Saan ang Registrar's Office?"]
      : ['List past Campus Directors (2008–Present)', "Where is the Academic Head Office?", "Where is the Registrar's Office?"],
    slots: { entityType: 'official', intent: 'official.list', officeId: 'director_office' },
  };
}

function resolveFeeOrService({ serviceId = '', query = '', lang = 'en' } = {}) {
  const fil = isFilipino(lang);
  const q = String(query || serviceId || '').toLowerCase();
  const feeRules = [
    ['tor', /\b(tor|transcript\s*of\s*records)\b/i],
    ['grades_copy', /\b(informative\s*copy|copy\s*of\s*grades|grades\s*copy)\b/i],
    ['cav', /\b(cav|apostille|authentication)\b/i],
    ['completion_grade', /\b(inc|incomplete|completion\s*of\s*grade|correction\s*of\s*grade)\b/i],
    ['loa', /\b(loa|leave\s*of\s*absence)\b/i],
    ['readmission', /\b(re-?admission|returnee|returning\s*student)\b/i],
    ['name_correction', /\b(correction\s*of\s*name|change\s*name|psa\s*name)\b/i],
    ['graduation', /\b(graduation\s*application|apply.*graduation)\b/i],
  ];

  let targetId = serviceId;
  if (!targetId) {
    const hit = feeRules.find(([, re]) => re.test(q));
    targetId = hit ? hit[0] : null;
  }
  const entry = CAMPUS_DATA.fees.find(f => f.id === targetId);
  if (!entry) return null;

  const reqLines = entry.requirements.slice(0, 4).map(r => `- ${r}`).join('\n');
  const response = fil
    ? `**${entry.service}** — pinoproseso sa **${entry.office}** (${entry.processingTime}).\n\n- **Bayarin / Buod:** ${entry.summary}\n- **Mga Kailingan:**\n${reqLines}\n\nSource: ${entry.source}`
    : `**${entry.service}** is processed at **${entry.office}** (processing time: **${entry.processingTime}**).\n\n- **Fees & Summary:** ${entry.summary}\n- **Key Requirements:**\n${reqLines}\n\nSource: ${entry.source}`;

  return {
    response,
    source: entry.source,
    suggestions: fil
      ? ["Saan ang Registrar's Office?", 'May queue o appointment ba sa Registrar?', 'Magkano ang TOR?']
      : ["Where is the Registrar's Office?", 'Check Registrar queue & slots', 'Show document templates'],
    slots: { entityType: 'service', intent: 'charter.service', serviceId: entry.id, officeId: entry.officeId || 'records' },
  };
}

module.exports = {
  DIRECTORS_DATA,
  OFFICIALS_DATA,
  CAMPUS_DATA,
  detectLanguage,
  isFilipino,
  extractYearFromText,
  resolveDirector,
  resolveOfficial,
  findOfficialByQuery,
  resolveFeeOrService,
};
