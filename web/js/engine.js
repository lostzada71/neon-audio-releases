/* Motor de áudio web: Web Audio API com 10 bandas, medidores e RTA. */
(function () {
  'use strict';

  const BAND_FREQ = [60, 120, 300, 600, 1200, 2500, 6000, 12000, 14000, 16000];
  const RTA_BANDS = 31;
  const HISTORY = 56;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  class Engine {
    constructor() {
      this.ctx = null;
      this.media = null;
      this.volume = 0.8;
      this.muted = false;
      this.eqEnabled = true;
      this.gains = new Array(10).fill(0);
      this.preamp = 0;
      this.lastTick = 0;
      this.analysis = {
        left: 0, right: 0, peakLeft: 0, peakRight: 0,
        rta: new Array(RTA_BANDS).fill(0),
        rtaPeaks: new Array(RTA_BANDS).fill(0),
        spectrogram: [], waveform: new Array(64).fill(0),
        peakDb: -90, rmsDb: -90, dominantHz: 0, active: false, clip: false
      };
      this.onTick = null;
      this.onEnded = null;
      this.onTime = null;
      this.onPlayState = null;
    }

    ensure() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = this.ctx = new AC();

      this.media = new Audio();
      this.media.preload = 'metadata';
      // Necessário para que áudio de outro servidor (com CORS) possa entrar
      // no grafo do Web Audio — sem isso o nó de áudio fica mudo.
      this.media.crossOrigin = 'anonymous';
      this.source = ctx.createMediaElementSource(this.media);

      this.preampGain = ctx.createGain();
      this.preampGain.gain.value = this.preamp;

      this.filters = BAND_FREQ.map((freq) => {
        const f = ctx.createBiquadFilter();
        f.type = 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.4;
        f.gain.value = 0;
        return f;
      });

      this.master = ctx.createGain();
      this.master.gain.value = this.volume;

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.72;

      this.splitter = ctx.createChannelSplitter(2);
      this.anL = ctx.createAnalyser();
      this.anR = ctx.createAnalyser();
      this.anL.fftSize = this.anR.fftSize = 1024;

      let node = this.source;
      node.connect(this.preampGain);
      node = this.preampGain;
      this.filters.forEach((f) => { node.connect(f); node = f; });
      node.connect(this.master);
      this.master.connect(ctx.destination);
      this.master.connect(this.analyser);
      this.master.connect(this.splitter);
      this.splitter.connect(this.anL, 0);
      this.splitter.connect(this.anR, 1);

      this.freqData = new Float32Array(this.analyser.frequencyBinCount);
      this.timeData = new Float32Array(this.analyser.fftSize);
      this.timeL = new Float32Array(this.anL.fftSize);
      this.timeR = new Float32Array(this.anR.fftSize);

      this.media.addEventListener('ended', () => this.onEnded && this.onEnded());
      this.media.addEventListener('timeupdate', () => this.onTime && this.onTime());
      this.media.addEventListener('loadedmetadata', () => this.onTime && this.onTime());
      this.media.addEventListener('play', () => this.onPlayState && this.onPlayState(true));
      this.media.addEventListener('pause', () => this.onPlayState && this.onPlayState(false));
      this.media.addEventListener('error', () => {
        if (this.onPlayState) this.onPlayState(false, 'erro');
      });

      this.applyEQ();
      this.applyVolume();
      requestAnimationFrame(() => this.loop());
    }

    get playing() { return !!this.media && !this.media.paused; }
    get currentTime() { return this.media ? this.media.currentTime : 0; }
    get duration() { return this.media && isFinite(this.media.duration) ? this.media.duration : 0; }

    applyVolume() {
      if (!this.master) return;
      const target = this.muted ? 0 : this.volume;
      this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
    }

    setVolume(v) { this.volume = clamp(v, 0, 1); this.applyVolume(); }
    setMuted(v) { this.muted = !!v; this.applyVolume(); }

    applyEQ() {
      if (!this.filters) return;
      this.filters.forEach((f, i) => {
        f.gain.setTargetAtTime(this.eqEnabled ? this.gains[i] : 0, this.ctx.currentTime, 0.02);
      });
      this.preampGain.gain.setTargetAtTime(this.preamp, this.ctx.currentTime, 0.02);
    }

    setBand(i, gain) {
      if (i < 0 || i >= 10) return;
      this.gains[i] = clamp(gain, -12, 12);
      this.applyEQ();
    }
    setPreamp(gain) { this.preamp = clamp(gain, -12, 12); this.applyEQ(); }
    setEQEnabled(v) { this.eqEnabled = !!v; this.applyEQ(); }

    load(url) {
      this.ensure();
      this.media.pause();
      this.media.src = url;
      this.media.load();
    }

    async play() {
      this.ensure();
      try { await this.media.play(); return true; }
      catch (e) { return false; }
    }

    async playUrl(url) {
      if (!this.media || this.media.src !== url) this.load(url);
      return this.play();
    }

    pause() { if (this.media) this.media.pause(); }
    toggle() { return this.playing ? (this.pause(), false) : this.play(); }
    seek(t) { if (this.media && isFinite(t)) this.media.currentTime = clamp(t, 0, this.duration || 0); }

    resetAnalysis() {
      const a = this.analysis;
      a.left = a.right = a.peakLeft = a.peakRight = 0;
      a.rta.fill(0); a.rtaPeaks.fill(0); a.spectrogram = [];
      a.waveform.fill(0); a.peakDb = a.rmsDb = -90; a.dominantHz = 0;
      a.active = false; a.clip = false;
    }

    loop() {
      requestAnimationFrame(() => this.loop());
      if (!this.ctx || !this.media) return;
      const now = performance.now();
      if (now - this.lastTick < 32) return;
      this.lastTick = now;

      const a = this.analysis;
      this.analyser.getFloatFrequencyData(this.freqData);
      this.anL.getFloatTimeDomainData(this.timeL);
      this.anR.getFloatTimeDomainData(this.timeR);

      const rms = (arr) => {
        let s = 0;
        for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
        return Math.sqrt(s / arr.length);
      };
      const pk = (arr) => {
        let m = 0;
        for (let i = 0; i < arr.length; i++) m = Math.max(m, Math.abs(arr[i]));
        return m;
      };

      const rmsL = rms(this.timeL), rmsR = rms(this.timeR);
      const pL = pk(this.timeL), pR = pk(this.timeR);
      a.left += (clamp(rmsL * 3.4, 0, 1) - a.left) * 0.45;
      a.right += (clamp(rmsR * 3.4, 0, 1) - a.right) * 0.45;
      a.peakLeft = Math.max(pL, a.peakLeft - 0.012);
      a.peakRight = Math.max(pR, a.peakRight - 0.012);
      a.peakDb = 20 * Math.log10(Math.max(Math.max(rmsL, rmsR), 1e-7));
      a.rmsDb = 20 * Math.log10(Math.max((rmsL + rmsR) * 0.5, 1e-7));
      a.clip = pL > 0.985 || pR > 0.985 || a.peakDb > -0.5;
      a.active = this.playing && (rmsL > 0.002 || rmsR > 0.002);

      // RTA de 1/3 de oitava
      const binHz = this.ctx.sampleRate / this.analyser.fftSize;
      const sixth = Math.pow(2, 1 / 6);
      for (let band = 0; band < RTA_BANDS; band++) {
        const center = 20 * Math.pow(10, band * 0.1);
        let lo = Math.max(1, Math.round(center / sixth / binHz));
        let hi = Math.min(this.freqData.length - 1, Math.round(center * sixth / binHz));
        if (hi <= lo) hi = lo + 1;
        let db = -100;
        for (let i = lo; i <= hi; i++) db = Math.max(db, this.freqData[i]);
        const norm = clamp((db + 70) / 70, 0, 1);
        const prev = a.rta[band];
        a.rta[band] = norm > prev ? norm : Math.max(norm, prev * 0.82);
        a.rtaPeaks[band] = Math.max(a.rta[band], a.rtaPeaks[band] - 0.006);
      }

      this.analyser.getFloatTimeDomainData(this.timeData);
      for (let i = 0; i < a.waveform.length; i++) {
        a.waveform[i] = this.timeData[Math.floor(i * this.timeData.length / a.waveform.length)];
      }

      if (a.active) {
        let best = 1;
        for (let i = 2; i < this.freqData.length; i++) {
          if (this.freqData[i] > this.freqData[best]) best = i;
        }
        a.dominantHz = best * binHz;
        a.spectrogram.push(a.rta.slice());
        if (a.spectrogram.length > HISTORY) a.spectrogram.shift();
      }

      if (this.onTick) this.onTick(a);
    }
  }

  window.LostEngine = new Engine();
  window.LostEngine.BAND_FREQ = BAND_FREQ;
  window.LostEngine.RTA_BANDS = RTA_BANDS;
})();
