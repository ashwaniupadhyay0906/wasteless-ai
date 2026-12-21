// AI Studio: a prompt-driven editor for posters, images, videos, animations, Word/PDF documents and slide decks.
import { Ic } from '../../ui/icons.jsx';
import { useState, useRef } from 'react';
import { api } from '../../lib/api.js';
import { t, when, fmt } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Badge, Btn, Grid, Field, Empty, Tabs, act, toast, confirmAsk, SumStrip } from '../../ui/kit.jsx';
import { trashItem } from '../../ui/trash.jsx';

const KINDS = [['poster', 'Poster / social post', '🖼'], ['image', 'AI image', '🎨'], ['animation', 'Animation (video)', '🎞'], ['video', 'AI video', '🎬'], ['pdf', 'PDF document', '📄'], ['docx', 'Word document', '📝'], ['pptx', 'Slide deck (PPT)', '📊']];
const TEMPLATES = [['', 'Pick from my prompt'], ['impact', 'Impact'], ['thank_you', 'Thank you'], ['volunteer_call', 'Call for volunteers'], ['launch', 'Launch / new city'], ['festival', 'Festival'], ['waste', 'Food waste report'], ['meeting', 'Meeting / review'], ['csr', 'CSR / ESG report'], ['fssai', 'Food safety checklist']];
// v1.21: templates gallery — one tile per template, with the kind it suits best
const GALLERY = [['impact', '📈', 'poster', 'Impact numbers from your records'], ['thank_you', '🤝', 'poster', 'Thank partners and volunteers'], ['volunteer_call', '🙋', 'poster', 'Ask for volunteers'],
  ['launch', '🚀', 'poster', 'New city or new service'], ['festival', '🎉', 'poster', 'Share festival food safely'], ['waste', '🗑', 'pdf', 'Monthly food waste report'],
  ['meeting', '📊', 'pptx', 'Slides for a review meeting'], ['csr', '🏢', 'pdf', 'CSR / ESG summary'], ['fssai', '🛡', 'docx', 'Food safety checklist']];
const SIZES = [['square', 'Square 1:1 (Instagram)'], ['portrait', 'Portrait 4:5'], ['story', 'Story / Reel 9:16'], ['landscape', 'Landscape 16:9 (YouTube)'], ['link', 'Link preview 1.91:1']];
const EXAMPLES = {
  poster: ['Thank-you poster in Hindi for our partner NGOs with this month’s meals', 'Festival poster: share your extra sweets this Diwali'],
  image: ['A warm photo-style illustration of volunteers handing food boxes at dusk'],
  animation: ['15-second impact animation with our numbers for Instagram reels'],
  video: ['A short cinematic clip of a community kitchen serving food'],
  pdf: ['CSR report for this quarter with charts', 'Food safety checklist for my staff in Hindi'],
  docx: ['Meeting notes template for the monthly food rescue review'],
  pptx: ['5-slide deck for a meeting with the municipal corporation about food waste'],
};
const EDIT_EXAMPLES = { image: ['Crop to square, brighter, add text "Thank you" at the bottom', 'Remove the background colour, add our logo top right', 'Make it black and white with a soft blur'],
  video: ['Trim to the first 15 seconds, make it 9:16, add the title "Zero Hunger"', 'Mute it, add music, fade in and out', 'Speed up 1.5x and compress for WhatsApp'],
  animation: ['Trim to 10 seconds and add our logo'], pdf: ['Add a section on next steps', 'Translate to Hindi'], docx: ['Make the summary shorter', 'Add a table of meals by month'], pptx: ['Add a slide about volunteers', 'Change the title to "Q3 review"'] };

function Media({ a, big }) {
  const src = '/' + a.path;
  if (a.kind === 'image') return <img className={big ? 'st-big' : 'st-thumb'} src={src} alt={a.title} loading="lazy" />;
  if (['video', 'animation'].includes(a.kind)) return <video className={big ? 'st-big' : 'st-thumb'} src={src} controls={big} muted={!big} playsInline preload="metadata" />;
  if (a.kind === 'audio') return <audio src={src} controls />;
  return <div className={big ? 'st-doc big' : 'st-doc'}><span>{{ pdf: '📄', docx: '📝', pptx: '📊' }[a.kind]}</span><b>{a.kind.toUpperCase()}</b></div>;
}

