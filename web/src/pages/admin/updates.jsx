import { useState } from 'react';
import { api } from '../../lib/api.js';
import { t, when, currentLang } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Kpi, Badge, Btn, Grid, Field, FormMsg, useForm, act, Empty } from '../../ui/kit.jsx';
import { TrashBtn } from '../../ui/trash.jsx';

const TYPE_ICON = { new: '✨', improved: '⬆', fixed: '🛠', security: '🔒' };
const TYPE_LABEL = { new: 'New', improved: 'Improved', fixed: 'Fixed', security: 'Security' };
const nextVersion = (v) => (Math.round((parseFloat(v || '1.00') + 0.01) * 100) / 100).toFixed(2);

// One release, shown in the current language when translations exist
export function ReleaseCard({ r, current }) {
  const lang = currentLang();
  const title = (lang !== 'en' && r.titles?.[lang]) || r.title;
  const groups = {};
  for (const it of r.items) (groups[it.type] ||= []).push(it);
  return <article className={`release ${current ? 'current' : ''}`}>
    <header><span className="rel-ver">{r.label}</span>{current && <Badge s="active">{t('current')}</Badge>}{r.status === 'draft' && <Badge s="draft" />}
      <h3>{title}</h3><small className="muted">{r.released_at ? when(r.released_at) : t('not released yet')}</small></header>
    {Object.entries(groups).map(([type, items]) => <div key={type} className="rel-group"><h4>{TYPE_ICON[type]} {t(TYPE_LABEL[type] || type)}</h4>
      <ul>{items.map((it, i) => <li key={i}><span className="rel-area">{t(it.area)}</span> {(lang !== 'en' && it[`text_${lang}`]) || it.text}</li>)}</ul></div>)}
  </article>;
}

const blank = (type = 'new') => ({ type, area: '', text: '', text_hi: '', text_hinglish: '' });

