// Website content manager (CMS) — every landing-page section, in English, Hindi and Hinglish
import { useState, useEffect } from 'react';
import { api, fileToB64 } from '../../lib/api.js';
import { t, fmt, when } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Btn, Field, FormMsg, Modal, Tabs, Empty, act, toast, Toolbar, Badge, confirmAsk } from '../../ui/kit.jsx';
import { TrashBtn } from '../../ui/trash.jsx';

const ASSETS = ['slide-chef', 'slide-01', 'slide-02', 'slide-03', 'slide-05', 'slide-06', 'slide-07', 'slide-09', 'slide-10', 'slide-12', 'slide-13', 'how-it-works-01', 'how-it-works-02', 'how-it-works-03'].map((n) => `assets/${n}.webp`);
const PANEL_KEYS = { '': '— none —', how: 'How it works', impact: 'Impact', orgs: 'For organisations', stories: 'Stories', about: 'About', faq: 'FAQ', contact: 'Contact', live: 'Live map', tryai: 'Try the AI', safety: 'Food safety', updates: "What's new" };
const LANG_TABS = [['en', 'English'], ['hi', 'हिन्दी'], ['hinglish', 'Hinglish']];

const T = (label) => ({ t: 'text', label });
const TA = (label) => ({ t: 'textarea', label });
const IMG = { t: 'image', label: 'Image' };
const STR = (label, area) => ({ t: 'strings', label, area });
const LINK = (label) => ({ t: 'link', label });
const ICON = { t: 'icon', label: 'Icon (one symbol or emoji)' };
export const SCHEMA = {
  hero: { title: 'Hero section', fields: { badge: T('Badge text'), line1: T('Headline line 1'), line2: T('Headline line 2'), accent: T('Highlighted line'), lead: TA('Description'),
    cta_primary: T('Main button'), cta_primary_link: LINK('Main button opens'), cta_secondary: T('Second button'), cta_secondary_link: LINK('Second button opens'),
    slide_seconds: { t: 'number', label: 'Seconds per slide', min: 2, max: 30 }, show_forecast_card: { t: 'bool', label: 'Show live forecast card' }, show_stats: { t: 'bool', label: 'Show the live numbers bar' } } },
  flow: { title: '4-step strip under the hero', list: { title: T('Title'), text: T('Text') } },
  how: { title: 'How it works panel', fields: { title: T('Panel title'), lead: TA('Intro'), steps: { t: 'list', label: 'Steps', of: { image: IMG, title: T('Title'), text: TA('Text') } }, note: TA('Note box') } },
  orgs: { title: 'For organisations panel', fields: { title: T('Panel title'),
    provider: { t: 'group', label: 'Food providers card', of: { image: IMG, title: T('Title'), text: T('Text'), points: STR('Points') } },
    partner: { t: 'group', label: 'NGOs card', of: { image: IMG, title: T('Title'), text: T('Text'), points: STR('Points') } }, note: TA('Note') } },
  features: { title: 'Features section', fields: { eyebrow: T('Small heading'), title: T('Title'), lead: TA('Description'),
    cards: { t: 'list', label: 'Feature cards', of: { icon: ICON, title: T('Title'), text: TA('Text') } } } },
  insights: { title: 'AI forecasting section', fields: { eyebrow: T('Small heading'), title: T('Title'), accent: T('Highlighted line'), lead: TA('Description'), note: TA('Note under the chart') } },
  cta: { title: 'Join the network (call to action)', fields: { eyebrow: T('Small heading'), title: T('Title'), text: TA('Text'), button: T('Button'), link: LINK('Button opens') } },
  impact: { title: 'Impact panel', fields: { title: T('Panel title'), image: IMG, points: STR('What we measure') } },
  stories: { title: 'Stories panel', fields: { title: T('Panel title'), image: IMG } },
  about: { title: 'About panel', fields: { title: T('Panel title'), text: TA('About text'),
    values: { t: 'list', label: 'Value cards', of: { icon: ICON, title: T('Title'), text: TA('Text') } } } },
  contact: { title: 'Contact panel', fields: { title: T('Panel title'), lead: TA('Intro'), email: T('Email'), phone: T('Phone'), address: T('Address') } },
  footer: { title: 'Footer', fields: { tagline: T('Tagline under the logo') } },
  nav: { title: 'Menu items', noLang: true, fields: Object.fromEntries(['how', 'impact', 'live', 'tryai', 'orgs', 'stories', 'about', 'faq', 'contact'].map((k) => [k, { t: 'bool', label: `Show "${PANEL_KEYS[k]}"` }])) },
  announcement: { title: 'Announcement bar', fields: { enabled: { t: 'bool', label: 'Show the bar' }, text: T('Message'), link_panel: { t: 'select', label: '"Read more" opens', options: PANEL_KEYS } } },
  maintenance: { title: 'Maintenance mode', fields: { enabled: { t: 'bool', label: 'Turn on maintenance mode (visitors see a notice; login still works)' }, message: TA('Message') } },
  seo: { title: 'SEO', fields: { title: T('Browser / Google title'), description: TA('Search description') } },
  page_privacy: { title: 'Privacy policy page', fields: { title: T('Title'), body: STR('Paragraphs', true) } },
  page_terms: { title: 'Terms of use page', fields: { title: T('Title'), body: STR('Paragraphs', true) } },
  page_food_safety: { title: 'Food safety page', fields: { title: T('Title'), body: STR('Paragraphs', true) } },
  help: { title: 'Help center articles (also used by the assistant)', list: { q: T('Question'), a: TA('Answer') } },
};
const imgSrc = (p) => (/^(assets|uploads)\//.test(p || '') ? '/' + p : '');

/* -------- image picker -------- */
function ImagePicker({ media, onPick, onClose, onUploaded }) {
  const items = [...media.map((m) => ({ path: m.path, label: m.filename })), ...ASSETS.map((a) => ({ path: a, label: a.split('/')[1] }))];
  const [sel, setSel] = useState(items[0]?.path);
  const [busy, setBusy] = useState(false);
  async function upload(file) {
    setBusy(true);
    try { const m = await api('/api/media', { method: 'POST', body: { filename: file.name, data: await fileToB64(file), purpose: 'site' } }); onUploaded({ path: m.path, filename: file.name, id: m.id }); setSel(m.path); toast(t('Image uploaded')); }
    catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  }
  return <Modal wide title={t('Choose an image')} onClose={onClose} footer={<><Btn onClick={onClose}>{t('Cancel')}</Btn><Btn kind="primary" onClick={() => onPick(sel)}>{t('Use selected')}</Btn></>}>
    <Field label={t('Upload new (PNG, JPG or WEBP, up to 3 MB)')}><input type="file" accept=".png,.jpg,.jpeg,.webp" disabled={busy} onChange={(e) => e.target.files[0] && upload(e.target.files[0])} /></Field>
    <div className="media-grid">{items.map((m) => <button type="button" key={m.path} className={m.path === sel ? 'on' : ''} onClick={() => setSel(m.path)}><img src={imgSrc(m.path)} alt="" loading="lazy" /><small>{m.label}</small></button>)}</div>
  </Modal>;
}

/* -------- button link: a section on the page, a page, a sign-up form, or an https address -------- */
const LINK_PRESETS = { signup: 'Join / register form', login: 'Login form', '/donate': 'Donate food page', '#how': 'Section: How it works', '#features': 'Section: Features',
  '#insights': 'Section: AI forecasting', '#impact': 'Section: Impact', '#live': 'Section: Live map', '#tryai': 'Section: Try the AI', '#orgs': 'Section: Join as kitchen or NGO',
  '#stories': 'Section: Stories', '#about': 'Section: About', '#faq': 'Section: FAQ', '#contact': 'Section: Contact', '/transparency': 'Transparency report', '/verify': 'Verify a record' };
function LinkField({ label, value, onChange }) {
  const custom = value && !(value in LINK_PRESETS);
  const [own, setOwn] = useState(custom);
  return <Field label={t(label)}><div className="link-field">
    <select value={own ? '__own' : value} onChange={(e) => { if (e.target.value === '__own') { setOwn(true); onChange(''); } else { setOwn(false); onChange(e.target.value); } }}>
      {Object.entries(LINK_PRESETS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}<option value="__own">{t('Other address (https://…)')}</option></select>
    {own && <input value={value} placeholder="https://… or /page" maxLength={300} onChange={(e) => onChange(e.target.value.trim())} />}</div></Field>;
}

/* -------- recursive field editor -------- */
function FieldEditor({ f, value, onChange, pick }) {
  switch (f.t) {
    case 'text': return <Field label={t(f.label)}><input value={value ?? ''} maxLength={300} onChange={(e) => onChange(e.target.value)} /></Field>;
    case 'textarea': return <Field label={t(f.label)}><textarea rows={3} maxLength={2000} value={value ?? ''} onChange={(e) => onChange(e.target.value)} /></Field>;
    case 'number': return <Field label={t(f.label)}><input type="number" min={f.min} max={f.max} value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))} /></Field>;
    case 'icon': return <Field label={t(f.label)}><input value={value ?? ''} maxLength={4} className="icon-input" onChange={(e) => onChange(e.target.value)} /></Field>;
    case 'link': return <LinkField label={f.label} value={value ?? ''} onChange={onChange} />;
    case 'bool': return <label className="check"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> <span>{t(f.label)}</span></label>;
    case 'select': return <Field label={t(f.label)}><select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>{Object.entries(f.options).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>;
    case 'image': return <div className="field"><span>{t(f.label)}</span><div className="toolbar">{value ? <img className="cms-thumb" src={imgSrc(value)} alt="" /> : null}<Btn size="sm" onClick={() => pick(onChange)}>{t('Choose image')}</Btn></div></div>;
    case 'strings': { const arr = value || []; return <div className="list-editor"><span className="lbl">{t(f.label)}</span>
      {arr.map((s, i) => <div key={i} className="row-item">{f.area ? <textarea rows={2} maxLength={1000} value={s} onChange={(e) => onChange(arr.map((x, j) => (j === i ? e.target.value : x)))} />
        : <input value={s} maxLength={300} onChange={(e) => onChange(arr.map((x, j) => (j === i ? e.target.value : x)))} />}
        <Btn size="sm" kind="danger" aria-label={t('Remove')} onClick={() => onChange(arr.filter((_, j) => j !== i))}>✕</Btn></div>)}
      <div><Btn size="sm" onClick={() => onChange([...arr, ''])}>＋ {t('Add')}</Btn></div></div>; }
    case 'list': { const arr = value || []; return <div className="list-editor"><span className="lbl">{t(f.label)}</span>
      {arr.map((it, i) => <div key={i} className="row-item boxed"><div className="stack">{Object.entries(f.of).map(([k, sf]) => <FieldEditor key={k} f={sf} value={it?.[k]} pick={pick} onChange={(nv) => onChange(arr.map((x, j) => (j === i ? { ...x, [k]: nv } : x)))} />)}</div>
        <Btn size="sm" kind="danger" aria-label={t('Remove')} onClick={() => onChange(arr.filter((_, j) => j !== i))}>✕</Btn></div>)}
      <div><Btn size="sm" onClick={() => onChange([...arr, {}])}>＋ {t('Add')}</Btn></div></div>; }
    case 'group': return <fieldset className="boxed stack"><legend className="muted small">{t(f.label)}</legend>{Object.entries(f.of).map(([k, sf]) => <FieldEditor key={k} f={sf} value={value?.[k]} pick={pick} onChange={(nv) => onChange({ ...(value || {}), [k]: nv })} />)}</fieldset>;
    default: return null;
  }
}

