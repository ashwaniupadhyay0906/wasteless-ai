// Create (or reset) an admin account.
// Usage: npm run create-admin -- --email you@college.edu --name "Your Name" --password "a-strong-password"
//    or set ADMIN_EMAIL / ADMIN_NAME / ADMIN_PASSWORD in .env
import { q } from '../server/db.js';
import { hashPassword } from '../server/lib/auth.js';
import '../server/bootstrap.js';

const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > -1 ? process.argv[i + 1] : undefined; };
const email = (arg('email') || process.env.ADMIN_EMAIL || '').toLowerCase();
const name = arg('name') || process.env.ADMIN_NAME || 'Administrator';
const password = arg('password') || process.env.ADMIN_PASSWORD;

if (!email || !password || password.length < 8) {
  console.error('Usage: npm run create-admin -- --email you@example.com --password "at-least-8-chars" [--name "Name"]');
  process.exit(1);
}
const existing = q.get('SELECT id FROM users WHERE email = ?', email);
if (existing) {
  q.run("UPDATE users SET password_hash = ?, role = 'admin', admin_role = 'super', status = 'active', name = ? WHERE id = ?", hashPassword(password), name, existing.id);
  console.log(`Admin updated: ${email}`);
} else {
  q.run("INSERT INTO users (name, email, password_hash, role, admin_role, status) VALUES (?,?,?,'admin','super','active')", name, email, hashPassword(password));
  console.log(`Admin created: ${email}`);
}