function Updates({ ctx }) {
  const st = useLoad(() => api('/api/admin/releases'), [], { live: ['version'] });
  const canEdit = ['super', 'content', null, undefined].includes(ctx.user.admin_role);
  const [items, setItems] = useState([blank(), blank('improved')]);
  const [tr, setTr] = useState(false);
  const f = useForm({ version: '', title: '', title_hi: '', title_hinglish: '', status: 'draft' });
  const setItem = (i, k, val) => setItems((l) => l.map((x, j) => (j === i ? { ...x, [k]: val } : x)));
  const markSeen = (ver) => { try { localStorage.setItem('wl_seen_' + ctx.user.id, ver); } catch { /* ignore */ } };
  return <Loader state={st}>{({ releases, current }) => {
    const latest = releases[0]?.version || current.version;
    const ver = f.v.version || nextVersion(latest);
    return <>
      <Grid cols={3}>
        <Kpi icon="🚀" label={t('Current version')} value={current.label} sub={(currentLang() !== 'en' && current.titles?.[currentLang()]) || current.title} />
        <Kpi label={t('Releases')} value={releases.filter((r) => r.status === 'published').length} sub={t('{n} draft(s)', { n: releases.filter((r) => r.status === 'draft').length })} />
        <Kpi label={t('Shown on')} value={<span className="kpi-text">{t('"What\'s new" panel & every app panel')}</span>} sub={t('Users see "What\'s new" once after each update')} />
      </Grid>
      {canEdit && <Card title={t('Write release notes')} right={<span className="muted small">{t('Versions go up by 0.01: WAI v.1.00 → v.1.01 → v.1.02')}</span>}>
        <form className="form" onSubmit={(e) => f.submit(e, async (v) => {
          const list = items.map((x) => ({ ...x, area: x.area.trim() || 'General', text: x.text.trim() })).filter((x) => x.text)
            .map((x) => Object.fromEntries(Object.entries(x).filter(([, val]) => val)));
          const body = { version: ver, title: v.title, status: v.status, items: list };
          if (v.title_hi) body.title_hi = v.title_hi; if (v.title_hinglish) body.title_hinglish = v.title_hinglish;
          await api('/api/admin/releases', { method: 'POST', body });
          if (v.status === 'published') markSeen(ver);
          f.setV({ version: '', title: '', title_hi: '', title_hinglish: '', status: 'draft' }); setItems([blank(), blank('improved')]); st.reload();
          return v.status === 'published' ? t('WAI v.{v} published — everyone has been notified', { v: ver }) : t('Draft saved');
        })}>
          <Grid cols={2}><Field label={t('Version (WAI v.…)')}><input required pattern="\d+\.\d{2}" value={ver} onChange={(e) => f.setV((x) => ({ ...x, version: e.target.value }))} /></Field>
            <Field label={t('Title')}><input required minLength={3} maxLength={120} placeholder={t('What this update is about')} {...f.bind('title')} /></Field></Grid>
          <label className="check"><input type="checkbox" checked={tr} onChange={(e) => setTr(e.target.checked)} /> <span>{t('Add Hindi and Hinglish text (shown to users who chose those languages)')}</span></label>
          {tr && <Grid cols={2}><Field label={t('Title in Hindi')}><input maxLength={120} {...f.bind('title_hi')} /></Field><Field label={t('Title in Hinglish')}><input maxLength={120} {...f.bind('title_hinglish')} /></Field></Grid>}
          <div className="rel-items">{items.map((it, i) => <div key={i} className="rel-item-row">
            <select value={it.type} onChange={(e) => setItem(i, 'type', e.target.value)} aria-label={t('Type')}>{Object.keys(TYPE_LABEL).map((k) => <option key={k} value={k}>{t(TYPE_LABEL[k])}</option>)}</select>
            <input placeholder={t('Area')} maxLength={40} value={it.area} onChange={(e) => setItem(i, 'area', e.target.value)} />
            <input placeholder={t('What changed')} maxLength={300} value={it.text} onChange={(e) => setItem(i, 'text', e.target.value)} />
            <Btn size="sm" kind="danger" onClick={() => setItems((l) => l.filter((_, j) => j !== i))} aria-label={t('Remove')}>✕</Btn>
            {tr && <><input className="span-tr" placeholder={t('In Hindi')} maxLength={300} value={it.text_hi} onChange={(e) => setItem(i, 'text_hi', e.target.value)} />
              <input className="span-tr" placeholder={t('In Hinglish')} maxLength={300} value={it.text_hinglish} onChange={(e) => setItem(i, 'text_hinglish', e.target.value)} /></>}
          </div>)}</div>
          <div><Btn size="sm" onClick={() => setItems((l) => [...l, blank()])}>＋ {t('Add change')}</Btn></div>
          <Field label={t('Status')}><select {...f.bind('status')}><option value="draft">{t('Save as draft')}</option><option value="published">{t('Publish now (everyone is notified)')}</option></select></Field>
          <FormMsg msg={f.msg} /><Btn kind="primary" type="submit" busy={f.busy}>{t('Save release')}</Btn>
        </form>
      </Card>}
      <Card title={t('Version history')}>
        {releases.length ? <div className="rel-list">{releases.map((r) => <div key={r.id}><ReleaseCard r={r} current={r.version === current.version} />
          {canEdit && r.status === 'draft' && <div className="actions">
            <Btn size="sm" kind="primary" onClick={async () => { if (await act(() => api(`/api/admin/releases/${r.id}`, { method: 'PATCH', body: { status: 'published' } }), t('Release published — everyone has been notified'))) { markSeen(r.version); st.reload(); } }}>{t('Publish {v}', { v: r.label })}</Btn>
            <TrashBtn kind="release" id={r.id} onDone={st.reload} label={t('Delete draft')} /></div>}</div>)}</div>
          : <Empty title={t('No releases yet')} />}
      </Card>
    </>;
  }}</Loader>;
}
export default Updates;
