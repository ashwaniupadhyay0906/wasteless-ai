// v1.22: Account Security Center — overview cards, two-step verification with QR and backup codes, password with
// strength, devices, sign-in history, recovery, privacy & preferences and a danger zone. Every action calls the API.
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { t, when, LANGS } from '../../lib/i18n.js';
import { THEMES } from '../../lib/theme.js';
import { useLoad, Loader, Card, Badge, Btn, Field, PwInput, FormMsg, useForm, act, toast, confirmAsk, ask, Empty } from '../../ui/kit.jsx';
import { Ic } from '../../ui/icons.jsx';
import { TotpQr } from '../v102/settings.jsx';
import { deviceName, SecurityQuestions } from '../shared/index.jsx';

const NAV = [['sc-overview', '🛡', 'Overview'], ['sc-2fa', '🔐', 'Two-Factor Authentication'], ['sc-pw', '🔑', 'Change Password'], ['sc-dev', '💻', 'Active Sessions'],
  ['sc-log', '🕘', 'Login Activity'], ['sc-rec', '🛟', 'Account Recovery'], ['sc-prefs', '⚙', 'Privacy & Preferences'], ['sc-danger', '🗑', 'Danger Zone']];
const THEME_LABEL = { system: 'System', light: 'Light', dark: 'Dark', night: 'Night', contrast: 'High contrast' };
const REASON = { wrong_password: 'Wrong password', locked: 'Account locked', locked_now: 'Locked after 5 tries', unknown_email: 'Unknown email', wrong_portal: 'Wrong sign-in page', wrong_2fa_code: 'Wrong 6-digit code', google_no_account: 'Google account not linked' };

// password strength: length + kinds of characters (shown only as a guide; the server enforces its own rules)
export function pwStrength(p = '') {
  const rules = [[p.length >= 8, 'At least 8 characters'], [/[A-Z]/.test(p), 'One uppercase letter (A–Z)'], [/[a-z]/.test(p), 'One lowercase letter (a–z)'], [/\d/.test(p), 'One number (0–9)'], [/[^A-Za-z0-9]/.test(p), 'One special character (!@#$%)']];
  const n = rules.filter((r) => r[0]).length + (p.length >= 12 ? 1 : 0);
  return { rules, level: !p ? 0 : n <= 2 ? 1 : n <= 4 ? 2 : n === 5 ? 3 : 4 };
}
export const STRENGTH = ['', 'Weak', 'Fair', 'Good', 'Strong'];
export function StrengthBar({ value }) {
  const s = pwStrength(value);
  return <div className="pw-meter" aria-live="polite"><div className="pw-bars">{[1, 2, 3, 4].map((i) => <i key={i} className={i <= s.level ? `on l${s.level}` : ''} />)}</div><small>{t(STRENGTH[s.level])}</small></div>;
}