function Editor({ id, onChange, onClose }) {
  const st = useLoad(() => api(`/api/studio/assets/${id}`), [id]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [audio, setAudio] = useState('');
  const aud = useLoad(() => api('/api/studio/assets?kind=audio'));
  async function edit() {
    if (!prompt.trim()) return;
    setBusy(true);
    const r = await act(() => api(`/api/studio/assets/${id}/edit`, { method: 'POST', body: { prompt, audio_id: audio ? +audio : undefined } }), t('New version created'));
    setBusy(false); if (r) { setPrompt(''); onChange(r.asset.id); }
  }
  async function ocr(a) { const r = await act(() => api('/api/studio/ocr', { method: 'POST', body: { asset_id: a.id } })); if (r) { navigator.clipboard?.writeText(r.text || ''); toast(t('Text copied: {n} characters', { n: (r.text || '').length })); } }
  return <Loader state={st}>{({ asset: a, versions }) => <Card title={<>{a.title} <Badge s="ready">{a.kind}</Badge></>} right={<Btn size="sm" onClick={onClose}>✕</Btn>}>
    <div className="st-editor">
      <div className="st-stage"><Media a={a} big />
        <div className="actions"><a className="btn btn-ghost btn-sm" href={'/' + a.path} download>{t('Download')}</a>
          <a className="btn btn-ghost btn-sm" href={`#social?asset=${a.id}`}>{t('Post to social media')}</a>
          {a.kind === 'image' && <Btn size="sm" onClick={() => ocr(a)}>{t('Read text (OCR)')}</Btn>}
          <Btn size="sm" kind="danger" onClick={async () => { if (await trashItem('studio_asset', a.id)) onClose(true); }}>🗑 {t('Move to trash')}</Btn></div>
        <small className="muted">{t('Made with')}: {a.engine} · {when(a.created_at)} · {fmt((a.size || 0) / 1024)} KB</small>
      </div>
      <div className="st-side">
        <Field label={t('Tell the editor what to change')}><textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={(EDIT_EXAMPLES[a.kind] || [''])[0] && t(EDIT_EXAMPLES[a.kind][0])} /></Field>
        <div className="chips">{(EDIT_EXAMPLES[a.kind] || []).map((x) => <button key={x} className="as-chip" onClick={() => setPrompt(t(x))}>{t(x)}</button>)}</div>
        {['video', 'animation'].includes(a.kind) && <Field label={t('Music (optional)')}><select value={audio} onChange={(e) => setAudio(e.target.value)}><option value="">—</option>{(aud.data?.assets || []).map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></Field>}
        <Btn kind="primary" busy={busy} onClick={edit} disabled={!prompt.trim()}>{t('Apply edit')}</Btn>
        <p className="muted small">{t('Every edit makes a new version, so you can always go back.')}</p>
        {versions.length > 0 && <><h4>{t('Earlier versions')}</h4><ul className="st-versions">{versions.map((x) => <li key={x.id}><button className="as-link" onClick={() => onChange(x.id)}>{x.title}</button><small className="muted"> · {when(x.created_at)}{x.prompt ? ` · “${x.prompt.slice(0, 50)}”` : ''}</small></li>)}</ul></>}
        {a.prompt && <p className="small muted">{t('Prompt')}: “{a.prompt}”</p>}
      </div>
    </div>
  </Card>}</Loader>;
}

function Studio() {
  const [kind, setKind] = useState('poster');
  const [prompt, setPrompt] = useState('');
  const [template, setTemplate] = useState('');
  const [size, setSize] = useState('square');
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState(null);
  const [filter, setFilter] = useState('all');
  const status = useLoad(() => api('/api/studio/status'));
  const list = useLoad(() => api('/api/studio/assets'));
  const fileIn = useRef(null);
  async function generate() {
    setBusy(true);
    const r = await act(() => api('/api/studio/generate', { method: 'POST', body: { kind, prompt, template: template || undefined, size: ['poster', 'animation'].includes(kind) ? size : undefined } }), t('Created'));
    setBusy(false); if (r) { list.reload(); setSel(r.asset.id); }
  }
  async function upload(f) {
    if (!f) return; if (f.size > 40 * 1048576) return toast(t('File is too large (max 40 MB)'), 'err');
    setBusy(true);
    const data = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
    const r = await act(() => api('/api/studio/upload', { method: 'POST', body: { filename: f.name, data } }), t('Uploaded'));
    setBusy(false); if (r) { list.reload(); setSel(r.asset.id); }
  }
  const aiNote = status.data && !status.data.ai && ['image', 'video'].includes(kind);
  const pickTemplate = (k, kd) => { setTemplate(k); setKind(kd); document.querySelector('.st-kinds')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  return <>
    <div className="st-promo"><div className="st-promo-ic"><Ic i="✦" size={30} /></div><div><h3>{t('Make posters, reels and reports in minutes')}</h3>
      <p>{t('Numbers come from your real records — nothing is made up. Posters, animations and documents work without any AI key.')}</p>
      <div className="st-promo-tags">{status.data && <><span className={status.data.ai ? 'on' : ''}>{status.data.ai ? t('AI images and video: on') : t('AI images and video: needs an AI key')}</span><span className="on">{t('Posters, animation, PDF, Word, PPT: ready')}</span></>}</div></div></div>
    <Card icon="🖼" title={t('Templates')} sub={t('pick one to start')}>
      <div className="st-gallery">{GALLERY.map(([k, ic, kd, d]) => <button type="button" key={k} className={template === k ? 'on' : ''} onClick={() => pickTemplate(k, kd)}><span className="sg-ic"><Ic i={ic} size={22} /></span><b>{t(TEMPLATES.find((x) => x[0] === k)[1])}</b><small className="muted">{t(d)}</small><small className="sg-kind">{t(KINDS.find((x) => x[0] === kd)[1])}</small></button>)}</div>
    </Card>
    <Card title={t('Create with a prompt')}>
      <div className="st-kinds">{KINDS.map(([k, l, ic]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}><span>{ic}</span>{t(l)}</button>)}</div>
      <Grid cols={2}>
        <Field label={t('What do you want?')}><textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={1500} placeholder={t((EXAMPLES[kind] || [''])[0])} /></Field>
        <div>
          {!['image', 'video'].includes(kind) && <Field label={t('Template')}><select value={template} onChange={(e) => setTemplate(e.target.value)}>{TEMPLATES.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>}
          {['poster', 'animation'].includes(kind) && <Field label={t('Size')}><select value={size} onChange={(e) => setSize(e.target.value)}>{SIZES.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>}
        </div>
      </Grid>
      <div className="chips">{(EXAMPLES[kind] || []).map((x) => <button key={x} className="as-chip" onClick={() => setPrompt(t(x))}>{t(x)}</button>)}</div>
      {aiNote && <p className="form-msg err">{t('AI images and videos need an AI provider key (Admin → Integrations → AI). Posters, animations and documents work without one.')}</p>}
      <div className="actions"><Btn kind="primary" busy={busy} onClick={generate}>✦ {t('Generate')}</Btn>
        <Btn onClick={() => fileIn.current.click()} busy={busy}>{t('Upload a photo, video or music to edit')}</Btn>
        <input ref={fileIn} type="file" hidden accept="image/*,video/*,audio/*" onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} /></div>
      <p className="muted small">{t('Numbers in posters and reports come from your real records. Hindi, Hinglish and English are supported — write “in Hindi” in the prompt.')}</p>
    </Card>
    {sel && <Editor id={sel} onChange={(id) => { setSel(id); list.reload(); }} onClose={(deleted) => { setSel(null); if (deleted) list.reload(); }} />}
    <Card title={t('My files')} right={<Tabs value={filter} onChange={setFilter} tabs={[['all', t('All')], ['image', t('Images')], ['video', t('Videos')], ['doc', t('Documents')]]} />}>
      <Loader state={list}>{({ assets }) => {
        const rows = assets.filter((a) => filter === 'all' || (filter === 'image' && a.kind === 'image') || (filter === 'video' && ['video', 'animation', 'audio'].includes(a.kind)) || (filter === 'doc' && ['pdf', 'docx', 'pptx'].includes(a.kind)));
        const cnt = (ks) => assets.filter((a) => ks.includes(a.kind)).length;
        return <>{assets.length ? <SumStrip items={[[t('All files'), assets.length], [t('Images'), cnt(['image'])], [t('Videos'), cnt(['video', 'animation', 'audio'])], [t('Documents'), cnt(['pdf', 'docx', 'pptx'])]]} /> : null}{rows.length ? <div className="st-grid">{rows.map((a) => <button key={a.id} className={`st-card ${sel === a.id ? 'on' : ''}`} onClick={() => setSel(a.id)}><Media a={a} /><b>{a.title}</b><small className="muted">{a.parent_id ? t('edited') + ' · ' : ''}{when(a.created_at)}</small></button>)}</div>
          : <Empty title={t('Nothing created yet')} text={t('Write a prompt above and press Generate.')} icon="✦" />}</>;
      }}</Loader>
    </Card>
  </>;
}

export const studioPage = { key: 'studio', title: 'AI Studio', icon: '✦', Comp: Studio };
