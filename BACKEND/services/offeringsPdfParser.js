const {
  isNonCourseText,
  normalizeTimeString,
  parseTimeRangeString,
  expandDaysString,
  inferSubjectType,
  normalizeYearLevelKeyword,
  normalizeTermKeyword,
} = require('../utils/loadingUtils');
const {
  AI_SIDECAR_URL,
  getSidecarHeaders,
  assertValidPdfBuffer,
  runLocalPythonPdfScript,
  callGeminiStructuredJson,
} = require('./pdfExtractHelper');

const VALID_TYPES = new Set(['MAJOR', 'GEED', 'ELEC', 'NSTP', 'PATHFIT']);

const OFFERINGS_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    detected_program: {
      type: 'STRING',
      description: 'Program/degree code explicitly printed in the PDF header or document (e.g., BSIT, DIT, BSHM, BSFM, BSAFM, BSEDUC, BSPSYCH). Empty string "" if not mentioned.',
    },
    offerings: {
      type: 'ARRAY',
      description: 'ONLY class/subject offerings explicitly present in the PDF.',
      items: {
        type: 'OBJECT',
        properties: {
          subject_code: { type: 'STRING', description: 'Course/subject code if shown in PDF, else "".' },
          subject_name: { type: 'STRING', description: 'Exact subject title/description from PDF.' },
          subject_type: { type: 'STRING', description: 'One of MAJOR, GEED, ELEC, NSTP, PATHFIT if clear from PDF or course code; empty "" if unknown.' },
          program: { type: 'STRING', description: 'Program code if explicitly stated for this row or document in PDF, else "".' },
          section: { type: 'STRING', description: 'Section/class code if stated in PDF, else "".' },
          day_of_week: { type: 'STRING', description: 'Day(s) as stated in PDF (e.g. Monday, MWF, TTH, Saturday), or "" if not provided.' },
          start_time: { type: 'STRING', description: 'Start time as HH:MM (24h) or with AM/PM if stated in PDF, else "".' },
          end_time: { type: 'STRING', description: 'End time as HH:MM (24h) or with AM/PM if stated in PDF, else "".' },
          room: { type: 'STRING', description: 'Room/lab/venue if stated in PDF, else "".' },
          semester: { type: 'STRING', description: 'FIRST_SEMESTER, SECOND_SEMESTER, or SUMMER ONLY if explicitly labeled in PDF, else "".' },
          year_level: { type: 'STRING', description: '"1st Year", "2nd Year", "3rd Year", or "4th Year" ONLY if explicitly labeled in PDF, else "".' },
        },
        required: [
          'subject_code', 'subject_name', 'subject_type', 'program',
          'section', 'day_of_week', 'start_time', 'end_time', 'room',
          'semester', 'year_level',
        ],
      },
    },
  },
  required: ['detected_program', 'offerings'],
};

function cleanCell(v, maxLen = 180) {
  return String(v || '').replace(/\s+/g, ' ').trim().substring(0, maxLen);
}

