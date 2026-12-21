// Encrypts API keys and access tokens before they are stored (AES-256-GCM, key derived from JWT_SECRET).
import crypto from 'node:crypto';
import { config } from '../config.js';

const key = () => crypto.createHash('sha256').update('wl-secrets:' + config.jwtSecret).digest();
export function encrypt(text) {
  if (text === null || text === undefined || text === '') return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
export function decrypt(blob) {
  if (!blob || !String(blob).startsWith('v1:')) return null;
  try {
    const raw = Buffer.from(blob.slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch { return null; }
}
// "sk-…abcd" style hint so admins can recognise a stored key without seeing it
export const hint = (blob) => { const s = decrypt(blob); return s ? `${s.slice(0, 3)}…${s.slice(-4)}` : null; };
export const randomCode = (n = 6) => Array.from(crypto.randomBytes(n), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
export const randomDigits = (n = 4) => Array.from(crypto.randomBytes(n), (b) => String(b % 10)).join('');
export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
