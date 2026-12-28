const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');
try { require('dotenv').config(); } catch (e) {}
const express = require('express');
const fetch = global.fetch || require('node-fetch');
const { createStorage } = require('./storage');
const auth2FA = require('./auth-2fa');

// ==================== EMAIL CONFIGURATION (RESEND API + SMTP FALLBACK) ====================
const RESEND_API_KEY = (process.env.RESEND_API_KEY || '').trim();
const smtpConfig = {
  host: process.env.SMTP_HOST || process.env.EMAIL_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || process.env.EMAIL_PORT || '465', 10),
  secure: process.env.SMTP_SECURE === 'true' || (process.env.SMTP_PORT || '465') === '465' || process.env.SMTP_SECURE === undefined,
  auth: {
    user: (process.env.SMTP_USER || process.env.EMAIL_USER || '').trim(),
    pass: (process.env.SMTP_PASS || process.env.EMAIL_PASS || '').trim()
  }
};

let smtpTransporter = null;
if (smtpConfig.auth.user && smtpConfig.auth.pass) {
  try {
    const nodemailer = require('nodemailer');
    smtpTransporter = nodemailer.createTransport(smtpConfig);
    console.log('📧 SMTP transporter initialized successfully');
  } catch (err) {
    console.error('❌ Failed to initialize SMTP transporter:', err.message);
  }
}

if (RESEND_API_KEY) {
  console.log('📧 Resend Email API client configured successfully');
} else if (!smtpTransporter) {
  console.log('⚠️ Neither RESEND_API_KEY nor SMTP credentials set. Emails will be logged in simulation mode.');
}

async function sendMail({ to, subject, text, html }) {
  const recipient = String(to || '').trim();
  if (!recipient) return { ok: false, error: 'Recipient email is missing' };

  let lastError = '';

  // 1. Try Resend HTTPS API if configured
  if (RESEND_API_KEY) {
    const fromCandidates = [];
    if (process.env.RESEND_FROM) fromCandidates.push(process.env.RESEND_FROM.trim());
    if (process.env.SMTP_FROM && !/@(gmail|yahoo|outlook|hotmail)\.com/i.test(process.env.SMTP_FROM)) {
      fromCandidates.push(process.env.SMTP_FROM.trim());
    }
    fromCandidates.push('StreamXvault <noreply@streamxvault.online>');
    fromCandidates.push('StreamXvault <noreply@send.streamxvault.online>');
    fromCandidates.push('StreamXvault <support@streamxvault.online>');
    fromCandidates.push('StreamXvault <onboarding@resend.dev>');

    const uniqueFroms = [...new Set(fromCandidates.filter(Boolean))];

    for (const fromAddr of uniqueFroms) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${RESEND_API_KEY}`
          },
          body: JSON.stringify({
            from: fromAddr,
            to: [recipient],
            subject,
            text,
            html
          })
        });

        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          console.log(`✉️  [EMAIL SENT VIA RESEND] Sent to ${recipient} from ${fromAddr} (ID: ${data.id || 'ok'})`);
          return { ok: true, provider: 'resend', id: data.id };
        } else {
          const errData = await res.json().catch(() => ({}));
          const errMsg = errData.message || res.statusText || JSON.stringify(errData);
          lastError = errMsg;
          console.error(`❌ [RESEND API ERROR] (${fromAddr} -> ${recipient}):`, errMsg);
        }
      } catch (err) {
        lastError = err.message;
        console.error(`❌ [RESEND NETWORK ERROR] (${fromAddr} -> ${recipient}):`, err.message);
      }
    }
  }

  // 2. Fallback to Nodemailer SMTP if configured
  if (smtpTransporter) {
    try {
      const from = process.env.SMTP_FROM || `StreamXvault <${smtpConfig.auth.user}>`;
      await smtpTransporter.sendMail({ from, to: recipient, subject, text, html });
      console.log(`✉️  [EMAIL SENT VIA SMTP] Sent successfully to ${recipient}`);
      return { ok: true, provider: 'smtp' };
    } catch (err) {
      lastError = err.message;
      console.error(`❌ [SMTP EMAIL ERROR] Failed to send email to ${recipient}:`, err.message);
    }
  }

  // 3. Simulation fallback when no credentials are configured
  if (!RESEND_API_KEY && !smtpTransporter) {
    console.log(`\n✉️  [SIMULATED EMAIL - NO API KEY]\nTo: ${recipient}\nSubject: ${subject}\nText:\n${text}\n--------------------\n`);
    return { ok: true, simulated: true, error: 'Email service (RESEND_API_KEY or SMTP) is not configured on the server.' };
  }

  return { ok: false, error: lastError || 'Failed to send email' };
}



const BOT_REGEX = /bot|crawler|spider|google|bing|yandex|baidu|slurp|duckduck|postman|headless|axios|python|curl|wget|lighthouse|semrush|ahrefs|dotbot|mj12bot|ia_archiver|monet|adsbot|pingdom/i;
function isRequestBot(req) {
  const ua = req.headers['user-agent'] || '';
  return BOT_REGEX.test(ua);
}

const app = express();
const PORT = Number(process.env.PORT) || 8080;
const SITE = 'https://streamxvault.online';
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'videos.json');
const ANALYTICS_FILE = path.join(DATA_DIR, 'analytics.json');
const DB_KEY = '_database/videos.json';
const VOD_RULES_FILE = path.join(DATA_DIR, 'vod_rules.json');
const VOD_REQUESTS_FILE = path.join(DATA_DIR, 'vod_requests.json');
const VOD_RULES_KEY = '_database/vod_rules.json';
const VOD_REQUESTS_KEY = '_database/vod_requests.json';
const GENRES_FILE = path.join(DATA_DIR, 'genres.json');
const GENRES_KEY = '_database/genres.json';
const DEFAULT_GENRES = ['Trueanal', 'Analonly', 'Nympho', 'Analvids', 'Tushy Raw'];

const CONTACT_CONFIG_FILE = path.join(DATA_DIR, 'contact_config.json');
const CONTACT_CONFIG_KEY = '_database/contact_config.json';
const CONTACT_MESSAGES_FILE = path.join(DATA_DIR, 'contact_messages.json');
const CONTACT_MESSAGES_KEY = '_database/contact_messages.json';
const AUTH_2FA_KEY = '_database/auth_2fa.json';
const DEFAULT_CONTACT_CONFIG = {
  telegramChannelUrl: 'https://t.me/streamxvault',
  telegramChannelName: 'StreamXvault Official',
  telegramChannelDescription: 'Join our official Telegram channel for exclusive updates, instant daily scene alerts, and direct community chat.',
  telegramSupportUrl: 'https://t.me/streamxvault_support',
  telegramSupportUsername: '@streamxvault_support',
  supportEmail: 'support@streamxvault.online',
  businessEmail: 'contact@streamxvault.online',
  dmcaNotice: 'For copyright inquiries or DMCA takedown requests, please email with valid proof of ownership.'
};

const ALLOWED_THUMB_HOSTS = new Set([
  'pub-35e5e185c71b4d2292a6cae626c19d3d.r2.dev',
  'streamxvault.online',
  'www.streamxvault.online'
]);
const R2_ORIGIN_ALIASES = new Set([
  'https://pub-35e5e185c71b4d2292a6cae626c19d3d.r2.dev'
]);
try {
  if (process.env.R2_PUBLIC_URL) {
    const u = new URL(process.env.R2_PUBLIC_URL);
    ALLOWED_THUMB_HOSTS.add(u.hostname);
    R2_ORIGIN_ALIASES.add(u.origin);
  }
} catch (e) {}
const R2_CDN_ORIGIN = (() => {
  try {
    const raw = String(process.env.R2_CDN_URL || process.env.CDN_MEDIA_URL || '').trim();
    if (!raw) return '';
    const u = new URL(raw);
    ALLOWED_THUMB_HOSTS.add(u.hostname);
    return u.origin;
  } catch (e) {
    return '';
  }
})();

function rewriteMediaUrl(url) {
  if (!R2_CDN_ORIGIN || typeof url !== 'string' || !url) return url;
  try {
    const parsed = new URL(url);
    if (R2_ORIGIN_ALIASES.has(parsed.origin)) {
      return R2_CDN_ORIGIN + parsed.pathname + parsed.search + parsed.hash;
    }
  } catch (e) {}
  return url;
}

function withCdnUrls(video) {
  if (!video || !R2_CDN_ORIGIN) return video;
  const copy = Object.assign({}, video, {
    videoUrl: rewriteMediaUrl(video.videoUrl),
    thumbnailUrl: rewriteMediaUrl(video.thumbnailUrl)
  });
  if (video.downloads && typeof video.downloads === 'object') {
    const dlCopy = {};
    Object.keys(video.downloads).forEach((k) => {
      dlCopy[k] = rewriteMediaUrl(video.downloads[k]);
    });
    copy.downloads = dlCopy;
  }
  return copy;
}

let Jimp = null;
try { Jimp = require('jimp'); } catch (err) { Jimp = null; }

let storage;
try { storage = createStorage(); } catch (err) {
  console.error('storage init failed', err.message);
  storage = { mode: 'local', download: async () => null };
}

// Automatically mirror 2FA configuration to Cloudflare R2
auth2FA.setOnSaveHook(async (cfg) => {
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try {
      await storage.upload(AUTH_2FA_KEY, Buffer.from(JSON.stringify(cfg, null, 2)), 'application/json');
      console.log('🔒 2FA security config synced to Cloudflare R2');
    } catch (e) {
      console.error('❌ Failed to backup 2FA to R2:', e.message);
    }
  }
});

// Canonical HTTPS redirect — enforce non-www HTTPS
app.use((req, res, next) => {
  const host = req.headers.host || '';
  const proto = req.headers['x-forwarded-proto'];
  if (host.startsWith('www.') || (proto && proto !== 'https')) {
    const cleanHost = host.replace(/^www\./i, '');
    return res.redirect(301, 'https://' + cleanHost + req.url);
  }
  next();
});
// Block search indexing of backend JSON API endpoints
app.use('/api', (req, res, next) => {
  if (!req.path.startsWith('/embed/')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.use((req, res, next) => {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(function gzipMaybe(req, res, next) {
  const ae = req.headers['accept-encoding'] || '';
  if (!/gzip/i.test(ae)) return next();
  const origSend = res.send.bind(res);
  res.send = function (body) {
    if (body == null || res.getHeader('Content-Encoding')) return origSend(body);
    const type = String(res.getHeader('Content-Type') || '');
    if (!/html|json|javascript|css|xml|svg|text/i.test(type)) return origSend(body);
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    if (buf.length < 800) return origSend(body);
    try {
      const gz = zlib.gzipSync(buf, { level: 5 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return origSend(gz);
    } catch (err) {
      return origSend(body);
    }
  };
  next();
});

function decorateHtml(html, extraScripts) {
  if (html.indexOf('sxv_theme') === -1) {
    html = html.replace(/<head[^>]*>/i, function (open) {
      return open + '\n  <script>try{var t=localStorage.getItem(\x27sxv_theme\x27)||\x27light\x27;document.documentElement.setAttribute(\x27data-theme\x27,t===\x27dark\x27?\x27dark\x27:\x27light\x27);}catch(e){}</script>';
    });
  }
  if (html.indexOf('/css/nav-fx.css') === -1) html = html.replace(/<\/head>/i, '<link rel="stylesheet" href="/css/nav-fx.css?v=4">\n</head>');
  if (html.indexOf('/css/theme-dark.css') === -1) html = html.replace(/<\/head>/i, '<link rel="stylesheet" href="/css/theme-dark.css?v=4">\n</head>');
  var scripts = ['/js/theme.js?v=4', '/js/tracker.js?v=1', '/js/age-gate.js?v=1'].concat(extraScripts || []);
  scripts.forEach(function (src) {
    if (html.indexOf(src.split('?')[0]) === -1) html = html.replace(/<\/body>/i, '<script src="' + src + '" defer></script>\n</body>');
  });
  return html;
}

app.get(['/demand.html', '/demand-form.html'], (req, res) => {
  const name = req.path === '/demand-form.html' ? 'demand-form.html' : 'demand.html';
  const file = path.join(__dirname, 'public', name);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=600');
  res.type('html').send(decorateHtml(fs.readFileSync(file, 'utf8')));
});

app.get(['/contact', '/contact.html'], (req, res) => {
  if (req.path === '/contact.html') return res.redirect(301, '/contact');
  const file = path.join(__dirname, 'public', 'contact.html');
  if (!fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=600');
  res.type('html').send(decorateHtml(fs.readFileSync(file, 'utf8')));
});

app.get('/watch.html', (req, res) => {
  const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  res.redirect(301, '/watch' + qs);
});
app.get('/index.html', (req, res) => {
  res.redirect(301, '/');
});
app.get('/demand', (req, res) => {
  res.redirect(301, '/demand.html');
});
app.get('/favicon.ico', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
  const ico = path.join(__dirname, 'public', 'favicon.ico');
  if (fs.existsSync(ico)) return res.sendFile(ico);
  const png = path.join(__dirname, 'public', 'favicon.png');
  if (fs.existsSync(png)) return res.type('image/png').sendFile(png);
  res.status(204).end();
});
app.get('/sitemap.xml', handleSitemap);

app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  etag: true,
  maxAge: '0',
  setHeaders: function (res, filePath) {
    if (/\.(?:css|js|png|jpe?g|gif|webp|svg|ico|woff2?|mp4)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
    } else if (/\.html$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=120, stale-while-revalidate=600');
    }
  }
}));

app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
  maxAge: '1d'
}));

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

let videosCache = { mtime: 0, data: null };

function repairVideoUrl(video) {
  if (!video || !video.videoUrl) return false;
  const before = video.videoUrl;
  let url = String(video.videoUrl);
  try {
    const vu = new URL(url);
    const vSegs = decodeURIComponent(vu.pathname).split('/').filter(Boolean);
    const thumb = video.thumbnailUrl ? new URL(video.thumbnailUrl) : null;
    const tSegs = thumb ? decodeURIComponent(thumb.pathname).split('/').filter(Boolean) : [];
    if (vSegs.length && tSegs.length && tSegs.includes(vSegs[0]) && tSegs[0] !== vSegs[0]) {
      const idx = tSegs.indexOf(vSegs[0]);
      const prefix = tSegs.slice(0, idx).map(encodeURIComponent).join('/');
      vu.pathname = '/' + prefix + vu.pathname;
      url = vu.toString();
    }
  } catch (err) {}
  if (url !== before) {
    video.videoUrl = url;
    return true;
  }
  return false;
}

function loadVideos() {
  try {
    const st = fs.statSync(DATA_FILE);
    if (videosCache.data && videosCache.mtime === st.mtimeMs) return videosCache.data;
    const videos = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!Array.isArray(videos)) return [];
    let changed = false;
    for (let i = 0; i < videos.length; i++) {
      if (repairVideoUrl(videos[i])) changed = true;
    }
    if (changed) {
      try { saveVideos(videos); } catch (err) {}
    } else {
      videosCache = { mtime: st.mtimeMs, data: videos };
    }
    return videos;
  } catch (err) {
    return videosCache.data || [];
  }
}
function saveVideos(videos) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(videos, null, 2));
  try { videosCache = { mtime: fs.statSync(DATA_FILE).mtimeMs, data: videos }; } catch (err) {
    videosCache = { mtime: Date.now(), data: videos };
  }
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    storage.upload(DB_KEY, Buffer.from(JSON.stringify(videos, null, 2)), 'application/json').catch(function () {});
  }
}

function loadVodRules() {
  try { return JSON.parse(fs.readFileSync(VOD_RULES_FILE, 'utf-8')); } catch (e) { return []; }
}
async function saveVodRules(rules) {
  fs.writeFileSync(VOD_RULES_FILE, JSON.stringify(rules, null, 2));
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try { await storage.upload(VOD_RULES_KEY, Buffer.from(JSON.stringify(rules)), 'application/json'); } catch(e){}
  }
}
function loadVodRequests() {
  try { return JSON.parse(fs.readFileSync(VOD_REQUESTS_FILE, 'utf-8')); } catch (e) { return []; }
}
async function saveVodRequests(reqs) {
  fs.writeFileSync(VOD_REQUESTS_FILE, JSON.stringify(reqs, null, 2));
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try { await storage.upload(VOD_REQUESTS_KEY, Buffer.from(JSON.stringify(reqs)), 'application/json'); } catch(e){}
  }
}

function loadGenres() {
  let list = [];
  try {
    const raw = JSON.parse(fs.readFileSync(GENRES_FILE, 'utf-8'));
    if (Array.isArray(raw)) list = raw.map(g => String(g || '').trim()).filter(Boolean);
  } catch (e) {}
  if (list.length === 0) {
    list = DEFAULT_GENRES.slice();
  }
  const seen = new Set(list.map(g => g.toLowerCase()));
  const videos = loadVideos();
  videos.forEach(v => {
    const g = v && v.genre ? String(v.genre).trim() : '';
    if (g && !seen.has(g.toLowerCase())) {
      seen.add(g.toLowerCase());
      list.push(g);
    }
  });
  return list;
}
async function saveGenres(genres) {
  const seen = new Set();
  const clean = [];
  (Array.isArray(genres) ? genres : []).forEach(g => {
    const t = String(g || '').trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      clean.push(t);
    }
  });
  fs.writeFileSync(GENRES_FILE, JSON.stringify(clean, null, 2));
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try { await storage.upload(GENRES_KEY, Buffer.from(JSON.stringify(clean, null, 2)), 'application/json'); } catch(e){}
  }
  return clean;
}
function ensureGenreExists(genreName) {
  const g = String(genreName || '').trim();
  if (!g) return;
  const current = loadGenres();
  if (!current.some(item => item.toLowerCase() === g.toLowerCase())) {
    current.push(g);
    saveGenres(current).catch(() => {});
  }
}

function loadContactConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONTACT_CONFIG_FILE, 'utf-8'));
    return Object.assign({}, DEFAULT_CONTACT_CONFIG, raw);
  } catch (e) {
    return Object.assign({}, DEFAULT_CONTACT_CONFIG);
  }
}
async function saveContactConfig(cfg) {
  const merged = Object.assign({}, DEFAULT_CONTACT_CONFIG, cfg);
  fs.writeFileSync(CONTACT_CONFIG_FILE, JSON.stringify(merged, null, 2));
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try { await storage.upload(CONTACT_CONFIG_KEY, Buffer.from(JSON.stringify(merged, null, 2)), 'application/json'); } catch(e){}
  }
  return merged;
}

function loadContactMessages() {
  try { return JSON.parse(fs.readFileSync(CONTACT_MESSAGES_FILE, 'utf-8')); } catch (e) { return []; }
}
async function saveContactMessages(msgs) {
  fs.writeFileSync(CONTACT_MESSAGES_FILE, JSON.stringify(msgs, null, 2));
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try { await storage.upload(CONTACT_MESSAGES_KEY, Buffer.from(JSON.stringify(msgs, null, 2)), 'application/json'); } catch(e){}
  }
}

async function syncVideosFromR2() {
  if (!storage || storage.mode !== 'r2') {
    if (!fs.existsSync(DATA_FILE)) {
      console.log('⚠️ No videos.json found.');
    } else {
      console.log(`📦 Loaded ${loadVideos().length} videos from local storage`);
    }
    return;
  }
  try {
    console.log('🔄 Syncing Database from R2...');
    const remoteData = await storage.download(DB_KEY);
    if (remoteData && remoteData.length > 5) {
      const localVideos = loadVideos();
      let remoteVideos = [];
      try { remoteVideos = JSON.parse(remoteData.toString()); } catch(e) {}
      if (remoteVideos.length >= localVideos.length) {
        fs.writeFileSync(DATA_FILE, remoteData);
        console.log('📦 Database synced from R2');
      } else {
        await saveVideos(localVideos);
      }
    } else {
      const localVideos = loadVideos();
      if (localVideos.length > 0) {
        await saveVideos(localVideos);
      } else {
        const fallback = await storage.download('videos.json');
        if (fallback && fallback.length > 5) {
          fs.writeFileSync(DATA_FILE, fallback);
          if (typeof storage.upload === 'function') await storage.upload(DB_KEY, fallback, 'application/json');
        }
      }
    }
    const remoteVodRules = await storage.download(VOD_RULES_KEY);
    if (remoteVodRules && remoteVodRules.length > 2) fs.writeFileSync(VOD_RULES_FILE, remoteVodRules);
    
    const remoteVodRequests = await storage.download(VOD_REQUESTS_KEY);
    if (remoteVodRequests && remoteVodRequests.length > 2) fs.writeFileSync(VOD_REQUESTS_FILE, remoteVodRequests);

    const remoteGenres = await storage.download(GENRES_KEY);
    if (remoteGenres && remoteGenres.length > 2) fs.writeFileSync(GENRES_FILE, remoteGenres);

    const remoteContactConfig = await storage.download(CONTACT_CONFIG_KEY);
    if (remoteContactConfig && remoteContactConfig.length > 2) fs.writeFileSync(CONTACT_CONFIG_FILE, remoteContactConfig);

    const remoteContactMessages = await storage.download(CONTACT_MESSAGES_KEY);
    if (remoteContactMessages && remoteContactMessages.length > 2) fs.writeFileSync(CONTACT_MESSAGES_FILE, remoteContactMessages);

    // Sync 2FA Authentication config from R2
    const remoteAuth2FA = await storage.download(AUTH_2FA_KEY);
    if (remoteAuth2FA && remoteAuth2FA.length > 2) {
      try {
        const parsed = JSON.parse(remoteAuth2FA.toString('utf8'));
        if (parsed && typeof parsed === 'object') {
          const authDir = path.dirname(auth2FA.CONFIG_FILE);
          if (!fs.existsSync(authDir)) fs.mkdirSync(authDir, { recursive: true });
          fs.writeFileSync(auth2FA.CONFIG_FILE, remoteAuth2FA);
          console.log('🔒 2FA security config synced from Cloudflare R2');
        }
      } catch (e) {
        console.error('⚠️ Failed to parse 2FA config from R2:', e.message);
      }
    } else {
      // If R2 has no 2FA config yet, but local disk has an active config, seed R2
      const localCfg = auth2FA.load2FAConfig();
      if (localCfg.enabled && localCfg.secret && typeof storage.upload === 'function') {
        try {
          await storage.upload(AUTH_2FA_KEY, Buffer.from(JSON.stringify(localCfg, null, 2)), 'application/json');
          console.log('🔒 Seeded local 2FA config to Cloudflare R2');
        } catch (e) {
          console.error('⚠️ Failed to seed 2FA config to R2:', e.message);
        }
      }
    }
  } catch (err) {
    console.error('❌ R2 Sync failed:', err.message);
  }
}

let r2SyncPromise = null;
function ensureR2Sync() {
  if (r2SyncPromise) return r2SyncPromise;
  r2SyncPromise = syncVideosFromR2();
  return r2SyncPromise;
}

function emptyAnalytics() {
  return { visitors: 0, pageviewsToday: 0, watchesToday: 0, day: '', countries: {}, referrers: {}, videoViews: {}, videoRecent: [], seenUids: {} };
}
function loadAnalytics() {
  try {
    const data = JSON.parse(fs.readFileSync(ANALYTICS_FILE, 'utf8'));
    return Object.assign(emptyAnalytics(), data);
  } catch (err) {
    return emptyAnalytics();
  }
}
let analytics = loadAnalytics();
const live = new Map();
const adminTokens = new Set();
const rate = new Map();

function todayStamp() { return new Date().toISOString().slice(0, 10); }
function rollDay() {
  const day = todayStamp();
  if (analytics.day !== day) {
    analytics.day = day;
    analytics.pageviewsToday = 0;
    analytics.watchesToday = 0;
  }
}
function saveAnalytics() {
  try { fs.writeFileSync(ANALYTICS_FILE, JSON.stringify(analytics)); } catch (err) {}
}
setInterval(saveAnalytics, 30000);

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(function (part) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
const revokedTokens = new Set();

// Persistent HMAC session authentication across server redeploys and restarts
const SESSION_SECRET = process.env.ADMIN_PASSWORD || process.env.SESSION_SECRET || 'streamxvault-secure-admin-session-2026';

function signAdminSession(username = 'admin') {
  const exp = Date.now() + (30 * 24 * 60 * 60 * 1000); // 30-day session
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = Buffer.from(JSON.stringify({ u: username, exp, n: nonce })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminSession(tokenStr) {
  if (!tokenStr || typeof tokenStr !== 'string') return false;
  if (revokedTokens.has(tokenStr)) return false;
  if (adminTokens.has(tokenStr)) return true;

  const parts = tokenStr.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  } catch (e) {
    return false;
  }

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.exp || typeof data.exp !== 'number') return false;
    if (Date.now() > data.exp) return false;
    const expectUser = process.env.ADMIN_USERNAME || 'admin';
    if (data.u && data.u !== expectUser) return false;
    adminTokens.add(tokenStr);
    return true;
  } catch (e) {
    return false;
  }
}

function getRequestToken(req) {
  const cookie = parseCookies(req).sxv_admin || '';
  if (cookie) return cookie;
  const headerToken = req.headers['x-admin-token'] || '';
  if (headerToken) return headerToken;
  const auth = String(req.headers['authorization'] || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function isAdmin(req) {
  const token = getRequestToken(req);
  if (!token) return false;
  return verifyAdminSession(token);
}
function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(401).json({ error: 'Unauthorized' });
  next();
}
function countryOf(req) {
  const raw = String(req.headers['cf-ipcountry'] || req.headers['x-country'] || req.headers['x-vercel-ip-country'] || '').toUpperCase();
  if (/^[A-Z]{2}$/.test(raw) && raw !== 'XX' && raw !== 'T1') return raw;
  return 'Unknown';
}
function safeRef(value) {
  const raw = String(value || 'direct').toLowerCase().replace(/^www\./, '').slice(0, 80);
  if (!raw || raw === 'direct') return 'direct';
  if (raw.indexOf('streamxvault') !== -1) return 'direct';
  if (!/^[a-z0-9.-]+$/.test(raw)) return 'other';
  return raw;
}
function bump(map, key, by) {
  map[key] = (map[key] || 0) + (by || 1);
}

const pending2FASetups = new Map();

app.post('/api/auth/login', async (req, res) => {
  await ensureR2Sync();
  const clientIp = req.headers['cf-connecting-ip'] || 
                   req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 
                   req.socket.remoteAddress;

  const rateCheck = auth2FA.checkRateLimit(clientIp);
  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Too many failed attempts. Temporarily locked for security. Please try again in ${rateCheck.waitMins} minute(s).`
    });
  }

  const user = String((req.body && req.body.username) || '');
  const pass = String((req.body && req.body.password) || '');
  const expectUser = process.env.ADMIN_USERNAME || 'admin';
  const expectPass = process.env.ADMIN_PASSWORD || '';

  if (!expectPass || user !== expectUser || pass !== expectPass) {
    auth2FA.recordFailedLogin(clientIp);
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Credentials are correct. Check if 2FA is enabled.
  const cfg2FA = auth2FA.load2FAConfig();
  if (cfg2FA.enabled && cfg2FA.secret) {
    const tempToken = auth2FA.createPreAuthSession(user);
    return res.json({
      requires2FA: true,
      tempToken,
      message: 'Please enter the 6-digit verification code from your authenticator app.'
    });
  }

  // 2FA is not enabled
  auth2FA.resetLoginRateLimit(clientIp);
  const token = signAdminSession(user);
  adminTokens.add(token);
  res.setHeader('Set-Cookie', 'sxv_admin=' + token + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000');
  res.json({ ok: true, token, requires2FA: false, requires2FASetup: true });
});

