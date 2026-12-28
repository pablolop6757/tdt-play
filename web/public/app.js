'use strict';

const IS_ELECTRON = /Electron/i.test(navigator.userAgent);

const MAIN_CATEGORIES = [
  { id: 'all', label: '📺 En directo' },
  { id: 'favorites', label: '⭐ Favoritos' },
  { id: 'Generalistas', label: '🎬 Generalistas' },
  { id: 'Informativos', label: '📰 Informativos' },
  { id: 'Deportivos', label: '⚽ Deportivos' },
  { id: 'Infantiles', label: '🧸 Infantiles' },
  { id: 'autonomicas', label: '🗺️ Autonómicas' },
  { id: 'internacional', label: '🌍 Internacional' },
  { id: 'privadas', label: '🔐 Privadas (App)' },
  { id: 'offline', label: '💤 Sin emisión ahora' }
];

const NATIONAL_SET = new Set([
  'Generalistas', 'Informativos', 'Deportivos', 'Infantiles', 'Eventuales', 'Streaming', 'Musicales', 'Populares'
]);

const state = {
  type: 'tv',
  channels: [],
  liveMap: {},
  healthyStreams: {},
  livePollTimer: null,
  intlCountries: [],
  intlChannels: [],
  intlLiveMap: {},
  intlHealthyStreams: {},
  intlPollTimer: null,
  selectedCommunity: 'all',
  selectedCountry: 'pt',
  favorites: new Set(),
  activeCategory: 'all',
  search: '',
  currentChannel: null,
  currentStreamIdx: 0,
  hls: null,
  blackWatchdogTimers: [],
  blackSampleCount: 0,
  subMode: 'off', // 'off' | 'orig:<idx>' | 'es:<idx>'
  subTracks: [],  // [{ kind: 'hls'|'native', index, name, lang }]
  subTranslateCache: new Map(),
  subPendingSet: new Set(),
  ytSubsEs: false
};

const $ = (id) => document.getElementById(id);

function showToast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initials(name) {
  return String(name || 'TV')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();
}

