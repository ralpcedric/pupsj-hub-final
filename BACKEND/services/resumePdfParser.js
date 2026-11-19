const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { AI_SIDECAR_URL, getSidecarHeaders } = require('../utils/sidecarClient');

const execFileAsync = promisify(execFile);

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const PORTFOLIO_KEYS = ['research', 'trainings', 'extension', 'awards'];
const MAX_ITEMS_PER_FIELD = 3;

const RESUME_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    academic_title: {
      type: 'STRING',
      description: 'Academic rank or faculty title only (e.g., Instructor I, Assistant Professor 1, Associate Professor IV). Empty string if absent.',
    },
    specializations: {
      type: 'ARRAY',
      description: 'Up to 3 core subject areas or academic specializations from the resume.',
      items: { type: 'STRING' },
    },
    education: {
      type: 'ARRAY',
      description: 'Up to 3 college/postgraduate degrees (most recent first), e.g., "MIT — PUP (2023)".',
      items: { type: 'STRING' },
    },
    portfolio: {
      type: 'OBJECT',
      properties: {
        research: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              url: { type: 'STRING' },
            },
            required: ['title', 'url'],
          },
        },
        trainings: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              url: { type: 'STRING' },
            },
            required: ['title', 'url'],
          },
        },
        extension: {
          type: 'ARRAY',
          description: 'Community extension, outreach programs, civic service, literacy clinics, or barangay engagements from the resume (max 3).',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              url: { type: 'STRING' },
            },
            required: ['title', 'url'],
          },
        },
        awards: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              url: { type: 'STRING' },
            },
            required: ['title', 'url'],
          },
        },
      },
      required: ['research', 'trainings', 'extension', 'awards'],
    },
  },
  required: ['academic_title', 'specializations', 'education', 'portfolio'],
};

function sanitizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString().substring(0, 500);
    }
  } catch (_) {}
  return '';
}

function cleanTextItem(val, maxLen = 220) {
  return String(val || '').replace(/\s+/g, ' ').replace(/^[\u2022\-\*]+\s*/, '').trim().substring(0, maxLen);
}

