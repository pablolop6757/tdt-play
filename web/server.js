'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');
const { spawn } = require('child_process');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3050;
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const DATA_DIR = process.env.TDTPLAY_DATA_DIR
  ? path.resolve(process.env.TDTPLAY_DATA_DIR)
  : path.join(os.homedir(), '.tdt-play');

const FAVORITES_FILE = path.join(DATA_DIR, 'favorites.json');
const TV_PROFILE_DIR = path.join(DATA_DIR, 'tv-browser-profile');

const TDT_TV_URL = 'https://www.tdtchannels.com/lists/tv.json';
const TDT_RADIO_URL = 'https://www.tdtchannels.com/lists/radio.json';
const CACHE_TTL_MS = 30 * 60 * 1000;

const VIVE_RADIO_LOGO = 'https://graph.facebook.com/158974217473244/picture?width=200&height=200';
const CUSTOM_SPANISH_RADIOS = [
  { name: 'Vive! Radio Salamanca', category: 'Castilla y León', url: 'https://streaming.viveradio.es/vivesalamanca', web: 'https://www.viveradio.es/viveSalamanca', logo: VIVE_RADIO_LOGO },
  { name: 'Vive! Radio Valladolid', category: 'Castilla y León', url: 'https://streaming.viveradio.es/vivevalladolid', web: 'https://www.viveradio.es/viveValladolid', logo: VIVE_RADIO_LOGO },
  { name: 'Vive! Radio León', category: 'Castilla y León', url: 'https://streaming.viveradio.es/viveleon', web: 'https://www.viveradio.es/viveLeon', logo: VIVE_RADIO_LOGO },
  { name: 'Vive! Radio Ávila', category: 'Castilla y León', url: 'https://streaming.viveradio.es/viveavila', web: 'https://www.viveradio.es/viveAvila', logo: VIVE_RADIO_LOGO },
  { name: 'Vive! Radio Palencia', category: 'Castilla y León', url: 'https://streaming.viveradio.es/vivepalencia', web: 'https://www.viveradio.es/vivePalencia', logo: VIVE_RADIO_LOGO },
  { name: 'Vive! Radio Segovia', category: 'Castilla y León', url: 'https://streaming.viveradio.es/vivesegovia', web: 'https://www.viveradio.es/viveSegovia', logo: VIVE_RADIO_LOGO },
  { name: 'Vive! Radio Soria', category: 'Castilla y León', url: 'https://streaming.viveradio.es/vivesoria', web: 'https://www.viveradio.es/viveSoria', logo: VIVE_RADIO_LOGO },
  { name: 'Vive! Radio Zamora', category: 'Castilla y León', url: 'https://streaming.viveradio.es/vivezamora', web: 'https://www.viveradio.es/viveZamora', logo: VIVE_RADIO_LOGO },
  { name: 'Vive! Radio Bierzo', category: 'Castilla y León', url: 'https://streaming.viveradio.es/vivebierzo', web: 'https://www.viveradio.es/viveBierzo', logo: VIVE_RADIO_LOGO }
];

const INTERNATIONAL_COUNTRIES = [
  { code: 'pt', name: 'Portugal', flag: '🇵🇹' },
  { code: 'fr', name: 'Francia', flag: '🇫🇷' },
  { code: 'gb', name: 'Reino Unido', flag: '🇬🇧' },
  { code: 'us', name: 'Estados Unidos', flag: '🇺🇸' },
  { code: 'it', name: 'Italia', flag: '🇮🇹' },
  { code: 'de', name: 'Alemania', flag: '🇩🇪' },
  { code: 'ar', name: 'Argentina', flag: '🇦🇷' },
  { code: 'mx', name: 'México', flag: '🇲🇽' },
  { code: 'co', name: 'Colombia', flag: '🇨🇴' },
  { code: 'cl', name: 'Chile', flag: '🇨🇱' },
  { code: 'pe', name: 'Perú', flag: '🇵🇪' },
  { code: 'uy', name: 'Uruguay', flag: '🇺🇾' },
  { code: 'br', name: 'Brasil', flag: '🇧🇷' },
  { code: 'ad', name: 'Andorra', flag: '🇦🇩' },
  { code: 'ch', name: 'Suiza', flag: '🇨🇭' },
  { code: 'be', name: 'Bélgica', flag: '🇧🇪' },
  { code: 'nl', name: 'Países Bajos', flag: '🇳🇱' },
  { code: 'ie', name: 'Irlanda', flag: '🇮🇪' },
  { code: 'ca', name: 'Canadá', flag: '🇨🇦' },
  { code: 'au', name: 'Australia', flag: '🇦🇺' },
  { code: 'jp', name: 'Japón', flag: '🇯🇵' },
  { code: 'kr', name: 'Corea del Sur', flag: '🇰🇷' },
  { code: 'pl', name: 'Polonia', flag: '🇵🇱' },
  { code: 'se', name: 'Suecia', flag: '🇸🇪' }
];

