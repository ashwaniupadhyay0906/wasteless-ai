import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (no dotenv dependency)
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const isProd = process.env.NODE_ENV === 'production';
let secret = process.env.JWT_SECRET;
if (!secret || secret === 'change-me') {
  if (isProd) throw new Error('JWT_SECRET must be set to a long random value in production (it also encrypts the saved API keys)');
  secret = crypto.createHash('sha256').update(root + 'dev-only').digest('hex');
}

export const config = {
  root,
  isProd,
  port: Number(process.env.PORT || 3000),
  dbFile: path.resolve(root, process.env.DB_FILE || 'data/wasteless.db'),
  uploadDir: path.resolve(root, process.env.UPLOAD_DIR || 'data/uploads'),          // public website images
  documentDir: path.resolve(root, process.env.DOCUMENT_DIR || 'data/documents'),    // private verification documents
  publicUrl: process.env.PUBLIC_URL || '',
  jwtSecret: secret,
  tokenTtlHours: Number(process.env.TOKEN_TTL_HOURS || 12),
  quiet: process.env.QUIET === 'true',
  aiServiceUrl: process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001',
  weatherEnabled: process.env.WEATHER !== 'off',
  autoApprove: process.env.AUTO_APPROVE_USERS === 'true', // dev convenience; default needs admin approval
};
