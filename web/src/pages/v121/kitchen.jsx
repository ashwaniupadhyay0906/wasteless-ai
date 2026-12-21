// v1.21: Today's kitchen — real tasks (staff, time, priority), quality checklist, prep status per item, prep timeline,
// kitchen notes, day summary and menu item photos. Everything comes from /api/kitchen/day; nothing is filled in for the kitchen.
import { useState } from 'react';
import { Ic } from '../../ui/icons.jsx';
import { api } from '../../lib/api.js';
import { t, fmt, when } from '../../lib/i18n.js';
import { Card, Badge, Btn, Field, act, ask, toast, confirmAsk } from '../../ui/kit.jsx';

const PRI = { high: 'High', medium: 'Medium', low: 'Low' };
export const PREP = { planned: 'Planned', preparing: 'Preparing', prepared: 'Prepared', served: 'Served' };
const PREP_TONE = { planned: 'pending', preparing: 'in_progress', prepared: 'ready', served: 'delivered' };

async function taskForm(day, initial, title) {
  return ask({ title, submit: t('Save'), initial: { title: '', assigned_to: '', due_time: '', priority: 'medium', ...initial },
    render: (v, set) => <>
      <Field label={t('Task')}><input value={v.title} maxLength={140} onChange={(e) => set('title', e.target.value)} placeholder={t('e.g. Clean the fryer')} /></Field>
      <div className="grid g2">
        <Field label={t('Staff')}><select value={v.assigned_to} onChange={(e) => set('assigned_to', e.target.value)}><option value="">{t('Anyone')}</option>{day.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label={t('Due time')}><input type="time" value={v.due_time} onChange={(e) => set('due_time', e.target.value)} /></Field>
      </div>
      <Field label={t('Priority')}><select value={v.priority} onChange={(e) => set('priority', e.target.value)}>{Object.entries(PRI).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
    </> });
}
const bodyOf = (d) => ({ title: d.title, assigned_to: d.assigned_to ? +d.assigned_to : null, due_time: d.due_time || '', priority: d.priority });

function TaskRow({ x, day, reload, quality }) {
  const done = x.status === 'done';
  const toggle = () => act(() => api(`/api/kitchen/tasks/${x.id}`, { method: 'PATCH', body: { status: done ? 'pending' : 'done' } })).then(reload);
  const edit = async () => { const d = await taskForm(day, { title: x.title, assigned_to: x.assigned_to || '', due_time: x.due_time || '', priority: x.priority }, t('Edit task')); if (d && await act(() => api(`/api/kitchen/tasks/${x.id}`, { method: 'PATCH', body: bodyOf(d) }))) reload(); };
  const del = async () => { if (await confirmAsk(t('Remove this task?'), x.title, t('Remove'))) { await act(() => api(`/api/kitchen/tasks/${x.id}`, { method: 'DELETE' })); reload(); } };
  return <li className={`kt-row ${done ? 'done' : ''}`}>
    <button type="button" className="kt-check" aria-pressed={done} aria-label={done ? t('Mark not done') : t('Mark done')} onClick={toggle}><Ic i={done ? '✅' : '⬜'} size={18} /></button>
    <div className="kt-main"><span className="kt-title">{x.title}</span>
      <small className="muted">{[x.due_time, x.staff_name || (quality ? '' : t('Anyone')), done && x.done_by_name ? t('done by {n}', { n: x.done_by_name }) : ''].filter(Boolean).join(' · ')}</small></div>
    {!quality && <span className={`kt-pri p-${x.priority}`}>{t(PRI[x.priority])}</span>}
    <span className="kt-act"><button type="button" className="icon-btn" title={t('Edit')} onClick={edit}><Ic i="✎" size={15} /></button><button type="button" className="icon-btn" title={t('Remove')} onClick={del}><Ic i="✕" size={15} /></button></span>
  </li>;
}

// auto: [[label, ok]] ticks worked out from today's records (kept below the team's own tasks)
export function KitchenTasks({ day, reload, auto }) {
  const add = async () => { const d = await taskForm(day, {}, t('Add a kitchen task')); if (d && await act(() => api('/api/kitchen/tasks', { method: 'POST', body: { ...bodyOf(d), date: day.date } }))) reload(); };
  const s = day.summary;
  return <Card icon="☑" title={t('Kitchen tasks')} sub={t('today')} right={<><span className="pill-ok">{t('{a} of {b} completed', { a: s.tasks_done, b: s.tasks_total })}</span> <Btn size="sm" kind="primary" onClick={add}>+ {t('Add')}</Btn></>}>
    {day.tasks.length ? <ul className="kt-list">{day.tasks.map((x) => <TaskRow key={x.id} x={x} day={day} reload={reload} />)}</ul>
      : <p className="muted small">{t('No tasks for today yet. Add one and give it to someone in your team.')}</p>}
    {auto?.length > 0 && <><div className="kt-sep">{t('From today\'s records')}</div>
      <ul className="task-list">{auto.map(([l, ok]) => <li key={l} className={ok ? 'done' : ''}><Ic i={ok ? '✅' : '⏳'} size={18} /><span>{l}</span></li>)}</ul></>}
  </Card>;
}

export function QualityChecklist({ day, reload }) {
  const add = async () => {
    const d = await ask({ title: t('Add a quality check'), submit: t('Add'), initial: { title: '', due_time: '' }, render: (v, set) => <>
      <Field label={t('Check')}><input value={v.title} maxLength={140} onChange={(e) => set('title', e.target.value)} placeholder={t('e.g. Cold room below 5 °C')} /></Field>
      <Field label={t('Due time')}><input type="time" value={v.due_time} onChange={(e) => set('due_time', e.target.value)} /></Field></> });
    if (d && await act(() => api('/api/kitchen/tasks', { method: 'POST', body: { title: d.title, due_time: d.due_time || undefined, kind: 'quality', date: day.date } }))) reload();
  };
  const copy = async () => { const r = await act(() => api('/api/kitchen/quality/copy', { method: 'POST', body: { date: day.date } })); if (r) { toast(t('{n} checks copied from {d}', { n: r.copied, d: r.from })); reload(); } };
  const s = day.summary, pctDone = s.quality_total ? Math.round((s.quality_done / s.quality_total) * 100) : 0;
  return <Card icon="🛡" title={t('Quality checklist')} sub={s.quality_total ? t('{a} of {b} checked', { a: s.quality_done, b: s.quality_total }) : t('today')} right={<Btn size="sm" onClick={add}>+ {t('Add')}</Btn>}>
    {day.quality.length ? <><div className="kt-progress" role="progressbar" aria-valuenow={pctDone} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pctDone}%` }} /></div>
      <ul className="kt-list">{day.quality.map((x) => <TaskRow key={x.id} x={x} day={day} reload={reload} quality />)}</ul></>
      : <div className="muted small"><p>{t('Hygiene and temperature checks for the day. Add them once — after that you can copy them each day.')}</p><Btn size="sm" onClick={copy}>⟳ {t('Copy from the last checklist')}</Btn></div>}
  </Card>;
}

export function PrepSelect({ row, date, reload }) {
  const [busy, setBusy] = useState(false);
  return <select className={`prep-sel ps-${row.status}`} value={row.status} disabled={busy} aria-label={t('Preparation status')}
    onChange={async (e) => { setBusy(true); await act(() => api('/api/kitchen/prep', { method: 'POST', body: { item_id: row.item_id, date, status: e.target.value } })); setBusy(false); reload(); }}>
    {Object.entries(PREP).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
  </select>;
}

export function PrepTimeline({ day }) {
  const cols = Object.keys(PREP);
  const by = Object.fromEntries(cols.map((k) => [k, day.prep.filter((p) => p.status === k)]));
  const total = day.prep.length || 1;
  return <Card icon="⏱" title={t('Prep timeline')} sub={t('{a} of {b} items ready', { a: day.summary.prepared, b: day.summary.prep_total })}>
    <div className="pt-bar">{cols.map((k) => by[k].length ? <i key={k} className={`ps-${k}`} style={{ width: `${(by[k].length / total) * 100}%` }} title={`${t(PREP[k])}: ${by[k].length}`} /> : null)}</div>
    <div className="pt-cols">{cols.map((k) => <div key={k} className="pt-col"><div className="pt-h"><Badge s={PREP_TONE[k]}>{t(PREP[k])}</Badge><b>{by[k].length}</b></div>
      {by[k].slice(0, 6).map((p) => <div key={p.item_id} className="pt-item">{p.name}{p.updated_at && k !== 'planned' ? <small className="muted"> · {when(p.updated_at)}</small> : null}</div>)}
      {by[k].length > 6 && <small className="muted">+{by[k].length - 6}</small>}</div>)}</div>
  </Card>;
}

export function KitchenNotes({ day, reload }) {
  const [text, setText] = useState('');
  const save = async (e) => { e.preventDefault(); if (text.trim().length < 2) return; if (await act(() => api('/api/kitchen/notes', { method: 'POST', body: { body: text.trim(), date: day.date } }))) { setText(''); reload(); } };
  return <Card icon="📝" title={t('Kitchen notes')} sub={t('for the team, today')}>
    <form className="kn-form" onSubmit={save}><input value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder={t('Write a note for the team…')} aria-label={t('Note')} /><Btn kind="primary" size="sm" type="submit">{t('Add')}</Btn></form>
    {day.notes.length ? <ul className="kn-list">{day.notes.map((n) => <li key={n.id}><div>{n.body}</div><small className="muted">{n.author || '—'} · {when(n.created_at)}</small>
      <button type="button" className="icon-btn" title={t('Remove')} onClick={async () => { await act(() => api(`/api/kitchen/notes/${n.id}`, { method: 'DELETE' })); reload(); }}><Ic i="✕" size={14} /></button></li>)}</ul>
      : <p className="muted small">{t('No notes yet.')}</p>}
  </Card>;
}

export function DaySummary({ day }) {
  const s = day.summary, l = s.log;
  const rows = [['🍲', t('Prepared'), fmt(l.prepared)], ['🛒', t('Sold / served'), fmt(l.sold)], ['🗑', t('Wasted'), fmt(l.wasted)], ['🍱', t('Listed for NGOs'), t('{n} listings', { n: s.listed.n })],
    ['☑', t('Tasks done'), `${s.tasks_done}/${s.tasks_total}`], ['🛡', t('Quality checks'), `${s.quality_done}/${s.quality_total}`]];
  return <Card icon="📋" title={t('Daily summary')} sub={t('from today\'s records')}>
    <div className="ds-grid">{rows.map(([i, k, v]) => <div key={k} className="ds-cell"><Ic i={i} size={17} /><span className="muted small">{k}</span><b>{v}</b></div>)}</div>
    {l.items === 0 && <p className="muted small">{t('Nothing logged for today yet.')}</p>}
  </Card>;
}

// small private photo of a menu item (served only to the item's own organisation)
export function ItemThumb({ item, size = 38 }) {
  const id = item.item_id ?? item.id;
  if (!item.photo_media_id) return <span className="it-thumb none" style={{ width: size, height: size }}><Ic i="🍽" size={16} /></span>;
  return <img className="it-thumb" src={`/api/items/${id}/photo?m=${item.photo_media_id}`} alt="" width={size} height={size} loading="lazy" />;
}
export function ItemPhotoBtn({ item, onDone }) {
  const pick = (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if (f.size > 3 * 1048576) { toast(t('File is larger than 3 MB')); return; }
    const rd = new FileReader();
    rd.onload = async () => { if (await act(() => api(`/api/items/${item.id}/photo`, { method: 'POST', body: { filename: f.name, data: rd.result } }), t('Photo saved'))) onDone(); };
    rd.readAsDataURL(f);
  };
  return <span className="actions"><label className="btn btn-ghost btn-sm" title={t('Add a photo')}><Ic i="📷" size={15} /><input type="file" hidden accept=".png,.jpg,.jpeg,.webp" onChange={pick} /></label>
    {item.photo_media_id ? <Btn size="sm" title={t('Remove photo')} onClick={async () => { if (await act(() => api(`/api/items/${item.id}/photo`, { method: 'POST', body: { remove: true } }))) onDone(); }}>✕</Btn> : null}</span>;
}