async function apiJson(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Error HTTP ${res.status}`);
  }
  return data;
}

async function loadFavorites() {
  try {
    const data = await apiJson('/api/favorites');
    state.favorites = new Set(data.favorites || []);
  } catch {
    state.favorites = new Set();
  }
}

async function toggleFavorite(channelId) {
  if (state.favorites.has(channelId)) {
    state.favorites.delete(channelId);
  } else {
    state.favorites.add(channelId);
  }
  updateFavCurrentBtn();
  renderChannels();
  try {
    await apiJson('/api/favorites', {
      method: 'POST',
      body: JSON.stringify({ favorites: Array.from(state.favorites) })
    });
  } catch {
    // ignore save error
  }
}

function isChannelOffline(ch) {
  if (!ch) return false;
  if (ch.country) {
    return state.intlLiveMap[ch.id] === false;
  }
  return state.liveMap[ch.id] === false;
}

function getHealthyIndicesForChannel(ch) {
  if (!ch || !ch.streams) return [];
  const map = ch.country ? state.intlHealthyStreams : state.healthyStreams;
  const known = map[ch.id];
  if (Array.isArray(known) && known.length > 0) {
    return known.filter((idx) => idx >= 0 && idx < ch.streams.length);
  }
  return ch.streams.map((_, i) => i);
}

function getOfflineCount() {
  return state.channels.filter((ch) => isChannelOffline(ch)).length;
}

function renderCategories() {
  const bar = $('category-bar');
  const offCount = getOfflineCount();
  const offLabel = offCount > 0 ? `💤 Sin emisión (${offCount})` : '💤 Sin emisión ahora';
  const cats = state.type === 'radio'
    ? [
        { id: 'all', label: '📻 En directo' },
        { id: 'favorites', label: '⭐ Favoritas' },
        { id: 'Generalistas', label: '🎙️ Generalistas' },
        { id: 'Musicales', label: '🎵 Musicales' },
        { id: 'Deportivos', label: '⚽ Deportes' },
        { id: 'autonomicas', label: '🗺️ Autonómicas' },
        { id: 'internacional', label: '🌍 Internacional' },
        { id: 'offline', label: offLabel }
      ]
    : MAIN_CATEGORIES.map((c) => (c.id === 'offline' ? { ...c, label: offLabel } : c));

  bar.innerHTML = cats
    .map((c) => `<button type="button" class="cat-pill ${state.activeCategory === c.id ? 'active' : ''}" data-cat="${c.id}">${c.label}</button>`)
    .join('');

  renderSubSelector();
}

function getCommunitiesList() {
  const counts = new Map();
  for (const ch of state.channels) {
    if (!NATIONAL_SET.has(ch.category) && !isChannelOffline(ch)) {
      counts.set(ch.category, (counts.get(ch.category) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function renderSubSelector() {
  const sub = $('sub-selector-bar');
  if (state.activeCategory === 'autonomicas') {
    const comms = getCommunitiesList();
    sub.classList.remove('hidden');
    sub.innerHTML =
      `<button type="button" class="sub-pill ${state.selectedCommunity === 'all' ? 'active' : ''}" data-comm="all">Todas las comunidades</button>` +
      comms
        .map((c) => `<button type="button" class="sub-pill ${state.selectedCommunity === c.name ? 'active' : ''}" data-comm="${escapeHtml(c.name)}">${escapeHtml(c.name)} <span class="sub-pill-count">(${c.count})</span></button>`)
        .join('');
    return;
  }

  if (state.activeCategory === 'internacional') {
    sub.classList.remove('hidden');
    sub.innerHTML = state.intlCountries
      .map((c) => `<button type="button" class="sub-pill ${state.selectedCountry === c.code ? 'active' : ''}" data-country="${c.code}">${c.flag} ${escapeHtml(c.name)}</button>`)
      .join('');
    return;
  }

  sub.classList.add('hidden');
  sub.innerHTML = '';
}

function getActiveChannelPool() {
  return state.activeCategory === 'internacional' ? state.intlChannels : state.channels;
}

function getFilteredChannels() {
  const q = state.search.trim().toLowerCase();
  if (state.activeCategory === 'internacional') {
    return state.intlChannels.filter((ch) => {
      if (isChannelOffline(ch)) return false;
      return !q || `${ch.name} ${ch.category}`.toLowerCase().includes(q);
    });
  }
  return state.channels.filter((ch) => {
    if (q && !`${ch.name} ${ch.category}`.toLowerCase().includes(q)) return false;

    const offline = isChannelOffline(ch);
    if (state.activeCategory === 'offline') return offline;
    if (state.activeCategory === 'favorites') return state.favorites.has(ch.id);
    if (offline) return false;

    if (state.activeCategory === 'all') return true;
    if (state.activeCategory === 'privadas') return ch.isPrivateWeb;
    if (state.activeCategory === 'autonomicas') {
      if (NATIONAL_SET.has(ch.category)) return false;
      if (state.selectedCommunity !== 'all') return ch.category === state.selectedCommunity;
      return true;
    }
    return ch.category === state.activeCategory;
  });
}

function renderChannels() {
  const list = getFilteredChannels();
  const grid = $('channels-grid');
  let titleText = 'Todos los canales';
  if (state.search) {
    titleText = `Resultados para "${state.search}"`;
  } else if (state.activeCategory === 'autonomicas') {
    titleText = state.selectedCommunity === 'all' ? 'Autonómicas (todas)' : `Autonómicas · ${state.selectedCommunity}`;
  } else if (state.activeCategory === 'internacional') {
    const c = state.intlCountries.find((x) => x.code === state.selectedCountry);
    titleText = c ? `${c.flag} ${c.name} (${state.type === 'radio' ? 'Radios' : 'TV'})` : 'Internacional';
  } else {
    const activeCatObj = MAIN_CATEGORIES.find((c) => c.id === state.activeCategory);
    titleText = activeCatObj ? activeCatObj.label.replace(/^[^\s]+\s/, '') : state.activeCategory;
  }
  $('section-title').textContent = titleText;
  $('channels-count').textContent = `${list.length} canales`;

  if (list.length === 0) {
    grid.innerHTML = '<div class="loading-box">No hay canales activos en esta vista. Prueba otra categoría o limpia el buscador.</div>';
    return;
  }

  grid.innerHTML = list.map((ch) => {
    const isFav = state.favorites.has(ch.id);
    const isPlaying = state.currentChannel && state.currentChannel.id === ch.id;
    const offline = isChannelOffline(ch);

    let badgeHtml;
    if (offline) {
      badgeHtml = '<span class="badge badge-offline">○ Desconectado</span>';
    } else if (ch.isYoutubeOnly) {
      badgeHtml = '<span class="badge badge-direct">● En directo · YT</span>';
    } else if (ch.hasDirectStream) {
      badgeHtml = '<span class="badge badge-direct">● En directo</span>';
    } else {
      badgeHtml = '<span class="badge badge-app">● En directo · App</span>';
    }

    const logoHtml = ch.logo
      ? `<img src="${escapeHtml(ch.logo)}" alt="${escapeHtml(ch.name)}" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'logo-fallback',textContent:'${escapeHtml(initials(ch.name))}'}))" />`
      : `<span class="logo-fallback">${escapeHtml(initials(ch.name))}</span>`;

    return `
      <article class="channel-card ${isPlaying ? 'playing' : ''} ${offline ? 'is-offline' : ''}" data-id="${escapeHtml(ch.id)}">
        <button type="button" class="fav-btn ${isFav ? 'is-fav' : ''}" data-fav="${escapeHtml(ch.id)}" title="Favorito">
          ${isFav ? '★' : '☆'}
        </button>
        <div class="logo-wrap">${logoHtml}</div>
        <div class="channel-name">${escapeHtml(ch.name)}</div>
        <div class="channel-meta">
          ${badgeHtml}
          <span class="badge badge-muted">${escapeHtml(ch.category)}</span>
        </div>
      </article>
    `;
  }).join('');
}

async function loadInternationalCountries() {
  try {
    const data = await apiJson('/api/international/countries');
    state.intlCountries = data.countries || [];
  } catch {
    state.intlCountries = [];
  }
}

async function pollIntlLiveStatus(countryCode, force = false) {
  if (state.intlPollTimer) {
    clearTimeout(state.intlPollTimer);
    state.intlPollTimer = null;
  }
  try {
    const data = await apiJson(`/api/live-status?type=${state.type}&country=${encodeURIComponent(countryCode)}${force ? '&refresh=1' : ''}`);
    if (state.selectedCountry !== countryCode) return;
    if (data && data.statuses) {
      state.intlLiveMap = data.statuses;
      state.intlHealthyStreams = data.healthyStreams || {};
      if (state.activeCategory === 'internacional') {
        renderChannels();
      }
    }
    if (data && data.checking) {
      state.intlPollTimer = setTimeout(() => pollIntlLiveStatus(countryCode, false), 2200);
    }
  } catch {
    // ignore
  }
}

