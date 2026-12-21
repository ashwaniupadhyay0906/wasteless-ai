// WasteLess AI — website chat assistant for visitors (v1.22 redesign: white, readable panel).
// Visitors get general answers and the public impact numbers only; anything about an organisation needs a login.
(() => {
  if (window.__wlChat) return; window.__wlChat = true;
  const lang = (() => { try { return localStorage.getItem('wl_lang') || 'en'; } catch { return 'en'; } })();
  let dict = {};
  const t = (s) => (lang !== 'en' && dict[s]) || s;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const api = (p, o = {}) => fetch(p, { credentials: 'same-origin', ...o, headers: { 'Content-Type': 'application/json', 'X-Lang': lang, 'X-WL-Realm': 'public' } }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Error'); return d; });
  const ICON = {
    spark: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z"/></svg>',
    x: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    send: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    mic: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/></svg>',
    chev: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
    copy: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    retry: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg>',
    newc: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/></svg>',
    info: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
    bot: '<svg viewBox="0 0 48 48" width="34" height="34"><rect x="9" y="14" width="30" height="22" rx="9" fill="#073d32"/><circle cx="18.5" cy="25" r="3" fill="#a4f05a"/><circle cx="29.5" cy="25" r="3" fill="#a4f05a"/><path d="M24 14V9" stroke="#073d32" stroke-width="2.5"/><circle cx="24" cy="8" r="2.5" fill="#269b45"/></svg>',
  };
  const SUG = [['How does WasteLess AI work?', 'ⓘ'], ['How do I register my kitchen?', '👤'], ['How does food forecasting work?', '📊'], ['I have extra food to donate.', '🍱'], ['How can I join as an NGO?', '🤝'], ['What impact has WasteLess AI created?', '🌱']];
  const css = `.wlc-fab{position:fixed;right:20px;bottom:20px;z-index:90;width:58px;height:58px;border-radius:50%;border:0;cursor:pointer;background:#269b45;color:#fff;display:grid;place-items:center;box-shadow:0 12px 30px -10px rgba(38,155,69,.75),0 0 0 4px rgba(164,240,90,.35)}
  .wlc-panel{--g:#269b45;--l:#a4f05a;--dk:#073d32;--tx:#17352a;--mu:#60756a;--ln:#e3ece6;--bg2:#f4f8f5;position:fixed;right:20px;bottom:90px;z-index:90;width:min(400px,calc(100vw - 24px));height:min(620px,calc(var(--vh,100vh) - 120px));display:flex;flex-direction:column;background:#fff;color:var(--tx);border:1px solid var(--ln);border-radius:22px;overflow:hidden;font:14px/1.5 'Plus Jakarta Sans','Noto Sans Devanagari',system-ui,sans-serif;box-shadow:0 30px 80px -24px rgba(7,61,50,.45)}
  .wlc-panel header{display:flex;align-items:center;gap:8px;padding:14px 14px 12px;border-bottom:1px solid var(--ln)}.wlc-panel header b{font-size:1.08rem;white-space:nowrap}.wlc-panel .sp{flex:1}
  .wlc-spark{color:var(--g);display:grid}.wlc-pill{white-space:nowrap;font-size:.66rem;font-weight:700;padding:3px 9px;border-radius:999px;background:var(--bg2);color:var(--dk);border:1px solid var(--ln)}
  .wlc-ib{width:32px;height:32px;border:0;border-radius:10px;background:transparent;color:var(--mu);display:grid;place-items:center;cursor:pointer}.wlc-ib:hover{background:var(--bg2);color:var(--tx)}.wlc-ib.rec{background:#fee2e2;color:#c2410c}
  .wlc-body{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:9px}
  .wlc-welcome{display:flex;gap:12px;align-items:center;padding:14px;border:1px solid var(--ln);border-radius:16px;box-shadow:0 6px 20px -14px rgba(7,61,50,.4)}
  .wlc-welcome p{margin:4px 0 0;color:var(--mu);font-size:.84rem}.wlc-welcome p.wlc-hi{margin:0;color:var(--tx);font-size:.9rem;font-weight:600;line-height:1.45}.wlc-bot{width:58px;height:58px;flex:none;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 35% 30%,#e8fbd2,#c9f29d)}
  .wlc-try{margin:6px 2px 0;font-weight:700}
  .wlc-sug{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:11px 12px;border-radius:12px;border:1px solid var(--ln);background:#fff;color:var(--tx);font:inherit;font-size:.86rem;cursor:pointer}.wlc-sug:hover{border-color:var(--g);background:var(--bg2)}.wlc-sug span{flex:1}.wlc-sug i{font-style:normal;color:var(--g);width:20px;text-align:center}
  .wlc-m{max-width:86%;padding:10px 13px;border-radius:16px;white-space:pre-wrap;font-size:.88rem}.wlc-m.u{align-self:flex-end;background:var(--g);color:#fff;border-bottom-right-radius:6px}
  .wlc-m.a{align-self:flex-start;background:var(--bg2);color:var(--tx);border:1px solid var(--ln);border-bottom-left-radius:6px}.wlc-m.err{background:#fff1f1;color:#9f1d1d;border-color:#fecaca}
  .wlc-m a{color:var(--g);font-weight:700}.wlc-tools{display:flex;gap:2px;margin-top:6px}.wlc-tools button{width:26px;height:26px;border:0;border-radius:8px;background:transparent;color:var(--mu);display:grid;place-items:center;cursor:pointer}.wlc-tools button:hover{background:#fff;color:var(--g)}
  .wlc-caret{display:inline-block;width:7px;height:1em;margin-left:2px;vertical-align:-2px;background:currentColor;opacity:.55;animation:wlcC 1s steps(2) infinite}@keyframes wlcC{50%{opacity:0}}
  .wlc-typing{display:inline-flex;gap:4px}.wlc-typing i{width:7px;height:7px;border-radius:50%;background:var(--g);animation:wlcD 1s infinite}.wlc-typing i:nth-child(2){animation-delay:.15s}.wlc-typing i:nth-child(3){animation-delay:.3s}
  @keyframes wlcD{0%,80%,100%{opacity:.25}40%{opacity:1}}
  .wlc-in{display:flex;gap:8px;align-items:center;padding:12px 12px 6px;border-top:1px solid var(--ln)}
  .wlc-field{flex:1;display:flex;align-items:center;border:1.5px solid #b7e39b;border-radius:14px;padding:2px 4px 2px 12px;min-width:0}.wlc-field:focus-within{border-color:var(--g);box-shadow:0 0 0 3px rgba(164,240,90,.35)}
  .wlc-field input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--tx);font:inherit;padding:10px 0}.wlc-field input::placeholder{color:var(--mu)}
  .wlc-send{width:46px;height:46px;border-radius:14px;border:0;background:var(--g);color:#fff;display:grid;place-items:center;cursor:pointer}.wlc-send:disabled{opacity:.5}
  .wlc-foot{margin:0;padding:4px 14px 12px;color:var(--mu);font-size:.72rem;display:flex;gap:6px;align-items:flex-start}.wlc-foot a{color:var(--g);font-weight:700}
  @media (max-width:520px){.wlc-panel{right:8px;left:8px;width:auto;bottom:86px;height:calc(var(--vh,100vh) - 110px)}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const fab = document.createElement('button'); fab.className = 'wlc-fab'; fab.innerHTML = ICON.spark; fab.setAttribute('aria-label', 'AI Assistant');
  document.body.appendChild(fab);
  let panel = null, busy = false, conv = null;
  window.wlChatAsk = async (q) => { if (!panel) await open(); if (panel?.dataset.ready && q) ask(q); };
  let ask = () => {};
  async function open() {
    if (panel) { panel.remove(); panel = null; fab.innerHTML = ICON.spark; return; }
    if (lang !== 'en' && !Object.keys(dict).length) dict = (await api('/api/public/i18n/' + lang).catch(() => ({ phrases: {} }))).phrases || {};
    const s = await api('/api/assistant/status').catch(() => null);
    panel = document.createElement('div'); panel.className = 'wlc-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', t('AI Assistant'));
    panel.innerHTML = `<header><span class="wlc-spark">${ICON.spark}</span><b>${esc(t('AI Assistant'))}</b><span class="wlc-pill">${esc(t('Powered by WasteLess AI'))}</span><span class="sp"></span>
      <button class="wlc-ib" data-new title="${esc(t('New conversation'))}" aria-label="${esc(t('New conversation'))}">${ICON.newc}</button><button class="wlc-ib" data-x aria-label="${esc(t('Close'))}">${ICON.x}</button></header>
      <div class="wlc-body"></div>
      <form class="wlc-in"><div class="wlc-field"><input maxlength="1000" placeholder="${esc(t('Type your question…'))}" aria-label="${esc(t('Message'))}"/><button type="button" class="wlc-ib" data-mic title="${esc(t('Speak'))}" aria-label="${esc(t('Speak'))}">${ICON.mic}</button></div><button class="wlc-send" aria-label="${esc(t('Send'))}">${ICON.send}</button></form>
      <p class="wlc-foot">${ICON.info}<span>${esc(t('AI can answer general questions and guide you. For account-specific help, please'))} <a href="/?login=1">${esc(t('login'))}</a>.</span></p>`;
    document.body.appendChild(panel); fab.innerHTML = ICON.x;
    const body = panel.querySelector('.wlc-body'), input = panel.querySelector('input'), sendBtn = panel.querySelector('.wlc-send');
    panel.querySelector('[data-x]').onclick = open;
    const live = (el, txt) => { el.textContent = txt; el.insertAdjacentHTML('beforeend', '<i class="wlc-caret" aria-hidden="true"></i>'); body.scrollTop = 1e9; };
    const reveal = (el, full) => new Promise((ok) => {
      const words = String(full).split(/(\s+)/); if (words.length < 12) return ok();
      const step = Math.max(1, Math.ceil(words.length / 36)); let i = 0;
      const tick = () => { i = Math.min(words.length, i + step); live(el, words.slice(0, i).join('')); if (i < words.length) setTimeout(tick, 30); else ok(); }; tick();
    });
    const stream = async (payload, el) => {
      const res = await fetch('/api/assistant/chat/stream', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Lang': lang, 'X-WL-Realm': 'public' }, body: JSON.stringify(payload) });
      if (!res.ok || !/event-stream/.test(res.headers.get('content-type') || '')) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Error'); }
      const rd = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let txt = ''; let done = null;
      const handle = (b) => {
        let name = ''; let data = ''; b.split('\n').forEach((l) => { if (l.startsWith('event:')) name = l.slice(6).trim(); else if (l.startsWith('data:')) data += l.slice(5).trimStart(); });
        let d; try { d = JSON.parse(data); } catch { return; }
        if (name === 'error') throw new Error(d.error || 'Error');
        if (name === 'delta') { txt += d.t; live(el, txt); }
        if (name === 'done') done = d;
      };
      for (;;) { const { value, done: end } = await rd.read(); if (end) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 2); } }
      if (buf.trim()) handle(buf);
      if (!done) throw new Error(t('The answer was cut off. Please try again.'));
      return { ...done, streamed: !!txt };
    };
    const add = (role, text, extra = {}) => {
      const d = document.createElement('div'); d.className = 'wlc-m ' + role + (extra.err ? ' err' : ''); d.textContent = text;
      if (role === 'a' && !extra.typing) {
        if (/register|join/i.test(extra.navigate || '')) d.insertAdjacentHTML('beforeend', `<br><a href="/?register=provider">${esc(t('Register'))} →</a>`);
        if (/donat/i.test(extra.navigate || '')) d.insertAdjacentHTML('beforeend', `<br><a href="/donate">${esc(t('Donate food'))} →</a>`);
        const tools = document.createElement('div'); tools.className = 'wlc-tools';
        if (!extra.err) tools.insertAdjacentHTML('beforeend', `<button type="button" title="${esc(t('Copy'))}" aria-label="${esc(t('Copy'))}" data-copy>${ICON.copy}</button>`);
        if (extra.retry) tools.insertAdjacentHTML('beforeend', `<button type="button" title="${esc(t('Try again'))}" aria-label="${esc(t('Try again'))}" data-retry>${ICON.retry}</button>`);
        tools.onclick = (e) => { if (e.target.closest('[data-copy]')) navigator.clipboard?.writeText(text); if (e.target.closest('[data-retry]')) extra.retry(d); };
        d.appendChild(tools);
      }
      if (extra.typing) d.innerHTML = '<span class="wlc-typing"><i></i><i></i><i></i></span>';
      body.appendChild(d); body.scrollTop = 1e9; return d;
    };
    const hello = () => {
      body.innerHTML = `<div class="wlc-welcome"><span class="wlc-bot">${ICON.bot}</span><div><p class="wlc-hi">${esc(t("Hi! I'm WasteLess AI Assistant. Ask me anything about food waste reduction, demand forecasting, donations or joining our network."))}</p></div></div>
        <div class="wlc-try">${esc(t('Try asking:'))}</div>${SUG.map(([x, i]) => `<button class="wlc-sug" type="button"><i>${i}</i><span>${esc(t(x))}</span>${ICON.chev}</button>`).join('')}`;
      body.onclick = (e) => { const b = e.target.closest('.wlc-sug'); if (b) ask(b.querySelector('span').textContent); };
    };
    if (!s?.enabled || !s.visitor) { add('a', t('The assistant is available after you log in.')); return; }
    const hist = await api('/api/assistant/history').catch(() => ({ messages: [] }));
    conv = hist.conversation?.id || null;
    if (hist.messages.length) hist.messages.forEach((m) => add(m.role === 'user' ? 'u' : 'a', m.content, m.meta || {})); else hello();
    panel.querySelector('[data-new]').onclick = () => { conv = null; hello(); input.focus(); };
    panel.dataset.ready = '1';
    ask = async (q) => {
      if (!q || busy) return; if (body.querySelector('.wlc-welcome')) body.innerHTML = '';
      input.value = ''; add('u', q); busy = true; sendBtn.disabled = true; const w = add('a', '', { typing: true });
      try {
        // v1.24: the answer appears while it is written (Server-Sent Events); a finished built-in answer is shown a little at a time
        const r = await stream({ text: q, page: 'website', ...(conv ? { conversation_id: conv } : {}) }, w);
        conv = r.conversation_id; if (!r.streamed) await reveal(w, r.text); w.remove(); add('a', r.text, { navigate: r.navigate, retry: (el) => { el.remove(); ask(q); } });
      }
      catch (err) { w.remove(); add('a', err.message, { err: true, retry: (el) => { el.remove(); ask(q); } }); }
      finally { busy = false; sendBtn.disabled = false; }
    };
    panel.querySelector('form').onsubmit = (e) => { e.preventDefault(); ask(input.value.trim()); };
    let rec = null;
    panel.querySelector('[data-mic]').onclick = (e) => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition; const btn = e.currentTarget;
      if (!SR) { add('a', t('Voice input is not supported in this browser')); return; }
      if (rec) { rec.stop(); return; }
      rec = new SR(); rec.lang = lang === 'en' ? 'en-IN' : 'hi-IN'; btn.classList.add('rec');
      rec.onresult = (ev) => { input.value = (input.value ? input.value + ' ' : '') + ev.results[0][0].transcript; };
      rec.onend = () => { btn.classList.remove('rec'); rec = null; }; rec.onerror = rec.onend; rec.start();
    };
    input.focus();
  }
  fab.onclick = open;
})();
