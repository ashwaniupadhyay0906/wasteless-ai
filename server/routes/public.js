// Endpoints used by the public landing page. Every number comes from the database;
import { openTicket } from './v111.js';
// when there is no data yet the API returns zeros/nulls and the page hides the block.
import { q, notify } from '../db.js';
import { v } from '../lib/validate.js';
import { rateLimit } from '../lib/http.js';
import { platformPreview } from '../ml/service.js';

export default function (r) {
  r.get('/api/public/impact', () => {
    const d = q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(meals_delivered),0) AS meals
                     FROM pickup_requests WHERE status = 'delivered'`);
    const orgs = q.get(`SELECT SUM(kind='provider' AND verified=1) AS providers, SUM(kind='partner' AND verified=1) AS partners,
                        COUNT(DISTINCT CASE WHEN verified=1 THEN city END) AS cities FROM organizations`);
    return { rescues: d.rescues, meals: d.meals, providers: orgs.providers || 0, partners: orgs.partners || 0, cities: orgs.cities || 0 };
  });

  r.get('/api/public/forecast-preview', () => ({ preview: platformPreview() }));

  r.get('/api/public/stories', () => ({
    stories: q.all(`SELECT s.id, s.title, s.body, s.created_at, o.name AS org_name, o.city
                    FROM stories s LEFT JOIN organizations o ON o.id = s.org_id
                    WHERE s.status = 'published' ORDER BY s.id DESC LIMIT 12`),
  }));

  r.post('/api/public/contact', ({ body, ip }) => {
    rateLimit('contact:' + ip, 5, 3600e3);
    const d = v(body, {
      name: ['string', { min: 2, max: 80 }],
      email: ['string', { email: true, max: 120 }],
      subject: ['string', { optional: true, max: 120 }],
      message: ['string', { min: 10, max: 2000 }],
    });
    q.run('INSERT INTO contact_messages (name, email, subject, message) VALUES (?,?,?,?)', d.name, d.email, d.subject ?? null, d.message);
    // v1.11: the website message also opens a support ticket, so the admin can answer it by email from Support inbox
    openTicket({ user: null, org: null, source: 'website', panel: 'website', name: d.name, email: d.email, category: 'other', subject: d.subject || 'Message from the website', body: d.message }).catch(() => {});
    for (const a of q.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'")) {
      notify({ userId: a.id, kind: 'contact', message: `New contact message from ${d.name}` });
    }
    return { ok: true, message: 'Thank you! Your message has been received.' };
  });

  r.get('/api/health', () => ({ ok: true, time: new Date().toISOString() }));
}