app.post('/api/auth/verify-2fa', async (req, res) => {
  await ensureR2Sync();
  const clientIp = req.headers['cf-connecting-ip'] || 
                   req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 
                   req.socket.remoteAddress;

  const rateCheck = auth2FA.checkRateLimit(clientIp);
  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Too many failed attempts. Please try again in ${rateCheck.waitMins} minute(s).`
    });
  }

  const tempToken = String((req.body && req.body.tempToken) || '');
  const code = String((req.body && req.body.code) || '');

  const session = auth2FA.getPreAuthSession(tempToken);
  if (!session) {
    return res.status(401).json({ error: '2FA session expired. Please log in again.' });
  }

  session.attempts = (session.attempts || 0) + 1;
  if (session.attempts > 5) {
    auth2FA.consumePreAuthSession(tempToken);
    auth2FA.recordFailedLogin(clientIp);
    return res.status(429).json({ error: 'Too many invalid attempts. Session terminated.' });
  }

  const cfg2FA = auth2FA.load2FAConfig();
  if (!cfg2FA.enabled || !cfg2FA.secret) {
    return res.status(400).json({ error: 'Two-factor authentication is not configured.' });
  }

  const verifyResult = auth2FA.verifyCodeOrBackup(cfg2FA, code);
  if (!verifyResult.valid) {
    auth2FA.recordFailedLogin(clientIp);
    if (verifyResult.replayed) {
      return res.status(400).json({ error: 'This code was already used. Please wait for the next 30-second code.' });
    }
    return res.status(401).json({ error: 'Invalid 2FA code. Please check your authenticator app.' });
  }

  // 2FA Verification successful
  auth2FA.consumePreAuthSession(tempToken);
  auth2FA.resetLoginRateLimit(clientIp);

  const token = signAdminSession(session.username || 'admin');
  adminTokens.add(token);
  res.setHeader('Set-Cookie', 'sxv_admin=' + token + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000');
  res.json({
    ok: true,
    token,
    usedBackupCode: verifyResult.type === 'backup',
    message: 'Two-Factor Authentication verified successfully.'
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = getRequestToken(req);
  if (token) {
    adminTokens.delete(token);
    revokedTokens.add(token);
    pending2FASetups.delete(token);
  }
  res.setHeader('Set-Cookie', 'sxv_admin=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/auth/status', async (req, res) => {
  await ensureR2Sync();
  const loggedIn = isAdmin(req);
  const cfg2FA = auth2FA.load2FAConfig();
  res.json({
    isAdmin: loggedIn,
    twoFactorEnabled: cfg2FA.enabled && !!cfg2FA.secret
  });
});

// ==================== 2FA MANAGEMENT (ADMIN ONLY) ====================
app.get('/api/admin/2fa/status', requireAdmin, async (req, res) => {
  await ensureR2Sync();
  const cfg = auth2FA.load2FAConfig();
  const backupCodesTotal = Array.isArray(cfg.backupCodes) ? cfg.backupCodes.length : 0;
  const backupCodesRemaining = Array.isArray(cfg.backupCodes) 
    ? cfg.backupCodes.filter(c => typeof c === 'object' ? !c.used : true).length 
    : 0;

  res.json({
    enabled: cfg.enabled && !!cfg.secret,
    configuredAt: cfg.configuredAt,
    backupCodesTotal,
    backupCodesRemaining,
    formattedSecret: cfg.secret ? auth2FA.formatSecret(cfg.secret) : '',
    secret: cfg.secret || '',
    storagePersistent: !!(storage && storage.mode === 'r2')
  });
});

app.post('/api/admin/2fa/setup/start', requireAdmin, (req, res) => {
  const adminToken = parseCookies(req).sxv_admin || '';
  let secret = '';
  const customSecret = String((req.body && req.body.customSecret) || '').trim().replace(/[\s-]+/g, '').replace(/=+$/, '').toUpperCase();
  if (customSecret) {
    if (!/^[A-Z2-7]{16,64}$/.test(customSecret)) {
      if (/^\d{6}$/.test(customSecret)) {
        return res.status(400).json({
          error: 'The code you entered is a 6-digit rolling code, not a 32-letter Secret Key. Authenticator apps deliberately hide the secret key. Please click "Generate New 2FA Key" to scan a fresh QR code.'
        });
      }
      return res.status(400).json({ error: 'Invalid secret format. Base32 secrets must be 16 to 64 letters (A-Z) and digits (2-7).' });
    }
    secret = customSecret;
  } else {
    secret = auth2FA.generateSecret();
  }
  const backupCodes = auth2FA.generateBackupCodes(8);
  const expectUser = process.env.ADMIN_USERNAME || 'admin';
  const otpauthUri = auth2FA.getOtpauthUri(secret, expectUser, 'StreamXvault');

  pending2FASetups.set(adminToken, {
    secret,
    backupCodes,
    createdAt: Date.now()
  });

  res.json({
    secret,
    formattedSecret: auth2FA.formatSecret(secret),
    otpauthUri,
    backupCodes
  });
});

app.post('/api/admin/2fa/setup/confirm', requireAdmin, async (req, res) => {
  const adminToken = parseCookies(req).sxv_admin || '';
  const pending = pending2FASetups.get(adminToken);
  if (!pending) {
    return res.status(400).json({ error: '2FA setup session expired. Please click "Enable 2FA" again.' });
  }

  const code = String((req.body && req.body.code) || '').trim();
  const totpRes = auth2FA.verifyTOTP(pending.secret, code, 0);

  if (!totpRes.valid) {
    return res.status(400).json({ error: 'Verification code incorrect. Please verify the 6-digit code on your phone and try again.' });
  }

  // Save 2FA config
  const cfg = {
    enabled: true,
    secret: pending.secret,
    backupCodes: pending.backupCodes.map(code => ({ code, used: false, usedAt: null })),
    configuredAt: new Date().toISOString(),
    lastUsedStep: totpRes.step
  };

  if (!auth2FA.save2FAConfig(cfg)) {
    return res.status(500).json({ error: 'Failed to save 2FA configuration.' });
  }

  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try {
      await storage.upload(AUTH_2FA_KEY, Buffer.from(JSON.stringify(cfg, null, 2)), 'application/json');
      console.log('🔒 2FA setup confirmed and backed up to Cloudflare R2');
    } catch (e) {
      console.error('⚠️ Failed to backup 2FA to R2 during confirmation:', e.message);
    }
  }

  pending2FASetups.delete(adminToken);
  res.json({
    ok: true,
    message: 'Two-Factor Authentication is now active! Your admin panel is fully protected.'
  });
});

app.post('/api/admin/2fa/disable', requireAdmin, async (req, res) => {
  const pass = String((req.body && req.body.password) || '');
  const code = String((req.body && req.body.code) || '');
  const expectPass = process.env.ADMIN_PASSWORD || '';

  if (!expectPass || pass !== expectPass) {
    return res.status(401).json({ error: 'Current admin password incorrect.' });
  }

  const cfg = auth2FA.load2FAConfig();
  if (cfg.enabled && cfg.secret) {
    const verifyResult = auth2FA.verifyCodeOrBackup(cfg, code);
    if (!verifyResult.valid) {
      return res.status(401).json({ error: 'Invalid 2FA code. Please enter the current code from your phone.' });
    }
  }

  cfg.enabled = false;
  cfg.secret = '';
  cfg.backupCodes = [];
  cfg.configuredAt = null;
  auth2FA.save2FAConfig(cfg);
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try {
      await storage.upload(AUTH_2FA_KEY, Buffer.from(JSON.stringify(cfg, null, 2)), 'application/json');
      console.log('🔒 2FA disabled and updated in Cloudflare R2');
    } catch (e) {
      console.error('⚠️ Failed to update disabled 2FA in R2:', e.message);
    }
  }

  res.json({ ok: true, message: 'Two-Factor Authentication has been disabled.' });
});

app.post('/api/admin/2fa/backup-codes/regenerate', requireAdmin, async (req, res) => {
  const code = String((req.body && req.body.code) || '');
  const cfg = auth2FA.load2FAConfig();

  if (!cfg.enabled || !cfg.secret) {
    return res.status(400).json({ error: '2FA is not enabled.' });
  }

  const totpRes = auth2FA.verifyTOTP(cfg.secret, code, cfg.lastUsedStep);
  if (!totpRes.valid) {
    return res.status(401).json({ error: 'Invalid 2FA code. Please provide current authenticator code.' });
  }

  cfg.lastUsedStep = totpRes.step;
  const newCodes = auth2FA.generateBackupCodes(8);
  cfg.backupCodes = newCodes.map(c => ({ code: c, used: false, usedAt: null }));
  auth2FA.save2FAConfig(cfg);
  if (storage && storage.mode === 'r2' && typeof storage.upload === 'function') {
    try {
      await storage.upload(AUTH_2FA_KEY, Buffer.from(JSON.stringify(cfg, null, 2)), 'application/json');
      console.log('🔒 New backup codes saved to Cloudflare R2');
    } catch (e) {
      console.error('⚠️ Failed to update backup codes in R2:', e.message);
    }
  }

  res.json({ ok: true, backupCodes: newCodes });
});


app.get('/api/admin/videos', requireAdmin, (req, res) => {
  res.json(loadVideos().sort((a, b) => new Date(b.uploadedAt || 0) - new Date(a.uploadedAt || 0)));
});
async function triggerTelegramWebhook(videoData) {
  const webhookUrl = process.env.MAKE_WEBHOOK_URL || 'https://hook.eu1.make.com/vbt4url5zn4rduygj66pkyvz2m5hq98u';
  
  if (!webhookUrl) return;

  const id = videoData.id || videoData.videoId || '';
  const title = videoData.title || '';

  // Ensure the full HTTPS domain is prepended to the image path
  const thumbFile = videoData.thumbnailFile || videoData.thumbnailFilename || '';
  let image = '';
  if (thumbFile) {
    image = thumbFile.startsWith('http://') || thumbFile.startsWith('https://')
      ? thumbFile
      : `https://streamxvault.online/${thumbFile.replace(/^\/+/, '')}`;
  } else if (videoData.thumbnailUrl) {
    const rawThumb = String(videoData.thumbnailUrl).trim();
    image = rawThumb.startsWith('http://') || rawThumb.startsWith('https://')
      ? rawThumb
      : `https://streamxvault.online/${rawThumb.replace(/^\/+/, '')}`;
  }
  
  // Guarantee a valid fallback image so Telegram 'Send a photo' never receives an empty URL
  if (!image) {
    image = id
      ? `https://streamxvault.online/og-image/${encodeURIComponent(id)}.jpg`
      : 'https://streamxvault.online/images/logo.png';
  }

  const payload = {
    title: title || 'New Video Upload',
    url: `https://streamxvault.online/watch?v=${id}`,
    watchUrl: `https://streamxvault.online/watch?v=${id}`,
    id: id,
    videoId: id,
    // Ensure the full HTTPS domain is prepended to the image path
    image: image,
    photo: image,
    photoUrl: image,
    imageUrl: image,
    thumbnailUrl: image,
    thumbnailFile: image,
    httpUrl: image
  };

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (response.ok) {
      console.log('Success: Make.com webhook triggered for Telegram.');
    } else {
      console.error('Make.com webhook rejected the payload. Status:', response.status);
    }
  } catch (error) {
    console.error('Network error reaching Make.com:', error.message);
  }
}

