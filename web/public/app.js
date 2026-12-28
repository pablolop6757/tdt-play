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
  livePollTimer: null,
  intlCountries: [],
  intlChannels: [],
  selectedCommunity: 'all',
  selectedCountry: 'pt',
  favorites: new Set(),
  activeCategory: 'all',
  search: '',
  currentChannel: null,
  currentStreamIdx: 0,
  hls: null
};

const $ = (id) => document.getElementById(id);

function showToast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 4000);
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
  return state.liveMap[ch.id] === false;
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
    if (!NATIONAL_SET.has(ch.category)) {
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
    return state.intlChannels.filter((ch) => !q || `${ch.name} ${ch.category}`.toLowerCase().includes(q));
  }
  return state.channels.filter((ch) => {
    if (q && !`${ch.name} ${ch.category}`.toLowerCase().includes(q)) return false;

    const offline = isChannelOffline(ch);
    if (state.activeCategory === 'offline') return offline;
    // In Favorites, show all favorites with their live/offline badge; in all other live tabs, hide offline channels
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
    grid.innerHTML = '<div class="loading-box">No hay canales en esta vista. Prueba otra categoría o limpia el buscador.</div>';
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

async function loadInternationalChannels(countryCode, forceRefresh = false) {
  state.selectedCountry = countryCode;
  renderSubSelector();
  $('channels-grid').innerHTML = '<div class="loading-box">Cargando canales públicos del país...</div>';
  try {
    const data = await apiJson(`/api/international/channels?country=${encodeURIComponent(countryCode)}&type=${state.type}${forceRefresh ? '&refresh=1' : ''}`);
    state.intlChannels = data.channels || [];
    renderChannels();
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
      renderCategories();
      if (state.activeCategory !== 'internacional') {
        renderChannels();
      }
    }
    if (data && data.checking) {
      state.livePollTimer = setTimeout(() => pollLiveStatus(false), 2500);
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
    if (forceRefresh) showToast(`Catálogo actualizado (${state.channels.length} canales). Comprobando directos...`, 'success');
  } catch (err) {
    $('channels-grid').innerHTML = `<div class="loading-box">Error al cargar canales: ${escapeHtml(err.message)}</div>`;
    showToast(err.message, 'error');
  }
}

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
  wrap.classList.remove('hidden');
  wrap.innerHTML = ch.streams
    .map((_, idx) => `<button type="button" class="btn btn-secondary btn-sm ${idx === state.currentStreamIdx ? 'active-sig' : ''}" data-sig="${idx}">Señal ${idx + 1}</button>`)
    .join('');
}

function playStreamAt(streamIdx) {
  const ch = state.currentChannel;
  if (!ch || !ch.streams || !ch.streams[streamIdx]) return;

  state.currentStreamIdx = streamIdx;
  const stream = ch.streams[streamIdx];
  const proxiedUrl = `/api/proxy?url=${encodeURIComponent(stream.url)}`;

  destroyHls();
  $('player-overlay-error').classList.add('hidden');
  $('quality-select').classList.add('hidden');
  renderSignalButtons();

  const isRadio = ch.type === 'radio';
  const isYoutube = stream.format === 'youtube';

  if (isYoutube) {
    $('video-player').classList.add('hidden');
    $('radio-stage').classList.add('hidden');
    $('btn-pip').classList.add('hidden');
    $('player-status').textContent = `Directo oficial en YouTube · Señal ${streamIdx + 1}`;

    if (stream.embedUrl) {
      const ytStage = $('youtube-stage');
      ytStage.innerHTML = `<iframe src="${escapeHtml(stream.embedUrl)}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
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
    if (stream.url.includes('.m3u8') && window.Hls && window.Hls.isSupported()) {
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
      backBufferLength: 30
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

function handleStreamFailure() {
  const ch = state.currentChannel;
  if (ch && ch.streams && state.currentStreamIdx + 1 < ch.streams.length) {
    showToast(`Señal ${state.currentStreamIdx + 1} no responde, probando señal ${state.currentStreamIdx + 2}...`, 'info');
    playStreamAt(state.currentStreamIdx + 1);
    return;
  }
  showPlayerError('Esta señal no responde ahora mismo (puede tener geobloqueo o estar temporalmente caída).');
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

  playStreamAt(0);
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
