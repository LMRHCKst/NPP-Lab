/* АЭС·ЛАБ — аккуратный процедурный звук на WebAudio */
(function (global) {
  'use strict';

  class NppAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.muted = false;
      this.humGain = null;
      this.rumbleGain = null;
      this.steamGain = null;
      this.noise = null;
      this.alarmT = 0;
      this.volume = 0.16;
    }

    ensure() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const C = global.AudioContext || global.webkitAudioContext;
      if (!C) return;
      const ctx = new C();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;
      master.connect(comp);
      comp.connect(ctx.destination);
      this.master = master;

      this.noise = this.makeNoise(2);

      // гул турбины
      const hum = ctx.createOscillator();
      hum.type = 'sine';
      hum.frequency.value = 50;
      const hg = ctx.createGain();
      hg.gain.value = 0.012;
      hum.connect(hg);
      hg.connect(master);
      hum.start();
      this.humGain = hg;

      // низкий рокот
      const rum = ctx.createBufferSource();
      rum.buffer = this.noise;
      rum.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 220;
      const rg = ctx.createGain();
      rg.gain.value = 0.012;
      rum.connect(lp);
      lp.connect(rg);
      rg.connect(master);
      rum.start();
      this.rumbleGain = rg;

      // пар
      const st = ctx.createBufferSource();
      st.buffer = this.noise;
      st.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1500;
      bp.Q.value = 0.5;
      const sg = ctx.createGain();
      sg.gain.value = 0;
      st.connect(bp);
      bp.connect(sg);
      sg.connect(master);
      st.start();
      this.steamGain = sg;
    }

    makeNoise(seconds) {
      const len = Math.floor(this.ctx.sampleRate * seconds);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      return buf;
    }

    toggle() {
      this.ensure();
      this.muted = !this.muted;
      if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
      return this.muted;
    }

    update(sim, dt) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const load = Math.max(0, Math.min(1, sim.output / 1000));
      if (this.humGain) this.humGain.gain.setTargetAtTime(0.008 + 0.022 * load, t, 0.12);
      if (this.rumbleGain) this.rumbleGain.gain.setTargetAtTime(0.008 + 0.016 * load, t, 0.12);
      if (this.steamGain) {
        const s = Math.max(0, Math.min(1, sim.steam));
        this.steamGain.gain.setTargetAtTime(0.018 * s, t, 0.2);
      }
      const bad = sim.alarms.some((a) => a.level === 'bad');
      if (bad) {
        this.alarmT -= dt;
        if (this.alarmT <= 0) {
          this.alarmT = 1.8;
          this.beep();
        }
      } else {
        this.alarmT = 0;
      }
    }

    beep() {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(780, t);
      o.frequency.setValueAtTime(620, t + 0.09);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.03, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.connect(g);
      g.connect(this.master);
      o.start(t);
      o.stop(t + 0.2);
    }

    hit(material) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const metal = material === 'metal';
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = metal ? 1150 : 420;
      f.Q.value = 0.9;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.1, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.16);
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + 0.18);

      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(metal ? 170 : 85, t);
      o.frequency.exponentialRampToValueAtTime(38, t + 0.14);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.07, t);
      og.gain.exponentialRampToValueAtTime(0.0008, t + 0.16);
      o.connect(og);
      og.connect(this.master);
      o.start(t);
      o.stop(t + 0.18);
    }

    boom() {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(600, t);
      f.frequency.exponentialRampToValueAtTime(90, t + 0.8);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + 1.1);

      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(58, t);
      o.frequency.exponentialRampToValueAtTime(30, t + 0.9);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.16, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
      o.connect(og);
      og.connect(this.master);
      o.start(t);
      o.stop(t + 1.0);
    }

    /* ---------- физика разрушения 2.0: звуки ---------- */

    // глухой удар тяжелого обломка
    thud(power) {
      if (!this.ctx || this.muted) return;
      const p = Math.max(0.15, Math.min(1, power || 0.5));
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(72 + p * 20, t);
      o.frequency.exponentialRampToValueAtTime(36, t + 0.1);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.05 + p * 0.09, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.13 + p * 0.06);
      o.connect(g);
      g.connect(this.master);
      o.start(t);
      o.stop(t + 0.2);

      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 340;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.03 + p * 0.05, t);
      ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.09);
      src.connect(f);
      f.connect(ng);
      ng.connect(this.master);
      src.start(t);
      src.stop(t + 0.12);
    }

    // длительный грохот обрушения
    crumble(power) {
      if (!this.ctx || this.muted) return;
      const p = Math.max(0.3, Math.min(1, power || 1));
      const t = this.ctx.currentTime;
      const dur = 0.9 + p * 0.7;

      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(700, t);
      f.frequency.linearRampToValueAtTime(220, t + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.05 + p * 0.09, t + 0.08);
      g.gain.setValueAtTime(0.05 + p * 0.09, t + dur * 0.5);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + dur + 0.05);

      // треск ломающегося бетона поверх
      const cracks = 3 + Math.round(p * 4);
      for (let i = 0; i < cracks; i++) {
        const ct = t + Math.random() * dur * 0.85;
        const cs = this.ctx.createBufferSource();
        cs.buffer = this.noise;
        const cf = this.ctx.createBiquadFilter();
        cf.type = 'bandpass';
        cf.frequency.value = 700 + Math.random() * 1200;
        cf.Q.value = 1.2;
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(0.0001, ct);
        cg.gain.exponentialRampToValueAtTime(0.02 + Math.random() * 0.03 * p, ct + 0.008);
        cg.gain.exponentialRampToValueAtTime(0.0005, ct + 0.05 + Math.random() * 0.05);
        cs.connect(cf);
        cf.connect(cg);
        cg.connect(this.master);
        cs.start(ct);
        cs.stop(ct + 0.12);
      }
    }

    // звон стекла
    glass(power) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const f = this.ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 4200;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.035, t);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.09);
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + 0.1);

      for (let i = 0; i < 3; i++) {
        const pt = t + 0.02 + Math.random() * 0.12;
        const o = this.ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(2400 + Math.random() * 2600, pt);
        const og = this.ctx.createGain();
        og.gain.setValueAtTime(0.014, pt);
        og.gain.exponentialRampToValueAtTime(0.0004, pt + 0.07 + Math.random() * 0.08);
        o.connect(og);
        og.connect(this.master);
        o.start(pt);
        o.stop(pt + 0.18);
      }
    }

    // стон гнущегося металла/бетона перед обрушением
    creak(power) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const dur = 0.7;
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(92, t);
      o.frequency.linearRampToValueAtTime(56, t + dur);
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(420, t);
      f.frequency.linearRampToValueAtTime(200, t + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.022, t + 0.12);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      // вибрато
      const lfo = this.ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 17;
      const lg = this.ctx.createGain();
      lg.gain.value = 7;
      lfo.connect(lg);
      lg.connect(o.frequency);
      lfo.start(t);
      lfo.stop(t + dur);
      o.connect(f);
      f.connect(g);
      g.connect(this.master);
      o.start(t);
      o.stop(t + dur + 0.05);
    }

    // треск искр/коротких замыканий
    spark(power) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      for (let i = 0; i < 4; i++) {
        const st = t + Math.random() * 0.14;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noise;
        const f = this.ctx.createBiquadFilter();
        f.type = 'highpass';
        f.frequency.value = 2800 + Math.random() * 3200;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.02 + Math.random() * 0.02, st);
        g.gain.exponentialRampToValueAtTime(0.0004, st + 0.025 + Math.random() * 0.03);
        src.connect(f);
        f.connect(g);
        g.connect(this.master);
        src.start(st);
        src.stop(st + 0.08);
      }
    }

    // взрывная волна
    blast(power) {
      if (!this.ctx || this.muted) return;
      const p = Math.max(0.25, Math.min(1.4, power || 1));
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(900 * p, t);
      f.frequency.exponentialRampToValueAtTime(80, t + 0.5 + p * 0.4);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(Math.min(0.24, 0.08 + p * 0.14), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.6 + p * 0.5);
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start(t);
      src.stop(t + 1.2);

      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(64, t);
      o.frequency.exponentialRampToValueAtTime(28, t + 0.55);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(Math.min(0.2, 0.06 + p * 0.11), t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
      o.connect(og);
      og.connect(this.master);
      o.start(t);
      o.stop(t + 0.75);
    }
  }

  global.NPP = global.NPP || {};
  global.NPP.Audio = NppAudio;
})(window);
