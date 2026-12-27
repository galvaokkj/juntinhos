'use strict';
if (location.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(location.hostname)) location.replace(location.href.replace('http:', 'https:'));
const $ = id => document.getElementById(id);
const store = {
  get: (k, d = null) => { try { return JSON.parse(localStorage.getItem('jt_' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('jt_' + k, JSON.stringify(v)),
  del: k => localStorage.removeItem('jt_' + k),
};
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
let toastT;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => $('toast').classList.remove('on'), 4000);
}

/* ---------- Sala e convite ---------- */
const cleanCode = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32);
const cleanClient = s => (/^[a-f0-9]{32}$/i.test(String(s || '').trim()) ? String(s).trim() : '');
{
  const h = new URLSearchParams(location.search);
  new URLSearchParams(location.hash.slice(1)).forEach((v, k) => h.set(k, v));
  if (cleanCode(h.get('sala')).length >= 8) store.set('room', cleanCode(h.get('sala')));
  if (cleanClient(h.get('sp'))) store.set('client', cleanClient(h.get('sp')));
  if (h.has('sala')) history.replaceState(null, '', location.pathname);
}
if (!store.get('room')) store.set('room', rnd(14));

$('name').value = store.get('name', '');
$('code').value = store.get('room');
$('clientId').value = store.get('client', '');
const REDIRECT = location.origin + location.pathname.replace(/index\.html$/, '');
$('redir').textContent = REDIRECT;
$('name').oninput = e => store.set('name', e.target.value.trim());
$('code').onchange = e => {
  const c = cleanCode(e.target.value);
  if (c.length < 8) { toast('O código precisa de pelo menos 8 letras ou números'); e.target.value = store.get('room'); return; }
  store.set('room', c); e.target.value = c;
};
$('clientId').onchange = e => {
  const c = cleanClient(e.target.value);
  if (e.target.value.trim() && !c) return toast('Esse Client ID não parece certo. Ele tem 32 caracteres.');
  if (c !== store.get('client', '')) { store.set('client', c); store.del('tok'); }
  spUi();
};
$('invite').onclick = async () => {
  const p = new URLSearchParams({ sala: store.get('room') });
  if (store.get('client')) p.set('sp', store.get('client'));
  const url = REDIRECT + '?' + p;
  try {
    if (navigator.share) await navigator.share({ title: 'Juntinhos', text: 'Entra comigo para ouvir música', url });
    else { await navigator.clipboard.writeText(url); toast('Convite copiado'); }
  } catch (e) { if (e.name !== 'AbortError') prompt('Copie o convite:', url); }
};

/* ---------- Instalar ---------- */
let insEvt;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); insEvt = e; });
addEventListener('appinstalled', () => { $('install').hidden = true; toast('Instalado. Procure o ícone Juntinhos.'); });
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('install').hidden = true;
$('install').onclick = async () => {
  if (insEvt) { insEvt.prompt(); insEvt = null; return; }
  $('insTxt').textContent = IOS
    ? 'No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”. Ao abrir pelo ícone, confira se o código da sala é o mesmo: o seu é ' + store.get('room') + '.'
    : 'Abra o menu do Chrome (três pontinhos) e toque em “Adicionar à tela inicial” ou “Instalar app”. No computador, o botão de instalar fica na barra de endereço.';
  $('insDlg').showModal();
};
$('insOk').onclick = () => $('insDlg').close();

/* ---------- Spotify: login e API ---------- */
const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state playlist-read-private playlist-read-collaborative';
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function spUi() {
  const ok = !!store.get('tok');
  $('spStatus').textContent = ok ? 'Spotify conectado neste celular.' : 'Precisa ser Premium nos dois celulares. Sem Premium, usem o YouTube.';
  $('spLogin').textContent = ok ? 'Desconectar Spotify' : 'Conectar Spotify';
}
$('spLogin').onclick = async () => {
  if (store.get('tok')) { store.del('tok'); return spUi(); }
  const client = store.get('client');
  if (!client) { $('spSetup').open = true; $('clientId').focus(); return toast('Falta configurar o Client ID'); }
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
  const state = rnd(16);
  store.set('pkce', { verifier, state });
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: client, response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: b64(hash), state });
};
async function tokenReq(body) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', body: new URLSearchParams({ client_id: store.get('client'), ...body }) });
  if (!r.ok) { const e = new Error('token ' + r.status); e.status = r.status; throw e; }
  const j = await r.json();
  const old = store.get('tok', {});
  store.set('tok', { access: j.access_token, refresh: j.refresh_token || old.refresh, exp: Date.now() + (j.expires_in - 90) * 1000 });
  return j.access_token;
}
let refreshing;
function spToken() {
  const t = store.get('tok');
  if (!t) return Promise.reject(new Error('sem login'));
  if (t.exp > Date.now()) return Promise.resolve(t.access);
  refreshing ??= tokenReq({ grant_type: 'refresh_token', refresh_token: t.refresh })
    .catch(e => { if (e.status === 400) { store.del('tok'); spUi(); } throw e; })
    .finally(() => { refreshing = null; });
  return refreshing;
}
(async () => {
  const p = new URLSearchParams(location.search);
  if (p.has('code') || p.has('error')) {
    const saved = store.get('pkce');
    history.replaceState(null, '', location.pathname);
    store.del('pkce');
    if (p.has('error') || !saved || saved.state !== p.get('state')) toast('O login do Spotify não foi concluído');
    else {
      try {
        await tokenReq({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: REDIRECT, code_verifier: saved.verifier });
        toast('Spotify conectado');
      } catch { toast('O Spotify recusou o login. Confira o Client ID e a Redirect URI.'); }
    }
  }
  spUi();
})();
async function spApi(path, method = 'GET', body) {
  const r = await fetch('https://api.spotify.com/v1' + path, {
    method, headers: { Authorization: 'Bearer ' + await spToken(), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body) });
  if (!r.ok) {
    const e = new Error('Spotify ' + r.status); e.status = r.status; throw e;
  }
  const txt = await r.text();
  try { return txt ? JSON.parse(txt) : null; } catch { return null; }
}
function spErr(e) {
  if (e.status === 403) toast('O Spotify recusou. Confira se a conta é Premium e se o e-mail está em User Management.');
  else if (e.status === 429) toast('O Spotify pediu para esperar um pouco');
  else if (!store.get('tok')) toast('Conecte o Spotify na tela inicial');
  else toast('O Spotify não respondeu. Tente de novo.');
}