// v1.07: every section is saved as a draft first, can be previewed on the real website, then published.
// Earlier published versions can be brought back from History.
function SectionEditor({ k, data, lang, reload, pick }) {
  const sc = SCHEMA[k];
  const draft = data.drafts?.[k];
  const start = () => structuredClone(draft?.value ?? data.content[k] ?? data.english[k] ?? (sc.list ? [] : {}));
  const [value, setValue] = useState(start);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  const [hist, setHist] = useState(null);
  useEffect(() => { setValue(start()); setMsg(null); }, [k, lang, data]); // eslint-disable-line react-hooks/exhaustive-deps
  const untranslated = lang !== 'en' && data.content[k] === null && !draft;
  const body = (extra) => ({ ...(lang !== 'en' ? { lang } : {}), ...extra });
  const clean = () => (sc.list ? value.filter((x) => x && Object.values(x).some((y) => y)) : value);
  async function run(kind, fn, okText) {
    setBusy(kind); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: okText }); reload(); } catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy('');
  }
  const saveDraft = () => run('draft', () => api(`/api/admin/cms/${k}`, { method: 'PATCH', body: body({ value: clean(), draft: true }) }), t('Draft saved. The website has not changed yet.'));
  const publish = () => run('pub', async () => {
    await api(`/api/admin/cms/${k}`, { method: 'PATCH', body: body({ value: clean(), draft: true }) });
    await api(`/api/admin/cms/${k}/publish`, { method: 'POST', body: body() });
  }, t('Published. The website is updated.'));
  const discard = async () => { if (await confirmAsk(t('Throw away the unpublished changes of this section?'))) run('discard', () => api(`/api/admin/cms/${k}/discard`, { method: 'POST', body: body() }), t('Draft discarded')); };
  async function reset() {
    if (await confirmAsk(t('Publish the built-in default text for this section? The current version stays in History.'))) run('reset', () => api(`/api/admin/cms/${k}/reset`, { method: 'POST', body: body() }), t('Default restored'));
  }
  async function openHistory() { try { setHist((await api(`/api/admin/cms/${k}/revisions${lang !== 'en' ? `?lang=${lang}` : ''}`)).revisions); } catch (e) { toast(e.message, 'err'); } }
  const restore = (id) => run('restore', async () => { await api(`/api/admin/cms/${k}/restore`, { method: 'POST', body: body({ revision_id: id }) }); setHist(null); }, t('That version is back as a draft. Check it, then publish.'));
  return <form className="card form" onSubmit={(e) => { e.preventDefault(); publish(); }}>
    <div className="cms-head"><h2>{t(sc.title)}</h2>{draft ? <Badge s="pending">{t('Draft, not published')}</Badge> : <Badge s="published">{t('Published')}</Badge>}</div>
    {draft && <p className="muted small">{t('Draft saved {d}. Visitors still see the published version.', { d: when(draft.updated_at) })}</p>}
    {lang !== 'en' && sc.noLang && <p className="muted small">{t('This section has no text — it is the same in every language.')}</p>}
    {untranslated && !sc.noLang && <div className="alert medium"><span className="ai">🌐</span><div>{t('Not translated yet — visitors see the English text. The English copy is filled in below for you to translate.')}</div></div>}
    {sc.list ? <FieldEditor f={{ t: 'list', label: 'Items', of: sc.list }} value={value} pick={pick} onChange={setValue} />
      : Object.entries(sc.fields).map(([fk, f]) => <FieldEditor key={fk} f={f} value={value?.[fk]} pick={pick} onChange={(nv) => setValue((x) => ({ ...(x || {}), [fk]: nv }))} />)}
    <FormMsg msg={msg} />
    <Toolbar>
      <Btn kind="primary" type="submit" busy={busy === 'pub'}>{t('Publish')}</Btn>
      <Btn onClick={saveDraft} busy={busy === 'draft'}>{t('Save draft')}</Btn>
      <a className="btn btn-ghost" href={`/?preview=1${lang !== 'en' ? `&lang=${lang}` : ''}`} target="_blank" rel="noopener noreferrer">{t('Preview draft')} ↗</a>
      {draft && <Btn onClick={discard} busy={busy === 'discard'}>{t('Discard draft')}</Btn>}
      <span className="grow" />
      <Btn onClick={openHistory}>{t('History')}</Btn>
      <Btn onClick={reset} busy={busy === 'reset'}>{lang === 'en' ? t('Restore default') : t('Restore default translation')}</Btn>
    </Toolbar>
    {hist && <Modal title={t('Published versions')} onClose={() => setHist(null)} footer={<Btn onClick={() => setHist(null)}>{t('Close')}</Btn>}>
      {hist.length ? <ul className="rev-list">{hist.map((r, i) => <li key={r.id}><div><b>{r.published_at.startsWith('1970') ? t('Before the first change') : when(r.published_at)}</b>
        <small className="muted">{i === 0 ? t('Live now') : r.published_by || (r.is_default ? t('Built-in default') : t('Earlier version'))}</small></div>
        {i > 0 && <Btn size="sm" onClick={() => restore(r.id)}>{t('Bring back as draft')}</Btn>}</li>)}</ul>
        : <p className="muted">{t('No published versions yet. History starts with the next publish.')}</p>}
    </Modal>}
  </form>;
}

