const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const AI_DIR = path.join(ROOT, 'ai');
const VENV_DIR = path.join(AI_DIR, '.venv');
const IS_WIN = process.platform === 'win32';
const VENV_PYTHON = IS_WIN
  ? path.join(VENV_DIR, 'Scripts', 'python.exe')
  : path.join(VENV_DIR, 'bin', 'python');
const REQ_FILE = path.join(AI_DIR, 'requirements.txt');

console.log('========================================================');
console.log('  PUPSJ HUB - Automated Python AI Environment Setup');
console.log('========================================================\n');

const candidates = IS_WIN ? ['python', 'py'] : ['python3', 'python'];
let pyCmd = null;
let pyCheck = null;

for (const cmd of candidates) {
  const res = spawnSync(cmd, ['--version'], { encoding: 'utf8' });
  if (!res.error && res.status === 0) {
    pyCmd = cmd;
    pyCheck = res;
    break;
  }
}

if (!pyCmd) {
  console.error('❌ Python 3 is not installed or not in PATH.');
  process.exit(1);
}

console.log(`[1/3] Using Python: ${pyCmd} (${(pyCheck.stdout || pyCheck.stderr || '').trim()})`);

console.log('[2/3] Creating virtual environment in ai/.venv ...');
if (!fs.existsSync(AI_DIR)) fs.mkdirSync(AI_DIR, { recursive: true });

const venvRes = spawnSync(pyCmd, ['-m', 'venv', VENV_DIR], { stdio: 'inherit', cwd: ROOT });
if (venvRes.status !== 0 || !fs.existsSync(VENV_PYTHON)) {
  console.error('❌ Failed to create virtual environment.');
  process.exit(1);
}
console.log('✅ Virtual environment created successfully.');

if (fs.existsSync(REQ_FILE)) {
  console.log('\n[3/3] Installing dependencies from ai/requirements.txt ...');
  spawnSync(VENV_PYTHON, ['-m', 'pip', 'install', '--upgrade', 'pip'], { stdio: 'inherit', cwd: ROOT });
  const pipRes = spawnSync(VENV_PYTHON, ['-m', 'pip', 'install', '-r', REQ_FILE], { stdio: 'inherit', cwd: ROOT });
  if (pipRes.status === 0) {
    console.log('\n========================================================');
    console.log('  ✅ [SUCCESS] Python AI Environment is completely ready!');
    console.log('========================================================\n');
  } else {
    console.warn('\n⚠️ Some Python packages failed to install.\n');
    process.exit(pipRes.status || 1);
  }
} else {
  console.log('ai/requirements.txt not found, skipping package install.');
}