/* ---------- Estado da música (igual nos dois) ---------- */
// Cada lado guarda a posição no próprio relógio; o envio leva a posição do momento.
let S = { rev: 0, cur: null, queue: [], playing: false, pos: 0, at: Date.now() };
const expected = () => S.pos + (S.playing ? Date.now() - S.at : 0);
const txt = (v, n = 160) => String(v ?? '').slice(0, n);
function cleanTrack(t) {
  if (!t || !(t.src === 'yt' ? /^[\w-]{11}$/ : t.src === 'sp' ? /^[A-Za-z0-9]{22}$/ : /$^/).test(t.id)) return null;
  return { src: t.src, id: t.id, qid: txt(t.qid, 20), title: txt(t.title), artist: txt(t.artist),
    img: /^https:\/\//.test(t.img) ? txt(t.img, 400) : '', dur: Math.max(0, Number(t.dur) || 0) };
}
function change(fn) {
  const pos = expected();
  S = { ...S, queue: [...S.queue], pos, at: Date.now() };
  fn(S);
  S.rev++;
  sendState();
  applyState();
}
function sendState() { send({ t: 'state', s: { ...S, pos: expected(), at: 0 } }); }
function takeState(s, force) {
  if (!s || !Number.isFinite(s.rev) || !Number.isFinite(s.pos)) return;
  if (!(s.rev > S.rev || (s.rev === S.rev && role === 'b' && !force))) return;
  S = { rev: s.rev, cur: cleanTrack(s.cur), queue: (Array.isArray(s.queue) ? s.queue : []).slice(0, 200).map(cleanTrack).filter(Boolean),
    playing: !!s.playing, pos: s.pos, at: Date.now() - (s.playing ? rtt / 2 : 0) };
  applyState();
}
function goNext(qid) {
  if (!S.cur || (qid && S.cur.qid !== qid)) return;
  change(s => { s.cur = s.queue.shift() || null; s.pos = 0; s.playing = !!s.cur; });
}
function addTrack(t, quiet) {
  t = cleanTrack({ ...t, qid: rnd(8) });
  if (!t) return;
  const now = !S.cur;
  change(s => { if (now) { s.cur = t; s.pos = 0; s.playing = true; } else s.queue.push(t); });
  if (!quiet) toast(now ? 'Tocando para vocês dois' : 'Entrou na fila');
}

/* ---------- Tocadores ---------- */
let vol = 80, needTap = false;
const yt = {
  p: null, ready: false, id: null, blockedAt: 0,
  init() {
    if (this.boot) return this.boot;
    return this.boot = new Promise(res => {
      window.onYouTubeIframeAPIReady = () => {
        this.p = new YT.Player('yt', {
          width: '100%', height: '100%', playerVars: { playsinline: 1, rel: 0, controls: 0, disablekb: 1, origin: location.origin },
          events: {
            onReady: () => { this.ready = true; res(); },
            onError: e => {
              const c = S.cur;
              console.warn('YouTube erro', e.data);
              if (!c || c.src !== 'yt') return;
              if (this.errId !== c.qid) { this.errId = c.qid; this.errs = 0; }
              // Se já estava tocando, é falha passageira: recarrega no mesmo ponto.
              if (this.playedId === c.qid || e.data === 5) {
                if (++this.errs <= 3) { graceUntil = Date.now() + 5000; setTimeout(() => S.cur?.qid === c.qid && this.load(c), 800 * this.errs); }
                else { needTap = true; toast('O YouTube travou neste celular. Toque para tentar de novo.'); }
                return;
              }
              toast('Esse vídeo não pode tocar fora do YouTube'); goNext(c.qid);
            },
            onStateChange: e => { if (e.data === 1) this.playedId = this.id; },
          } });
      };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { this.boot = null; toast('Não consegui abrir o YouTube'); };
      document.head.append(s);
    });
  },
  async load(t, ms) {
    this.id = t.qid;
    await this.init();
    if (this.id !== t.qid || S.cur?.qid !== t.qid) return;
    ms = expected();
    const a = { videoId: t.id, startSeconds: ms / 1000 };
    S.playing ? this.p.loadVideoById(a) : this.p.cueVideoById(a);
    this.setVol(vol);
  },
  stop() { this.id = null; if (this.ready) this.p.stopVideo(); },
  play() { this.ready && this.p.playVideo(); },
  pause() { this.ready && this.p.pauseVideo(); },
  seek(ms) { this.ready && this.p.seekTo(ms / 1000, true); },
  setVol(v) { this.ready && this.p.setVolume(Math.round(v)); },
  hush(on) { this.ready && (on ? this.p.mute() : this.p.unMute()); },
  async status() {
    if (!this.ready || !this.p.getPlayerState) return null;
    const st = this.p.getPlayerState();
    return { playing: st === 1, busy: st === 3, ended: st === 0, pos: this.p.getCurrentTime() * 1000, dur: this.p.getDuration() * 1000,
      title: this.p.getVideoData?.()?.title };
  },
};
const sp = {
  p: null, dev: null, id: null,
  init() {
    if (this.boot) return this.boot;
    if (!store.get('tok')) return Promise.reject(new Error('sem login'));
    return this.boot = new Promise((res, rej) => {
      const fail = m => { this.boot = null; this.dev = null; toast(m); rej(new Error(m)); };
      window.onSpotifyWebPlaybackSDKReady = () => {
        const p = this.p = new Spotify.Player({ name: 'Juntinhos', volume: vol / 100, getOAuthToken: cb => spToken().then(cb, () => {}) });
        p.addListener('ready', ({ device_id }) => { this.dev = device_id; res(); });
        p.addListener('not_ready', () => { this.dev = null; });
        p.addListener('autoplay_failed', () => { needTap = true; });
        p.addListener('initialization_error', () => fail('Este navegador não toca Spotify. Use o Chrome ou o Safari.'));
        p.addListener('authentication_error', () => fail('Conecte o Spotify de novo na tela inicial'));
        p.addListener('account_error', () => fail('Esta conta do Spotify não é Premium'));
        p.activateElement?.().catch(() => {});
        p.connect();
      };
      if (window.Spotify) return window.onSpotifyWebPlaybackSDKReady();
      const s = document.createElement('script');
      s.src = 'https://sdk.scdn.co/spotify-player.js';
      s.onerror = () => fail('Não consegui abrir o Spotify');
      document.head.append(s);
    });
  },
  async load(t) {
    this.id = t.qid; this.loaded = null;
    try {
      await this.init();
      if (this.id !== t.qid || S.cur?.qid !== t.qid) return;
      if (!S.playing) return; // carrega quando der play
      await this.start(t);
    } catch (e) { if (e.status) spErr(e); }
  },
  async start(t) {
    if (this.starting) return;
    this.starting = true;
    try {
      await spApi('/me/player/play?device_id=' + encodeURIComponent(this.dev), 'PUT', { uris: ['spotify:track:' + t.id], position_ms: Math.max(0, Math.round(expected())) });
      this.loaded = t.qid;
    } finally { this.starting = false; }
  },
  stop() { this.id = this.loaded = null; this.p?.pause().catch(() => {}); },
  play() {
    if (this.dev && S.cur && this.loaded !== S.cur.qid) return this.start(S.cur).catch(spErr);
    this.p?.resume().catch(() => {});
  },
  pause() { this.p?.pause().catch(() => {}); },
  seek(ms) { this.p?.seek(Math.max(0, Math.round(ms))).catch(() => {}); },
  setVol(v) { this.p?.setVolume(clamp(v / 100, 0, 1)).catch(() => {}); },
  hush(on) { if (this.p && S.playing) on ? this.pause() : (this.seek(expected()), this.play()); },
  async status() {
    if (!this.p || !this.dev) return null;
    if (this.starting) return { busy: true };
    const s = await this.p.getCurrentState();
    if (!s) return { playing: false, pos: 0, dur: 0 };
    return { playing: !s.paused, busy: s.loading, pos: s.position, dur: s.duration };
  },
};
const players = { yt, sp };
let active = null, activeQid = null, wasPlaying = null, graceUntil = 0, lead = 0, seekedAt = 0;

function applyState() {
  const c = S.cur;
  if ((c?.qid ?? null) !== activeQid) {
    const np = c ? players[c.src] : null;
    if (active && active !== np) active.stop();
    if (!c && active) active.stop();
    active = np; activeQid = c?.qid ?? null; needTap = false; wasPlaying = S.playing; tunes = 0; endedAt = 0; fails = 0; lastSent = -1;
    graceUntil = Date.now() + 3500;
    if (np) np.load(c);
  } else if (active) {
    if (S.playing !== wasPlaying) {
      wasPlaying = S.playing;
      graceUntil = Date.now() + 1500;
      if (S.playing) { active.seek(expected()); if (!(IOS && hushed && active === sp)) active.play(); } else active.pause();
    }
    tick(true);
  }
  render();
}

// Mantém os dois celulares no mesmo ponto da música.
let ticking = false;
async function tick(now) {
  if (ticking || !active || !S.cur) return;
  ticking = true;
  const p = active, cur = S.cur;
  try {
    const st = await p.status();
    if (!st || p !== active || cur !== S.cur) return;
    if (st.dur > 0 && !cur.dur) cur.dur = st.dur;
    if (st.title && (!cur.title || cur.title === 'Vídeo do YouTube')) { cur.title = txt(st.title); render(); }
    const exp = expected();
    if (S.playing && ((cur.dur && exp > cur.dur + 300) || (st.ended && exp > 5000))) {
      endedAt ||= Date.now();
      if (role !== 'b' || !link || Date.now() - endedAt > 3000) { endedAt = 0; goNext(cur.qid); }
      return;
    }
    endedAt = 0;
    if (Date.now() < graceUntil && !now) return;
    if (st.busy) return;
    if (!S.playing) { if (st.playing) p.pause(); return; }
    if (IOS && hushed && p === sp) return;
    if (!st.playing) {
      if (cur.dur && exp > cur.dur - 2500) return;
      fails = (fails || 0) + 1;
      if (fails > 2) needTap = true;
      p.play();
      return;
    }
    fails = 0; needTap = false;
    const diff = exp - st.pos;
    if ((Math.abs(diff) > 900 || (Math.abs(diff) > 200 && tunes < 4)) && Date.now() - seekedAt > 4000) {
      // Se o salto anterior caiu um pouco atrasado, o próximo já compensa.
      if (Date.now() - seekedAt < 9000 && Math.abs(diff) < 3000) lead = clamp(lead + diff, -1000, 2500);
      seekedAt = Date.now(); tunes++;
      p.seek(exp + lead);
    }
  } catch { /* tenta no próximo ciclo */ } finally { ticking = false; $('unlock').hidden = !needTap; }
}
let endedAt = 0, fails = 0, tunes = 0;

/* ---------- Voz: detectar fala e abaixar a música ---------- */
const cfg = store.get('cfg', { max: 85, duck: 15, sens: 6 });
let stream, ac, analyser, buf, floor = -60, meTalk = false, youTalk = false, hot = 0, lastVoice = 0, muted = false, hushed = false, lvl = 0, lastSent = -1;
function setupVoice() {
  const src = ac.createMediaStreamSource(stream);
  const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300;
  const hp2 = ac.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 300; // vento e motor são graves
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3600;
  analyser = ac.createAnalyser(); analyser.fftSize = 1024;
  buf = new Float32Array(1024);
  src.connect(hp).connect(hp2).connect(lp).connect(analyser);
}
function listen() {
  if (!analyser) return;
  if (ac.state !== 'running') ac.resume().catch(() => {});
  analyser.getFloatTimeDomainData(buf);
  let e = 0;
  for (const v of buf) e += v * v;
  const db = clamp(10 * Math.log10(e / buf.length + 1e-10), -90, 0);
  // O piso acompanha o barulho do ambiente: desce rápido e sobe bem devagar.
  floor = db < floor ? floor + (db - floor) * 0.2 : floor + Math.min(db - floor, 0.06);
  floor = clamp(floor, -80, -20);
  const margin = 24 - cfg.sens * 1.8, min = -38 - cfg.sens * 2.2;
  const over = !muted && db > floor + margin && db > min;
  lvl = clamp((db + 75) / 60, 0, 1);
  hot = over ? hot + 1 : Math.max(0, hot - 1);
  if (hot > 5) hot = 5;
  const t = Date.now();
  if (over && hot >= 3) lastVoice = t;
  const talk = t - lastVoice < 900 && !muted;
  if (talk !== meTalk) { meTalk = talk; send({ t: 'talk', v: talk }); }
}
function duck() {
  const talk = meTalk || (youTalk && !!link);
  const target = talk ? Math.min(cfg.duck, cfg.max) : cfg.max;
  vol += (target - vol) * (talk ? 0.4 : 0.09);
  if (Math.abs(target - vol) < 0.6) vol = target;
  if (active && !IOS && Math.round(vol) !== lastSent) { lastSent = Math.round(vol); active.setVol(vol); }
  if (IOS && talk !== hushed) { hushed = talk; if (active) { active.hush(talk); graceUntil = Date.now() + 1000; } }
  $('orbMe').classList.toggle('talk', meTalk);
  $('orbYou').classList.toggle('talk', youTalk && !!link);
  const msg = talk ? 'Música baixinha para vocês conversarem' : 'Música no volume normal';
  if ($('duckTxt').textContent !== msg) $('duckTxt').textContent = msg;
  if ($('dlg').open) { $('lvl').style.transform = `scaleX(${lvl})`; $('lvl').classList.toggle('on', meTalk); }
}

/* ---------- Chamada ---------- */
let peer, role = null, link = null, call = null, rtt = 120, lastPong = 0, inRoom = false, partner = '', retryT, busyTries = 0;
const voice = new Audio(); voice.autoplay = true;
// Voz em 64 kbps (o padrão fica perto de 32) e com correção de falhas da rede.
const hifi = sdp => {
  const id = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1];
  return id ? sdp.replace(new RegExp('(a=fmtp:' + id + ' )[^\\r\\n]*'), '$1minptime=10;useinbandfec=1;usedtx=0;maxplaybackrate=48000;maxaveragebitrate=64000') : sdp;
};
const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }, ...(window.RELAY || [])] };
let unavailableAt = 0, netFails = 0;
const pid = r => 'juntinhos-' + store.get('room') + '-' + r;
function send(m) { if (link?.open) try { link.send(m); } catch { /* reconecta sozinho */ } }
function status(m) { $('conn').textContent = m; }

