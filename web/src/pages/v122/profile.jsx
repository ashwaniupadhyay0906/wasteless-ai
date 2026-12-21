// v1.22: My Profile — one page for every panel. Personal details, photo, email / phone verification, the
// organisation's own fields for food providers and NGOs, role & permissions, activity and preferences.
import { useEffect, useState } from 'react';
import { api, fileToB64 } from '../../lib/api.js';
import { t, when, LANGS } from '../../lib/i18n.js';
import { THEMES } from '../../lib/theme.js';
import { useLoad, Loader, Card, Badge, Btn, Field, FormMsg, useForm, act, toast, ask, confirmAsk } from '../../ui/kit.jsx';
import { TabBar } from '../../ui/blocks.jsx';
import { Ic } from '../../ui/icons.jsx';
import { ADMIN_PERMS, ROLE_NAMES } from '../../App.jsx';

const ORG_TYPE = { restaurant: 'Restaurant', hotel: 'Hotel', canteen: 'Canteen', caterer: 'Caterer', hostel_mess: 'Hostel / mess', temple: 'Temple / langar', ngo: 'NGO', shelter: 'Shelter', food_bank: 'Food bank', community_kitchen: 'Community kitchen' };
const PERM = { users: 'User management', orgs: 'Organisation verification', documents: 'Documents', resets: 'Password resets', reports: 'Reports & analytics', map: 'Live map', stories: 'Stories', messages: 'Messages',
  complaints: 'Complaints', support: 'Support inbox', announcements: 'Announcements', listings: 'Listings & pickups', cms: 'Website content', releases: 'Software updates', branding: 'Branding', translations: 'Languages',
  holidays: 'Holiday calendar', studio: 'AI Studio', ml: 'Models & training', research: 'Research', geo: 'Countries & cities', emergency: 'Emergency mode', impact: 'City dashboard', social: 'Social media', inspect: 'Food safety inspection' };
const THEME_LABEL = { system: 'System', light: 'Light', dark: 'Dark', night: 'Night', contrast: 'High contrast' };
const TZS = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];

async function verifyFlow(kind, newEmail) {
  const path = kind === 'email' ? '/api/profile/verify-email' : '/api/profile/verify-phone';
  const sent = await act(() => api(path, { method: 'POST', body: { step: 'send', ...(newEmail ? { new_email: newEmail } : {}) } }));
  if (!sent) return false;
  const d = await ask({ title: t('Enter the 6-digit code'), text: t(kind === 'email' ? 'We sent a code to {x}.' : 'We sent a code by SMS to your phone.', { x: newEmail || '' }), submit: t('Verify'), initial: { code: '' },
    validate: (v) => (!/^\d{6}$/.test(v.code.trim()) ? t('Enter the 6 digits') : null),
    render: (v, set) => <Field label={t('Code')}><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={v.code} onChange={(e) => set('code', e.target.value)} /></Field> });
  if (!d) return false;
  return !!(await act(() => api(path, { method: 'POST', body: { step: 'confirm', code: d.code.trim() } }), t('Verified')));
}