function normalizeResumeCredentials(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const srcPort = (src.portfolio && typeof src.portfolio === 'object') ? src.portfolio : {};

  const dedupeStrings = (arr, maxLen) => {
    const out = [];
    const seen = new Set();
    for (const item of Array.isArray(arr) ? arr : []) {
      const cleaned = cleanTextItem(item, maxLen);
      const key = cleaned.toLowerCase();
      if (!cleaned || seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= MAX_ITEMS_PER_FIELD) break;
    }
    return out;
  };

  const portfolio = {};
  for (const key of PORTFOLIO_KEYS) {
    const rawEntries = Array.isArray(srcPort[key]) ? srcPort[key] : [];
    const entries = [];
    const seen = new Set();
    for (const entry of rawEntries) {
      if (!entry) continue;
      let title = '';
      let url = '';
      if (typeof entry === 'string') {
        const match = entry.match(/https?:\/\/[^\s)>\]]+/i);
        url = match ? sanitizeUrl(match[0]) : '';
        title = cleanTextItem(entry.replace(match ? match[0] : '', '').replace(/[\-\|–—]\s*$/, ''), 220);
      } else if (typeof entry === 'object') {
        url = sanitizeUrl(entry.url || '');
        title = cleanTextItem(entry.title || entry.description || entry.name || '', 220);
        if (!url && title) {
          const match = title.match(/https?:\/\/[^\s)>\]]+/i);
          if (match) {
            url = sanitizeUrl(match[0]);
            title = cleanTextItem(title.replace(match[0], '').replace(/[\-\|–—]\s*$/, ''), 220);
          }
        }
      }
      if (!title && !url) continue;
      const dedupeKey = `${title.toLowerCase()}|${url.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      entries.push({ title, url });
      if (entries.length >= MAX_ITEMS_PER_FIELD) break;
    }
    portfolio[key] = entries;
  }

  const normalized = {
    academic_title: cleanTextItem(src.academic_title || '', 100),
    specializations: dedupeStrings(src.specializations, 180),
    education: dedupeStrings(src.education, 220),
    portfolio,
  };

  const portfolioCount = PORTFOLIO_KEYS.reduce((n, k) => n + portfolio[k].length, 0);
  const fieldsFound =
    (normalized.academic_title ? 1 : 0) +
    normalized.specializations.length +
    normalized.education.length +
    portfolioCount;

  return { normalized, fieldsFound, portfolioCount };
}

function getLocalPythonBin() {
  const candidates = [
    path.resolve(__dirname, '../../ai/.venv/Scripts/python.exe'),
    path.resolve(__dirname, '../../ai/.venv/bin/python'),
    'python',
  ];
  for (const bin of candidates) {
    if (bin === 'python' || fs.existsSync(bin)) return bin;
  }
  return 'python';
}

async function extractRawTextWithLocalPython(pdfBuffer) {
  const tmpPath = path.join(os.tmpdir(), `pupsj_resume_${crypto.randomBytes(6).toString('hex')}.pdf`);
  const script = [
    'import json, sys, fitz',
    'doc = fitz.open(sys.argv[1])',
    'pages, links, seen = [], [], set()',
    'for i in range(min(len(doc), 15)):',
    '  p = doc[i]',
    '  t = (p.get_text("text") or "").strip()',
    '  if t: pages.append(t)',
    '  for l in p.get_links() or []:',
    '    u = (l.get("uri") or "").strip()',
    '    if u.lower().startswith(("http://", "https://")) and u not in seen:',
    '      seen.add(u)',
    '      a = ""',
    '      try:',
    '        r = l.get("from")',
    '        if r: a = " ".join((p.get_textbox(r) or "").split())[:180]',
    '      except Exception: pass',
    '      links.append({"uri": u, "anchor": a})',
    'doc.close()',
    'full = "\\n\\n".join(pages)[:35000]',
    'print(json.dumps({"has_text": bool(full.strip()), "text": full, "links": links[:50]}))',
  ].join('\n');

  try {
    await fs.promises.writeFile(tmpPath, pdfBuffer);
    const { stdout } = await execFileAsync(getLocalPythonBin(), ['-c', script, tmpPath], {
      timeout: 10000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout || '{}');
    return {
      has_text: Boolean(parsed.has_text),
      text: String(parsed.text || ''),
      links: Array.isArray(parsed.links) ? parsed.links : [],
    };
  } finally {
    fs.promises.unlink(tmpPath).catch(() => {});
  }
}

async function extractPdfTextAndLinks(pdfBuffer, filename = 'resume.pdf') {
  const pdfBase64 = pdfBuffer.toString('base64');
  try {
    const res = await fetch(`${AI_SIDECAR_URL}/faculty/parse-resume-pdf`, {
      method: 'POST',
      headers: getSidecarHeaders(),
      body: JSON.stringify({ pdf_base64: pdfBase64, filename }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = await res.json();
      return {
        has_text: Boolean(data.has_text),
        text: String(data.text || ''),
        links: Array.isArray(data.links) ? data.links : [],
      };
    }
  } catch (_) {}

  try {
    return await extractRawTextWithLocalPython(pdfBuffer);
  } catch (_) {
    return { has_text: false, text: '', links: [] };
  }
}

async function extractWithGemini({ text, links, pdfBuffer }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const hasText = Boolean(text && text.trim().length >= 20);
  const canSendInlinePdf = !hasText && pdfBuffer && pdfBuffer.length <= 5 * 1024 * 1024;
  if (!hasText && !canSendInlinePdf) return null;

  const linksSummary = Array.isArray(links) && links.length
    ? `\n\nEMBEDDED PDF HYPERLINKS:\n${links.map(l => `- ${l.anchor ? `${l.anchor} -> ` : ''}${l.uri}`).join('\n')}`
    : '';

  const instruction = [
    'You extract ONLY the PUPSJ Faculty Specialization & Resume system requirements from the uploaded faculty PDF resume/CV.',
    'Extract ONLY these fields:',
    '1. academic_title: Academic rank or faculty title (e.g., "Instructor I", "Assistant Professor 1", "Associate Professor IV", "Lecturer"). Leave empty "" if absent.',
    '2. specializations: Up to 3 core teaching specializations / subject areas / fields of expertise.',
    '3. education: Up to 3 formal college/postgraduate degrees (most recent first, include institution & year if stated).',
    '4. portfolio: Up to 3 entries per category (prioritizing the last 3 years when more than 3 exist, otherwise include dated or undated entries) with { "title": "...", "url": "..." }:',
    '   - research: Research papers, studies, thesis/capstone outputs, or publications',
    '   - trainings: Trainings, seminars, workshops, bootcamps, or certifications attended/conducted',
    '   - extension: Community extension, outreach projects, clinics, or civic/barangay service activities',
    '   - awards: Academic/teaching awards, honors, or recognitions (set url to "" if no link is present)',
    'STRICT RULES:',
    '- Check ALL sections carefully and extract EVERY category present (up to 3 items per category). Do not omit an entry just because it has no URL — set "url" to "".',
    '- Extract ONLY information explicitly stated in the PDF or embedded hyperlinks. Never invent, guess, or fabricate values or URLs.',
    '- IGNORE everything else in the resume (home address, phone number, email, age, birthdate, marital status, government IDs, character references, career objective, hobbies, generic work history outside academic title).',
    '- If a field or category is not present in the PDF, return "" or [].',
  ].join('\n');

  const parts = [{ text: instruction }];
  if (hasText) {
    parts.push({ text: `\n\nRESUME PDF TEXT:\n${text.slice(0, 28000)}${linksSummary}` });
  } else {
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: pdfBuffer.toString('base64'),
      },
    });
  }

  const models = [
    process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
    'gemini-2.5-flash',
  ];

  for (const model of [...new Set(models)]) {
    try {
      const resp = await fetch(
        `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 1500,
              responseMimeType: 'application/json',
              responseSchema: RESUME_RESPONSE_SCHEMA,
            },
          }),
          signal: AbortSignal.timeout(12000),
        }
      );
      if (!resp.ok) continue;
      const data = await resp.json();
      const rawJsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!rawJsonText) continue;
      return JSON.parse(rawJsonText);
    } catch (_) {}
  }

  return null;
}