/* -------- v1.07: landing page sections — show / hide, order, background and alignment -------- */
const SECTION_INFO = {
  hero: ['Hero (slideshow, headline, live numbers)', 'hero'], how: ['How it works (route map and steps)', 'how'], features: ['Features', 'features'],
  insights: ['AI forecasting', 'insights'], impact: ['Impact (live numbers)', 'impact'], live: ['Live map', null], tryai: ['Try the AI', null],
  orgs: ['Join as kitchen or NGO', 'orgs'], stories: ['Stories', 'stories'], about: ['About', 'about'], faq: ['FAQ', 'faqs'], contact: ['Contact', 'contact'], cta: ['Join the network (call to action)', 'cta'],
};
const BG = { auto: 'Automatic', plain: 'Plain', alt: 'Tinted', glow: 'Glow' };
function LayoutEditor({ data, reload, open }) {
  const draft = data.drafts?.layout;
  const start = () => structuredClone(draft?.value ?? data.content.layout);
  const [lay, setLay] = useState(start);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => { setLay(start()); setMsg(null); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k, patch) => setLay((l) => ({ ...l, sections: { ...l.sections, [k]: { ...l.sections[k], ...patch } } }));
  const move = (i, d) => setLay((l) => { const o = [...l.order]; [o[i], o[i + d]] = [o[i + d], o[i]]; return { ...l, order: o }; });
  async function run(kind, fn, okText) { setBusy(kind); setMsg(null); try { await fn(); setMsg({ ok: true, text: okText }); reload(); } catch (e) { setMsg({ ok: false, text: e.message }); } setBusy(''); }
  const saveDraft = () => run('draft', () => api('/api/admin/cms/layout', { method: 'PATCH', body: { value: lay, draft: true } }), t('Draft saved. The website has not changed yet.'));
  const publish = () => run('pub', async () => { await api('/api/admin/cms/layout', { method: 'PATCH', body: { value: lay, draft: true } }); await api('/api/admin/cms/layout/publish', { method: 'POST', body: {} }); }, t('Published. The website is updated.'));
  const hasDraft = (key) => key && data.draft_keys.some((d) => d === key || d.startsWith(key + ':'));
  return <div className="card form">
    <div className="cms-head"><h2>{t('Sections & order')}</h2>{draft ? <Badge s="pending">{t('Draft, not published')}</Badge> : <Badge s="published">{t('Published')}</Badge>}</div>
    <p className="muted small">{t('Turn sections on or off, change their order with ↑ ↓, and choose a background. The hero always stays at the top. Hidden sections also leave the menu.')}</p>
    <ol className="sec-list">{lay.order.map((k, i) => { const sct = lay.sections[k]; const [name, edit] = SECTION_INFO[k]; return <li key={k} className={sct.enabled ? '' : 'off'}>
      <span className="sec-no">{i + 1}</span>
      <div className="sec-name"><b>{t(name)}</b>
        <small>{sct.enabled ? <Badge s="active">{t('Shown')}</Badge> : <Badge s="optional">{t('Hidden')}</Badge>}{hasDraft(edit) && <Badge s="pending">{t('Draft')}</Badge>}</small></div>
      <label className="check small"><input type="checkbox" checked={sct.enabled} disabled={k === 'hero'} onChange={(e) => set(k, { enabled: e.target.checked })} /> <span>{t('Show')}</span></label>
      <select aria-label={t('Background')} value={sct.background} onChange={(e) => set(k, { background: e.target.value })}>{Object.entries(BG).map(([b, l]) => <option key={b} value={b}>{t(l)}</option>)}</select>
      <select aria-label={t('Text alignment')} value={sct.align} onChange={(e) => set(k, { align: e.target.value })}><option value="left">{t('Left')}</option><option value="center">{t('Centre')}</option></select>
      <span className="sec-move">{k === 'hero' ? <small className="muted">{t('Always first')}</small> : <><Btn size="sm" disabled={i <= 1} onClick={() => move(i, -1)} aria-label={t('Move up')}>↑</Btn><Btn size="sm" disabled={i === lay.order.length - 1} onClick={() => move(i, 1)} aria-label={t('Move down')}>↓</Btn></>}</span>
      <span className="sec-edit">{edit ? <Btn size="sm" onClick={() => open(edit)}>{t('Edit content')}</Btn> : <small className="muted">{t('Shows live data')}</small>}</span>
    </li>; })}</ol>
    <FormMsg msg={msg} />
    <Toolbar><Btn kind="primary" onClick={publish} busy={busy === 'pub'}>{t('Publish')}</Btn><Btn onClick={saveDraft} busy={busy === 'draft'}>{t('Save draft')}</Btn>
      <a className="btn btn-ghost" href="/?preview=1" target="_blank" rel="noopener noreferrer">{t('Preview draft')} ↗</a></Toolbar>
  </div>;
}


