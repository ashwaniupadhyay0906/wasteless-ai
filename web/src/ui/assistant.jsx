// AI assistant on every panel (v1.22 redesign): white, readable panel; conversations (new / switch / delete),
// copy, retry, helpful / not helpful, voice input, files (CSV, Excel, PDF, text, photo), suggestions for the page
// you are on, actions only after you confirm, and AI Studio for posters, images, video, documents and slides.
import { useEffect, useRef, useState } from 'react';
import { api, streamPost, revealText } from '../lib/api.js';
const fileToB64 = (f) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(new Error(t('Could not read the file'))); fr.readAsDataURL(f); });
import { t, tr, currentLang, when } from '../lib/i18n.js';
import { toast, confirmAsk } from './kit.jsx';
import { Ic } from './icons.jsx';

const STUDIO_KIND = [
  [/\b(ppt|pptx|slides?|presentation)\b/i, 'pptx'], [/\b(docx|word)\b/i, 'docx'], [/\b(pdf|report|certificate|checklist)\b/i, 'pdf'],
  [/\b(animation|animated|motion)\b/i, 'animation'], [/\b(video|reel|clip)\b/i, 'video'], [/\b(poster|banner|flyer|post)\b/i, 'poster'], [/\b(image|photo|picture|tasveer)\b/i, 'image'],
];
const MAKE = /\b(make|create|generate|design|banao|bana do|banado|bana|taiyar|tayyar)\b|बनाओ|बना दो|बनाइए/i;
const EDIT = /\b(edit|change|crop|resize|brighter|darker|blur|trim|cut|mute|add text|add logo|badlo|kar do|karo)\b|बदलो|हटाओ|जोड़ो/i;
const MEDIA_URL = (p) => '/' + p;
const DATA_FILES = '.csv,.tsv,.xlsx,.pdf,.txt,.json,.png,.jpg,.jpeg,.webp';

// suggestions for the page the person is on (falls back to the role)
const PAGE_SUGGEST = {
  forecast: ['Explain tomorrow’s forecast', 'Which items will be wasted most?', 'What if I cook 20% less dal?'],
  today: ['How much should I cook today?', 'What is still pending in the kitchen?', 'Anything expiring today?'],
  log: ['Which menu items were wasted most this month?', 'Is my waste going up or down?', 'Summarise last week'],
  inventory: ['What expires in the next 24 hours?', 'Which stock is running low?', 'Suggest a donation from expiring stock'],
  listings: ['List 30 meals as surplus for 3 hours', 'Which listings are still open?', 'Why was my last listing not picked up?'],
  requests: ['Which pickups need my answer?', 'Explain this pickup request', 'Show today’s pickups'],
  reports: ['Summarise food waste this month', 'Compare this month with last month', 'Make a waste report PDF'],
  nearby: ['Any food near me right now?', 'Which donation is best for 50 people?', 'Plan my pickups for today'],
  pickups: ['Show my pickups', 'How many meals did we receive this month?', 'Which pickup is next?'],
  billing: ['Explain my current plan', 'When is my renewal?', 'What does the Pro plan add?'],
  helpdesk: ['How do I reset my password?', 'How do I upload my FSSAI licence?', 'Report a problem with a pickup'],
  support: ['Check my verification status', 'Which documents are missing?', 'How long does verification take?'],
  users: ['How many approvals are pending?', 'Any organisations waiting for verification?', 'Show new registrations'],
  ml: ['How accurate is the model?', 'When was it last trained?', 'Which items have too little data?'],
};
const ROLE_SUGGEST = { provider: ['How much should I cook tomorrow?', 'Why was waste high this week?', 'Make a poster about this month’s impact'],
  ngo: ['Any food near me right now?', 'Show my pickups', 'Make a thank-you poster'], admin: ['How many approvals are pending?', 'Platform impact this month', 'Make a CSR report PDF'] };