function detectProgramFromText(text, knownPrograms = []) {
  const s = String(text || '').toUpperCase();
  if (!s) return '';
  const list = Array.isArray(knownPrograms) && knownPrograms.length
    ? knownPrograms
    : ['BSHM', 'BSFM', 'BSIT', 'DIT', 'BSEDUC', 'BSAFM', 'BSPSYCH', 'BSPYSCH', 'BSBA', 'BSED'];
  for (const p of list) {
    const up = String(p || '').trim().toUpperCase();
    if (!up) continue;
    const re = new RegExp(`\\b${up.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (re.test(s)) return up;
  }
  return '';
}

async function extractPdfTextAndTables(pdfBuffer, filename = 'offerings.pdf') {
  const pdfBase64 = pdfBuffer.toString('base64');
  try {
    const res = await fetch(`${AI_SIDECAR_URL}/loading/parse-offerings-pdf`, {
      method: 'POST',
      headers: getSidecarHeaders(),
      body: JSON.stringify({ pdf_base64: pdfBase64, filename }),
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const data = await res.json();
      return {
        has_text: Boolean(data.has_text),
        text: String(data.text || ''),
        tables: Array.isArray(data.tables) ? data.tables : [],
      };
    }
  } catch (_) {}

  const scriptLines = [
    'import json, sys, fitz',
    'doc = fitz.open(sys.argv[1])',
    'pages, tables = [], []',
    'for i in range(min(len(doc), 25)):',
    '  p = doc[i]',
    '  t = (p.get_text("text", sort=True) or "").strip()',
    '  if t: pages.append(t)',
    '  try:',
    '    for tbl in getattr(p.find_tables(), "tables", []) or []:',
    '      rows = [[" ".join(str(c or "").split()) for c in r] for r in (tbl.extract() or []) if isinstance(r, (list, tuple)) and any(str(c or "").strip() for c in r)]',
    '      if rows: tables.append(rows)',
    '  except Exception: pass',
    'doc.close()',
    'full = "\\n\\n".join(pages)[:60000]',
    'print(json.dumps({"has_text": bool(full.strip()), "text": full, "tables": tables[:60]}))',
  ];

  try {
    const parsed = await runLocalPythonPdfScript(pdfBuffer, scriptLines, 'pupsj_offerings');
    return {
      has_text: Boolean(parsed.has_text),
      text: String(parsed.text || ''),
      tables: Array.isArray(parsed.tables) ? parsed.tables : [],
    };
  } catch (_) {
    return { has_text: false, text: '', tables: [] };
  }
}

async function extractWithGemini({ text, tables, pdfBuffer, knownPrograms }) {
  const hasText = Boolean(text && text.trim().length >= 15);
  const canSendInlinePdf = !hasText && pdfBuffer && pdfBuffer.length <= 5 * 1024 * 1024;
  if (!hasText && !canSendInlinePdf) return null;

  const tablesSummary = Array.isArray(tables) && tables.length
    ? `\n\nEXTRACTED PDF TABLES:\n${tables.slice(0, 20).map((t, idx) =>
        `[Table ${idx + 1}]\n` + t.slice(0, 80).map((r) => r.join(' | ')).join('\n')
      ).join('\n\n')}`.slice(0, 20000)
    : '';

  const progList = Array.isArray(knownPrograms) && knownPrograms.length
    ? knownPrograms.join(', ')
    : 'BSHM, BSFM, BSIT, DIT, BSEDUC, BSAFM, BSPYSCH';

  const instruction = [
    'You extract class/subject offerings ONLY from the provided PDF document for PUPSJ Course Preference.',
    `Known program codes (use if printed in the PDF, or keep exact program code written in the PDF): ${progList}.`,
    'STRICT GROUNDING RULES (MUST OBEY):',
    '1. Extract ONLY subject/class rows explicitly written in the PDF.',
    '2. NEVER invent, guess, or fabricate subject codes, subject titles, days, times, rooms, sections, programs, semesters, or year levels.',
    '3. If a field (subject_code, section, day_of_week, start_time, end_time, room, program, semester, year_level) is NOT explicitly written in the PDF, return empty string "" for that field.',
    '4. Discard all non-course content: student/faculty names, headers/footers, total units rows, signatures, instructions, academic title/portfolio sections, prerequisite columns, fees, or notes.',
    '5. If time in PDF is written as a range like "7:30 AM - 9:00 AM" or "13:00-14:30", populate start_time and end_time in 24h HH:MM.',
    '6. Keep combined schedule days verbatim (e.g. "MWF", "TTH", "M/W") or single day names ("Monday", "Saturday"). Return "" if no day is printed.',
  ].join('\n');

  const parts = [{ text: instruction }];
  if (hasText) {
    parts.push({ text: `${tablesSummary}\n\nFULL PDF TEXT:\n${text.slice(0, 32000)}` });
  } else {
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: pdfBuffer.toString('base64'),
      },
    });
  }

  return callGeminiStructuredJson({
    parts,
    responseSchema: OFFERINGS_RESPONSE_SCHEMA,
    maxOutputTokens: 4096,
    timeoutMs: 20000,
  });
}

function parseOfferingsFromTables(tables, docProgram, knownPrograms, docText = '') {
  const items = [];
  let currentSemester = normalizeTermKeyword(String(docText || '').slice(0, 800)) || '';
  let currentYearLevel = normalizeYearLevelKeyword(String(docText || '').slice(0, 800)) || '';

  for (const table of tables || []) {
    if (!Array.isArray(table) || table.length < 2) continue;

    // Detect table header row
    let headerIdx = -1;
    const colMap = { code: -1, name: -1, type: -1, prog: -1, sec: -1, day: -1, start: -1, end: -1, time: -1, room: -1 };
    const dayColMap = {};

    for (let r = 0; r < Math.min(table.length, 5); r++) {
      const upper = table[r].map((c) => String(c || '').toUpperCase().trim());

      // Check matrix-style day columns first
      let dayMatches = 0;
      const tmpDays = {};
      upper.forEach((cell, cIdx) => {
        const d = expandDaysString(cell);
        if (d.length === 1 && /^(MON|TUE|WED|THU|FRI|SAT|SUN)/.test(cell)) {
          tmpDays[cIdx] = d[0];
          dayMatches++;
        }
      });
      if (dayMatches >= 3) {
        headerIdx = r;
        Object.assign(dayColMap, tmpDays);
        break;
      }

      // Check tabular columns
      upper.forEach((cell, idx) => {
        if (!cell) return;
        if (colMap.code === -1 && (cell === 'CODE' || cell.includes('SUBJ CODE') || cell.includes('COURSE CODE') || cell === 'SUBJ')) colMap.code = idx;
        else if (colMap.name === -1 && (cell.includes('TITLE') || cell.includes('DESCRIPTION') || cell === 'SUBJECT' || cell === 'SUBJECT NAME' || cell === 'COURSE NAME')) colMap.name = idx;
        else if (colMap.type === -1 && (cell === 'TYPE' || cell.includes('CATEGORY'))) colMap.type = idx;
        else if (colMap.prog === -1 && (cell.includes('PROG') || cell.includes('COURSE/PROG') || cell === 'DEPT')) colMap.prog = idx;
        else if (colMap.sec === -1 && (cell.includes('SEC') || cell === 'CLASS')) colMap.sec = idx;
        else if (colMap.day === -1 && (cell === 'DAY' || cell === 'DAYS')) colMap.day = idx;
        else if (colMap.start === -1 && (cell.includes('START') || cell === 'FROM')) colMap.start = idx;
        else if (colMap.end === -1 && (cell.includes('END') || cell === 'TO')) colMap.end = idx;
        else if (colMap.time === -1 && (cell.includes('TIME') || cell.includes('SCHED'))) colMap.time = idx;
        else if (colMap.room === -1 && (cell.includes('ROOM') || cell === 'RM' || cell.includes('BLDG'))) colMap.room = idx;
      });
      if (colMap.name !== -1 || colMap.code !== -1) {
        headerIdx = r;
        break;
      }
    }

    if (headerIdx === -1) continue;

    // Matrix-style schedule table
    if (Object.keys(dayColMap).length >= 3) {
      for (let r = headerIdx + 1; r < table.length; r++) {
        const row = table[r];
        const rowTime = row[0] || '';
        const rowTimes = parseTimeRangeString(rowTime);
        for (const [colIdxStr, dayName] of Object.entries(dayColMap)) {
          const cell = cleanCell(row[parseInt(colIdxStr, 10)], 220);
          if (!cell || isNonCourseText(cell)) continue;
          const rangeInCell = parseTimeRangeString(cell);
          const start = rangeInCell.start || rowTimes.start;
          const end = rangeInCell.end || rowTimes.end;
          const codeMatch = cell.match(/\b([A-Z]{2,6}\s*[-]?\s*\d{2,4}[A-Z]?)\b/);
          const code = codeMatch ? codeMatch[1].replace(/\s+/g, ' ').trim() : '';
          let name = cell
            .replace(/\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?\s*(?:-|–|—|to)\s*\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?/ig, '')
            .replace(codeMatch ? codeMatch[0] : '', '')
            .replace(/^[-–—:|,\s]+/, '')
            .trim();
          if (!name && code) name = code;
          if (!name || isNonCourseText(name)) continue;
          items.push({
            subject_code: code,
            subject_name: name,
            subject_type: inferSubjectType(code),
            program: docProgram,
            section: '',
            day_of_week: dayName,
            start_time: start,
            end_time: end,
            room: '',
            semester: currentSemester,
            year_level: currentYearLevel,
          });
        }
      }
      continue;
    }

    // Standard / Curriculum / Offering table
    for (let r = headerIdx + 1; r < table.length; r++) {
      const row = table[r];
      const joined = row.join(' ').trim();
      if (!joined) continue;

      const yl = normalizeYearLevelKeyword(joined);
      if (yl && joined.length < 40) { currentYearLevel = yl; continue; }
      const sem = normalizeTermKeyword(joined);
      if (sem && joined.length < 45) { currentSemester = sem; continue; }

      const subCode = colMap.code !== -1 ? cleanCell(row[colMap.code], 40) : '';
      let subName = colMap.name !== -1 ? cleanCell(row[colMap.name], 180) : '';
      if (!subName && subCode) subName = subCode;
      if (!subName || subName.length < 3 || isNonCourseText(subName) || isNonCourseText(subCode)) continue;

      const rowProg = (colMap.prog !== -1 ? detectProgramFromText(row[colMap.prog], knownPrograms) : '') || docProgram;
      const rowTypeRaw = colMap.type !== -1 ? cleanCell(row[colMap.type], 20).toUpperCase() : '';
      const rowType = VALID_TYPES.has(rowTypeRaw) ? rowTypeRaw : inferSubjectType(subCode);
      const sec = colMap.sec !== -1 ? cleanCell(row[colMap.sec], 40) : '';
      const room = colMap.room !== -1 ? cleanCell(row[colMap.room], 50) : '';

      let rawDay = colMap.day !== -1 ? cleanCell(row[colMap.day], 40) : '';
      let start = colMap.start !== -1 ? (normalizeTimeString(row[colMap.start]) || '') : '';
      let end = colMap.end !== -1 ? (normalizeTimeString(row[colMap.end]) || '') : '';

      if (colMap.time !== -1 && row[colMap.time]) {
        const tCell = String(row[colMap.time]);
        if (!start || !end) {
          const sp = parseTimeRangeString(tCell);
          start = sp.start || start;
          end = sp.end || end;
        }
        if (!rawDay) {
          const dayM = tCell.match(/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun|MWF|TTH|TTHS|M\/W\/F|T\/TH)\b/i);
          if (dayM) rawDay = dayM[1];
        }
      }

      items.push({
        subject_code: subCode,
        subject_name: subName,
        subject_type: rowType,
        program: rowProg,
        section: sec,
        day_of_week: rawDay,
        start_time: start,
        end_time: end,
        room,
        semester: currentSemester,
        year_level: currentYearLevel,
      });
    }
  }

  return items;
}

function parseOfferingsFromTextLines(text, docProgram, knownPrograms) {
  const items = [];
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let currentSemester = '';
  let currentYearLevel = '';
  let currentProgram = docProgram;

  const COURSE_CODE_RE = /^([A-Z]{2,7}(?:\s*[-]?\s*\d{2,4}[A-Z]?)?)\s+(.*)$/;
  const TIME_RANGE_RE = /(\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?\s*(?:-|–|—|to)\s*\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?)/i;
  const DAY_RE = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun|MWF|TTH|TTHS|M\/W\/F|M-W-F|T\/TH|T-TH)\b/i;

  for (const rawLine of lines) {
    const lineProg = detectProgramFromText(rawLine, knownPrograms);
    if (lineProg && rawLine.length < 60 && /curriculum|program|offerings|schedule|course/i.test(rawLine)) {
      currentProgram = lineProg;
    }
    const yl = normalizeYearLevelKeyword(rawLine);
    const sem = normalizeTermKeyword(rawLine);
    if ((yl || sem) && rawLine.length < 55) {
      if (yl) currentYearLevel = yl;
      if (sem) currentSemester = sem;
      continue;
    }

    if (isNonCourseText(rawLine)) continue;

    // Look for columnar lines split by 2+ spaces/tabs or pipe
    const cols = rawLine.split(/\s{2,}|\t|\s*\|\s*/).map((c) => c.trim()).filter(Boolean);
    let code = '';
    let rest = rawLine;

    if (cols.length >= 2 && /^[A-Z]{2,7}(?:[\s\-]?\d{1,4}[A-Z]?)?$/.test(cols[0]) && /\d/.test(cols[0])) {
      code = cols[0];
      rest = cols.slice(1).join('  ');
    } else {
      const m = rawLine.match(COURSE_CODE_RE);
      if (!m || !/\d/.test(m[1])) continue;
      code = m[1].replace(/\s+/g, ' ').trim();
      rest = m[2].trim();
    }

    if (isNonCourseText(code) || isNonCourseText(rest)) continue;

    let dayRaw = '';
    let start = '';
    let end = '';
    let room = '';
    let section = '';

    const tMatch = rest.match(TIME_RANGE_RE);
    if (tMatch) {
      const tr = parseTimeRangeString(tMatch[1]);
      start = tr.start;
      end = tr.end;
      rest = rest.replace(tMatch[0], '  ').trim();
    }

    const dMatch = rest.match(DAY_RE);
    if (dMatch) {
      dayRaw = dMatch[1];
      rest = rest.replace(dMatch[0], '  ').trim();
    }

    const roomMatch = rest.match(/\b((?:Rm\.?|Room|Lab|Comlab|AVR|Gym)\s*[A-Z0-9\-]*)\b/i);
    if (roomMatch) {
      room = cleanCell(roomMatch[1].replace(/^(Rm\.?|Room)\s*/i, ''), 40);
      rest = rest.replace(roomMatch[0], '  ').trim();
    }

    const secMatch = rest.match(/\b([A-Z]{2,6}[\s\-]*\d{1,2}[\-]\d{1,2}[A-Z]?|\d-\d[A-Z]?)\b/);
    if (secMatch) {
      section = cleanCell(secMatch[1], 30);
      rest = rest.replace(secMatch[0], '  ').trim();
    }

    // Strip trailing multi-column unit counts (e.g. "3  0  3" or "  3.0" after >=2 spaces) without harming titles ending in "1"/"2"
    const title = cleanCell(
      rest.split(/\s{2,}/)[0]
        .replace(/(?:\s+\d+(?:\.\d+)?){2,4}\s*$/, '')
        .replace(/\s+\d+(?:\.\d+)?\s*(?:units?|hrs?)\s*$/i, '')
        .replace(/^[-–—:|,\s]+|[-–—:|,\s]+$/g, ''),
      180
    );

    if (!title || title.length < 3 || isNonCourseText(title)) continue;

    items.push({
      subject_code: code,
      subject_name: title,
      subject_type: inferSubjectType(code),
      program: lineProg || currentProgram,
      section,
      day_of_week: dayRaw,
      start_time: start,
      end_time: end,
      room,
      semester: currentSemester,
      year_level: currentYearLevel,
    });
  }

  return items;
}

function isGroundedInPdfText(item, normalizedTextUpper) {
  if (!normalizedTextUpper) return true;
  const code = String(item.subject_code || '').toUpperCase().replace(/\s+/g, '');
  if (code && code.length >= 3) {
    const compressedText = normalizedTextUpper.replace(/\s+/g, '');
    if (compressedText.includes(code)) return true;
  }
  const words = String(item.subject_name || '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length >= 4);
  if (!words.length) return false;
  const matched = words.filter((w) => normalizedTextUpper.includes(w));
  return matched.length >= Math.max(1, Math.ceil(words.length * 0.5));
}

function normalizeExtractedOfferings(rawData, { text, has_text }, knownPrograms = []) {
  const src = (rawData && typeof rawData === 'object') ? rawData : {};
  const list = Array.isArray(src.offerings) ? src.offerings : [];
  const normTextUpper = has_text ? String(text || '').toUpperCase().replace(/\s+/g, ' ') : '';

  const rawDocProg = cleanCell(src.detected_program || '', 30).toUpperCase();
  const textProg = detectProgramFromText(text, knownPrograms);
  const detectedProgram = rawDocProg || textProg || '';

  const normalizedItems = [];
  const seenKeys = new Set();

  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const subject_code = cleanCell(row.subject_code || '', 40);
    let subject_name = cleanCell(row.subject_name || '', 180);
    if (!subject_name && subject_code) subject_name = subject_code;
    if (!subject_name || subject_name.length < 2) continue;
    if (isNonCourseText(subject_name) || (subject_code && isNonCourseText(subject_code))) continue;
    if (has_text && !isGroundedInPdfText({ subject_code, subject_name }, normTextUpper)) continue;

    const rawType = cleanCell(row.subject_type || '', 20).toUpperCase();
    const subject_type = VALID_TYPES.has(rawType) ? rawType : inferSubjectType(subject_code);
    const rowProg = cleanCell(row.program || '', 30).toUpperCase();
    const program = rowProg || detectedProgram;
    const section = cleanCell(row.section || '', 40);
    const room = cleanCell(row.room || '', 50);

    let start_time = normalizeTimeString(row.start_time) || '';
    let end_time = normalizeTimeString(row.end_time) || '';
    if (!start_time || !end_time || start_time >= end_time) {
      start_time = '';
      end_time = '';
    }

    const semNorm = normalizeTermKeyword(row.semester) || '';
    const yearNorm = normalizeYearLevelKeyword(row.year_level) || '';
    const expandedDays = expandDaysString(row.day_of_week);
    const daySlots = expandedDays.length ? expandedDays : [''];

    for (const day_of_week of daySlots) {
      const dedupeKey = [
        subject_code.toUpperCase(),
        subject_name.toUpperCase(),
        program.toUpperCase(),
        section.toUpperCase(),
        day_of_week.toUpperCase(),
        start_time,
        end_time,
        room.toUpperCase(),
        semNorm,
        yearNorm,
      ].join('|');
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      normalizedItems.push({
        subject_code,
        subject_name,
        subject_type,
        program,
        section,
        day_of_week,
        start_time,
        end_time,
        room,
        semester: semNorm,
        year_level: yearNorm,
      });
    }
  }

  return {
    detectedProgram,
    items: normalizedItems,
  };
}

/**
 * Extract ONLY class offerings present in an uploaded PDF.
 * Never fabricates missing days, times, rooms, sections, or programs.
 */
async function extractOfferingsFromPdf(pdfBuffer, filename = 'offerings.pdf', knownPrograms = []) {
  assertValidPdfBuffer(pdfBuffer);

  const { has_text, text, tables } = await extractPdfTextAndTables(pdfBuffer, filename);
  const docProgram = detectProgramFromText(text, knownPrograms);

  let rawResult = await extractWithGemini({ text, tables, pdfBuffer, knownPrograms });
  let parser = 'gemini';

  let normalized = rawResult
    ? normalizeExtractedOfferings(rawResult, { text, has_text }, knownPrograms)
    : { detectedProgram: docProgram, items: [] };

  if (!normalized.items.length) {
    parser = tables.length ? 'table_heuristic' : 'text_heuristic';
    const tableItems = parseOfferingsFromTables(tables, docProgram, knownPrograms, text);
    const fallbackItems = tableItems.length
      ? tableItems
      : parseOfferingsFromTextLines(text, docProgram, knownPrograms);
    normalized = normalizeExtractedOfferings(
      { detected_program: docProgram, offerings: fallbackItems },
      { text, has_text },
      knownPrograms
    );
  }

  return {
    templateType: 'pdf_offerings',
    label: 'PDF Document Extract',
    detectedProgram: normalized.detectedProgram || '',
    items: normalized.items,
    meta: {
      filename: cleanCell(filename, 120) || 'offerings.pdf',
      parser,
      has_text,
      tablesFound: tables.length,
      count: normalized.items.length,
    },
  };
}

module.exports = {
  extractOfferingsFromPdf,
  extractPdfTextAndTables,
  parseOfferingsFromTables,
  parseOfferingsFromTextLines,
  normalizeExtractedOfferings,
};
