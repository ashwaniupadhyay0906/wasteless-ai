// v1.11: Admin → Appearance. One style for every panel and the website, screen density, and the preloader.
// Clicking a choice previews it at once on this screen; "Save" makes it the look for everyone.
import { useState, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { t } from '../../lib/i18n.js';
import { useLoad, Loader, Card, Btn, act, toast, Grid } from '../../ui/kit.jsx';

// v1.12: each style has its own colours AND its own layout (sidebar / header shape). Layout names match preloader.js.
const LAYOUT_NAME = { standard: 'Sidebar', floating: 'Floating sidebar', rail: 'Icon rail', topnav: 'Top menu', twolevel: 'Two-level menu' };
const STYLES = [
  { key: 'classic', layout: 'standard', name: 'Classic Green', text: 'The original WasteLess look. Uses your brand colours from Logo & branding.', sw: ['#063a31', '#a3f060', '#eef5f2'] },
  { key: 'premium', layout: 'floating', name: 'Premium Gold', text: 'Charcoal and gold, floating sidebar, serif headings. Calm and upmarket.', sw: ['#0e0f13', '#d9b25f', '#f7f4ee'] },
  { key: 'minimal', layout: 'rail', name: 'Soft Minimal', text: 'Slim icon rail that opens on hover, borderless cards, lots of space.', sw: ['#ffffff', '#a3f060', '#f6f7f6'] },
  { key: 'saffron', layout: 'topnav', name: 'Warm Saffron', text: 'Menu across the top with drop-downs, warm saffron and maroon. Festive.', sw: ['#4a1a12', '#ff9f1c', '#fff7ee'] },
  { key: 'glass', layout: 'floating', name: 'Glass', text: 'Floating frosted sidebar and header on a soft colour field.', sw: ['#0a3442', '#7ee3ff', '#e9f7fb'] },
  { key: 'corporate', layout: 'twolevel', name: 'Clean Corporate', text: 'Two-level menu: group icons on the left, pages beside them. Square, formal.', sw: ['#0f1f3a', '#5aa9ff', '#f3f5f9'] },
  { key: 'royal', layout: 'standard', name: 'Royal Ivory', text: 'Ivory sidebar with gold edges, maroon accents, paper-like cards. Classic.', sw: ['#f3ead6', '#7a1f2b', '#f8f3e8'] },
  { key: 'neon', layout: 'rail', name: 'Midnight Neon', text: 'Near-black with glowing neon accents and an icon rail. Best in Dark.', sw: ['#05050a', '#39ff9f', '#0e0f17'] },
  { key: 'earth', layout: 'standard', name: 'Nature Earth', text: 'Wide brown sidebar, olive green, round pill menu. Warm and natural.', sw: ['#3b2f22', '#6a8f3a', '#f3efe6'] },
  { key: 'bento', layout: 'topnav', name: 'Bento Grid', text: 'Black top menu, lime accent, big rounded tiles with a bento dashboard.', sw: ['#0d0d0f', '#c6ff3d', '#f2f2f4'] },
  { key: 'compact', layout: 'standard', name: 'Compact Pro', text: 'Narrow sidebar, one-line menu, tight spacing: the most on one screen.', sw: ['#111827', '#22c55e', '#f6f7f9'] },
  { key: 'ocean', layout: 'floating', name: 'Ocean Calm', text: 'Floating blue sidebar, round pills, soft wave in the welcome banner.', sw: ['#073b52', '#1fb6c9', '#eef6fb'] },
];
const SPEEDS = [{ key: 'slow', name: 'Slow' }, { key: 'normal', name: 'Normal' }, { key: 'fast', name: 'Fast' }];
const PL_GROUPS = [['food', 'Food'], ['nature', 'Nature'], ['brand', 'Logo and motion']];
const DENS = [
  { key: 'comfortable', name: 'Comfortable', text: 'Everything at full size (100%).' },
  { key: 'compact', name: 'Compact', text: 'Like 90% browser zoom.' },
  { key: 'dense', name: 'Dense', text: 'Like 80% browser zoom: more fits on the screen.' },
];
const MODES = [
  { key: 'once', name: 'Once per visit', text: 'Shown when the website or panel is first opened in a browser tab session. Recommended.' },
  { key: 'always', name: 'Every page load', text: 'Shown on every full page load (not on moving between panel pages).' },
  { key: 'off', name: 'Off', text: 'No preloader.' },
];

function Choice({ on, onClick, children, className = '' }) {
  return <button type="button" className={`ap-choice ${className}${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>{children}</button>;
}

function Appearance({ ctx }) {
  const st = useLoad(() => api('/api/public/appearance'));
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (st.data && !v) setV(st.data); }, [st.data]);
  // preview on this screen only; leaving the page without saving puts the saved look back
  useEffect(() => { if (v) window.wlApplyAppearance?.(v, false); }, [v?.style, v?.density]);
  useEffect(() => () => { const saved = ctx.branding?.appearance; if (saved) window.wlApplyAppearance?.(saved); }, []);
  const P = window.WL_PRELOADERS || {};
  const KEYS = ['style', 'density', 'preloader', 'preloader_mode', 'preloader_speed', 'preloader_brand'];
  const dirty = v && st.data && KEYS.some((k) => v[k] !== st.data[k]);
  const plHtml = (k) => (window.wlPreloaderMarkup ? window.wlPreloaderMarkup(k, v) : '');
  const save = async () => {
    setBusy(true);
    const r = await act(() => api('/api/admin/appearance', { method: 'PATCH', body: Object.fromEntries(KEYS.map((k) => [k, v[k]])) }));
    setBusy(false);
    if (r) { window.wlApplyAppearance?.(r.appearance); ctx.setBranding({ ...ctx.branding, appearance: r.appearance }); st.reload(); toast(t('Appearance saved for everyone')); }
  };
  return <Loader state={st}>{() => !v ? null : <>
    <Card title={t('Style')} right={<div className="actions">{dirty && <Btn size="sm" onClick={() => setV(st.data)}>{t('Undo changes')}</Btn>}<Btn kind="primary" size="sm" busy={busy} disabled={!dirty} onClick={save}>{t('Save for everyone')}</Btn></div>}>
      <p className="muted small">{t('One style changes every panel (admin, food provider, NGO) and the website together. Click to preview on this screen; nothing changes for others until you save. Pages, buttons and forms stay where they are, and every style works in Light, Dark and Night, on phones, and in every language. High contrast mode always keeps its own colours.')}</p>
      <div className="ap-grid">{STYLES.map((s) => <Choice key={s.key} on={v.style === s.key} onClick={() => setV({ ...v, style: s.key })} className="ap-style">
        <span className={`ap-mini ap-l-${s.layout}`} aria-hidden="true" style={{ '--m-side': s.sw[0], '--m-acc': s.sw[1], '--m-bg': s.sw[2] }}><i className="m-side" /><span className="m-main"><b /><em /><em /><em /></span></span>
        <strong>{t(s.name)}</strong><span className="ap-tag">{t(LAYOUT_NAME[s.layout])}</span><small>{t(s.text)}</small></Choice>)}</div>
    </Card>
    <Grid cols={2}>
      <Card title={t('Screen density')}>
        <p className="muted small">{t('How much fits on a wide screen (1100 px and wider). Phones and tablets always use full size, and each person can still enlarge text in Security & preferences.')}</p>
        <div className="ap-list">{DENS.map((d) => <Choice key={d.key} on={v.density === d.key} onClick={() => setV({ ...v, density: d.key })}><strong>{t(d.name)}</strong><small>{t(d.text)}</small></Choice>)}</div>
      </Card>
      <Card title={t('When to show the preloader')}>
        <div className="ap-list">{MODES.map((m) => <Choice key={m.key} on={v.preloader_mode === m.key} onClick={() => setV({ ...v, preloader_mode: m.key })}><strong>{t(m.name)}</strong><small>{t(m.text)}</small></Choice>)}</div>
        <p className="muted small">{t('The preloader has no text and no fake percentage. It disappears as soon as the page is ready (at most 3.5 seconds), and people who turned off animations on their device see a still picture.')}</p>
      </Card>
    </Grid>
    <Card title={t('Preloader')} right={<Btn size="sm" onClick={() => window.wlPreviewPreloader?.(v.preloader, v)}>⛶ {t('See full screen')}</Btn>}>
      <p className="muted small">{t('Click a preloader to choose it, then press Save for everyone. The colours follow the chosen style and theme.')}</p>
      <div className="ap-pl-opts">
        <div className="seg" role="group" aria-label={t('Speed')}><span className="muted small">{t('Speed')}</span>{SPEEDS.map((x) => <button key={x.key} type="button" className={v.preloader_speed === x.key ? 'on' : ''} onClick={() => setV({ ...v, preloader_speed: x.key })}>{t(x.name)}</button>)}</div>
        <label className="check"><input type="checkbox" checked={v.preloader_brand !== false} onChange={(e) => setV({ ...v, preloader_brand: e.target.checked })} /> <span>{t('Show the site name under the animation')}</span></label>
      </div>
      {PL_GROUPS.map(([g, label]) => <div key={g} className="ap-pl-group"><h3>{t(label)}</h3>
        <div className="ap-pl-grid">{Object.entries(P).filter(([, p]) => p.group === g).map(([k, p]) => { const n = Object.keys(P).indexOf(k) + 1; return <Choice key={k} on={v.preloader === k} onClick={() => setV({ ...v, preloader: k })} className="ap-pl">
          <span className="pl-prev" dangerouslySetInnerHTML={{ __html: plHtml(k) }} />
          <span className="ap-pl-name"><span className="ap-num">{String(n).padStart(2, '0')}</span><strong>{t(p.name)}</strong></span>
          {st.data.preloader === k && <span className="ap-active">{t('Active')}</span>}
          <span className="ap-pl-full" role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); window.wlPreviewPreloader?.(k, v); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); window.wlPreviewPreloader?.(k, v); } }}>⛶ {t('Full screen')}</span>
        </Choice>; })}</div></div>)}
      {!Object.keys(P).length && <p className="muted">{t('Preloaders could not be loaded. Reload the page.')}</p>}
    </Card>
    {dirty && <div className="ap-savebar"><span>{t('You are previewing unsaved changes.')}</span><Btn size="sm" onClick={() => setV(st.data)}>{t('Undo changes')}</Btn><Btn kind="primary" size="sm" busy={busy} onClick={save}>{t('Save for everyone')}</Btn></div>}
  </>}</Loader>;
}

export const appearancePage = { key: 'appearance', title: 'Appearance', icon: '✨', Comp: Appearance, perm: 'branding' };
