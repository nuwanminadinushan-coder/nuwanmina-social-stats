// Updates social-stats.json from official platform APIs.
// Each platform runs only when its secrets exist; others are left untouched.
// Facebook personal (professional-mode) profiles have no public API, so Facebook is updated from the dashboard.
import fs from 'node:fs';

const FILE = 'social-stats.json';
const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const env = process.env;
const now = new Date().toISOString();
const today = now.slice(0, 10);
const log = (...a) => console.log(...a);

async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error?.code && j.error.code !== 'ok') throw new Error(`${r.status} ${JSON.stringify(j.error || j).slice(0, 300)}`);
  return j;
}
let changed = false;
function setPlatform(key, patch) {
  changed = true;
  data.platforms[key] = { ...data.platforms[key], ...patch, enabled: true, method: 'api', updated: now };
}

// ---- YouTube Data API v3 (needs YT_API_KEY + YT_CHANNEL_ID) ----
async function youtube() {
  if (!env.YT_API_KEY || !env.YT_CHANNEL_ID) return log('YouTube: no secrets, skipped');
  const c = await getJSON(`https://www.googleapis.com/youtube/v3/channels?part=statistics,snippet,contentDetails&id=${env.YT_CHANNEL_ID}&key=${env.YT_API_KEY}`);
  const ch = c.items?.[0]; if (!ch) throw new Error('channel not found');
  const s = ch.statistics, metrics = [];
  if (!s.hiddenSubscriberCount) metrics.push({ key: 'followers', label: 'Subscribers', value: +s.subscriberCount });
  metrics.push({ key: 'views', label: 'Total views', value: +s.viewCount }, { key: 'videos', label: 'Videos', value: +s.videoCount });
  const up = await getJSON(`https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&maxResults=10&playlistId=${ch.contentDetails.relatedPlaylists.uploads}&key=${env.YT_API_KEY}`);
  const ids = up.items.map(i => i.contentDetails.videoId).join(',');
  if (ids) {
    const v = await getJSON(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids}&key=${env.YT_API_KEY}`);
    const views = v.items.map(i => +i.statistics.viewCount || 0);
    if (views.length) metrics.push({ key: 'recentavg', label: `Average views · last ${views.length} videos`, value: Math.round(views.reduce((a, b) => a + b, 0) / views.length) });
  }
  setPlatform('youtube', { name: 'YouTube', handle: ch.snippet.customUrl || ch.snippet.title, url: `https://www.youtube.com/channel/${env.YT_CHANNEL_ID}`, source: 'YouTube Data API', metrics });
  log('YouTube: updated');
}

// ---- Instagram API with Instagram Login (needs IG_ACCESS_TOKEN, professional account) ----
async function instagram() {
  if (!env.IG_ACCESS_TOKEN) return log('Instagram: no secrets, skipped');
  const t = env.IG_ACCESS_TOKEN, base = 'https://graph.instagram.com';
  const me = await getJSON(`${base}/me?fields=username,followers_count,media_count&access_token=${t}`);
  const media = await getJSON(`${base}/me/media?fields=like_count,comments_count&limit=12&access_token=${t}`);
  const posts = media.data || [];
  const inter = posts.reduce((a, p) => a + (p.like_count || 0) + (p.comments_count || 0), 0);
  const metrics = [{ key: 'followers', label: 'Followers', value: me.followers_count }, { key: 'posts', label: 'Posts', value: me.media_count }];
  if (posts.length) metrics.push({ key: 'avgeng', label: `Average likes + comments · last ${posts.length} posts`, value: Math.round(inter / posts.length) });
  setPlatform('instagram', { source: 'Instagram API', metrics });
  // keep the long-lived token from expiring (valid 60 days, refreshable after 24 h)
  try { await getJSON(`${base}/refresh_access_token?grant_type=ig_refresh_token&access_token=${t}`); } catch (e) { log('Instagram token refresh failed:', e.message); }
  log('Instagram: updated');
}

// ---- TikTok Display API (needs TT_CLIENT_KEY, TT_CLIENT_SECRET, TT_REFRESH_TOKEN; scopes user.info.stats, video.list) ----
async function tiktok() {
  if (!env.TT_CLIENT_KEY || !env.TT_CLIENT_SECRET || !env.TT_REFRESH_TOKEN) return log('TikTok: no secrets, skipped');
  const tok = await getJSON('https://open.tiktokapis.com/v2/oauth/token/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: env.TT_CLIENT_KEY, client_secret: env.TT_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: env.TT_REFRESH_TOKEN }) });
  const H = { Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' };
  const u = (await getJSON('https://open.tiktokapis.com/v2/user/info/?fields=follower_count,likes_count,video_count', { headers: H })).data.user;
  let views = 0, cursor, more = true, pages = 0;
  while (more && pages++ < 50) {
    const v = (await getJSON('https://open.tiktokapis.com/v2/video/list/?fields=view_count', { method: 'POST', headers: H, body: JSON.stringify({ max_count: 20, ...(cursor ? { cursor } : {}) }) })).data;
    views += (v.videos || []).reduce((a, x) => a + (x.view_count || 0), 0); cursor = v.cursor; more = v.has_more;
  }
  setPlatform('tiktok', { source: 'TikTok Display API', metrics: [
    { key: 'followers', label: 'Followers', value: u.follower_count }, { key: 'likes', label: 'Total likes', value: u.likes_count },
    { key: 'views', label: 'Total video views', value: views }, { key: 'videos', label: 'Videos', value: u.video_count }] });
  if (tok.refresh_token && tok.refresh_token !== env.TT_REFRESH_TOKEN) log('::warning::TikTok issued a new refresh token; update the TT_REFRESH_TOKEN secret.');
  log('TikTok: updated');
}

for (const [name, fn] of [['YouTube', youtube], ['Instagram', instagram], ['TikTok', tiktok]]) {
  try { await fn(); } catch (e) { log(`::warning::${name} failed: ${e.message}`); }
}

if (!changed) { log('No API data this run; file left unchanged.'); process.exit(0); }

// history: one row per day, followers per platform
let row = data.history.find(h => h.date === today);
if (!row) { row = { date: today }; data.history.push(row); }
for (const [k, p] of Object.entries(data.platforms)) {
  const f = p.enabled && p.metrics?.find(m => m.key === 'followers');
  if (f && p.updated?.slice(0, 10) === today) row[k] = f.value;
}
data.history.sort((a, b) => a.date.localeCompare(b.date));
data.updated = now;
fs.writeFileSync(FILE, JSON.stringify(data, null, 1) + '\n');
