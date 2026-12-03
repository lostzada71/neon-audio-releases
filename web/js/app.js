/* Lost Player Web — interface, estado e integrações. */
(function () {
  'use strict';

  const E = window.LostEngine;
  const SP = window.LostSpotify;
  const YT = window.LostYouTube;
  const DB = window.LostStore;

  const TABS = [
    { id: 'player', label: 'Player', icon: '▶' },
    { id: 'library', label: 'Biblioteca', icon: '☰' },
    { id: 'analyzer', label: 'Analisador', icon: '▥' },
    { id: 'equalizer', label: 'Equalizer', icon: '⇅' },
    { id: 'settings', label: 'Ajustes', icon: '⚙' }
  ];

  const PRESETS = {
    Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    Bass: [7, 5, 3, 1, 0, -1, -1, -1, 0, 0],
    Rock: [5, 3, -1, -2, 0, 2, 4, 4, 3, 2],
    Pop: [-1, 0, 2, 4, 4, 2, 0, -1, -1, -1],
    Funk: [6, 4, 1, -2, -2, 0, 2, 4, 4, 3],
    Electronic: [6, 4, 1, -1, 0, 2, 4, 5, 5, 4],
    Vocal: [-3, -2, 0, 2, 5, 5, 3, 1, 0, 0]
  };

  const DEFAULT_SETTINGS = {
    accent: 'cyan', vuStyle: 'led', glow: 1,
    animations: true, shuffle: false, repeat: 'off', preset: 'Flat'
  };

  const state = {
    tab: 'player',
    tracks: [],
    queue: [],
    qi: 0,
    current: null,
    favorites: new Set(JSON.parse(localStorage.getItem('lost.favorites') || '[]')),
    settings: Object.assign({}, DEFAULT_SETTINGS, JSON.parse(localStorage.getItem('lost.settings') || '{}')),
    status: '',
    ytPlaying: false,
    serverUrl: localStorage.getItem('lost.serverUrl') || '',
    serverTracks: [],
    search: { local: '', spotify: '', youtube: '' },
    ytMode: 'yt',
    ytItems: [],
    spItems: [],
    spPlaylists: [],
    spDevices: [],
    spCurrent: null,
    eq: null
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"'`]/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;'
  }[c]));
  const fmt = (s) => {
    if (!isFinite(s) || s <= 0) return '0:00';
    const t = Math.round(s);
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  };
  const saveSettings = () => localStorage.setItem('lost.settings', JSON.stringify(state.settings));
  const saveFavorites = () => localStorage.setItem('lost.favorites', JSON.stringify([...state.favorites]));

  let statusTimer = null;
  function setStatus(msg, err) {
    state.status = msg || '';
    const b = $('status-banner');
    b.textContent = msg || '';
    b.classList.toggle('hidden', !msg);
    b.classList.toggle('err', !!err);
    clearTimeout(statusTimer);
    if (msg) statusTimer = setTimeout(() => { b.classList.add('hidden'); }, 9000);
  }

  function sourceLabel() {
    if (!state.current) return 'AGUARDANDO';
    return { local: 'ARQUIVO LOCAL', server: 'SERVIDOR', spotify: 'SPOTIFY', youtube: state.ytMode === 'music' ? 'YOUTUBE MUSIC' : 'YOUTUBE' }[state.current.source] || (state.current.url ? 'ARQUIVO LOCAL' : 'AGUARDANDO');
  }

  function refreshSource() {
    const pill = $('source-pill');
    pill.textContent = sourceLabel();
    pill.classList.toggle('on', !!state.current);
  }

  // ---------------- Biblioteca local ----------------

  async function loadLibrary() {
    const rows = await DB.all();
    state.tracks = rows.map((r) => Object.assign({}, r, { source: 'local', url: URL.createObjectURL(r.blob) }))
      .sort((a, b) => (a.title || '').localeCompare(b.title || '', 'pt-BR', { sensitivity: 'base' }));
  }

  async function importFiles(files) {
    if (!files || !files.length) return;
    let added = 0, skipped = 0;
    const existing = new Set((await DB.all()).map((r) => r.id));
    for (const file of files) {
      const id = file.name + '|' + file.size;
      if (existing.has(id)) { skipped++; continue; }
      const duration = await new Promise((resolve) => {
        const a = new Audio();
        a.preload = 'metadata';
        a.src = URL.createObjectURL(file);
        a.onloadedmetadata = () => { const d = a.duration; URL.revokeObjectURL(a.src); resolve(isFinite(d) ? d : 0); };
        a.onerror = () => { URL.revokeObjectURL(a.src); resolve(0); };
      });
      await DB.put({
        id, name: file.name, blob: file, duration,
        title: file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '),
        artist: 'Artista desconhecido', favorite: false, addedAt: Date.now()
      });
      existing.add(id);
      added++;
    }
    await loadLibrary();
    render();
    setStatus(added + ' música(s) salva(s) no navegador' + (skipped ? ' • ' + skipped + ' já existiam' : '') + '.');
  }

  // ---------------- Reprodução ----------------

  async function playItem(item, queue) {
    if (!item.source) item.source = item.url ? 'local' : (item.uri ? 'spotify' : 'youtube');
    state.current = item;
    if (queue) { state.queue = queue; state.qi = Math.max(0, queue.indexOf(item)); }
    refreshSource();

    try {
      if (item.source === 'local' || item.source === 'server') {
        const ok = await E.playUrl(item.url);
        if (!ok) setStatus('O navegador bloqueou a reprodução. Toque novamente no play.', true);
      } else if (item.source === 'spotify') {
        await SP.play(item.uris, item.contextUri);
        setStatus('Spotify: tocando no dispositivo ativo.');
      } else if (item.source === 'youtube') {
        $('yt-host').classList.remove('hidden');
        await YT.mount('yt-player', onYTState);
        await YT.loadVideo(item.id);
        setStatus('YouTube: vídeo carregado. Se o autoplay for bloqueado, toque no play do vídeo.', true);
      }
    } catch (e) {
      setStatus(e.message || String(e), true);
    }
    render();
  }

  function onYTState(code) {
    state.ytPlaying = code === 1;
    if (code === 0 && state.settings.repeat === 'all') { next(); return; }
    updateProgress();
  }

  function togglePlay() {
    if (!state.current) {
      if (state.tracks.length) playItem(state.tracks[0], state.tracks);
      else setStatus('Importe músicas ou escolha uma faixa do Spotify/YouTube.', true);
      return;
    }
    if (state.current.source === 'local') E.toggle();
    else if (state.current.source === 'spotify') {
      SP.current().then((c) => (c && c.is_playing ? SP.pause() : SP.resume())).catch((e) => setStatus(e.message, true));
    } else YT.toggle();
  }

  function next() {
    if (!state.queue.length) return;
    if (state.current && state.current.source === 'spotify' && !state.current.uris) {
      SP.next().catch((e) => setStatus(e.message, true));
      return;
    }
    let i = state.qi + 1;
    if (i >= state.queue.length) i = state.settings.repeat === 'all' ? 0 : state.queue.length - 1;
    state.qi = i;
    playItem(state.queue[i]);
  }

  function prev() {
    if (!state.queue.length) return;
    if (state.current && state.current.source === 'spotify' && !state.current.uris) {
      SP.prev().catch((e) => setStatus(e.message, true));
      return;
    }
    let i = state.qi - 1;
    if (i < 0) i = state.settings.repeat === 'all' ? state.queue.length - 1 : 0;
    state.qi = i;
    playItem(state.queue[i]);
  }

  function seekRatio(r) {
    if (!state.current) return;
    if (state.current.source === 'local') E.seek(r * E.duration);
    else if (state.current.source === 'youtube') YT.seek(r * YT.duration());
    else if (state.current.source === 'spotify') {
      const d = (state.spCurrent && state.spCurrent.item && state.spCurrent.item.duration_ms) || 0;
      if (d) fetch('https://api.spotify.com/v1/me/player/seek?position_ms=' + Math.round(r * d), {
        method: 'PUT', headers: { 'Authorization': 'Bearer ' + (JSON.parse(localStorage.getItem('lost.spotify.token') || '{}').access_token || '') }
      }).catch((e) => setStatus(e.message, true));
    }
  }

  let mediaKey = '';
  let mediaLast = 0;

  function progressInfo() {
    let t = 0, d = 0;
    if (!state.current) return { t, d };
    if (state.current.source === 'local' || state.current.source === 'server') { t = E.currentTime; d = E.duration; }
    else if (state.current.source === 'youtube') { t = YT.time(); d = YT.duration(); }
    else if (state.current.source === 'spotify' && state.spCurrent) {
      t = (state.spCurrent.progress_ms || 0) / 1000;
      d = ((state.spCurrent.item && state.spCurrent.item.duration_ms) || 0) / 1000;
    }
    return { t, d };
  }

  function syncMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const c = state.current;
    if (!c) { navigator.mediaSession.metadata = null; return; }
    const playing = (c.source === 'local' || c.source === 'server') ? E.playing : (c.source === 'youtube' ? !!state.ytPlaying : !!playingExternal());
    const key = c.id + '|' + playing + '|' + c.title;
    if (mediaKey !== key) {
      mediaKey = key;
      try {
        if (window.MediaMetadata) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: c.title || 'Lost Player',
            artist: c.artist || '',
            album: c.album || '',
            artwork: c.thumb ? [{ src: c.thumb, sizes: '512x512', type: 'image/jpeg' }] : []
          });
        }
        navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      } catch (e) { /* navegador sem suporte */ }
    }
    const now = performance.now();
    if (now - mediaLast > 900) {
      mediaLast = now;
      const { t, d } = progressInfo();
      if (d && navigator.mediaSession.setPositionState) {
        try { navigator.mediaSession.setPositionState({ duration: d, playbackRate: 1, position: Math.min(t, d) }); }
        catch (e) { /* alguns navegadores rejeitam posição */ }
      }
    }
  }

  function playingExternal() {
    if (state.current.source === 'spotify') return !!(state.spCurrent && state.spCurrent.is_playing);
    return state.ytPlaying;
  }

  function updateProgress() {
    const bar = $('progress'), now = $('t-now'), total = $('t-total');
    if (!bar || !state.current) return;
    const { t, d } = progressInfo();
    bar.style.width = (d ? Math.min(100, (t / d) * 100) : 0) + '%';
    now.textContent = fmt(t);
    total.textContent = fmt(d);
  }

  // ---------------- Render ----------------

  function renderTabs() {
    $('tabbar').innerHTML = TABS.map((t) =>
      '<button data-act="tab" data-id="' + t.id + '" class="' + (state.tab === t.id ? 'on' : '') + '">' +
      '<span class="ic">' + t.icon + '</span>' + t.label + '</button>'
    ).join('');
  }

  function vuHTML(label) {
    let leds = '';
    for (let i = 0; i < 22; i++) {
      const c = i > 19 ? 'hot' : i > 16 ? 'warm' : '';
      leds += '<i class="' + c + '"></i>';
    }
    return '<div class="vu"><div class="vu-track">' +
      (state.settings.vuStyle === 'led' ? '<div class="vu-leds">' + leds + '</div>' : '<div class="vu-bar" style="height:0"></div>') +
      '<div class="vu-peak" style="bottom:2px"></div></div><div class="vu-label">' + label + '</div></div>';
  }

  function playerView() {
    const c = state.current;
    const title = c ? c.title : 'Nada tocando';
    const artist = c ? c.artist : 'Escolha uma música na Biblioteca';
    const btn = (act, icon, label, cls) => '<button data-act="' + act + '" class="' + (cls || '') + '" title="' + label + '">' + icon + '</button>';

    return '<div class="section-title">PLAYER</div><div class="section-sub">Som, fader e medidores em tempo real</div>' +
      '<div class="panel"><div class="cover"><div class="eq-glyph">♫</div></div>' +
      '<div class="now-title">' + esc(title) + '</div><div class="now-artist">' + esc(artist) + '</div>' +
      '<div class="progress"><i id="progress"></i></div>' +
      '<div class="times"><span id="t-now">0:00</span><span id="t-total">0:00</span></div>' +
      '<div class="transport">' +
      btn('shuffle', '⤨', 'Aleatório', state.settings.shuffle ? 'active' : '') +
      btn('prev', '⏮', 'Anterior') +
      btn('toggle', '▶', 'Play/Pause', 'main') +
      btn('next', '⏭', 'Próxima') +
      btn('repeat', '⟳', 'Repetir', state.settings.repeat !== 'off' ? 'active' : '') +
      '</div></div>' +

      '<div class="panel"><div class="panel-head"><span class="panel-title">Master</span>' +
      '<span class="panel-trail">FADER EM dB · MUTE · CLIP</span></div>' +
      '<div class="master">' +
      '<div class="fader-col"><div class="fader"><input id="fader" type="range" min="0" max="100" step="1" value="' + Math.round(E.volume * 100) + '">' +
      '<div class="fader-scale"><span>0</span><span>-6</span><span>-12</span><span>-24</span><span>-∞</span></div></div>' +
      '<div class="fader-val" id="fader-val">-1.9 dB</div>' +
      btn('mute', '🔊', 'Mute', 'small') + '<div class="clip" id="clip">CLIP</div></div>' +
      '<div class="vu-pair">' + vuHTML('L') + vuHTML('R') + '</div>' +
      '</div><div class="tiny muted" style="text-align:center;margin-top:10px">Medidores e EQ atuam nas músicas locais. Spotify e YouTube tocam fora do navegador.</div></div>' +

      '<div class="panel"><div class="panel-head"><span class="panel-title">Spectrum</span><span class="panel-trail">32 BANDAS</span></div>' +
      '<canvas id="mini-spectrum" height="90"></canvas></div>';
  }

  function trackRow(t, i, source) {
    const fav = source === 'local' && state.favorites.has(t.id);
    return '<div class="track" data-act="play-' + source + '" data-id="' + esc(t.id) + '">' +
      '<span class="num">' + (i + 1) + '</span>' +
      (t.thumb ? '<img class="thumb" src="' + esc(t.thumb) + '" alt="">' : '<span class="num">♪</span>') +
      '<div class="meta"><div class="t">' + esc(t.title) + '</div><div class="a">' + esc(t.artist || '') + '</div></div>' +
      (source === 'local' ? '<span class="d">' + fmt(t.duration) + '</span>' : '') +
      (source === 'youtube' ? '<span class="badge yt">' + (state.ytMode === 'music' ? 'YT MUSIC' : 'YOUTUBE') + '</span>' : '') +
      (source === 'spotify' ? '<span class="badge sp">SPOTIFY</span>' : '') +
      (source === 'server' ? '<span class="badge">PC</span>' : '') +
      (source === 'local' ? '<span class="fav ' + (fav ? 'on' : '') + '" data-act="fav" data-id="' + esc(t.id) + '">' + (fav ? '★' : '☆') + '</span>' +
        '<span class="fav" data-act="del" data-id="' + esc(t.id) + '">🗑</span>' : '') +
      '</div>';
  }

  function libraryView() {
    const local = state.tracks.filter((t) =>
      !state.search.local || (t.title + ' ' + t.artist + ' ' + t.name).toLowerCase().includes(state.search.local.toLowerCase())
    );
    const favOnly = state.favorites.size;

    return '<div class="section-title">BIBLIOTECA</div><div class="section-sub">Arquivos locais, Spotify e YouTube</div>' +

      '<div class="panel"><div class="row wrap">' +
      '<button class="primary" data-act="import">+ Importar músicas</button>' +
      '<button data-act="play-all">▶ Tocar tudo</button>' +
      '<span class="spacer"></span><span class="chip on">LOCAL ' + state.tracks.length + '</span>' +
      '<span class="chip">FAV ' + favOnly + '</span></div>' +
      '<div class="tiny muted" style="margin-top:9px">As músicas ficam salvas neste navegador (IndexedDB). No iPhone e no Android, abra este link e use “Adicionar à tela inicial”.</div></div>' +

      '<div class="panel"><div class="panel-head"><span class="panel-title">Minhas músicas</span><span class="panel-trail">' + local.length + ' FAIXAS</span></div>' +
      '<input type="search" data-act="search-local" placeholder="Buscar faixa, artista ou arquivo" value="' + esc(state.search.local) + '">' +
      '<div style="margin-top:8px">' + (local.length ? local.map((t, i) => trackRow(t, i, 'local')).join('') :
        '<div class="tiny muted" style="padding:18px 0;text-align:center">Nenhuma música local. Toque em “Importar músicas”.</div>') + '</div></div>' +

      '<div class="panel"><div class="panel-head"><span class="panel-title">Servidor de música (PC)</span><span class="panel-trail">' + (state.serverTracks.length ? state.serverTracks.length + ' FAIXAS' : 'SAME ORIGEM / CORS') + '</span></div>' +
      '<div class="row"><input type="text" data-act="server-url" placeholder="http://192.168.1.10:8080 (vazio = este servidor)" value="' + esc(state.serverUrl) + '">' +
      '<button data-act="server-connect">Conectar</button></div>' +
      (state.serverTracks.length ? '<div style="margin-top:10px">' + state.serverTracks.map((t, i) => trackRow(t, i, 'server')).join('') + '</div>' :
        '<div class="tiny muted" style="margin-top:8px">Rode <b>python server/serve.py --music "sua pasta"</b> no PC e abra esta página pelo IP dele. Se estiver usando o link do GitHub Pages, use um túnel HTTPS.</div>') +
      '</div>' +

      '<div class="panel"><div class="panel-head"><span class="panel-title">Spotify</span><span class="panel-trail">' + (SP.connected() ? 'CONECTADO' : 'DESCONECTADO') + '</span></div>' +
      (SP.connected() ?
        '<div class="row wrap" style="margin-bottom:10px">' +
        '<button data-act="sp-refresh">Atualizar dispositivos</button>' +
        '<button data-act="sp-playlists">Minhas playlists</button>' +
        '<button data-act="sp-disconnect" class="danger">Sair</button></div>' +
        '<form data-form="spotify"><div class="row"><input type="search" name="q" placeholder="Buscar no Spotify" value="' + esc(state.search.spotify) + '"><button class="primary">Buscar</button></div></form>' +
        (state.spDevices.length ? '<div class="row wrap" style="margin-top:9px">' + state.spDevices.map((d) =>
          '<button class="small ' + (d.is_active ? 'active' : '') + '" data-act="sp-device" data-id="' + esc(d.id) + '">' +
          esc(d.name) + (d.is_active ? ' ●' : '') + '</button>').join('') + '</div>' : '') +
        (state.spPlaylists.length ? '<div style="margin-top:8px">' + state.spPlaylists.slice(0, 6).map((p, i) =>
          '<div class="track" data-act="sp-playlist" data-uri="' + esc(p.uri) + '"><span class="num">' + (i + 1) + '</span>' +
          (p.images && p.images[0] ? '<img class="thumb" src="' + esc(p.images[0].url) + '" alt="">' : '<span class="num">♫</span>') +
          '<div class="meta"><div class="t">' + esc(p.name) + '</div><div class="a">Playlist · ' + (p.tracks && p.tracks.total || 0) + ' faixas</div></div>' +
          '<span class="badge sp">TOCAR</span></div>').join('') + '</div>' : '') +
        (state.spItems.length ? '<div style="margin-top:8px">' + state.spItems.map((t, i) => {
          const item = { id: t.uri, source: 'spotify', title: t.name, artist: (t.artists || []).map((a) => a.name).join(', '), thumb: t.album && t.album.images && t.album.images[0] && t.album.images[0].url, uri: t.uri, uris: state.spItems.map((x) => x.uri) };
          return trackRow(item, i, 'spotify');
        }).join('') + '</div>' : '') :
        '<div class="tiny muted">Conecte sua conta para controlar a reprodução. Requer Spotify Premium para comandar a playback. O áudio sai pelo app/caixa do Spotify, não pelo navegador.</div>' +
        '<div style="margin-top:10px"><button class="primary" data-act="sp-connect">Conectar Spotify</button></div>') +
      '</div>' +

      '<div class="panel"><div class="panel-head"><span class="panel-title">YouTube / YouTube Music</span><span class="panel-trail">DATA API + IFRAME</span></div>' +
      '<div class="row" style="margin-bottom:10px">' +
      '<button class="small ' + (state.ytMode === 'yt' ? 'active' : '') + '" data-act="yt-mode" data-id="yt">YouTube</button>' +
      '<button class="small ' + (state.ytMode === 'music' ? 'active' : '') + '" data-act="yt-mode" data-id="music">YouTube Music</button></div>' +
      '<form data-form="youtube"><div class="row"><input type="search" name="q" placeholder="Buscar vídeo ou música" value="' + esc(state.search.youtube) + '"><button class="primary">Buscar</button></div></form>' +
      '<div class="row" style="margin-top:8px"><input type="text" data-act="yt-link" placeholder="Ou cole um link de youtube.com / youtu.be">' +
      '<button data-act="yt-open">Tocar</button></div>' +
      (state.ytItems.length ? '<div style="margin-top:10px">' + state.ytItems.map((t, i) => {
        const item = { id: t.id, source: 'youtube', title: t.title, artist: t.artist, thumb: t.thumb };
        return trackRow(item, i, 'youtube');
      }).join('') + '</div>' : '') +
      '<div class="tiny muted" style="margin-top:9px">“YouTube Music” filtra a categoria Música do YouTube. Não existe API oficial do aplicativo YouTube Music; o vídeo correspondente é tocado no player incorporado.</div>' +
      '</div>';
  }

  function analyzerView() {
    return '<div class="section-title">ANALISADOR</div><div class="section-sub">RTA 1/3 de oitava · 20 Hz – 20 kHz</div>' +
      '<div class="stats">' +
      '<div class="stat"><div class="l">PICO</div><div class="v" id="st-peak">—</div></div>' +
      '<div class="stat"><div class="l">RMS</div><div class="v" id="st-rms">—</div></div>' +
      '<div class="stat"><div class="l">DOMINANTE</div><div class="v" id="st-dom">—</div></div></div>' +
      '<div class="panel"><div class="panel-head"><span class="panel-title">RTA</span><span class="panel-trail">31 BANDAS · PICO</span></div>' +
      '<canvas id="rta" height="180"></canvas></div>' +
      '<div class="panel"><div class="panel-head"><span class="panel-title">Espectrograma</span><span class="panel-trail">TEMPO REAL</span></div>' +
      '<canvas id="spectro" height="130"></canvas></div>' +
      '<div class="panel"><div class="panel-head"><span class="panel-title">Osciloscópio</span><span class="panel-trail">L/R</span></div>' +
      '<canvas id="scope" height="70"></canvas></div>';
  }

  function eqView() {
    const g = E.gains;
    const bands = E.BAND_FREQ.map((f, i) =>
      '<div class="eq-band"><span class="g" id="eq-g-' + i + '">' + (g[i] > 0 ? '+' : '') + g[i].toFixed(1) + '</span>' +
      '<div class="fader"><input type="range" data-act="band" data-i="' + i + '" min="-12" max="12" step="0.5" value="' + g[i] + '"></div>' +
      '<span class="f">' + (f >= 1000 ? (f / 1000) + 'k' : f) + '</span></div>').join('');

    return '<div class="section-title">EQUALIZER</div><div class="section-sub">10 bandas reais · Web Audio</div>' +
      '<div class="panel"><div class="row"><span class="panel-title">Ativo</span><span class="spacer"></span>' +
      '<button data-act="eq-toggle" class="' + (E.eqEnabled ? 'active' : '') + '">' + (E.eqEnabled ? 'LIGADO' : 'DESLIGADO') + '</button></div>' +
      '<div class="eq-grid" style="margin-top:16px">' + bands + '</div>' +
      '<div class="presets">' + Object.keys(PRESETS).map((p) =>
        '<button class="small ' + (state.settings.preset === p ? 'active' : '') + '" data-act="preset" data-id="' + p + '">' + p + '</button>').join('') +
      '</div></div>' +
      '<div class="panel"><div class="panel-head"><span class="panel-title">Pré-amplificador</span><span class="panel-trail" id="pre-val">' + E.preamp.toFixed(1) + ' dB</span></div>' +
      '<input type="range" data-act="preamp" min="-12" max="12" step="0.5" value="' + E.preamp + '">' +
      '<div class="tiny muted" style="margin-top:8px">Cuidado com ganho positivo: pode saturar (CLIP).</div></div>';
  }

  function settingsView() {
    const s = state.settings;
    const themes = [
      ['cyan', '#3be8ff'], ['blue', '#5aa9ff'], ['amber', '#ffb020'],
      ['magenta', '#ff4fd8'], ['mint', '#5cffc0']
    ];
    return '<div class="section-title">AJUSTES</div><div class="section-sub">Tema, integrações e biblioteca</div>' +
      '<div class="panel"><div class="panel-head"><span class="panel-title">Aparência</span></div>' +
      '<div class="setting"><label>Tema<em class="hint">Cor de destaque do player</em></label>' +
      '<div class="swatches">' + themes.map(([id, color]) =>
        '<div class="swatch ' + (s.accent === id ? 'on' : '') + '" data-act="theme" data-id="' + id + '" style="background:' + color + ';color:' + color + '"></div>').join('') +
      '</div></div>' +
      '<div class="setting"><label>Estilo do VU</label><div class="row">' +
      '<button class="small ' + (s.vuStyle === 'led' ? 'active' : '') + '" data-act="vu" data-id="led">LED</button>' +
      '<button class="small ' + (s.vuStyle === 'bar' ? 'active' : '') + '" data-act="vu" data-id="bar">Barra</button></div></div>' +
      '<div class="setting"><label>Brilho neon</label><input type="range" data-act="glow" min="0.2" max="1.4" step="0.1" value="' + s.glow + '" style="width:130px"></div>' +
      '<div class="setting"><label>Animações</label><input type="checkbox" data-act="animations" ' + (s.animations ? 'checked' : '') + '></div>' +
      '</div>' +

      '<div class="panel"><div class="panel-head"><span class="panel-title">Integrações</span><span class="panel-trail">SALVO NESTE NAVEGADOR</span></div>' +
      '<div class="setting"><label style="flex:0 0 118px">Spotify<br><em class="hint">Client ID</em></label>' +
      '<input type="text" data-act="sp-id" value="' + esc(SP.clientId) + '" placeholder="Client ID do Spotify"></div>' +
      '<div class="code">1. Abra developer.spotify.com/dashboard → Create app.<br>2. Redirect URI: <b>' + esc(SP.redirectUri()) + '</b><br>3. Ative o checkbox “Web API” e cole o Client ID acima.</div>' +
      '<div class="setting"><label style="flex:0 0 118px">YouTube<br><em class="hint">API Key</em></label>' +
      '<input type="password" data-act="yt-key" value="' + esc(YT.key) + '" placeholder="YouTube Data API v3 key"></div>' +
      '<div class="code">Google Cloud → ativar “YouTube Data API v3” → criar chave de API. Sem chave você ainda pode colar um link do YouTube na Biblioteca.</div>' +
      '</div>' +

      '<div class="panel"><div class="panel-head"><span class="panel-title">Sobre</span></div>' +
      '<div class="setting"><label>Versão</label><span class="accent mono">1.0.0-web</span></div>' +
      '<div class="setting"><label>Músicas salvas</label><span class="accent mono">' + state.tracks.length + '</span></div>' +
      '<div class="setting"><label>Biblioteca local</label><button class="danger small" data-act="clear">Apagar tudo</button></div>' +
      '<div class="code" style="margin-top:10px">Mesmo motor do IPA: AVAudioEngine→Web Audio, EQ de 10 bandas, fader em dB, VU L/R e RTA de 1/3 de oitava. Spotify e YouTube são serviços externos: o navegador apenas envia comandos e incorpora o player.</div>' +
      '</div>';
  }

  function render() {
    document.body.dataset.theme = state.settings.accent;
    document.body.classList.toggle('no-anim', !state.settings.animations);
    document.documentElement.style.setProperty('--glow', state.settings.glow);
    renderTabs();
    $('view').innerHTML = {
      player: playerView, library: libraryView, analyzer: analyzerView,
      equalizer: eqView, settings: settingsView
    }[state.tab]();
    refreshSource();
    updateProgress();
    ['rta', 'spectro', 'scope', 'mini-spectrum'].forEach((id) => {
      const c = $(id);
      if (c) { c.width = c.clientWidth || 400; c.height = c.clientHeight || 100; }
    });
  }

  // ---------------- Canvas ----------------

  function drawMini() {
    const c = $('mini-spectrum');
    if (!c) return;
    const x = c.getContext('2d'), w = c.width, h = c.height;
    x.clearRect(0, 0, w, h);
    const a = E.analysis, n = a.rta.length, bw = w / n;
    for (let i = 0; i < n; i++) {
      const v = a.rta[i], hh = Math.max(1, v * h);
      x.fillStyle = a.rta[i] > 0.87 ? '#ff5c6b' : getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#3be8ff';
      x.globalAlpha = 0.35 + 0.65 * v;
      x.fillRect(i * bw, h - hh, Math.max(1, bw - 1), hh);
    }
    x.globalAlpha = 1;
  }

  function drawAnalyzer() {
    const a = E.analysis;
    const peak = $('st-peak'), rms = $('st-rms'), dom = $('st-dom');
    const dbText = (v) => (v > -89 ? v.toFixed(1) : '—');
    if (peak) peak.textContent = dbText(a.peakDb);
    if (rms) rms.textContent = dbText(a.rmsDb);
    if (dom) dom.textContent = a.dominantHz > 20 ? (a.dominantHz >= 1000 ? (a.dominantHz / 1000).toFixed(1) + 'k' : Math.round(a.dominantHz)) : '—';

    const rta = $('rta');
    if (rta) {
      const x = rta.getContext('2d'), w = rta.width, h = rta.height, left = 26, bottom = 16;
      const pw = w - left, ph = h - bottom;
      x.clearRect(0, 0, w, h);
      const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#3be8ff';
      [-10, -20, -30, -40, -50, -60].forEach((tick) => {
        const y = ph - ((tick + 70) / 70) * ph;
        x.strokeStyle = 'rgba(255,255,255,.06)';
        x.beginPath(); x.moveTo(left, y); x.lineTo(w, y); x.stroke();
        x.fillStyle = '#7890a5'; x.font = '8px sans-serif'; x.fillText(String(tick), 4, y + 3);
      });
      const n = a.rta.length, gap = 1.2, bw = Math.max(1, (pw - gap * (n - 1)) / n);
      for (let i = 0; i < n; i++) {
        const v = Math.min(1, a.rta[i]), hh = Math.max(1, v * ph), px = left + i * (bw + gap);
        x.globalAlpha = 0.35 + 0.65 * v;
        x.fillStyle = a.rta[i] > 0.87 ? '#ff5c6b' : accent;
        x.fillRect(px, ph - hh, bw, hh);
        const py = ph - Math.max(1, a.rtaPeaks[i] * ph);
        x.globalAlpha = 0.8; x.fillStyle = '#fff'; x.fillRect(px, py, bw, 1.5);
      }
      x.globalAlpha = 1;
      ['20', '100', '500', '1k', '5k', '20k'].forEach((lab, i) => {
        x.fillStyle = '#7890a5'; x.font = '8px sans-serif';
        x.fillText(lab, left + (pw * i / 5) - 8, h - 3);
      });
    }

    const sp = $('spectro');
    if (sp) {
      const x = sp.getContext('2d'), w = sp.width, h = sp.height, cols = a.spectrogram.length;
      x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(0, 0, w, h);
      if (cols) {
        const cw = w / cols, rh = h / a.rta.length;
        for (let ci = 0; ci < cols; ci++) {
          for (let r = 0; r < a.spectrogram[ci].length; r++) {
            const v = a.spectrogram[ci][r];
            if (v <= 0.03) continue;
            x.fillStyle = 'hsl(' + (235 - 235 * v) + ',92%,' + (18 + 62 * v) + '%)';
            x.fillRect(ci * cw, h - (r + 1) * rh, cw + 0.7, rh + 0.7);
          }
        }
      }
    }

    const sc = $('scope');
    if (sc) {
      const x = sc.getContext('2d'), w = sc.width, h = sc.height, n = a.waveform.length;
      x.clearRect(0, 0, w, h);
      x.strokeStyle = 'rgba(255,255,255,.08)';
      x.beginPath(); x.moveTo(0, h / 2); x.lineTo(w, h / 2); x.stroke();
      const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#3be8ff';
      x.strokeStyle = accent; x.lineWidth = 1.6; x.beginPath();
      for (let i = 0; i < n; i++) {
        const px = (i / (n - 1)) * w, py = h / 2 - a.waveform[i] * h * 0.48;
        i ? x.lineTo(px, py) : x.moveTo(px, py);
      }
      x.stroke();
    }
  }

  function updateMeters() {
    const a = E.analysis;
    document.querySelectorAll('.vu-track').forEach((track, idx) => {
      const level = idx === 0 ? a.left : a.right;
      const peak = idx === 0 ? a.peakLeft : a.peakRight;
      const leds = track.querySelector('.vu-leds');
      if (leds) {
        const nodes = leds.children;
        for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle('on', i < Math.round(level * nodes.length));
      }
      const bar = track.querySelector('.vu-bar');
      if (bar) bar.style.height = (Math.min(1, level) * 100) + '%';
      const pk = track.querySelector('.vu-peak');
      if (pk) pk.style.bottom = 'calc(2px + ' + (Math.min(1, peak) * 100) + '% - 2px)';
    });
    const fv = $('fader-val');
    if (fv) {
      if (E.muted) fv.textContent = 'MUTE';
      else if (E.volume <= 0.001) fv.textContent = '-∞';
      else fv.textContent = (20 * Math.log10(E.volume)).toFixed(1) + ' dB';
    }
    const clip = $('clip');
    if (clip) clip.classList.toggle('on', a.clip && a.active);
  }

  function frame() {
    requestAnimationFrame(frame);
    updateProgress();
    syncMediaSession();
    if (state.tab === 'player') { updateMeters(); drawMini(); }
    if (state.tab === 'analyzer') drawAnalyzer();
  }

  // ---------------- Eventos ----------------

  async function handleAct(act, data) {
    switch (act) {
      case 'tab':
        state.tab = data.id;
        render();
        break;
      case 'import': $('file-input').click(); break;
      case 'play-all':
        if (state.tracks.length) playItem(state.tracks[0], state.tracks);
        break;
      case 'play-local': {
        const t = state.tracks.find((x) => x.id === data.id);
        if (t) playItem(t, state.tracks);
        break;
      }
      case 'play-youtube': {
        const q = state.ytItems.find((x) => x.id === data.id);
        if (q) playItem(q, state.ytItems);
        break;
      }
      case 'play-server': {
        const t = state.serverTracks.find((x) => x.id === data.id);
        if (t) playItem(t, state.serverTracks);
        break;
      }
      case 'server-connect': {
        const base = (state.serverUrl || '').replace(/\/+$/, '');
        try {
          const res = await fetch(base + '/catalog.json', { cache: 'no-store' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const data = await res.json();
          const tracks = (data.tracks || []).map((t) => ({
            id: base + '/' + t.file,
            source: 'server',
            title: t.title,
            artist: t.artist || 'Servidor',
            url: base + '/' + t.file,
            duration: t.duration || 0
          }));
          state.serverTracks = tracks;
          setStatus(tracks.length ? tracks.length + ' música(s) no servidor.' : 'Servidor conectado, mas sem músicas na pasta.', !tracks.length);
        } catch (e) {
          setStatus('Não conectei: ' + e.message + '. Se esta página estiver em HTTPS, use um túnel HTTPS para o PC.', true);
        }
        render();
        break;
      }
      case 'play-spotify': {
        const t = SP._lastResults && SP._lastResults.find((x) => x.uri === data.id);
        const item = t && { id: t.uri, source: 'spotify', title: t.name, artist: (t.artists || []).map((a) => a.name).join(', '), thumb: t.album && t.album.images && t.album.images[0] && t.album.images[0].url, uri: t.uri, uris: SP._lastResults.map((x) => x.uri) };
        if (item) playItem(item, state.spItems.map((x) => ({ id: x.uri, source: 'spotify', title: x.name, artist: (x.artists || []).map((a) => a.name).join(', '), uri: x.uri, uris: state.spItems.map((y) => y.uri) })));
        break;
      }
      case 'sp-playlist':
        playItem({ id: data.uri, source: 'spotify', title: 'Playlist', artist: 'Spotify', contextUri: data.uri }, []);
        break;
      case 'fav':
        if (state.favorites.has(data.id)) state.favorites.delete(data.id); else state.favorites.add(data.id);
        saveFavorites(); render(); break;
      case 'del':
        await DB.del(data.id);
        await loadLibrary(); render(); setStatus('Música removida.'); break;
      case 'clear':
        if (confirm('Apagar todas as músicas salvas neste navegador?')) {
          await DB.clear(); await loadLibrary(); E.pause(); state.current = null; render(); setStatus('Biblioteca limpa.');
        }
        break;
      case 'toggle': togglePlay(); break;
      case 'next': next(); break;
      case 'prev': prev(); break;
      case 'shuffle':
        state.settings.shuffle = !state.settings.shuffle; saveSettings(); render(); break;
      case 'repeat':
        state.settings.repeat = state.settings.repeat === 'off' ? 'all' : 'off';
        saveSettings(); render(); break;
      case 'mute': E.setMuted(!E.muted); render(); break;
      case 'yt-mode': state.ytMode = data.id; render(); break;
      case 'yt-open': {
        const id = YT.parseId($('[data-act="yt-link"]').value);
        if (!id) { setStatus('Link do YouTube inválido.', true); break; }
        const item = { id, source: 'youtube', title: 'YouTube · ' + id, artist: 'Player incorporado' };
        playItem(item, [item]);
        break;
      }
      case 'sp-connect': SP.connect().catch((e) => setStatus(e.message, true)); break;
      case 'sp-disconnect': SP.disconnect(); state.spItems = []; state.spPlaylists = []; state.spDevices = []; render(); setStatus('Spotify desconectado.'); break;
      case 'sp-refresh': case 'sp-playlists': {
        try {
          if (act === 'sp-refresh') {
            const d = await SP.devices();
            state.spDevices = d.devices || [];
            setStatus(state.spDevices.length ? state.spDevices.length + ' dispositivo(s) Spotify.' : 'Nenhum dispositivo ativo. Abra o Spotify em algum aparelho.', !state.spDevices.length);
          } else {
            const p = await SP.playlists();
            state.spPlaylists = p.items || [];
          }
        } catch (e) { setStatus(e.message, true); }
        render();
        break;
      }
      case 'sp-device':
        try { await SP.transfer(data.id); setStatus('Reprodução transferida para o dispositivo.'); }
        catch (e) { setStatus(e.message, true); }
        break;
      case 'preset': {
        const g = PRESETS[data.id] || PRESETS.Flat;
        E.gains = g.slice(); E.setEQEnabled(true);
        localStorage.setItem('lost.eq', JSON.stringify(E.gains));
        state.settings.preset = data.id; saveSettings(); render(); setStatus('Preset ' + data.id + ' aplicado.'); break;
      }
      case 'eq-toggle': E.setEQEnabled(!E.eqEnabled); render(); break;
      case 'theme': state.settings.accent = data.id; saveSettings(); render(); break;
      case 'vu': state.settings.vuStyle = data.id; saveSettings(); render(); break;
      case 'yt-close': $('yt-host').classList.add('hidden'); YT.pause(); break;
    }
  }

  function bind() {
    $('tabbar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) handleAct(b.dataset.act, b.dataset);
    });

    $('view').addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      if (el.dataset.act === 'fav' || el.dataset.act === 'del') e.stopPropagation();
      handleAct(el.dataset.act, el.dataset);
    });

    $('view').addEventListener('input', (e) => {
      const el = e.target, act = el.dataset.act;
      if (act === 'search-local') {
        state.search.local = el.value;
        const pos = el.selectionStart;
        render();
        const n = document.querySelector('[data-act="search-local"]');
        if (n) { n.focus(); n.setSelectionRange(pos, pos); }
      } else if (act === 'fader') {
        E.setVolume(Number(el.value) / 100);
        const fv = $('fader-val');
        if (fv) fv.textContent = E.muted ? 'MUTE' : (E.volume < 0.001 ? '-∞' : (20 * Math.log10(E.volume)).toFixed(1) + ' dB');
      } else if (act === 'band') {
        const i = Number(el.dataset.i), v = Number(el.value);
        E.setBand(i, v);
        const lab = $('eq-g-' + i);
        if (lab) lab.textContent = (v > 0 ? '+' : '') + v.toFixed(1);
        state.settings.preset = 'Custom'; saveSettings();
        localStorage.setItem('lost.eq', JSON.stringify(E.gains));
      } else if (act === 'preamp') {
        E.setPreamp(Number(el.value));
        const p = $('pre-val'); if (p) p.textContent = E.preamp.toFixed(1) + ' dB';
      } else if (act === 'glow') {
        state.settings.glow = Number(el.value); saveSettings();
        document.documentElement.style.setProperty('--glow', state.settings.glow);
      } else if (act === 'animations') {
        state.settings.animations = el.checked; saveSettings();
        document.body.classList.toggle('no-anim', !el.checked);
      } else if (act === 'server-url') {
        state.serverUrl = el.value.trim();
        localStorage.setItem('lost.serverUrl', state.serverUrl);
      } else if (act === 'sp-id') {
        SP.setClientId(el.value);
      } else if (act === 'yt-key') {
        YT.setKey(el.value);
      }
    });

    $('view').addEventListener('submit', async (e) => {
      const form = e.target.closest('[data-form]');
      if (!form) return;
      e.preventDefault();
      const q = form.querySelector('input[name="q"]').value.trim();
      if (form.dataset.form === 'spotify') {
        state.search.spotify = q;
        try {
          const r = await SP.search(q);
          state.spItems = (r.tracks && r.tracks.items) || [];
          SP._lastResults = state.spItems;
          const pl = (r.playlists && r.playlists.items) || [];
          if (pl.length) state.spPlaylists = pl;
          setStatus(state.spItems.length + ' resultado(s) no Spotify.');
        } catch (err) { setStatus(err.message, true); }
      } else {
        state.search.youtube = q;
        try {
          state.ytItems = await YT.search(q, state.ytMode);
          setStatus(state.ytItems.length + ' resultado(s) no YouTube' + (state.ytMode === 'music' ? ' Music' : '') + '.');
        } catch (err) { setStatus(err.message, true); }
      }
      render();
    });

    $('view').addEventListener('change', (e) => {
      if (e.target.id === 'file-input') return;
    });

    $('file-input').addEventListener('change', (e) => {
      importFiles(Array.from(e.target.files || []));
      e.target.value = '';
    });

    $('yt-close').addEventListener('click', () => handleAct('yt-close', {}));

    document.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
      e.preventDefault(); togglePlay();
    });

    E.onPlayState = () => syncMediaSession();

    if ('mediaSession' in navigator) {
      const set = (action, handler) => {
        try { navigator.mediaSession.setActionHandler(action, handler); } catch (e) { /* ação não suportada */ }
      };
      set('play', () => togglePlay());
      set('pause', () => togglePlay());
      set('previoustrack', () => prev());
      set('nexttrack', () => next());
      set('seekto', (e) => {
        const { d } = progressInfo();
        if (d && e.seekToPosition != null) seekRatio(e.seekToPosition / d);
      });
      set('seekbackward', (e) => {
        const { t, d } = progressInfo();
        if (d) seekRatio(Math.max(0, (t - (e.seekOffset || 10)) / d));
      });
      set('seekforward', (e) => {
        const { t, d } = progressInfo();
        if (d) seekRatio(Math.min(1, (t + (e.seekOffset || 10)) / d));
      });
    }

    E.onEnded = () => {
      if (state.settings.repeat === 'all') next();
      else if (state.queue.length && state.qi < state.queue.length - 1) next();
    };
  }

  async function boot() {
    bind();
    await loadLibrary();
    try {
      const t = await SP.handleCallback();
      if (t) setStatus('Spotify conectado.');
    } catch (e) { setStatus(e.message, true); }
    E.gains = (JSON.parse(localStorage.getItem('lost.eq') || 'null') || E.gains).slice(0, 10);
    E.setEQEnabled(true);
    render();
    frame();

    if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    if (SP.connected()) {
      SP.devices().then((d) => { state.spDevices = d.devices || []; if (state.tab === 'library') render(); }).catch(() => {});
      setInterval(async () => {
        try { state.spCurrent = await SP.current(); } catch (e) { /* silencioso */ }
      }, 4000);
    }
  }

  boot();
})();