function claim(r) {
  if (!inRoom) return;
  clearTimeout(retryT);
  role = r;
  const p = peer = new Peer(pid(r), { config: ICE });
  p.on('open', () => {
    busyTries = 0;
    status('Esperando a outra pessoa entrar…');
    if (r === 'b') dial();
  });
  p.on('connection', c => { if (c.peer === pid('b') && r === 'a') useLink(c); else c.close(); });
  p.on('call', c => { if (c.peer === pid('b') && r === 'a') { c.answer(stream, { sdpTransform: hifi }); useCall(c); } else c.close(); });
  p.on('disconnected', () => {
    if (p !== peer || p.destroyed || !inRoom) return;
    setTimeout(() => { if (p === peer && p.disconnected && !p.destroyed) p.reconnect(); }, 2000);
  });
  p.on('error', e => {
    if (p !== peer || !inRoom) return;
    if (e.type === 'unavailable-id') {
      p.destroy();
      if (r === 'b' && ++busyTries > 3) status('A sala está ocupada. Feche o app em outras abas. Tentando de novo…');
      return again(r === 'a' ? 'b' : 'a', r === 'a' ? 0 : 3000);
    }
    if (e.type === 'peer-unavailable') { unavailableAt = Date.now(); if (!link) status('Esperando a outra pessoa entrar…'); redial(); return; }
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type) && !link) {
      status('Sem conexão. Tentando de novo…');
      p.destroy(); again('a', 3000);
    }
  });
}
function again(r, ms) { clearTimeout(retryT); retryT = setTimeout(() => claim(r), ms); }
let dialT;
function redial() { clearTimeout(dialT); if (inRoom && role === 'b') dialT = setTimeout(dial, 3000); }
function dial() {
  if (!inRoom || role !== 'b' || link || !peer || peer.destroyed) return;
  if (peer.disconnected) return redial();
  const c = peer.connect(pid('a'), { reliable: true, serialization: 'binary' });
  if (!c) return redial();
  useLink(c);
  const t0 = Date.now();
  setTimeout(() => { if (!c.open && link !== c && unavailableAt < t0) { noRoute(c); c.close(); redial(); } }, 15000);
}
function noRoute(c) {
  if (c.counted || link || !inRoom || Date.now() - unavailableAt < 2000) return;
  c.counted = true;
  if (++netFails >= 2) status('Vocês se acharam, mas as redes não se ligaram. Tente trocar de 4G para Wi-Fi em um dos celulares.');
}
function useLink(c) {
  c.on('open', () => {
    c.counted = true; netFails = 0;
    if (link && link !== c) { const o = link; link = null; o.close(); }
    link = c; lastPong = Date.now();
    clearTimeout(dialT);
    send({ t: 'hello', name: store.get('name') || 'Meu amor', s: { ...S, pos: expected(), at: 0 }, talk: meTalk });
    if (role === 'b') useCall(peer.call(pid('a'), stream, { sdpTransform: hifi }));
    online(true);
  });
  c.on('data', m => link === c && onMsg(m));
  const end = () => { noRoute(c); drop(c); };
  c.on('close', end); c.on('error', end);
}
function useCall(c) {
  if (!c) return;
  if (call && call !== c) call.close();
  call = c;
  c.on('stream', s => {
    for (const snd of c.peerConnection?.getSenders() || []) {
      if (snd.track?.kind !== 'audio') continue;
      const p = snd.getParameters();
      if (p.encodings?.[0]) { p.encodings[0].maxBitrate = 64000; p.encodings[0].priority = p.encodings[0].networkPriority = 'high'; snd.setParameters(p).catch(() => {}); }
    }
    if (voice.srcObject !== s) { voice.srcObject = s; voice.play().catch(() => { needTap = true; $('unlock').hidden = false; }); } });
}
function drop(c) {
  if (link !== c) { if (!link) redial(); return; }
  link = null; youTalk = false;
  try { c.close(); call?.close(); } catch { /* já fechou */ }
  call = null; voice.srcObject = null;
  if (inRoom) { online(false); redial(); }
}
function online(on) {
  $('orbs').classList.toggle('on', on);
  status(on ? 'Vocês estão conectados' : 'A outra pessoa saiu. Esperando voltar…');
  if (!on) $('nYou').textContent = partner || '?';
}
function onMsg(m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'hello') { partner = txt(m.name, 20); $('nYou').textContent = partner; youTalk = !!m.talk; takeState(m.s); }
  else if (m.t === 'state') takeState(m.s);
  else if (m.t === 'talk') youTalk = !!m.v;
  else if (m.t === 'ping') send({ t: 'pong', at: m.at });
  else if (m.t === 'pong') { lastPong = Date.now(); const r = lastPong - m.at; if (r >= 0 && r < 5000) rtt = rtt * 0.7 + r * 0.3; }
}
function heartbeat() {
  if (!link) return;
  if (Date.now() - lastPong > 10000) return drop(link);
  send({ t: 'ping', at: Date.now() });
}

