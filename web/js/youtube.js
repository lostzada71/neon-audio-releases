/* YouTube e YouTube Music: busca oficial (Data API v3) + player IFrame oficial. */
(function () {
  'use strict';
  const KEY = 'lost.youtube.key';
  let player = null;
  let readyPromise = null;
  let stateHandler = null;

  function loadAPI() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (readyPromise) return readyPromise;
    readyPromise = new Promise((resolve) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        if (typeof previous === 'function') previous();
        resolve(window.YT);
      };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { readyPromise = null; resolve(null); };
      document.head.appendChild(s);
    });
    return readyPromise;
  }

  const api = {
    get key() { return localStorage.getItem(KEY) || ''; },
    setKey(k) { localStorage.setItem(KEY, (k || '').trim()); },

    parseId(input) {
      if (!input) return null;
      const s = input.trim();
      if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
      let m = s.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|music\.youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/);
      if (!m) m = s.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
      return m ? m[1] : null;
    },

    async search(query, mode) {
      const key = api.key;
      if (!key) throw new Error('Informe sua YouTube Data API Key em Ajustes.');
      const p = new URLSearchParams({
        part: 'snippet', type: 'video', maxResults: '14',
        q: query, key, regionCode: 'BR'
      });
      if (mode === 'music') p.set('videoCategoryId', '10');
      const res = await fetch('https://www.googleapis.com/youtube/v3/search?' + p.toString());
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error && data.error.message ? data.error.message : 'Erro YouTube ' + res.status);
      }
      return (data.items || []).filter((it) => it.id && it.id.videoId).map((it) => ({
        id: it.id.videoId,
        title: it.snippet.title,
        artist: it.snippet.channelTitle,
        thumb: (it.snippet.thumbnails && (it.snippet.thumbnails.medium || it.snippet.thumbnails.default) || {}).url || ''
      }));
    },

    async mount(hostId, onState) {
      stateHandler = onState || null;
      const YT = await loadAPI();
      if (!YT) throw new Error('Não foi possível carregar o player do YouTube.');
      if (player) return player;
      player = new YT.Player(hostId, {
        playerVars: { playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onStateChange: (e) => { if (stateHandler) stateHandler(e.data, player); }
        }
      });
      return player;
    },

    async loadVideo(videoId) {
      if (!player) throw new Error('Player do YouTube não foi iniciado.');
      player.loadVideoById(videoId);
    },
    async play() { if (player) player.playVideo(); },
    pause() { if (player) player.pauseVideo(); },
    seek(t) { if (player) player.seekTo(t, true); },
    toggle() {
      if (!player) return;
      if (player.getPlayerState && player.getPlayerState() === 1) player.pauseVideo();
      else player.playVideo();
    },
    time() {
      if (!player || !player.getCurrentTime) return 0;
      return player.getCurrentTime() || 0;
    },
    duration() {
      if (!player || !player.getDuration) return 0;
      return player.getDuration() || 0;
    },
    volume(pct) { if (player && player.setVolume) player.setVolume(Math.round(pct)); },
    destroy() { if (player) { try { player.destroy(); } catch (e) {} player = null; } }
  };

  window.LostYouTube = api;
})();
