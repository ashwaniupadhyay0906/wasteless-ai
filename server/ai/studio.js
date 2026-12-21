// AI Studio brain: turns a prompt ("make an Instagram post about this week's impact in Hindi",
// "make it brighter and add our logo", "slide 3 title: Next steps") into concrete work.
// With an AI key the prompt is understood by Claude / OpenAI / Gemini; without one, a built-in parser
// handles common requests in English, Hindi and Hinglish. All numbers come from the database.
import { q } from '../db.js';
import { translate } from '../i18n.js';
import { getSetting } from '../settings.js';
import { llmReady, llmJson } from './llm.js';
import { rootCauses } from '../ml/advanced.js';
import { qrMatrix } from '../../web/src/lib/qr.js';
import { config } from '../config.js';

export const L = (lang, text, p = {}) => translate(lang, text).replace(/\{(\w+)\}/g, (_, k) => (p[k] ?? `{${k}}`));
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-IN');

/* ---------------------------------------------------------------- real numbers for the user's scope */
export function facts(user) {
  const imp = getSetting('impact');
  const scopeOrg = user?.role === 'provider' ? 'l.org_id = ' + Number(user.org_id) : user?.role === 'ngo' ? 'pr.partner_org_id = ' + Number(user.org_id) : '1=1';
  const d30 = q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(pr.meals_delivered),0) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
    WHERE pr.status='delivered' AND pr.delivered_at >= datetime('now','-30 days') AND ${scopeOrg}`);
  const all = q.get(`SELECT COUNT(*) AS rescues, COALESCE(SUM(pr.meals_delivered),0) AS meals, COUNT(DISTINCT pr.partner_org_id) AS partners, COUNT(DISTINCT l.org_id) AS providers
    FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id WHERE pr.status='delivered' AND ${scopeOrg}`);
  const people = q.get(`SELECT COALESCE(SUM(ds.people_served),0) AS n FROM distributions ds JOIN pickup_requests pr ON pr.id = ds.request_id JOIN surplus_listings l ON l.id = pr.listing_id WHERE ${scopeOrg}`).n;
  const monthly = q.all(`SELECT strftime('%Y-%m', pr.delivered_at) AS month, SUM(pr.meals_delivered) AS meals FROM pickup_requests pr JOIN surplus_listings l ON l.id = pr.listing_id
    WHERE pr.status='delivered' AND ${scopeOrg} GROUP BY 1 ORDER BY 1 DESC LIMIT 6`).reverse();
  let waste = null;
  if (user?.role === 'provider') {
    const w = (a, b) => q.get(`SELECT SUM(wasted) AS w, SUM(prepared) AS p FROM daily_logs WHERE org_id = ? AND log_date BETWEEN date('now', ?) AND date('now', ?)`, user.org_id, a, b);
    const cur = w('-30 days', '-1 days'), prev = w('-60 days', '-31 days');
    waste = { rate: cur?.p ? cur.w / cur.p : null, prev: prev?.p ? prev.w / prev.p : null, wasted: cur?.w || 0, prepared: cur?.p || 0,
      items: q.all(`SELECT f.name, SUM(d.prepared) AS p, SUM(d.sold) AS s, SUM(d.wasted) AS w FROM daily_logs d JOIN food_items f ON f.id = d.item_id WHERE d.org_id = ? AND d.log_date >= date('now','-30 days') GROUP BY f.id ORDER BY w DESC LIMIT 8`, user.org_id),
      causes: rootCauses(user.org_id, 30).causes };
  }
  const kg = all.meals * imp.meal_kg;
  const safety = q.get(`SELECT COUNT(*) AS n, SUM(sc.condition_ok AND sc.packaging_ok AND sc.temperature_ok) AS ok FROM safety_checks sc JOIN pickup_requests pr ON pr.id = sc.request_id JOIN surplus_listings l ON l.id = pr.listing_id WHERE ${scopeOrg}`);
  return {
    name: user?.org_name || 'WasteLess AI', city: user?.city || '', meals_30: d30.meals, rescues_30: d30.rescues, meals: all.meals, rescues: all.rescues, partners: all.partners, providers: all.providers, people,
    food_kg: Math.round(kg), co2_kg: Math.round(kg * imp.co2_per_kg), water_l: Math.round(kg * imp.water_l_per_kg), kcal: Math.round(all.meals * imp.default_kcal), protein_kg: Math.round(all.meals * imp.default_protein_g / 1000),
    monthly, waste, safety_checks: safety?.n || 0, safety_ok: safety?.ok || 0,
    cities: q.get("SELECT COUNT(*) AS n FROM cities WHERE status = 'live'").n,
  };
}

/* ---------------------------------------------------------------- templates (built-in) */
const TEMPLATE_WORDS = {
  waste: /(waste report|waste|barbaad|बर्बाद|kachra)/i,
  meeting: /(meeting|deck|presentation|board|ppt|slides|baithak|बैठक|प्रेजेंटेशन)/i,
  csr: /(csr|esg|sdg|sustainab|sponsor)/i,
  fssai: /(fssai|safety checklist|food safety|सुरक्षा|suraksha)/i,
  thank_you: /(thank|thanks|dhanyavad|धन्यवाद|shukriya|शुक्रिया)/i,
  volunteer_call: /(volunteer|swayamsevak|स्वयंसेवक|help needed|chahiye)/i,
  launch: /(launch|now live|open in|shuru|शुरू)/i,
  festival: /(festival|diwali|holi|eid|christmas|tyohaar|त्योहार|दिवाली|होली)/i,
  impact: /(impact|prabhav|प्रभाव|monthly|mahine|महीने|report|summary)/i,
};
export const pickTemplate = (prompt, fallback = 'impact') => (Object.entries(TEMPLATE_WORDS).find(([, re]) => re.test(prompt)) || [fallback])[0];
export const langFromPrompt = (prompt, lang) => (/(hindi|हिन्दी|हिंदी)/i.test(prompt) ? 'hi' : /hinglish/i.test(prompt) ? 'hinglish' : /english|angrezi/i.test(prompt) ? 'en' : lang);
const festivalName = (p) => (p.match(/(diwali|holi|eid|christmas|navratri|dussehra|pongal|onam|दिवाली|होली|ईद)/i) || [])[1] || '';

export function posterSpec(user, tpl, lang, prompt = '') {
  const f = facts(user);
  const site = 'WasteLess AI';
  const base = { kicker: f.name, footer: config.publicUrl ? config.publicUrl.replace(/^https?:\/\//, '') : site };
  if (tpl === 'thank_you') return { ...base, title: (f.meals_30 || f.meals) ? L(lang, 'Thank you for {n} meals!', { n: fmt(f.meals_30 || f.meals) }) : L(lang, 'Thank you for sharing food with us!'), subtitle: L(lang, 'Your surplus food reached people in need through verified partners.'), stats: [{ label: L(lang, 'meals delivered'), value: fmt(f.meals) }, { label: L(lang, 'completed rescues'), value: fmt(f.rescues) }] };
  if (tpl === 'volunteer_call') return { ...base, title: L(lang, 'Volunteers needed in {city}', { city: f.city || L(lang, 'your city') }), subtitle: L(lang, 'Help us pick up surplus food and deliver it to people who need it. Join for a few hours a week.'), stats: [{ label: L(lang, 'meals delivered'), value: fmt(f.meals) }] };
  if (tpl === 'launch') return { ...base, title: L(lang, 'WasteLess AI is now live in {city}', { city: f.city || L(lang, 'your city') }), subtitle: L(lang, 'Kitchens predict demand with AI and share safe surplus with NGOs nearby. Join today.'), stats: [{ label: L(lang, 'cities'), value: fmt(f.cities) }, { label: L(lang, 'meals delivered'), value: fmt(f.meals) }] };
  if (tpl === 'festival') { const fest = festivalName(prompt); return { ...base, title: L(lang, 'Celebrate {festival} without food waste', { festival: fest ? fest[0].toUpperCase() + fest.slice(1) : L(lang, 'the festival') }), subtitle: L(lang, 'Cook what will be eaten. Share what is left with people nearby through WasteLess AI.'), stats: [{ label: L(lang, 'meals delivered'), value: fmt(f.meals) }] }; }
  return { ...base, title: L(lang, '{n} meals reached people this month', { n: fmt(f.meals_30) }), subtitle: L(lang, 'Surplus food rescued and delivered through WasteLess AI'),
    stats: [{ label: L(lang, 'meals delivered'), value: fmt(f.meals_30) }, { label: L(lang, 'completed rescues'), value: fmt(f.rescues_30) }, { label: L(lang, 'kg CO₂e avoided (estimate)'), value: fmt(f.co2_kg) }, { label: L(lang, 'people served'), value: fmt(f.people) }] };
}

export function docSpec(user, tpl, lang) {
  const f = facts(user);
  const pct = (x) => (x === null || x === undefined ? '—' : (x * 100).toFixed(1) + '%');
  const month = new Date().toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { month: 'long', year: 'numeric' });
  const monthChart = f.monthly.length ? { type: 'bar', title: L(lang, 'Meals delivered by month'), labels: f.monthly.map((m) => m.month), series: [{ name: L(lang, 'meals'), values: f.monthly.map((m) => m.meals || 0) }] } : null;
  const impactSection = { heading: L(lang, 'Impact so far'), bullets: [
    L(lang, '{n} meals delivered in {r} completed rescues', { n: fmt(f.meals), r: fmt(f.rescues) }),
    L(lang, '{n} people served (reported by partners)', { n: fmt(f.people) }),
    L(lang, 'About {kg} kg of food saved, avoiding about {co2} kg CO₂e (estimate)', { kg: fmt(f.food_kg), co2: fmt(f.co2_kg) }),
  ], chart: monthChart };
  const verifyUrl = `${config.publicUrl || ''}/verify`;
  const spec = { title: '', subtitle: `${f.name} · ${month}`, footer: `WasteLess AI · ${L(lang, 'figures confirmed at delivery')}`, sections: [], meta: { template: tpl, lang } };
  if (tpl === 'waste' && f.waste) {
    spec.title = L(lang, 'Food waste report');
    spec.sections.push({ heading: L(lang, 'Summary'), bullets: [L(lang, 'Waste rate last 30 days: {r}', { r: pct(f.waste.rate) }), L(lang, 'Previous 30 days: {r}', { r: pct(f.waste.prev) }), L(lang, '{w} of {p} units wasted', { w: fmt(f.waste.wasted), p: fmt(f.waste.prepared) })] });
    spec.sections.push({ heading: L(lang, 'By menu item'), table: { columns: [L(lang, 'Item'), L(lang, 'Prepared'), L(lang, 'Sold'), L(lang, 'Wasted'), L(lang, 'Waste %')], rows: f.waste.items.map((i) => [i.name, fmt(i.p), fmt(i.s), fmt(i.w), pct(i.p ? i.w / i.p : null)]) },
      chart: f.waste.items.length ? { type: 'bar', labels: f.waste.items.map((i) => i.name), series: [{ name: L(lang, 'Wasted'), values: f.waste.items.map((i) => i.w || 0) }] } : null });
    spec.sections.push({ heading: L(lang, 'Main causes and what to do'), bullets: f.waste.causes.length ? f.waste.causes.map((c) => `${translate(lang, c.cause)} — ${translate(lang, c.tip)}`) : [L(lang, 'Not enough data yet.')] });
  } else if (tpl === 'meeting') {
    spec.title = L(lang, 'Food rescue review');
    spec.sections.push({ heading: L(lang, 'Where we stand'), bullets: [L(lang, '{n} meals delivered in the last 30 days', { n: fmt(f.meals_30) }), L(lang, '{n} meals delivered in total', { n: fmt(f.meals) }), L(lang, '{n} partner organisations involved', { n: fmt(f.partners) })] });
    if (monthChart) spec.sections.push({ heading: L(lang, 'Trend'), chart: monthChart, notes: L(lang, 'Figures come from confirmed deliveries in WasteLess AI.') });
    spec.sections.push({ heading: L(lang, 'Food safety'), bullets: [L(lang, '{ok} of {n} pickup safety checks passed', { ok: fmt(f.safety_ok), n: fmt(f.safety_checks) })] });
    spec.sections.push({ heading: L(lang, 'Next steps'), bullets: [L(lang, 'Agree pickup windows with the busiest kitchens'), L(lang, 'Add volunteers for evening pickups'), L(lang, 'Review the waste report with each kitchen every month')] });
  } else if (tpl === 'csr') {
    spec.title = L(lang, 'Sustainability (SDG / ESG) report');
    spec.sections.push({ heading: 'SDG 2 · ' + L(lang, 'Zero Hunger'), bullets: [L(lang, '{n} meals delivered to people in need', { n: fmt(f.meals) }), L(lang, 'About {k} kcal and {p} kg protein delivered (estimate)', { k: fmt(f.kcal), p: fmt(f.protein_kg) })] });
    spec.sections.push({ heading: 'SDG 12.3 · ' + L(lang, 'Halve food waste'), bullets: f.waste ? [L(lang, 'Waste rate last 30 days: {r}', { r: pct(f.waste.rate) }), L(lang, 'Previous 30 days: {r}', { r: pct(f.waste.prev) })] : [L(lang, 'About {kg} kg of food saved from landfill', { kg: fmt(f.food_kg) })] });
    spec.sections.push({ heading: 'SDG 13 · ' + L(lang, 'Climate Action'), bullets: [L(lang, 'About {co2} kg CO₂e avoided (estimate)', { co2: fmt(f.co2_kg) }), L(lang, 'About {w} litres of water footprint saved (estimate)', { w: fmt(f.water_l) })] });
    if (monthChart) spec.sections.push({ heading: L(lang, 'Trend'), chart: monthChart });
    spec.sections.push({ heading: L(lang, 'Method'), paragraphs: [L(lang, 'Meals are counted only when the receiving partner confirms delivery. Food weight, CO₂e and water use standard factors set by the administrator and are estimates.')] });
  } else if (tpl === 'fssai') {
    spec.title = L(lang, 'Food safety checklist');
    spec.sections.push({ heading: L(lang, 'Before you donate'), bullets: [L(lang, 'Food was cooked today and kept covered'), L(lang, 'Hot food is above 60 °C or cooled below 5 °C within 2 hours'), L(lang, 'Packed in clean, food-grade containers with a label: name, time cooked, veg / non-veg'), L(lang, 'No food that was already served on a plate'), L(lang, 'Allergens (nuts, dairy, gluten) are written on the label')] });
    spec.sections.push({ heading: L(lang, 'At pickup'), bullets: [L(lang, 'Partner checks look, smell, packing and temperature'), L(lang, 'Refuse food that is not safe and record the reason'), L(lang, 'Deliver within the best-before time')] });
    spec.sections.push({ heading: L(lang, 'Your record'), bullets: [L(lang, '{ok} of {n} pickup safety checks passed', { ok: fmt(f.safety_ok), n: fmt(f.safety_checks) })] });
    spec.sections.push({ heading: L(lang, 'Reference'), paragraphs: [L(lang, 'Based on the FSSAI Save Food Share Food (IFSA) guidelines for surplus food distribution.')] });
  } else {
    spec.title = L(lang, 'Impact report');
    spec.sections.push(impactSection);
    if (f.waste) spec.sections.push({ heading: L(lang, 'Food waste'), bullets: [L(lang, 'Waste rate last 30 days: {r}', { r: pct(f.waste.rate) }), L(lang, 'Previous 30 days: {r}', { r: pct(f.waste.prev) })] });
    spec.sections.push({ heading: L(lang, 'Verification'), paragraphs: [L(lang, 'Every delivery is recorded in a tamper-proof ledger. Scan to verify.')], qr: qrMatrix(verifyUrl) });
  }
  return spec;
}

export function animationSpec(user, lang, prompt = '') {
  const f = facts(user);
  const tpl = pickTemplate(prompt);
  return {
    title: tpl === 'thank_you' ? (f.meals ? L(lang, 'Thank you for {n} meals!', { n: fmt(f.meals) }) : L(lang, 'Thank you for sharing food with us!')) : L(lang, 'Impact of {name}', { name: f.name }),
    subtitle: L(lang, 'Surplus food rescued and delivered through WasteLess AI'),
    stats: [{ label: L(lang, 'meals delivered'), value: f.meals }, { label: L(lang, 'completed rescues'), value: f.rescues }, { label: L(lang, 'kg CO₂e avoided (estimate)'), value: f.co2_kg }],
    bars: f.monthly.length ? { labels: f.monthly.map((m) => m.month), values: f.monthly.map((m) => m.meals || 0) } : null,
    footer: 'WasteLess AI',
  };
}

/* ---------------------------------------------------------------- prompt → edit operations */
const quoted = (p) => (p.match(/["“”'‘’]([^"“”'‘’]{1,200})["“”'‘’]/) || [])[1];
const position = (p) => (/(top|upar|ऊपर)/i.test(p) ? 'top' : /(center|middle|beech|बीच)/i.test(p) ? 'center' : 'bottom');
const corner = (p) => `${/(bottom|neeche|नीचे)/i.test(p) ? 'bottom' : 'top'}-${/(left|baaye|बाएँ|बाएं)/i.test(p) ? 'left' : 'right'}`;

export function parseImageOps(p) {
  const ops = [];
  if (/(background|bg).*(remove|hata|हटा)|(remove|hata|हटा).*(background|bg)|बैकग्राउंड/i.test(p)) ops.push({ op: 'remove_bg' });
  if (/(story|reel|9:16|vertical|status)/i.test(p)) ops.push({ op: 'crop', aspect: '9:16' }, { op: 'resize', width: 1080, height: 1920 });
  else if (/(square|1:1|instagram post|insta post|चौकोर)/i.test(p)) ops.push({ op: 'crop', aspect: '1:1' }, { op: 'resize', width: 1080, height: 1080 });
  else if (/(landscape|16:9|youtube|banner|wide)/i.test(p)) ops.push({ op: 'crop', aspect: '16:9' }, { op: 'resize', width: 1920, height: 1080 });
  else if (/(4:5|portrait)/i.test(p)) ops.push({ op: 'crop', aspect: '4:5' }, { op: 'resize', width: 1080, height: 1350 });
  const size = p.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/); if (size) ops.push({ op: 'resize', width: +size[1], height: +size[2] });
  if (/(dark|andhera|गहरा|kam roshni|less bright)/i.test(p)) ops.push({ op: 'brightness', factor: 0.8 });
  else if (/(bright|roshni|रोशनी|उजाला|ujala|light(er)?)/i.test(p)) ops.push({ op: 'brightness', factor: 1.25 });
  if (/contrast|कंट्रास्ट/i.test(p)) ops.push({ op: 'contrast', factor: 1.25 });
  if (/(colou?rful|vibrant|saturat|rang tez|रंग)/i.test(p)) ops.push({ op: 'saturation', factor: 1.35 });
  if (/(black and white|black & white|b&w|grayscale|greyscale|kala safed|काला सफ़ेद|श्वेत)/i.test(p)) ops.push({ op: 'grayscale' });
  if (/(sharp|saaf|साफ़)/i.test(p)) ops.push({ op: 'sharpen' });
  if (/(blur|dhundhla|धुंधला)/i.test(p)) ops.push({ op: 'blur', radius: 4 });
  const rot = p.match(/rotat\w*\s*(-?\d+)|(-?\d+)\s*(degree|डिग्री)/i); if (rot) ops.push({ op: 'rotate', degrees: +(rot[1] || rot[2]) });
  if (/(flip|mirror|ulta|उल्टा)/i.test(p)) ops.push({ op: 'flip', direction: /vertical|upar.?neeche/i.test(p) ? 'vertical' : 'horizontal' });
  if (/(warm|garam|गर्म)/i.test(p)) ops.push({ op: 'filter', kind: 'warm' });
  if (/(cool|thanda|ठंडा)/i.test(p)) ops.push({ op: 'filter', kind: 'cool' });
  if (/(vintage|purana|पुराना)/i.test(p)) ops.push({ op: 'filter', kind: 'vintage' });
  if (/(border|frame|kinara|किनारा)/i.test(p)) ops.push({ op: 'border' });
  if (/(logo|लोगो)/i.test(p)) ops.push({ op: 'logo', position: corner(p) });
  const txt = quoted(p) || (p.match(/(?:text|likho|लिखो|likhiye|लिखें|write|caption)\s*[:\-]?\s*(.{2,120})$/i) || [])[1];
  if (txt) ops.push({ op: 'text', text: txt.trim(), position: position(p) });
  return ops;
}

export function parseVideoOps(p) {
  const ops = [];
  const range = p.match(/(\d+(?:\.\d+)?)\s*(?:se|to|-|–|से)\s*(\d+(?:\.\d+)?)\s*(?:sec|second|s\b|सेकंड)/i);
  const first = p.match(/(?:first|pehle|पहले|starting)\s*(\d+(?:\.\d+)?)\s*(?:sec|second|s\b|सेकंड)/i);
  const dur = p.match(/(\d+(?:\.\d+)?)\s*(?:sec|second|सेकंड)\w*\s*(?:ka|का|long|lamba|लंबा|video)/i);
  if (range) ops.push({ op: 'trim', start: +range[1], end: +range[2] });
  else if (first) ops.push({ op: 'trim', start: 0, end: +first[1] });
  else if (dur) ops.push({ op: 'trim', start: 0, end: +dur[1] });
  if (/(reel|story|shorts|9:16|vertical|status)/i.test(p)) ops.push({ op: 'aspect', ratio: '9:16' });
  else if (/(square|1:1|चौकोर)/i.test(p)) ops.push({ op: 'aspect', ratio: '1:1' });
  else if (/(landscape|16:9|youtube)/i.test(p)) ops.push({ op: 'aspect', ratio: '16:9' });
  const sp = p.match(/(\d(?:\.\d+)?)\s*x\b/i);
  if (sp) ops.push({ op: 'speed', factor: Math.min(4, Math.max(0.25, +sp[1])) });
  else if (/(fast|tez|तेज़|speed up)/i.test(p)) ops.push({ op: 'speed', factor: 1.5 });
  else if (/(slow|dheema|धीमा)/i.test(p)) ops.push({ op: 'speed', factor: 0.5 });
  if (/(mute|sound off|awaaz hata|आवाज़ हटा|no sound|bina awaaz)/i.test(p)) ops.push({ op: 'mute' });
  if (/(music|gaana|गाना|song|audio)/i.test(p)) ops.push({ op: 'music' });
  if (/(logo|लोगो|watermark)/i.test(p)) ops.push({ op: 'logo', position: corner(p) });
  if (/(fade|धीरे)/i.test(p)) ops.push({ op: 'fade' });
  if (/(compress|chhota|छोटा|small(er)? size|whatsapp)/i.test(p)) ops.push({ op: 'compress' });
  const txt = quoted(p) || (p.match(/(?:text|likho|लिखो|subtitle|caption)\s*[:\-]?\s*(.{2,120})$/i) || [])[1];
  if (txt) ops.push({ op: 'text', text: txt.trim(), position: /subtitle/i.test(p) ? 'bottom' : position(p) });
  return ops;
}

// documents: change titles, remove / add sections or slides, colour, language
export function editDocSpecOffline(spec, p, user, lang) {
  const s = structuredClone(spec);
  const newLang = /(hindi|हिन्दी|हिंदी)/i.test(p) ? 'hi' : /hinglish/i.test(p) ? 'hinglish' : /english|angrezi/i.test(p) ? 'en' : null;
  if (newLang && s.meta?.template) return { ...docSpec(user, s.meta.template, newLang), brand: s.brand };
  const n = +(p.match(/(?:slide|section|page|स्लाइड|अनुभाग)\s*(\d+)|(\d+)\s*(?:st|nd|rd|th)?\s*(?:slide|section|स्लाइड)/i) || []).slice(1).find(Boolean) || 0;
  const q1 = quoted(p);
  const idx = n ? n - (s.meta?.format === 'pptx' ? 2 : 1) : -1; // slide 1 of a deck is the title slide
  if (/(remove|delete|hata|हटा)/i.test(p) && idx >= 0 && s.sections[idx]) s.sections.splice(idx, 1);
  else if (/(title|heading|शीर्षक|naam)/i.test(p) && q1) { if (idx >= 0 && s.sections[idx]) s.sections[idx].heading = q1; else s.title = q1; }
  else if (/(add|jodo|जोड़ो|naya|new)/i.test(p) && q1) {
    const body = (p.split(q1).pop() || '').replace(/^["“”'‘’]?\s*[:\-–]?\s*/, '').trim();
    s.sections.push({ heading: q1, paragraphs: body ? [body] : [] });
  } else if (/(subtitle|उपशीर्षक)/i.test(p) && q1) s.subtitle = q1;
  const col = p.match(/#([0-9a-f]{6})\b/i) || p.match(/\b(green|blue|red|orange|purple|teal)\b/i);
  if (col) s.brand = col[0].startsWith('#') ? col[0] : { green: '#1d6b3c', blue: '#1f6fb8', red: '#c43d3d', orange: '#d9741c', purple: '#7a4cc7', teal: '#0f766e' }[col[1].toLowerCase()];
  if (/(chart|graph).*(line)/i.test(p)) for (const x of s.sections) if (x.chart) x.chart.type = 'line';
  if (/(chart|graph).*(pie)/i.test(p)) for (const x of s.sections) if (x.chart) x.chart.type = 'pie';
  if (/(chart|graph).*(bar)/i.test(p)) for (const x of s.sections) if (x.chart) x.chart.type = 'bar';
  return s;
}

/* ---------------------------------------------------------------- AI-provider versions */
const OPS_HELP = 'Allowed image ops: brightness{factor}, contrast{factor}, saturation{factor}, sharpen, blur{radius}, grayscale, rotate{degrees}, flip{direction}, crop{aspect:"9:16"|"1:1"|"16:9"|"4:5"}, resize{width,height}, text{text,position:"top"|"center"|"bottom"}, logo{position:"top-right"|"top-left"|"bottom-right"|"bottom-left"}, remove_bg, filter{kind:"warm"|"cool"|"vintage"}, border{color}.';
const VOPS_HELP = 'Allowed video ops: trim{start,end} (seconds), aspect{ratio:"9:16"|"1:1"|"16:9"|"4:5"}, speed{factor 0.25-4}, mute, music, text{text,position}, logo{position}, fade, compress.';
export async function aiImageOps(prompt, lang) { return (await llmJson(`You edit images for a food-waste charity platform. ${OPS_HELP} Text you add must be in ${lang === 'hi' ? 'Hindi' : lang === 'hinglish' ? 'Hinglish' : 'the language of the request'}. Return {"ops":[...]}`, prompt)).ops || []; }
export async function aiVideoOps(prompt) { return (await llmJson(`You edit short videos for a food-waste charity platform. ${VOPS_HELP} Return {"ops":[...]}`, prompt)).ops || []; }
export async function aiDocSpec(user, prompt, lang, format) {
  const f = facts(user);
  const sys = `You write ${format === 'pptx' ? 'presentation slides' : 'documents'} for WasteLess AI, a food-waste prediction and redistribution platform.