export function SecurityCenter({ ctx }) {
  const u = ctx.user;
  const st = useLoad(() => api('/api/account/security'));
  const sess = useLoad(() => api('/api/auth/sessions'));
  const [logF, setLogF] = useState({ status: '', q: '', page: 1 });
  const log = useLoad(() => api(`/api/account/login-activity?per=8&page=${logF.page}${logF.status ? '&status=' + logF.status : ''}${logF.q ? '&q=' + encodeURIComponent(logF.q) : ''}`), [logF.status, logF.q, logF.page]);
  const pw = useForm({ current: '', next: '', confirm: '' });
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const reloadAll = () => { st.reload(); sess.reload(); ctx.reloadMe(); };

  const askPw = (title, submit, danger) => ask({ title, submit, danger, initial: { password: '' }, render: (v, set) => <Field label={t('Current password')}><PwInput autoComplete="current-password" value={v.password} onChange={(e) => set('password', e.target.value)} /></Field> });
  async function start2fa() { const r = await act(() => api('/api/auth/2fa/setup', { method: 'POST' })); if (r) setSetup(r); }
  async function enable2fa() { const r = await act(() => api('/api/auth/2fa/enable', { method: 'POST', body: { code: code.replace(/\s/g, '') } }), t('Two-step verification is on')); if (r) { setCodes(r.recovery_codes); setSetup(null); setCode(''); reloadAll(); } }
  async function disable2fa() { const d = await askPw(t('Turn off two-step verification'), t('Turn off'), true); if (d && await act(() => api('/api/auth/2fa/disable', { method: 'POST', body: d }), t('Two-step verification is off'))) reloadAll(); }
  async function newCodes() {
    if (!await confirmAsk(t('Make new backup codes?'), t('Your old backup codes stop working at once.'), t('Continue'))) return;
    const d = await askPw(t('Confirm with your password'), t('Make new codes')); if (!d) return;
    const r = await act(() => api('/api/auth/2fa/recovery-codes', { method: 'POST', body: d })); if (r) { setCodes(r.recovery_codes); st.reload(); }
  }
  async function revoke(s) { if (await confirmAsk(t('Sign out this device?'), deviceName(s.user_agent), t('Revoke'))) { await act(() => api(`/api/auth/sessions/${s.id}`, { method: 'DELETE' }), t('Device signed out')); sess.reload(); st.reload(); } }
  async function revokeOthers() { if (await confirmAsk(t('Sign out other devices?'), t('Every other browser and phone will need to log in again.'), t('Sign out others'))) { const r = await act(() => api('/api/auth/sessions/revoke-others', { method: 'POST' })); if (r) { toast(t('{n} device(s) signed out', { n: r.revoked })); sess.reload(); st.reload(); } } }
  async function revokeAll() {
    const d = await askPw(t('Log out from all devices, including this one'), t('Log out everywhere'), true);
    if (d && await act(() => api('/api/auth/sessions/revoke-all', { method: 'POST', body: d }))) location.href = u.role === 'admin' ? '/admin' : '/';
  }
  async function delAccount() {
    if (!await confirmAsk(t('Delete your account?'), t('Your name, email, phone, chats and notifications are removed. Records needed for food-safety tracing stay without your name. This cannot be undone.'), t('Continue'), true)) return;
    const d = await ask({ title: t('Delete my account'), submit: t('Delete for ever'), danger: true, initial: { password: '', word: '' },
      validate: (v) => (v.word.trim().toUpperCase() !== 'DELETE' ? t('Type DELETE to confirm') : null),
      render: (v, set) => <><Field label={t('Current password')}><PwInput autoComplete="current-password" value={v.password} onChange={(e) => set('password', e.target.value)} /></Field>
        <Field label={t('Type DELETE to confirm')}><input value={v.word} onChange={(e) => set('word', e.target.value)} /></Field></> });
    if (d && await act(() => api('/api/me/delete', { method: 'POST', body: { password: d.password } }))) location.href = '/';
  }
  const prefs = async (body, msg = t('Saved')) => { if (await act(() => api('/api/account/security-prefs', { method: 'PATCH', body }), msg)) st.reload(); };

  const [allLog, setAllLog] = useState(false);
  const [nav, setNav] = useState('sc-overview');
  const go = (id) => { setNav(id); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const manageQuestions = () => ask({ title: t('Security questions'), submit: t('Close'), initial: {}, render: () => <SecurityQuestions ctx={ctx} /> });
  return <Loader state={st}>{(s) => <div className="sc-wrap">
    <nav className="sc-nav" aria-label={t('Security sections')}>{NAV.map(([id, ic, l]) => <a key={id} href="#security" onClick={(e) => { e.preventDefault(); go(id); }} className={`${id === 'sc-danger' ? 'danger' : ''} ${nav === id ? 'on' : ''}`}><Ic i={ic} size={17} /> {t(l)}</a>)}</nav>
    <div className="sc-body">
      <div className="sc-kpis" id="sc-overview">
        <div className="sc-kpi"><span className="sc-kpi-ic"><Ic i="🛡" size={22} /></span><div><small>{t('Account Security')} <Ic i="ⓘ" size={12} /></small><b>{t(s.level === 'strong' ? 'Strong' : s.level === 'good' ? 'Good' : 'Needs attention')}</b>
          <div className="sc-meter">{Array.from({ length: 4 }, (_, i) => <i key={i} className={i < Math.round((s.score / s.max) * 4) ? 'on' : ''} />)}</div></div></div>
        <div className="sc-kpi"><span className="sc-kpi-ic"><Ic i="🔒" size={22} /></span><div><small>{t('Two-Factor Authentication')}</small><b className={s.two_factor ? 'ok' : 'warn'}>{s.two_factor ? <><Ic i="✅" size={16} /> {t('Enabled')}</> : t('Off')}</b></div></div>
        <div className="sc-kpi"><span className="sc-kpi-ic"><Ic i="🖥" size={22} /></span><div><small>{t('Active Devices')}</small><b>{s.sessions}</b><small className="muted">{t('{n} other device(s)', { n: s.other_sessions })}</small></div></div>
        <div className="sc-kpi"><span className="sc-kpi-ic"><Ic i="📅" size={22} /></span><div><small>{t('Last Successful Login')}</small><b className="sm">{s.last_login ? when(s.last_login.created_at) : '—'}</b><small className="muted">{[s.last_login?.user_agent ? deviceName(s.last_login.user_agent) : '', s.last_login?.location ? t(s.last_login.location) : ''].filter(Boolean).join(' · ')}</small></div></div>
      </div>
      {s.failed_7d > 0 && <div className="alert medium"><span className="ai">⚠</span><div><b>{t('{n} failed sign-in attempt(s) in the last 7 days', { n: s.failed_7d })}</b><br /><small>{t('If this was not you, change your password and turn on two-step verification.')}</small></div></div>}

      <div className="sc-row">
        <Card id="sc-2fa" icon="🔐" title={t('Two-Factor Authentication (2FA)')} sub={t('Add an extra layer of security to your account using an authenticator app.')} right={s.two_factor ? <span className="pf-chip ok">✓ {t('Enabled')}</span> : <span className="pf-chip warn">{t('Off')}</span>}>
          {codes && <div className="alert medium"><span className="ai">🔑</span><div><b>{t('Save these backup codes now')}</b><br /><small>{t('Each code works once if you lose your phone. They will not be shown again.')}</small>
            <div className="codes">{codes.map((c) => <code key={c}>{c}</code>)}</div>
            <div className="actions"><Btn size="sm" onClick={() => { navigator.clipboard?.writeText(codes.join('\n')); toast(t('Copied')); }}>{t('Copy')}</Btn><Btn size="sm" kind="ghost" onClick={() => setCodes(null)}>{t('I saved them')}</Btn></div></div></div>}
          {setup ? <div className="form">
              <div className="sc-2fa-grid"><div className="sc-qr"><TotpQr uri={setup.uri} /></div><div><p className="small">{t('Scan this QR code with Google Authenticator or Microsoft Authenticator, or type the key:')}</p>
                <code className="secret">{setup.secret.match(/.{1,4}/g).join(' ')}</code> <Btn size="sm" onClick={() => { navigator.clipboard?.writeText(setup.secret); toast(t('Copied')); }}>{t('Copy')}</Btn>
                <Field label={t('Enter the 6-digit code the app shows')}><input inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} /></Field></div></div>
              <div className="sc-2fa-btns"><Btn kind="primary" onClick={enable2fa} disabled={code.replace(/\s/g, '').length < 6}>{t('Verify and turn on')}</Btn><Btn onClick={() => setSetup(null)}>{t('Cancel')}</Btn></div></div>
            : <><div className="sc-2fa-grid">
              <div className={`sc-qr ph ${s.two_factor ? 'on' : ''}`} aria-hidden="true"><Ic i={s.two_factor ? '🛡' : '🔐'} size={44} /><small>{t(s.two_factor ? 'Protected' : 'Not set up')}</small></div>
              <ul className="sc-checks">
                <li><Ic i={s.two_factor ? '✅' : '○'} size={18} /><span><b>{t('Authenticator app connected')}</b><small>{t('Google Authenticator / Microsoft Authenticator')}</small></span></li>
                <li><Ic i={s.backup_codes_left ? '✅' : '○'} size={18} /><span><b>{t('Backup codes generated')}</b><small>{t('{n} recovery code(s) available', { n: s.backup_codes_left })}</small></span></li>
                <li><Ic i={s.two_factor ? '✅' : '○'} size={18} /><span><b>{t(s.two_factor ? 'Your account is protected' : 'Your account is not protected yet')}</b><small>{t(s.two_factor ? 'You’ll be asked for a 6-digit code at login.' : 'Even if your password leaks, nobody can sign in without the code from your phone.')}</small></span></li>
              </ul></div>
              <div className="sc-2fa-btns">{s.two_factor ? <><Btn onClick={newCodes}>🔑 {t('New Backup Codes')}</Btn><Btn kind="danger" onClick={disable2fa}>🗑 {t('Disable 2FA')}</Btn></>
                : <Btn kind="primary" onClick={start2fa}>🔐 {t('Set up two-step verification')}</Btn>}</div></>}
        </Card>
        <Card id="sc-pw" icon="🔑" title={t('Change Password')} sub={t('Update your password to keep your account secure.')}>
          <form className="sc-pw" onSubmit={(e) => pw.submit(e, async (v) => {
            if (v.next !== v.confirm) throw new Error(t('The two new passwords do not match'));
            await api('/api/auth/password', { method: 'POST', body: { current: v.current, next: v.next } }); pw.setV({ current: '', next: '', confirm: '' }); sess.reload(); st.reload();
            return t('Password changed. Other devices were signed out.');
          })}>
            <div className="sc-pw-f"><Field label={t('Current password')}><PwInput required autoComplete="current-password" {...pw.bind('current')} /></Field>
              <Field label={t('New password')}><PwInput required minLength={8} autoComplete="new-password" {...pw.bind('next')} /></Field><StrengthBar value={pw.v.next} />
              <Field label={t('Confirm new password')}><PwInput required minLength={8} autoComplete="new-password" {...pw.bind('confirm')} /></Field>
              {pw.v.confirm && pw.v.confirm !== pw.v.next && <small className="form-msg err">{t('The two new passwords do not match')}</small>}</div>
            <div className="pw-rules"><b>{t('Password must have:')}</b>{pwStrength(pw.v.next).rules.map(([ok, l]) => <span key={l} className={ok ? 'ok' : ''}><Ic i={ok ? '✅' : '○'} size={14} /> {t(l)}</span>)}</div>
            <FormMsg msg={pw.msg} /><Btn kind="primary" type="submit" busy={pw.busy} className="sc-pw-btn">🔒 {t('Change Password')}</Btn></form>
        </Card>
      </div>

      <div className="sc-row">
        <Card id="sc-dev" icon="💻" title={t('Active Sessions & Devices')} sub={t('Devices that are currently signed in to your account.')} right={<button type="button" className="pill-btn danger" onClick={revokeOthers}><Ic i="⏻" size={14} /> {t('Logout from all other devices')}</button>}>
          <Loader state={sess}>{({ sessions }) => <div className="tbl-wrap"><table className="tbl sc-tbl"><thead><tr><th>{t('Device & Browser')}</th><th>{t('Location / IP')}</th><th>{t('Last Active')}</th><th>{t('Status')}</th><th>{t('Action')}</th></tr></thead>
            <tbody>{sessions.map((x) => <tr key={x.id}><td><div className="sc-dev"><Ic i={/Android|iPhone|iPad/.test(x.user_agent || '') ? '📱' : '💻'} size={20} /><span><b>{deviceName(x.user_agent)}</b><small>{(x.user_agent || '').match(/(Windows NT [\d.]+|Android [\d.]+|Mac OS X [\d_]+|iPhone OS [\d_]+|Linux)/)?.[0]?.replace(/_/g, '.') || ''}</small></span></div></td>
              <td><span className="sc-ip"><Ic i="📍" size={14} /> <span><b>{x.location ? t(x.location) : t('Unknown location')}</b><small>{x.ip || '—'}</small></span></span></td><td>{when(x.last_seen)}</td>
              <td>{x.current ? <span className="pf-chip ok">{t('Current Device')}</span> : <span className="pf-chip ok soft">{t('Active')}</span>}</td>
              <td>{x.current ? '—' : <button type="button" className="pill-btn danger" onClick={() => revoke(x)}><Ic i="🗑" size={13} /> {t('Revoke')}</button>}</td></tr>)}</tbody></table>
            <p className="muted small">{t('The place comes from the IP address (city when the administrator has added a location file). It can be approximate.')}</p></div>}</Loader>
        </Card>
        <Card id="sc-log" icon="🕘" title={t('Login Activity')} sub={t('Your recent login history and security events.')} right={<button type="button" className="pill-btn" onClick={() => setAllLog(!allLog)}>{t(allLog ? 'Show less' : 'View All')} →</button>}>
          {allLog && <div className="sc-logf"><select value={logF.status} onChange={(e) => setLogF({ ...logF, status: e.target.value, page: 1 })} aria-label={t('Filter')}><option value="">{t('All')}</option><option value="success">{t('Successful')}</option><option value="failed">{t('Failed')}</option></select>
            <input type="search" placeholder={t('Search IP or device…')} onKeyDown={(e) => { if (e.key === 'Enter') setLogF({ ...logF, q: e.target.value.trim(), page: 1 }); }} aria-label={t('Search')} /></div>}
          <Loader state={log}>{(l) => l.items.length ? <><ul className="sc-loglist">{(allLog ? l.items : l.items.slice(0, 4)).map((x) => <li key={x.id} className={x.success ? '' : 'bad'}><span className="sc-lg-ic"><Ic i={x.success ? '✅' : '⚠'} size={18} /></span>
            <span><b>{t(x.success ? 'Successful login' : 'Failed login attempt')}{x.suspicious ? <Badge s="rejected">{t('unknown address')}</Badge> : null}</b><small>{deviceName(x.user_agent)} · {x.location ? t(x.location) : t('Unknown location')} · {x.ip || '—'}{x.method !== 'password' ? ` · ${t(x.method === '2fa' ? 'with 2FA code' : x.method)}` : ''}{!x.success && x.reason ? ` · ${t(REASON[x.reason] || x.reason)}` : ''}</small></span><small>{when(x.created_at)}</small></li>)}</ul>
            {allLog && l.pages > 1 && <div className="nc-pages"><button type="button" className="pg-btn" disabled={l.page <= 1} onClick={() => setLogF({ ...logF, page: l.page - 1 })}>‹</button><span className="muted small">{l.page} / {l.pages}</span><button type="button" className="pg-btn" disabled={l.page >= l.pages} onClick={() => setLogF({ ...logF, page: l.page + 1 })}>›</button></div>}</>
            : <Empty icon="🕘" title={t('No sign-ins recorded yet')} text={t('Sign-ins are recorded from this version onwards.')} />}</Loader>
        </Card>
      </div>

      <div className="sc-row">
        <Card id="sc-rec" icon="🛟" title={t('Account Recovery')} sub={t('Set up recovery options to regain access to your account if needed.')} right={<button type="button" className="pill-btn" onClick={async () => { const d = await ask({ title: t('Recovery email'), submit: t('Save'), initial: { recovery_email: s.recovery.email || '' }, render: (v, set) => <Field label={t('Email address')} hint={t('A second address, not your sign-in email.')}><input type="email" value={v.recovery_email} onChange={(e) => set('recovery_email', e.target.value)} /></Field> }); if (d) prefs({ recovery_email: d.recovery_email.trim() }); }}>✎ {t('Edit')}</button>}>
          <ul className="sc-rec">
            <li><Ic i="✉" size={18} /><b>{t('Recovery Email')}</b><span className="sc-rv">{s.recovery.email || t('Not set')}</span>{s.recovery.email ? <span className="pf-chip warn">{t('Not verified')}</span> : <span />}</li>
            <li><Ic i="📞" size={18} /><b>{t('Recovery Phone')}</b><span className="sc-rv">{s.recovery.phone || t('Not set')}</span>{s.recovery.phone ? <span className={`pf-chip ${s.recovery.phone_verified ? 'ok' : 'warn'}`}>{t(s.recovery.phone_verified ? 'Verified' : 'Not verified')}</span> : <a className="pill-btn" href="#me">{t('Add')}</a>}</li>
            <li><Ic i="❓" size={18} /><b>{t('Security Questions')}</b><span className="sc-rv">{t(s.recovery.questions ? '2 questions set' : 'Not set')}</span><button type="button" className="pill-btn" onClick={manageQuestions}>{t('Manage')}</button></li>
            {s.two_factor && <li><Ic i="🔑" size={18} /><b>{t('Backup codes')}</b><span className="sc-rv">{t('{n} recovery code(s) left', { n: s.backup_codes_left })}</span><span /></li>}
          </ul>
        </Card>
        <Card id="sc-prefs" icon="⚙" title={t('Privacy & Preferences')} sub={t('Personalize your account, notifications and platform experience.')}>
          <div className="pf-pref"><span><Ic i="🔔" size={16} /> {t('Email Notifications')}</span><div className="sc-pref-r"><small className="muted">{t('Security alerts, login activity and important updates')}</small><label className="switch"><input type="checkbox" checked={s.prefs.security_alerts} onChange={(e) => prefs({ security_alerts: e.target.checked })} aria-label={t('Email Notifications')} /><i /></label></div></div>
          <div className="pf-pref"><span><Ic i="☾" size={16} /> {t('Theme')}</span><div className="seg seg3">{[['light', '☀'], ['dark', '☾'], ['system', '🖥']].map(([x, ic]) => <button type="button" key={x} className={ctx.theme === x ? 'on' : ''} onClick={() => ctx.changeTheme(x)}><Ic i={ic} size={14} /> {t(THEME_LABEL[x])}</button>)}</div></div>
          <div className="pf-pref"><span><Ic i="🌐" size={16} /> {t('Language')}</span><select value={ctx.lang} onChange={(e) => ctx.setLang(e.target.value)}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></div>
          <div className="pf-pref"><span><Ic i="⏱" size={16} /> {t('Session Timeout')}</span><div className="sc-pref-r"><small className="muted">{t('Automatically log out after inactivity')}</small><select value={s.prefs.session_timeout_min} onChange={(e) => prefs({ session_timeout_min: +e.target.value })}>{[[0, 'Never'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [240, '4 hours']].map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select></div></div>
        </Card>
      </div>
      <Card id="sc-danger" icon="🗑" title={t('Danger Zone')} className="sc-danger">
        <div className="np-row"><Ic i="⬇" size={17} /><span><b>{t('Download my data')}</b><small className="muted">{t('A copy of your account data as a file.')}</small></span><a className="btn btn-sm" href="/api/me/export" download>{t('Download')}</a></div>
        <div className="np-row"><Ic i="⏻" size={17} /><span><b>{t('Logout from all devices')}</b><small className="muted">{t('Every device including this one is signed out.')}</small></span><Btn kind="danger" onClick={revokeAll}>{t('Log out everywhere')}</Btn></div>
        <div className="np-row"><Ic i="🗑" size={17} /><span><b>{t('Delete account')}</b><small className="muted">{t('Needs your password and typing DELETE.')}</small></span><Btn kind="danger" onClick={delAccount}>{t('Delete account')}</Btn></div>
      </Card>
    </div>
  </div>}</Loader>;
}
