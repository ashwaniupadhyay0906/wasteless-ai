// v1.18: page banner shown at the top of every panel page (style of the reference designs).
// Text only: subtitle and a few "what you can do here" points. No figures, so nothing can be made up.
import React from 'react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../lib/i18n.js';
import { Ic } from './icons.jsx';

// key = page key, or "role:key" when the same page key means different things per panel
const HERO = {
  // food provider
  'provider:today': ['Plan today\'s menu, track production and keep waste low.', ['Today\'s plan', 'Production', 'Waste check']],
  'provider:log': ['Record what you prepared, sold, wasted and donated each day.', ['Log', 'Track', 'Reduce', 'Donate']],
  'provider:forecast': ['Predict food demand, optimise preparation and prevent food waste.', ['Demand prediction', 'Surplus risk', 'Waste reduction']],
  'provider:prep': ['Plan your kitchen preparation and calculate the ingredients you need.', ['Quantities from the forecast', 'Ingredient needs', 'Waste reduction']],
  'provider:events': ['Add festivals, holidays and special occasions to plan smarter food preparation.', ['Important dates', 'Demand changes', 'Better preparation']],
  'provider:inventory': ['Manage ingredients, monitor stock and use food before it expires.', ['Stock levels', 'Expiry tracking', 'Low-stock alerts']],
  'provider:listings': ['List safe surplus food, connect with verified partners and reduce food waste.', ['Reduce food waste', 'Support communities', 'Track impact']],
  'provider:requests': ['Manage partner requests, approve collections and track deliveries.', ['Safe redistribution', 'Pickup tracking', 'Impact measurement']],
  'provider:items': ['Manage your menu, portions and recipes for better planning and less waste.', ['Accurate forecasting', 'Smarter prep planning', 'Lower food waste']],
  'provider:reports': ['Understand your food operations, reduce waste and measure donations.', ['Operational insights', 'Waste reduction', 'Donation impact']],
  'provider:impact': ['Measure your food donations, waste reduction and environmental contribution.', ['Meals rescued', 'Food waste reduced', 'Verified certificates']],
  profile: ['Manage your organisation details, location, documents and preferences.', ['Details', 'Location', 'Documents']],
  insights: ['Understand your kitchen, predict demand and make smarter decisions to reduce food waste.', ['Demand prediction', 'What-if plans', 'Waste reduction']],
  impact2: ['Track your environmental and social impact, earn badges and share your zero-waste journey.', ['Badges', 'Impact', 'Zero-waste journey']],
  rsvp: ['Coordinate meal participation, reduce over-preparation and avoid food waste.', ['Meal confirmations', 'Better planning', 'Less waste']],
  recalls: ['Manage food recalls, trace affected meals and notify partners quickly.', ['Trace batches', 'Notify partners', 'Act quickly']],
  stories: ['Tell people about the food that reached someone and the people who made it possible.', ['Write', 'Add photos', 'Send for review']],
  containers: ['Manage reusable containers, track circulation and returns to reduce packaging waste.', ['Track containers', 'Record returns', 'Less packaging waste']],
  receipts: ['View, download and manage receipts for your food donations.', ['Donation receipts', 'Download', 'Verify']],
  integrations: ['Connect your systems, import data and automate updates.', ['Import / export', 'API keys', 'Connected apps']],
  billing: ['Manage your subscription, billing details and payment history.', ['Your plan', 'Invoices', 'Usage']],
  help: ['Find answers, learn WasteLess AI and get support when you need it.', ['Guides', 'FAQs', 'Support']],
  helpdesk: ['Get help, raise a request and track your support tickets.', ['Raise a request', 'Track tickets', 'Knowledge base']],
  studio: ['Create posters, images, documents and presentations with AI.', ['Posters', 'Documents', 'Presentations']],
  social: ['Plan and publish posts about your food rescue work.', ['Plan posts', 'Publish', 'Track links']],
  notifications: ['Stay updated with account activity, requests, alerts and important updates.', ['Alerts', 'Requests', 'Updates']],
  'ai-center': ['Turn the assistant on or off, set limits and see real usage, feedback, errors and actions.', ['Settings', 'Usage', 'Audit']],
  me: ['Manage your profile, account details, role, activity and preferences.', ['Profile', 'Verification', 'Preferences']],
  support: ['Upload documents for verification and contact the WasteLess AI team.', ['Verification', 'Documents', 'Contact us']],
  staff: ['Add team members and choose what each person can do.', ['Add staff', 'Roles', 'Last sign-in']],
  trash: ['Restore deleted items or remove them for good.', ['Restore', 'Delete for good', 'Search']],
  security: ['Protect your account and choose how WasteLess AI works for you.', ['Two-step verification', 'Password', 'Devices']],
  // partner (NGO, shelter, volunteer group)
  'ngo:home': ['Your pickups and tasks for today.', []],
  'ngo:nearby': ['Find surplus food near you and request a pickup.', ['Nearby food', 'Best match first', 'Request pickup']],
  'ngo:pickups': ['Track your pickup requests from request to delivery.', ['Requests', 'Handover code', 'Delivered']],
  'ngo:schedule': ['See all your upcoming pickups in one calendar.', ['Month', 'Week', 'Agenda']],
  'ngo:volunteers': ['Manage your volunteers and assign pickups.', ['Volunteers', 'Assign pickups', 'Hours']],
  'ngo:reports': ['See the food you received, the people reached and your impact.', ['Food received', 'People reached', 'Export & share']],
  'ngo:donors': ['Review food offered by individual donors and collect it safely.', ['Donor offers', 'Safe collection', 'Track']],
  'ngo:recalls': ['See recall alerts about food you received and confirm what you did.', ['Recall alerts', 'Confirm action', 'Stay safe']],
  'ngo:route': ['Plan the best route for today\'s pickups.', ['Today\'s pickups', 'Route order', 'Map']],
  'ngo:places': ['Map hunger hotspots and community fridges near you.', ['Hotspots', 'Community fridges', 'Map']],
  'ngo:volhours': ['Record and review volunteer hours.', ['Hours', 'Volunteers', 'Export']],
  // administration
  'admin:users': ['Review new registrations and manage every account.', ['Approvals', 'Accounts', 'Roles']],
  'admin:orgs': ['Verify and manage food providers and partner organisations.', ['Verify', 'Documents', 'Activity']],
  'admin:listings': ['Monitor surplus listings and pickups across the platform.', ['Listings', 'Pickups', 'Food safety']],
  'admin:stories': ['Review, approve and feature stories from the community.', ['Review', 'Approve', 'Feature']],
  'admin:messages': ['Read and answer messages sent from the website.', ['Inbox', 'Reply', 'Resolve']],
  'admin:complaints': ['Track complaints from report to resolution.', ['Assign', 'Response time', 'Resolve']],
  'admin:helpdesk': ['Answer support tickets from organisations.', ['Tickets', 'Assign', 'Reply']],
  'admin:documents': ['Review uploaded documents and their expiry dates.', ['Review', 'Expiry dates', 'Verify']],
  'admin:resets': ['Handle password reset requests safely.', ['Requests', 'Reset links', 'Audit']],
  'admin:securitycenter': ['Watch sign-ins, two-step verification and security events.', ['Sign-ins', 'Two-step verification', 'Sessions']],
  'admin:reports': ['Platform-wide reports on food rescued, donations and waste.', ['Food rescued', 'Donations', 'Export']],
  'admin:map': ['See providers, partners and live pickups on the map.', ['Providers', 'Partners', 'Live pickups']],
  'admin:cms': ['Edit the website text, slides, FAQ and pages.', ['Website text', 'FAQ', 'Pages']],
  'admin:branding': ['Manage the logo, name, favicon and footer credit.', ['Logo', 'Favicon', 'Footer credit']],
  'admin:appearance': ['Choose the panel style, density and loading animation.', ['Styles', 'Density', 'Loading animation']],
  'admin:design': ['Set colours, type and spacing for the whole platform.', ['Colours', 'Typography', 'Preview']],
  'admin:translations': ['Manage translations for every language.', ['Languages', 'Missing text', 'Import / export']],
  'admin:updates': ['Publish release notes and keep the version history.', ['Versions', 'Release notes', 'Announce']],
  'admin:announcements': ['Send announcements to providers, partners and admins.', ['Audience', 'Schedule', 'Panels']],
  'admin:holidays': ['Manage national, regional and festival holidays.', ['Calendar', 'Import', 'Repeat yearly']],
  'admin:settings': ['Configure matching, forecasting, security and automation.', ['Matching', 'Forecasting', 'Security']],
  'admin:system': ['Check service health and manage backups.', ['Health', 'Backups', 'Restore']],
  'admin:audit': ['See every important change, who made it and when.', ['Activity', 'Changes', 'Export']],
  'admin:admins': ['Add administrators and manage their roles.', ['Add admin', 'Roles', 'Two-step verification']],
  'admin:geo': ['Manage countries, cities and regional settings.', ['Countries', 'Cities', 'Regional settings']],
  'admin:municipal': ['City-level view of listings, partners and impact.', ['City', 'Partners', 'Impact']],
  'admin:emergency': ['Coordinate food relief during emergencies.', ['Create emergency', 'Broadcast', 'Track']],
  'admin:donors': ['Verify individual donor offers and match them with partners.', ['Verify', 'Match partner', 'Track']],
  'admin:inspect': ['Schedule and record food safety inspections.', ['Schedule', 'Record', 'Follow up']],
  'admin:integrations': ['Connect email, SMS, WhatsApp, payments and AI services.', ['Connect', 'Test', 'Status']],
  'admin:flags': ['Turn features on or off for each panel.', ['Features', 'Panels', 'On / off']],
  'admin:backups': ['Create, download and restore backups.', ['Backup', 'Download', 'Restore']],
  'admin:monitoring': ['Server load, requests, errors and background jobs.', ['Load', 'Errors', 'Jobs']],
  'admin:ledger': ['Tamper-evident record of donations and certificates.', ['Records', 'Verify', 'Export']],
  'admin:sponsors': ['Manage sponsors and their contributions.', ['Sponsors', 'Contributions', 'Reports']],
  'admin:research': ['Anonymised data exports for research.', ['Anonymised', 'Export', 'Consent']],
  'admin:ml': ['Train, compare and publish forecasting models.', ['Train', 'Compare', 'Publish']],
  'admin:backtest': ['Test forecasting models on past data.', ['Past data', 'Compare models', 'Errors']],
  'admin:quality': ['Find gaps and unusual entries in the food logs.', ['Gaps', 'Unusual entries', 'Coverage']],
  'admin:fva': ['Compare forecasts with what really happened.', ['Forecast', 'Actual', 'Error']],
  'admin:adherence': ['See how often kitchens follow the recommendations.', ['Followed', 'Ignored', 'Effect']],
  'admin:explain': ['See which factors drive each forecast.', ['Factors', 'Weekdays', 'Special days']],
  'admin:privacy': ['Control privacy settings and automatic model jobs.', ['Privacy', 'Consent', 'Automation']],
  'admin:experiments': ['Try new forecasting settings safely.', ['Experiments', 'Compare', 'Results']],
};