export function MyProfile({ ctx }) {
  const st = useLoad(() => api('/api/profile/me'));
  const act7 = useLoad(() => api('/api/profile/activity?per=6'));
  const sec = useLoad(() => api('/api/account/security').catch(() => null));
  const [tab, setTab] = useState('overview');
  const [edit, setEdit] = useState(false);
  const f = useForm({ name: '', phone: '', address: '', timezone: '', city: '', state: '', country: '', date_of_birth: '' });
  useEffect(() => { if (st.data) { const u = st.data.user; f.setV({ name: u.name || '', phone: u.phone || '', address: u.address || '', timezone: u.timezone || '', city: u.city || '', state: u.state || '', country: u.country || '', date_of_birth: u.date_of_birth || '' }); } }, [st.data]); // eslint-disable-line
  const refresh = () => { st.reload(); act7.reload(); ctx.reloadMe(); };
  async function photo(e) {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { toast(t('Use a PNG, JPG or WEBP photo'), 'warn'); return; }
    if (file.size > 2 * 1048576) { toast(t('Photo must be 2 MB or smaller'), 'warn'); return; }
    if (await act(async () => api('/api/profile/avatar', { method: 'POST', body: { filename: file.name, data: await fileToB64(file) } }), t('Photo saved'))) refresh();
  }
  async function changeEmail() {
    const d = await ask({ title: t('Change sign-in email'), submit: t('Send code'), initial: { email: '' }, text: t('We send a 6-digit code to the new address. The email changes only after you enter it.'),
      render: (v, set) => <Field label={t('New email address')}><input type="email" value={v.email} onChange={(e) => set('email', e.target.value)} /></Field> });
    if (d && d.email.trim() && await verifyFlow('email', d.email.trim())) refresh();
  }
  return <Loader state={st}>{({ user: u, org, verification }) => {
    const role = u.role === 'admin' ? t(ROLE_NAMES[u.admin_role || 'super']) : t(u.role === 'ngo' ? 'NGO / partner' : 'Food provider') + (u.org_role ? ` · ${t(u.org_role)}` : '');
    const perms = u.role === 'admin' ? (ADMIN_PERMS[u.admin_role || 'super'] || []) : [];
    const initials = u.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    const s = sec.data;
    return <div className="pf-wrap">
      <div className="pf-side">
        <Card className="pf-card">
          <div className="pf-cover" aria-hidden="true"><svg viewBox="0 0 340 110" preserveAspectRatio="xMidYMid slice"><path d="M0 110C30 60 80 40 130 60 90 75 50 95 0 110z" fill="#7bd148" opacity=".7" /><path d="M250 0c40 10 70 40 90 80-40-10-75-40-90-80z" fill="#5cbf3a" opacity=".75" /><path d="M210 110c10-50 50-90 110-100-20 50-60 90-110 100z" fill="#3fa535" opacity=".55" /><path d="M20 0c30 30 40 60 30 100C30 70 15 40 20 0z" fill="#a4f05a" opacity=".8" /></svg></div>
          <div className="pf-photo">{u.has_avatar ? <img src={`/api/profile/avatar/${u.id}?v=${u.avatar_media_id}`} alt="" /> : <span>{initials}</span>}
            <label className="pf-cam" title={t('Change photo')}><Ic i="📷" size={16} /><input type="file" hidden accept=".png,.jpg,.jpeg,.webp" onChange={photo} aria-label={t('Change photo')} /></label></div>
          <h2>{u.name}</h2><p className="muted">{role}{org ? ` · ${org.name}` : ''}</p>
          {(u.role === 'admin' || org?.verified) ? <span className="pf-ver"><Ic i="✅" size={15} /> {t(u.role === 'admin' ? 'Administrator account' : 'Verified organisation')}</span> : org ? <span className="pf-ver pend"><Ic i="⏳" size={15} /> {t('Verification pending')}</span> : null}
          {u.has_avatar && <button type="button" className="linkish small" onClick={async () => { if (await confirmAsk(t('Remove your photo?'), '', t('Remove'))) { await act(() => api('/api/profile/avatar', { method: 'DELETE' })); refresh(); } }}>{t('Remove photo')}</button>}
          <dl className="pf-dl">
            <div><dt><Ic i="🆔" size={15} /> {t('Account ID')}</dt><dd>{u.account_id}</dd></div>
            <div><dt><Ic i="✉" size={15} /> {t('Email')}</dt><dd>{u.email} {u.email_verified ? <Badge s="approved">{t('Verified')}</Badge> : null}</dd></div>
            <div><dt><Ic i="📱" size={15} /> {t('Phone')}</dt><dd>{u.phone || '—'} {u.phone && u.phone_verified ? <Badge s="approved">{t('Verified')}</Badge> : null}</dd></div>
            <div><dt><Ic i="📅" size={15} /> {t('Member since')}</dt><dd>{when(u.created_at)}</dd></div>
            <div><dt><Ic i="●" size={15} /> {t('Status')}</dt><dd><Badge s={u.status === 'active' ? 'approved' : 'pending'}>{t(u.status)}</Badge></dd></div>
          </dl>
          <Btn kind="primary" className="pf-edit" onClick={() => { setTab('overview'); setEdit(true); }}>✎ {t('Edit Profile')}</Btn>
        </Card>
        <Card icon="⚡" title={t('Quick Actions')}>
          <div className="pf-quick">
            <a href="#security"><Ic i="🔑" size={17} /><span>{t('Change password')}</span><b>›</b></a>
            <a href="#security"><Ic i="🔐" size={17} /><span>{t('Two-Factor Authentication (2FA)')}</span>{s && <Badge s={s.two_factor ? 'approved' : 'pending'}>{t(s.two_factor ? 'Enabled' : 'Off')}</Badge>}<b>›</b></a>
            <a href="#security"><Ic i="💻" size={17} /><span>{t('Active sessions')}</span>{s && <Badge s="active">{t('{n} device(s)', { n: s.sessions })}</Badge>}<b>›</b></a>
            <a href="#security"><Ic i="⚙" size={17} /><span>{t('Security & preferences')}</span><b>›</b></a>
            <a href="#notifications"><Ic i="🔔" size={17} /><span>{t('Notifications')}</span><b>›</b></a>
          </div>
        </Card>
      </div>
      <div className="pf-main">
        <div className="pf-tabs" role="tablist">{[['overview', '👤', 'Profile Overview'], ['role', '🛡', 'Role & Permissions'], ['activity', '📊', 'Activity'], ['prefs', '⚙', 'Preferences']].map(([k, ic, l]) =>
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><Ic i={ic} size={17} /> {t(l)}</button>)}</div>
        {tab === 'overview' && <>
          <Card icon="👤" title={t('Personal Information')} sub={t('Your basic profile and contact details.')} right={!edit && <Btn size="sm" onClick={() => setEdit(true)}>✎ {t('Edit')}</Btn>}>
            <form className="pf-form" onSubmit={(e) => f.submit(e, async (v) => { await api('/api/profile/me', { method: 'PATCH', body: v }); setEdit(false); refresh(); return t('Saved'); })}>
              <div className="pf-col">
                <PfField icon="👤" label={t('Full Name') + ' *'} edit={edit} input={<input required minLength={2} maxLength={80} {...f.bind('name')} />} value={u.name} />
                <PfField icon="✉" label={t('Email Address') + ' *'} edit={false} value={u.email} tag={u.email_verified ? 'Verified' : null}
                  action={!u.email_verified ? <button type="button" className="linkish small" disabled={!verification.email_codes} title={verification.email_codes ? '' : t('Email is not connected yet')} onClick={async () => { if (await verifyFlow('email')) refresh(); }}>{t('Verify')}</button>
                    : <button type="button" className="linkish small" disabled={!verification.email_codes} title={verification.email_codes ? '' : t('Email is not connected yet')} onClick={changeEmail}>{t('Change')}</button>} />
                <PfField icon="📅" label={t('Date of Birth (Optional)')} edit={edit} input={<input type="date" max={new Date().toISOString().slice(0, 10)} {...f.bind('date_of_birth')} />} value={u.date_of_birth ? new Date(u.date_of_birth + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''} />
              </div>
              <div className="pf-col">
                <PfField icon="📞" label={t('Phone Number') + (u.role === 'admin' ? '' : ' *')} edit={edit} input={<input inputMode="tel" maxLength={20} placeholder="+91 98xxxxxxxx" {...f.bind('phone')} />} value={u.phone}
                  tag={u.phone && u.phone_verified ? 'Verified' : null} action={u.phone && !u.phone_verified && !edit ? <button type="button" className="linkish small" disabled={!verification.sms_codes} title={verification.sms_codes ? '' : t('SMS is not connected yet')} onClick={async () => { if (await verifyFlow('phone')) refresh(); }}>{t('Verify')}</button> : null} />
                <PfField icon="📍" label={t('Address')} edit={edit} input={<input maxLength={200} {...f.bind('address')} />} value={u.address} />
                <div className="pf-3">
                  <PfField label={t('City')} edit={edit} input={<input maxLength={60} {...f.bind('city')} />} value={u.city} />
                  <PfField label={t('State')} edit={edit} input={<input maxLength={60} {...f.bind('state')} />} value={u.state} />
                  <PfField label={t('Country')} edit={edit} input={<input maxLength={60} list="pf-countries" {...f.bind('country')} />} value={u.country} />
                  <datalist id="pf-countries"><option value="India" /><option value="Nepal" /><option value="Bangladesh" /><option value="Sri Lanka" /><option value="United Arab Emirates" /></datalist>
                </div>
              </div>
              {edit && <div className="pf-formfoot"><FormMsg msg={f.msg} /><div className="actions"><Btn kind="primary" type="submit" busy={f.busy}>{t('Save Changes')}</Btn><Btn onClick={() => { setEdit(false); st.reload(); }}>{t('Cancel')}</Btn></div>
                <small className="muted">{t('Changing the phone number removes the “verified” mark until you verify again. Your role and account status are set by the administrator.')}</small></div>}
            </form>
          </Card>
          <div className="sc-row">
            <RoleCard u={u} role={role} perms={perms} onAll={() => setTab('role')} />
            <Card icon="📈" title={t('Account Activity')} sub={t('Your recent account activity and login details.')} right={<button type="button" className="pill-btn" onClick={() => setTab('activity')}>{t('View All')} →</button>}>
              <Loader state={act7}>{({ items }) => items.length ? <ul className="pf-tl">{items.slice(0, 4).map((x, i) => <li key={i}><b>{t(x.label)}</b>{i === 0 && x.action === 'login' && <span className="pf-cur">{t('Current')}</span>}<small>{when(x.created_at)}{x.location ? ` · ${t(x.location)}` : ''}{x.ip ? ` · ${x.ip}` : ''}</small></li>)}</ul> : <p className="muted small">{t('No activity recorded yet.')}</p>}</Loader>
            </Card>
          </div>
          <div className="sc-row">
            <PrefsCard ctx={ctx} u={u} />
            <Card icon="🔒" title={t('Account Security Summary')} sub={t('A quick view of your account protection.')} right={<a className="pill-btn" href="#security">{t('Manage Security')} →</a>}>
              {s ? <div className="pf-sec"><div><Ic i="🔐" size={24} /><small>{t('2FA Status')}</small><span className={`pf-chip ${s.two_factor ? 'ok' : 'warn'}`}>{t(s.two_factor ? 'Enabled' : 'Off')}</span></div>
                <div><Ic i="💻" size={24} /><small>{t('Active Sessions')}</small><b>{t('{n} device(s)', { n: s.sessions })}</b></div>
                <div><Ic i="🛡" size={24} /><small>{t('Account Safety')}</small><b>{t(s.level === 'strong' ? 'Strong' : s.level === 'good' ? 'Good' : 'Needs attention')}</b><div className="sc-meter">{Array.from({ length: s.max }, (_, i) => <i key={i} className={i < s.score ? 'on' : ''} />)}</div></div></div> : <p className="muted small">…</p>}
            </Card>
          </div>
          {org && <OrgCard u={u} org={org} />}
        </>}
        {tab === 'role' && <RoleCard u={u} role={role} perms={perms} full />}
        {tab === 'activity' && <Card icon="📈" title={t('Account Activity')}><ActivityFull /></Card>}
        {tab === 'prefs' && <PrefsCard ctx={ctx} u={u} full />}
      </div>
    </div>;
  }}</Loader>;
}
function PfField({ icon, label, edit, input, value, tag, action }) {
  return <div className="pf-f"><span className="pf-fl">{label}</span>
    <div className={`pf-box ${edit ? 'ed' : ''}`}>{icon && <Ic i={icon} size={16} />}{edit && input ? input : <span className="pf-val">{value || '—'}</span>}{tag && <span className="pf-chip ok">{t(tag)}</span>}{action}</div></div>;
}
function RoleCard({ u, role, perms, onAll, full }) {
  const list = u.role === 'admin' ? (perms.includes('*') ? Object.keys(PERM) : perms) : [];
  return <Card icon="🛡" title={t('Role & Permissions')} sub={t('Your role, access level and assigned permissions.')} right={<span className="pf-rolepill">{role}</span>}>
    <dl className="pf-kv"><div><dt>{t('Role')}</dt><dd>{u.role === 'admin' ? '👑 ' : ''}{role}</dd></div>
      <div><dt>{t('Access Level')}</dt><dd>{u.role === 'admin' ? t(perms.includes('*') ? 'Full Platform Access' : 'Limited admin access') : t(u.org_role === 'manager' ? 'Manager — can change organisation settings and staff' : 'Staff — daily work, no settings')}</dd></div>
      <div><dt>{t('Key Permissions')}</dt><dd><div className="pf-chips">{u.role === 'admin' ? (full ? list : list.slice(0, 4)).map((p) => <span key={p} className="chip">{t(PERM[p] || p)}</span>)
        : <span className="chip">{t(u.role === 'ngo' ? 'Own organisation: pickups, donor offers, receipts' : 'Own organisation: food log, forecast, listings, pickups')}</span>}</div></dd></div></dl>
    {!full && u.role === 'admin' && list.length > 4 && <button type="button" className="linkish" onClick={onAll}>{t('View All Permissions')} →</button>}
    {full && <p className="muted small">{t('Only an administrator can change a role or account status.')} {u.role !== 'admin' && t('Food providers and NGOs see the pages of their own organisation only. Data of other organisations is never shown.')}</p>}
  </Card>;
}
function PrefsCard({ ctx, u, full }) {
  const [np, setNp] = useState(null);
  useEffect(() => { api('/api/notifications/preferences').then(setNp).catch(() => {}); }, []);
  const tz = async (v) => { if (await act(() => api('/api/profile/me', { method: 'PATCH', body: { timezone: v } }), t('Saved'))) ctx.reloadMe(); };
  return <Card icon="⚙" title={t('Preferences')} sub={t('Personalize your platform experience.')}>
    <div className="pf-pref"><span>{t('Language')}</span><select value={ctx.lang} onChange={(e) => ctx.setLang(e.target.value)}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></div>
    <div className="pf-pref"><span>{t('Theme')}</span><div className="seg seg3">{[['light', '☀'], ['dark', '☾'], ['system', '🖥']].map(([x, ic]) => <button type="button" key={x} className={ctx.theme === x ? 'on' : ''} onClick={() => ctx.changeTheme(x)}><Ic i={ic} size={14} /> {t(THEME_LABEL[x])}</button>)}</div></div>
    <div className="pf-pref"><span>{t('Timezone')}</span><select defaultValue={u.timezone || ''} onChange={(e) => tz(e.target.value)}><option value="">{t('Same as my country')}</option>{TZS.map((z) => <option key={z} value={z}>{z === 'Asia/Kolkata' ? '(GMT+05:30) India Standard Time' : z}</option>)}</select></div>
    <div className="pf-pref"><span><b>{t('Email Notifications')}</b><small className="muted">{t('Platform updates, security alerts and important activity.')}</small></span>
      <label className="switch"><input type="checkbox" checked={!!np?.email} disabled={!np} onChange={async (e) => { const v = e.target.checked; setNp({ ...np, email: v }); await act(() => api('/api/notifications/preferences', { method: 'PATCH', body: { email: v } }), t('Saved')); }} aria-label={t('Email Notifications')} /><i /></label></div>
    {full && <div className="pf-pref"><span>{t('Screen size')}<small className="muted">{t('Ctrl + and Ctrl − change only this panel.')}</small></span><ZoomCtl /></div>}
    {np && !np.channels_ready?.email && <small className="muted">{t('Email is not set up by the administrator yet.')}</small>}
  </Card>;
}
function OrgCard({ u, org }) {
  return <Card icon="🏢" title={t(u.role === 'ngo' ? 'NGO / organisation details' : 'Kitchen / organisation details')} right={org.can_edit && <a className="pill-btn" href="#profile">✎ {t('Edit in Organisation profile')}</a>}>
    <div className="pf-grid">
      <div><small>{t(u.role === 'ngo' ? 'NGO / organisation name' : 'Restaurant / kitchen name')}</small><b>{org.name}</b></div>
      <div><small>{t('Organisation type')}</small><b>{t(ORG_TYPE[org.org_type] || org.org_type || '—')}</b></div>
      <div><small>{t('Registered address')}</small><b>{org.address || '—'}</b></div>
      <div><small>{t('City, state and country')}</small><b>{[org.city, org.state, org.country].filter(Boolean).join(', ') || '—'}</b></div>
      <div><small>{t('Contact number')}</small><b>{org.phone || '—'}</b></div>
      {u.role === 'provider' && <div><small>{t('FSSAI licence')}</small><b>{org.fssai_no || '—'}</b></div>}
      {u.role === 'ngo' && <div><small>{t('Registration / 80G')}</small><b>{org.reg_80g || '—'}</b></div>}
      {u.role === 'ngo' && <div><small>{t('Service area')}</small><b>{org.service_radius_km ? `${org.service_radius_km} km` : '—'}</b></div>}
      <div><small>{t('Verification')}</small><b><Badge s={org.verified ? 'approved' : 'pending'}>{t(org.verified ? 'Verified' : 'Not verified yet')}</Badge></b></div>
    </div>
    <h4>{t('Verification documents')}</h4>
    {org.documents.length ? <ul className="pf-docs">{org.documents.map((d, i) => <li key={i}><Ic i="📄" size={15} /> {t(d.doc_type.replace(/_/g, ' '))} <Badge s={d.status}>{t(d.status)}</Badge> <small className="muted">{when(d.created_at)}</small></li>)}</ul>
      : <p className="muted small">{t('No documents uploaded yet.')} <a href="#support">{t('Upload in Verification & support')}</a></p>}
    {!org.can_edit && <p className="muted small">{t('Only a manager of your organisation can change these details.')}</p>}
  </Card>;
}
function ZoomCtl() {
  const [z, setZ] = useState(() => window.wlGetZoom?.() ?? 1);
  if (!window.wlSetZoom) return null;
  return <div className="seg"><button type="button" onClick={() => setZ(window.wlSetZoom('out'))} aria-label={t('Smaller')}>−</button><button type="button" className="on" onClick={() => setZ(window.wlSetZoom('reset'))}>{Math.round(z * 100)}%</button><button type="button" onClick={() => setZ(window.wlSetZoom('in'))} aria-label={t('Larger')}>+</button></div>;
}
function ActivityFull() {
  const st = useLoad(() => api('/api/profile/activity?per=50'));
  return <Loader state={st}>{({ items }) => items.length ? <ul className="pf-tl">{items.map((x, i) => <li key={i}><b>{t(x.label)}</b><small>{when(x.created_at)}{x.location ? ` · ${t(x.location)}` : ''}{x.ip ? ` · ${x.ip}` : ''}</small></li>)}</ul> : <p className="muted small">{t('No activity recorded yet.')}</p>}</Loader>;
}
