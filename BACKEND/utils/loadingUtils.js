const NON_COURSE_KEYWORDS = [
  'PERSONAL INFORMATION', 'PORTFOLIO LINKS', 'ACADEMIC TITLE', 'SPECIALIZATION',
  'EDUCATIONAL BACKGROUND', 'RESEARCH', 'TRAININGS', 'EXTENSION', 'AWARDS',
  'INSTRUCTIONS', 'TOTAL UNITS', 'TOTAL', 'NO SUBJECT', 'NOTE:', 'TIP:',
  'FULL NAME', 'UNDERGRAD', 'POSTGRAD', 'FACULTY LOADING', 'TYPES OF SUBJECTS',
  'CREDITED UNITS', 'TUITION HOURS', 'LEC HOURS', 'LAB HOURS', 'PREREQ', 'CO-REQ',
  'SUBJECT CODE', 'COURSE CODE', 'COURSE TITLE', 'SUBJECT NAME', 'SUBJECT DESCRIPTION',
  'DESCRIPTIVE TITLE', 'COURSE DESCRIPTION',
];

function isNonCourseText(str) {
  if (!str) return true;
  const s = String(str).trim().toUpperCase();
  if (!s || s === '-' || s === '--' || s === 'N/A' || s === 'NONE' || s === 'TBA') return true;
  if (/^\d+(\.\d+)?$/.test(s) || /^\d+\/\(\d+\)$/.test(s)) return true;
  return NON_COURSE_KEYWORDS.some((k) => s === k || s.startsWith(`${k}:`) || s.startsWith(`${k},`));
}