/* ---------- Tela da sala ---------- */
const mmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
let dragging = false;
function progress() {
  const d = S.cur?.dur || 0, e = d ? Math.min(expected(), d) : expected();
  if (!dragging) { $('seek').value = d ? e / d * 1000 : 0; $('tPos').textContent = mmss(S.cur ? e : 0); }
  $('tDur').textContent = mmss(d);
  $('seek').disabled = !d;
}
function item(t, label, fn) {
  const li = document.createElement('li'); li.className = 'it';
  if (t.img) { const i = new Image(); i.src = t.img; i.alt = ''; li.append(i); }
  const d = document.createElement('div'), a = document.createElement('strong'), b = document.createElement('span');
  a.textContent = t.title || 'Vídeo do YouTube'; b.textContent = t.artist || ''; d.append(a, b);
  const bt = document.createElement('button'); bt.type = 'button'; bt.textContent = label;
  bt.setAttribute('aria-label', label + ': ' + a.textContent); bt.onclick = () => fn(bt);
  li.append(d, bt);
  return li;
}
function render() {
  const c = S.cur;
  $('title').textContent = c ? c.title || 'Vídeo do YouTube' : 'Nenhuma música ainda';
  $('artist').textContent = c ? c.artist : 'Escolha uma aqui embaixo';
  $('cover').hidden = !c?.img || c.src === 'yt';
  if (c?.img && $('cover').src !== c.img) $('cover').src = c.img;
  $('ytBox').hidden = c?.src !== 'yt';
  $('playIco').setAttribute('d', S.playing ? 'M6 4h4.500v16H6zM13.500 4H18v16h-4.500z' : 'M7 4l14 8-14 8z');
  $('play').setAttribute('aria-label', S.playing ? 'Pausar' : 'Tocar');
  for (const b of ['play', 'next', 'restart']) $(b).disabled = !c;
  const warn = c?.src === 'sp' && !store.get('tok') ? 'Esta música é do Spotify, e este celular ainda não conectou. Saia, toque em Conectar Spotify e entre de novo.' : '';
  $('srcWarn').textContent = warn; $('srcWarn').hidden = !warn;
  $('queueH').hidden = !S.queue.length;
  $('queue').replaceChildren(...S.queue.map(t => item(t, 'Tirar', () => change(s => { s.queue = s.queue.filter(x => x.qid !== t.qid); }))));
  progress();
}
$('play').onclick = () => S.cur && change(s => { s.playing = !s.playing; });
$('next').onclick = () => goNext();
const jump = ms => { tunes = 0; change(s => { s.pos = ms; }); if (S.cur) { active?.seek(ms); seekedAt = Date.now(); } };
$('restart').onclick = () => S.cur && jump(0);
$('seek').oninput = e => { dragging = true; $('tPos').textContent = mmss(e.target.value / 1000 * (S.cur?.dur || 0)); };
$('seek').onchange = e => { dragging = false; if (S.cur?.dur) jump(e.target.value / 1000 * S.cur.dur); };
$('unlock').onclick = () => {
  needTap = false; fails = 0; $('unlock').hidden = true;
  voice.play().catch(() => {});
  sp.p?.activateElement?.().catch(() => {});
  if (active === yt && yt.errs > 3) { yt.errs = 0; yt.load(S.cur); } else if (S.playing) active?.play();
};