function Preview({ a }) {
  if (!a) return null;
  if (a.kind === 'image') return <a href={MEDIA_URL(a.path)} target="_blank" rel="noopener"><img className="as-media" src={MEDIA_URL(a.path)} alt={a.title} /></a>;
  if (['video', 'animation'].includes(a.kind)) return <video className="as-media" src={MEDIA_URL(a.path)} controls playsInline />;
  return <a className="as-file" href={MEDIA_URL(a.path)} target="_blank" rel="noopener" download>📄 {a.title} · {a.kind.toUpperCase()}</a>;
}

export default function Assistant({ user, page, onNavigate }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [conv, setConv] = useState(null);
  const [convs, setConvs] = useState(null); // list open when not null
  const [attach, setAttach] = useState(null); // studio asset to edit
  const [listening, setListening] = useState(false);
  const end = useRef(null), fileIn = useRef(null), mediaIn = useRef(null), rec = useRef(null), input = useRef(null);

  useEffect(() => { api('/api/assistant/status').then(setStatus).catch(() => setStatus({ enabled: false })); }, []);
  const loadConv = async (id) => {
    const d = await api('/api/assistant/history' + (id ? `?conversation=${id}` : '')).catch(() => ({ messages: [], conversation: null }));
    setConv(d.conversation); setMsgs(d.messages.map((m) => ({ ...m, ...(m.meta || {}) }))); setConvs(null);
  };
  useEffect(() => { if (open && !msgs.length && !conv) loadConv(); }, [open]); // eslint-disable-line
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy]);
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 50); }, [open]);
  if (!status?.enabled) return null;
  const canStudio = user && user.flags?.studio !== false && (user.role !== 'admin' || ['super', 'content', 'marketing', 'country_admin'].includes(user.admin_role || 'super'));
  const push = (m) => setMsgs((l) => [...l, { id: 'tmp' + Math.random(), ...m }]);

  async function studio(prompt) {
    if (attach && (EDIT.test(prompt) || !MAKE.test(prompt))) {
      const r = await api(`/api/studio/assets/${attach.id}/edit`, { method: 'POST', body: { prompt } });
      setAttach(r.asset); return { role: 'assistant', content: t('Done — here is the edited version. Ask for more changes, or open AI Studio to compare versions.'), asset: r.asset };
    }
    const kind = (STUDIO_KIND.find(([re]) => re.test(prompt)) || [null, 'poster'])[1];
    const r = await api('/api/studio/generate', { method: 'POST', body: { kind, prompt } });
    setAttach(r.asset);
    return { role: 'assistant', content: t('Here it is. Tell me what to change (for example “make the title bigger” or “add our logo”).'), asset: r.asset };
  }
  async function ask(q) {
    if (!q || busy) return;
    setText(''); push({ role: 'user', content: q }); setBusy(true);
    try {
      if (canStudio && (attach || (MAKE.test(q) && STUDIO_KIND.some(([re]) => re.test(q))))) push(await studio(q));
      else {
        // v1.24: the answer is shown while it is written (Server-Sent Events)
        const lid = 'live' + Date.now(); let got = false;
        const upd = (patch) => setMsgs((l) => l.map((x) => (x.id === lid ? { ...x, ...patch } : x)));
        setMsgs((l) => [...l, { id: lid, role: 'assistant', content: '', live: true }]);
        try {
          const r = await streamPost('/api/assistant/chat/stream', { text: q, page, ...(conv ? { conversation_id: conv.id } : {}) }, (name, d) => {
            if (name === 'start' && !conv) setConv({ id: d.conversation_id, title: q.slice(0, 60) });
            if (name === 'delta') { got = true; setMsgs((l) => l.map((x) => (x.id === lid ? { ...x, content: x.content + d.t } : x))); }
          });
          const final = { ...r, role: 'assistant', content: r.text, live: false };
          if (got) setMsgs((l) => l.map((x) => (x.id === lid ? { ...final, id: r.id } : x)));
          else await new Promise((ok) => revealText(r.text, (part, last) => { if (last) { setMsgs((l) => l.map((x) => (x.id === lid ? { ...final, id: r.id } : x))); ok(); } else upd({ content: part }); }));
        } catch (err) { setMsgs((l) => l.filter((x) => x.id !== lid)); throw err; }
      }
    } catch (err) { push({ role: 'assistant', content: err.message, error: true, retryText: q }); }
    finally { setBusy(false); }
  }
  const send = (e) => { e?.preventDefault(); ask(text.trim()); };
  async function retry(m) {
    if (m.retryText) { setMsgs((l) => l.filter((x) => x.id !== m.id)); setMsgs((l) => l.slice(0, -1)); return ask(m.retryText); }
    setBusy(true);
    try { const r = await api(`/api/assistant/messages/${m.id}/retry`, { method: 'POST' }); setMsgs((l) => l.map((x) => (x.id === m.id ? { ...r, id: r.id, role: 'assistant', content: r.text } : x))); }
    catch (err) { toast(err.message, 'err'); } finally { setBusy(false); }
  }
  async function rate(m, rating) {
    try { await api(`/api/assistant/messages/${m.id}/feedback`, { method: 'POST', body: { rating } }); setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, rated: rating } : x))); toast(t('Thanks for the feedback')); }
    catch (err) { toast(err.message, 'err'); }
  }
  async function confirmAct(m) {
    if (!await confirmAsk(t('Do this now?'), t('This changes your real data. You can see the result on the page after it is done.'), t('Yes, do it'), false)) return;
    setBusy(true);
    try { const r = await api(`/api/assistant/actions/${m.id}/confirm`, { method: 'POST' }); setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, done: true } : x))); push({ role: 'assistant', content: r.text }); if (r.navigate) onNavigate?.(r.navigate); }
    catch (err) { push({ role: 'assistant', content: t('It did not work: {e}', { e: err.message }), error: true }); } finally { setBusy(false); }
  }
  async function uploadData(f) {
    if (!f) return;
    if (f.size > 5 * 1048576) return toast(t('Files up to 5 MB can be read here'), 'err');
    push({ role: 'user', content: `📎 ${f.name}` }); setBusy(true);
    try {
      const r = await api('/api/assistant/upload', { method: 'POST', body: { filename: f.name, data: await fileToB64(f), page, ...(text.trim() ? { question: text.trim() } : {}), ...(conv ? { conversation_id: conv.id } : {}) } });
      setText(''); if (!conv) setConv({ id: r.conversation_id, title: f.name });
      push({ ...r, id: r.id, role: 'assistant', content: r.summary ? `${r.summary}\n\n${r.text}` : r.text });
    } catch (err) { push({ role: 'assistant', content: err.message, error: true }); } finally { setBusy(false); }
  }
  async function uploadMedia(f) {
    if (!f) return;
    if (f.size > 40 * 1048576) return toast(t('File is too large (max 40 MB)'), 'err');
    setBusy(true);
    try {
      const r = await api('/api/studio/upload', { method: 'POST', body: { filename: f.name, data: (await fileToB64(f)).split(',').pop() } });
      setAttach(r.asset); push({ role: 'assistant', content: t('Got it. Now tell me how to edit it — for example “crop to square, make it brighter and add the text Thank you”.'), asset: r.asset });
    } catch (err) { toast(err.message, 'err'); } finally { setBusy(false); }
  }
  function voice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast(t('Voice input is not supported in this browser'), 'err');
    if (listening) { rec.current?.stop(); return; }
    const r = new SR(); rec.current = r;
    r.lang = currentLang() === 'en' ? 'en-IN' : 'hi-IN'; r.interimResults = false;
    r.onresult = (e) => setText((x) => (x ? x + ' ' : '') + e.results[0][0].transcript);
    r.onend = () => setListening(false); r.onerror = () => { setListening(false); toast(t('Could not hear you. Check microphone permission.'), 'warn'); };
    setListening(true); r.start();
  }
  function speak(s) {
    if (!window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(s); u.lang = currentLang() === 'en' ? 'en-IN' : 'hi-IN'; speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  const copy = (s) => { navigator.clipboard?.writeText(s).then(() => toast(t('Copied'))).catch(() => toast(t('Could not copy'), 'err')); };
  const newChat = () => { setConv(null); setMsgs([]); setAttach(null); setConvs(null); setTimeout(() => input.current?.focus(), 30); };
  const openList = async () => { if (convs) return setConvs(null); const d = await api('/api/assistant/conversations').catch(() => ({ conversations: [] })); setConvs(d.conversations); };
  const delConv = async (c) => { if (!await confirmAsk(t('Delete this conversation?'), c.title, t('Delete'))) return; await api(`/api/assistant/conversations/${c.id}`, { method: 'DELETE' }).catch(() => {}); if (conv?.id === c.id) newChat(); openList().then(() => openList()); };
  const clear = async () => { if (!conv) return newChat(); if (!await confirmAsk(t('Clear this chat?'), t('The messages of this conversation are removed.'), t('Clear'))) return; await api(`/api/assistant/history?conversation=${conv.id}`, { method: 'DELETE' }).catch(() => {}); setMsgs([]); };
  const SUGGEST = PAGE_SUGGEST[page] || ROLE_SUGGEST[user?.role] || ROLE_SUGGEST.admin;

  return <>
    <button className={`as-fab ${open ? 'on' : ''}`} onClick={() => setOpen((x) => !x)} aria-label={t('AI assistant')} aria-expanded={open}><Ic i={open ? '✕' : '✦'} size={24} /></button>
    {open && <div className="as-panel v122" role="dialog" aria-label={t('AI assistant')}>
      <header>
        <span className="as-spark"><Ic i="✦" size={20} /></span><b>{t('AI Assistant')}</b>
        <span className="as-pill" title={status.ai ? t('Answers use the connected AI provider and your real records.') : t('No AI provider is connected. Built-in answers use your real records.')}>{status.ai ? t('AI on') : t('Built-in answers')}</span>
        <span className="as-sp" />
        <button className="as-ib" onClick={newChat} title={t('New conversation')} aria-label={t('New conversation')}><Ic i="✎" size={17} /></button>
        <button className="as-ib" onClick={openList} title={t('Conversation history')} aria-label={t('Conversation history')} aria-expanded={!!convs}><Ic i="🕘" size={17} /></button>
        <button className="as-ib" onClick={clear} title={t('Clear chat')} aria-label={t('Clear chat')}><Ic i="🗑" size={17} /></button>
        <button className="as-ib" onClick={() => setOpen(false)} aria-label={t('Close')}><Ic i="✕" size={17} /></button>
      </header>
      {convs ? <div className="as-convs">
        <button className="as-new" onClick={newChat}><Ic i="✎" size={16} /> {t('New conversation')}</button>
        {convs.length ? convs.map((c) => <div key={c.id} className={`as-conv ${conv?.id === c.id ? 'on' : ''}`}><button onClick={() => loadConv(c.id)}><b>{c.title}</b><small>{when(c.updated_at)} · {t('{n} messages', { n: c.messages })}</small></button>
          <button className="as-ib" onClick={() => delConv(c)} aria-label={t('Delete conversation')}><Ic i="🗑" size={15} /></button></div>) : <p className="as-muted">{t('No saved conversations yet.')}</p>}
      </div> : <div className="as-body">
        {!msgs.length && <div className="as-hello">
          <div className="as-welcome"><span className="as-bot"><Ic i="🤖" size={30} /></span><div><b>{t('Hi! I’m WasteLess AI Assistant')} 👋</b><p>{t('Ask me about forecasts, waste, donations, pickups, reports or how to get started. I only use your own organisation’s records.')}</p></div></div>
          <b className="as-try">{t('Try asking:')}</b>
          {SUGGEST.map((s) => <button key={s} className="as-sug" onClick={() => ask(t(s))}><span>{t(s)}</span><Ic i="›" size={16} /></button>)}
        </div>}
        {msgs.filter((m) => !(m.live && !m.content)).map((m) => <div key={m.id} className={`as-msg ${m.role} ${m.error ? 'err' : ''} ${m.live ? 'live' : ''}`}>
          <div className="as-text">{m.role === 'assistant' && !m.live ? tr(m.content) : m.content}{m.live && <i className="as-caret" aria-hidden="true" />}</div>
          {m.asset && <Preview a={m.asset} />}
          {m.note === 'ai_unavailable' && <small className="as-muted">{t('The AI provider did not answer, so this is a built-in answer.')}</small>}
          {m.sources?.length > 0 && <small className="as-muted">{t('Based on')}: {m.sources.join(', ')}</small>}
          {m.action && !m.done && m.role === 'assistant' && <div className="as-act"><b>{t('This needs your confirmation')}</b><button className="as-yes" disabled={busy} onClick={() => confirmAct(m)}>{t('Yes, do it')}</button></div>}
          {m.done && <small className="as-muted">✓ {t('Done')}</small>}
          {m.navigate && <button className="as-link" onClick={() => onNavigate?.(m.navigate)}>{t('Open page')} →</button>}
          {m.role === 'assistant' && !m.live && <div className="as-tools">
            {!m.error && <button onClick={() => copy(m.content)} title={t('Copy')} aria-label={t('Copy')}><Ic i="📋" size={14} /></button>}
            {(typeof m.id === 'number' || m.retryText) && <button onClick={() => retry(m)} disabled={busy} title={t('Try again')} aria-label={t('Try again')}><Ic i="⟳" size={14} /></button>}
            {!m.error && <button onClick={() => speak(m.content)} title={t('Read aloud')} aria-label={t('Read aloud')}><Ic i="🔊" size={14} /></button>}
            {typeof m.id === 'number' && !m.error && <><button className={m.rated === 1 ? 'on' : ''} onClick={() => rate(m, 1)} title={t('Helpful')} aria-label={t('Helpful')}><Ic i="👍" size={14} /></button>
              <button className={m.rated === -1 ? 'on' : ''} onClick={() => rate(m, -1)} title={t('Not helpful')} aria-label={t('Not helpful')}><Ic i="👎" size={14} /></button></>}
          </div>}
        </div>)}
        {busy && !msgs.some((x) => x.live && x.content) && <div className="as-msg assistant"><span className="as-typing"><i /><i /><i /></span></div>}
        <div ref={end} />
      </div>}
      {attach && <div className="as-attach">✎ {t('Editing')}: <b>{attach.title}</b> <button onClick={() => setAttach(null)} aria-label={t('Stop editing')}>✕</button></div>}
      <form className="as-input" onSubmit={send}>
        <div className="as-field">
          <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={attach ? t('How should I edit it?') : t('Type your question…')} maxLength={2000} aria-label={t('Message')} />
          {status.files && <><button type="button" className="as-ib" onClick={() => fileIn.current.click()} title={t('Attach a file to analyse (CSV, Excel, PDF, text, photo)')} aria-label={t('Attach a file')}><Ic i="📎" size={18} /></button>
            <input ref={fileIn} type="file" hidden accept={DATA_FILES} onChange={(e) => { uploadData(e.target.files[0]); e.target.value = ''; }} /></>}
          {canStudio && <><button type="button" className="as-ib" onClick={() => mediaIn.current.click()} title={t('Attach a photo or video to edit with AI Studio')} aria-label={t('Edit a photo or video')}><Ic i="🎨" size={18} /></button>
            <input ref={mediaIn} type="file" hidden accept="image/*,video/*,audio/*" onChange={(e) => { uploadMedia(e.target.files[0]); e.target.value = ''; }} /></>}
          <button type="button" className={`as-ib ${listening ? 'rec' : ''}`} onClick={voice} title={t('Speak')} aria-label={t('Speak')} aria-pressed={listening}><Ic i="🎤" size={18} /></button>
        </div>
        <button className="as-send" type="submit" disabled={busy || !text.trim()} aria-label={t('Send')}><Ic i="➤" size={20} /></button>
      </form>
      <p className="as-foot"><Ic i="ⓘ" size={13} /> {t('Numbers come from your real records. Forecasts are AI estimates. Changes happen only after you confirm.')}</p>
    </div>}
  </>;
}