async function loadInternationalChannels(countryCode, forceRefresh = false) {
  state.selectedCountry = countryCode;
  state.intlLiveMap = {};
  state.intlHealthyStreams = {};
  renderSubSelector();
  $('channels-grid').innerHTML = '<div class="loading-box">Cargando y verificando señales del país...</div>';
  try {
    const data = await apiJson(`/api/international/channels?country=${encodeURIComponent(countryCode)}&type=${state.type}${forceRefresh ? '&refresh=1' : ''}`);
    state.intlChannels = data.channels || [];
    renderChannels();
    pollIntlLiveStatus(countryCode, forceRefresh);
  } catch (err) {
    state.intlChannels = [];
    $('channels-grid').innerHTML = `<div class="loading-box">Error al cargar país: ${escapeHtml(err.message)}</div>`;
    showToast(err.message, 'error');
  }
}

async function pollLiveStatus(force = false) {
  if (state.livePollTimer) {
    clearTimeout(state.livePollTimer);
    state.livePollTimer = null;
  }
  try {
    const data = await apiJson(`/api/live-status?type=${state.type}${force ? '&refresh=1' : ''}`);
    if (data && data.statuses) {
      state.liveMap = data.statuses;
      state.healthyStreams = data.healthyStreams || {};
      renderCategories();
      if (state.activeCategory !== 'internacional') {
        renderChannels();
      }
    }
    if (data && data.checking) {
      state.livePollTimer = setTimeout(() => pollLiveStatus(false), 2200);
    } else {
      state.livePollTimer = setTimeout(() => pollLiveStatus(false), 240000);
    }
  } catch {
    // ignore background status errors
  }
}

async function loadChannels(forceRefresh = false) {
  $('channels-grid').innerHTML = '<div class="loading-box">Cargando catálogo oficial de TDT en abierto...</div>';
  try {
    const data = await apiJson(`/api/channels?type=${state.type}${forceRefresh ? '&refresh=1' : ''}`);
    state.channels = data.channels || [];
    renderCategories();
    renderChannels();
    pollLiveStatus(forceRefresh);
    if (forceRefresh) showToast(`Catálogo actualizado (${state.channels.length} canales). Limpiando señales caídas...`, 'success');
  } catch (err) {
    $('channels-grid').innerHTML = `<div class="loading-box">Error al cargar canales: ${escapeHtml(err.message)}</div>`;
    showToast(err.message, 'error');
  }
}

async function markChannelDead(ch, reasonText = 'Sin señal / en negro') {
  if (!ch) return;
  if (ch.country) {
    state.intlLiveMap[ch.id] = false;
  } else {
    state.liveMap[ch.id] = false;
  }
  renderCategories();
  renderChannels();
  showToast(`${ch.name}: ${reasonText} — movido a Sin emisión.`, 'info');

  try {
    await apiJson('/api/live-status/mark', {
      method: 'POST',
      body: JSON.stringify({
        id: ch.id,
        type: ch.type || state.type,
        country: ch.country || null,
        live: false
      })
    });
  } catch {
    // ignore
  }
}

// ============================================================================
// Subtitles & Real-Time Translation to Spanish
// ============================================================================

function isSpanishTrack(lang, name) {
  const l = String(lang || '').toLowerCase().trim();
  const n = String(name || '').toLowerCase().trim();
  if (/^(es|spa|esp)\b/.test(l)) return true;
  if (/espa[ñn]ol|castellano/.test(n)) return true;
  return false;
}

function normalizeSourceLangCode(lang, name) {
  const l = String(lang || '').toLowerCase().trim();
  const n = String(name || '').toLowerCase().trim();
  if (/^(ca|cat)\b/.test(l) || /catal[aà]/i.test(n)) return 'ca';
  if (/^(eu|eus|baq)\b/.test(l) || /euskera|vasco/i.test(n)) return 'eu';
  if (/^(gl|glg)\b/.test(l) || /galego|gallego/i.test(n)) return 'gl';
  if (/^(en|eng)\b/.test(l) || /english|ingl[eé]s/i.test(n)) return 'en';
  if (/^(fr|fra|fre)\b/.test(l) || /fran[cç]ais|franc[eé]s/i.test(n)) return 'fr';
  if (/^(pt|por)\b/.test(l) || /portugu[eê]s/i.test(n)) return 'pt';
  if (/^(it|ita)\b/.test(l) || /italiano/i.test(n)) return 'it';
  if (/^(de|deu|ger)\b/.test(l) || /deutsch|alem[aá]n/i.test(n)) return 'de';
  return 'auto';
}

function clearSubtitleOverlay() {
  const ov = $('subtitle-overlay');
  if (ov) {
    ov.innerHTML = '';
    ov.classList.add('hidden');
  }
}

function stripVttTags(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .trim();
}

function getActiveNativeTextTrack() {
  const video = $('video-player');
  if (!video || !video.textTracks || state.subMode === 'off') return null;
  const [, rawIdx] = state.subMode.split(':');
  const trackObj = state.subTracks[Number(rawIdx)];
  if (!trackObj) return null;

  if (trackObj.kind === 'native' && video.textTracks[trackObj.nativeIndex]) {
    return { textTrack: video.textTracks[trackObj.nativeIndex], meta: trackObj };
  }

  // Match hls subtitleTrack to its native video.textTracks counterpart
  const tracks = Array.from(video.textTracks);
  const subOrCap = tracks.filter((t) => t.kind === 'subtitles' || t.kind === 'captions');
  const matched =
    subOrCap.find((t) => (trackObj.lang && t.language === trackObj.lang) || (trackObj.name && t.label === trackObj.name)) ||
    subOrCap[trackObj.hlsIndex] ||
    subOrCap[0];
  return matched ? { textTrack: matched, meta: trackObj } : null;
}

