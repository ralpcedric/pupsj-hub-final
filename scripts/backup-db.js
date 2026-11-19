/**
 * PUPSJ HUB — Automated Database Backup Script (Cross-platform)
 * Performs full database export using mysqldump, compresses with gzip (.sql.gz),
 * saves to /backups/ (or BACKUP_DIR), and prunes backups older than BACKUP_RETENTION_DAYS.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const DB_HOST = process.env.DB_HOST === 'localhost' ? '127.0.0.1' : (process.env.DB_HOST || '127.0.0.1');
const DB_PORT = process.env.DB_PORT || '3306';
const DB_NAME = process.env.DB_NAME || 'pupsj_hub';
const DB_USER = process.env.DB_USER || 'root';
const DB_PASS = process.env.DB_PASSWORD || '';
const RETENTION_DAYS = Math.max(1, parseInt(process.env.BACKUP_RETENTION_DAYS || '7', 10) || 7);

const backupDir = (process.env.BACKUP_DIR || '').trim()
  ? path.resolve(process.env.BACKUP_DIR)
  : path.join(__dirname, '..', 'backups');
if (!fs.existsSync(backupDir)) {
  fs.mkdirSync(backupDir, { recursive: true });
}

const now = new Date();
const dateStamp = now.toISOString().replace(/T/, '_').replace(/:/g, '-').replace(/\..+/, '');
const backupFileName = `backup_${DB_NAME}_${dateStamp}.sql.gz`;
const backupFilePath = path.join(backupDir, backupFileName);

console.log('========================================================');
console.log('   PUPSJ HUB - Database Backup Utility');
console.log('========================================================');
console.log(`Target Database:  ${DB_NAME} on ${DB_HOST}:${DB_PORT}`);
console.log(`Destination:      ${backupFilePath}`);

let mysqldumpCmd = 'mysqldump';
const xamppDump = 'C:\\xampp\\mysql\\bin\\mysqldump.exe';
if (process.platform === 'win32' && fs.existsSync(xamppDump)) {
  mysqldumpCmd = xamppDump;
}

const args = [
  `-h${DB_HOST}`,
  `-P${DB_PORT}`,
  `-u${DB_USER}`,
  '--single-transaction',
  '--quick',
  '--routines',
  '--triggers',
  DB_NAME,
];

const childEnv = { ...process.env };
if (DB_PASS) {
  // Pass password via MYSQL_PWD instead of CLI args so it doesn't show in process lists
  childEnv.MYSQL_PWD = DB_PASS;
}

console.log('Running backup...');
const result = spawnSync(mysqldumpCmd, args, {
  env: childEnv,
  maxBuffer: 200 * 1024 * 1024,
});

if (result.error || result.status !== 0) {
  console.error('❌ Backup failed!');
  if (result.error) console.error('Error:', result.error.message);
  if (result.stderr) console.error('mysqldump error:', String(result.stderr));
  process.exit(1);
}

const compressed = zlib.gzipSync(result.stdout, { level: zlib.constants.Z_BEST_COMPRESSION });
fs.writeFileSync(backupFilePath, compressed);
const stats = fs.statSync(backupFilePath);
const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);
console.log(`✅ Backup successful! Compressed size: ${sizeMb} MB`);

console.log(`\nChecking retention policy (${RETENTION_DAYS} days)...`);
const files = fs.readdirSync(backupDir);
const maxAgeMs = RETENTION_DAYS * 24 * 60 * 60 * 1000;
let prunedCount = 0;

files.forEach((file) => {
  if (file.startsWith(`backup_${DB_NAME}_`) && (file.endsWith('.sql') || file.endsWith('.sql.gz'))) {
    const fullPath = path.join(backupDir, file);
    const fileStat = fs.statSync(fullPath);
    if (Date.now() - fileStat.mtimeMs > maxAgeMs) {
      fs.unlinkSync(fullPath);
      console.log(`  - Pruned old backup: ${file}`);
      prunedCount++;
    }
  }
});

console.log(`Retention check complete. Pruned ${prunedCount} old backup(s).`);
console.log('========================================================\n');
