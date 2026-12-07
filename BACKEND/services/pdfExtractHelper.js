const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { AI_SIDECAR_URL, getSidecarHeaders } = require('../utils/sidecarClient');

const execFileAsync = promisify(execFile);

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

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

function assertValidPdfBuffer(pdfBuffer) {
  if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length < 8 || pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    const err = new Error('The uploaded file is not a valid PDF document.');
    err.status = 400;
    throw err;
  }
}

async function runLocalPythonPdfScript(pdfBuffer, mode, tmpPrefix = 'pupsj_pdf') {
  const tmpPath = path.join(os.tmpdir(), `${tmpPrefix}_${crypto.randomBytes(6).toString('hex')}.pdf`);
  const scriptPath = path.resolve(__dirname, '../../ai/pdf_utils.py');
  try {
    await fs.promises.writeFile(tmpPath, pdfBuffer);
    const { stdout } = await execFileAsync(getLocalPythonBin(), [scriptPath, mode, tmpPath], {
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return JSON.parse(stdout || '{}');
  } finally {
    fs.promises.unlink(tmpPath).catch(() => {});
  }
}

async function callGeminiStructuredJson({ parts, responseSchema, maxOutputTokens = 2500, timeoutMs = 15000 }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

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
              temperature: 0.05,
              maxOutputTokens,
              responseMimeType: 'application/json',
              responseSchema,
            },
          }),
          signal: AbortSignal.timeout(timeoutMs),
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

module.exports = {
  AI_SIDECAR_URL,
  getSidecarHeaders,
  assertValidPdfBuffer,
  runLocalPythonPdfScript,
  callGeminiStructuredJson,
};