async function ensureCuesTranslated(cuesList, sourceLang) {
  const toTranslate = [];
  for (const cue of cuesList) {
    if (!cue) continue;
    if (typeof cue._origText !== 'string') {
      cue._origText = stripVttTags(cue.text);
    }
    const clean = cue._origText;
    if (!clean) continue;
    const cacheKey = `${sourceLang}:${clean}`;
    if (state.subTranslateCache.has(cacheKey)) {
      cue._esText = state.subTranslateCache.get(cacheKey);
      if (document.pictureInPictureElement && state.subMode.startsWith('es:')) {
        cue.text = cue._esText;
      }
    } else if (!state.subPendingSet.has(cacheKey)) {
      state.subPendingSet.add(cacheKey);
      toTranslate.push({ clean, cacheKey });
    }
  }

  if (toTranslate.length === 0) return;

  try {
    const uniqueTexts = Array.from(new Set(toTranslate.map((x) => x.clean)));
    const res = await apiJson('/api/translate', {
      method: 'POST',
      body: JSON.stringify({
        texts: uniqueTexts,
        sourceLang,
        targetLang: 'es'
      })
    });
    const translations = Array.isArray(res.translations) ? res.translations : [];
    uniqueTexts.forEach((orig, idx) => {
      const tr = translations[idx] || orig;
      state.subTranslateCache.set(`${sourceLang}:${orig}`, tr);
    });

    for (const cue of cuesList) {
      if (cue && cue._origText) {
        const tr = state.subTranslateCache.get(`${sourceLang}:${cue._origText}`);
        if (tr) {
          cue._esText = tr;
          if (document.pictureInPictureElement && state.subMode.startsWith('es:')) {
            cue.text = tr;
          }
        }
      }
    }
    renderActiveSubtitlesNow();
  } catch {
    // fallback silently to original text
  } finally {
    toTranslate.forEach((x) => state.subPendingSet.delete(x.cacheKey));
  }
}

function renderActiveSubtitlesNow() {
  if (state.subMode === 'off') {
    clearSubtitleOverlay();
    return;
  }

  const active = getActiveNativeTextTrack();
  if (!active || !active.textTrack) {
    clearSubtitleOverlay();
    return;
  }

  const { textTrack, meta } = active;
  const translateToEs = state.subMode.startsWith('es:');
  const inPip = Boolean(document.pictureInPictureElement);

  textTrack.mode = inPip ? 'showing' : 'hidden';

  const activeCues = textTrack.activeCues ? Array.from(textTrack.activeCues) : [];
  if (activeCues.length === 0) {
    clearSubtitleOverlay();
    return;
  }

  const sourceLang = normalizeSourceLangCode(meta.lang, meta.name);

  if (translateToEs) {
    const missing = activeCues.filter((c) => !c._esText);
    if (missing.length > 0) {
      ensureCuesTranslated(missing, sourceLang);
    }
  }

  if (inPip) {
    for (const cue of activeCues) {
      if (typeof cue._origText !== 'string') cue._origText = stripVttTags(cue.text);
      cue.text = translateToEs ? (cue._esText || cue._origText) : cue._origText;
    }
    clearSubtitleOverlay();
    return;
  }

  const linesHtml = activeCues
    .map((cue) => {
      if (typeof cue._origText !== 'string') cue._origText = stripVttTags(cue.text);
      const display = translateToEs ? (cue._esText || cue._origText) : cue._origText;
      if (!display) return '';
      return `<div class="subtitle-line">${escapeHtml(display).replace(/\n/g, '<br/>')}</div>`;
    })
    .filter(Boolean)
    .join('');

  const ov = $('subtitle-overlay');
  if (!linesHtml) {
    clearSubtitleOverlay();
  } else {
    ov.innerHTML = linesHtml;
    ov.classList.remove('hidden');
  }
}

function prefetchTrackTranslations() {
  if (!state.subMode.startsWith('es:')) return;
  const active = getActiveNativeTextTrack();
  if (!active || !active.textTrack || !active.textTrack.cues) return;
  const sourceLang = normalizeSourceLangCode(active.meta.lang, active.meta.name);
  const allCues = Array.from(active.textTrack.cues).slice(-16);
  ensureCuesTranslated(allCues, sourceLang);
}

function attachTrackListeners() {
  const video = $('video-player');
  if (!video || !video.textTracks) return;
  Array.from(video.textTracks).forEach((tt) => {
    if (tt._tdtBound) return;
    tt._tdtBound = true;
    tt.addEventListener('cuechange', () => {
      renderActiveSubtitlesNow();
    });
  });
}