const SECTION_PATTERNS = [
  { key: 'academic_title', re: /^(?:academic\s+title|faculty\s+rank|academic\s+rank|rank\s*\/\s*title)\b[:\-–]?\s*(.*)$/i },
  { key: 'specializations', re: /^(?:specializations?|areas?\s+of\s+specialization|areas?\s+of\s+expertise|fields?\s+of\s+expertise|subjects?\s+taught|core\s+competencies|teaching\s+focus)\b[:\-–]?\s*(.*)$/i },
  { key: 'education', re: /^(?:educational\s+background|education|academic\s+background|academic\s+qualifications?|degrees?\s+earned)\b[:\-–]?\s*(.*)$/i },
  { key: 'research', re: /^(?:research(?:\s*(?:&|and)\s*publications?)?|publications?|published\s+works?|researches?)\b[:\-–]?\s*(.*)$/i },
  { key: 'trainings', re: /^(?:trainings?(?:\s*(?:&|and|,)\s*(?:seminars?|workshops?|certifications?))?|seminars?\s*(?:&|and)\s*workshops?|certifications?|professional\s+development)\b[:\-–]?\s*(.*)$/i },
  { key: 'extension', re: /^(?:extension(?:\s*(?:activities|work|services?|programs?))?|community\s+(?:extension|service|outreach)|outreach)\b[:\-–]?\s*(.*)$/i },
  { key: 'awards', re: /^(?:awards?(?:\s*(?:&|and)\s*(?:honors?|recognitions?))?|honors?\s*(?:&|and)\s*awards?|recognitions?|achievements?)\b[:\-–]?\s*(.*)$/i },
  { key: 'ignore', re: /^(?:personal\s+(?:information|details|data|profile)|contact\s*(?:information|details)?|(?:work|employment|teaching)\s+(?:experience|history)|experience|character\s+references?|references?|objective|career\s+objective|summary|profile\s+summary|skills|technical\s+skills|languages?|hobbies|interests?)\b[:\-–]?\s*(.*)$/i },
];

const ACADEMIC_RANK_RE = /\b(Assistant\s+Professor(?:\s+(?:I{1,3}|IV|V|\d+))?|Associate\s+Professor(?:\s+(?:I{1,3}|IV|V|\d+))?|Professor(?:\s+(?:I{1,3}|IV|V|\d+))?|Instructor(?:\s+(?:I{1,3}|IV|V|\d+))?|Lecturer(?:\s+(?:I{1,3}|IV|V|\d+))?|Part[-\s]*Time\s+(?:Faculty|Instructor|Lecturer)|Professorial\s+Lecturer)\b/i;

function matchPdfLink(lineText, links = []) {
  const inlineMatch = lineText.match(/https?:\/\/[^\s)>\]]+/i);
  if (inlineMatch) {
    return sanitizeUrl(inlineMatch[0]);
  }
  const lower = lineText.toLowerCase();
  for (const link of links) {
    const anchor = String(link.anchor || '').trim().toLowerCase();
    if (anchor.length >= 6 && lower.includes(anchor)) {
      return sanitizeUrl(link.uri);
    }
  }
  return '';
}