Use ONLY these real figures (never invent numbers): ${JSON.stringify({ ...f, waste: f.waste ? { rate: f.waste.rate, prev: f.waste.prev, items: f.waste.items, causes: f.waste.causes } : null })}.
Write in ${lang === 'hi' ? 'Hindi (Devanagari)' : lang === 'hinglish' ? 'Hinglish' : 'English'}.
Spec format: {"title":"","subtitle":"","sections":[{"heading":"","paragraphs":[""],"bullets":[""],"table":{"columns":[],"rows":[[]]},"chart":{"type":"bar|line|pie","title":"","labels":[],"series":[{"name":"","values":[]}]},"notes":""}],"footer":""}. Keep 3–8 sections.`;
  return llmJson(sys, prompt);
}
export async function aiEditDocSpec(spec, prompt) {
  return llmJson('You edit a document spec (same JSON format). Apply the requested change and keep everything else. Never invent numbers that are not already in the spec.', `Spec: ${JSON.stringify(spec)}\nChange: ${prompt}`);
}
export async function aiPosterSpec(user, prompt, lang) {
  const f = facts(user);
  return llmJson(`You write short social media posters for WasteLess AI. Use only these real figures: ${JSON.stringify({ meals: f.meals, meals_30: f.meals_30, rescues: f.rescues, people: f.people, co2_kg: f.co2_kg, city: f.city, name: f.name })}.
Write in ${lang === 'hi' ? 'Hindi' : lang === 'hinglish' ? 'Hinglish' : 'English'}. Return {"kicker":"","title":"(max 8 words)","subtitle":"(max 25 words)","stats":[{"label":"","value":""}],"caption":"(social post text with 3-5 hashtags)","size":"square|portrait|story|landscape|link"}`, prompt);
}
export const studioAI = llmReady;