const INTERNATIONAL_CODES = new Set(INTERNATIONAL_COUNTRIES.map((c) => c.code));
const intlCache = new Map();

// Keep only tertulia/program channels in "Streaming" (e.g. Gerard Romero / Jijantes), filter out personal gaming streamers
const ALLOWED_STREAMING_REGEX = /gerard\s*romero|jijantes|chiringuito|tertulia|kings\s*league|podcast|partidazo|carrusel|larguero|radio|noticias|tv\b/i;

const LIVE_STATUS_TTL_MS = 4 * 60 * 1000;
const liveStatusState = {
  tv: { map: {}, checking: false, lastRun: 0, checked: 0, total: 0 },
  radio: { map: {}, checking: false, lastRun: 0, checked: 0, total: 0 }
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const channelCache = {
  tv: { data: null, fetchedAt: 0 },
  radio: { data: null, fetchedAt: 0 }
};

function ensureDataDir() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    return DATA_DIR;
  } catch {
    const fallback = path.join(__dirname, '.data');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

function loadFavorites() {
  try {
    ensureDataDir();
    if (!fs.existsSync(FAVORITES_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(FAVORITES_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveFavorites(list) {
  ensureDataDir();
  const clean = Array.from(new Set(list.filter((x) => typeof x === 'string'))).slice(0, 200);
  fs.writeFileSync(FAVORITES_FILE, JSON.stringify(clean, null, 2), 'utf8');
  return clean;
}

function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h || h === 'localhost' || h === '::1' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function validateExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('URL vacía');
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten URLs http/https');
  }
  if (isBlockedHost(parsed.hostname)) {
    throw new Error('Host local/privado no permitido');
  }
  return parsed;
}

function fetchBuffer(urlStr, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = validateExternalUrl(urlStr);
    } catch (err) {
      return reject(err);
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      parsed,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: '*/*'
        },
        timeout: 15000
      },
      (upstream) => {
        const status = upstream.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && upstream.headers.location && redirectsLeft > 0) {
          upstream.resume();
          const nextUrl = new URL(upstream.headers.location, parsed).toString();
          resolve(fetchBuffer(nextUrl, redirectsLeft - 1));
          return;
        }
        const chunks = [];
        upstream.on('data', (c) => chunks.push(c));
        upstream.on('end', () => {
          resolve({
            status,
            headers: upstream.headers,
            finalUrl: parsed.toString(),
            body: Buffer.concat(chunks)
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Tiempo de espera agotado al conectar con la emisión'));
    });
    req.on('error', reject);
  });
}

function toYoutubeEmbedUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const channelMatch = u.pathname.match(/^\/channel\/([A-Za-z0-9_-]+)/i);
    if (channelMatch) {
      return `https://www.youtube-nocookie.com/embed/live_stream?channel=${encodeURIComponent(channelMatch[1])}&autoplay=1`;
    }
    if (u.hostname.includes('youtu.be')) {
      const vid = u.pathname.replace(/^\/+/, '').split('/')[0];
      if (vid) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid)}?autoplay=1`;
    }
    const vParam = u.searchParams.get('v');
    if (vParam) {
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(vParam)}?autoplay=1`;
    }
    const liveMatch = u.pathname.match(/^\/live\/([A-Za-z0-9_-]+)/i);
    if (liveMatch) {
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(liveMatch[1])}?autoplay=1`;
    }
  } catch {
    // ignore
  }
  return null;
}

function normalizeTdtChannels(rawJson, type) {
  const countries = Array.isArray(rawJson && rawJson.countries) ? rawJson.countries : [];
  const spain = countries.find((c) => c && String(c.name || '').toLowerCase() === 'spain') || countries[0];
  if (!spain || !Array.isArray(spain.ambits)) return { categories: [], channels: [] };

  const channels = [];
  const categoriesSet = new Set();

  for (const ambit of spain.ambits) {
    const category = ambit && ambit.name ? String(ambit.name) : 'Otros';
    const list = Array.isArray(ambit && ambit.channels) ? ambit.channels : [];
    if (list.length === 0) continue;
    categoriesSet.add(category);

    for (const ch of list) {
      if (!ch || !ch.name) continue;
      const chName = String(ch.name).trim();

      // Filter out personal/gaming streamers from "Streaming" ambit; keep tertulia/program channels (e.g. Gerard Romero / Jijantes)
      if (category.toLowerCase() === 'streaming' && !ALLOWED_STREAMING_REGEX.test(chName)) {
        continue;
      }

      const extraInfo = Array.isArray(ch.extra_info) ? ch.extra_info.map((x) => String(x).toUpperCase()) : [];
      const rawOptions = Array.isArray(ch.options) ? ch.options : [];
      const streams = rawOptions
        .filter((o) => o && typeof o.url === 'string' && /^https?:\/\//i.test(o.url))
        .map((o) => {
          const fmt = String(o.format || 'm3u8').toLowerCase();
          const url = o.url.trim();
          const isYt = fmt === 'youtube' || /(?:youtube\.com|youtu\.be)\//i.test(url);
          return {
            format: isYt ? 'youtube' : fmt,
            url,
            embedUrl: isYt ? toYoutubeEmbedUrl(url) : null,
            res: o.res || null
          };
        });

      const playableStreams = streams.filter((s) =>
        s.format === 'm3u8' || s.format === 'stream' || s.format === 'youtube' || /\.m3u8(\?|$)/i.test(s.url) || type === 'radio'
      );

      // Skip channels marked NOEM ("No emite en directo online", e.g. DMAX, DKISS, VEO7, Ten) when they have no streams
      if (playableStreams.length === 0 && extraInfo.includes('NOEM')) {
        continue;
      }

      const hasDirectStream = playableStreams.length > 0;
      const isYoutubeOnly = hasDirectStream && playableStreams.every((s) => s.format === 'youtube');
      const web = typeof ch.web === 'string' && /^https?:\/\//i.test(ch.web) ? ch.web.trim() : '';
      if (!hasDirectStream && !web) continue;

      const displayName = /^gerard\s*romero$/i.test(chName) ? 'Jijantes (Gerard Romero)' : chName;
      const id = `${type}:${category}:${chName}`.toLowerCase().replace(/[^a-z0-9:]+/g, '-');
      channels.push({
        id,
        name: displayName,
        category: category.toLowerCase() === 'streaming' ? 'Deportivos' : category,
        logo: typeof ch.logo === 'string' ? ch.logo.trim() : '',
        web,
        epgId: ch.epg_id || null,
        streams: playableStreams,
        hasDirectStream,
        isYoutubeOnly,
        isPrivateWeb: !hasDirectStream && Boolean(web),
        type
      });
    }
  }

  // Append curated Spanish radio stations missing from TDTChannels (e.g. Vive! Radio Salamanca)
  if (type === 'radio') {
    const existingNames = new Set(channels.map((c) => c.name.toLowerCase()));
    for (const extra of CUSTOM_SPANISH_RADIOS) {
      if (existingNames.has(extra.name.toLowerCase())) continue;
      categoriesSet.add(extra.category);
      channels.push({
        id: `radio:${extra.category}:${extra.name}`.toLowerCase().replace(/[^a-z0-9:]+/g, '-'),
        name: extra.name,
        category: extra.category,
        logo: extra.logo,
        web: extra.web,
        epgId: null,
        streams: [{ format: 'stream', url: extra.url, embedUrl: null, res: null }],
        hasDirectStream: true,
        isYoutubeOnly: false,
        isPrivateWeb: false,
        type: 'radio'
      });
    }
  }

  return {
    categories: Array.from(categoriesSet),
    channels
  };
}

function parseM3uPlaylist(m3uText, countryCode, countryName) {
  const lines = String(m3uText || '').split(/\r?\n/);
  const channels = [];
  let pending = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const rawName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : 'Canal';
      const cleanName = rawName.replace(/\s*\(\d+p\)/gi, '').trim();
      pending = {
        name: cleanName || rawName,
        logo: logoMatch ? logoMatch[1].trim() : '',
        group: groupMatch && groupMatch[1] ? groupMatch[1].split(';')[0].trim() : countryName
      };
      continue;
    }
    if (line.startsWith('#')) continue;
    if (pending && /^https?:\/\//i.test(line)) {
      const isYt = /(?:youtube\.com|youtu\.be)\//i.test(line);
      channels.push({
        id: `intl:tv:${countryCode}:${pending.name}:${channels.length}`.toLowerCase().replace(/[^a-z0-9:]+/g, '-'),
        name: pending.name,
        category: pending.group || countryName,
        country: countryCode,
        logo: pending.logo,
        web: '',
        epgId: null,
        streams: [{
          format: isYt ? 'youtube' : 'm3u8',
          url: line,
          embedUrl: isYt ? toYoutubeEmbedUrl(line) : null,
          res: null
        }],
        hasDirectStream: true,
        isYoutubeOnly: isYt,
        isPrivateWeb: false,
        type: 'tv'
      });
      pending = null;
      if (channels.length >= 160) break;
    }
  }
  return channels;
}

async function getInternationalChannels(countryCode, type = 'tv', forceRefresh = false) {
  const cc = String(countryCode || '').toLowerCase().trim();
  if (!INTERNATIONAL_CODES.has(cc)) {
    throw new Error('País no soportado.');
  }
  const kind = type === 'radio' ? 'radio' : 'tv';
  const cacheKey = `${kind}:${cc}`;
  const cached = intlCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const countryInfo = INTERNATIONAL_COUNTRIES.find((c) => c.code === cc);
  let channels = [];

  if (kind === 'tv') {
    const url = `https://iptv-org.github.io/iptv/countries/${cc}.m3u`;
    const res = await fetchBuffer(url);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`No se pudieron cargar los canales de ${countryInfo.name} (HTTP ${res.status})`);
    }
    channels = parseM3uPlaylist(res.body.toString('utf8'), cc, countryInfo.name);
  } else {
    const url = `https://de1.api.radio-browser.info/json/stations/bycountrycodeexact/${cc.toUpperCase()}?limit=70&order=clickcount&reverse=true&hidebroken=true`;
    const res = await fetchBuffer(url);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`No se pudieron cargar las radios de ${countryInfo.name} (HTTP ${res.status})`);
    }
    const rawStations = JSON.parse(res.body.toString('utf8'));
    if (Array.isArray(rawStations)) {
      channels = rawStations
        .filter((s) => s && s.name && (s.url_resolved || s.url) && /^https?:\/\//i.test(s.url_resolved || s.url))
        .map((s, idx) => ({
          id: `intl:radio:${cc}:${s.name}:${idx}`.toLowerCase().replace(/[^a-z0-9:]+/g, '-'),
          name: String(s.name).trim(),
          category: (s.tags ? String(s.tags).split(',')[0].trim() : '') || countryInfo.name,
          country: cc,
          logo: typeof s.favicon === 'string' ? s.favicon.trim() : '',
          web: typeof s.homepage === 'string' && /^https?:\/\//i.test(s.homepage) ? s.homepage.trim() : '',
          epgId: null,
          streams: [{ format: 'stream', url: String(s.url_resolved || s.url).trim(), embedUrl: null, res: null }],
          hasDirectStream: true,
          isYoutubeOnly: false,
          isPrivateWeb: false,
          type: 'radio'
        }));
    }
  }

  const data = { country: countryInfo, type: kind, channels };
  intlCache.set(cacheKey, { data, fetchedAt: Date.now() });
  return data;
}