app.get('/api/genres', (req, res) => {
  res.json(loadGenres());
});

app.post('/api/admin/genres', requireAdmin, async (req, res) => {
  const body = req.body || {};
  const current = loadGenres();
  if (Array.isArray(body.genres)) {
    const saved = await saveGenres(body.genres);
    return res.json({ ok: true, genres: saved });
  }
  const newGenre = String(body.genre || body.name || '').trim();
  if (!newGenre) return res.status(400).json({ error: 'Genre name is required' });
  if (current.some(g => g.toLowerCase() === newGenre.toLowerCase())) {
    return res.status(400).json({ error: 'Genre category already exists' });
  }
  current.push(newGenre);
  const saved = await saveGenres(current);
  res.json({ ok: true, genres: saved, added: newGenre });
});

app.put('/api/admin/genres', requireAdmin, async (req, res) => {
  const body = req.body || {};
  const oldName = String(body.oldName || '').trim();
  const newName = String(body.newName || '').trim();
  if (!oldName || !newName) return res.status(400).json({ error: 'Both oldName and newName are required' });
  let current = loadGenres();
  current = current.map(g => g.toLowerCase() === oldName.toLowerCase() ? newName : g);
  const saved = await saveGenres(current);
  const videos = loadVideos();
  let updatedCount = 0;
  videos.forEach(v => {
    if (v && v.genre && v.genre.toLowerCase() === oldName.toLowerCase()) {
      v.genre = newName;
      updatedCount++;
    }
  });
  if (updatedCount > 0) saveVideos(videos);
  res.json({ ok: true, genres: saved, updatedCount });
});

app.delete('/api/admin/genres/:name', requireAdmin, async (req, res) => {
  const target = decodeURIComponent(req.params.name || '').trim();
  if (!target) return res.status(400).json({ error: 'Genre name required' });
  let list = [];
  try {
    const raw = JSON.parse(fs.readFileSync(GENRES_FILE, 'utf-8'));
    if (Array.isArray(raw)) list = raw.map(g => String(g || '').trim()).filter(Boolean);
  } catch (e) {}
  if (list.length === 0) list = loadGenres();
  const filtered = list.filter(g => g.toLowerCase() !== target.toLowerCase());
  const saved = await saveGenres(filtered);
  res.json({ ok: true, genres: loadGenres(), savedGenres: saved });
});

function parseTags(input) {
  if (!input) return [];
  const raw = Array.isArray(input) ? input.join(',') : String(input);
  const seen = new Set();
  const out = [];
  raw.split(/[,#]+/).forEach(part => {
    const clean = part.trim().replace(/^#+/, '').trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  });
  return out;
}

function isSafeExternalHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
    if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return null;
    if (host === '[::1]' || host === '::1' || host.startsWith('[fe80:') || host.startsWith('[fc') || host.startsWith('[fd')) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

function setProxyCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Authorization, X-Admin-Token, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
}

function rewriteM3u8Playlist(playlistText, baseUrl) {
  const proxyPrefix = '/api/admin/proxy-media?url=';
  return String(playlistText || '')
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite embedded URI="..." attributes (e.g. #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA)
        return line.replace(/URI="([^"]+)"/g, (match, ref) => {
          try {
            const abs = new URL(ref, baseUrl).toString();
            return `URI="${proxyPrefix}${encodeURIComponent(abs)}"`;
          } catch (e) {
            return match;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).toString();
        return `${proxyPrefix}${encodeURIComponent(abs)}`;
      } catch (e) {
        return line;
      }
    })
    .join('\n');
}

// Media proxy endpoint for CORS-free video playback, scrubbing, and HLS/MP4 inspection
app.options('/api/admin/proxy-media', (req, res) => {
  setProxyCorsHeaders(req, res);
  res.status(204).end();
});

const { Readable } = require('stream');

