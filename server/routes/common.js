// Shared by provider and NGO panels: profile, staff, documents, complaints; plus forgot/reset password
import crypto from 'node:crypto';
import { q, tx, audit, notify } from '../db.js';
import { requireRole, requireManager, hashPassword, passwordProblem, passwordChanged } from '../lib/auth.js';
import { v } from '../lib/validate.js';
import { bad, notFound, rateLimit } from '../lib/http.js';

const member = requireRole('provider', 'ngo');
const admins = () => q.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'");
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export default function (r) {
  // ---- organisation profile
  r.patch('/api/profile', member, requireManager, ({ user, body, ip }) => {
    const d = v(body, {
      capacity_meals: ['number', { optional: true, min: 0, max: 1e5, int: true }],
      address: ['string', { optional: true, max: 200 }], phone: ['string', { optional: true, max: 20 }],
      lat: ['number', { optional: true, min: -90, max: 90 }], lng: ['number', { optional: true, min: -180, max: 180 }],
      veg_only: ['bool', { optional: true }], fl_opt_in: ['bool', { optional: true }],
      reg_80g: ['string', { optional: true, max: 60 }], white_label: ['string', { optional: true, max: 2000 }],
    });
    const o = { ...q.get('SELECT * FROM organizations WHERE id = ?', user.org_id), ...d };
    q.run('UPDATE organizations SET capacity_meals=?, address=?, phone=?, lat=?, lng=?, veg_only=?, fl_opt_in=? WHERE id=?',
      o.capacity_meals, o.address, o.phone, o.lat, o.lng, o.veg_only, o.fl_opt_in, o.id);
    if (d.reg_80g !== undefined) q.run('UPDATE organizations SET reg_80g = ? WHERE id = ?', d.reg_80g || null, o.id);
    audit(user.id, 'profile_update', 'organization', o.id, d, ip);
    return { ok: true };
  });

  // ---- staff accounts (manager creates; staff log food / handle pickups but cannot change settings)
  r.get('/api/org/staff', member, requireManager, ({ user }) => ({
    staff: q.all('SELECT id, name, email, org_role, status, last_login_at, created_at FROM users WHERE org_id = ? ORDER BY org_role, name', user.org_id),
  }));
  r.post('/api/org/staff', member, requireManager, ({ user, body, ip }) => {
    const d = v(body, { name: ['string', { min: 2, max: 80 }], email: ['string', { email: true }], password: ['string', { min: 8, max: 128 }],
      org_role: ['string', { optional: true, oneOf: ['staff', 'manager'] }] }); // v1.18: role can be chosen when adding
    const email = d.email.toLowerCase();
    if (q.get('SELECT id FROM users WHERE email = ?', email)) throw bad('An account with this email already exists', { email: 'duplicate' });
    const pp = passwordProblem(d.password, email); // v1.18: same password rules as everywhere else
    if (pp) throw bad(pp, { password: pp });
    const role = d.org_role || 'staff';
    const { id } = q.run("INSERT INTO users (name, email, password_hash, role, status, org_id, org_role) VALUES (?,?,?,?, 'active', ?, ?)",
      d.name, email, hashPassword(d.password), user.role, user.org_id, role);
    audit(user.id, 'staff_create', 'user', id, { email, org_role: role }, ip);
    return { id };
  });
  r.patch('/api/org/staff/:id', member, requireManager, ({ user, params, body, ip }) => {
    const s = q.get("SELECT * FROM users WHERE id = ? AND org_id = ? AND org_role = 'staff'", params.id, user.org_id);
    if (!s) throw notFound('Staff member not found');
    const d = v(body, { status: ['string', { oneOf: ['active', 'suspended'] }] });
    q.run('UPDATE users SET status = ? WHERE id = ?', d.status, s.id);
    audit(user.id, 'staff_' + d.status, 'user', s.id, null, ip);
    return { ok: true };
  });

  // ---- verification documents
  r.get('/api/documents', member, ({ user }) => ({
    documents: q.all(`SELECT d.*, m.path, m.filename, m.mime FROM org_documents d JOIN media m ON m.id = d.media_id
                      WHERE d.org_id = ? ORDER BY d.id DESC`, user.org_id),
  }));
  r.post('/api/documents', member, requireManager, ({ user, body, ip }) => {
    const d = v(body, { doc_type: ['string', { min: 2, max: 60 }], media_id: ['number', { int: true }], expires_on: ['string', { optional: true, date: true }] });
    const m = q.get("SELECT * FROM media WHERE id = ? AND uploaded_by = ? AND purpose = 'document'", d.media_id, user.id);
    if (!m) throw bad('Upload the file first');
    const { id } = q.run('INSERT INTO org_documents (org_id, doc_type, media_id, expires_on) VALUES (?,?,?,?)', user.org_id, d.doc_type, m.id, d.expires_on ?? null);
    for (const a of admins()) notify({ userId: a.id, kind: 'document', message: `${user.org_name} uploaded a document for verification (${d.doc_type}).` });
    audit(user.id, 'document_upload', 'org_document', id, { doc_type: d.doc_type }, ip);
    return { id };
  });

  // ---- complaints
  r.get('/api/complaints', member, ({ user }) => ({
    complaints: q.all(`SELECT c.*, o.name AS against_name FROM complaints c LEFT JOIN organizations o ON o.id = c.against_org_id
                       WHERE c.from_org_id = ? ORDER BY c.id DESC`, user.org_id),
  }));
  r.post('/api/complaints', member, ({ user, body, ip }) => {
    const d = v(body, {
      kind: ['string', { oneOf: ['food_safety', 'no_show', 'late', 'behaviour', 'other'] }],
      description: ['string', { min: 10, max: 2000 }], request_id: ['number', { optional: true, int: true }],
    });
    let against = null;
    if (d.request_id) {
      const pr = q.get(`SELECT pr.partner_org_id, l.org_id AS provider_org_id FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.id = ?`, d.request_id);
      if (!pr || ![pr.partner_org_id, pr.provider_org_id].includes(user.org_id)) throw bad('That pickup is not yours');
      against = pr.partner_org_id === user.org_id ? pr.provider_org_id : pr.partner_org_id;
    }
    const { id } = q.run('INSERT INTO complaints (from_org_id, against_org_id, request_id, kind, description, created_by) VALUES (?,?,?,?,?,?)',
      user.org_id, against, d.request_id ?? null, d.kind, d.description, user.id);
    for (const a of admins()) notify({ userId: a.id, kind: 'complaint', message: `New ${d.kind.replace('_', ' ')} complaint from ${user.org_name}.` });
    audit(user.id, 'complaint_create', 'complaint', id, { kind: d.kind }, ip);
    return { id, message: 'Complaint sent to the administrator.' };
  });

  // ---- forgot / reset password (admin issues the reset link; no email server needed)
  r.post('/api/auth/forgot', ({ body, ip }) => {
    rateLimit('forgot:' + ip, 5, 3600e3);
    const d = v(body, { email: ['string', { email: true }] });
    const u = q.get('SELECT id, name FROM users WHERE email = ?', d.email.toLowerCase());
    if (u && !q.get("SELECT id FROM password_resets WHERE user_id = ? AND status = 'requested'", u.id)) {
      q.run('INSERT INTO password_resets (user_id) VALUES (?)', u.id);
      for (const a of admins()) notify({ userId: a.id, kind: 'password_reset', message: `${u.name} asked for a password reset.` });
    }
    return { message: 'If this email is registered, the administrator will send you a reset link.' };
  });
  r.post('/api/auth/reset', ({ body, ip }) => {
    rateLimit('reset:' + ip, 10, 3600e3);
    const d = v(body, { token: ['string', { min: 20 }], password: ['string', { min: 8, max: 128 }] });
    const pr = q.get("SELECT * FROM password_resets WHERE token_hash = ? AND status = 'link_issued' AND expires_at > datetime('now')", sha(d.token));
    if (!pr) throw bad('This reset link is invalid or has expired. Ask for a new one.');
    const pp = passwordProblem(d.password, q.get('SELECT email FROM users WHERE id = ?', pr.user_id)?.email); // v1.11: same rules as everywhere else
    if (pp) throw bad(pp, { password: pp });
    tx(() => {
      q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(d.password), pr.user_id);
      q.run("UPDATE password_resets SET status = 'used' WHERE id = ?", pr.id);
      passwordChanged(pr.user_id);
    });
    audit(pr.user_id, 'password_reset', 'user', pr.user_id, null, ip);
    return { message: 'Password updated. You can log in now.' };
  });
}

export function issueResetToken(resetId) {
  const token = crypto.randomBytes(24).toString('base64url');
  q.run("UPDATE password_resets SET token_hash = ?, status = 'link_issued', expires_at = datetime('now', '+24 hours') WHERE id = ?", sha(token), resetId);
  return token;
}