/* ---------- Escolher música ---------- */
let source = store.get('tok') ? store.get('src', 'sp') : 'yt';
function setSource(s) {
  source = s; store.set('src', s);
  document.querySelectorAll('[data-src]').forEach(b => b.setAttribute('aria-pressed', b.dataset.src === s));
  $('q').value = ''; $('results').replaceChildren();
  $('q').placeholder = s === 'sp' ? 'Nome da música ou artista' : 'Link de vídeo ou playlist';
  $('addBtn').textContent = s === 'sp' ? 'Buscar' : 'Adicionar';
  $('lists').hidden = s !== 'sp';
  if (s === 'yt') showRecent();
}
document.querySelectorAll('[data-src]').forEach(b => { b.onclick = () => setSource(b.dataset.src); });
const fromSp = t => t && t.type !== 'episode' && t.id && { src: 'sp', id: t.id, title: t.name, artist: (t.artists || []).map(a => a.name).join(', '), img: t.album?.images?.at(-2)?.url || t.album?.images?.[0]?.url || '', dur: t.duration_ms };
const ytId = s => s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/)?.[1] || (/^[\w-]{11}$/.test(s) ? s : null);

const ytList = s => s.match(/[?&]list=([\w-]{10,64})/)?.[1] || null;
async function ytInfo(id) {
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
    if (r.ok) return await r.json();
  } catch { /* o título vem do tocador */ }
  return {};
}
const ytTrack = (id, info = {}) => ({ src: 'yt', id, title: info.title || 'Vídeo do YouTube', artist: info.author_name || '', img: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` });

// Um tocador escondido abre a playlist só para dizer quais vídeos ela tem.
async function readList(list) {
  await yt.init();
  const el = document.createElement('div');
  $('listBox').replaceChildren(el);
  return new Promise(res => {
    let p, poll;
    const done = ids => { clearInterval(poll); clearTimeout(t); try { p.destroy(); } catch { /* já saiu */ } $('listBox').replaceChildren(); res(ids); };
    const t = setTimeout(() => done([]), 12000);
    p = new YT.Player(el, { width: 200, height: 200, playerVars: { origin: location.origin }, events: { onReady: () => {
      p.cuePlaylist({ listType: 'playlist', list, index: 0 });
      poll = setInterval(() => { const l = p.getPlaylist?.(); if (l?.length) done(l.filter(x => /^[\w-]{11}$/.test(x))); }, 300);
    } } });
  });
}
async function saveRecent(id) {
  let title = 'Playlist do YouTube';
  try { const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/playlist?list=' + id)); if (r.ok) title = txt((await r.json()).title) || title; } catch { /* fica o nome padrão */ }
  store.set('lists', [{ id, title }, ...store.get('lists', []).filter(l => l.id !== id)].slice(0, 8));
  if (source === 'yt') showRecent();
}
function showRecent() {
  $('results').replaceChildren(...store.get('lists', []).map(l => item({ title: l.title, artist: 'Playlist recente' }, 'Tocar', async b => {
    b.disabled = true;
    try { if (!await addList(l.id)) toast('Não consegui abrir essa playlist'); } finally { b.disabled = false; }
  })));
}
async function addList(list, first) {
  toast('Abrindo a playlist…');
  let ids = await readList(list);
  if (!ids.length) return false;
  const i = ids.indexOf(first);
  if (i > 0) ids = [...ids.slice(i), ...ids.slice(0, i)];
  const ts = ids.slice(0, 200 - S.queue.length).map(id => cleanTrack({ ...ytTrack(id), qid: rnd(8) }));
  if (!ts.length) { toast('A fila já está cheia'); return true; }
  change(s => { s.queue.push(...ts); if (!s.cur) { s.cur = s.queue.shift(); s.pos = 0; s.playing = true; } });
  toast(ts.length + (ts.length === 1 ? ' música na fila' : ' músicas na fila'));
  saveRecent(list);
  // Os nomes chegam depois, em blocos, sem travar a música.
  (async () => {
    for (let n = 0; n < ts.length; n += 10) {
      const part = ts.slice(n, n + 10), inf = await Promise.all(part.map(t => ytInfo(t.id)));
      const names = new Map(part.map((t, k) => [t.qid, inf[k]]));
      const name = t => { const f = t && names.get(t.qid); return f?.title ? { ...t, title: txt(f.title), artist: txt(f.author_name) } : t; };
      if (inRoom) change(s => { s.cur = name(s.cur); s.queue = s.queue.map(name); });
    }
  })();
  return true;
}

$('addForm').onsubmit = async e => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  const yid = /youtu/.test(q) || source === 'yt' ? ytId(q) : null;
  const lid = /youtu/.test(q) ? ytList(q) : null;
  $('addBtn').disabled = true;
  try {
    if (lid && await addList(lid, yid)) $('q').value = '';
    else if (yid) {
      addTrack(ytTrack(yid, await ytInfo(yid)));
      $('q').value = '';
    } else if (lid) toast('Não consegui abrir essa playlist. Confira se ela é pública ou não listada.');
    else if (source === 'yt') toast('Cole o link de um vídeo ou playlist do YouTube');
    else {
      const link = q.match(/track[/:]([A-Za-z0-9]{22})/)?.[1];
      if (link) { addTrack(fromSp(await spApi('/tracks/' + link))); $('q').value = ''; }
      else {
        const r = await spApi('/search?' + new URLSearchParams({ q, type: 'track', limit: 10 }));
        const l = r.tracks.items.map(fromSp).filter(Boolean);
        $('results').replaceChildren(...l.map(t => item(t, 'Adicionar', () => addTrack(t))));
        if (!l.length) toast('Nada encontrado');
      }
    }
  } catch (err) { spErr(err); } finally { $('addBtn').disabled = false; }
};
$('lists').onclick = async () => {
  try {
    const r = await spApi('/me/playlists?limit=50');
    const l = r.items.filter(Boolean);
    if (!l.length) return toast('Você não tem playlists');
    $('results').replaceChildren(...l.map(p => item({ title: p.name, artist: 'Playlist', img: p.images?.[0]?.url }, 'Pôr na fila', async b => {
      b.disabled = true;
      try {
        const d = await spApi(`/playlists/${encodeURIComponent(p.id)}/items?limit=50`);
        const ts = d.items.map(x => fromSp(x.item || x.track)).filter(Boolean).map(t => cleanTrack({ ...t, qid: rnd(8) })).filter(Boolean);
        if (!ts.length) return toast('Não achei músicas nessa playlist');
        change(s => { s.queue.push(...ts); s.queue = s.queue.slice(0, 200); if (!s.cur) { s.cur = s.queue.shift(); s.pos = 0; s.playing = true; } });
        toast(ts.length + ' músicas na fila');
      } catch (e) { e.status === 403 || e.status === 404 ? toast('O Spotify só libera playlists criadas por você') : spErr(e); } finally { b.disabled = false; }
    })));
  } catch (e) { spErr(e); }
};

/* ---------- Entrar, sair, ajustes ---------- */
let timers = [], wake;
async function keepAwake() { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* sem suporte */ } }
document.addEventListener('visibilitychange', () => {
  if (!inRoom || document.hidden) return;
  keepAwake(); ac?.resume().catch(() => {}); tick(true);
});
$('enter').onclick = async () => {
  if (!$('name').value.trim()) { $('name').focus(); return toast('Escreva seu nome primeiro'); }
  if (!navigator.mediaDevices) return toast('O microfone só funciona em um endereço https');
  $('enter').disabled = true;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  ac.resume().catch(() => {});
  voice.play().catch(() => {});
  if (store.get('tok')) sp.init().catch(() => {});
  yt.init();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: { ideal: 48000 } } });
  } catch {
    $('enter').disabled = false; ac.close(); ac = null;
    return toast('Preciso do microfone. Libere nas permissões do navegador.');
  }
  inRoom = true;
  setupVoice();
  $('home').hidden = true; $('room').hidden = false;
  $('nMe').textContent = store.get('name');
  scrollTo(0, 0);
  setSource(source); render(); keepAwake();
  timers = [setInterval(listen, 40), setInterval(duck, 50), setInterval(tick, 1000), setInterval(progress, 500), setInterval(heartbeat, 2000)];
  claim('a');
  if (IOS && !store.get('iosTip')) { store.set('iosTip', 1); toast('No iPhone a música para enquanto vocês falam, porque a Apple não deixa mudar o volume.'); }
};
$('leave').onclick = () => {
  inRoom = false;
  try { link?.close(); peer?.destroy(); active?.stop(); sp.p?.disconnect(); } catch { /* saindo */ }
  stream.getTracks().forEach(t => t.stop());
  location.reload();
};
addEventListener('pagehide', () => { try { peer?.destroy(); } catch { /* saindo */ } });
$('mic').onclick = () => {
  muted = !muted;
  stream.getAudioTracks().forEach(t => { t.enabled = !muted; });
  $('mic').textContent = muted ? 'Ativar mic' : 'Silenciar';
  $('mic').setAttribute('aria-pressed', muted);
};
/* Modo bolso: tela preta e travada, mas o app segue aberto por baixo. */
let darkT, holdT;
function darkHint() { $('dark').classList.add('show'); clearTimeout(darkT); darkT = setTimeout(() => $('dark').classList.remove('show'), 4000); }
$('pocket').onclick = () => {
  $('dark').hidden = false; darkHint(); keepAwake();
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
};
$('dark').onpointerdown = e => {
  e.preventDefault(); darkHint(); clearTimeout(holdT);
  holdT = setTimeout(() => { $('dark').hidden = true; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }, 2000);
};
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('dark').addEventListener(ev, () => clearTimeout(holdT));
$('dark').oncontextmenu = e => e.preventDefault();
$('cfg').onclick = () => $('dlg').showModal();
$('dlgOk').onclick = () => $('dlg').close();
for (const [id, k, out, u] of [['vMax', 'max', 'oMax', '%'], ['vDuck', 'duck', 'oDuck', '%'], ['vSens', 'sens', 'oSens', '']]) {
  $(id).value = cfg[k]; $(out).textContent = cfg[k] + u;
  $(id).oninput = e => { cfg[k] = +e.target.value; $(out).textContent = cfg[k] + u; store.set('cfg', cfg); };
}
