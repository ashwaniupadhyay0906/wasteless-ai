// v1.21: provider overview — where today's and upcoming pickups are going (partner locations only)
import { api } from '../../lib/api.js';
import { t, fmt, when } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Badge } from '../../ui/kit.jsx';
import { escHtml } from '../../lib/leaflet.js';
import { PointsMap } from './admin.jsx';

const COLOR = { requested: '#d97706', accepted: '#3b82f6', picked_up: '#7c3aed' };
export function PickupMapCard() {
  const st = useLoad(() => api('/api/provider/pickup-map'));
  return <Loader state={st}>{({ origin, points }) => <div className="ov-row2" style={{ gridTemplateColumns: '1.6fr 1fr' }}>
    <Card icon="🗺" title={t('Pickup map')} sub={t('where your food is going')}>
      <PointsMap points={points.map((p) => ({ lat: p.lat, lng: p.lng, color: COLOR[p.status], html: `<b>${escHtml(p.partner)}</b><br>${escHtml(p.title)} · ${fmt(p.quantity)} ${escHtml(t(p.unit || ''))}<br><i>${escHtml(t(p.status.replace('_', ' ')))}</i>` }))}
        origin={origin ? { lat: origin.lat, lng: origin.lng, name: origin.name } : null} label={t('Map of pickups')} height={300}
        legend={<p className="muted small"><span style={{ color: '#2f7d32' }}>●</span> {t('your kitchen')} · <span style={{ color: COLOR.requested }}>●</span> {t('requested')} · <span style={{ color: COLOR.accepted }}>●</span> {t('accepted')} · <span style={{ color: COLOR.picked_up }}>●</span> {t('picked up')}</p>} />
      {!origin && <p className="muted small">{t('Add your kitchen location in Profile to see it on the map.')}</p>}
    </Card>
    <Card icon="🚚" title={t('Active pickups')} sub={t('{n} on the way or waiting', { n: points.length })}>
      {points.length ? <div className="act-list">{points.slice(0, 6).map((p) => <div key={p.id}><Badge s={p.status} /><span><b>{p.partner}</b><br /><small className="muted">{p.title} · {fmt(p.quantity)} {t(p.unit || '')}</small></span><small>{p.pickup_end ? when(p.pickup_end) : ''}</small></div>)}</div>
        : <p className="muted small">{t('No active pickups right now.')}</p>}
    </Card>
  </div>}</Loader>;
}