function probeUrlSnippet(urlStr, timeoutMs = 4500, maxBytes = 250000) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = validateExternalUrl(urlStr);
    } catch {
      return resolve({ ok: false, status: 0, text: '' });
    }
    const client = parsed.protocol === 'https:' ? https : http;
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const req = client.get(
      parsed,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8'
        },
        timeout: timeoutMs
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, parsed).toString();
          probeUrlSnippet(next, timeoutMs, maxBytes).then(done);
          return;
        }
        if (status < 200 || status >= 400) {
          res.resume();
          done({ ok: false, status, text: '' });
          return;
        }
        const chunks = [];
        let bytes = 0;
        res.on('data', (c) => {
          chunks.push(c);
          bytes += c.length;
          if (bytes >= maxBytes) {
            res.destroy();
            done({ ok: true, status, text: Buffer.concat(chunks).toString('utf8') });
          }
        });
        res.on('end', () => done({ ok: true, status, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', () => done({ ok: bytes > 0, status, text: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('timeout', () => { req.destroy(); done({ ok: false, status: 0, text: '' }); });
    req.on('error', () => done({ ok: false, status: 0, text: '' }));
  });
}

async function checkSingleChannelLive(ch) {
  if (!ch) return true;
  if (ch.isPrivateWeb) {
    // Check Twitch live status if private web points to twitch.tv
    if (/twitch\.tv\//i.test(ch.web)) {
      const r = await probeUrlSnippet(ch.web, 5000, 300000);
      if (!r.ok) return false;
      return /"isLiveBroadcast"\s*:\s*true/i.test(r.text);
    }
    return true;
  }

  for (const s of ch.streams || []) {
    if (s.format === 'youtube') {
      const r = await probeUrlSnippet(s.url, 5500, 350000);
      if (r.ok && /"isLive"\s*:\s*true|"isLiveNow"\s*:\s*true/i.test(r.text)) {
        return true;
      }
      continue;
    }
    // HLS / audio stream check
    const r = await probeUrlSnippet(s.url, 3800, 4096);
    if (r.ok) {
      if (s.format === 'm3u8' || /\.m3u8(\?|$)/i.test(s.url)) {
        if (r.text.includes('#EXTM3U')) return true;
      } else {
        return true;
      }
    }
  }
  return false;
}