function extractWithLocalHeuristics(text, links = []) {
  const out = {
    academic_title: '',
    specializations: [],
    education: [],
    portfolio: { research: [], trainings: [], extension: [], awards: [] },
  };
  if (!text || !text.trim()) return out;

  const lines = String(text)
    .split(/\r?\n/)
    .map(l => cleanTextItem(l, 260))
    .filter(Boolean);

  let currentSection = null;

  for (const line of lines) {
    let matchedHeading = false;
    // Detect headings (either standalone header or "Label: inline content")
    for (const pat of SECTION_PATTERNS) {
      const m = line.match(pat.re);
      if (m && line.length <= 120) {
        currentSection = pat.key;
        matchedHeading = true;
        const remainder = cleanTextItem(m[1] || '', 220);
        if (remainder) {
          if (currentSection === 'academic_title' && !out.academic_title) {
            out.academic_title = remainder.substring(0, 100);
          } else if (currentSection === 'specializations') {
            remainder.split(/[,;|•]/).map(s => cleanTextItem(s, 180)).filter(Boolean).forEach(s => {
              if (out.specializations.length < MAX_ITEMS_PER_FIELD) out.specializations.push(s);
            });
          } else if (currentSection === 'education') {
            if (out.education.length < MAX_ITEMS_PER_FIELD) out.education.push(remainder);
          } else if (PORTFOLIO_KEYS.includes(currentSection)) {
            const url = matchPdfLink(remainder, links);
            const title = cleanTextItem(remainder.replace(url, '').replace(/[\-\|–—]\s*$/, ''), 220);
            if ((title || url) && out.portfolio[currentSection].length < MAX_ITEMS_PER_FIELD) {
              out.portfolio[currentSection].push({ title, url });
            }
          }
        }
        break;
      }
    }
    if (matchedHeading) continue;
    if (!currentSection || currentSection === 'ignore') continue;

    if (currentSection === 'academic_title' && !out.academic_title) {
      out.academic_title = line.substring(0, 100);
      currentSection = null;
    } else if (currentSection === 'specializations') {
      if (line.includes(',') && !/\b(?:University|College|20\d{2}|19\d{2})\b/i.test(line)) {
        line.split(/[,;|•]/).map(s => cleanTextItem(s, 180)).filter(Boolean).forEach(s => {
          if (out.specializations.length < MAX_ITEMS_PER_FIELD) out.specializations.push(s);
        });
      } else if (out.specializations.length < MAX_ITEMS_PER_FIELD) {
        out.specializations.push(line.substring(0, 180));
      }
    } else if (currentSection === 'education') {
      if (/^undergrad|^postgrad|^college|^graduate/i.test(line) && line.length < 30) continue;
      if (out.education.length < MAX_ITEMS_PER_FIELD) {
        out.education.push(line.substring(0, 220));
      }
    } else if (PORTFOLIO_KEYS.includes(currentSection)) {
      const url = matchPdfLink(line, links);
      const title = cleanTextItem(line.replace(url, '').replace(/[\-\|–—]\s*$/, ''), 220);
      if ((title || url) && out.portfolio[currentSection].length < MAX_ITEMS_PER_FIELD) {
        out.portfolio[currentSection].push({ title, url });
      }
    }
  }

  // Opportunistic academic rank fallback if no explicit Academic Title header existed
  if (!out.academic_title) {
    const headSample = lines.slice(0, 18).join(' ');
    const rankMatch = headSample.match(ACADEMIC_RANK_RE);
    if (rankMatch) {
      out.academic_title = cleanTextItem(rankMatch[1], 100);
    }
  }

  return out;
}

/**
 * Parse a faculty resume PDF buffer and return ONLY the system-required resume fields.
 */
async function extractSystemResumeFromPdf(pdfBuffer, filename = 'resume.pdf') {
  if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length < 8 || pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    const err = new Error('The uploaded file is not a valid PDF document.');
    err.status = 400;
    throw err;
  }

  const { has_text, text, links } = await extractPdfTextAndLinks(pdfBuffer, filename);

  let rawExtracted = await extractWithGemini({ text, links, pdfBuffer });
  let parser = rawExtracted ? 'gemini' : 'local_fallback';

  if (!rawExtracted) {
    rawExtracted = extractWithLocalHeuristics(text, links);
  }

  const { normalized, fieldsFound, portfolioCount } = normalizeResumeCredentials(rawExtracted);

  return {
    extracted: normalized,
    meta: {
      filename: cleanTextItem(filename, 120) || 'resume.pdf',
      parser,
      has_text,
      fieldsFound,
      portfolioCount,
    },
  };
}

module.exports = {
  extractSystemResumeFromPdf,
  extractWithLocalHeuristics,
  normalizeResumeCredentials,
};