function rebuildSubtitleDropdown() {
  const sel = $('subtitle-select');
  const video = $('video-player');
  const tracks = [];

  if (state.hls && Array.isArray(state.hls.subtitleTracks) && state.hls.subtitleTracks.length > 0) {
    state.hls.subtitleTracks.forEach((t, i) => {
      tracks.push({
        kind: 'hls',
        hlsIndex: i,
        name: t.name || t.lang || `Pista ${i + 1}`,
        lang: t.lang || ''
      });
    });
  } else if (video && video.textTracks && video.textTracks.length > 0) {
    Array.from(video.textTracks).forEach((t, i) => {
      if (t.kind === 'subtitles' || t.kind === 'captions') {
        tracks.push({
          kind: 'native',
          nativeIndex: i,
          name: t.label || t.language || `CC ${i + 1}`,
          lang: t.language || ''
        });
      }
    });
  }

  state.subTracks = tracks;
  if (tracks.length === 0) {
    sel.classList.add('hidden');
    sel.innerHTML = '<option value="off">💬 Subtítulos: No</option>';
    state.subMode = 'off';
    clearSubtitleOverlay();
    return;
  }

  let html = '<option value="off">💬 Subtítulos: Desactivados</option>';
  tracks.forEach((t, idx) => {
    const label = escapeHtml(t.name);
    html += `<option value="orig:${idx}">💬 ${label} (Original)</option>`;
    if (!isSpanishTrack(t.lang, t.name)) {
      html += `<option value="es:${idx}">🇪🇸 ${label} → Español (Traducido)</option>`;
    }
  });

  const prev = state.subMode;
  sel.innerHTML = html;
  if (Array.from(sel.options).some((o) => o.value === prev)) {
    sel.value = prev;
  } else {
    sel.value = 'off';
    state.subMode = 'off';
  }
  sel.classList.remove('hidden');
  attachTrackListeners();
}

function applySubtitleSelection(modeValue) {
  state.subMode = modeValue || 'off';
  clearSubtitleOverlay();
  const video = $('video-player');
  if (video && video.textTracks) {
    Array.from(video.textTracks).forEach((t) => {
      t.mode = 'disabled';
    });
  }

  if (state.subMode === 'off') {
    if (state.hls) {
      state.hls.subtitleDisplay = false;
      state.hls.subtitleTrack = -1;
    }
    return;
  }

  const [modeKind, rawIdx] = state.subMode.split(':');
  const trackObj = state.subTracks[Number(rawIdx)];
  if (!trackObj) return;

  if (trackObj.kind === 'hls' && state.hls) {
    state.hls.subtitleDisplay = true;
    state.hls.subtitleTrack = trackObj.hlsIndex;
  }

  attachTrackListeners();
  const active = getActiveNativeTextTrack();
  if (active && active.textTrack) {
    active.textTrack.mode = document.pictureInPictureElement ? 'showing' : 'hidden';
    if (modeKind === 'orig') {
      if (active.textTrack.cues) {
        Array.from(active.textTrack.cues).forEach((c) => {
          if (typeof c._origText === 'string') c.text = c._origText;
        });
      }
    } else if (modeKind === 'es') {
      prefetchTrackTranslations();
    }
    renderActiveSubtitlesNow();
  }
}

// ============================================================================
// Black-Screen & Dead-Signal Watchdog
// ============================================================================

function clearBlackWatchdog() {
  state.blackWatchdogTimers.forEach((t) => clearTimeout(t));
  state.blackWatchdogTimers = [];
  state.blackSampleCount = 0;
}

function isVideoFramePitchBlack(video) {
  try {
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 18;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, 32, 18);
    const data = ctx.getImageData(0, 0, 32, 18).data;
    const totalPixels = 32 * 18;
    let blackPixels = 0;
    let minLum = 255;
    let maxLum = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
      if (r < 11 && g < 11 && b < 11) blackPixels += 1;
    }

    return (blackPixels / totalPixels >= 0.985) && (maxLum - minLum < 8);
  } catch {
    return false;
  }
}

function startBlackScreenWatchdog(expectedChannelId, expectedStreamIdx) {
  clearBlackWatchdog();
  const checkAt = (delayMs, isFinal) => {
    const timer = setTimeout(() => {
      const ch = state.currentChannel;
      if (!ch || ch.id !== expectedChannelId || state.currentStreamIdx !== expectedStreamIdx) return;
      if (ch.type === 'radio') return;
      const video = $('video-player');
      if (!video || video.classList.contains('hidden') || video.paused) return;

      if (isFinal && (video.readyState < 2 || video.videoWidth === 0)) {
        handleStreamFailure('Este canal emite sin pista de vídeo válida');
        return;
      }

      const pitchBlack = isVideoFramePitchBlack(video);
      if (pitchBlack === true) {
        state.blackSampleCount += 1;
        if (isFinal && state.blackSampleCount >= 2) {
          handleStreamFailure('Señal en negro detectada automáticamente');
        }
      } else if (pitchBlack === false) {
        state.blackSampleCount = 0;
      }
    }, delayMs);
    state.blackWatchdogTimers.push(timer);
  };

  checkAt(5500, false);
  checkAt(9500, true);
}

// ============================================================================
// Player Control
// ============================================================================

function destroyWebview() {
  const stage = $('webview-stage');
  if (stage) {
    stage.innerHTML = '';
    stage.classList.add('hidden');
  }
  const ytStage = $('youtube-stage');
  if (ytStage) {
    ytStage.innerHTML = '';
    ytStage.classList.add('hidden');
  }
}

function destroyHls() {
  clearBlackWatchdog();
  clearSubtitleOverlay();
  destroyWebview();
  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }
  const v = $('video-player');
  v.pause();
  v.removeAttribute('src');
  v.load();

  const a = $('audio-player');
  a.pause();
  a.removeAttribute('src');
  a.load();
}

