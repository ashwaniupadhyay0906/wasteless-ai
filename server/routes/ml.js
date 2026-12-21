// ML & Analytics panel API (admin only)
import { q, audit } from '../db.js';
import { requireAdmin } from '../lib/auth.js';
import { getSetting, setSetting, DEFAULT_SETTINGS } from '../settings.js';
import { bad } from '../lib/http.js';
import { v } from '../lib/validate.js';
import { train, compare, refreshAllForecasts, activeModel, dataQuality, forecastVsActual, wasteBeforeAfter, redistributionStats, explain, experiment } from '../ml/service.js';

const guard = requireAdmin('ml');

export default function (r) {
  r.get('/api/ml/models', guard, () => ({
    models: q.all('SELECT id, mode, version, sigma, metrics, is_active, created_at FROM ml_models ORDER BY id DESC LIMIT 50')
      .map((m) => ({ ...m, metrics: JSON.parse(m.metrics) })),
    active: activeModel(),
  }));

  r.post('/api/ml/train', guard, async ({ user, body, ip }) => {
    const d = v(body, { mode: ['string', { oneOf: ['federated', 'centralized'] }], rounds: ['number', { optional: true, min: 1, max: 100, int: true }] });
    const res = await train({ mode: d.mode, rounds: d.rounds, userId: user.id });
    await refreshAllForecasts();
    audit(user.id, 'model_train', 'ml_model', res.id, { mode: d.mode, mae: res.metrics.mae }, ip);
    return res;
  });

  r.post('/api/ml/activate/:id', guard, async ({ user, params, ip }) => {
    q.run('UPDATE ml_models SET is_active = 0');
    q.run('UPDATE ml_models SET is_active = 1 WHERE id = ?', params.id);
    await refreshAllForecasts();
    audit(user.id, 'model_activate', 'ml_model', Number(params.id), null, ip);
    return { ok: true };
  });

  r.get('/api/ml/rounds/:id', guard, ({ params }) => ({
    rounds: q.all('SELECT * FROM fl_rounds WHERE model_id = ? ORDER BY round_no', params.id),
  }));

  r.get('/api/ml/compare', guard, async ({ query }) => ({ comparison: await compare(Math.min(60, Number(query.rounds) || 30)) }));

  r.get('/api/ml/data-stats', guard, () => ({
    providers: q.all(`SELECT o.id, o.name, o.city, COUNT(d.id) AS rows, MIN(d.log_date) AS first, MAX(d.log_date) AS last,
                      COALESCE(SUM(d.wasted),0) AS wasted, COALESCE(SUM(d.prepared),0) AS prepared
                      FROM organizations o LEFT JOIN daily_logs d ON d.org_id = o.id WHERE o.kind = 'provider'
                      GROUP BY o.id ORDER BY rows DESC`),
  }));

  r.get('/api/ml/quality', guard, () => ({ providers: dataQuality() }));
  r.get('/api/ml/forecast-vs-actual', guard, ({ query }) => forecastVsActual(Math.min(180, Number(query.days) || 30)));
  r.get('/api/ml/waste-impact', guard, () => wasteBeforeAfter());
  r.get('/api/ml/redistribution', guard, ({ query }) => redistributionStats(Math.min(365, Number(query.days) || 90)));
  r.get('/api/ml/explain', guard, () => ({ explain: explain() }));
  r.post('/api/ml/experiment', guard, async ({ body }) => {
    const d = v(body, { mode: ['string', { oneOf: ['federated', 'centralized'] }], rounds: ['number', { optional: true, min: 1, max: 100, int: true, default: 20 }],
      local_epochs: ['number', { optional: true, min: 1, max: 20, int: true, default: 3 }], lr: ['number', { optional: true, min: 0.001, max: 0.5, default: 0.05 }],
      dp_noise: ['number', { optional: true, min: 0, max: 2, default: 0 }] });
    const res = await experiment(d);
    if (!res) throw bad('Not enough training data yet');
    return res;
  });
  r.get('/api/ml/settings', guard, () => ({
    settings: getSetting('ml'), defaults: DEFAULT_SETTINGS.ml,
    participation: q.all(`SELECT o.id, o.name, o.city, o.fl_opt_in, COUNT(d.id) AS rows FROM organizations o LEFT JOIN daily_logs d ON d.org_id = o.id
                          WHERE o.kind = 'provider' GROUP BY o.id ORDER BY o.name`),
  }));
  r.patch('/api/ml/settings', guard, ({ user, body, ip }) => {
    const d = v(body, { rounds: ['number', { optional: true, min: 1, max: 100, int: true }], local_epochs: ['number', { optional: true, min: 1, max: 20, int: true }],
      lr: ['number', { optional: true, min: 0.001, max: 0.5 }], dp_noise: ['number', { optional: true, min: 0, max: 2 }], clip_norm: ['number', { optional: true, min: 0.1, max: 50 }],
      auto_retrain: ['bool', { optional: true }], retrain_days: ['number', { optional: true, min: 1, max: 90, int: true }], drift_alert_pct: ['number', { optional: true, min: 1, max: 500 }] });
    if ('auto_retrain' in d) d.auto_retrain = !!d.auto_retrain;
    const s = setSetting('ml', d);
    audit(user.id, 'ml_settings', 'settings', null, d, ip);
    return { settings: s };
  });
}