async function runLiveStatusScan(type = 'tv', force = false) {
  const key = type === 'radio' ? 'radio' : 'tv';
  const st = liveStatusState[key];
  if (st.checking) return;
  if (!force && st.lastRun > 0 && Date.now() - st.lastRun < LIVE_STATUS_TTL_MS) return;

  st.checking = true;
  try {
    const data = await getChannels(key, false);
    const list = data.channels || [];
    st.total = list.length;
    st.checked = 0;

    const concurrency = 14;
    let cursor = 0;

    async function worker() {
      while (cursor < list.length) {
        const ch = list[cursor++];
        const isLive = await checkSingleChannelLive(ch);
        st.map[ch.id] = isLive;
        st.checked += 1;
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, () => worker()));
    st.lastRun = Date.now();
  } catch {
    // ignore scan errors
  } finally {
    st.checking = false;
  }
}

async function getChannels(type = 'tv', forceRefresh = false) {
  const key = type === 'radio' ? 'radio' : 'tv';
  const entry = channelCache[key];
  const now = Date.now();
  if (!forceRefresh && entry.data && now - entry.fetchedAt < CACHE_TTL_MS) {
    return entry.data;
  }

  const url = key === 'radio' ? TDT_RADIO_URL : TDT_TV_URL;
  const res = await fetchBuffer(url);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`TDTChannels respondió HTTP ${res.status}`);
  }
  const parsed = JSON.parse(res.body.toString('utf8'));
  const normalized = normalizeTdtChannels(parsed, key);
  entry.data = normalized;
  entry.fetchedAt = now;
  return normalized;
}

