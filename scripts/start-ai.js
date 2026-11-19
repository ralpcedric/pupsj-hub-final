/**
 * Starts the Python AI sidecar (uvicorn) as a child process (cross-platform: Windows & Linux/macOS).
 * Called by `npm run start:ai` or `concurrently` via `npm start` / `npm run dev`.
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const RELOAD = process.argv.includes('--reload');
const AI_URL = process.env.AI_SIDECAR_URL || 'http://127.0.0.1:8001';
const AI_HOST = process.env.AI_SIDECAR_HOST || '127.0.0.1';
const AI_PORT = (() => {
  try {
    return String(new URL(AI_URL).port || '8001');
  } catch (_) {
    return '8001';
  }
})();

function findVenvPython() {
  const envBin = (process.env.AI_PYTHON_BIN || '').trim();
  const candidates = [
    ...(envBin ? [envBin] : []),
    path.join(ROOT, 'ai', '.venv', 'Scripts', 'python.exe'), // Windows
    path.join(ROOT, 'ai', '.venv', 'bin', 'python3'),        // Linux/macOS
    path.join(ROOT, 'ai', '.venv', 'bin', 'python'),         // Linux/macOS
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

const PYTHON = findVenvPython();

if (!PYTHON) {
  console.warn('\n[AI] WARNING: Python virtual environment executable not found under ai/.venv.');
  console.warn('[AI] Run `npm run setup:ai` first. Running PUPSJ HUB in fallback mode (keyword/KB fallback active).\n');
  process.exit(0);
}

const existingPyPath = process.env.PYTHONPATH ? `${path.delimiter}${process.env.PYTHONPATH}` : '';
const winSitePackages = path.join(ROOT, 'ai', '.venv', 'Lib', 'site-packages');
const extraPyPath = fs.existsSync(winSitePackages) ? `${path.delimiter}${winSitePackages}` : '';

const env = {
  ...process.env,
  PYTHONPATH: `${ROOT}${extraPyPath}${existingPyPath}`,
  PATH: `${path.dirname(PYTHON)}${path.delimiter}${process.env.PATH || ''}`,
  PYTHONUNBUFFERED: '1',
  PYTHONIOENCODING: 'utf-8',
  HF_HUB_OFFLINE: process.env.HF_HUB_OFFLINE || '1',
  TRANSFORMERS_OFFLINE: process.env.TRANSFORMERS_OFFLINE || '1',
};

const args = [
  '-m', 'uvicorn', 'ai.api:app',
  '--host', AI_HOST,
  '--port', AI_PORT,
];

if (RELOAD) {
  args.push('--reload', '--reload-dir', path.join(ROOT, 'ai'), '--reload-exclude', '.venv/*');
}

const proc = spawn(PYTHON, args, {
  stdio: 'inherit',
  cwd: ROOT,
  env,
  windowsHide: true,
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    try { proc.kill(sig); } catch (_) {}
  });
}

proc.on('error', (err) => {
  console.warn('\n[AI] ERROR: Failed to start Python sidecar:', err.message);
  console.warn('[AI] Running PUPSJ HUB in fallback mode.\n');
  process.exit(0);
});

const NORMAL_EXIT_CODES = new Set([0, 130, 143, 3221225786, -1073741510, null]);

proc.on('exit', (code) => {
  if (!NORMAL_EXIT_CODES.has(code)) {
    console.warn(`\n[AI] WARNING: Python sidecar exited with code ${code}.`);
  }
  process.exit(code && !NORMAL_EXIT_CODES.has(code) ? code : 0);
});