function updateFavCurrentBtn() {
  if (!state.currentChannel) return;
  const isFav = state.favorites.has(state.currentChannel.id);
  const btn = $('btn-fav-current');
  btn.textContent = isFav ? '★' : '☆';
  btn.style.color = isFav ? '#fbbf24' : '';
}

function renderSignalButtons() {
  const wrap = $('signal-selector');
  const ch = state.currentChannel;
  if (!ch || !ch.streams || ch.streams.length <= 1) {
    wrap.classList.add('hidden');
    wrap.innerHTML = '';
    return;
  }
  const healthy = new Set(getHealthyIndicesForChannel(ch));
  wrap.classList.remove('hidden');
  wrap.innerHTML = ch.streams
    .map((_, idx) => {
      const deadHint = !healthy.has(idx) ? ' style="opacity:0.45"' : '';
      return `<button type="button" class="btn btn-secondary btn-sm ${idx === state.currentStreamIdx ? 'active-sig' : ''}" data-sig="${idx}"${deadHint}>Señal ${idx + 1}</button>`;
    })
    .join('');
}

function buildYoutubeEmbedWithSubs(embedUrl, enableEsSubs) {
  if (!embedUrl) return '';
  try {
    const u = new URL(embedUrl);
    if (enableEsSubs) {
      u.searchParams.set('cc_load_policy', '1');
      u.searchParams.set('cc_lang_pref', 'es');
      u.searchParams.set('hl', 'es');
    }
    return u.toString();
  } catch {
    return embedUrl;
  }
}