app.get('/api/admin/proxy-media', requireAdmin, async (req, res) => {
  const targetUrl = String(req.query.url || '').trim();
  const parsed = isSafeExternalHttpUrl(targetUrl);
  if (!parsed) {
    return res.status(400).send('Invalid or unsafe media URL');
  }

  setProxyCorsHeaders(req, res);

  try {
    const upstreamHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept': '*/*',
      'Referer': parsed.origin + '/'
    };
    if (req.headers.range) {
      upstreamHeaders['Range'] = req.headers.range;
    }

    const upstream = await fetch(parsed.toString(), {
      headers: upstreamHeaders,
      redirect: 'follow',
      signal: AbortSignal.timeout(30000)
    });

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const isPlaylist = /mpegurl/i.test(contentType) || /\.m3u8$/i.test(parsed.pathname);

    if (isPlaylist && upstream.ok) {
      const playlistText = await upstream.text();
      if (playlistText.trimStart().startsWith('#EXTM3U')) {
        const rewritten = rewriteM3u8Playlist(playlistText, upstream.url || parsed.toString());
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.send(rewritten);
      }
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      return res.send(playlistText);
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', contentType);
    const hasEncoding = !!upstream.headers.get('content-encoding');
    ['content-range', 'accept-ranges', 'etag', 'last-modified'].forEach((h) => {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    });
    if (!hasEncoding && upstream.headers.get('content-length')) {
      res.setHeader('Content-Length', upstream.headers.get('content-length'));
    }
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }

    if (upstream.body) {
      const nodeStream = typeof upstream.body.pipe === 'function'
        ? upstream.body
        : Readable.fromWeb(upstream.body);
      req.on('close', () => {
        try { if (!nodeStream.destroyed) nodeStream.destroy(); } catch (e) {}
      });
      nodeStream.on('error', (streamErr) => {
        console.warn('Proxy upstream stream error:', streamErr.message);
        if (!res.headersSent) res.status(502);
        res.end();
      });
      return nodeStream.pipe(res);
    }

    return res.end();
  } catch (err) {
    console.error('❌ proxy-media error:', err.message);
    if (!res.headersSent) {
      res.status(502).send('Proxy error: ' + err.message);
    }
  }
});

// Same-origin thumbnail uploader (uploads client-captured frame directly via server -> R2 with 0 browser PUT CORS)
app.post('/api/admin/upload-thumbnail', requireAdmin, express.json({ limit: '10mb' }), async (req, res) => {
  try {
    const dataUrl = String((req.body && req.body.dataUrl) || '');
    const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) {
      return res.status(400).json({ error: 'Valid base64 image dataUrl (jpeg, png, webp) is required' });
    }

    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const ext = mimeType === 'image/png' ? 'png' : (mimeType === 'image/webp' ? 'webp' : 'jpg');
    const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');

    if (!buffer.length || buffer.length > 8 * 1024 * 1024) {
      return res.status(400).json({ error: 'Thumbnail image size invalid or exceeds 8MB limit' });
    }

    const filename = `thumbnails/auto_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${ext}`;
    let publicUrl = '';
    if (storage && typeof storage.upload === 'function') {
      publicUrl = await storage.upload(filename, buffer, mimeType);
    } else {
      const fallbackPath = path.join(__dirname, 'uploads', filename);
      const dir = path.dirname(fallbackPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fallbackPath, buffer);
      publicUrl = `/uploads/${filename}`;
    }

    return res.json({
      success: true,
      thumbnailUrl: publicUrl,
      publicUrl,
      key: filename
    });
  } catch (err) {
    console.error('❌ upload-thumbnail error:', err.message);
    return res.status(500).json({ error: 'Failed to store thumbnail: ' + err.message });
  }
});

// Direct R2 Presigned & Multipart Upload endpoints for Admin panel uploads
app.post('/api/upload/presign', requireAdmin, async (req, res) => {
  try {
    if (!storage || storage.mode !== 'r2' || typeof storage.getPresignedUploadUrl !== 'function') {
      return res.json({ direct: false, message: 'Direct R2 upload not active' });
    }
    const body = req.body || {};
    const filename = String(body.filename || 'file.bin');
    const contentType = String(body.contentType || 'application/octet-stream');
    const fileType = body.fileType === 'thumbnail' ? 'thumbnail' : 'video';
    const id = crypto.randomUUID();
    const ext = path.extname(filename).replace(/[^a-zA-Z0-9.]/g, '') || (fileType === 'thumbnail' ? '.jpg' : '.mp4');
    const key = fileType === 'thumbnail' ? `thumbnails/${id}${ext}` : `videos/${id}${ext}`;

    const uploadUrl = await storage.getPresignedUploadUrl(key, contentType);
    const publicUrl = storage.getUrl(key);
    return res.json({ direct: true, uploadUrl, publicUrl, key, id });
  } catch (err) {
    console.error('❌ Presign error:', err.message);
    return res.status(500).json({ error: 'Failed to generate upload URL' });
  }
});

app.post('/api/upload/multipart/create', requireAdmin, async (req, res) => {
  try {
    if (!storage || storage.mode !== 'r2' || typeof storage.createMultipartUpload !== 'function') {
      return res.json({ direct: false });
    }
    const body = req.body || {};
    const filename = String(body.filename || 'video.mp4');
    const contentType = String(body.contentType || 'video/mp4');
    const id = crypto.randomUUID();
    const ext = path.extname(filename).replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
    const key = `videos/${id}${ext}`;

    const uploadId = await storage.createMultipartUpload(key, contentType);
    const publicUrl = storage.getUrl(key);
    return res.json({ direct: true, uploadId, key, id, publicUrl });
  } catch (err) {
    console.error('❌ Multipart create error:', err.message);
    return res.status(500).json({ error: 'Failed to create multipart upload' });
  }
});

app.post('/api/upload/multipart/presign-part', requireAdmin, async (req, res) => {
  try {
    const { key, uploadId, partNumber } = req.body || {};
    if (!key || !uploadId || !partNumber) return res.status(400).json({ error: 'Missing multipart params' });
    const url = await storage.getPresignedPartUrl(String(key), String(uploadId), Number(partNumber));
    return res.json({ url });
  } catch (err) {
    console.error('❌ Multipart presign-part error:', err.message);
    return res.status(500).json({ error: 'Failed to presign upload part' });
  }
});

app.post('/api/upload/multipart/complete', requireAdmin, async (req, res) => {
  try {
    const { key, uploadId, parts } = req.body || {};
    if (!key || !uploadId || !Array.isArray(parts)) return res.status(400).json({ error: 'Missing completion params' });
    const publicUrl = await storage.completeMultipartUpload(String(key), String(uploadId), parts);
    return res.json({ ok: true, publicUrl });
  } catch (err) {
    console.error('❌ Multipart complete error:', err.message);
    return res.status(500).json({ error: 'Failed to complete multipart upload' });
  }
});

app.post('/api/upload/multipart/abort', requireAdmin, async (req, res) => {
  try {
    const { key, uploadId } = req.body || {};
    if (key && uploadId && storage && typeof storage.abortMultipartUpload === 'function') {
      await storage.abortMultipartUpload(String(key), String(uploadId));
    }
    return res.json({ ok: true });
  } catch (err) {
    return res.json({ ok: false });
  }
});


// Server-side video & HLS thumbnail extraction (bypasses browser CORS completely)
const { execFile } = require('child_process');

app.post('/api/admin/extract-video-thumbnail', requireAdmin, async (req, res) => {
  const rawVideoUrl = String((req.body && req.body.videoUrl) || '').trim();
  const parsedNum = Number(req.body && req.body.time);
  const seekTime = (!isNaN(parsedNum) && parsedNum > 0) ? Number(parsedNum.toFixed(2)) : 15;
  const isExact = Boolean(req.body && req.body.exact);

  const parsedUrl = isSafeExternalHttpUrl(rawVideoUrl);
  if (!parsedUrl) {
    return res.status(400).json({ error: 'Valid public HTTP/HTTPS videoUrl is required' });
  }

  // Speed optimization: For multi-variant master HLS streams, prefer the 720p variant (video_2.m3u8)
  // to avoid downloading heavy 4K/1080p chunks over the network when generating 1280px thumbnails
  let videoUrl = parsedUrl.toString();
  if (/\/master\.m3u8(\?|$)/i.test(videoUrl)) {
    const fastVariant = videoUrl.replace(/\/master\.m3u8(\?|$)/i, '/video_2.m3u8$1');
    try {
      const headCheck = await fetch(fastVariant, { method: 'HEAD', signal: AbortSignal.timeout(2500) });
      const ct = String(headCheck.headers.get('content-type') || '');
      if (headCheck.ok && !/text\/html/i.test(ct)) {
        videoUrl = fastVariant;
      }
    } catch (e) {}
  }

  const browserUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

  // Hybrid accurate seek: jump fast via input -ss up to 6s before target, then output-seek -ss to exact millisecond
  const extractFrame = (targetUrl, seek, { withReferer = false, accurate = true } = {}) => new Promise((resolve, reject) => {
    const args = ['-user_agent', browserUa];
    if (withReferer) {
      args.push('-headers', `Referer: ${parsedUrl.origin}/\r\n`);
    }
    args.push('-analyzeduration', '2000000', '-probesize', '2000000');

    if (accurate) {
      const coarse = seek > 8 ? Number((seek - 6).toFixed(2)) : 0;
      const fine = Number((seek - coarse).toFixed(2));
      if (coarse > 0) args.push('-ss', String(coarse));
      args.push('-i', targetUrl);
      if (fine > 0) args.push('-ss', String(fine));
    } else {
      args.push('-ss', String(seek), '-i', targetUrl);
    }

    args.push(
      '-an',
      '-sn',
      '-frames:v', '1',
      '-f', 'image2pipe',
      '-c:v', 'mjpeg',
      '-q:v', '2',
      '-vf', 'scale=1280:-2',
      'pipe:1'
    );
    execFile('ffmpeg', args, { maxBuffer: 10 * 1024 * 1024, encoding: 'buffer', timeout: 45000 }, (err, stdout, stderr) => {
      if (err) {
        const stderrTail = stderr ? String(stderr).trim().split(/\r?\n/).slice(-3).join(' | ') : '';
        return reject(new Error(stderrTail || err.message));
      }
      if (!stdout || stdout.length < 100) return reject(new Error('Empty frame output'));
      resolve(stdout);
    });
  });

  try {
    let buffer = null;
    let actualTime = seekTime;
    try {
      buffer = await extractFrame(videoUrl, seekTime, { withReferer: false, accurate: true });
    } catch (e1) {
      console.warn(`Extraction at ${seekTime}s (exact=${isExact}) failed:`, e1.message);

      // Detect if URL actually points to an HTML page rather than a media stream
      try {
        const probe = await fetch(videoUrl, {
          method: 'GET',
          headers: { 'User-Agent': browserUa, 'Range': 'bytes=0-511' },
          signal: AbortSignal.timeout(4000)
        });
        const ct = String(probe.headers.get('content-type') || '');
        if (/text\/html/i.test(ct)) {
          return res.status(400).json({ error: 'URL points to a webpage (HTML), not a direct .mp4 or .m3u8 video stream' });
        }
      } catch (e) {}

      // Fallback A: Try coarse keyframe seek at same timestamp (helps streams without accurate intermediate PTS)
      try {
        buffer = await extractFrame(videoUrl, seekTime, { withReferer: false, accurate: false });
      } catch (eCoarse) {}

      // Fallback B: Retry exact seekTime with Referer header
      if (!buffer) {
        try {
          buffer = await extractFrame(videoUrl, seekTime, { withReferer: true, accurate: true });
        } catch (eRef) {}
      }

      // Fallback C: Retry original master playlist URL at exact seekTime if fastVariant failed
      if (!buffer && videoUrl !== parsedUrl.toString()) {
        try {
          buffer = await extractFrame(parsedUrl.toString(), seekTime, { withReferer: false, accurate: true });
          videoUrl = parsedUrl.toString();
        } catch (eMaster) {}
      }

      // CRITICAL: When caller explicitly requested an exact frame, NEVER silently swap it back to 15s / 2s auto-frame!
      if (!buffer && isExact) {
        return res.status(422).json({
          error: `Could not extract exact frame at ${seekTime}s (timestamp may exceed video duration or stream rejected seek).`
        });
      }

      // Auto-mode fallbacks (only when !isExact): try shorter timestamps
      if (!buffer && seekTime > 60) {
        try {
          actualTime = Math.round(seekTime / 2);
          buffer = await extractFrame(videoUrl, actualTime, { withReferer: true, accurate: false });
        } catch (e2) {}
      }
      if (!buffer && seekTime !== 15) {
        try {
          actualTime = 15;
          buffer = await extractFrame(videoUrl, 15, { withReferer: true, accurate: false });
        } catch (e3) {}
      }
      if (!buffer && seekTime > 2) {
        try {
          actualTime = 2;
          buffer = await extractFrame(videoUrl, 2, { withReferer: true, accurate: false });
        } catch (e4) {
          throw new Error('FFmpeg extraction failed: ' + (e4.message || e1.message));
        }
      } else if (!buffer) {
        throw e1;
      }
    }

    if (!buffer || buffer.length < 100) {
      return res.status(500).json({ error: 'Failed to extract frame from video stream' });
    }

    const filename = `thumbnails/auto_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.jpg`;
    let publicUrl = '';
    if (storage && typeof storage.upload === 'function') {
      publicUrl = await storage.upload(filename, buffer, 'image/jpeg');
    } else {
      const fallbackPath = path.join(__dirname, 'uploads', filename);
      const dir = path.dirname(fallbackPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fallbackPath, buffer);
      publicUrl = `/uploads/${filename}`;
    }

    return res.json({
      success: true,
      thumbnailUrl: publicUrl,
      key: filename,
      time: actualTime
    });

  } catch (err) {
    console.error('❌ Server-side thumbnail extraction error:', err.message);
    return res.status(500).json({ error: 'Extraction error: ' + err.message });
  }
});

let multerUpload = null;
try {
  const multer = require('multer');
  const tmpUploadDir = path.join(__dirname, 'uploads', '_tmp');
  if (!fs.existsSync(tmpUploadDir)) fs.mkdirSync(tmpUploadDir, { recursive: true });
  multerUpload = multer({
    dest: tmpUploadDir,
    limits: { fileSize: 550 * 1024 * 1024 }
  });
} catch (e) {}

app.post('/api/videos/upload', requireAdmin, (req, res, next) => {
  if (!multerUpload) return res.status(501).json({ error: 'Multipart upload middleware unavailable' });
  multerUpload.fields([{ name: 'video', maxCount: 1 }, { name: 'thumbnail', maxCount: 1 }])(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload parse failed' });
    next();
  });
}, async (req, res) => {
  const cleanupFiles = [];
  try {
    const videoFile = req.files && req.files.video && req.files.video[0];
    const thumbFile = req.files && req.files.thumbnail && req.files.thumbnail[0];
    if (videoFile) cleanupFiles.push(videoFile.path);
    if (thumbFile) cleanupFiles.push(thumbFile.path);

    if (!videoFile) return res.status(400).json({ error: 'Video file is required' });

    const body = req.body || {};
    const id = crypto.randomUUID();
    const vExt = path.extname(videoFile.originalname || '').replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
    const vKey = `videos/${id}${vExt}`;
    const vBuf = fs.readFileSync(videoFile.path);

    let videoUrl = `/uploads/${vKey}`;
    if (storage && typeof storage.upload === 'function') {
      videoUrl = await storage.upload(vKey, vBuf, videoFile.mimetype || 'video/mp4');
    } else {
      const destPath = path.join(__dirname, 'uploads', vKey);
      if (!fs.existsSync(path.dirname(destPath))) fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, vBuf);
    }

    let thumbnailUrl = '';
    let tKey = '';
    if (thumbFile) {
      const tExt = path.extname(thumbFile.originalname || '').replace(/[^a-zA-Z0-9.]/g, '') || '.jpg';
      tKey = `thumbnails/${id}${tExt}`;
      const tBuf = fs.readFileSync(thumbFile.path);
      if (storage && typeof storage.upload === 'function') {
        thumbnailUrl = await storage.upload(tKey, tBuf, thumbFile.mimetype || 'image/jpeg');
      } else {
        const destThumb = path.join(__dirname, 'uploads', tKey);
        if (!fs.existsSync(path.dirname(destThumb))) fs.mkdirSync(path.dirname(destThumb), { recursive: true });
        fs.writeFileSync(destThumb, tBuf);
        thumbnailUrl = `/uploads/${tKey}`;
      }
    }

    const newVideo = {
      id,
      title: String(body.title || 'Untitled Video').trim(),
      genre: String(body.genre || '').trim(),
      modelName: String(body.modelName || '').trim(),
      tags: parseTags(body.tags),
      description: String(body.description || '').trim(),
      displayViews: String(body.displayViews || '').trim(),
      videoUrl,
      videoFilename: vKey,
      thumbnailUrl,
      thumbnailFile: tKey,
      thumbnailFilename: tKey || null,
      views: 0,
      likes: 0,
      published: true,
      downloads: {
        p480: String(body.dl480 || ''),
        p720: String(body.dl720 || ''),
        p1080: String(body.dl1080 || ''),
        p4k: String(body.dl4k || '')
      },
      uploadedAt: new Date().toISOString()
    };

    const videos = loadVideos();
    videos.unshift(newVideo);
    saveVideos(videos);
    if (newVideo.genre) ensureGenreExists(newVideo.genre);
    triggerTelegramWebhook(newVideo);

    res.json({ success: true, video: newVideo });
  } catch (err) {
    console.error('❌ /api/videos/upload error:', err.message);
    res.status(500).json({ error: 'Upload failed: ' + err.message });
  } finally {
    cleanupFiles.forEach((p) => { try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (e) {} });
  }
});

app.post('/api/admin/videos/external', requireAdmin, (req, res) => {
  const body = req.body || {};
  const title = String(body.title || '').trim();
  const videoUrl = String(body.videoUrl || '').trim();
  if (!title || !videoUrl) return res.status(400).json({ error: 'Title and video URL required' });
  const videos = loadVideos();
  const video = {
    id: crypto.randomUUID(),
    title: title,
    genre: String(body.genre || '').trim(),
    modelName: String(body.modelName || '').trim(),
    tags: parseTags(body.tags),
    description: String(body.description || '').trim(),
    displayViews: String(body.displayViews || '').trim(),
    videoUrl: videoUrl,
    thumbnailUrl: String(body.thumbnailUrl || '').trim(),
    thumbnailFile: String(body.thumbnailFile || body.thumbnailFilename || '').trim(),
    views: 0,
    likes: 0,
    published: true,
    downloads: { p480: String(body.dl480 || ''), p720: String(body.dl720 || ''), p1080: String(body.dl1080 || ''), p4k: String(body.dl4k || '') },
    uploadedAt: new Date().toISOString()
  };
  videos.unshift(video);
  saveVideos(videos);
  if (video.genre) ensureGenreExists(video.genre);

  triggerTelegramWebhook(video);

  res.json(video);
});

app.post('/api/upload', (req, res) => {
  try {
    const body = req.body || {};
    const id = body.id || body.videoId || crypto.randomUUID();
    const title = String(body.title || 'Untitled Video').trim();
    const thumbnailFile = String(body.thumbnailFile || body.thumbnailFilename || '').trim();
    let thumbnailUrl = String(body.thumbnailUrl || '').trim();
    if (!thumbnailUrl && thumbnailFile) {
      thumbnailUrl = thumbnailFile.startsWith('http') ? thumbnailFile : `https://streamxvault.online/${thumbnailFile.replace(/^\/+/, '')}`;
    }

    const newVideo = {
      id: id,
      title: title,
      genre: String(body.genre || '').trim(),
      modelName: String(body.modelName || '').trim(),
      tags: parseTags(body.tags),
      description: String(body.description || '').trim(),
      displayViews: String(body.displayViews || '').trim(),
      videoUrl: String(body.videoUrl || '').trim(),
      thumbnailUrl: thumbnailUrl,
      thumbnailFile: thumbnailFile,
      views: 0,
      likes: 0,
      published: true,
      downloads: { p480: String(body.dl480 || ''), p720: String(body.dl720 || ''), p1080: String(body.dl1080 || ''), p4k: String(body.dl4k || '') },
      uploadedAt: new Date().toISOString()
    };

    const videos = loadVideos();
    videos.unshift(newVideo);
    saveVideos(videos);
    if (newVideo.genre) ensureGenreExists(newVideo.genre);

    triggerTelegramWebhook({
      title: req.body.title || newVideo.title,
      id: req.body.id || newVideo.id,
      thumbnailFile: req.body.thumbnailFile || thumbnailFile,
      thumbnailUrl: newVideo.thumbnailUrl
    });

    return res.status(200).json({ success: true, message: 'Video uploaded successfully', video: newVideo });
  } catch (error) {
    console.error('Upload error:', error);
    return res.status(500).json({ error: 'Failed to process upload' });
  }
});

app.post('/api/upload/complete', (req, res) => {
  try {
    const body = req.body || {};
    const id = body.videoId || body.id || crypto.randomUUID();
    const title = String(body.title || 'Untitled Video').trim();
    const thumbnailFile = String(body.thumbnailFilename || body.thumbnailFile || '').trim();
    let thumbnailUrl = String(body.thumbnailUrl || '').trim();
    if (!thumbnailUrl && thumbnailFile) {
      thumbnailUrl = thumbnailFile.startsWith('http') ? thumbnailFile : `https://streamxvault.online/${thumbnailFile.replace(/^\/+/, '')}`;
    }

    const videoData = {
      id: id,
      title: title,
      genre: String(body.genre || '').trim(),
      modelName: String(body.modelName || '').trim(),
      tags: parseTags(body.tags),
      description: String(body.description || '').trim(),
      displayViews: String(body.displayViews || '').trim(),
      videoUrl: String(body.videoUrl || '').trim(),
      videoFilename: body.videoFilename || null,
      thumbnailUrl: thumbnailUrl,
      thumbnailFile: thumbnailFile,
      thumbnailFilename: thumbnailFile || null,
      views: 0,
      likes: 0,
      published: true,
      downloads: { p480: String(body.dl480 || ''), p720: String(body.dl720 || ''), p1080: String(body.dl1080 || ''), p4k: String(body.dl4k || '') },
      uploadedAt: new Date().toISOString()
    };

    const videos = loadVideos();
    videos.unshift(videoData);
    saveVideos(videos);
    if (videoData.genre) ensureGenreExists(videoData.genre);

    triggerTelegramWebhook({
      title: videoData.title,
      id: videoData.id,
      thumbnailFile: thumbnailFile,
      thumbnailUrl: videoData.thumbnailUrl
    });

    res.json({ success: true, video: videoData });
  } catch (err) {
    console.error('Complete upload error:', err);
    res.status(500).json({ error: 'Failed to register video' });
  }
});
app.put('/api/videos/:id', requireAdmin, (req, res) => {
  const videos = loadVideos();
  const video = videos.find((item) => item && item.id === req.params.id);
  if (!video) return res.status(404).json({ error: 'Video not found' });
  const body = req.body || {};
  ['title', 'genre', 'modelName', 'description', 'displayViews', 'videoUrl', 'thumbnailUrl', 'published'].forEach(function (key) {
    if (Object.prototype.hasOwnProperty.call(body, key)) video[key] = body[key];
  });
  if (Object.prototype.hasOwnProperty.call(body, 'tags')) {
    video.tags = parseTags(body.tags);
  }
  
  if (body.dl480 !== undefined || body.dl720 !== undefined || body.dl1080 !== undefined || body.dl4k !== undefined) {
    video.downloads = video.downloads || {};
    if (body.dl480 !== undefined) video.downloads.p480 = body.dl480;
    if (body.dl720 !== undefined) video.downloads.p720 = body.dl720;
    if (body.dl1080 !== undefined) video.downloads.p1080 = body.dl1080;
    if (body.dl4k !== undefined) video.downloads.p4k = body.dl4k;
  }
  saveVideos(videos);
  if (video.genre) ensureGenreExists(video.genre);
  res.json(video);
});
app.delete('/api/videos/:id', requireAdmin, (req, res) => {
  const videos = loadVideos().filter((item) => item && item.id !== req.params.id);
  saveVideos(videos);
  res.json({ ok: true });
});


app.post('/api/track', (req, res) => {
  if (isAdmin(req)) return res.json({ ok: true });
  rollDay();
  const body = req.body || {};
  const uid = String(body.uid || '').slice(0, 40) || 'anon';
  const now = Date.now();
  const hits = (rate.get(uid) || []).filter((t) => now - t < 60000);
  if (hits.length > 40) return res.json({ ok: true });
  hits.push(now);
  rate.set(uid, hits);
  const country = countryOf(req);
  const referrer = safeRef(body.referrer);
  const event = String(body.event || 'page');
  const videoId = String(body.videoId || '').slice(0, 80);
  const pathName = String(body.path || '/').slice(0, 180);
  live.set(uid, { ts: now, country: country, referrer: referrer, path: pathName, videoId: videoId });
  if (!analytics.seenUids[uid]) {
    analytics.seenUids[uid] = now;
    analytics.visitors += 1;
  }
  bump(analytics.countries, country);
  bump(analytics.referrers, referrer);
  if (event === 'page') analytics.pageviewsToday += 1;
  if (event === 'watch' && videoId) {
    analytics.watchesToday += 1;
    bump(analytics.videoViews, videoId);
    analytics.videoRecent.push({ id: videoId, t: now });
    if (analytics.videoRecent.length > 4000) analytics.videoRecent = analytics.videoRecent.slice(-3000);
    const videos = loadVideos();
    const video = videos.find((item) => item && item.id === videoId);
    if (video) {
      video.views = Number(video.views || 0) + 1;
      try { saveVideos(videos); } catch (err) {}
    }
  }
  res.json({ ok: true });
});

app.post('/api/recommend', (req, res) => {
  const history = Array.isArray(req.body && req.body.history) ? req.body.history.slice(0, 20) : [];
  const videos = loadVideos().filter((video) => video && video.published !== false);
  const seen = new Set(history);
  const watched = videos.filter((video) => seen.has(video.id));
  const genreScore = {};
  watched.forEach(function (video) {
    if (video.genre) genreScore[video.genre] = (genreScore[video.genre] || 0) + 3;
  });
  const ranked = videos.map(function (video) {
    let score = Math.log(1 + Number(video.views || 0)) + (Number(analytics.videoViews[video.id] || 0) * 0.4);
    if (seen.has(video.id)) score -= 40;
    if (video.genre && genreScore[video.genre]) score += genreScore[video.genre] * 6;
    const ageH = (Date.now() - Date.parse(video.uploadedAt || 0)) / 3600000;
    if (ageH > 0 && ageH < 72) score += 5;
    return { video: video, score: score };
  }).sort(function (a, b) { return b.score - a.score; });
  res.json({ videos: ranked.slice(0, 8).map((row) => row.video) });
});

app.get('/api/stats', requireAdmin, (req, res) => {
  const videos = loadVideos();
  res.json({
    totalVideos: videos.length,
    publishedVideos: videos.filter((video) => video && video.published !== false).length,
    totalViews: videos.reduce((sum, video) => sum + Number(video.views || 0), 0),
    totalLikes: videos.reduce((sum, video) => sum + Number(video.likes || 0), 0),
    totalVisitors: analytics.visitors || 0
  });
});

app.get('/api/admin/live', requireAdmin, (req, res) => {
  rollDay();
  const now = Date.now();
  const active = [];
  live.forEach(function (session, uid) {
    if (now - session.ts <= 45000) active.push(Object.assign({ uid: uid }, session));
    else live.delete(uid);
  });
  const liveCountries = {};
  active.forEach(function (session) { bump(liveCountries, session.country); });
  const recentCut = now - 15 * 60 * 1000;
  const recentCounts = {};
  (analytics.videoRecent || []).forEach(function (item) {
    if (item.t >= recentCut) bump(recentCounts, item.id);
  });
  const catalog = loadVideos();
  const growing = Object.keys(recentCounts).map(function (id) {
    const video = catalog.find((item) => item && item.id === id) || {};
    return { id: id, title: video.title || id, recent: recentCounts[id], total: Number(video.views || analytics.videoViews[id] || 0) };
  }).sort(function (a, b) { return b.recent - a.recent; }).slice(0, 8);
  const countries = Object.keys(Object.assign({}, analytics.countries, liveCountries)).map(function (code) {
    return { country: code, live: liveCountries[code] || 0, total: analytics.countries[code] || 0 };
  }).sort(function (a, b) { return (b.live - a.live) || (b.total - a.total); }).slice(0, 12);
  const referrers = Object.keys(analytics.referrers || {}).map(function (source) {
    return { source: source, count: analytics.referrers[source] };
  }).sort(function (a, b) { return b.count - a.count; }).slice(0, 12);
  res.json({
    liveVisitors: active.length,
    countriesLive: Object.keys(liveCountries).length,
    pageviewsToday: analytics.pageviewsToday || 0,
    watchesToday: analytics.watchesToday || 0,
    growing: growing,
    countries: countries,
    referrers: referrers
  });
});

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function clip(text, max) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).replace(/\s+\S*$/, '') + '...';
}
function previewImageUrl(id) {
  return SITE + '/og-image/' + encodeURIComponent(id || 'home') + '.jpg';
}
function previewTags({ title, description, url, id, isVideo }) {
  const t = escapeHtml(clip(title, 70));
  const d = escapeHtml(clip(description, 160));
  const u = escapeHtml(url);
  const img = escapeHtml(previewImageUrl(id || 'home'));
  const tags = [
    '<link rel="canonical" href="' + u + '">',
    '<meta property="og:type" content="' + (isVideo ? 'video.other' : 'website') + '">',
    '<meta property="og:site_name" content="StreamXvault">',
    '<meta property="og:title" content="' + t + '">',
    '<meta property="og:description" content="' + d + '">',
    '<meta property="og:url" content="' + u + '">',
    '<meta property="og:image" content="' + img + '">',
    '<meta property="og:image:secure_url" content="' + img + '">',
    '<meta property="og:image:type" content="image/jpeg">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + t + '">',
    '<meta name="twitter:description" content="' + d + '">',
    '<meta name="twitter:image" content="' + img + '">',
    '<meta name="twitter:image:src" content="' + img + '">'
  ];
  if (isVideo && id && id !== 'home') {
    const embedUrl = escapeHtml(SITE + '/api/embed/' + encodeURIComponent(id));
    tags.push(
      '<meta property="og:video" content="' + embedUrl + '">',
      '<meta property="og:video:secure_url" content="' + embedUrl + '">',
      '<meta property="og:video:type" content="text/html">',
      '<meta property="og:video:width" content="1280">',
      '<meta property="og:video:height" content="720">'
    );
  }
  return tags.join('\n  ');
}
function injectHead(html, { title, description, tags }) {
  html = html.replace(/<title>[^<]*<\/title>/i, '<title>' + escapeHtml(title) + '</title>');
  if (/<meta\s+name=["']description["']/i.test(html)) {
    html = html.replace(/<meta\s+name=["']description["']\s+content=["'][^"']*["']\s*\/?>/i, '<meta name="description" content="' + escapeHtml(clip(description, 160)) + '">');
  }
  html = html.replace(/\n\s*<link rel=["']canonical["'][^>]*>/gi, '');
  html = html.replace(/\n\s*<meta property=["']og:[^>]*>/gi, '');
  html = html.replace(/\n\s*<meta name=["']twitter:[^>]*>/gi, '');
  html = html.replace(/<head[^>]*>/i, function (open) { return open + '\n  ' + tags; });
  return decorateHtml(html);
}
function sendLogo(res) {
  const logo = path.join(__dirname, 'public', 'images', 'logo.png');
  if (fs.existsSync(logo)) return res.type('png').sendFile(logo);
  res.status(404).end();
}
async function handleOgImage(req, res) {
  try {
    const id = String(req.params.id || '').replace(/\.jpe?g$/i, '');
    const videos = loadVideos();
    const video = id === 'home'
      ? videos.find((item) => item && item.published !== false)
      : videos.find((item) => item && item.id === id);
    const thumb = video && typeof video.thumbnailUrl === 'string' ? video.thumbnailUrl.trim() : '';
    if (!thumb.startsWith('https://')) return sendLogo(res);
    let parsed;
    try { parsed = new URL(thumb); } catch (err) { return sendLogo(res); }
    if (parsed.protocol !== 'https:' || !ALLOWED_THUMB_HOSTS.has(parsed.hostname)) return sendLogo(res);
    const upstream = await fetch(parsed.toString(), { redirect: 'error' });
    if (!upstream.ok) return sendLogo(res);
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (Jimp && buf.length) {
      try {
        const image = await Jimp.read(buf);
        image.cover(1200, 630).quality(72);
        const jpg = await image.getBufferAsync(Jimp.MIME_JPEG);
        return res.type('jpeg').send(jpg);
      } catch (err) {}
    }
    const type = upstream.headers.get('content-type') || 'image/jpeg';
    if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(type)) return sendLogo(res);
    res.type(type).send(buf);
  } catch (err) {
    sendLogo(res);
  }
}

app.get(['/rss.xml', '/feed.xml', '/feed'], (req, res) => {
  const videos = loadVideos().filter((video) => video && video.published !== false);
  const siteUrl = SITE || 'https://streamxvault.online';

  const escapeXml = (str) => String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  const items = videos.map((v) => {
    const title = escapeXml(v.title || 'Video');
    const link = `${siteUrl}/watch?v=${encodeURIComponent(v.id)}`;
    const desc = escapeXml(v.description || v.title || '');
    const pubDate = v.uploadedAt ? new Date(v.uploadedAt).toUTCString() : new Date().toUTCString();
    const thumb = v.thumbnailUrl ? escapeXml(v.thumbnailUrl) : `${siteUrl}/og-image/${encodeURIComponent(v.id)}.jpg`;
    const genreTag = v.genre ? `\n      <category>${escapeXml(v.genre)}</category>` : '';

    return `    <item>
      <title>${title}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${pubDate}</pubDate>${genreTag}
      <description><![CDATA[<p>${desc}</p><img src="${thumb}" alt="${title}" />]]></description>
      <enclosure url="${thumb}" type="image/jpeg" length="0" />
      <media:thumbnail url="${thumb}" />
      <media:content url="${link}" medium="video" />
    </item>`;
  }).join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>StreamXvault</title>
    <link>${siteUrl}</link>
    <description>StreamXvault — Your premium streaming vault. Watch exclusive curated video content.</description>
    <language>en</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${siteUrl}/rss.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>`;

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.send(xml);
});

app.get('/og-image/:id', handleOgImage);
// Dynamic Sitemap - auto-generates from the videos database
function handleSitemap(req, res) {
  const escapeXml = (str) => String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  const videos = loadVideos().filter((v) => v && v.published !== false);
  const now = new Date().toISOString();

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">\n';

  // Homepage
  const latestUpload = (videos[0] && videos[0].uploadedAt) || now;
  xml += '  <url>\n';
  xml += '    <loc>' + SITE + '/</loc>\n';
  xml += '    <lastmod>' + latestUpload + '</lastmod>\n';
  xml += '    <changefreq>daily</changefreq>\n';
  xml += '    <priority>1.0</priority>\n';
  xml += '  </url>\n';

  // Demand page
  xml += '  <url>\n';
  xml += '    <loc>' + SITE + '/demand.html</loc>\n';
  xml += '    <lastmod>' + latestUpload + '</lastmod>\n';
  xml += '    <changefreq>weekly</changefreq>\n';
  xml += '    <priority>0.6</priority>\n';
  xml += '  </url>\n';

  // Contact page
  xml += '  <url>\n';
  xml += '    <loc>' + SITE + '/contact</loc>\n';
  xml += '    <lastmod>' + latestUpload + '</lastmod>\n';
  xml += '    <changefreq>monthly</changefreq>\n';
  xml += '    <priority>0.7</priority>\n';
  xml += '  </url>\n';

  // Video pages
  videos.forEach(function (v) {
    xml += '  <url>\n';
    xml += '    <loc>' + SITE + '/watch?v=' + escapeXml(v.id) + '</loc>\n';
    xml += '    <lastmod>' + (v.uploadedAt || now) + '</lastmod>\n';
    xml += '    <changefreq>weekly</changefreq>\n';
    xml += '    <priority>0.8</priority>\n';
    xml += '    <video:video>\n';
    xml += '      <video:thumbnail_loc>' + escapeXml(v.thumbnailUrl || (SITE + '/og-image/' + v.id + '.jpg')) + '</video:thumbnail_loc>\n';
    xml += '      <video:title>' + escapeXml(v.title || 'Video') + '</video:title>\n';
    xml += '      <video:description>' + escapeXml(clip(v.description || v.title || '', 1000)) + '</video:description>\n';
    xml += '      <video:player_loc>' + SITE + '/api/embed/' + escapeXml(v.id) + '</video:player_loc>\n';
    xml += '      <video:publication_date>' + (v.uploadedAt || now) + '</video:publication_date>\n';
    xml += '      <video:family_friendly>no</video:family_friendly>\n';
    if (v.modelName) xml += '      <video:actor>' + escapeXml(v.modelName) + '</video:actor>\n';
    if (v.genre) xml += '      <video:tag>' + escapeXml(v.genre) + '</video:tag>\n';
    if (Array.isArray(v.tags)) {
      v.tags.slice(0, 10).forEach(function (t) {
        if (t && String(t).toLowerCase() !== String(v.genre || '').toLowerCase()) {
          xml += '      <video:tag>' + escapeXml(t) + '</video:tag>\n';
        }
      });
    }
    xml += '    </video:video>\n';
    xml += '  </url>\n';
  });

  xml += '</urlset>';

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(xml);
}

app.get('/api/videos', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
  res.json(loadVideos().filter((video) => video && video.published !== false).map(withCdnUrls));
});

app.get('/api/videos/:id/downloads', (req, res) => {
  const video = loadVideos().find((item) => item && item.id === req.params.id);
  if (!video) return res.status(404).json({ error: 'Video not found' });
  const mapped = withCdnUrls(video);
  res.json({ downloads: mapped.downloads || {} });
});

app.get('/api/videos/:id', (req, res) => {
  const video = loadVideos().find((item) => item && item.id === req.params.id);
  if (!video) return res.status(404).json({ error: 'Video not found' });
  res.json(withCdnUrls(video));
});
app.get(['/admin', '/admin.html'], (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  let html = fs.readFileSync(path.join(__dirname, 'public', 'admin.html'), 'utf8');
  html = decorateHtml(html, ['/js/admin-live.js?v=1']);
  res.type('html').send(html);
});

app.get('/api/vod/rules', (req, res) => {
  res.json(loadVodRules());
});

app.post('/api/vod/request', async (req, res) => {
  if (isRequestBot(req)) return res.json({ success: false });
  const { genre, company, actor, title, description, email } = req.body || {};
  if (!genre || !title || !actor || !email) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const cleanEmail = String(email).trim();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({ error: 'Invalid email address' });
  }

  const requests = loadVodRequests();
  const newRequest = {
    id: crypto.randomUUID(),
    genre: String(genre).trim(),
    company: company ? String(company).trim() : 'N/A',
    actor: String(actor).trim(),
    title: String(title).trim(),
    description: description ? String(description).trim() : '',
    email: cleanEmail,
    status: 'Pending',
    createdAt: new Date().toISOString()
  };
  requests.push(newRequest);
  await saveVodRequests(requests);

  const emailHtml = `
    <div style="background-color: #0b0b14; color: #ffffff; font-family: 'Inter', Arial, sans-serif; padding: 2rem; border-radius: 12px; max-width: 600px; margin: 0 auto; border: 1px solid #1f1f2e;">
      <div style="text-align: center; margin-bottom: 2rem;">
        <h1 style="color: #a855f7; margin: 0; font-size: 1.8rem; letter-spacing: 1px;">StreamXvault</h1>
        <p style="color: #64748b; margin: 0.25rem 0 0; font-size: 0.9rem;">Video on Demand Request</p>
      </div>
      <div style="background-color: #131322; padding: 1.5rem; border-radius: 8px; border: 1px solid #232338; margin-bottom: 1.5rem;">
        <h2 style="color: #22d3ee; margin-top: 0; font-size: 1.2rem; border-bottom: 1px solid #232338; padding-bottom: 0.5rem;">Request Received 🚀</h2>
        <p style="font-size: 0.95rem; line-height: 1.5; color: #cbd5e1;">We have successfully received your video request! Here are the details:</p>
        <table style="width: 100%; border-collapse: collapse; font-size: 0.9rem; color: #94a3b8; margin-top: 1rem;">
          <tr>
            <td style="padding: 0.5rem 0; font-weight: bold; width: 35%;">Category / Genre:</td>
            <td style="padding: 0.5rem 0; color: #f1f5f9;">${escapeHtml(newRequest.genre)}</td>
          </tr>
          <tr>
            <td style="padding: 0.5rem 0; font-weight: bold;">Video Title:</td>
            <td style="padding: 0.5rem 0; color: #f1f5f9; font-weight: 600;">${escapeHtml(newRequest.title)}</td>
          </tr>
          <tr>
            <td style="padding: 0.5rem 0; font-weight: bold;">Actor / Actress Name:</td>
            <td style="padding: 0.5rem 0; color: #f1f5f9;">${escapeHtml(newRequest.actor)}</td>
          </tr>
          <tr>
            <td style="padding: 0.5rem 0; font-weight: bold; vertical-align: top;">Additional Details:</td>
            <td style="padding: 0.5rem 0; color: #f1f5f9; line-height: 1.4;">${newRequest.description ? escapeHtml(newRequest.description) : '<em>None</em>'}</td>
          </tr>
        </table>
      </div>
      <p style="font-size: 0.85rem; color: #64748b; line-height: 1.5; text-align: center; margin-top: 2rem; border-top: 1px solid #1f1f2e; padding-top: 1rem;">
        Our admin team will review your request shortly. Once approved, you will receive another confirmation email.<br>
        © 2026 StreamXvault. All rights reserved.
      </p>
    </div>
  `;

  await sendMail({
    to: cleanEmail,
    subject: 'VOD Request Received — StreamXvault',
    text: `Hello,\n\nWe have successfully received your video request! Here is what you requested:\n\n- Genre: ${newRequest.genre}\n- Video Title: ${newRequest.title}\n- Model / Actor / Actress Name: ${newRequest.actor}\n- Additional Details: ${newRequest.description || 'None'}\n\nOur admin team will review it shortly. Once approved, you will receive another confirmation email.\n\nBest regards,\nThe StreamXvault Team`,
    html: emailHtml
  });

  res.json({ success: true, request: newRequest });
});

app.get('/api/admin/vod/rules', requireAdmin, (req, res) => { res.json(loadVodRules()); });
app.post('/api/admin/vod/rules', requireAdmin, async (req, res) => {
  const { rules } = req.body;
  if (!Array.isArray(rules)) return res.status(400).json({ error: 'Rules must be an array' });
  await saveVodRules(rules);
  res.json({ success: true });
});

app.get('/api/admin/email/status', requireAdmin, (req, res) => {
  const hasResend = Boolean(RESEND_API_KEY);
  const maskedKey = hasResend ? (RESEND_API_KEY.slice(0, 7) + '...' + RESEND_API_KEY.slice(-4)) : null;
  res.json({
    hasResend,
    maskedKey,
    hasSmtp: Boolean(smtpTransporter),
    smtpUser: smtpConfig.auth.user ? (smtpConfig.auth.user.replace(/(.{2})(.*)(@.*)/, '$1***$3')) : null,
    resendFrom: process.env.RESEND_FROM || null,
    smtpFrom: process.env.SMTP_FROM || null
  });
});

app.post('/api/admin/email/test', requireAdmin, async (req, res) => {
  const targetEmail = String((req.body && req.body.email) || '').trim();
  if (!targetEmail) return res.status(400).json({ error: 'Recipient email address is required' });

  const emailHtml = `
    <div style="background-color: #0b0b14; color: #ffffff; font-family: 'Inter', Arial, sans-serif; padding: 2rem; border-radius: 12px; max-width: 600px; margin: 0 auto; border: 1px solid #1f1f2e;">
      <div style="text-align: center; margin-bottom: 2rem;">
        <h1 style="color: #a855f7; margin: 0; font-size: 1.8rem; letter-spacing: 1px;">StreamXvault</h1>
        <p style="color: #64748b; margin: 0.25rem 0 0; font-size: 0.9rem;">Email System Diagnostic</p>
      </div>
      <div style="background-color: #131322; padding: 1.5rem; border-radius: 8px; border: 1px solid #232338; margin-bottom: 1.5rem;">
        <h2 style="color: #4ade80; margin-top: 0; font-size: 1.2rem; border-bottom: 1px solid #232338; padding-bottom: 0.5rem;">Delivery Test Successful! 🎉</h2>
        <p style="font-size: 0.95rem; line-height: 1.5; color: #cbd5e1;">Your StreamXvault email delivery system is functioning and emails are delivering successfully.</p>
        <p style="font-size: 0.85rem; color: #94a3b8; margin-top: 1rem;">Timestamp: ${new Date().toISOString()}</p>
      </div>
      <p style="font-size: 0.85rem; color: #64748b; text-align: center; margin-top: 2rem; border-top: 1px solid #1f1f2e; padding-top: 1rem;">
        © 2026 StreamXvault. All rights reserved.
      </p>
    </div>
  `;

  const result = await sendMail({
    to: targetEmail,
    subject: 'StreamXvault Email Delivery Test ✅',
    text: `StreamXvault Email Test: Your email delivery system is functioning correctly! Sent at ${new Date().toISOString()}`,
    html: emailHtml
  });

  if (result.ok && !result.simulated) {
    res.json({ success: true, message: `Email delivered successfully via ${result.provider} from ${result.from || 'configured sender'}! (ID: ${result.id || 'ok'})`, details: result });
  } else if (result.simulated) {
    res.status(400).json({ success: false, error: 'Neither RESEND_API_KEY nor SMTP credentials are set in environment variables on Northflank.' });
  } else {
    res.status(500).json({ success: false, error: result.error || 'Failed to send test email' });
  }
});

app.get('/api/admin/vod/requests', requireAdmin, (req, res) => {
  res.json(loadVodRequests().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)));
});

app.put('/api/admin/vod/requests/:id', requireAdmin, async (req, res) => {
  const { status } = req.body || {};
  const requests = loadVodRequests();
  const reqItem = requests.find(r => r.id === req.params.id);
  if (!reqItem) return res.status(404).json({ error: 'Not found' });

  const oldStatus = reqItem.status;
  reqItem.status = status;
  await saveVodRequests(requests);

  let mailResult = null;

  // Trigger automated approval email
  if (status === 'Approved' && oldStatus !== 'Approved' && reqItem.email) {
    const emailHtml = `
      <div style="background-color: #0b0b14; color: #ffffff; font-family: 'Inter', Arial, sans-serif; padding: 2rem; border-radius: 12px; max-width: 600px; margin: 0 auto; border: 1px solid #1f1f2e;">
        <div style="text-align: center; margin-bottom: 2rem;">
          <h1 style="color: #a855f7; margin: 0; font-size: 1.8rem; letter-spacing: 1px;">StreamXvault</h1>
          <p style="color: #64748b; margin: 0.25rem 0 0; font-size: 0.9rem;">Video on Demand Request</p>
        </div>
        <div style="background-color: #131322; padding: 1.5rem; border-radius: 8px; border: 1px solid #232338; margin-bottom: 1.5rem;">
          <h2 style="color: #4ade80; margin-top: 0; font-size: 1.2rem; border-bottom: 1px solid #232338; padding-bottom: 0.5rem;">Request Approved! 🎉</h2>
          <p style="font-size: 0.95rem; line-height: 1.5; color: #cbd5e1;">Great news! Your video request has been approved by the admin team:</p>
          <table style="width: 100%; border-collapse: collapse; font-size: 0.9rem; color: #94a3b8; margin-top: 1rem;">
            <tr>
              <td style="padding: 0.5rem 0; font-weight: bold; width: 35%;">Category / Genre:</td>
              <td style="padding: 0.5rem 0; color: #f1f5f9;">${escapeHtml(reqItem.genre || '')}</td>
            </tr>
            <tr>
              <td style="padding: 0.5rem 0; font-weight: bold;">Video Title:</td>
              <td style="padding: 0.5rem 0; color: #f1f5f9; font-weight: 600;">${escapeHtml(reqItem.title || '')}</td>
            </tr>
            <tr>
              <td style="padding: 0.5rem 0; font-weight: bold;">Actor / Actress Name:</td>
              <td style="padding: 0.5rem 0; color: #f1f5f9;">${escapeHtml(reqItem.actor || '')}</td>
            </tr>
          </table>
          <p style="font-size: 0.95rem; line-height: 1.5; color: #cbd5e1; margin-top: 1.25rem;">We are preparing the video for upload now. You will receive a final confirmation email containing the watch link as soon as it is delivered and ready!</p>
        </div>
        <p style="font-size: 0.85rem; color: #64748b; line-height: 1.5; text-align: center; margin-top: 2rem; border-top: 1px solid #1f1f2e; padding-top: 1rem;">
          You'll receive an email as soon as the video is ready to watch.<br>
          © 2026 StreamXvault. All rights reserved.
        </p>
      </div>
    `;
    mailResult = await sendMail({
      to: reqItem.email,
      subject: 'Your VOD Request has been Approved! — StreamXvault',
      text: `Hello,\n\nGreat news! Your video request has been approved by the admin team:\n\n- Video Title: ${reqItem.title}\n- Genre: ${reqItem.genre}\n- Model / Actor / Actress Name: ${reqItem.actor}\n\nWe are preparing the video for upload. We will notify you as soon as it is delivered and ready to watch!\n\nBest regards,\nThe StreamXvault Team`,
      html: emailHtml
    });
  }

  // Trigger automated rejection email
  if (status === 'Rejected' && oldStatus !== 'Rejected' && reqItem.email) {
    const rejectionHtml = `
      <div style="background-color: #0b0b14; color: #ffffff; font-family: 'Inter', Arial, sans-serif; padding: 2rem; border-radius: 12px; max-width: 600px; margin: 0 auto; border: 1px solid #1f1f2e;">
        <div style="text-align: center; margin-bottom: 2rem;">
          <h1 style="color: #a855f7; margin: 0; font-size: 1.8rem; letter-spacing: 1px;">StreamXvault</h1>
          <p style="color: #64748b; margin: 0.25rem 0 0; font-size: 0.9rem;">Video on Demand Request</p>
        </div>
        <div style="background-color: #131322; padding: 1.5rem; border-radius: 8px; border: 1px solid #232338; margin-bottom: 1.5rem;">
          <h2 style="color: #ef4444; margin-top: 0; font-size: 1.2rem; border-bottom: 1px solid #232338; padding-bottom: 0.5rem;">Request Not Approved ⚠️</h2>
          <p style="font-size: 0.95rem; line-height: 1.5; color: #cbd5e1;">Thank you for your video request. We regret to inform you that your request could not be approved at this time:</p>
          <table style="width: 100%; border-collapse: collapse; font-size: 0.9rem; color: #94a3b8; margin-top: 1rem;">
            <tr>
              <td style="padding: 0.5rem 0; font-weight: bold; width: 35%;">Category / Genre:</td>
              <td style="padding: 0.5rem 0; color: #f1f5f9;">${escapeHtml(reqItem.genre || '')}</td>
            </tr>
            <tr>
              <td style="padding: 0.5rem 0; font-weight: bold;">Video Title:</td>
              <td style="padding: 0.5rem 0; color: #f1f5f9; font-weight: 600;">${escapeHtml(reqItem.title || '')}</td>
            </tr>
            <tr>
              <td style="padding: 0.5rem 0; font-weight: bold;">Actor / Actress Name:</td>
              <td style="padding: 0.5rem 0; color: #f1f5f9;">${escapeHtml(reqItem.actor || '')}</td>
            </tr>
          </table>
          <p style="font-size: 0.95rem; line-height: 1.5; color: #cbd5e1; margin-top: 1.25rem;">This can occur due to content licensing restrictions, lack of quality sources, or availability. You are welcome to submit another request in the future.</p>
        </div>
        <p style="font-size: 0.85rem; color: #64748b; line-height: 1.5; text-align: center; margin-top: 2rem; border-top: 1px solid #1f1f2e; padding-top: 1rem;">
          Thank you for your understanding.<br>
          © 2026 StreamXvault. All rights reserved.
        </p>
      </div>
    `;
    mailResult = await sendMail({
      to: reqItem.email,
      subject: 'VOD Request Status Update — StreamXvault',
      text: `Hello,\n\nThank you for your video request. We regret to inform you that your request could not be approved at this time:\n\n- Video Title: ${reqItem.title}\n- Genre: ${reqItem.genre}\n- Model / Actor / Actress Name: ${reqItem.actor}\n\nThis can occur due to licensing or source availability restrictions. You are welcome to submit another request in the future.\n\nBest regards,\nThe StreamXvault Team`,
      html: rejectionHtml
    });
  }

  res.json({
    success: true,
    emailSent: mailResult ? (mailResult.ok && !mailResult.simulated) : false,
    warning: mailResult && (!mailResult.ok || mailResult.simulated) ? mailResult.error : undefined
  });
});

app.post('/api/admin/vod/requests/:id/notify', requireAdmin, async (req, res) => {
  const { message } = req.body || {};
  if (!message || !String(message).trim()) {
    return res.status(400).json({ error: 'Message is required' });
  }

  const requests = loadVodRequests();
  const reqItem = requests.find(r => r.id === req.params.id);
  if (!reqItem) return res.status(404).json({ error: 'Request not found' });
  if (!reqItem.email) return res.status(400).json({ error: 'Request has no associated email' });

  const cleanMessage = String(message).trim();
  const safeHtmlMessage = escapeHtml(cleanMessage).replace(/\r?\n/g, '<br>');

  const emailHtml = `
    <div style="background-color: #0b0b14; color: #ffffff; font-family: 'Inter', Arial, sans-serif; padding: 2rem; border-radius: 12px; max-width: 600px; margin: 0 auto; border: 1px solid #1f1f2e;">
      <div style="text-align: center; margin-bottom: 2rem;">
        <h1 style="color: #a855f7; margin: 0; font-size: 1.8rem; letter-spacing: 1px;">StreamXvault</h1>
        <p style="color: #64748b; margin: 0.25rem 0 0; font-size: 0.9rem;">Update Regarding Your Request</p>
      </div>
      <div style="background-color: #131322; padding: 1.5rem; border-radius: 8px; border: 1px solid #232338; margin-bottom: 1.5rem;">
        <h2 style="color: #22d3ee; margin-top: 0; font-size: 1.2rem; border-bottom: 1px solid #232338; padding-bottom: 0.5rem;">Video Request Status Update 🔔</h2>
        <p style="font-size: 0.95rem; line-height: 1.6; color: #f1f5f9; white-space: pre-wrap; font-weight: 500;">${safeHtmlMessage}</p>
        <div style="margin-top: 1.5rem; padding-top: 1rem; border-top: 1px solid #232338; font-size: 0.85rem; color: #94a3b8;">
          <strong>Request Reference:</strong><br>
          Title: ${escapeHtml(reqItem.title || '')}<br>
          Genre: ${escapeHtml(reqItem.genre || '')}
        </div>
      </div>
      <p style="font-size: 0.85rem; color: #64748b; line-height: 1.5; text-align: center; margin-top: 2rem; border-top: 1px solid #1f1f2e; padding-top: 1rem;">
        This email was sent by the administrator regarding your request.<br>
        © 2026 StreamXvault. All rights reserved.
      </p>
    </div>
  `;

  const mailResult = await sendMail({
    to: reqItem.email,
    subject: `Update regarding your VOD Request "${reqItem.title}" — StreamXvault`,
    text: `Hello,\n\nHere is an update from the StreamXvault administrator regarding your video request "${reqItem.title}":\n\n${cleanMessage}\n\nBest regards,\nThe StreamXvault Team`,
    html: emailHtml
  });

  if (mailResult && mailResult.ok && !mailResult.simulated) {
    reqItem.lastNotifiedAt = new Date().toISOString();
    await saveVodRequests(requests);
    return res.json({ success: true, emailSent: true });
  } else if (mailResult && mailResult.simulated) {
    return res.status(500).json({ error: mailResult.error || 'Email service is not configured on the server.' });
  } else {
    return res.status(500).json({ error: (mailResult && mailResult.error) || 'Failed to send notification email.' });
  }
});

app.delete('/api/admin/vod/requests/:id', requireAdmin, async (req, res) => {
  let requests = loadVodRequests();
  requests = requests.filter(r => r.id !== req.params.id);
  await saveVodRequests(requests);
  res.json({ success: true });
});

// ==================== CONTACT & TELEGRAM API ====================
app.get('/api/contact/config', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  res.json(loadContactConfig());
});

app.post('/api/contact', async (req, res) => {
  if (isRequestBot(req)) return res.json({ success: false });
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim();
  const subject = String(body.subject || 'General Inquiry').trim();
  const telegram = String(body.telegram || '').trim();
  const message = String(body.message || '').trim();

  if (!name || !email || !message) {
    return res.status(400).json({ error: 'Name, email, and message are required.' });
  }
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  const messages = loadContactMessages();
  const newMsg = {
    id: crypto.randomUUID(),
    name,
    email,
    subject,
    telegram: telegram || 'N/A',
    message,
    status: 'New',
    createdAt: new Date().toISOString()
  };
  messages.unshift(newMsg);
  await saveContactMessages(messages);

  const config = loadContactConfig();

  // 1. Send receipt confirmation email to user
  const userHtml = `
    <div style="background-color: #0b0b14; color: #ffffff; font-family: 'Inter', Arial, sans-serif; padding: 2rem; border-radius: 12px; max-width: 600px; margin: 0 auto; border: 1px solid #1f1f2e;">
      <div style="text-align: center; margin-bottom: 2rem;">
        <h1 style="color: #a855f7; margin: 0; font-size: 1.8rem; letter-spacing: 1px;">StreamXvault</h1>
        <p style="color: #64748b; margin: 0.25rem 0 0; font-size: 0.9rem;">Contact & Support Desk</p>
      </div>
      <div style="background-color: #131322; padding: 1.5rem; border-radius: 8px; border: 1px solid #232338; margin-bottom: 1.5rem;">
        <h2 style="color: #22d3ee; margin-top: 0; font-size: 1.2rem; border-bottom: 1px solid #232338; padding-bottom: 0.5rem;">We've received your message! ✉️</h2>
        <p style="font-size: 0.95rem; line-height: 1.5; color: #cbd5e1;">Hi <strong>${escapeHtml(name)}</strong>,</p>
        <p style="font-size: 0.95rem; line-height: 1.5; color: #cbd5e1;">Thank you for getting in touch with us regarding <strong>${escapeHtml(subject)}</strong>. Our team has received your inquiry and will review it shortly.</p>
        <div style="margin: 1.25rem 0; padding: 1rem; background: #080811; border-radius: 6px; border-left: 3px solid #22d3ee; color: #94a3b8; font-size: 0.88rem; white-space: pre-wrap;">${escapeHtml(message)}</div>
        <div style="margin-top: 1.5rem; padding: 1rem; background: rgba(34, 158, 217, 0.1); border: 1px solid rgba(34, 158, 217, 0.25); border-radius: 8px; text-align: center;">
          <p style="margin: 0 0 0.5rem 0; font-weight: 600; color: #38bdf8; font-size: 0.9rem;">🚀 Stay Updated on Telegram</p>
          <p style="margin: 0 0 0.75rem 0; font-size: 0.8rem; color: #94a3b8;">Join our official channel for 4K release alerts and instant support.</p>
          <a href="${escapeHtml(config.telegramChannelUrl)}" style="display: inline-block; background: #229ED9; color: #ffffff; padding: 0.5rem 1.2rem; border-radius: 6px; text-decoration: none; font-weight: 600; font-size: 0.85rem;">Join ${escapeHtml(config.telegramChannelName)} →</a>
        </div>
      </div>
      <p style="font-size: 0.85rem; color: #64748b; line-height: 1.5; text-align: center; margin-top: 2rem; border-top: 1px solid #1f1f2e; padding-top: 1rem;">
        StreamXvault Support Desk<br>
        © 2026 StreamXvault. All rights reserved.
      </p>
    </div>
  `;

  sendMail({
    to: email,
    subject: `We received your message: "${subject}" — StreamXvault`,
    text: `Hello ${name},\n\nThank you for reaching out to StreamXvault. We have received your inquiry regarding "${subject}". Our team will review it and reply as soon as possible.\n\nBest regards,\nThe StreamXvault Team`,
    html: userHtml
  }).catch(() => {});

  // 2. Forward notification to support email if configured
  if (config.supportEmail && config.supportEmail !== email) {
    const adminAlertHtml = `
      <div style="background-color: #0b0b14; color: #ffffff; font-family: 'Inter', Arial, sans-serif; padding: 2rem; border-radius: 12px; max-width: 600px; margin: 0 auto; border: 1px solid #1f1f2e;">
        <h2 style="color: #a855f7; margin-top: 0;">New Contact Form Inquiry 📬</h2>
        <table style="width: 100%; border-collapse: collapse; font-size: 0.9rem; color: #94a3b8; margin: 1rem 0;">
          <tr><td style="padding: 0.4rem 0; font-weight: bold; width: 30%;">Name:</td><td style="color: #f1f5f9;">${escapeHtml(name)}</td></tr>
          <tr><td style="padding: 0.4rem 0; font-weight: bold;">Email:</td><td style="color: #f1f5f9;"><a href="mailto:${escapeHtml(email)}" style="color: #38bdf8;">${escapeHtml(email)}</a></td></tr>
          <tr><td style="padding: 0.4rem 0; font-weight: bold;">Subject:</td><td style="color: #f1f5f9;">${escapeHtml(subject)}</td></tr>
          <tr><td style="padding: 0.4rem 0; font-weight: bold;">Telegram:</td><td style="color: #f1f5f9;">${escapeHtml(telegram || 'None')}</td></tr>
        </table>
        <div style="padding: 1rem; background: #131322; border-radius: 6px; border: 1px solid #232338; color: #f1f5f9; font-size: 0.95rem; white-space: pre-wrap;">${escapeHtml(message)}</div>
      </div>
    `;
    sendMail({
      to: config.supportEmail,
      subject: `[Contact Form] ${subject} — from ${name}`,
      text: `New contact form submission:\nName: ${name}\nEmail: ${email}\nTelegram: ${telegram || 'None'}\nSubject: ${subject}\n\nMessage:\n${message}`,
      html: adminAlertHtml
    }).catch(() => {});
  }

  res.json({ success: true, message: 'Message sent successfully! Thank you for contacting us.' });
});

app.get('/api/admin/contact/config', requireAdmin, (req, res) => {
  res.json(loadContactConfig());
});

app.post('/api/admin/contact/config', requireAdmin, async (req, res) => {
  const body = req.body || {};
  const saved = await saveContactConfig({
    telegramChannelUrl: String(body.telegramChannelUrl || '').trim(),
    telegramChannelName: String(body.telegramChannelName || '').trim(),
    telegramChannelDescription: String(body.telegramChannelDescription || '').trim(),
    telegramSupportUrl: String(body.telegramSupportUrl || '').trim(),
    telegramSupportUsername: String(body.telegramSupportUsername || '').trim(),
    supportEmail: String(body.supportEmail || '').trim(),
    businessEmail: String(body.businessEmail || '').trim(),
    dmcaNotice: String(body.dmcaNotice || '').trim()
  });
  res.json({ ok: true, config: saved });
});

app.get('/api/admin/contact/messages', requireAdmin, (req, res) => {
  res.json(loadContactMessages());
});

app.put('/api/admin/contact/messages/:id', requireAdmin, async (req, res) => {
  const { status } = req.body || {};
  const messages = loadContactMessages();
  const item = messages.find(m => m.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Message not found' });
  if (status) item.status = status;
  await saveContactMessages(messages);
  res.json({ success: true, message: item });
});

app.delete('/api/admin/contact/messages/:id', requireAdmin, async (req, res) => {
  let messages = loadContactMessages();
  messages = messages.filter(m => m.id !== req.params.id);
  await saveContactMessages(messages);
  res.json({ success: true });
});

app.get('/api/embed/:id', (req, res) => {
  const rawVideo = loadVideos().find(v => v.id === req.params.id);
  if (!rawVideo || rawVideo.published === false) return res.status(404).send('Video not found');
  const video = withCdnUrls(rawVideo);
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', "frame-ancestors *");
  const title = (video.title || 'Video').replace(/"/g, '&quot;');
  const thumb = video.thumbnailUrl || '';
  const videoUrl = video.videoUrl || '';
  const canonicalUrl = `${SITE}/watch?v=${encodeURIComponent(video.id)}`;
  const isHls = videoUrl.includes('.m3u8');
  let mediaOrigin = '';
  try { mediaOrigin = new URL(videoUrl).origin; } catch (e) {}
  res.send(`<!DOCTYPE html><html><head>
    <meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title}</title>
    <link rel="canonical" href="${canonicalUrl}">
    ${mediaOrigin ? `<link rel="preconnect" href="${mediaOrigin}" ${isHls ? 'crossorigin' : ''}>` : ''}
    <style>*{margin:0;padding:0}body{background:#000}video{width:100%;height:100vh;object-fit:contain}</style>
    ${isHls ? '<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.8/dist/hls.min.js"></script>' : ''}
  </head><body>
    <video id="player" controls playsinline preload="auto" ${thumb ? `poster="${thumb.replace(/"/g, '&quot;')}"` : ''} ${!isHls ? `src="${videoUrl.replace(/"/g, '&quot;')}"` : ''}></video>
    ${isHls ? `<script>
      (function(){
        var v = document.getElementById("player");
        var src = ${JSON.stringify(videoUrl)};
        if (typeof Hls !== "undefined" && Hls.isSupported()) {
          var h = new Hls({
            enableWorker: true,
            autoStartLoad: false,
            capLevelToPlayerSize: false,
            backBufferLength: 30,
            maxBufferLength: 60,
            maxMaxBufferLength: 120,
            maxBufferSize: 180 * 1000 * 1000,
            fragLoadingTimeOut: 30000,
            fragLoadingMaxRetry: 6,
            manifestLoadingTimeOut: 20000,
            levelLoadingTimeOut: 20000,
            abrEwmaDefaultEstimate: 2000000,
            abrBandWidthFactor: 0.65,
            abrBandWidthUpFactor: 0.45,
            abrEwmaFastVoD: 4,
            abrEwmaSlowVoD: 12,
            abrMaxWithRealBitrate: true
          });
          h.on(Hls.Events.MANIFEST_PARSED, function(_, data) {
            var levels = data.levels || [];
            var best = 0;
            for (var i = 0; i < levels.length; i++) {
              var ht = levels[i].height || 0;
              if (ht && ht <= 720) best = i;
            }
            h.startLevel = best;
            h.currentLevel = best;
            h.startLoad(0);
          });
          var lastDrop = 0;
          h.on(Hls.Events.ERROR, function(_, data) {
            if (!data) return;
            if (data.details === "bufferStalledError" || data.details === "fragLoadTimeOut") {
              var now = Date.now();
              if (now - lastDrop > 15000 && h.currentLevel > 0) {
                lastDrop = now;
                var lower = h.currentLevel - 1;
                h.autoLevelCapping = lower;
                h.nextLoadLevel = lower;
              }
            }
            if (data.fatal) {
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR) h.startLoad();
              else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
            }
          });
          h.loadSource(src);
          h.attachMedia(v);
        } else if (v.canPlayType("application/vnd.apple.mpegurl")) {
          v.src = src;
        }
      })();
    </script>` : ''}
  </body></html>`);
});


// Live Traffic API (real-time stats for admin dashboard)
const liveTraffic = { visitors: new Map(), pageviews: 0, watches: 0, countries: new Set(), lastReset: new Date().toDateString() };

function resetLiveTrafficIfNewDay() {
  const today = new Date().toDateString();
  if (liveTraffic.lastReset !== today) {
    liveTraffic.visitors.clear();
    liveTraffic.pageviews = 0;
    liveTraffic.watches = 0;
    liveTraffic.countries.clear();
    liveTraffic.lastReset = today;
  }
}

// Track live traffic middleware (after existing visitor middleware)
app.use((req, res, next) => {
  if (req.path.startsWith('/api') || req.path.includes('.')) return next();
  if (isRequestBot(req) || isAdmin(req)) return next();
  
  resetLiveTrafficIfNewDay();
  
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress;
  const now = Date.now();
  
  // Track active visitor (active in last 5 minutes)
  liveTraffic.visitors.set(ip, now);
  liveTraffic.pageviews++;
  
  // Track country from CF header if available
  const country = req.headers['cf-ipcountry'];
  if (country && country !== 'XX') liveTraffic.countries.add(country);
  
  // Track watches
  if (req.path === '/watch' && req.query.v) {
    liveTraffic.watches++;
  }
  
  // Clean expired visitors (older than 5 minutes)
  for (const [visitorIp, timestamp] of liveTraffic.visitors) {
    if (now - timestamp > 5 * 60 * 1000) liveTraffic.visitors.delete(visitorIp);
  }
  
  next();
});

app.get('/api/admin/live-traffic', requireAdmin, (req, res) => {
  resetLiveTrafficIfNewDay();
  const now = Date.now();
  
  // Count visitors active in last 5 minutes
  let liveCount = 0;
  for (const [, timestamp] of liveTraffic.visitors) {
    if (now - timestamp <= 5 * 60 * 1000) liveCount++;
  }
  
  res.json({
    liveVisitors: liveCount,
    pageviewsToday: liveTraffic.pageviews,
    watchesToday: liveTraffic.watches,
    countriesLive: liveTraffic.countries.size || (liveCount > 0 ? 1 : 0)
  });
});

// VAST Pre-roll Resolver for ExoClick & partner exchanges
function isPublicIp(ip) {
  if (!ip || typeof ip !== 'string') return false;
  const clean = ip.replace(/^::ffff:/, '').trim();
  if (clean === '127.0.0.1' || clean === '::1' || clean === 'localhost') return false;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(clean)) return false;
  return true;
}

function extractVastContent(tagXml) {
  if (!tagXml) return '';
  return tagXml
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<[^>]+>/g, '')
    .trim();
}

function buildVastMirrorUrl(mediaUrl) {
  try {
    const u = new URL(mediaUrl);
    if (/\.bxcdn\.net$/i.test(u.hostname)) {
      return 'https://z6v2p9a8.bkcdn.net' + u.pathname + u.search;
    }
  } catch (e) {}
  return null;
}

async function probePlayableVideo(url, timeoutMs = 2500) {
  if (!url) return false;
  try {
    let resp = await fetch(url, {
      method: 'HEAD',
      headers: { 'Referer': 'https://streamxvault.online/' },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'follow'
    });
    if (resp.status === 405) {
      resp = await fetch(url, {
        method: 'GET',
        headers: { 'Range': 'bytes=0-0', 'Referer': 'https://streamxvault.online/' },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'follow'
      });
    }
    if (!resp.ok) return false;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.startsWith('video/') && !ct.includes('octet-stream')) return false;
    return true;
  } catch (e) {
    return false;
  }
}

const vastMediaRegistry = new Map();
const VAST_MEDIA_TTL_MS = 15 * 60 * 1000;

function registerVastMedia(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('https://')) return null;
  const now = Date.now();
  for (const [k, entry] of vastMediaRegistry) {
    if (now - entry.ts > VAST_MEDIA_TTL_MS) vastMediaRegistry.delete(k);
  }
  for (const [k, entry] of vastMediaRegistry) {
    if (entry.url === url) {
      entry.ts = now;
      return k;
    }
  }
  if (vastMediaRegistry.size >= 50) {
    const oldestKey = vastMediaRegistry.keys().next().value;
    if (oldestKey) vastMediaRegistry.delete(oldestKey);
  }
  const token = crypto.randomBytes(12).toString('hex');
  vastMediaRegistry.set(token, { url, ts: now });
  return token;
}

function attachVastProxy(adData) {
  if (!adData || !adData.mediaUrl) return adData;
  const token = registerVastMedia(adData.mediaUrl);
  if (token) adData.proxyMediaUrl = '/api/vast/media/' + token;
  return adData;
}

async function resolveVast(tagUrl, clientIp, userAgent, referer) {
  const result = {
    hasAd: false,
    mediaUrl: null,
    fallbackMediaUrl: null,
    proxyMediaUrl: null,
    clickUrl: null,
    impressions: [],
    clickTracking: [],
    skipSeconds: 5,
    duration: 30
  };

  const headers = {
    'User-Agent': userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    'Accept': 'application/xml, text/xml, */*',
    'Referer': referer || 'https://streamxvault.online/'
  };
  if (isPublicIp(clientIp)) {
    headers['X-Forwarded-For'] = clientIp;
    headers['X-Real-IP'] = clientIp;
  }

  let currentUrl = tagUrl;
  let depth = 0;

  while (currentUrl && depth < 4) {
    depth++;
    try {
      const resp = await fetch(currentUrl, {
        headers,
        signal: AbortSignal.timeout(4500),
        redirect: 'follow'
      });
      if (!resp.ok) break;
      const xml = await resp.text();

      if (!xml || (!xml.includes('<Ad') && !xml.includes('<VASTAdTagURI>'))) {
        break;
      }

      // Collect impressions
      const impTags = xml.match(/<Impression[^>]*>[\s\S]*?<\/Impression>/gi) || [];
      for (const t of impTags) {
        const u = extractVastContent(t);
        if (u && !result.impressions.includes(u)) result.impressions.push(u);
      }

      // Collect ClickTracking
      const ctTags = xml.match(/<ClickTracking[^>]*>[\s\S]*?<\/ClickTracking>/gi) || [];
      for (const t of ctTags) {
        const u = extractVastContent(t);
        if (u && !result.clickTracking.includes(u)) result.clickTracking.push(u);
      }

      // Collect ClickThrough
      const clickThroughMatches = xml.match(/<ClickThrough[^>]*>[\s\S]*?<\/ClickThrough>/i);
      if (clickThroughMatches) {
        const u = extractVastContent(clickThroughMatches[0]);
        if (u) result.clickUrl = u;
      }

      // Collect skipoffset
      const skipMatch = xml.match(/skipoffset=["'](\d{2}:\d{2}:\d{2}|\d+)["']/i);
      if (skipMatch) {
        const val = skipMatch[1];
        if (val.includes(':')) {
          const parts = val.split(':').map(Number);
          result.skipSeconds = (parts[0] * 3600) + (parts[1] * 60) + parts[2];
        } else {
          result.skipSeconds = parseInt(val, 10) || 5;
        }
      }

      // Collect Duration (handles optional milliseconds like 00:00:20.309)
      const durMatch = xml.match(/<Duration>(\d{2}:\d{2}:\d{2}(?:\.\d+)?)<\/Duration>/i);
      if (durMatch) {
        const parts = durMatch[1].split(':').map(Number);
        result.duration = Math.round((parts[0] * 3600) + (parts[1] * 60) + parts[2]);
      }

      // Collect MediaFile candidates, preferring progressive MP4 playable directly in HTML5 <video>
      const mediaTags = xml.match(/<MediaFile[^>]*>[\s\S]*?<\/MediaFile>/gi) || [];
      const candidates = [];
      for (const t of mediaTags) {
        const mUrl = extractVastContent(t);
        if (!mUrl || !mUrl.startsWith('http')) continue;
        const openTag = (t.match(/<MediaFile[^>]*>/i) || [''])[0];
        const typeMatch = openTag.match(/type=["']([^"']+)["']/i);
        const mime = typeMatch ? typeMatch[1].toLowerCase() : '';
        if (mime.includes('mpegurl') || /\.m3u8(\?|$)/i.test(mUrl) || mime.includes('javascript') || mime.includes('flash')) {
          continue;
        }
        const isMp4 = mime.includes('mp4') || /\.mp4(\?|$)/i.test(mUrl);
        const isWebm = mime.includes('webm') || /\.webm(\?|$)/i.test(mUrl);
        if (isMp4 || isWebm || mUrl.includes('video')) {
          candidates.push({ url: mUrl, score: isMp4 ? 2 : (isWebm ? 1 : 0) });
        }
      }
      candidates.sort((a, b) => b.score - a.score);

      for (const cand of candidates) {
        const mirrorUrl = buildVastMirrorUrl(cand.url);
        if (mirrorUrl && await probePlayableVideo(mirrorUrl)) {
          result.mediaUrl = mirrorUrl;
          result.fallbackMediaUrl = cand.url;
          result.hasAd = true;
          break;
        }
        if (await probePlayableVideo(cand.url)) {
          result.mediaUrl = cand.url;
          result.fallbackMediaUrl = mirrorUrl || null;
          result.hasAd = true;
          break;
        }
      }
      if (result.hasAd) {
        attachVastProxy(result);
        break;
      }

      // Check wrapper VASTAdTagURI
      const wrapperMatch = xml.match(/<VASTAdTagURI[^>]*>[\s\S]*?<\/VASTAdTagURI>/i);
      if (wrapperMatch) {
        const nextUrl = extractVastContent(wrapperMatch[0]);
        if (nextUrl && nextUrl.startsWith('http')) {
          currentUrl = nextUrl;
        } else {
          break;
        }
      } else {
        break;
      }
    } catch (e) {
      console.error('[VAST Resolve Error at step ' + depth + ']:', e.message);
      break;
    }
  }

  return result;
}

// Warm in-memory VAST cache to provide instant sub-5ms responses and survive ad-network frequency capping
let vastAdCache = {
  data: null,
  timestamp: 0
};
const VAST_CACHE_TTL_MS = 45 * 1000; // 45s fresh cache
const VAST_FALLBACK_TTL_MS = 10 * 60 * 1000; // 10 min fallback for returning visitors

app.get('/api/vast/media/:token', async (req, res) => {
  const token = String(req.params.token || '').trim();
  const entry = vastMediaRegistry.get(token);
  if (!entry || (Date.now() - entry.ts) > VAST_MEDIA_TTL_MS) {
    vastMediaRegistry.delete(token);
    return res.status(404).end();
  }
  const ac = new AbortController();
  const timeoutId = setTimeout(() => ac.abort(), 20000);
  req.on('close', () => { clearTimeout(timeoutId); ac.abort(); });

  try {
    const reqHeaders = {
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
      'Referer': 'https://streamxvault.online/'
    };
    if (req.headers.range) reqHeaders['Range'] = req.headers.range;
    const upstream = await fetch(entry.url, { headers: reqHeaders, signal: ac.signal, redirect: 'follow' });
    clearTimeout(timeoutId);
    if (!upstream.ok && upstream.status !== 206) {
      return res.status(502).end();
    }
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'video/mp4');
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=300');
    const cl = upstream.headers.get('content-length');
    const cr = upstream.headers.get('content-range');
    if (cl) res.setHeader('Content-Length', cl);
    if (cr) res.setHeader('Content-Range', cr);
    if (!upstream.body) return res.end();
    if (typeof upstream.body.pipe === 'function') {
      upstream.body.on('error', () => { if (!res.headersSent) res.status(502).end(); else res.end(); });
      upstream.body.pipe(res);
    } else {
      const { Readable } = require('stream');
      const nodeStream = Readable.fromWeb(upstream.body);
      nodeStream.on('error', () => { if (!res.headersSent) res.status(502).end(); else res.end(); });
      nodeStream.pipe(res);
    }
  } catch (e) {
    clearTimeout(timeoutId);
    if (!res.headersSent) res.status(502).end();
  }
});

app.get('/api/vast/preroll', async (req, res) => {
  try {
    const now = Date.now();
    // Fast path: return fresh cached ad immediately for instant preroll loading
    if (vastAdCache.data && vastAdCache.data.hasAd && (now - vastAdCache.timestamp) < VAST_CACHE_TTL_MS) {
      attachVastProxy(vastAdCache.data);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      return res.json(vastAdCache.data);
    }

    const clientIp = req.headers['cf-connecting-ip'] || 
                     req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 
                     req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'];
    const referer = req.headers['referer'] || 'https://streamxvault.online/';
    const cb = Date.now();
    let adData = await resolveVast(`https://s.magsrv.com/v1/vast.php?idz=6047230&ex-av=name&cb=${cb}`, clientIp, userAgent, referer);
    if (!adData || !adData.hasAd) {
      adData = await resolveVast(`https://s.pemsrv.com/v1/vast.php?idz=6047230&ex-av=name&cb=${cb + 1}`, clientIp, userAgent, referer);
    }

    if (adData && adData.hasAd) {
      vastAdCache = { data: adData, timestamp: now };
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      return res.json(adData);
    }

    // Fallback: If network returned empty (due to temporary frequency cap), use warm cached ad if available
    if (vastAdCache.data && vastAdCache.data.hasAd && (now - vastAdCache.timestamp) < VAST_FALLBACK_TTL_MS) {
      attachVastProxy(vastAdCache.data);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      return res.json(vastAdCache.data);
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ hasAd: false });
  } catch (err) {
    console.error('[VAST Route Error]:', err.message);
    if (vastAdCache.data && vastAdCache.data.hasAd) {
      attachVastProxy(vastAdCache.data);
      return res.json(vastAdCache.data);
    }
    res.json({ hasAd: false });
  }
});

app.get('/watch', (req, res) => {
  const vidId = typeof req.query.v === 'string' ? req.query.v.trim() : '';
  if (!vidId) {
    return res.redirect(301, '/');
  }

  const video = loadVideos().find((item) => item && item.id === vidId);
  if (!video || video.published === false) {
    res.status(404);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const notFoundFile = path.join(__dirname, 'public', '404.html');
    if (fs.existsSync(notFoundFile)) {
      return res.type('html').send(decorateHtml(fs.readFileSync(notFoundFile, 'utf8')));
    }
    return res.type('html').send('<!DOCTYPE html><html><head><title>404 Not Found — StreamXvault</title><meta name="robots" content="noindex, nofollow"></head><body><h1>404 — Video Not Found</h1><p><a href="/">Return to StreamXvault</a></p></body></html>');
  }

  let html = fs.readFileSync(path.join(__dirname, 'public', 'watch.html'), 'utf8');
  const title = (video.title || 'Watch') + ' - StreamXvault';
  let descRaw = video.description || video.shortDescription || '';
  if (descRaw.length < 90) {
    const videoTitle = video.title || 'video';
    descRaw = descRaw ? (descRaw + '. Watch ' + videoTitle + ' in full HD streaming with fast download options on StreamXvault.')
                      : ('Watch ' + videoTitle + ' on StreamXvault. Stream exclusive full HD scenes, multiple download resolutions, and fresh daily video updates.');
  }
  const description = clip(descRaw, 160);
  const url = SITE + '/watch?v=' + encodeURIComponent(video.id);
  html = injectHead(html, {
    title: title,
    description: description,
    tags: previewTags({ title: title, description: description, url: url, id: video.id, isVideo: true })
  });

  // --- SSR: Inject real content into HTML body for SEO ---
  if (video) {
    // Build JSON-LD VideoObject structured data
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: video.title || 'Video',
      description: clip(video.description || video.title || '', 300),
      thumbnailUrl: video.thumbnailUrl || (SITE + '/og-image/' + encodeURIComponent(video.id) + '.jpg'),
      uploadDate: video.uploadedAt || new Date().toISOString(),
      contentUrl: video.videoUrl || url,
      embedUrl: SITE + '/api/embed/' + encodeURIComponent(video.id),
      interactionStatistic: {
        '@type': 'InteractionCounter',
        interactionType: { '@type': 'WatchAction' },
        userInteractionCount: Number(video.views || 0)
      },
      isFamilyFriendly: false,
      inLanguage: 'en',
      publisher: {
        '@type': 'Organization',
        name: 'StreamXvault',
        url: SITE,
        logo: { '@type': 'ImageObject', url: SITE + '/images/logo.png' }
      }
    };
    if (video.genre) jsonLd.genre = video.genre;
    if (video.modelName) {
      jsonLd.actor = [{ '@type': 'Person', name: video.modelName }];
    }
    if (Array.isArray(video.tags) && video.tags.length > 0) {
      jsonLd.keywords = video.tags.join(', ');
    }

    // BreadcrumbList JSON-LD
    const breadcrumbLd = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
        ...(video.genre ? [{ '@type': 'ListItem', position: 2, name: video.genre, item: SITE + '/?genre=' + encodeURIComponent(video.genre) }] : []),
        { '@type': 'ListItem', position: video.genre ? 3 : 2, name: video.title || 'Video', item: url }
      ]
    };

    // JSON-LD script tags in <head>
    const jsonLdTag = '<script type="application/ld+json">' + JSON.stringify(jsonLd) + '</script>\n' +
                      '<script type="application/ld+json">' + JSON.stringify(breadcrumbLd) + '</script>';
    html = html.replace(/<\/head>/i, jsonLdTag + '\n</head>');

    // SSR: Populate existing elements directly in the HTML template (avoids duplicate h1 tags)
    const ssrTitle = escapeHtml(video.title || 'Video');
    const ssrDesc = escapeHtml(video.description || video.shortDescription || '');
    const ssrDate = video.uploadedAt ? escapeHtml(new Date(video.uploadedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })) : '';

    // Directly replace placeholders in watch.html so there is exactly ONE <h1> tag on the page
    html = html.replace(/<h1 id="video-title">[^<]*<\/h1>/i, '<h1 id="video-title">' + ssrTitle + '</h1>');
    html = html.replace(/<div class="video-description" id="video-description">[\s\S]*?<\/div>/i, '<div class="video-description" id="video-description">' + ssrDesc + '</div>');
    if (ssrDate) {
      html = html.replace(/<span id="video-date">[^<]*<\/span>/i, '<span id="video-date">' + ssrDate + '</span>');
    }

    // SSR 1: Prominent video player inside #player-wrapper so Google Video indexer recognizes watch page
    let ssrPlayerHtml = '';
    const isEmbed = video.videoUrl && (video.videoUrl.includes('<iframe') || video.videoUrl.includes('embed'));
    if (isEmbed) {
      const embedSrc = video.videoUrl.includes('<iframe')
        ? (video.videoUrl.match(/src="([^"]+)"/)?.[1] || video.videoUrl)
        : video.videoUrl;
      ssrPlayerHtml = '<div style="position:relative; padding-top:56.25%; background: #000; overflow: hidden;"><iframe src="' + escapeHtml(embedSrc) + '" title="' + ssrTitle + '" style="border:0;position:absolute;top:0;height:100%;width:100%;" allow="accelerometer;gyroscope;autoplay;encrypted-media;picture-in-picture;" allowfullscreen="true"></iframe></div>';
    } else {
      const safeThumbnail = escapeHtml(video.thumbnailUrl || (SITE + '/og-image/' + encodeURIComponent(video.id) + '.jpg'));
      const videoSrc = escapeHtml(video.videoUrl || '');
      const isHls = videoSrc.includes('.m3u8');
      const mimeType = isHls ? 'application/x-mpegURL' : 'video/mp4';
      ssrPlayerHtml = '<div class="video-container" id="video-container">' +
        '<video id="video-player" class="video-player" preload="auto" playsinline controls poster="' + safeThumbnail + '">' +
        (videoSrc ? '<source src="' + videoSrc + '" type="' + mimeType + '">' : '') +
        'Your browser does not support the video tag.' +
        '</video>' +
        '</div>';
    }
    html = html.replace(
      /<div class="video-player-wrapper" id="player-wrapper">[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/i,
      '<div class="video-player-wrapper" id="player-wrapper">\n' + ssrPlayerHtml + '\n      </div>'
    );
    if (typeof video !== 'undefined' && video) {
      const cdnVideo = withCdnUrls(video);
      const serialized = JSON.stringify(cdnVideo)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
      const injectTag = '<script>window.__sxvInitialVideo=' + serialized + ';</script>';
      if (html.includes('<!--SXV_SSR_VIDEO-->')) {
        html = html.replace('<!--SXV_SSR_VIDEO-->', injectTag);
      } else {
        html = html.replace('</head>', injectTag + '\n</head>');
      }
    }

    // SSR 2: Model badge
    if (video.modelName) {
      const ssrModel = '<a id="video-model" href="/?search=' + encodeURIComponent(video.modelName) + '" style="display: inline-flex; color: #a77dfa; background: rgba(130, 71, 229, 0.1); font-weight: 600; text-decoration: none; border: 1px solid rgba(130, 71, 229, 0.4); padding: 2px 10px; border-radius: 12px; font-size: 0.85rem; transition: all 0.2s ease;">👤 ' + escapeHtml(video.modelName) + '</a>';
      html = html.replace(/<a id="video-model"[^>]*><\/a>/i, ssrModel);
    }

    // SSR 3: Video tags
    if (Array.isArray(video.tags) && video.tags.length > 0) {
      const tagPills = video.tags.map(t => '<a href="/?search=' + encodeURIComponent('#' + t) + '" style="display:inline-flex; align-items:center; gap:2px; background: rgba(56, 189, 248, 0.12); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35); padding: 3px 10px; border-radius: 20px; font-weight: 700; text-decoration: none; font-size: 0.78rem;">#' + escapeHtml(t) + '</a>').join('');
      html = html.replace(/<div id="video-tags"[^>]*><\/div>/i, '<div id="video-tags" style="display: inline-flex; flex-wrap: wrap; gap: 6px; align-items: center;">' + tagPills + '</div>');
    }

    // SSR 4: Related videos grid (8 cards with internal links)
    const allPublished = loadVideos().filter(item => item && item.published !== false && item.id !== video.id);
    const relatedList = allPublished
      .filter(item => video.genre && item.genre === video.genre)
      .concat(allPublished.filter(item => !video.genre || item.genre !== video.genre))
      .slice(0, 8);

    let ssrRelated = '';
    relatedList.forEach(rel => {
      const relThumb = rel.thumbnailUrl || (SITE + '/og-image/' + encodeURIComponent(rel.id) + '.jpg');
      ssrRelated += '<a href="/watch?v=' + encodeURIComponent(rel.id) + '" class="video-card" aria-label="' + escapeHtml(rel.title || '') + '">' +
        '<div class="thumbnail" style="position:relative;overflow:hidden;">' +
          '<img src="' + escapeHtml(relThumb) + '" alt="' + escapeHtml(rel.title || '') + '" width="640" height="360" loading="lazy" decoding="async">' +
        '</div>' +
        '<div class="card-info">' +
          '<div class="card-title">' + escapeHtml(rel.title || 'Video') + '</div>' +
          (rel.genre ? '<div style="margin-top:4px;"><span style="display:inline-block;font-size:0.68rem;background:var(--accent-gradient-pink);color:#fff;padding:2px 7px;border-radius:4px;text-transform:uppercase;font-weight:700;">' + escapeHtml(rel.genre) + '</span></div>' : '') +
        '</div>' +
      '</a>\n';
    });
    if (ssrRelated) {
      html = html.replace(/<div class="video-grid" id="related-grid"><\/div>/i, '<div class="video-grid" id="related-grid">\n' + ssrRelated + '</div>');
    }
    if (R2_CDN_ORIGIN) {
      R2_ORIGIN_ALIASES.forEach((origin) => {
        html = html.split(origin).join(R2_CDN_ORIGIN);
      });
    }

    // Attach watch tracking script
    html = html.replace(/<\/body>/i, '<script>document.addEventListener("DOMContentLoaded",function(){if(window.sxvTrackWatch)window.sxvTrackWatch(' + JSON.stringify(video.id) + ',' + JSON.stringify(video.genre || '') + ');});</script>\n</body>');
  }

  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=120, stale-while-revalidate=600');
  res.type('html').send(html);
});
app.get('/', (req, res) => {
  let html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
  const videos = loadVideos().filter((item) => item && item.published !== false);
  const latest = videos[0];
  const title = 'StreamXvault - Official Premium Streaming Platform';
  const description = latest
    ? clip('Watch ' + (latest.title || 'trending videos') + ' and exclusive streaming content on StreamXvault. Explore full HD scenes, multiple genres, and daily releases.', 160)
    : 'StreamXvault is your premium streaming platform. Watch exclusive curated video releases, browse multiple categories, and stream in full HD without buffering.';
  html = injectHead(html, {
    title: title,
    description: description,
    tags: previewTags({ title: title, description: description, url: SITE + '/', id: latest ? latest.id : 'home' })
  });

  // --- SSR: Inject JSON-LD WebSite + ItemList and video listing for SEO ---
  if (videos.length > 0) {
    const webSiteLd = {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'StreamXvault',
      url: SITE,
      description: 'StreamXvault — Your premium streaming vault. Watch exclusive curated video content.',
      potentialAction: {
        '@type': 'SearchAction',
        target: {
          '@type': 'EntryPoint',
          urlTemplate: SITE + '/?search={search_term_string}'
        },
        'query-input': 'required name=search_term_string'
      }
    };
    const itemListLd = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      itemListElement: videos.slice(0, 20).map(function (v, i) {
        return {
          '@type': 'ListItem',
          position: i + 1,
          url: SITE + '/watch?v=' + encodeURIComponent(v.id),
          name: v.title || 'Video'
        };
      })
    };
    const ldTags = '<script type="application/ld+json">' + JSON.stringify(webSiteLd) + '</script>\n' +
                   '<script type="application/ld+json">' + JSON.stringify(itemListLd) + '</script>';
    html = html.replace(/<\/head>/i, ldTags + '\n</head>');

    // SSR Homepage: Populate the real #videos-grid directly with full semantic video cards!
    let ssrCards = '';
    videos.forEach(function (v, idx) {
      const eager = idx < 4;
      const imgAttrs = eager
        ? 'loading="eager" fetchpriority="high" decoding="async"'
        : 'loading="lazy" decoding="async"';
      const thumbUrl = v.thumbnailUrl || (SITE + '/og-image/' + encodeURIComponent(v.id) + '.jpg');
      const thumbHtml = '<img src="' + escapeHtml(thumbUrl) + '" alt="' + escapeHtml(v.title || '') + '" width="640" height="360" ' + imgAttrs + '>';

      ssrCards += '<a class="video-card" href="/watch?v=' + escapeHtml(encodeURIComponent(v.id)) + '" aria-label="' + escapeHtml(v.title || '') + '">\n' +
        '  <div class="thumbnail" style="position:relative;overflow:hidden;">' + thumbHtml + '</div>\n' +
        '  <div class="card-info">\n' +
        '    <div class="card-title">' + escapeHtml(v.title || 'Video') + '</div>\n' +
        '    <div style="display:flex;flex-wrap:wrap;gap:4px;margin:2px 0 6px;">\n' +
        (v.genre ? '      <span style="display:inline-block;font-size:0.68rem;background:var(--accent-gradient-pink);color:#fff;padding:2px 7px;border-radius:4px;text-transform:uppercase;font-weight:700;">' + escapeHtml(v.genre) + '</span>\n' : '') +
        (v.modelName ? '      <span style="display:inline-block;font-size:0.68rem;background:rgba(130, 71, 229, 0.2);color:#a77dfa;border:1px solid rgba(130, 71, 229, 0.4);padding:2px 7px;border-radius:4px;font-weight:700;">👤 ' + escapeHtml(v.modelName) + '</span>\n' : '') +
        (Array.isArray(v.tags) && v.tags.length ? v.tags.slice(0, 4).map(function (t) { return '      <span style="display:inline-block;font-size:0.65rem;background:rgba(56, 189, 248, 0.12);color:#38bdf8;border:1px solid rgba(56, 189, 248, 0.3);padding:2px 6px;border-radius:4px;font-weight:600;">#' + escapeHtml(t) + '</span>'; }).join('\n') + '\n' : '') +
        '    </div>\n' +
        (v.uploadedAt ? '    <div class="card-meta"><span>📅 ' + escapeHtml(new Date(v.uploadedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })) + '</span></div>\n' : '') +
        '  </div>\n' +
        '</a>\n';
    });

    html = html.replace(
      /<div class="video-grid" id="videos-grid" style="display: none;"><\/div>/i,
      '<div class="video-grid" id="videos-grid">\n' + ssrCards + '</div>'
    );
    html = html.replace(
      /<div id="videos-loading" class="video-grid">/i,
      '<div id="videos-loading" class="video-grid" style="display: none;">'
    );
  }

  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=120, stale-while-revalidate=600');
  res.type('html').send(html);
});

// Custom 404 handler for undefined routes with noindex header
app.use((req, res) => {
  res.status(404);
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const notFoundFile = path.join(__dirname, 'public', '404.html');
  if (fs.existsSync(notFoundFile)) {
    return res.type('html').send(decorateHtml(fs.readFileSync(notFoundFile, 'utf8')));
  }
  res.type('html').send('<!DOCTYPE html><html><head><title>404 Not Found — StreamXvault</title><meta name="robots" content="noindex, nofollow"></head><body><h1>404 Not Found</h1><p><a href="/">Return to StreamXvault</a></p></body></html>');
});

app.listen(PORT, '0.0.0.0', () => {
  console.log('StreamXvault listening on ' + PORT);
  if (!r2SyncPromise) r2SyncPromise = syncVideosFromR2();
});