function normalizeTimeString(val) {
  if (!val) return null;
  let str = String(val).trim();
  const ampmMatch = /([ap]\.?m\.?)/i.exec(str);
  const isPM = ampmMatch && /p/i.test(ampmMatch[1]);
  const isAM = ampmMatch && /a/i.test(ampmMatch[1]);
  str = str.replace(/[ap]\.?m\.?/ig, '').trim();
  const parts = str.split(':');
  if (parts.length < 2) return null;
  let h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const s = parts[2] ? parseInt(parts[2], 10) : 0;
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  if (isPM && h < 12) h += 12;
  if (isAM && h === 12) h = 0;
  if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(isNaN(s) ? 0 : s).padStart(2, '0')}`;
}

function parseTimeRangeString(val) {
  if (!val) return { start: '', end: '' };
  const s = String(val).trim();
  const m = s.match(/(\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?)\s*(?:-|–|—|to)\s*(\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?)/i);
  if (!m) return { start: '', end: '' };
  let startRaw = m[1].trim();
  const endRaw = m[2].trim();
  const startHasMeridiem = /[ap]\.?m\.?/i.test(startRaw);
  const endHasPM = /p\.?m\.?/i.test(endRaw);
  if (!startHasMeridiem && endHasPM) {
    const startH = parseInt(startRaw.split(':')[0], 10);
    const endH = parseInt(endRaw.split(':')[0], 10);
    if (!isNaN(startH) && !isNaN(endH) && startH <= 11 && (endH === 12 || startH <= endH)) {
      startRaw = `${startRaw} PM`;
    }
  }
  const start = normalizeTimeString(startRaw) || '';
  const end = normalizeTimeString(endRaw) || '';
  if (!start || !end || start >= end) return { start: '', end: '' };
  return { start, end };
}

function normalizeDayString(day) {
  if (!day) return null;
  const d = String(day).trim().toLowerCase();
  if (d.startsWith('mon')) return 'Monday';
  if (d.startsWith('tue')) return 'Tuesday';
  if (d.startsWith('wed')) return 'Wednesday';
  if (d.startsWith('thu')) return 'Thursday';
  if (d.startsWith('fri')) return 'Friday';
  if (d.startsWith('sat')) return 'Saturday';
  if (d.startsWith('sun')) return 'Sunday';
  if (d === 'm') return 'Monday';
  if (d === 't') return 'Tuesday';
  if (d === 'w') return 'Wednesday';
  if (d === 'th') return 'Thursday';
  if (d === 'f') return 'Friday';
  if (d === 's') return 'Saturday';
  if (d === 'su') return 'Sunday';
  return null;
}

/**
 * Expands combined day codes commonly seen in class schedule PDFs (e.g. "MWF", "TTH", "M/W/F")
 * into an ordered, deduplicated list of full weekday names. Returns [] if absent/unknown.
 */
function expandDaysString(rawDay) {
  if (!rawDay) return [];
  const raw = String(rawDay).trim();
  if (!raw) return [];

  const single = normalizeDayString(raw);
  if (single) return [single];

  const days = [];
  const pushDay = (d) => { if (d && !days.includes(d)) days.push(d); };

  // Handle delimited tokens first: "M/W/F", "Mon, Wed", "T-TH-S", "Monday / Wednesday"
  if (/[/,&\-\s]+/.test(raw)) {
    const parts = raw.split(/[/,&\-\s]+/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      const d = normalizeDayString(part);
      if (d) {
        pushDay(d);
      } else {
        for (const sub of expandCompactDayCode(part)) pushDay(sub);
      }
    }
    return days;
  }

  return expandCompactDayCode(raw);
}

function expandCompactDayCode(token) {
  const up = String(token || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (!up || up.length > 10) return [];
  // Only split compact codes composed strictly of M, T, W, TH, F, S, SU
  const out = [];
  let i = 0;
  while (i < up.length) {
    if (up.startsWith('TH', i)) { out.push('Thursday'); i += 2; continue; }
    if (up.startsWith('SU', i)) { out.push('Sunday'); i += 2; continue; }
    const ch = up[i];
    if (ch === 'M') out.push('Monday');
    else if (ch === 'T') out.push('Tuesday');
    else if (ch === 'W') out.push('Wednesday');
    else if (ch === 'F') out.push('Friday');
    else if (ch === 'S') out.push('Saturday');
    else return [];
    i += 1;
  }
  return [...new Set(out)];
}

function inferSubjectType(code) {
  const sc = String(code || '').trim().toUpperCase();
  if (!sc) return 'MAJOR';
  if (sc.startsWith('GEED') || sc.startsWith('GEC') || sc.startsWith('CWTS')) return 'GEED';
  if (sc.startsWith('PATHFIT') || sc.startsWith('PE ') || sc.startsWith('PHED') || /^PE\d/.test(sc)) return 'PATHFIT';
  if (sc.startsWith('NSTP')) return 'NSTP';
  if (sc.startsWith('ELEC')) return 'ELEC';
  return 'MAJOR';
}

function normalizeYearLevelKeyword(text) {
  const s = String(text || '').toUpperCase();
  if (/\b(1ST|FIRST)\s*YEAR\b/.test(s)) return '1st Year';
  if (/\b(2ND|SECOND)\s*YEAR\b/.test(s)) return '2nd Year';
  if (/\b(3RD|THIRD)\s*YEAR\b/.test(s)) return '3rd Year';
  if (/\b(4TH|FOURTH)\s*YEAR\b/.test(s)) return '4th Year';
  return null;
}

function normalizeTermKeyword(text) {
  const s = String(text || '').toUpperCase().trim();
  if (!s) return null;
  if (s === 'FIRST_SEMESTER' || /\b(1ST|FIRST)[\s_]*SEM(?:ESTER)?\b/.test(s)) return 'FIRST_SEMESTER';
  if (s === 'SECOND_SEMESTER' || /\b(2ND|SECOND)[\s_]*SEM(?:ESTER)?\b/.test(s)) return 'SECOND_SEMESTER';
  if (s === 'SUMMER' || /\bSUMMER\b/.test(s)) return 'SUMMER';
  return null;
}

module.exports = {
  NON_COURSE_KEYWORDS,
  isNonCourseText,
  normalizeTimeString,
  parseTimeRangeString,
  normalizeDayString,
  expandDaysString,
  inferSubjectType,
  normalizeYearLevelKeyword,
  normalizeTermKeyword,
};