// v1.09: remove text from a slide photo. Drag on the photo to mark text; "Find text" adds suggestions to check.
function TextRemover({ slide, onClose, onDone }) {
  const [boxes, setBoxes] = useState([]);
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const pos = (e, el) => { const r = el.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; return { x: Math.min(1, Math.max(0, (p.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (p.clientY - r.top) / r.height)) }; };
  const down = (e) => { if (e.target.closest('.tr-box button')) return; e.preventDefault(); const p = pos(e, e.currentTarget); setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); setPreview(null); };
  const move = (e) => { if (!draft) return; const p = pos(e, e.currentTarget); setDraft({ ...draft, x1: p.x, y1: p.y }); };
  const up = () => {
    if (!draft) return;
    const b = { x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), w: Math.abs(draft.x1 - draft.x0), h: Math.abs(draft.y1 - draft.y0) };
    if (b.w > 0.01 && b.h > 0.01) setBoxes((l) => [...l, b]);
    setDraft(null);
  };
  const run = async (kind, fn) => { setBusy(kind); setMsg(null); try { await fn(); } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); } };
  const find = () => run('find', async () => {
    const r = await api(`/api/admin/slides/${slide.id}/text-boxes`, { method: 'POST' });
    setBoxes((l) => [...l, ...r.boxes.map(({ x, y, w, h }) => ({ x, y, w, h, auto: true }))]); setPreview(null);
    setMsg({ ok: true, text: r.boxes.length ? t('{n} possible text areas found. Check each box: remove wrong ones (×) and draw any text that was missed.', { n: r.boxes.length }) : t('No text found automatically. Draw boxes over the text by hand.') });
  });
  const clean = (save) => run(save ? 'save' : 'preview', async () => {
    const r = await api(`/api/admin/slides/${slide.id}/remove-text`, { method: 'POST', body: { boxes: boxes.map(({ x, y, w, h }) => ({ x, y, w, h })), save } });
    if (save) { toast(t('Saved. The original photo is kept: use "Restore original" to undo.')); onDone(); } else setPreview(r.preview);
  });
  const rect = (b) => ({ left: b.x * 100 + '%', top: b.y * 100 + '%', width: b.w * 100 + '%', height: b.h * 100 + '%' });
  const d = draft && { x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), w: Math.abs(draft.x1 - draft.x0), h: Math.abs(draft.y1 - draft.y0) };
  return <Modal wide title={t('Remove text from photo')} onClose={onClose} footer={<><Btn onClick={onClose}>{t('Cancel')}</Btn>
    <Btn disabled={!boxes.length} busy={busy === 'preview'} onClick={() => clean(false)}>{t('Preview')}</Btn>
    <Btn kind="primary" disabled={!preview} busy={busy === 'save'} onClick={() => clean(true)}>{t('Save to slide')}</Btn></>}>
    <p className="muted small">{t('Drag on the photo to cover each piece of text with a box, a little larger than the text. Works best for captions and watermarks on plain or blurred backgrounds. Big headlines, buttons or cards drawn into a design will leave smudges: use a photo without them instead.')}</p>
    <div className="toolbar"><Btn size="sm" busy={busy === 'find'} onClick={find}>{t('Find text automatically')}</Btn>
      <Btn size="sm" disabled={!boxes.length} onClick={() => { setBoxes([]); setPreview(null); }}>{t('Clear boxes')}</Btn>
      <span className="muted small">{t('{n} boxes', { n: boxes.length })}</span></div>
    <FormMsg msg={msg} />
    <div className="tr-grid">
      <div className="tr-stage" onMouseDown={down} onMouseMove={move} onMouseUp={up} onMouseLeave={up} onTouchStart={down} onTouchMove={move} onTouchEnd={up}>
        <img src={imgSrc(slide.image)} alt="" draggable={false} />
        {boxes.map((b, i) => <div key={i} className={'tr-box' + (b.auto ? ' auto' : '')} style={rect(b)}><button type="button" aria-label={t('Remove box')} onClick={() => { setBoxes((l) => l.filter((_, j) => j !== i)); setPreview(null); }}>×</button></div>)}
        {d && <div className="tr-box drawing" style={rect(d)} />}
      </div>
      {preview && <div className="tr-stage"><img src={preview} alt={t('Preview')} /><span className="tr-label">{t('Preview')}</span></div>}
    </div>
  </Modal>;
}