const role = (u) => (u.role === 'admin' ? 'admin' : u.role === 'provider' ? 'provider' : 'ngo');
export const heroFor = (user, key) => HERO[`${role(user)}:${key}`] || HERO[key] || null;

// Original decorative drawing (leaves + plate with the page icon). No photos, no figures.
function Art({ icon }) {
  return (
    <div className="phero-art" aria-hidden="true">
      <svg viewBox="0 0 220 120" width="220" height="120">
        <circle cx="160" cy="62" r="54" className="pa-c1" />
        <circle cx="160" cy="62" r="38" className="pa-c2" />
        <path d="M38 96c10-34 40-52 74-50-8 30-36 52-74 50z" className="pa-leaf" />
        <path d="M42 94c18-16 38-28 62-40" className="pa-vein" />
        <path d="M200 26c-22 2-36 16-38 36 20-2 34-16 38-36z" className="pa-leaf2" />
        <circle cx="72" cy="30" r="5" className="pa-dot" /><circle cx="210" cy="96" r="4" className="pa-dot" />
      </svg>
      <span className="pa-icon"><Ic i={icon} size={34} /></span>
    </div>
  );
}

export function PageHero({ user, page, actions }) {
  const h = heroFor(user, page?.key);
  return (
    <section className={`phero${h ? '' : ' slim'}`}>
      <span className="phero-ic" aria-hidden="true"><Ic i={page?.icon} size={44} /></span>
      <div className="phero-txt">
        <h2>{t(page?.title || '')}</h2>
        {h && <p>{t(h[0])}</p>}
        {h?.[1]?.length > 0 && <ul className="phero-checks">{h[1].map((c) => <li key={c}>{t(c)}</li>)}</ul>}
      </div>
      {h && <Art icon={page?.icon} />}
      <div id="phero-side" className="phero-side" />
      {actions && <div className="phero-act">{actions}</div>}
    </section>
  );
}
// v1.20: a page can put a small summary box on the right of its banner (reference: "Inventory health 82%")
export function HeroSide({ children }) {
  const [el, setEl] = useState(null);
  useEffect(() => { setEl(document.getElementById('phero-side')); }, []);
  return el ? createPortal(<div className="hs-box">{children}</div>, el) : null;
}