function rewriteM3u8(text, baseUrl) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      // Rewrite URI="..." attributes inside #EXT-X-KEY / #EXT-X-MEDIA / #EXT-X-MAP
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
          try {
            const abs = new URL(uri, baseUrl).toString();
            return `URI="/api/proxy?url=${encodeURIComponent(abs)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }

      // Rewrite segment / variant playlist URL
      try {
        const abs = new URL(trimmed, baseUrl).toString();
        return `/api/proxy?url=${encodeURIComponent(abs)}`;
      } catch {
        return line;
      }
    })
    .join('\n');
}

function findBrowserExecutable() {
  if (process.platform !== 'win32') return null;
  const candidates = [
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function openChannelInAppWindow(rawUrl) {
  const parsed = validateExternalUrl(rawUrl);
  const urlStr = parsed.toString();

  if (process.platform === 'win32') {
    const browser = findBrowserExecutable();
    if (browser) {
      ensureDataDir();
      fs.mkdirSync(TV_PROFILE_DIR, { recursive: true });
      const child = spawn(
        browser,
        [
          `--app=${urlStr}`,
          `--user-data-dir=${TV_PROFILE_DIR}`,
          '--window-size=1280,760',
          '--no-first-run',
          '--no-default-browser-check'
        ],
        { detached: true, stdio: 'ignore' }
      );
      child.unref();
      return { ok: true, mode: 'app-window', browser: path.basename(browser), url: urlStr };
    }
    const fallback = spawn('cmd', ['/c', 'start', '', urlStr], { detached: true, stdio: 'ignore' });
    fallback.unref();
    return { ok: true, mode: 'default-browser', url: urlStr };
  }

  return { ok: false, error: 'Modo ventana dedicada solo disponible en Windows.' };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body, 'utf8')
  });
  res.end(body);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text, 'utf8')
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 128 * 1024) {
        reject(new Error('Body demasiado grande'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendText(res, 400, 'Bad Request');
  }
  if (decoded.includes('\0')) return sendText(res, 400, 'Bad Request');
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, rel);
  if (!resolved.toLowerCase().startsWith(PUBLIC_DIR.toLowerCase() + path.sep)) {
    return sendText(res, 403, 'Forbidden');
  }
  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) return sendText(res, 404, 'Not Found');
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Length': stat.size
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

async function handleProxy(res, targetUrl) {
  const parsed = validateExternalUrl(targetUrl);
  const isPlaylistHint = /\.m3u8(\?|$)/i.test(parsed.pathname + parsed.search);

  if (isPlaylistHint) {
    const upstream = await fetchBuffer(parsed.toString());
    if (upstream.status < 200 || upstream.status >= 300) {
      return sendText(res, upstream.status || 502, `Error de emisión (${upstream.status})`);
    }
    const text = upstream.body.toString('utf8');
    const rewritten = text.includes('#EXTM3U') ? rewriteM3u8(text, upstream.finalUrl) : text;
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(rewritten, 'utf8')
    });
    res.end(rewritten);
    return;
  }

  // Stream binary media segments (.ts, .m4s, audio) directly
  const client = parsed.protocol === 'https:' ? https : http;
  const req = client.get(
    parsed,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: '*/*'
      },
      timeout: 15000
    },
    (upstream) => {
      const status = upstream.statusCode || 502;
      if ([301, 302, 303, 307, 308].includes(status) && upstream.headers.location) {
        upstream.resume();
        const nextUrl = new URL(upstream.headers.location, parsed).toString();
        handleProxy(res, nextUrl).catch(() => {
          if (!res.headersSent) sendText(res, 502, 'Proxy error');
        });
        return;
      }

      const contentType = upstream.headers['content-type'] || 'application/octet-stream';
      if (/mpegurl|m3u8/i.test(contentType)) {
        const chunks = [];
        upstream.on('data', (c) => chunks.push(c));
        upstream.on('end', () => {
          const txt = Buffer.concat(chunks).toString('utf8');
          const rewritten = txt.includes('#EXTM3U') ? rewriteM3u8(txt, parsed.toString()) : txt;
          res.writeHead(status, {
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
            'Content-Length': Buffer.byteLength(rewritten, 'utf8')
          });
          res.end(rewritten);
        });
        return;
      }

      res.writeHead(status, {
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      });
      upstream.pipe(res);
    }
  );
  req.on('timeout', () => req.destroy(new Error('Timeout')));
  req.on('error', () => {
    if (!res.headersSent) sendText(res, 502, 'No se pudo conectar con el servidor de vídeo');
  });
}

async function handleApi(req, res, parsedUrl) {
  const { pathname, searchParams } = parsedUrl;
  const method = req.method;

  try {
    if (pathname === '/api/channels' && method === 'GET') {
      const type = searchParams.get('type') === 'radio' ? 'radio' : 'tv';
      const refresh = searchParams.get('refresh') === '1';
      const data = await getChannels(type, refresh);
      return sendJson(res, 200, { ok: true, type, ...data });
    }

    if (pathname === '/api/international/countries' && method === 'GET') {
      return sendJson(res, 200, { ok: true, countries: INTERNATIONAL_COUNTRIES });
    }

    if (pathname === '/api/international/channels' && method === 'GET') {
      const country = searchParams.get('country') || 'pt';
      const type = searchParams.get('type') === 'radio' ? 'radio' : 'tv';
      const refresh = searchParams.get('refresh') === '1';
      const data = await getInternationalChannels(country, type, refresh);
      return sendJson(res, 200, { ok: true, ...data });
    }

    if (pathname === '/api/live-status' && method === 'GET') {
      const type = searchParams.get('type') === 'radio' ? 'radio' : 'tv';
      const force = searchParams.get('refresh') === '1';
      const st = liveStatusState[type];
      if (!st.checking && (force || st.lastRun === 0 || Date.now() - st.lastRun >= LIVE_STATUS_TTL_MS)) {
        runLiveStatusScan(type, force);
      }
      return sendJson(res, 200, {
        ok: true,
        type,
        checking: st.checking,
        checked: st.checked,
        total: st.total,
        lastRun: st.lastRun,
        statuses: st.map
      });
    }

    if (pathname === '/api/proxy' && method === 'GET') {
      const target = searchParams.get('url');
      if (!target) return sendText(res, 400, 'Missing url');
      await handleProxy(res, target);
      return;
    }

    if (pathname === '/api/favorites' && method === 'GET') {
      return sendJson(res, 200, { ok: true, favorites: loadFavorites() });
    }

    if (pathname === '/api/favorites' && method === 'POST') {
      const body = await readJsonBody(req);
      const saved = saveFavorites(Array.isArray(body.favorites) ? body.favorites : []);
      return sendJson(res, 200, { ok: true, favorites: saved });
    }

    if (pathname === '/api/open-app-window' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = openChannelInAppWindow(body.url);
      return sendJson(res, 200, result);
    }

    return sendJson(res, 404, { ok: false, error: 'Ruta API no encontrada' });
  } catch (err) {
    if (!res.headersSent) {
      return sendJson(res, 500, { ok: false, error: err && err.message ? err.message : 'Error interno' });
    }
  }
}

const server = http.createServer((req, res) => {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);
  } catch {
    return sendText(res, 400, 'Bad Request');
  }

  if (parsedUrl.pathname.startsWith('/api/')) {
    handleApi(req, res, parsedUrl);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendText(res, 405, 'Method Not Allowed');
  }

  serveStatic(res, parsedUrl.pathname);
});

function startServer(portOverride) {
  const listenPort = typeof portOverride === 'number' ? portOverride : PORT;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, HOST, () => {
      server.removeListener('error', reject);
      const addr = server.address();
      const actualPort = addr && typeof addr === 'object' ? addr.port : listenPort;
      console.log(`TDT Play escuchando en http://${HOST}:${actualPort}`);
      resolve({ server, port: actualPort, host: HOST });
    });
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer, server };
