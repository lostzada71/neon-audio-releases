/* Spotify Web API com OAuth PKCE (sem cliente secreto, funciona em PWA estática). */
(function () {
  'use strict';

  const SCOPES = [
    'user-read-playback-state', 'user-modify-playback-state',
    'user-read-currently-playing', 'playlist-read-private',
    'playlist-read-collaborative', 'user-library-read'
  ].join(' ');

  const TOKEN_KEY = 'lost.spotify.token';
  const ID_KEY = 'lost.spotify.client';
  const AUTH = 'https://accounts.spotify.com/authorize';
  const TOKEN = 'https://accounts.spotify.com/api/token';
  const API = 'https://api.spotify.com/v1';

  const b64url = (bytes) => {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const rand = () => {
    const a = new Uint8Array(32);
    crypto.getRandomValues(a);
    return b64url(a);
  };

  let token = null;

  function load() {
    if (token) return token;
    try { token = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null'); }
    catch (e) { token = null; }
    return token;
  }

  const api = {
    get clientId() { return localStorage.getItem(ID_KEY) || ''; },
    setClientId(id) { localStorage.setItem(ID_KEY, (id || '').trim()); },
    redirectUri() {
      return location.origin + location.pathname;
    },
    connected() {
      const t = load();
      return !!(t && t.access_token);
    },

    async connect() {
      const id = api.clientId;
      if (!id) throw new Error('Informe o Client ID do Spotify em Ajustes.');
      const verifier = rand();
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
      const state = rand();
      sessionStorage.setItem('lost.spotify.verifier', verifier);
      sessionStorage.setItem('lost.spotify.state', state);
      const p = new URLSearchParams({
        client_id: id,
        response_type: 'code',
        redirect_uri: api.redirectUri(),
        scope: SCOPES,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        show_dialog: 'true'
      });
      location.href = AUTH + '?' + p.toString();
    },

    async handleCallback() {
      const params = new URLSearchParams(location.search);
      const code = params.get('code');
      const state = params.get('state');
      if (!code) return null;
      if (state !== sessionStorage.getItem('lost.spotify.state')) {
        throw new Error('Falha de segurança no retorno do Spotify (state).');
      }
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: api.redirectUri(),
        client_id: api.clientId,
        code_verifier: sessionStorage.getItem('lost.spotify.verifier') || ''
      });
      const res = await fetch(TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.access_token) {
        throw new Error(data.error_description || data.error || 'Não foi possível autorizar o Spotify.');
      }
      token = data;
      token.expiresAt = Date.now() + (data.expires_in || 3600) * 1000;
      localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
      history.replaceState({}, '', location.pathname);
      return token;
    },

    disconnect() {
      token = null;
      localStorage.removeItem(TOKEN_KEY);
    },

    async refresh() {
      const t = load();
      if (!t || !t.refresh_token) throw new Error('Sessão Spotify expirada. Conecte novamente.');
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: t.refresh_token,
        client_id: api.clientId
      });
      const res = await fetch(TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.access_token) { api.disconnect(); throw new Error('Sessão Spotify expirada. Conecte novamente.'); }
      token = Object.assign({}, t, data, {
        refresh_token: data.refresh_token || t.refresh_token,
        expiresAt: Date.now() + (data.expires_in || 3600) * 1000
      });
      localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
    },

    async api(path, opts = {}) {
      let t = load();
      if (!t || !t.access_token) throw new Error('Conecte ao Spotify primeiro.');
      if (t.expiresAt && Date.now() > t.expiresAt - 60000) await api.refresh();
      t = load();
      const res = await fetch(API + path, Object.assign({}, opts, {
        headers: Object.assign({
          'Authorization': 'Bearer ' + t.access_token,
          'Content-Type': 'application/json'
        }, opts.headers || {})
      }));
      if (res.status === 204) return null;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error && data.error.message ? data.error.message : ('Erro Spotify ' + res.status);
        const e = new Error(msg);
        e.status = res.status;
        throw e;
      }
      return data;
    },

    search(q) {
      return api.api('/search?q=' + encodeURIComponent(q) + '&type=track,playlist&limit=12&market=BR');
    },
    playlists() {
      return api.api('/me/playlists?limit=20');
    },
    devices() {
      return api.api('/me/player/devices');
    },
    current() {
      return api.api('/me/player');
    },
    queue() {
      return api.api('/me/player/queue');
    },
    transfer(deviceId) {
      return api.api('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [deviceId], play: true }) });
    },
    play(uris, contextUri) {
      const body = contextUri
        ? { context_uri: contextUri, offset: uris && uris[0] ? { uri: uris[0] } : undefined }
        : { uris: uris || [] };
      return api.api('/me/player/play', { method: 'PUT', body: JSON.stringify(body) });
    },
    resume() { return api.api('/me/player/play', { method: 'PUT', body: '{}' }); },
    pause() { return api.api('/me/player/pause', { method: 'PUT', body: '{}' }); },
    next() { return api.api('/me/player/next', { method: 'POST', body: '{}' }); },
    prev() { return api.api('/me/player/previous', { method: 'POST', body: '{}' }); },
    volume(pct) {
      return api.api('/me/player/volume?volume_percent=' + Math.round(pct), { method: 'PUT', body: '{}' });
    },
    shuffle(on) {
      return api.api('/me/player/shuffle?state=' + (on ? 'true' : 'false'), { method: 'PUT', body: '{}' });
    }
  };

  window.LostSpotify = api;
})();