function playStreamAt(streamIdx) {
  const ch = state.currentChannel;
  if (!ch || !ch.streams || !ch.streams[streamIdx]) return;

  state.currentStreamIdx = streamIdx;
  state.subMode = 'off';
  state.subTracks = [];
  const stream = ch.streams[streamIdx];
  const proxiedUrl = `/api/proxy?url=${encodeURIComponent(stream.url)}`;

  destroyHls();
  $('player-overlay-error').classList.add('hidden');
  $('quality-select').classList.add('hidden');
  $('subtitle-select').classList.add('hidden');
  $('btn-yt-subs').classList.add('hidden');
  renderSignalButtons();

  const isRadio = ch.type === 'radio';
  const isYoutube = stream.format === 'youtube';
  const isIframeEmbed = stream.format === 'twitch' || stream.format === 'embed';

  if (isYoutube || isIframeEmbed) {
    $('video-player').classList.add('hidden');
    $('radio-stage').classList.add('hidden');
    $('btn-pip').classList.add('hidden');
    if (isYoutube) {
      $('btn-yt-subs').classList.remove('hidden');
      $('btn-yt-subs').classList.toggle('active-sig', state.ytSubsEs);
      $('player-status').textContent = `Directo oficial en YouTube · Señal ${streamIdx + 1}`;
    } else {
      $('player-status').textContent = `Reproductor embebido · Señal ${streamIdx + 1}`;
    }

    const targetEmbed = isYoutube
      ? buildYoutubeEmbedWithSubs(stream.embedUrl, state.ytSubsEs)
      : (stream.embedUrl || stream.url);

    if (targetEmbed && (!IS_ELECTRON || isYoutube || stream.format === 'twitch')) {
      const ytStage = $('youtube-stage');
      ytStage.innerHTML = `<iframe src="${escapeHtml(targetEmbed)}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
      ytStage.classList.remove('hidden');
    } else if (IS_ELECTRON) {
      const stage = $('webview-stage');
      stage.innerHTML = '';
      const wv = document.createElement('webview');
      wv.setAttribute('src', stream.url);
      wv.setAttribute('partition', 'persist:tdt-private');
      wv.setAttribute('allowpopups', '');
      stage.appendChild(wv);
      stage.classList.remove('hidden');
    } else {
      window.open(stream.url, '_blank', 'noopener');
    }
    return;
  }

  $('video-player').classList.toggle('hidden', isRadio);
  $('radio-stage').classList.toggle('hidden', !isRadio);
  $('btn-pip').classList.toggle('hidden', isRadio);

  if (isRadio) {
    $('radio-now-title').textContent = `📻 ${ch.name} — en directo`;
    $('player-status').textContent = `Reproduciendo señal ${streamIdx + 1}...`;
    const audio = $('audio-player');
    if (stream.format === 'm3u8' && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ lowLatencyMode: true });
      state.hls = hls;
      hls.loadSource(proxiedUrl);
      hls.attachMedia(audio);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        audio.play().catch(() => {});
        $('player-status').textContent = `Conectado · Señal ${streamIdx + 1}`;
      });
      hls.on(window.Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal) handleStreamFailure();
      });
    } else {
      audio.src = proxiedUrl;
      audio.onerror = () => handleStreamFailure();
      audio.play().catch(() => {});
      $('player-status').textContent = `Conectado · Señal ${streamIdx + 1}`;
    }
    return;
  }

  const video = $('video-player');
  $('player-status').textContent = `Cargando señal ${streamIdx + 1}...`;

  if (window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({
      enableWorker: true,
      lowLatencyMode: true,
      backBufferLength: 30,
      enableWebVTT: true,
      enableIMSC1: true,
      enableCEA708Captions: true,
      renderTextTracksNatively: true
    });
    state.hls = hls;
    hls.loadSource(proxiedUrl);
    hls.attachMedia(video);

    hls.on(window.Hls.Events.MANIFEST_PARSED, (_ev, data) => {
      video.play().catch(() => {});
      $('player-status').textContent = `En directo · Señal ${streamIdx + 1}`;
      if (data.levels && data.levels.length > 1) {
        const sel = $('quality-select');
        sel.innerHTML = '<option value="-1">Calidad: Auto</option>' +
          data.levels.map((lvl, i) => `<option value="${i}">${lvl.height ? `${lvl.height}p` : `Nivel ${i + 1}`}</option>`).join('');
        sel.value = '-1';
        sel.classList.remove('hidden');
      }
      setTimeout(rebuildSubtitleDropdown, 350);
      startBlackScreenWatchdog(ch.id, streamIdx);
    });

    hls.on(window.Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      rebuildSubtitleDropdown();
    });

    hls.on(window.Hls.Events.SUBTITLE_FRAG_PROCESSED, () => {
      attachTrackListeners();
      prefetchTrackTranslations();
      renderActiveSubtitlesNow();
    });

    hls.on(window.Hls.Events.ERROR, (_ev, data) => {
      if (data.fatal) {
        handleStreamFailure();
      }
    });
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = proxiedUrl;
    video.play().catch(() => {});
  } else {
    showPlayerError('Tu navegador no soporta reproducción HLS.');
  }
}

function handleStreamFailure(customReason) {
  clearBlackWatchdog();
  const ch = state.currentChannel;
  if (!ch || !ch.streams) return;

  const healthy = getHealthyIndicesForChannel(ch).filter((i) => i > state.currentStreamIdx);
  const nextIdx = healthy.length > 0 ? healthy[0] : (state.currentStreamIdx + 1 < ch.streams.length ? state.currentStreamIdx + 1 : -1);

  if (nextIdx !== -1) {
    showToast(`${customReason || `Señal ${state.currentStreamIdx + 1} sin respuesta`}, cambiando a señal ${nextIdx + 1}...`, 'info');
    playStreamAt(nextIdx);
    return;
  }

  markChannelDead(ch, customReason || 'Sin señal activa');
  showPlayerError(`${customReason || 'Esta señal no responde ahora mismo'} (movido a Sin emisión).`);
}

function showPlayerError(msg) {
  $('player-status').textContent = 'Señal no disponible';
  $('player-error-msg').textContent = msg;
  $('player-overlay-error').classList.remove('hidden');
  $('btn-error-official').classList.toggle('hidden', !(state.currentChannel && state.currentChannel.web));
}

async function openPrivateAppWindow(channel) {
  if (!channel || !channel.web) {
    showToast('Este canal no tiene enlace oficial disponible.', 'error');
    return;
  }
  try {
    showToast(`Abriendo ${channel.name} en ventana dedicada (sesión guardada)...`, 'info');
    await apiJson('/api/open-app-window', {
      method: 'POST',
      body: JSON.stringify({ url: channel.web, name: channel.name })
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openEmbeddedPrivateChannel(channel) {
  destroyHls();
  state.currentChannel = channel;
  $('player-section').classList.remove('hidden');
  $('player-name').textContent = channel.name;
  $('player-category').textContent = channel.category;
  const logoEl = $('player-logo');
  if (channel.logo) {
    logoEl.src = channel.logo;
    logoEl.classList.remove('hidden');
  } else {
    logoEl.classList.add('hidden');
  }

  $('signal-selector').classList.add('hidden');
  $('quality-select').classList.add('hidden');
  $('subtitle-select').classList.add('hidden');
  $('btn-yt-subs').classList.add('hidden');
  $('player-overlay-error').classList.add('hidden');
  $('video-player').classList.add('hidden');
  $('radio-stage').classList.add('hidden');
  $('btn-pip').classList.add('hidden');
  $('btn-open-official').classList.remove('hidden');
  $('btn-open-official').textContent = '🪟 Abrir en Edge';
  $('btn-open-official').title = 'Abrir en ventana Edge (recomendado si el canal pide DRM Widevine)';
  $('player-status').textContent = 'Reproductor integrado · Sesión guardada en la app';

  const stage = $('webview-stage');
  stage.innerHTML = '';
  const wv = document.createElement('webview');
  wv.setAttribute('src', channel.web);
  wv.setAttribute('partition', 'persist:tdt-private');
  wv.setAttribute('allowpopups', '');
  wv.setAttribute('useragent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
  stage.appendChild(wv);
  stage.classList.remove('hidden');

  updateFavCurrentBtn();
  renderChannels();
  $('player-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function selectChannel(channel) {
  if (!channel) return;

  if (!channel.hasDirectStream) {
    if (IS_ELECTRON && channel.web) {
      openEmbeddedPrivateChannel(channel);
    } else {
      openPrivateAppWindow(channel);
    }
    return;
  }

  $('btn-open-official').textContent = '🌐 Oficial';
  state.currentChannel = channel;
  $('player-section').classList.remove('hidden');
  $('player-name').textContent = channel.name;
  $('player-category').textContent = channel.category;
  const logoEl = $('player-logo');
  if (channel.logo) {
    logoEl.src = channel.logo;
    logoEl.classList.remove('hidden');
  } else {
    logoEl.classList.add('hidden');
  }
  $('btn-open-official').classList.toggle('hidden', !channel.web);
  updateFavCurrentBtn();
  renderChannels();

  const healthy = getHealthyIndicesForChannel(channel);
  const startIdx = healthy.length > 0 ? healthy[0] : 0;
  playStreamAt(startIdx);
  $('player-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function zapChannel(delta) {
  const playable = getFilteredChannels().filter((c) => c.hasDirectStream);
  if (playable.length === 0) return;
  const idx = state.currentChannel ? playable.findIndex((c) => c.id === state.currentChannel.id) : -1;
  const nextIdx = (idx + delta + playable.length) % playable.length;
  selectChannel(playable[nextIdx]);
}

function closePlayer() {
  destroyHls();
  state.currentChannel = null;
  $('player-section').classList.add('hidden');
  renderChannels();
}

// Event Listeners
const videoEl = $('video-player');
if (videoEl && videoEl.textTracks) {
  videoEl.textTracks.addEventListener('addtrack', () => {
    rebuildSubtitleDropdown();
  });
}
videoEl.addEventListener('enterpictureinpicture', () => renderActiveSubtitlesNow());
videoEl.addEventListener('leavepictureinpicture', () => renderActiveSubtitlesNow());

document.querySelectorAll('.type-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.type === state.type) return;
    document.querySelectorAll('.type-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.type = btn.dataset.type;
    state.activeCategory = 'all';
    closePlayer();
    loadChannels(false);
  });
});

$('category-bar').addEventListener('click', (e) => {
  const pill = e.target.closest('.cat-pill');
  if (!pill) return;
  state.activeCategory = pill.dataset.cat;
  renderCategories();
  if (state.activeCategory === 'internacional') {
    loadInternationalChannels(state.selectedCountry, false);
  } else {
    renderChannels();
  }
});

$('sub-selector-bar').addEventListener('click', (e) => {
  const commBtn = e.target.closest('[data-comm]');
  if (commBtn) {
    state.selectedCommunity = commBtn.dataset.comm;
    renderSubSelector();
    renderChannels();
    return;
  }
  const countryBtn = e.target.closest('[data-country]');
  if (countryBtn) {
    loadInternationalChannels(countryBtn.dataset.country, false);
  }
});

$('search-input').addEventListener('input', (e) => {
  state.search = e.target.value;
  renderChannels();
});

$('btn-refresh').addEventListener('click', () => {
  if (state.activeCategory === 'internacional') {
    loadInternationalChannels(state.selectedCountry, true);
  } else {
    loadChannels(true);
  }
});

$('channels-grid').addEventListener('click', (e) => {
  const favBtn = e.target.closest('[data-fav]');
  if (favBtn) {
    e.stopPropagation();
    toggleFavorite(favBtn.dataset.fav);
    return;
  }
  const card = e.target.closest('.channel-card');
  if (!card) return;
  const pool = getActiveChannelPool();
  const ch = pool.find((c) => c.id === card.dataset.id);
  selectChannel(ch);
});

$('signal-selector').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-sig]');
  if (!btn) return;
  playStreamAt(Number(btn.dataset.sig));
});

$('subtitle-select').addEventListener('change', (e) => {
  applySubtitleSelection(e.target.value);
});

$('btn-yt-subs').addEventListener('click', () => {
  state.ytSubsEs = !state.ytSubsEs;
  playStreamAt(state.currentStreamIdx);
  showToast(state.ytSubsEs ? 'Subtítulos en español solicitados en YouTube.' : 'Subtítulos de YouTube desactivados.', 'info');
});

$('quality-select').addEventListener('change', (e) => {
  if (state.hls) state.hls.currentLevel = Number(e.target.value);
});

$('btn-prev-ch').addEventListener('click', () => zapChannel(-1));
$('btn-next-ch').addEventListener('click', () => zapChannel(1));
$('btn-fav-current').addEventListener('click', () => {
  if (state.currentChannel) toggleFavorite(state.currentChannel.id);
});
$('btn-reload-stream').addEventListener('click', () => {
  if (state.currentChannel && !state.currentChannel.hasDirectStream && IS_ELECTRON) {
    const wv = document.querySelector('#webview-stage webview');
    if (wv && typeof wv.reload === 'function') wv.reload();
    else openEmbeddedPrivateChannel(state.currentChannel);
  } else {
    playStreamAt(state.currentStreamIdx);
  }
});
$('btn-mark-dead').addEventListener('click', () => {
  if (!state.currentChannel) return;
  const deadCh = state.currentChannel;
  markChannelDead(deadCh, 'Marcado sin señal / en negro');
  zapChannel(1);
});
$('btn-error-retry').addEventListener('click', () => playStreamAt(state.currentStreamIdx));
$('btn-open-official').addEventListener('click', () => openPrivateAppWindow(state.currentChannel));
$('btn-error-official').addEventListener('click', () => openPrivateAppWindow(state.currentChannel));
$('btn-close-player').addEventListener('click', closePlayer);

$('btn-pip').addEventListener('click', async () => {
  const v = $('video-player');
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else if (document.pictureInPictureEnabled) {
      await v.requestPictureInPicture();
    } else {
      showToast('Tu navegador no soporta ventana flotante PiP.', 'info');
    }
  } catch (err) {
    showToast(`No se pudo activar PiP: ${err.message}`, 'error');
  }
});

// Keyboard zapping shortcuts
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if (!state.currentChannel) return;
  if (e.key === 'ArrowUp') { e.preventDefault(); zapChannel(-1); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); zapChannel(1); }
  else if (e.key === 'Escape') { closePlayer(); }
  else if (e.key.toLowerCase() === 'm') { $('video-player').muted = !$('video-player').muted; }
});

// Boot
(async function init() {
  await Promise.all([loadFavorites(), loadInternationalCountries()]);
  renderCategories();
  await loadChannels(false);
})();