function Slides({ data, lang, reload, pick }) {
  const [clean, setClean] = useState(null);
  const capKey = lang === 'en' ? 'caption' : `caption_${lang}`;
  const capOf = (s) => (lang === 'en' ? s.caption : JSON.parse(s.i18n || '{}')[lang] || '');
  const save = (id, body) => act(async () => { await api(`/api/admin/slides/${id}`, { method: 'PATCH', body }); reload(); }, t('Saved'));
  const move = (i, d) => act(async () => { const ids = data.slides.map((s) => s.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; await api('/api/admin/slides/reorder', { method: 'POST', body: { ids } }); reload(); });
  return <Card title={t('Slideshow')} right={<Btn size="sm" kind="primary" onClick={() => pick(async (p) => { if (await act(() => api('/api/admin/slides', { method: 'POST', body: { image: p, caption: '' } }), t('Slide added'))) reload(); })}>＋ {t('Add slide')}</Btn>}>
    <p className="muted small">{t('Slides play in this order in the hero and change every {n} seconds (set it in Hero section). Use ↑ ↓ to reorder. Wide landscape photos (16:9) without text look best.', { n: data.content.hero?.slide_seconds ?? 2 })}{lang !== 'en' ? ' ' + t('You are editing the captions for this language.') : ''}</p>
    {data.slides.length ? data.slides.map((s, i) => <div key={s.id} className="slide-row"><img src={imgSrc(s.image)} alt="" />
      <div className="stack"><input defaultValue={capOf(s)} key={s.id + lang} maxLength={160} placeholder={lang === 'en' ? t('Caption') : s.caption} aria-label={t('Caption')} onBlur={(e) => e.target.value !== capOf(s) && save(s.id, { [capKey]: e.target.value })} />
        {lang === 'en' && <input defaultValue={s.alt || ''} key={'alt' + s.id} maxLength={200} placeholder={t('Describe the photo for screen readers')} aria-label={t('Alt text')} onBlur={(e) => e.target.value !== (s.alt || '') && save(s.id, { alt: e.target.value })} />}
        <div className="toolbar"><label className="check small"><input type="checkbox" checked={!!s.active} onChange={(e) => save(s.id, { active: e.target.checked })} /> <span>{t('Show on website')}</span></label>
          <label className="small muted">{t('Keep visible on phones')} <select value={s.focus || 'center'} onChange={(e) => save(s.id, { focus: e.target.value })}>{[['center', 'Centre'], ['left', 'Left'], ['right', 'Right'], ['top', 'Top'], ['bottom', 'Bottom']].map(([v2, l]) => <option key={v2} value={v2}>{t(l)}</option>)}</select></label></div></div>
      <div className="actions"><Btn size="sm" disabled={!i} onClick={() => move(i, -1)} aria-label={t('Move up')}>↑</Btn><Btn size="sm" disabled={i === data.slides.length - 1} onClick={() => move(i, 1)} aria-label={t('Move down')}>↓</Btn>
        <Btn size="sm" onClick={() => pick((p) => save(s.id, { image: p }))}>{t('Change image')}</Btn>
        <Btn size="sm" onClick={() => setClean(s)}>{t('Remove text')}</Btn>
        {s.original_image && <Btn size="sm" onClick={() => act(async () => { await api(`/api/admin/slides/${s.id}/restore-image`, { method: 'POST' }); reload(); }, t('Original photo restored'))}>{t('Restore original')}</Btn>}
        <TrashBtn kind="slide" id={s.id} onDone={reload} /></div></div>) : <Empty title={t('No slides')} />}
    {clean && <TextRemover slide={clean} onClose={() => setClean(null)} onDone={() => { setClean(null); reload(); }} />}
  </Card>;
}

function Faqs({ data, lang, reload }) {
  const [nq, setNq] = useState({ question: '', answer: '' });
  const of = (f) => (lang === 'en' ? f : JSON.parse(f.i18n || '{}')[lang] || { question: '', answer: '' });
  const save = (id, body) => act(async () => { await api(`/api/admin/faqs/${id}`, { method: 'PATCH', body: { ...body, ...(lang !== 'en' ? { lang } : {}) } }); reload(); }, t('Saved'));
  const move = (i, d) => act(async () => { const ids = data.faqs.map((s) => s.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; await api('/api/admin/faqs/reorder', { method: 'POST', body: { ids } }); reload(); });
  return <>
    {lang === 'en' && <Card title={t('Add a question')}><form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/admin/faqs', { method: 'POST', body: nq }), t('Question added'))) { setNq({ question: '', answer: '' }); reload(); } }}>
      <Field label={t('Question')}><input required minLength={5} maxLength={200} value={nq.question} onChange={(e) => setNq({ ...nq, question: e.target.value })} /></Field>
      <Field label={t('Answer')}><textarea rows={3} required minLength={5} maxLength={1500} value={nq.answer} onChange={(e) => setNq({ ...nq, answer: e.target.value })} /></Field>
      <div><Btn kind="primary" type="submit">{t('Add')}</Btn></div></form></Card>}
    <Card title={t('Questions')}>{data.faqs.length ? data.faqs.map((f, i) => <div key={f.id + lang} className="slide-row faq-row">
      <div className="stack">{lang !== 'en' && <small className="muted">EN: {f.question}</small>}
        <input defaultValue={of(f).question} maxLength={200} aria-label={t('Question')} placeholder={f.question} onBlur={(e) => e.target.value !== of(f).question && e.target.value.length >= 5 && save(f.id, { question: e.target.value })} />
        <textarea defaultValue={of(f).answer} rows={2} maxLength={1500} aria-label={t('Answer')} placeholder={f.answer} onBlur={(e) => e.target.value !== of(f).answer && e.target.value.length >= 5 && save(f.id, { answer: e.target.value })} />
        <label className="check small"><input type="checkbox" checked={!!f.active} onChange={(e) => save(f.id, { active: e.target.checked })} /> <span>{t('Show on website')}</span></label></div>
      <div className="actions"><Btn size="sm" disabled={!i} onClick={() => move(i, -1)}>↑</Btn><Btn size="sm" disabled={i === data.faqs.length - 1} onClick={() => move(i, 1)}>↓</Btn>
        <TrashBtn kind="faq" id={f.id} onDone={reload} /></div></div>) : <Empty title={t('No questions')} />}</Card>
  </>;
}

function Media({ data, reload }) {
  const [msg, setMsg] = useState(null);
  async function up(file) { try { await api('/api/media', { method: 'POST', body: { filename: file.name, data: await fileToB64(file), purpose: 'site' } }); setMsg({ ok: true, text: t('Image uploaded') }); reload(); } catch (e) { setMsg({ ok: false, text: e.message }); } }
  return <Card title={t('Media library')}>
    <Field label={t('Upload image (PNG, JPG, WEBP · max 3 MB)')}><input type="file" accept=".png,.jpg,.jpeg,.webp" onChange={(e) => e.target.files[0] && up(e.target.files[0])} /></Field><FormMsg msg={msg} />
    <h3 className="sub-h">{t('Uploaded')}</h3>
    <div className="media-grid static">{data.media.length ? data.media.map((m) => <div key={m.id}><img src={'/' + m.path} alt="" /><div className="toolbar"><small className="muted grow">{m.filename} · {fmt(m.size / 1024)} KB</small>
      <TrashBtn kind="media" id={m.id} onDone={reload} /></div></div>) : <p className="muted small">{t('Nothing uploaded yet.')}</p>}</div>
    <h3 className="sub-h">{t('Bundled with the website')}</h3>
    <div className="media-grid static">{ASSETS.map((a) => <div key={a}><img src={'/' + a} alt="" loading="lazy" /><small className="muted">{a.split('/')[1]}</small></div>)}</div>
  </Card>;
}

export default function Cms() {
  const [lang, setLang] = useState('en');
  const [sec, setSec] = useState(() => sessionStorage.getItem('wl_cms') || 'layout');
  const st = useLoad(() => api(`/api/admin/cms?lang=${lang}`), [lang]);
  const [picker, setPicker] = useState(null);
  const [extraMedia, setExtra] = useState([]);
  const pick = (cb) => setPicker(() => cb);
  const sections = { layout: 'Sections & order', hero: SCHEMA.hero.title, slides: 'Slideshow', ...Object.fromEntries(Object.entries(SCHEMA).slice(1).map(([k, s]) => [k, s.title])), faqs: 'FAQ', media: 'Media library' };
  const publishAll = async () => { if (await confirmAsk(t('Publish every saved draft (all sections and languages) now?'))) { if (await act(() => api('/api/admin/cms-publish-all', { method: 'POST' }), t('Published. The website is updated.'))) st.reload(); } };
  const choose = (k) => { sessionStorage.setItem('wl_cms', k); setSec(k); };
  return <>
    <Toolbar><Tabs tabs={LANG_TABS} value={lang} onChange={setLang} /><span className="grow muted small">{t('Save a draft, preview it on the real website, then publish. Each language is saved separately.')}</span>
      {st.data?.draft_keys?.length > 0 && <><Badge s="pending">{t('{n} draft(s) not published', { n: st.data.draft_keys.length })}</Badge>
        <a className="btn btn-ghost btn-sm" href="/?preview=1" target="_blank" rel="noopener noreferrer">{t('Preview drafts')} ↗</a><Btn size="sm" kind="primary" onClick={publishAll}>{t('Publish all')}</Btn></>}
      <a className="btn btn-ghost btn-sm" href="/" target="_blank" rel="noopener noreferrer">{t('View website')} ↗</a></Toolbar>
    <Loader state={st}>{(data) => <div className="cms-grid">
      <nav className="cms-nav card">{Object.entries(sections).map(([k, l]) => <button key={k} className={k === sec ? 'on' : ''} onClick={() => choose(k)}>{t(l)}
        {lang !== 'en' && SCHEMA[k] && !SCHEMA[k].noLang && data.content[k] === null ? <span className="dot-warn" title={t('Not translated yet')} /> : null}
        {data.drafts?.[k] ? <span className="dot-draft" title={t('Draft, not published')} /> : null}</button>)}</nav>
      <div>
        {sec === 'layout' ? <LayoutEditor data={data} reload={st.reload} open={choose} />
          : sec === 'slides' ? <Slides data={data} lang={lang} reload={st.reload} pick={pick} />
          : sec === 'faqs' ? <Faqs data={data} lang={lang} reload={st.reload} />
            : sec === 'media' ? <Media data={data} reload={st.reload} />
              : SCHEMA[sec] ? <SectionEditor k={sec} data={data} lang={lang} reload={st.reload} pick={pick} /> : null}
      </div>
      {picker && <ImagePicker media={[...extraMedia, ...data.media]} onUploaded={(m) => setExtra((l) => [m, ...l])} onClose={() => setPicker(null)} onPick={(p) => { picker(p); setPicker(null); }} />}
    </div>}</Loader>
  </>;
}
