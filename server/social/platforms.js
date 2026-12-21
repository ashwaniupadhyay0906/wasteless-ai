// Social media publishing adapters. Each takes a connected account (token decrypted) and a post
// { caption, link, mediaUrl, mediaPath, kind: 'image'|'video'|null } and returns { id, url }.
// Media must be reachable at a public HTTPS address for Instagram, Threads, Pinterest and Facebook (PUBLIC_URL).
import fs from 'node:fs';
import { cfg } from '../config-store.js';

const G = 'https://graph.facebook.com/v21.0';
async function j(res) {
  const text = await res.text(); let d; try { d = JSON.parse(text); } catch { d = { raw: text }; }
  if (!res.ok || d.error) throw new Error((d.error?.message || d.error?.error_user_msg || d.message || d.detail || d.description || text || `HTTP ${res.status}`).toString().slice(0, 300));
  return d;
}
const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withLink = (p) => (p.link && !p.caption.includes(p.link) ? `${p.caption}\n\n${p.link}` : p.caption);

export const PLATFORMS = {
  facebook: {
    label: 'Facebook Page', needs: ['external_id (Page ID)', 'token (Page access token)'], media: ['image', 'video', null],
    async publish(acc, p) {
      let d;
      if (p.kind === 'image') d = await j(await fetch(`${G}/${acc.external_id}/photos`, { method: 'POST', body: form({ url: p.mediaUrl, caption: withLink(p), access_token: acc.token }) }));
      else if (p.kind === 'video') d = await j(await fetch(`${G}/${acc.external_id}/videos`, { method: 'POST', body: form({ file_url: p.mediaUrl, description: withLink(p), access_token: acc.token }) }));
      else d = await j(await fetch(`${G}/${acc.external_id}/feed`, { method: 'POST', body: form({ message: p.caption, link: p.link, access_token: acc.token }) }));
      const id = d.post_id || d.id;
      return { id, url: `https://www.facebook.com/${id}` };
    },
    async metrics(acc, id) {
      const d = await j(await fetch(`${G}/${id}?fields=reactions.summary(true),comments.summary(true),shares&access_token=${encodeURIComponent(acc.token)}`));
      return { likes: d.reactions?.summary?.total_count ?? 0, comments: d.comments?.summary?.total_count ?? 0, shares: d.shares?.count ?? 0 };
    },
  },
  instagram: {
    label: 'Instagram (Business / Creator)', needs: ['external_id (Instagram user ID)', 'token (access token)'], media: ['image', 'video'],
    async publish(acc, p) {
      if (!p.kind) throw new Error('Instagram posts need a picture or a video');
      const c = await j(await fetch(`${G}/${acc.external_id}/media`, { method: 'POST', body: form(p.kind === 'video' ? { media_type: 'REELS', video_url: p.mediaUrl, caption: p.caption, access_token: acc.token } : { image_url: p.mediaUrl, caption: p.caption, access_token: acc.token }) }));
      for (let i = 0; i < 40; i++) { // videos are processed before they can be published
        const st = await j(await fetch(`${G}/${c.id}?fields=status_code&access_token=${encodeURIComponent(acc.token)}`));
        if (st.status_code === 'FINISHED' || !st.status_code) break;
        if (st.status_code === 'ERROR') throw new Error('Instagram could not process the media');
        await sleep(5000);
      }
      const d = await j(await fetch(`${G}/${acc.external_id}/media_publish`, { method: 'POST', body: form({ creation_id: c.id, access_token: acc.token }) }));
      const link = await j(await fetch(`${G}/${d.id}?fields=permalink&access_token=${encodeURIComponent(acc.token)}`)).catch(() => ({}));
      return { id: d.id, url: link.permalink || null };
    },
    async metrics(acc, id) {
      const d = await j(await fetch(`${G}/${id}?fields=like_count,comments_count&access_token=${encodeURIComponent(acc.token)}`));
      return { likes: d.like_count ?? 0, comments: d.comments_count ?? 0 };
    },
  },
  threads: {
    label: 'Threads', needs: ['external_id (Threads user ID)', 'token (access token)'], media: ['image', 'video', null],
    async publish(acc, p) {
      const T = 'https://graph.threads.net/v1.0';
      const body = p.kind === 'image' ? { media_type: 'IMAGE', image_url: p.mediaUrl, text: withLink(p) } : p.kind === 'video' ? { media_type: 'VIDEO', video_url: p.mediaUrl, text: withLink(p) } : { media_type: 'TEXT', text: withLink(p) };
      const c = await j(await fetch(`${T}/${acc.external_id}/threads`, { method: 'POST', body: form({ ...body, access_token: acc.token }) }));
      if (p.kind === 'video') await sleep(30000);
      const d = await j(await fetch(`${T}/${acc.external_id}/threads_publish`, { method: 'POST', body: form({ creation_id: c.id, access_token: acc.token }) }));
      return { id: d.id, url: null };
    },
  },
  linkedin: {
    label: 'LinkedIn (organisation page or profile)', needs: ['external_id (urn:li:organization:… or urn:li:person:…)', 'token (access token)'], media: ['image', null],
    async publish(acc, p) {
      const H = { Authorization: `Bearer ${acc.token}`, 'LinkedIn-Version': '202405', 'X-Restli-Protocol-Version': '2.0.0', 'Content-Type': 'application/json' };
      let content;
      if (p.kind === 'image') {
        const init = await j(await fetch('https://api.linkedin.com/rest/images?action=initializeUpload', { method: 'POST', headers: H, body: JSON.stringify({ initializeUploadRequest: { owner: acc.external_id } }) }));
        await fetch(init.value.uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${acc.token}` }, body: fs.readFileSync(p.mediaPath) });
        content = { media: { id: init.value.image } };
      } else if (p.link) content = { article: { source: p.link, title: p.title || 'WasteLess AI' } };
      const res = await fetch('https://api.linkedin.com/rest/posts', { method: 'POST', headers: H,
        body: JSON.stringify({ author: acc.external_id, commentary: p.caption, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, ...(content ? { content } : {}), lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false }) });
      if (!res.ok) throw new Error(`LinkedIn ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const id = res.headers.get('x-restli-id');
      return { id, url: id ? `https://www.linkedin.com/feed/update/${id}` : null };
    },
  },
  youtube: {
    label: 'YouTube channel', needs: ['token (OAuth access token)', 'refresh token (optional)'], media: ['video'],
    async publish(acc, p) {
      if (p.kind !== 'video') throw new Error('YouTube posts need a video');
      const meta = { snippet: { title: (p.title || p.caption).slice(0, 95), description: withLink(p), categoryId: '29', tags: ['food waste', 'WasteLess AI'] }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } };
      const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', { method: 'POST', headers: { Authorization: `Bearer ${acc.token}`, 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'video/mp4' }, body: JSON.stringify(meta) });
      if (!init.ok) throw new Error(`YouTube ${init.status}: ${(await init.text()).slice(0, 200)}`);
      const d = await j(await fetch(init.headers.get('location'), { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: fs.readFileSync(p.mediaPath) }));
      return { id: d.id, url: `https://youtu.be/${d.id}` };
    },
    async metrics(acc, id) {
      const d = await j(await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${id}`, { headers: { Authorization: `Bearer ${acc.token}` } }));
      const s = d.items?.[0]?.statistics || {};
      return { views: +s.viewCount || 0, likes: +s.likeCount || 0, comments: +s.commentCount || 0 };
    },
  },
  x: {
    label: 'X (Twitter)', needs: ['token (OAuth 2.0 user access token with tweet.write)'], media: [null, 'image'],
    async publish(acc, p) {
      let media = null;
      if (p.kind === 'image') {
        const fd = new FormData(); fd.append('media', new Blob([fs.readFileSync(p.mediaPath)]), 'image.png'); fd.append('media_category', 'tweet_image');
        const up = await j(await fetch('https://api.x.com/2/media/upload', { method: 'POST', headers: { Authorization: `Bearer ${acc.token}` }, body: fd }));
        media = { media_ids: [up.data?.id || up.id] };
      }
      const d = await j(await fetch('https://api.x.com/2/tweets', { method: 'POST', headers: { Authorization: `Bearer ${acc.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: withLink(p).slice(0, 280), ...(media ? { media } : {}) }) }));
      return { id: d.data.id, url: `https://x.com/i/web/status/${d.data.id}` };
    },
  },
  telegram: {
    label: 'Telegram channel', needs: ['external_id (@channel or chat id)', 'uses the Telegram bot from Integrations'], media: ['image', 'video', null],
    async publish(acc, p) {
      const t = acc.token || cfg('telegram').bot_token;
      if (!t) throw new Error('Telegram bot is not configured');
      const api = (m, b) => fetch(`https://api.telegram.org/bot${t}/${m}`, { method: 'POST', body: b }).then(j);
      let d;
      if (p.kind) {
        const fd = new FormData(); fd.append('chat_id', acc.external_id); fd.append('caption', withLink(p).slice(0, 1024));
        fd.append(p.kind === 'video' ? 'video' : 'photo', new Blob([fs.readFileSync(p.mediaPath)]), p.kind === 'video' ? 'video.mp4' : 'image.png');
        d = await api(p.kind === 'video' ? 'sendVideo' : 'sendPhoto', fd);
      } else d = await api('sendMessage', form({ chat_id: acc.external_id, text: withLink(p) }));
      const chat = d.result?.chat?.username;
      return { id: String(d.result?.message_id), url: chat ? `https://t.me/${chat}/${d.result.message_id}` : null };
    },
  },
  pinterest: {
    label: 'Pinterest', needs: ['external_id (board ID)', 'token (access token)'], media: ['image'],
    async publish(acc, p) {
      if (p.kind !== 'image') throw new Error('Pinterest pins need a picture');
      const d = await j(await fetch('https://api.pinterest.com/v5/pins', { method: 'POST', headers: { Authorization: `Bearer ${acc.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ board_id: acc.external_id, title: (p.title || 'WasteLess AI').slice(0, 100), description: p.caption.slice(0, 500), link: p.link || undefined, media_source: { source_type: 'image_url', url: p.mediaUrl } }) }));
      return { id: d.id, url: `https://www.pinterest.com/pin/${d.id}` };
    },
  },
};

/* ---------------- OAuth (connect with one click once the app credentials are saved in Integrations) */
export const OAUTH = {
  meta: { cfg: 'oauth_meta', auth: 'https://www.facebook.com/v21.0/dialog/oauth', token: `${G}/oauth/access_token`, scope: 'pages_show_list,pages_manage_posts,pages_read_engagement,instagram_basic,instagram_content_publish,business_management,ads_management' },
  linkedin: { cfg: 'oauth_linkedin', auth: 'https://www.linkedin.com/oauth/v2/authorization', token: 'https://www.linkedin.com/oauth/v2/accessToken', scope: 'openid profile w_member_social w_organization_social r_organization_social' },
  google: { cfg: 'oauth_google', auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly', extra: { access_type: 'offline', prompt: 'consent' } },
  x: { cfg: 'oauth_x', auth: 'https://x.com/i/oauth2/authorize', token: 'https://api.x.com/2/oauth2/token', scope: 'tweet.read tweet.write users.read media.write offline.access', pkce: true },
  pinterest: { cfg: 'oauth_pinterest', auth: 'https://www.pinterest.com/oauth/', token: 'https://api.pinterest.com/v5/oauth/token', scope: 'boards:read,pins:write', basic: true },
};

// After Meta login: every Facebook Page (and its Instagram account) the user manages
export async function discoverMeta(userToken) {
  const d = await j(await fetch(`${G}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&access_token=${encodeURIComponent(userToken)}`));
  const out = [];
  for (const p of d.data || []) {
    out.push({ platform: 'facebook', name: p.name, external_id: p.id, token: p.access_token });
    if (p.instagram_business_account) out.push({ platform: 'instagram', name: '@' + (p.instagram_business_account.username || p.name), external_id: p.instagram_business_account.id, token: p.access_token });
  }
  return out;
}
export async function discoverLinkedIn(token) {
  const me = await j(await fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${token}` } }));
  return [{ platform: 'linkedin', name: me.name || 'LinkedIn', external_id: `urn:li:person:${me.sub}`, token }];
}
export async function refreshGoogle(refreshToken) {
  const c = cfg('oauth_google');
  const d = await j(await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: form({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: refreshToken, grant_type: 'refresh_token' }) }));
  return d.access_token;
}

/* ---------------- Meta (Facebook + Instagram) paid ads via the Marketing API */
export async function createMetaCampaign({ adAccountId, token, pageId, name, dailyBudget, currency, startDate, endDate, targeting, message, link, imageUrl }) {
  const act = adAccountId.startsWith('act_') ? adAccountId : `act_${adAccountId}`;
  const minor = Math.round(Number(dailyBudget) * (['JPY', 'KRW'].includes(currency) ? 1 : 100));
  const camp = await j(await fetch(`${G}/${act}/campaigns`, { method: 'POST', body: form({ name, objective: 'OUTCOME_TRAFFIC', status: 'PAUSED', special_ad_categories: '[]', access_token: token }) }));
  const geo = targeting.cities?.length ? { cities: targeting.cities.map((k) => ({ key: k, radius: targeting.radius_km || 15, distance_unit: 'kilometer' })) } : { countries: targeting.countries?.length ? targeting.countries : ['IN'] };
  const adset = await j(await fetch(`${G}/${act}/adsets`, { method: 'POST', body: form({ name: `${name} – audience`, campaign_id: camp.id, daily_budget: minor, billing_event: 'IMPRESSIONS', optimization_goal: 'LINK_CLICKS',
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP', targeting: JSON.stringify({ geo_locations: geo, age_min: targeting.age_min || 18, age_max: targeting.age_max || 65, ...(targeting.interests?.length ? { flexible_spec: [{ interests: targeting.interests }] } : {}) }),
    start_time: startDate ? new Date(startDate).toISOString() : undefined, end_time: endDate ? new Date(endDate).toISOString() : undefined, status: 'PAUSED', access_token: token }) }));
  const creative = await j(await fetch(`${G}/${act}/adcreatives`, { method: 'POST', body: form({ name: `${name} – creative`, object_story_spec: JSON.stringify({ page_id: pageId, link_data: { message, link, picture: imageUrl || undefined, call_to_action: { type: 'LEARN_MORE', value: { link } } } }), access_token: token }) }));
  const ad = await j(await fetch(`${G}/${act}/ads`, { method: 'POST', body: form({ name, adset_id: adset.id, creative: JSON.stringify({ creative_id: creative.id }), status: 'PAUSED', access_token: token }) }));
  return { campaign_id: camp.id, adset_id: adset.id, creative_id: creative.id, ad_id: ad.id };
}
export async function setMetaStatus(token, ids, status) {
  for (const id of [ids.ad_id, ids.adset_id, ids.campaign_id].filter(Boolean)) await j(await fetch(`${G}/${id}`, { method: 'POST', body: form({ status, access_token: token }) }));
}
export async function metaInsights(token, campaignId) {
  const d = await j(await fetch(`${G}/${campaignId}/insights?fields=impressions,reach,clicks,spend,ctr,cpc&date_preset=maximum&access_token=${encodeURIComponent(token)}`));
  const x = d.data?.[0] || {};
  return { impressions: +x.impressions || 0, reach: +x.reach || 0, clicks: +x.clicks || 0, spend: +x.spend || 0, ctr: +x.ctr || 0, cpc: +x.cpc || 0 };
}
