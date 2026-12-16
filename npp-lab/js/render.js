/* АЭС·ЛАБ — РБМК-1000 в разрезе, 600×340, процедурные текстуры */
(function (global) {
  'use strict';

  const W = 600, H = 340, GY = 210;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const L = {
    hall: { x: 32, y: 118, w: 126, h: 92 },
    annex: { x: 160, y: 158, w: 36, h: 52 },
    turb: { x: 202, y: 166, w: 124, h: 44 },
    core: { x: 76, y: 152, w: 48, h: 46 },
    drumA1: { x: 36, y: 124, w: 28, h: 12 },
    drumA2: { x: 36, y: 139, w: 28, h: 12 },
    drumB1: { x: 126, y: 124, w: 28, h: 12 },
    drumB2: { x: 126, y: 139, w: 28, h: 12 },
    pumpsL: { x: 38, y: 182, w: 28, h: 20 },
    pumpsR: { x: 126, y: 182, w: 28, h: 20 },
    pool: { x: 40, y: 170, w: 26, h: 8 },
    deaer: { x: 202, y: 146, w: 124, h: 18 },
    vent: { x: 332, y: 96, w: 8, h: 114 },
    tow1: { x: 350, y: 124, w: 42, h: 86 },
    tow2: { x: 402, y: 124, w: 42, h: 86 },
    yard: { x: 450, y: 176, w: 28, h: 34 },
    lab: { x: 486, y: 150, w: 108, h: 60 },
    base: { x: 24, y: 214, w: 310, h: 112 },
    cable: { x: 30, y: 250, w: 100, h: 50 },
    water: { x: 140, y: 250, w: 78, h: 50 },
    eccs: { x: 228, y: 250, w: 98, h: 50 }
  };

  const BASE = {
    concrete: [178, 183, 188],
    concreteDark: [42, 47, 54],
    metal: [126, 136, 147],
    steel: [92, 102, 114],
    graphite: [78, 83, 90],
    roof: [96, 102, 109],
    dirt: [118, 86, 58],
    drum: [214, 198, 150],
    tower: [168, 173, 178],
    panel: [26, 30, 36]
  };

  class Renderer {
    constructor(canvas) {
      this.c = canvas;
      this.ctx = canvas.getContext('2d');
      this.ctx.imageSmoothingEnabled = false;

      this.station = document.createElement('canvas');
      this.station.width = W * 2;
      this.station.height = H * 2;
      this.sctx = this.station.getContext('2d');
      this.sctx.setTransform(2, 0, 0, 2, 0, 0);
      this.sctx.imageSmoothingEnabled = false;

      this.mask = document.createElement('canvas');
      this.mask.width = W * 2;
      this.mask.height = H * 2;
      this.mctx = this.mask.getContext('2d');
      this.mctx.setTransform(2, 0, 0, 2, 0, 0);

      this.parts = [];
      this.cell = 1;
      this.gw = W / this.cell;
      this.gh = H / this.cell;
      this.dmg = new Uint8Array(this.gw * this.gh);
      this.groundDmg = new Uint8Array(this.gw * this.gh);
      this.topDmg = new Uint8Array(this.gw * this.gh);
      this.topMarks = [];
      this.holeEdges = [];
      this.decals = { scorch: [], cracks: [], rubble: [], rebar: [], plates: [] };
      this.fragments = [];
      this.collapsedSeen = {};
      this.buildingParts = null;
      this.props = this.makeProps();
      this.impactFlash = 0;
      this.t = 0;
      this.rot = 0;
      this.rot2 = 0;
      this.hoverId = null;
      this.tool = 'damage';
      this.shake = 0;
      this.mode = 'side';
      this.topHover = null;
      this.lastExplosionId = 0;
      this.prevDamage = {};

      // --- физика разрушения 2.0 ---
      this.rubbleG = new Float32Array(W + 2);   // высоты куч на поверхности (ground 204)
      this.rubbleU = new Float32Array(W + 2);   // высоты куч в подвале (ground 300)
      this.sfx = [];                            // очередь звуков для main.js
      this._sfxT = {};
      this.blastRings = [];                     // кольца ударных волн
      this.collapseQueue = [];                  // прогрессирующие обрушения
      this._thudT = 0;

      this.tex = this.makeTextures();
    }

    /* ---------- звук: очередь с троттлингом ---------- */
    sfxq(type, power) {
      const now = this.t;
      const gap = { thud: 0.055, crumble: 0.4, glass: 0.25, creak: 0.7, spark: 0.15, blast: 0.3 }[type] || 0.1;
      if (this._sfxT[type] !== undefined && now - this._sfxT[type] < gap) return;
      this._sfxT[type] = now;
      this.sfx.push({ type: type, power: power === undefined ? 1 : power });
      if (this.sfx.length > 24) this.sfx.shift();
    }

    /* ---------- поле высот завалов ---------- */
    rubbleArr(ground) {
      return ground >= 300 ? this.rubbleU : this.rubbleG;
    }

    rubbleAt(x, ground) {
      const a = this.rubbleArr(ground);
      const xi = clamp(Math.round(x), 0, W);
      return a[xi];
    }

    addRubble(x, w, amt, ground) {
      const a = this.rubbleArr(ground);
      const x0 = clamp(Math.round(x - w / 2), 0, W);
      const x1 = clamp(Math.round(x + w / 2), 0, W);
      for (let i = x0; i <= x1; i++) {
        // куча растёт горкой: центр выше краёв
        const k = 1 - Math.abs(i - x) / (w / 2 + 1);
        a[i] = Math.min(30, a[i] + amt * clamp(k, 0.15, 1));
      }
      // осыпание: слишком крутые склоны сползают
      for (let i = Math.max(1, x0 - 2); i < Math.min(W, x1 + 2); i++) {
        const d = a[i - 1] - a[i];
        if (d > 2.2) { a[i - 1] -= d * 0.4; a[i] += d * 0.4; }
        const d2 = a[i + 1] - a[i];
        if (d2 > 2.2) { a[i + 1] -= d2 * 0.4; a[i] += d2 * 0.4; }
      }
    }

    clearRubble(x, r) {
      const x0 = clamp(Math.round(x - r), 0, W);
      const x1 = clamp(Math.round(x + r), 0, W);
      for (let i = x0; i <= x1; i++) { this.rubbleG[i] = 0; this.rubbleU[i] = 0; }
    }

    /* ---------- процедурные текстуры в духе WreckBox ---------- */
    hash(x, y) {
      const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
      return s - Math.floor(s);
    }

    makeTextures() {
      const out = {};
      ['concrete', 'concreteDark', 'metal', 'steel', 'graphite', 'roof', 'dirt', 'drum', 'tower', 'panel'].forEach((kind) => {
        out[kind] = this.sctx.createPattern(this.makeTile(kind), 'repeat');
      });
      return out;
    }

    makeTile(kind) {
      const n = 12;
      const c = document.createElement('canvas');
      c.width = n; c.height = n;
      const g = c.getContext('2d');
      const img = g.createImageData(n, n);
      const d = img.data;
      const B = BASE[kind] || BASE.concrete;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const cx = (x / 6) | 0, cy = (y / 6) | 0;
          let k = 0.96 + 0.08 * this.hash(cx + 1, cy + 1);
          k *= 0.99 + 0.02 * this.hash(x * 3 + 7, y * 5 + 11);
          if (kind === 'concrete') {
            if (x % 12 === 0 || y % 12 === 0) k *= 0.93;
            if (this.hash(cx * 7 + 1, cy * 3 + 2) > 0.8) k *= 0.94;
          } else if (kind === 'metal') {
            if (y % 6 === 0) k *= 0.94;
            if ((x === 2 || x === 9) && (y === 2 || y === 9)) k *= 0.8;
          } else if (kind === 'graphite') {
            if (x % 6 === 0 || y % 6 === 0) k *= 0.8;
          } else if (kind === 'roof') {
            if (y % 6 === 0) k *= 0.9;
            if (this.hash(cx * 5, cy * 9) > 0.78) k *= 0.96;
          } else if (kind === 'dirt') {
            if (this.hash(cx * 3 + 2, cy * 5 + 7) > 0.82) k *= 1.03;
            if (this.hash(cx * 11 + 1, cy * 7 + 3) > 0.92) k *= 0.96;
          } else if (kind === 'drum') {
            if (y % 6 === 0) k *= 0.96;
          } else if (kind === 'tower') {
            if (x % 6 === 0) k *= 0.97;
            if (y % 12 === 0) k *= 0.95;
            if (this.hash(cx * 13, cy * 3) > 0.85) k *= 0.97;
          } else if (kind === 'panel') {
            k *= 0.7;
            if (x % 12 === 0 || y % 12 === 0) k *= 0.88;
          }
          const i = 4 * (y * n + x);
          d[i] = clamp(Math.round(B[0] * k), 0, 255);
          d[i + 1] = clamp(Math.round(B[1] * k), 0, 255);
          d[i + 2] = clamp(Math.round(B[2] * k), 0, 255);
          d[i + 3] = 255;
        }
      }
      g.putImageData(img, 0, 0);
      return c;
    }

    panelTexture() {
      const c = document.createElement('canvas');
      c.width = 48; c.height = 48;
      const g = c.getContext('2d');
      const p = g.createPattern(this.makeTile('panel'), 'repeat');
      g.fillStyle = p;
      g.fillRect(0, 0, 48, 48);
      return c.toDataURL();
    }

    fill(ctx, kind, x, y, w, h) {
      ctx.fillStyle = this.tex[kind];
      ctx.fillRect(x, y, w, h);
    }

    edge(ctx, x, y, w, h, strong) {
      ctx.fillStyle = 'rgba(255,255,255,' + (strong ? 0.16 : 0.10) + ')';
      ctx.fillRect(x, y, w, 1);
      ctx.fillStyle = 'rgba(0,0,0,' + (strong ? 0.38 : 0.26) + ')';
      ctx.fillRect(x, y + h - 1, w, 1);
      ctx.strokeStyle = 'rgba(18,22,27,0.85)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    }

    hazard(ctx, x, y, w) {
      for (let i = 0; i * 3 < w; i++) {
        ctx.fillStyle = i % 2 ? '#d8b24a' : '#1b1f25';
        ctx.fillRect(x + i * 3, y, Math.min(3, w - i * 3), 2);
      }
    }

    rubble(ctx, x, y, w, h) {
      for (let i = 0; i < 10; i++) {
        const rx = x + this.hash(i + 1, x) * w;
        const ry = y + this.hash(i + 9, y) * h;
        ctx.fillStyle = i % 2 ? '#7d858d' : '#59616b';
        ctx.fillRect(rx, ry, 1 + (i % 3), 1 + (i % 2));
      }
    }

    pipe(ctx, pts, color, width) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width || 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    /* ---------- главный кадр ---------- */
    draw(sim, dt) {
      const ctx = this.ctx;
      this.t += dt;
      this.rot += (sim.turbinePower / 1000) * dt * 12;
      this.rot2 += (sim.turbinePower / 1000) * dt * 10;

      if (this.mode === 'top') {
        ctx.save();
        ctx.setTransform(2, 0, 0, 2, 0, 0);
        this.drawTopView(sim, dt);
        this.checkDamage(sim);
        ctx.restore();
        return;
      }

      ctx.save();
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      // тряска от симуляции (взрывы, обрушения, тяжёлые приземления)
      if (sim.quake > 0) this.shake = Math.max(this.shake, sim.quake * 0.55);
      if (this.shake > 0) {
        ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
        this.shake = Math.max(0, this.shake - dt * 22);
      }
      this.drawSky(ctx);
      this.drawHills(ctx);
      this.drawGround(ctx);
      this.drawGroundDamage(ctx);
      // тёмный грунт под подвалом: пробоины в подземной части должны быть видны
      this.fill(ctx, 'dirt', L.base.x - 2, L.base.y - 2, L.base.w + 4, L.base.h + 4);
      ctx.fillStyle = 'rgba(10, 7, 4, 0.58)';
      ctx.fillRect(L.base.x - 2, L.base.y - 2, L.base.w + 4, L.base.h + 4);

      // тёмные внутренности зданий: видны только через пробоины
      ctx.fillStyle = '#11151b';
      ctx.fillRect(35, 120, 120, 87);
      ctx.fillRect(162, 160, 32, 46);
      ctx.fillRect(204, 168, 120, 38);
      this.drawExposedInteriors(ctx);

      const s = this.sctx;
      s.clearRect(0, 0, W, H);
      this.drawStation(s, sim);
      this.handleCollapses(sim);
      this.handleBlasts(sim, dt);
      this.updateCollapseQueue(dt, sim);
      // физика обломков обновляется один раз за кадр
      this.updateProps(dt);
      this.updateFragments(dt, sim);
      // подземные обломки и кучи рисуем в слое станции —
      // маска пробоин вырежет их там, где стена ещё цела
      this.drawRubblePiles(s, true);
      this.drawProps(s, 250, 999);
      this.drawFragments(s, 250, 999);
      s.globalCompositeOperation = 'destination-out';
      s.drawImage(this.mask, 0, 0, W, H);
      s.globalCompositeOperation = 'source-over';
      ctx.drawImage(this.station, 0, 0, W, H);
      this.drawCollapse(ctx, sim);
      this.drawRubblePiles(ctx, false);
      this.drawHoleRims(ctx);
      this.drawDecals(ctx);
      this.drawProps(ctx, 0, 250);
      this.drawFragments(ctx, 0, 250);
      this.drawPeople(ctx, sim);

      this.drawCracks(ctx, sim);
      this.checkDamage(sim);
      this.spawnAmbient(sim, dt);
      this.spawnFires(sim, dt);
      this.updateParts(dt, sim);
      this.drawParts(ctx);
      this.drawFireGlow(ctx, sim);
      this.drawExplosion(ctx, sim);
      this.drawBlastRings(ctx);
      this.drawPlume(ctx, sim);
      this.drawHover(ctx);
      if (this.impactFlash > 0) {
        ctx.fillStyle = 'rgba(255,240,200,' + (this.impactFlash * 0.22) + ')';
        ctx.fillRect(0, 0, W, H);
        this.impactFlash = Math.max(0, this.impactFlash - dt);
      }
      this.drawAlarm(ctx, sim);
      ctx.restore();
    }

    drawExposedInteriors(ctx) {
      // разрез «внутренностей»: виден в выбитых кусках, а не чёрная пустота
      ctx.fillStyle = '#202730';
      ctx.fillRect(36, 141, 118, 2);
      ctx.fillRect(36, 163, 118, 2);
      ctx.fillRect(36, 185, 118, 2);
      ctx.fillStyle = '#171d24';
      ctx.fillRect(74, 120, 3, 87);
      ctx.fillRect(112, 120, 3, 87);
      ctx.fillStyle = 'rgba(232,184,75,0.18)';
      ctx.fillRect(44, 124, 18, 2);
      ctx.fillRect(80, 124, 18, 2);
      ctx.fillRect(120, 124, 18, 2);
      // оборудование и мебель в зале
      ctx.fillStyle = '#2b3540';
      ctx.fillRect(44, 148, 16, 8);
      ctx.fillRect(84, 170, 20, 6);
      ctx.fillRect(122, 148, 12, 10);
      ctx.fillStyle = '#3d4a56';
      ctx.fillRect(46, 170, 10, 5);
      ctx.fillRect(90, 190, 14, 4);

      ctx.fillStyle = '#202730';
      ctx.fillRect(206, 181, 116, 2);
      ctx.fillRect(206, 194, 116, 2);
      ctx.fillStyle = '#2b3540';
      ctx.fillRect(220, 184, 22, 7);
      ctx.fillRect(268, 184, 28, 7);
      ctx.fillStyle = '#3d4a56';
      ctx.fillRect(240, 196, 18, 4);

      ctx.fillStyle = '#202730';
      ctx.fillRect(489, 168, 102, 2);
      ctx.fillRect(489, 186, 102, 2);
      ctx.fillStyle = '#2b3540';
      ctx.fillRect(498, 172, 18, 6);
      ctx.fillRect(542, 172, 20, 6);
      ctx.fillStyle = '#3d4a56';
      ctx.fillRect(506, 190, 16, 4);

      // подземные помещения
      ctx.fillStyle = 'rgba(17,21,27,0.7)';
      ctx.fillRect(30, 250, 296, 48);
      ctx.fillStyle = '#202730';
      ctx.fillRect(30, 268, 296, 1);
      ctx.fillRect(30, 286, 296, 1);
      ctx.fillStyle = '#171d24';
      ctx.fillRect(130, 250, 2, 48);
      ctx.fillRect(218, 250, 2, 48);
    }

    drawSky(ctx) {
      const g = ctx.createLinearGradient(0, 0, 0, GY);
      g.addColorStop(0, '#7db9e0');
      g.addColorStop(0.55, '#b8dcf2');
      g.addColorStop(1, '#e9f5fb');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, GY);

      const sx = 520, sy = 42;
      const glow = ctx.createRadialGradient(sx, sy, 3, sx, sy, 26);
      glow.addColorStop(0, 'rgba(255,248,210,0.95)');
      glow.addColorStop(0.35, 'rgba(255,240,180,0.35)');
      glow.addColorStop(1, 'rgba(255,240,180,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(sx - 30, sy - 30, 60, 60);
      ctx.fillStyle = '#fff6cf';
      ctx.beginPath(); ctx.arc(sx, sy, 8, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (let i = 0; i < 6; i++) {
        const x = ((i * 97 + this.t * (2.2 + i * 0.25)) % 560) - 40;
        const y = 24 + ((i * 41) % 78);
        const sc = 0.7 + ((i * 13) % 7) / 10;
        ctx.beginPath();
        ctx.arc(x, y, 7 * sc, 0, Math.PI * 2);
        ctx.arc(x + 8 * sc, y - 3 * sc, 9 * sc, 0, Math.PI * 2);
        ctx.arc(x + 18 * sc, y, 7 * sc, 0, Math.PI * 2);
        ctx.arc(x + 9 * sc, y + 3 * sc, 8 * sc, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawHills(ctx) {
      ctx.fillStyle = '#93aa9c';
      ctx.beginPath();
      ctx.moveTo(0, 202);
      for (let x = 0; x <= W; x += 24) {
        ctx.lineTo(x, 196 + Math.sin(x * 0.021) * 7 + Math.sin(x * 0.007) * 4);
      }
      ctx.lineTo(W, 210); ctx.lineTo(0, 210); ctx.closePath(); ctx.fill();

      ctx.fillStyle = '#7f9889';
      ctx.beginPath();
      ctx.moveTo(0, 206);
      for (let x = 0; x <= W; x += 19) {
        ctx.lineTo(x, 201 + Math.sin(x * 0.013 + 2) * 5);
      }
      ctx.lineTo(W, 212); ctx.lineTo(0, 212); ctx.closePath(); ctx.fill();
    }

    drawGround(ctx) {
      ctx.fillStyle = this.tex.dirt;
      ctx.fillRect(0, 204, W, H - 204);
      ctx.fillStyle = '#5d7f43';
      ctx.fillRect(0, 202, W, 3);
      ctx.fillStyle = '#4b6b37';
      for (let x = 0; x < W; x += 7) {
        if ((x * 7) % 13 < 4) ctx.fillRect(x, 203, 2, 1);
      }
      // бетонная площадка
      this.fill(ctx, 'concrete', 20, 204, 570, 6);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(20, 209, 570, 1);

      // забор
      ctx.fillStyle = '#4b525a';
      for (let x = 22; x < 590; x += 14) {
        ctx.fillRect(x, 198, 1, 7);
      }
      ctx.fillRect(22, 199, 568, 1);
    }

    drawGroundDamage(ctx) {
      const c = this.cell;
      for (let gy = 102; gy < this.gh; gy++) {
        for (let gx = 0; gx < this.gw; gx++) {
          const idx = gy * this.gw + gx;
          const d = this.groundDmg[idx];
          if (!d) continue;
          const px = gx * c, py = gy * c;
          ctx.fillStyle = d >= 3 ? '#0d0804' : d === 2 ? '#140d08' : '#1b120a';
          ctx.fillRect(px, py, c, c);
          if (this.hash(gx + 3, gy + 7) > 0.86) {
            ctx.fillStyle = d > 1 ? '#080503' : '#2e2114';
            ctx.fillRect(px, py, 1, 1);
          }
          // тёмная кромка, без светлого «печенья»
          if (gy === 102 || !this.groundDmg[(gy - 1) * this.gw + gx]) {
            ctx.fillStyle = '#3a291a';
            ctx.fillRect(px, py, c, 1);
          }
          if (gy === this.gh - 1 || !this.groundDmg[(gy + 1) * this.gw + gx]) {
            ctx.fillStyle = '#080503';
            ctx.fillRect(px, py + c - 1, c, 1);
          }
        }
      }
    }

    /* ---------- станция ---------- */
    drawStation(ctx, sim) {
      // подземная часть — в том же слое, что и остальная станция,
      // иначе маска пробоин её не режет
      this.drawBasement(ctx, sim);
      this.drawReactorHall(ctx, sim);
      this.drawAnnex(ctx, sim);
      this.drawTurbineHall(ctx, sim);
      this.drawDeaerator(ctx, sim);
      this.drawSitePipes(ctx, sim);
      this.drawVent(ctx, sim);
      this.drawTowers(ctx, sim);
      this.drawYard(ctx, sim);
      this.drawLab(ctx, sim);
      this.drawComponentDamage(ctx, sim);
    }

    drawReactorHall(ctx, sim) {
      const x = L.hall.x, y = L.hall.y, w = L.hall.w, h = L.hall.h;
      // тень
      ctx.fillStyle = 'rgba(20,24,30,0.22)';
      ctx.fillRect(x + 3, 208, w, 3);

      // корпус
      this.fill(ctx, 'concrete', x, y, w, h);
      this.edge(ctx, x, y, w, h, true);
      this.hazard(ctx, x + 2, y + h - 5, w - 4);

      // швы панелей
      ctx.strokeStyle = 'rgba(90,96,104,0.28)';
      for (let px = x + 18; px < x + w; px += 18) {
        ctx.beginPath(); ctx.moveTo(px, y + 2); ctx.lineTo(px, y + h - 2); ctx.stroke();
      }

      // кровля и парапет
      this.fill(ctx, 'roof', x - 1, y - 5, w + 2, 6);
      this.edge(ctx, x - 1, y - 5, w + 2, 6);
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.fillRect(x - 1, y + 1, w + 2, 1);

      // верхний блок центрального зала
      this.fill(ctx, 'concrete', 68, 108, 64, 10);
      this.edge(ctx, 68, 108, 64, 10);
      this.fill(ctx, 'roof', 68, 105, 64, 3);
      this.fill(ctx, 'metal', 76, 98, 6, 8);
      this.fill(ctx, 'metal', 118, 98, 6, 8);
      ctx.fillStyle = '#5b626b';
      ctx.fillRect(76, 97, 6, 2);
      ctx.fillRect(118, 97, 6, 2);

      // фермы под кровлей
      ctx.strokeStyle = 'rgba(120,128,138,0.35)';
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(x + 8, y + 12 + i * 4);
        ctx.lineTo(x + w - 8, y + 12 + i * 4);
        ctx.stroke();
      }

      // внутренний вырез
      this.fill(ctx, 'concreteDark', x + 6, y + 7, w - 12, h - 13);
      ctx.strokeStyle = 'rgba(10,12,15,0.9)';
      ctx.strokeRect(x + 6.5, y + 7.5, w - 13, h - 14);

      // лампы под кровлей
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = 'rgba(255,226,150,0.85)';
        ctx.fillRect(x + 24 + i * 26, y + 10, 2, 1);
        ctx.fillStyle = 'rgba(255,220,140,0.10)';
        ctx.fillRect(x + 22 + i * 26, y + 10, 6, 8);
      }

      // площадки и лестницы
      ctx.fillStyle = '#6d757f';
      ctx.fillRect(x + 8, y + 42, 22, 1);
      ctx.fillRect(x + 96, y + 58, 22, 1);
      ctx.strokeStyle = '#59616b';
      for (let i = 0; i < 7; i++) {
        ctx.beginPath();
        ctx.moveTo(x + 10, y + 30 + i * 3);
        ctx.lineTo(x + 18, y + 30 + i * 3);
        ctx.stroke();
      }

      this.drawCore(ctx, sim);
      this.drawDrums(ctx, sim);
      this.drawPumps(ctx, sim);
      this.drawPool(ctx, sim);
      this.drawRefueller(ctx, sim);
      this.drawHallPipes(ctx, sim);
    }    drawCore(ctx, sim) {
      const x = L.core.x, y = L.core.y, w = L.core.w, h = L.core.h;
      if (sim.damage.reactor <= 0.001) {
        this.rubble(ctx, x - 2, y + h - 8, w + 4, 8);
        return;
      }

      // боковая защита
      this.fill(ctx, 'steel', x - 4, y - 2, 4, h + 4);
      this.fill(ctx, 'steel', x + w, y - 2, 4, h + 4);

      // кладка
      this.fill(ctx, 'graphite', x, y, w, h);
      ctx.strokeStyle = 'rgba(30,34,39,0.55)';
      ctx.lineWidth = 1;
      const cols = sim.cols || 7, rows = sim.rows || 7;
      for (let i = 0; i <= rows; i++) {
        ctx.beginPath(); ctx.moveTo(x, y + i * (h / rows)); ctx.lineTo(x + w, y + i * (h / rows)); ctx.stroke();
      }
      for (let i = 0; i <= cols; i++) {
        ctx.beginPath(); ctx.moveTo(x + i * (w / cols), y); ctx.lineTo(x + i * (w / cols), y + h); ctx.stroke();
      }

      // каналы: локальные температуры секторов 7×7
      const cw = w / cols, ch = h / rows;
      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rows; j++) {
          const idx = sim.sectorIndex ? sim.sectorIndex(i, j) : j * cols + i;
          const sec = sim.sectors && sim.sectors[idx];
          const heat = sec ? sec.fuel : sim.fuelT;
          ctx.fillStyle = this.coreColor(heat, sim.power);
          ctx.fillRect(x + 1 + i * cw, y + 1 + j * ch, Math.max(2, cw - 3), Math.max(2, ch - 3));
          if (sec && sec.void > 0.55) {
            ctx.fillStyle = 'rgba(210,230,245,0.25)';
            ctx.fillRect(x + 1 + i * cw, y + 1 + j * ch, Math.max(2, cw - 3), 1);
          }
        }
      }

      // верхняя и нижняя плиты
      this.fill(ctx, 'steel', x - 2, y - 4, w + 4, 4);
      this.fill(ctx, 'steel', x - 2, y + h, w + 4, 4);
      this.edge(ctx, x - 2, y - 4, w + 4, 4);
      this.edge(ctx, x - 2, y + h, w + 4, 4);

      // плиты перекрытия с цветными метками (как в центральном зале)
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 ? '#949ca4' : '#828a92';
        ctx.fillRect(x + 1 + i * 6, y - 3, 5, 3);
        ctx.fillStyle = ['#b8443c', '#3c7fb8', '#d8b24a', '#4f9a5a'][(i * 3) % 4];
        ctx.fillRect(x + 2 + i * 6, y - 2, 2, 1);
      }

      // приводы СУЗ над плитой
      ctx.fillStyle = '#6d757f';
      for (let i = 0; i < 7; i++) {
        ctx.fillRect(x + 4 + i * 6, y - 8, 2, 4);
        ctx.fillStyle = '#3c434b';
        ctx.fillRect(x + 3 + i * 6, y - 9, 4, 2);
        ctx.fillStyle = '#6d757f';
      }

      // стержни СУЗ
      const ins = (1 - sim.rods / 100) * (h - 4);
      ctx.fillStyle = '#14181e';
      for (let i = 0; i < 7; i++) {
        ctx.fillRect(x + 5 + i * 6, y + 2, 1, Math.max(0, ins));
      }

      // свечение
      if (sim.power > 30) {
        const gl = ctx.createRadialGradient(x + w / 2, y + h / 2, 4, x + w / 2, y + h / 2, 34);
        gl.addColorStop(0, 'rgba(255,180,80,' + clamp(sim.power / sim.R.thermal, 0, 1) * 0.22 + ')');
        gl.addColorStop(1, 'rgba(255,180,80,0)');
        ctx.fillStyle = gl;
        ctx.fillRect(x - 12, y - 12, w + 24, h + 24);
      }
    }

    drawDrums(ctx, sim) {
      const list = [
        ['drumA1', L.drumA1], ['drumA2', L.drumA2],
        ['drumB1', L.drumB1], ['drumB2', L.drumB2]
      ];
      for (let i = 0; i < list.length; i++) {
        const id = list[i][0], d = list[i][1];
        if (sim.damage[id] > 0.001) this.drum(ctx, d.x, d.y, d.w, d.h, sim);
        else this.rubble(ctx, d.x, d.y + d.h - 4, d.w, 4);
        ctx.fillStyle = '#2a2418';
        ctx.font = 'bold 5px Consolas, monospace';
        ctx.fillText(id.replace('drum', ''), d.x + 3, d.y + 8);
      }
    }

    drum(ctx, x, y, w, h, sim) {
      ctx.save();
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, 5);
      else ctx.rect(x, y, w, h);
      ctx.clip();
      this.fill(ctx, 'drum', x, y, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(x, y + 2, w, 2);
      ctx.fillStyle = 'rgba(40,36,24,0.22)';
      ctx.fillRect(x, y + h - 4, w, 4);
      // вода
      ctx.fillStyle = 'rgba(70,140,180,0.55)';
      ctx.fillRect(x, y + h - 5, w, 4);
      ctx.fillStyle = 'rgba(140,210,235,0.45)';
      ctx.fillRect(x, y + h - 5, w, 1);
      // уровень в барабане
      const lv = sim.levelA !== undefined ? (y === L.drumA1.y || y === L.drumA2.y ? sim.levelA : sim.levelB) : sim.level;
      const wh = clamp(lv / 100, 0, 1) * (h - 3);
      ctx.fillStyle = 'rgba(80,160,200,0.28)';
      ctx.fillRect(x + 1, y + h - 1 - wh, w - 2, wh);
      ctx.restore();
      ctx.strokeStyle = '#5b5540';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

      // торцевые крышки и штуцеры
      ctx.fillStyle = '#b9ac7d';
      ctx.beginPath(); ctx.ellipse(x + 2, y + h / 2, 2, h / 2 - 1, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(x + w - 2, y + h / 2, 2, h / 2 - 1, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#8f8460';
      for (let i = 0; i < 3; i++) ctx.fillRect(x + 7 + i * 7, y - 2, 2, 3);

      // манометр
      ctx.fillStyle = '#e8e2d0';
      ctx.beginPath(); ctx.arc(x + w - 6, y + 4, 2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#6b5a30'; ctx.stroke();
    }

    drawPumps(ctx, sim) {
      const groups = [
        { id: 'pumpsL', x: L.pumpsL.x, rot: this.rot },
        { id: 'pumpsR', x: L.pumpsR.x, rot: this.rot2 }
      ];
      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        if (sim.damage[grp.id] <= 0.001) {
          this.rubble(ctx, grp.x, 196, 28, 8);
          continue;
        }
        for (let i = 0; i < 4; i++) {
          const x = grp.x + 2 + i * 7;
          this.gcn(ctx, x, 184, grp.rot, sim, i);
        }
      }
    }

    gcn(ctx, x, y, rot, sim, idx) {
      // вертикальный главный циркуляционный насос
      ctx.fillStyle = '#51452a';
      ctx.fillRect(x - 1, y + 15, 8, 3);
      ctx.fillStyle = '#c9a33a';
      ctx.fillRect(x, y + 4, 6, 12);
      ctx.fillStyle = 'rgba(255,236,150,0.45)';
      ctx.fillRect(x + 1, y + 5, 1, 10);
      ctx.fillStyle = '#8f7a2e';
      ctx.fillRect(x, y + 14, 6, 2);
      // двигатель сверху
      ctx.fillStyle = '#7c8792';
      ctx.fillRect(x - 1, y, 8, 4);
      ctx.fillStyle = '#3e4852';
      ctx.fillRect(x, y + 1, 6, 1);
      // вращающийся вал
      ctx.save();
      ctx.translate(x + 3, y + 9);
      ctx.rotate(rot + idx);
      ctx.strokeStyle = '#6d5a22';
      ctx.beginPath();
      ctx.moveTo(-2, 0); ctx.lineTo(2, 0);
      ctx.moveTo(0, -2); ctx.lineTo(0, 2);
      ctx.stroke();
      ctx.restore();
    }

    drawPool(ctx, sim) {
      const x = L.pool.x, y = L.pool.y, w = L.pool.w, h = L.pool.h;
      this.fill(ctx, 'steel', x - 1, y - 1, w + 2, h + 2);
      if (sim.damage.pool <= 0.001) {
        ctx.fillStyle = '#20262c';
        ctx.fillRect(x, y, w, h);
        this.rubble(ctx, x + 1, y + 2, w - 2, h - 3);
        return;
      }
      ctx.fillStyle = '#2f6f8f';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(126,200,227,0.55)';
      ctx.fillRect(x, y, w, 1);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = 'rgba(180,235,255,0.8)';
        ctx.fillRect(x + 3 + i * 7, y + 2, 2, 5);
      }
    }

    drawRefueller(ctx, sim) {
      // рельсовый путь в центральном зале
      this.fill(ctx, 'steel', 74, 128, 44, 2);
      // кран-перегружатель
      this.fill(ctx, 'drum', 84, 131, 30, 11);
      this.edge(ctx, 84, 131, 30, 11);
      ctx.fillStyle = '#d8b24a';
      ctx.fillRect(86, 133, 26, 3);
      ctx.fillStyle = '#2a2f36';
      ctx.fillRect(97, 142, 2, 6);
      // кабина оператора
      this.fill(ctx, 'metal', 80, 132, 3, 9);
      // трос и захват
      ctx.fillStyle = '#1b1f25';
      ctx.fillRect(98, 147, 1, 2);
    }

    drawHallPipes(ctx, sim) {
      const hot = '#c46a3a';
      const cold = '#4f86b8';
      const steam = '#e8e0cc';
      const core = sim.damage.reactor > 0.001;
      const dA1 = sim.damage.drumA1 > 0.001;
      const dA2 = sim.damage.drumA2 > 0.001;
      const dB1 = sim.damage.drumB1 > 0.001;
      const dB2 = sim.damage.drumB2 > 0.001;
      const pL = sim.damage.pumpsL > 0.001;
      const pR = sim.damage.pumpsR > 0.001;

      // горячие нитки: верх зоны → барабаны (по две на контур)
      if (core && dA2) this.pipe(ctx, [[L.core.x + 4, L.core.y - 2], [L.core.x + 4, 150], [L.drumA2.x + 20, 150], [L.drumA2.x + 20, L.drumA2.y + L.drumA2.h]], hot, 2);
      if (core && dA1) this.pipe(ctx, [[L.core.x + 2, L.core.y - 2], [L.core.x + 2, 144], [L.drumA1.x + 6, 144], [L.drumA1.x + 6, L.drumA1.y + L.drumA1.h]], hot, 2);
      if (core && dB2) this.pipe(ctx, [[L.core.x + L.core.w - 4, L.core.y - 2], [L.core.x + L.core.w - 4, 150], [L.drumB2.x + 8, 150], [L.drumB2.x + 8, L.drumB2.y + L.drumB2.h]], hot, 2);
      if (core && dB1) this.pipe(ctx, [[L.core.x + L.core.w - 2, L.core.y - 2], [L.core.x + L.core.w - 2, 144], [L.drumB1.x + 22, 144], [L.drumB1.x + 22, L.drumB1.y + L.drumB1.h]], hot, 2);

      // опускные трубы: барабаны → ГЦН
      if (dA1 && pL) this.pipe(ctx, [[L.drumA1.x + 12, L.drumA1.y + L.drumA1.h], [L.drumA1.x + 12, 182]], cold, 2);
      if (dA2 && pL) this.pipe(ctx, [[L.drumA2.x + 24, L.drumA2.y + L.drumA2.h], [L.drumA2.x + 24, 182]], cold, 2);
      if (dB1 && pR) this.pipe(ctx, [[L.drumB1.x + 12, L.drumB1.y + L.drumB1.h], [L.drumB1.x + 12, 182]], cold, 2);
      if (dB2 && pR) this.pipe(ctx, [[L.drumB2.x + 24, L.drumB2.y + L.drumB2.h], [L.drumB2.x + 24, 182]], cold, 2);

      // напор ГЦН → низ зоны
      if (core && pL) this.pipe(ctx, [[L.pumpsL.x + 26, 200], [L.core.x - 6, 200], [L.core.x - 6, L.core.y + L.core.h + 4]], cold, 2);
      if (core && pR) this.pipe(ctx, [[L.pumpsR.x + 2, 200], [L.core.x + L.core.w + 6, 200], [L.core.x + L.core.w + 6, L.core.y + L.core.h + 4]], cold, 2);

      // пар: два коллектора, по одному на контур
      if (dA1 || dA2) {
        this.pipe(ctx, [[L.drumA1.x + 8, L.drumA1.y], [L.drumA1.x + 8, 124], [210, 124], [210, 172]], steam, 2);
        if (dA2) this.pipe(ctx, [[L.drumA2.x + 6, L.drumA2.y], [L.drumA2.x + 6, 128], [214, 128], [214, 172]], steam, 2);
      }
      if (dB1 || dB2) {
        this.pipe(ctx, [[L.drumB1.x + 20, L.drumB1.y], [L.drumB1.x + 20, 124], [220, 124], [220, 172]], steam, 2);
        if (dB2) this.pipe(ctx, [[L.drumB2.x + 22, L.drumB2.y], [L.drumB2.x + 22, 128], [224, 128], [224, 172]], steam, 2);
      }

      // питательная вода: деаэратор → барабаны
      if ((dA2 || dB2) && sim.damage.deaerator > 0.001) {
        this.pipe(ctx, [[L.deaer.x + 2, 158], [192, 158], [192, 156], [150, 156]], cold, 2);
      }
    }

    drawAnnex(ctx, sim) {
      const x = L.annex.x, y = L.annex.y, w = L.annex.w, h = L.annex.h;
      this.fill(ctx, 'concrete', x, y, w, h);
      this.edge(ctx, x, y, w, h, true);
      this.fill(ctx, 'roof', x - 1, y - 3, w + 2, 3);

      // БЩУ
      this.fill(ctx, 'concreteDark', x + 3, y + 3, w - 6, 27);
      ctx.strokeStyle = '#10151a';
      ctx.strokeRect(x + 3.5, y + 3.5, w - 7, 26);
      if (sim.damage.bshu > 0.001) {
        ctx.fillStyle = 'rgba(126,200,227,0.55)';
        ctx.fillRect(x + 5, y + 6, w - 10, 6);
        ctx.fillStyle = '#7d858d';
        for (let i = 0; i < 4; i++) ctx.fillRect(x + 5 + i * 7, y + 16, 5, 3);
        ctx.fillStyle = '#c9a33a';
        ctx.fillRect(x + 5, y + 21, 8, 2);
        if (sim.scram) {
          ctx.fillStyle = 'rgba(224,82,82,' + (0.35 + 0.25 * Math.sin(this.t * 8)) + ')';
          ctx.fillRect(x + 3, y + 3, w - 6, 27);
        }
      } else {
        this.rubble(ctx, x + 4, y + 8, w - 8, 18);
      }

      // дизельная
      const dy = y + 32;
      this.fill(ctx, 'metal', x + 3, dy, w - 6, 14);
      ctx.fillStyle = '#2b3037';
      ctx.fillRect(x + 4, dy + 2, w - 8, 10);
      if (sim.damage.diesel > 0.001) {
        for (let i = 0; i < 2; i++) {
          ctx.fillStyle = sim.damage.diesel > 0.4 ? '#7e8893' : '#4a4643';
          ctx.fillRect(x + 6 + i * 12, dy + 4, 10, 7);
          ctx.fillStyle = sim.diesel && sim.damage.diesel > 0.4 ? '#58c47a' : '#5a3a3a';
          ctx.fillRect(x + 7 + i * 12, dy + 5, 2, 2);
        }
        if (sim.diesel && sim.damage.diesel > 0.4) {
          ctx.fillStyle = 'rgba(88,196,122,0.22)';
          ctx.fillRect(x + 3, dy, w - 6, 14);
        }
      } else {
        this.rubble(ctx, x + 5, dy + 3, w - 10, 9);
      }
    }

    drawDeaerator(ctx, sim) {
      const x = L.deaer.x, y = L.deaer.y, w = L.deaer.w, h = L.deaer.h;
      // опорная эстакада
      ctx.fillStyle = '#4b545e';
      for (let i = 0; i < 5; i++) ctx.fillRect(x + 8 + i * 26, y + h - 2, 3, 4);
      ctx.fillRect(x + 2, y + h + 2, w - 4, 2);

      if (sim.damage.deaerator <= 0.001) {
        ctx.fillStyle = '#20262c';
        ctx.fillRect(x + 4, y + 4, w - 8, h - 4);
        this.rubble(ctx, x + 6, y + 8, w - 12, 8);
        return;
      }

      // две горизонтальные ёмкости деаэраторов
      for (let i = 0; i < 2; i++) {
        const dx = x + 8 + i * 58;
        ctx.fillStyle = '#8d99a5';
        ctx.fillRect(dx, y + 4, 48, 10);
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(dx, y + 5, 48, 2);
        ctx.strokeStyle = '#4f5a65';
        ctx.strokeRect(dx + 0.5, y + 4.5, 47, 9);
        ctx.fillStyle = 'rgba(80,150,190,0.45)';
        ctx.fillRect(dx + 1, y + 11, 46, 2);
        // пар и вода
        ctx.strokeStyle = '#c46a3a';
        ctx.beginPath(); ctx.moveTo(dx + 8, y + 4); ctx.lineTo(dx + 8, y - 2); ctx.stroke();
        ctx.strokeStyle = '#4f86b8';
        ctx.beginPath(); ctx.moveTo(dx + 40, y + 14); ctx.lineTo(dx + 40, y + 18); ctx.stroke();
      }
      // площадка и перила
      ctx.fillStyle = '#6d757f';
      ctx.fillRect(x + 2, y + h - 2, w - 4, 2);
      ctx.strokeStyle = 'rgba(150,158,168,0.55)';
      for (let i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.moveTo(x + 6 + i * 15, y - 2);
        ctx.lineTo(x + 6 + i * 15, y + 3);
        ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(x + 4, y - 2); ctx.lineTo(x + w - 4, y - 2); ctx.stroke();
      // пар из деаэраторов
      if (sim.damage.deaerator < 0.55) {
        for (let i = 0; i < 2; i++) {
          ctx.fillStyle = 'rgba(240,248,255,' + (0.12 + 0.08 * Math.sin(this.t * 3 + i)) + ')';
          ctx.beginPath();
          ctx.arc(x + 26 + i * 60, y - 9, 7 + i, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    drawLab(ctx, sim) {
      const x = L.lab.x, y = L.lab.y, w = L.lab.w, h = L.lab.h;
      // тень и корпус
      ctx.fillStyle = 'rgba(20,24,30,0.22)';
      ctx.fillRect(x + 3, 208, w, 3);
      this.fill(ctx, 'concrete', x, y, w, h);
      this.edge(ctx, x, y, w, h, true);
      this.fill(ctx, 'roof', x - 1, y - 5, w + 2, 6);
      this.edge(ctx, x - 1, y - 5, w + 2, 6);

      // три этажа
      ctx.strokeStyle = 'rgba(90,96,104,0.35)';
      for (let f = 1; f < 3; f++) {
        ctx.beginPath();
        ctx.moveTo(x + 4, y + f * 20);
        ctx.lineTo(x + w - 4, y + f * 20);
        ctx.stroke();
      }

      // окна
      const lit = sim.powered();
      for (let f = 0; f < 3; f++) {
        for (let i = 0; i < 6; i++) {
          const wx = x + 10 + i * 15;
          const wy = y + 7 + f * 20;
          ctx.fillStyle = lit ? (this.hash(i + f * 7, 3) > 0.35 ? 'rgba(255,224,150,0.65)' : '#39424c') : '#20262c';
          ctx.fillRect(wx, wy, 8, 5);
          ctx.strokeStyle = 'rgba(20,24,30,0.6)';
          ctx.strokeRect(wx + 0.5, wy + 0.5, 7, 4);
        }
      }

      // вход и крыльцо
      this.fill(ctx, 'concreteDark', x + 46, y + h - 14, 16, 14);
      ctx.fillStyle = '#d8b24a';
      ctx.fillRect(x + 48, y + h - 12, 12, 2);
      ctx.fillStyle = '#8b95a1';
      ctx.font = '5px Consolas, monospace';
      ctx.fillText('АБК', x + 14, y + 12);
      ctx.fillStyle = '#5b6672';

      // антенна и кабельная стойка
      ctx.strokeStyle = '#5b6672';
      ctx.beginPath();
      ctx.moveTo(x + w - 16, y - 5);
      ctx.lineTo(x + w - 16, y - 28);
      ctx.moveTo(x + w - 20, y - 20);
      ctx.lineTo(x + w - 12, y - 20);
      ctx.stroke();
      ctx.fillStyle = '#e05252';
      ctx.fillRect(x + w - 18, y - 29, 4, 2);

      if (sim.damage.lab <= 0.001) {
        ctx.fillStyle = 'rgba(20,24,30,0.55)';
        ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
      }
    }

    drawBasement(ctx, sim) {
      const b = L.base;
      // разрез грунта
      ctx.fillStyle = '#3b2a1c';
      ctx.fillRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
      ctx.fillStyle = 'rgba(15,18,22,0.65)';
      ctx.fillRect(b.x, b.y, b.w, b.h);

      // бетонные стены и плиты
      this.fill(ctx, 'concreteDark', b.x, b.y, b.w, 4);
      this.fill(ctx, 'concreteDark', b.x, b.y, 4, b.h);
      this.fill(ctx, 'concreteDark', b.x + b.w - 4, b.y, 4, b.h);
      this.fill(ctx, 'steel', b.x + 4, b.y + b.h - 6, b.w - 8, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(b.x + 4, b.y + 4, b.w - 8, b.h - 10);

      // технический этаж: балки, колонны, лотки
      ctx.fillStyle = '#303a45';
      for (let x = b.x + 12; x < b.x + b.w - 8; x += 34) {
        ctx.fillRect(x, b.y + 4, 3, 34);
      }
      ctx.fillStyle = '#232b34';
      ctx.fillRect(b.x + 4, b.y + 34, b.w - 8, 3);
      ctx.fillRect(b.x + 4, b.y + 44, b.w - 8, 2);
      ctx.fillStyle = '#4b545e';
      for (let x = b.x + 10; x < b.x + b.w - 10; x += 18) {
        ctx.fillRect(x, b.y + 12, 10, 2);
      }
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = ['#b8443c', '#3c7fb8', '#d8b24a', '#4f9a5a'][i];
        ctx.fillRect(b.x + 10, b.y + 18 + i * 3, b.w - 20, 1);
      }
      // проход и ограждение
      ctx.fillStyle = '#1a222b';
      ctx.fillRect(b.x + 8, b.y + 48, b.w - 16, 8);
      ctx.strokeStyle = '#59636e';
      for (let x = b.x + 12; x < b.x + b.w - 12; x += 12) {
        ctx.beginPath(); ctx.moveTo(x, b.y + 48); ctx.lineTo(x, b.y + 54); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(b.x + 8, b.y + 48); ctx.lineTo(b.x + b.w - 8, b.y + 48); ctx.stroke();
      ctx.fillStyle = '#7f8b98';
      ctx.font = '6px Consolas, monospace';
      ctx.fillText('ПОДЗЕМНАЯ ЧАСТЬ · отм. −6.00', b.x + 10, b.y + 28);

      // шахта и лестница из реакторного зала
      const sx = 70;
      ctx.fillStyle = '#0b0f14';
      ctx.fillRect(sx, 210, 14, 38);
      ctx.strokeStyle = '#6d757f';
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(sx + 3, 214 + i * 5);
        ctx.lineTo(sx + 11, 214 + i * 5);
        ctx.stroke();
      }
      ctx.fillStyle = '#3a4450';
      ctx.fillRect(sx + 12, 210, 2, 38);

      // три помещения
      const rooms = [
        { id: 'cable', r: L.cable, name: 'КАБЕЛЬНЫЙ ТОННЕЛЬ' },
        { id: 'water', r: L.water, name: 'ВОДОПОДГОТОВКА' },
        { id: 'eccs', r: L.eccs, name: 'САОЗ' }
      ];
      for (let i = 0; i < rooms.length; i++) {
        const room = rooms[i];
        const r = room.r;
        const structural = clamp(sim.structure.base, 0.02, 1);
        const hp = Math.min(sim.damage[room.id], structural);
        const vis = clamp(Math.max(1 - hp, (1 - structural) * 2.5), 0, 1);
        const dead = hp <= 0.001;
        ctx.fillStyle = dead ? '#171313' : '#121820';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.strokeStyle = '#3d4652';
        ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);

        // перегородки и пол
        ctx.fillStyle = '#2b333d';
        ctx.fillRect(r.x, r.y + r.h - 3, r.w, 2);
        ctx.fillStyle = '#d7e1eb';
        ctx.font = '6px Consolas, monospace';
        ctx.fillText(room.name, r.x + 4, r.y + 10);
        ctx.fillStyle = '#8fa0b0';
        ctx.font = '5px Consolas, monospace';
        const sub = room.id === 'cable' ? 'лотки 4 × 18' : room.id === 'water' ? 'фильтры · 2 линии' : 'гидроаккумуляторы · 3';
        ctx.fillText(sub, r.x + 4, r.y + 18);
        // лампа помещения
        ctx.fillStyle = 'rgba(255,226,150,0.75)';
        ctx.fillRect(r.x + r.w / 2 - 3, r.y + 2, 6, 1);

        if (dead) {
          this.rubble(ctx, r.x + 4, r.y + 18, r.w - 8, r.h - 24);
          ctx.fillStyle = 'rgba(20,16,16,0.55)';
          ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
          continue;
        }

        if (room.id === 'cable') {
          // кабельные лотки
          for (let k = 0; k < 4; k++) {
            const yy = r.y + 22 + k * 7;
            ctx.fillStyle = '#4b545e';
            ctx.fillRect(r.x + 4, yy, r.w - 8, 2);
            for (let c = 0; c < 9; c++) {
              ctx.fillStyle = ['#b8443c', '#3c7fb8', '#d8b24a', '#4f9a5a'][(c + k) % 4];
              ctx.fillRect(r.x + 6 + c * 10, yy - 1, 7, 1);
            }
          }
        } else if (room.id === 'water') {
          // ёмкости и фильтры
          for (let k = 0; k < 2; k++) {
            const tx = r.x + 8 + k * 34;
            ctx.fillStyle = '#4f86b8';
            ctx.fillRect(tx, r.y + 20, 22, 20);
            ctx.fillStyle = 'rgba(180,235,255,0.4)';
            ctx.fillRect(tx, r.y + 22, 22, 2);
            ctx.strokeStyle = '#2f4a5c';
            ctx.strokeRect(tx + 0.5, r.y + 20.5, 21, 19);
            ctx.fillStyle = '#8d99a5';
            ctx.fillRect(tx + 4, r.y + 42, 14, 4);
          }
        } else {
          // гидроаккумуляторы САОЗ
          for (let k = 0; k < 3; k++) {
            const ax = r.x + 8 + k * 28;
            ctx.fillStyle = '#6d8f5a';
            ctx.fillRect(ax, r.y + 20, 8, 22);
            ctx.fillStyle = 'rgba(180,220,160,0.35)';
            ctx.fillRect(ax + 1, r.y + 21, 2, 20);
            ctx.strokeStyle = '#35482c';
            ctx.strokeRect(ax + 0.5, r.y + 20.5, 7, 21);
            ctx.strokeStyle = '#4f86b8';
            ctx.beginPath();
            ctx.moveTo(ax + 4, r.y + 42);
            ctx.lineTo(ax + 4, r.y + 45);
            ctx.stroke();
          }
          ctx.fillStyle = '#c9a33a';
          ctx.fillRect(r.x + 8, r.y + 44, 12, 3);
        }

        // повреждённое оборудование: видно до общего оверлея
        if (vis > 0.1) {
          if (room.id === 'cable') {
            ctx.fillStyle = 'rgba(10,12,15,0.7)';
            for (let k = 0; k < 4; k++) {
              if (this.hash(k + 2, 4) > 0.35) {
                ctx.fillRect(r.x + 8 + k * 21, r.y + 20 + k * 7, 14, 5);
              }
            }
            ctx.strokeStyle = 'rgba(20,22,25,0.8)';
            for (let k = 0; k < 3; k++) {
              ctx.beginPath();
              ctx.moveTo(r.x + 12 + k * 28, r.y + 22);
              ctx.bezierCurveTo(r.x + 20 + k * 22, r.y + 30, r.x + 16 + k * 28, r.y + 40, r.x + 24 + k * 24, r.y + 46);
              ctx.stroke();
            }
          } else if (room.id === 'water') {
            ctx.fillStyle = 'rgba(16,28,36,0.55)';
            ctx.fillRect(r.x + 4, r.y + 18, r.w - 8, r.h - 22);
            ctx.fillStyle = 'rgba(70,140,180,0.45)';
            ctx.fillRect(r.x + 6, r.y + r.h - 8, r.w - 12, 4);
            ctx.strokeStyle = 'rgba(10,16,20,0.8)';
            for (let k = 0; k < 4; k++) {
              ctx.beginPath();
              ctx.moveTo(r.x + 10 + k * 18, r.y + 20);
              ctx.lineTo(r.x + 14 + k * 18, r.y + 34);
              ctx.lineTo(r.x + 12 + k * 18, r.y + 44);
              ctx.stroke();
            }
          } else {
            ctx.fillStyle = 'rgba(10,14,12,0.55)';
            ctx.fillRect(r.x + 4, r.y + 18, r.w - 8, r.h - 22);
            ctx.strokeStyle = 'rgba(15,20,18,0.85)';
            for (let k = 0; k < 3; k++) {
              ctx.beginPath();
              ctx.moveTo(r.x + 12 + k * 28, r.y + 20);
              ctx.lineTo(r.x + 15 + k * 28, r.y + 34);
              ctx.lineTo(r.x + 13 + k * 28, r.y + 45);
              ctx.stroke();
            }
            ctx.fillStyle = 'rgba(180,210,225,0.14)';
            ctx.beginPath(); ctx.arc(r.x + 22, r.y + 32, 7, 0, Math.PI * 2); ctx.fill();
          }
        }

        // красная лампа / питание
        ctx.fillStyle = sim.powered() ? '#58c47a' : '#e05252';
        ctx.fillRect(r.x + r.w - 7, r.y + 4, 2, 2);
        if (vis > 0.15) {
          const blink = 0.45 + 0.4 * Math.sin(this.t * 8);
          ctx.fillStyle = 'rgba(224,60,60,' + blink + ')';
          ctx.fillRect(r.x + r.w - 12, r.y + 3, 3, 3);
        }

        // видимые повреждения помещения
        if (vis > 0.02) {
          ctx.save();
          ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
          const d = vis;
          ctx.strokeStyle = 'rgba(8,10,12,' + Math.min(0.9, 0.3 + d * 0.9) + ')';
          ctx.lineWidth = 1;
          for (let k = 0; k < Math.round(d * 14) + 1; k++) {
            let cx2 = r.x + 4 + this.hash(k + 2, 8) * (r.w - 8);
            let cy2 = r.y + 4 + this.hash(k + 7, 4) * (r.h - 8);
            ctx.beginPath(); ctx.moveTo(cx2, cy2);
            for (let q = 0; q < 3; q++) {
              cx2 += (this.hash(k + q, 5) - 0.5) * 10;
              cy2 += 4 + this.hash(k + q, 9) * 5;
              ctx.lineTo(cx2, cy2);
            }
            ctx.stroke();
          }
          if (d > 0.12) {
            ctx.fillStyle = 'rgba(16,19,23,' + (0.1 + d * 0.42) + ')';
            ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
            for (let k = 0; k < Math.round(d * 22); k++) {
              const bx = r.x + 4 + this.hash(k + 3, 11) * (r.w - 8);
              const by = r.y + 22 + this.hash(k + 5, 13) * (r.h - 28);
              ctx.fillStyle = k % 2 ? '#4a4f55' : '#262b31';
              ctx.fillRect(bx, by, 2 + (k % 3), 1 + (k % 2));
            }
          }
          if (d > 0.55) {
            ctx.fillStyle = 'rgba(9,7,6,0.55)';
            ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
            this.rubble(ctx, r.x + 4, r.y + r.h - 14, r.w - 8, 10);
          }
          ctx.restore();
          // искры/пар у повреждённого оборудования
          const em = Math.round(d * 5);
          for (let k = 0; k < em; k++) {
            const ex = r.x + 8 + this.hash(k + 1, r.x) * (r.w - 16);
            const ey = r.y + 20 + this.hash(k + 6, r.y) * (r.h - 26);
            if (room.id === 'cable') {
              ctx.fillStyle = 'rgba(255,210,90,' + (0.25 + 0.25 * Math.sin(this.t * 9 + k)) + ')';
              ctx.fillRect(ex, ey, 1, 1);
            } else if (room.id === 'water') {
              ctx.fillStyle = 'rgba(190,230,245,0.16)';
              ctx.beginPath(); ctx.arc(ex, ey, 3 + (k % 3), 0, Math.PI * 2); ctx.fill();
            } else {
              ctx.fillStyle = 'rgba(120,135,145,0.18)';
              ctx.beginPath(); ctx.arc(ex, ey, 2 + (k % 2), 0, Math.PI * 2); ctx.fill();
            }
          }
          ctx.fillStyle = hp < 0.35 ? '#ff8f8f' : '#e8b84b';
          ctx.font = '5px Consolas, monospace';
          ctx.fillText(Math.round(hp * 100) + '%', r.x + r.w - 18, r.y + r.h - 5);
        }
      }

      // повреждения несущей части подвала: видны даже без попадания в оборудование
      const bs = sim.structure.base;
      if (bs < 0.96) {
        ctx.save();
        ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
        const bd = 1 - bs;

        // трещины по стенам и потолку
        ctx.strokeStyle = 'rgba(8,10,12,' + Math.min(0.85, 0.25 + bd) + ')';
        ctx.lineWidth = 1;
        for (let k = 0; k < Math.round(bd * 16) + 2; k++) {
          let cx2 = b.x + 6 + this.hash(k + 3, 10) * (b.w - 12);
          let cy2 = b.y + 4 + this.hash(k + 8, 2) * 12;
          ctx.beginPath(); ctx.moveTo(cx2, cy2);
          for (let q = 0; q < 4; q++) {
            cx2 += (this.hash(k + q, 7) - 0.5) * 12;
            cy2 += 4 + this.hash(k + q, 14) * 6;
            ctx.lineTo(cx2, cy2);
          }
          ctx.stroke();
        }

        // пыль и мелкие обломки
        for (let k = 0; k < Math.round(bd * 24); k++) {
          const dx = b.x + 6 + this.hash(k + 1, 4) * (b.w - 12);
          const dy = b.y + 10 + this.hash(k + 6, 9) * (b.h - 16);
          ctx.fillStyle = k % 2 ? 'rgba(125,133,141,0.28)' : 'rgba(70,76,84,0.35)';
          ctx.fillRect(dx, dy, 1 + (k % 2), 1);
        }

        // даже при лёгком ударе: пыль, крошка, аварийные лампы
        for (let k = 0; k < 10; k++) {
          ctx.fillStyle = 'rgba(150,145,130,' + (0.04 + bd * 0.12) + ')';
          ctx.beginPath();
          ctx.arc(b.x + 20 + k * 28, b.y + 24 + Math.sin(this.t * 0.7 + k) * 4, 7 + (k % 4) * 2, 0, Math.PI * 2);
          ctx.fill();
        }
        for (let k = 0; k < 14; k++) {
          const dx = b.x + 6 + this.hash(k + 4, 12) * (b.w - 12);
          const dy = b.y + 74 + this.hash(k + 8, 5) * 26;
          ctx.fillStyle = k % 2 ? '#5b6066' : '#343a40';
          ctx.fillRect(dx, dy, 2 + (k % 3), 1 + (k % 2));
        }
        ctx.fillStyle = 'rgba(55,42,29,0.85)';
        for (let k = 0; k < 7; k++) {
          ctx.fillRect(b.x + 4 + (k % 2) * (b.w - 8), b.y + 18 + k * 12, 4, 4);
        }
        if (bs < 0.97) {
          const blink2 = 0.35 + 0.35 * Math.sin(this.t * 7);
          ctx.fillStyle = 'rgba(224,60,60,' + blink2 + ')';
          ctx.fillRect(b.x + 8, b.y + 4, 3, 2);
          ctx.fillRect(b.x + b.w - 11, b.y + 4, 3, 2);
        }

        if (bs < 0.78) {
          // просевшие балки и разрывы у стен
          ctx.strokeStyle = 'rgba(28,33,39,0.9)';
          ctx.lineWidth = 2;
          for (let k = 0; k < 4; k++) {
            const y0 = b.y + 12 + k * 24;
            ctx.beginPath();
            ctx.moveTo(b.x + 6, y0);
            ctx.lineTo(b.x + b.w * 0.45, y0 + 7 + k * 2);
            ctx.lineTo(b.x + b.w - 6, y0 + 2);
            ctx.stroke();
          }
          ctx.fillStyle = 'rgba(52,40,28,0.75)';
          for (let k = 0; k < 5; k++) {
            ctx.fillRect(b.x + 4 + k * 62, b.y + 6 + (k % 2) * 14, 8, 5);
          }
        }

        if (bs < 0.45) {
          // крупные завалы и вода на полу
          ctx.fillStyle = 'rgba(12,9,7,0.55)';
          ctx.fillRect(b.x + 2, b.y + 6, b.w - 4, b.h - 10);
          for (let k = 0; k < 6; k++) {
            const rx = b.x + 8 + this.hash(k + 2, 3) * (b.w - 16);
            const ry = b.y + 74 + this.hash(k + 5, 6) * 24;
            ctx.fillStyle = k % 2 ? '#6f757b' : '#4a5057';
            ctx.fillRect(rx, ry, 7 + (k % 6), 3 + (k % 4));
          }
          ctx.fillStyle = 'rgba(45,90,110,0.28)';
          ctx.fillRect(b.x + 8, b.y + 98, b.w - 16, 5);
        }

        if (bs < 0.7) {
          // аварийное освещение и дым
          const blink = 0.3 + 0.35 * Math.sin(this.t * 7);
          ctx.fillStyle = 'rgba(224,60,60,' + blink + ')';
          ctx.fillRect(b.x + 8, b.y + 4, 3, 2);
          ctx.fillRect(b.x + b.w - 11, b.y + 4, 3, 2);
          for (let k = 0; k < 4; k++) {
            ctx.fillStyle = 'rgba(50,52,56,' + (0.08 + bd * 0.08) + ')';
            ctx.beginPath();
            ctx.arc(b.x + 40 + k * 76, b.y + 30 + Math.sin(this.t + k) * 5, 12 + k * 3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // трубы из верхних помещений в подвал
      this.pipe(ctx, [[210, 210], [210, 246]], '#4f86b8', 2);
      this.pipe(ctx, [[252, 210], [252, 246]], '#c46a3a', 2);
      this.pipe(ctx, [[70, 248], [70, 210]], '#4b545e', 1);

      // нижняя отметка: дренаж, пожарный водовод, кабельные вводы
      this.fill(ctx, 'steel', b.x + 6, 300, b.w - 12, 3);
      ctx.fillStyle = '#1b232b';
      ctx.fillRect(b.x + 10, 306, b.w - 20, 8);
      ctx.fillStyle = '#2f4a5c';
      ctx.fillRect(b.x + 10, 308, b.w - 20, 2);
      ctx.fillStyle = '#b8443c';
      ctx.fillRect(b.x + 10, 318, b.w - 20, 2);
      for (let x = b.x + 22; x < b.x + b.w - 12; x += 38) {
        ctx.fillStyle = '#4b545e';
        ctx.fillRect(x, 310, 3, 12);
        ctx.fillStyle = '#d8b24a';
        ctx.fillRect(x - 1, 317, 5, 1);
      }
      ctx.fillStyle = '#65727f';
      ctx.font = '5px Consolas, monospace';
      ctx.fillText('ДРЕНАЖ', b.x + 140, 313);
      ctx.fillText('ПОЖАРНЫЙ ВОДОВОД', b.x + 230, 325);

      // трещины при повреждении конструкции
      const st = sim.structure.base;
      if (st < 0.86) {
        ctx.strokeStyle = 'rgba(10,12,15,' + Math.min(0.8, 0.2 + (1 - st) * 0.7) + ')';
        for (let i = 0; i < Math.round((1 - st) * 9); i++) {
          let x = b.x + 8 + this.hash(i + 4, 2) * (b.w - 16);
          let y = b.y + 8 + this.hash(i + 9, 7) * (b.h - 16);
          ctx.beginPath();
          ctx.moveTo(x, y);
          for (let k = 0; k < 4; k++) {
            x += (this.hash(i + k, 3) - 0.5) * 8;
            y += 5;
            ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
    }

    drawTurbineHall(ctx, sim) {
      const x = L.turb.x, y = L.turb.y, w = L.turb.w, h = L.turb.h;
      ctx.fillStyle = 'rgba(20,24,30,0.22)';
      ctx.fillRect(x + 3, 208, w, 3);

      this.fill(ctx, 'concrete', x, y, w, h);
      this.edge(ctx, x, y, w, h, true);
      this.hazard(ctx, x + 2, y + h - 5, w - 4);
      this.fill(ctx, 'roof', x - 1, y - 4, w + 2, 5);

      // швы панелей
      ctx.strokeStyle = 'rgba(90,96,104,0.28)';
      for (let px = x + 18; px < x + w; px += 18) {
        ctx.beginPath(); ctx.moveTo(px, y + 2); ctx.lineTo(px, y + h - 2); ctx.stroke();
      }

      // вентиляция на крыше
      for (let i = 0; i < 4; i++) {
        this.fill(ctx, 'metal', x + 14 + i * 26, y - 9, 9, 6);
        ctx.fillStyle = '#4b545e';
        ctx.fillRect(x + 16 + i * 26, y - 7, 5, 1);
      }

      // вырез
      this.fill(ctx, 'concreteDark', x + 4, y + 5, w - 8, h - 10);
      ctx.strokeStyle = '#10151a';
      ctx.strokeRect(x + 4.5, y + 5.5, w - 9, h - 11);

      // лампы
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = 'rgba(255,226,150,0.8)';
        ctx.fillRect(x + 18 + i * 22, y + 8, 2, 1);
        ctx.fillStyle = 'rgba(255,220,140,0.08)';
        ctx.fillRect(x + 16 + i * 22, y + 8, 6, 8);
      }

      // панели стен
      ctx.strokeStyle = 'rgba(120,128,138,0.2)';
      for (let px = x + 12; px < x + w - 8; px += 14) {
        ctx.beginPath();
        ctx.moveTo(px, y + 6);
        ctx.lineTo(px, y + h - 6);
        ctx.stroke();
      }

      // питательные насосы и подогреватели
      for (let i = 0; i < 2; i++) {
        const dx = x + 5 + i * 8;
        ctx.fillStyle = '#4f86b8';
        ctx.fillRect(dx, y + 8, 5, 11);
        ctx.fillStyle = 'rgba(180,235,255,0.35)';
        ctx.fillRect(dx, y + 9, 5, 2);
        ctx.strokeStyle = '#2f4a5c';
        ctx.strokeRect(dx + 0.5, y + 8.5, 4, 10);
      }

      // фундаменты турбоагрегатов
      this.fill(ctx, 'concrete', 218, 192, 52, 12);
      this.fill(ctx, 'concrete', 272, 192, 52, 12);
      this.edge(ctx, 218, 192, 52, 3);
      this.edge(ctx, 272, 192, 52, 3);

      // мостовой кран
      ctx.strokeStyle = 'rgba(150,158,168,0.6)';
      ctx.beginPath();
      ctx.moveTo(x + 6, y + 7);
      ctx.lineTo(x + w - 8, y + 7);
      ctx.stroke();
      ctx.fillStyle = '#8f979f';
      ctx.fillRect(x + 34, y + 7, 8, 3);

      // кабельные лотки и трубопроводы по стене
      ctx.strokeStyle = 'rgba(120,128,138,0.5)';
      ctx.beginPath();
      ctx.moveTo(x + 6, y + 12);
      ctx.lineTo(x + 18, y + 12);
      ctx.moveTo(x + 6, y + 15);
      ctx.lineTo(x + 18, y + 15);
      ctx.stroke();

      // пол и жёлтая разметка
      this.fill(ctx, 'steel', x + 4, 203, w - 8, 2);

      // два турбогенератора
      if (sim.damage.turbine1 > 0.001) this.turbineSet(ctx, 220, 186, sim.damage.turbine1, this.rot, sim);
      else this.rubble(ctx, 220, 186, 26, 8);
      if (sim.damage.turbine2 > 0.001) this.turbineSet(ctx, 274, 186, sim.damage.turbine2, this.rot2, sim);
      else this.rubble(ctx, 274, 186, 26, 8);

      // конденсаторы и трубы
      this.fill(ctx, 'steel', 220, 196, 48, 8);
      this.fill(ctx, 'steel', 274, 196, 48, 8);
      ctx.fillStyle = 'rgba(90,170,210,0.5)';
      ctx.fillRect(222, 198, 44, 2);
      ctx.fillRect(276, 198, 44, 2);

      // щиты
      this.fill(ctx, 'metal', 306, 176, 12, 8);
      ctx.fillStyle = 'rgba(126,200,227,0.6)';
      ctx.fillRect(308, 178, 8, 3);

      // паровая линия вдоль зала
      this.pipe(ctx, [[x + 6, y + 2], [x + w - 8, y + 2]], '#d8d2c0', 2);
    }

    turbineSet(ctx, x, y, hp, rot, sim) {
      // турбина
      this.fill(ctx, hp > 0.4 ? 'metal' : 'steel', x, y, 26, 8);
      this.edge(ctx, x, y, 26, 8);
      ctx.save();
      ctx.translate(x + 13, y + 4);
      ctx.rotate(rot);
      ctx.strokeStyle = '#dfe5ea';
      ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(i * 1.57) * 7, Math.sin(i * 1.57) * 3);
        ctx.stroke();
      }
      ctx.restore();

      // генератор
      this.fill(ctx, hp > 0.4 ? 'drum' : 'steel', x + 28, y - 1, 18, 10);
      this.edge(ctx, x + 28, y - 1, 18, 10);
      ctx.fillStyle = 'rgba(80,66,26,0.45)';
      for (let i = 0; i < 4; i++) ctx.fillRect(x + 30 + i * 4, y + 1, 1, 6);
      ctx.fillStyle = '#5b6672';
      ctx.beginPath(); ctx.arc(x + 46, y + 4, 2.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#9aa5b1'; ctx.stroke();

      // паровая труба
      this.pipe(ctx, [[x + 12, y + 8], [x + 12, y + 12]], '#d8d2c0', 2);
    }

    drawVent(ctx, sim) {
      const x = L.vent.x, y = L.vent.y, w = L.vent.w, h = L.vent.h;
      if (sim.damage.vent <= 0.001) {
        this.fill(ctx, 'concrete', x, y + h * 0.68, w, h * 0.32);
        this.rubble(ctx, x - 2, y + h - 8, w + 4, 8);
        return;
      }
      this.fill(ctx, 'concrete', x, y, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(x, y, 2, h);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x + w - 2, y, 2, h);
      // красные полосы
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = '#b8443c';
        ctx.fillRect(x, y + 20 + i * 26, w, 4);
      }
      this.edge(ctx, x, y, w, h);
      this.fill(ctx, 'concrete', x - 2, y + h - 6, w + 4, 6);
      this.edge(ctx, x - 2, y + h - 6, w + 4, 6);
      ctx.fillStyle = '#5b626b';
      ctx.fillRect(x - 1, y - 2, w + 2, 3);
    }

    drawTowers(ctx, sim) {
      this.tower(ctx, L.tow1.x, L.tow1.w, L.tow1.h, sim.damage.tower1);
      this.tower(ctx, L.tow2.x, L.tow2.w, L.tow2.h, sim.damage.tower2);
    }

    tower(ctx, x, w, h, hp) {
      const top = GY - h;
      const topW = w * 0.44;
      const lean = (1 - hp) * 22;
      const broken = hp < 0.32;
      const cut = broken ? GY - h * 0.42 : top;

      ctx.beginPath();
      ctx.moveTo(x, GY);
      ctx.bezierCurveTo(x + w * 0.12, GY - h * 0.42, x + (w - topW) / 2 + lean * 0.4, GY - h * 0.76, x + (w - topW) / 2 + lean, cut);
      ctx.lineTo(x + (w + topW) / 2 + lean, cut);
      ctx.bezierCurveTo(x + w - (w - topW) / 2 + lean * 0.4, GY - h * 0.76, x + w - w * 0.12, GY - h * 0.42, x + w, GY);
      ctx.closePath();
      ctx.save();
      ctx.clip();
      this.fill(ctx, 'tower', x - 2, top - 2, w + 4, h + 4);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(x + 4, top, 5, h);
      ctx.fillStyle = 'rgba(30,34,40,0.22)';
      ctx.fillRect(x + w - 12, top, 9, h);
      ctx.strokeStyle = 'rgba(90,98,108,0.5)';
      for (let yy = top + 8; yy < GY; yy += 9) {
        ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x + w, yy); ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = '#5b626b';
      ctx.stroke();

      // вертикальные рёбра и верхнее кольцо
      ctx.strokeStyle = 'rgba(90,98,108,0.45)';
      for (let i = 1; i < 4; i++) {
        const k = i / 4;
        const tx = x + (w - topW) / 2 + topW * k + lean;
        const bx = x + w * k;
        ctx.beginPath();
        ctx.moveTo(tx, cut);
        ctx.bezierCurveTo(tx - 2, GY - h * 0.7, bx - 2, GY - h * 0.35, bx, GY);
        ctx.stroke();
      }
      ctx.fillStyle = '#7d858d';
      ctx.fillRect(x + (w - topW) / 2 + lean - 1, cut - 2, topW + 2, 3);
      ctx.fillStyle = 'rgba(24,28,34,0.5)';
      ctx.beginPath();
      ctx.ellipse(x + w / 2 + lean, cut, topW * 0.32, 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(40,46,54,0.35)';
      ctx.fillRect(x + 1, GY - 3, w - 2, 2);

      if (broken) {
        ctx.strokeStyle = '#2e3339';
        ctx.beginPath();
        ctx.moveTo(x + 3, cut);
        ctx.lineTo(x + w * 0.3, cut - 9);
        ctx.lineTo(x + w * 0.55, cut + 3);
        ctx.lineTo(x + w * 0.8, cut - 7);
        ctx.lineTo(x + w - 3, cut + 1);
        ctx.stroke();
        // обломки у основания, в пределах своей площадки
        for (let i = 0; i < 12; i++) {
          const rx = x + 2 + ((i * 37) % (w - 4));
          const ry = GY - 2 - ((i * 13) % 4);
          ctx.fillStyle = i % 2 ? '#8d8f92' : '#a9adb2';
          ctx.fillRect(rx, ry, 2 + (i % 3), 1 + (i % 2));
        }
        return;
      }

      this.fill(ctx, 'steel', x + (w - topW) / 2 + lean - 1, top - 3, topW + 2, 3);
    }

    drawYard(ctx, sim) {
      const x = L.yard.x, y = L.yard.y, w = L.yard.w, h = L.yard.h;
      this.fill(ctx, 'concrete', x, y, w, h);
      this.edge(ctx, x, y, w, h);

      // трансформатор
      if (sim.damage.transformer > 0.001) {
        this.fill(ctx, 'metal', x + 3, y + 12, 20, 16);
        this.edge(ctx, x + 3, y + 12, 20, 16);
        ctx.fillStyle = '#5b6672';
        for (let i = 0; i < 4; i++) ctx.fillRect(x + 5 + i * 4, y + 14, 2, 12);
        ctx.fillStyle = '#d8d2c0';
        for (let i = 0; i < 3; i++) ctx.fillRect(x + 8 + i * 5, y + 8, 1, 5);
      } else {
        ctx.fillStyle = '#2a2622';
        ctx.fillRect(x + 3, y + 12, 20, 16);
        this.rubble(ctx, x + 3, y + 20, 20, 8);
      }

      // опора ЛЭП
      ctx.strokeStyle = '#5b6672';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 12, y - 18);
      ctx.lineTo(x + 15, y + 10);
      ctx.moveTo(x + 20, y - 18);
      ctx.lineTo(x + 17, y + 10);
      ctx.moveTo(x + 12, y - 18);
      ctx.lineTo(x + 20, y - 18);
      ctx.moveTo(x + 13, y - 10);
      ctx.lineTo(x + 19, y - 10);
      ctx.moveTo(x + 14, y - 2);
      ctx.lineTo(x + 19, y - 2);
      ctx.stroke();
      // раскосы
      ctx.beginPath();
      ctx.moveTo(x + 12, y - 18); ctx.lineTo(x + 17, y + 10);
      ctx.moveTo(x + 20, y - 18); ctx.lineTo(x + 15, y + 10);
      ctx.stroke();

      // провода
      ctx.strokeStyle = 'rgba(40,46,54,0.7)';
      ctx.beginPath();
      ctx.moveTo(x + 21, y - 12);
      ctx.quadraticCurveTo(x + 30, y - 10, x + 36, y - 2);
      ctx.stroke();
    }

    drawSitePipes(ctx, sim) {
      // конденсатор → градирни
      this.pipe(ctx, [[268, 202], [330, 202], [330, 196], [350, 196]], '#4f86b8', 2);
      this.pipe(ctx, [[322, 202], [344, 202], [344, 190], [402, 190]], '#4f86b8', 2);
    }

    /* ---------- цвета ---------- */
    coreColor(t, power) {
      const p = clamp(power / 3000, 0, 1);
      const mix = (a, b, k) => {
        const A = a, B = b;
        return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * k) + ',' +
          Math.round(A[1] + (B[1] - A[1]) * k) + ',' +
          Math.round(A[2] + (B[2] - A[2]) * k) + ')';
      };
      if (t < 350) return mix([47, 74, 102], [63, 111, 150], p);
      if (t < 700) return mix([63, 111, 150], [228, 140, 48], (t - 350) / 350);
      if (t < 1200) return mix([228, 140, 48], [224, 62, 48], (t - 700) / 500);
      return mix([224, 62, 48], [255, 238, 170], clamp((t - 1200) / 600, 0, 1));
    }

    // комья земли из воронки
    fractureGroundChunks(x, y, power) {
      const n = Math.round(4 + (power || 1) * 4);
      const cols = ['#6b4a2d', '#7a5837', '#543a22', '#8a6a48'];
      for (let i = 0; i < n; i++) {
        if (this.fragments.length > 250) break;
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
        const spd = 50 + Math.random() * 110 * (power || 1);
        this.fragments.push({
          x: x + (Math.random() - 0.5) * 8, y: Math.min(y, 208) - 2,
          w: 1.5 + Math.random() * 4.5, h: 1.5 + Math.random() * 3.5,
          vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
          rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 9,
          ground: 208, settled: false, mat: 'dirt',
          color: cols[(Math.random() * cols.length) | 0]
        });
      }
    }

    destroyGround(x, y, r) {
      const c = this.cell;
      let added = 0;
      const gx0 = Math.max(0, Math.floor((x - r) / c));
      const gx1 = Math.min(this.gw - 1, Math.floor((x + r) / c));
      const gy0 = Math.max(102, Math.floor((y - r) / c));
      const gy1 = Math.min(this.gh - 1, Math.floor((y + r) / c));
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const cx = gx * c + c / 2;
          const cy = gy * c + c / 2;
          if (cy < 204 || this.inBuilding(cx, cy)) continue;
          const rr = r * (0.78 + 0.22 * this.hash(gx + 11, gy + 5));
          if (Math.hypot(cx - x, cy - y) > rr) continue;
          const idx = gy * this.gw + gx;
          if (this.groundDmg[idx]) {
            if (this.groundDmg[idx] < 3) this.groundDmg[idx]++;
            continue;
          }
          this.groundDmg[idx] = 1;
          added++;
        }
      }
      return added;
    }

    /* ---------- пробоины по сетке 2×2, без наложения ---------- */
    cut(x, y, r) {
      if (x < 4 || x > W - 4 || y < 84) return { cells: 0, ground: false };
      r = r || 9;

      if (y > 204 && !this.inBuilding(x, y)) {
        const added = this.destroyGround(x, y, r + 3);
        this.impact(x, y, r, 'dirt', 1, true);
        this.shake = 5;
        return { cells: added, ground: true };
      }

      // трубу и опоры градирен не вырезаем: бьём компонент, он рушится целиком
      const zone = this.zoneAt(x, y);
      if (zone === 'vent' || ((zone === 'tower1' || zone === 'tower2') && (y > 186 || y < 150))) {
        this.impact(x, y, r, 'concrete', 1);
        this.shake = 5;
        return { cells: 0, ground: false, support: true };
      }

      const c = this.cell;
      const compHere = global.NPP.COMPONENTS.find((k) => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h);
      if (y < 204 && !this.inBuilding(x, y) && !compHere) {
        return { cells: 0, ground: false };
      }
      let added = 0;
      const g = this.mctx;
      g.fillStyle = '#000';
      const gx0 = Math.max(0, Math.floor((x - r) / c));
      const gx1 = Math.min(this.gw - 1, Math.floor((x + r) / c));
      const gy0 = Math.max(0, Math.floor((y - r) / c));
      const gy1 = Math.min(this.gh - 1, Math.floor((y + r) / c));

      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const px = gx * c + c / 2;
          const py = gy * c + c / 2;
          const rr = r * (0.86 + 0.14 * this.hash(gx + 3, gy + 7));
          if (Math.hypot(px - x, py - y) > rr) continue;
          const idx = gy * this.gw + gx;
          if (this.dmg[idx]) continue;
          this.dmg[idx] = 1;
          g.fillRect(gx * c, gy * c, c, c);
          added++;
        }
      }

      if (added > 0) {
        const comp = global.NPP.COMPONENTS.find((k) => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h);
        this.impact(x, y, r, comp ? comp.id : 'concrete', added);
        this.rebuildHoleEdges();
        this.shake = 6;
      }
      return { cells: added, ground: false };
    }

    impact(x, y, r, mat, power, ground) {
      const p = Math.max(0.4, Math.min(3, (power || 4) / 6));
      const kind = this.decalMat(mat);
      const d = this.decals;

      if (d.scorch.length > 110) d.scorch.shift();
      d.scorch.push({
        x: x, y: y, rx: r * (1.15 + Math.random() * 0.5),
        ry: r * (0.7 + Math.random() * 0.4), rot: Math.random() * 6.28,
        a: 0.18 + p * 0.16, kind: kind
      });

      if (!ground) {
        const n = 4 + Math.round(p * 3);
        for (let i = 0; i < n; i++) {
          if (d.cracks.length > 520) d.cracks.shift();
          const a0 = Math.random() * Math.PI * 2;
          let px = x + Math.cos(a0) * r * 0.5;
          let py = y + Math.sin(a0) * r * 0.5;
          const pts = [[px, py]];
          const len = r * (0.7 + Math.random() * 1.5);
          const steps = 3 + (Math.random() * 3 | 0);
          for (let k = 1; k <= steps; k++) {
            const aa = a0 + (Math.random() - 0.5) * 0.55;
            px += Math.cos(aa) * len / steps;
            py += Math.sin(aa) * len / steps;
            pts.push([px, py]);
          }
          d.cracks.push({ pts: pts, w: Math.random() > 0.72 ? 1 : 0.5, a: 0.35 + Math.random() * 0.35 });
        }
        if (kind !== 'graphite') {
          const rn = 1 + (Math.random() * 2 | 0);
          for (let i = 0; i < rn; i++) {
            if (d.rebar.length > 140) d.rebar.shift();
            const a0 = Math.random() * Math.PI * 2;
            const rr = r * (0.55 + Math.random() * 0.5);
            const sx = x + Math.cos(a0) * rr;
            const sy = y + Math.sin(a0) * rr;
            d.rebar.push({
              pts: [[sx, sy], [sx + Math.cos(a0) * r * 0.7, sy + Math.sin(a0) * r * 0.7],
                [sx + Math.cos(a0 + 0.5) * r * 0.9, sy + Math.sin(a0 + 0.5) * r * 0.9]],
              color: kind === 'metal' ? '#8f7a2e' : '#6e5a45'
            });
          }
        }
      }

      if (d.rubble.length > 100) d.rubble.shift();
      const pieces = [];
      const pn = 3 + Math.round(p * 4);
      for (let i = 0; i < pn; i++) {
        pieces.push({
          dx: (Math.random() - 0.5) * r * 2.2,
          dy: r * (0.25 + Math.random() * 0.7),
          w: 1 + Math.random() * 3.2, h: 0.8 + Math.random() * 2.2,
          c: kind === 'concrete' ? (i % 2 ? '#a9aeb4' : '#7f858c')
            : kind === 'metal' ? (i % 2 ? '#b8953c' : '#6f6030')
              : kind === 'dirt' ? (i % 2 ? '#6b4a2d' : '#51371f') : '#4d5259'
        });
      }
      d.rubble.push({ x: x, y: y, pieces: pieces, a: 0.85 });

      if (kind === 'metal') {
        this.spawn('fire', x + (Math.random() - 0.5) * r, y, (Math.random() - 0.5) * 30, -10, 0.4, 1.5);
        for (let i = 0; i < 3; i++) {
          this.spawn('fire', x + (Math.random() - 0.5) * r, y + (Math.random() - 0.5) * r,
            (Math.random() - 0.5) * 35, -5 - Math.random() * 20, 0.35, 1);
        }
      }
      const dust = ground ? 3 : 7;
      for (let i = 0; i < dust; i++) {
        this.spawn('dust', x + (Math.random() - 0.5) * r * 1.5, y + (Math.random() - 0.5) * r,
          (Math.random() - 0.5) * 16, -2 - Math.random() * 8, 0.8 + Math.random() * 0.8,
          2 + Math.random() * 2);
      }
      this.debris(x, y, kind === 'metal' ? 'metal' : kind === 'dirt' ? 'dirt' : 'concrete', 4 + Math.round(p * 4));
      this.impactFlash = Math.max(this.impactFlash, 0.18);
    }

    decalMat(id) {
      if (id === 'graphite' || id === 'reactor') return 'graphite';
      if (['drumA1', 'drumA2', 'drumB1', 'drumB2', 'turbine1', 'turbine2', 'pumpsL', 'pumpsR',
        'diesel', 'transformer', 'deaerator'].indexOf(id) >= 0) return 'metal';
      if (id === 'dirt') return 'dirt';
      return 'concrete';
    }

    rebuildHoleEdges() {
      const edges = [];
      const c = this.cell;
      for (let gy = 0; gy < this.gh; gy++) {
        for (let gx = 0; gx < this.gw; gx++) {
          const idx = gy * this.gw + gx;
          if (!this.dmg[idx]) continue;
          const px = gx * c, py = gy * c;
          const mat = this.decalMat(this.zoneAt(px + 0.5, py + 0.5) || 'concrete');
          if (gx === 0 || !this.dmg[idx - 1]) edges.push({ x: px, y: py, s: 'l', m: mat });
          if (gx === this.gw - 1 || !this.dmg[idx + 1]) edges.push({ x: px + c, y: py, s: 'r', m: mat });
          if (gy === 0 || !this.dmg[idx - this.gw]) edges.push({ x: px, y: py, s: 't', m: mat });
          if (gy === this.gh - 1 || !this.dmg[idx + this.gw]) edges.push({ x: px, y: py + c, s: 'b', m: mat });
          if (edges.length > 5200) { gy = this.gh; break; }
        }
      }
      this.holeEdges = edges;
    }

    drawHoleRims(ctx) {
      const pal = { concrete: ['#4b3d32', '#b8b0a2'], metal: ['#3a3228', '#b8953c'], graphite: ['#2c2722', '#5f656d'], dirt: ['#2b2017', '#8a6a48'] };
      for (let i = 0; i < this.holeEdges.length; i++) {
        const e = this.holeEdges[i];
        const p = pal[e.m] || pal.concrete;
        ctx.strokeStyle = p[0];
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (e.s === 'l' || e.s === 'r') { ctx.moveTo(e.x + 0.5, e.y); ctx.lineTo(e.x + 0.5, e.y + 1); }
        else { ctx.moveTo(e.x, e.y + 0.5); ctx.lineTo(e.x + 1, e.y + 0.5); }
        ctx.stroke();
        if (this.hash(e.x + 3, e.y + 7) > 0.76) {
          ctx.strokeStyle = p[1];
          ctx.beginPath();
          if (e.s === 'l') { ctx.moveTo(e.x - 1, e.y); ctx.lineTo(e.x, e.y); }
          else if (e.s === 'r') { ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + 1, e.y); }
          else if (e.s === 't') { ctx.moveTo(e.x, e.y - 1); ctx.lineTo(e.x, e.y); }
          else { ctx.moveTo(e.x, e.y); ctx.lineTo(e.x, e.y + 1); }
          ctx.stroke();
        }
      }
    }

    drawDecals(ctx) {
      const d = this.decals;
      for (let i = 0; i < d.scorch.length; i++) {
        const s = d.scorch[i];
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(s.rot);
        const g = ctx.createRadialGradient(0, 0, 1, 0, 0, s.rx);
        g.addColorStop(0, 'rgba(12,10,9,' + s.a + ')');
        g.addColorStop(0.55, 'rgba(22,18,15,' + (s.a * 0.6) + ')');
        g.addColorStop(1, 'rgba(30,24,18,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, s.rx, s.ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      for (let i = 0; i < d.cracks.length; i++) {
        const c = d.cracks[i];
        ctx.strokeStyle = 'rgba(44,38,32,' + c.a + ')';
        ctx.lineWidth = c.w;
        ctx.beginPath();
        ctx.moveTo(c.pts[0][0], c.pts[0][1]);
        for (let k = 1; k < c.pts.length; k++) ctx.lineTo(c.pts[k][0], c.pts[k][1]);
        ctx.stroke();
        if (c.w > 0.6) {
          ctx.strokeStyle = 'rgba(205,198,184,0.2)';
          ctx.lineWidth = 0.5;
          ctx.beginPath();
          ctx.moveTo(c.pts[0][0] + 0.5, c.pts[0][1] + 0.5);
          for (let k = 1; k < c.pts.length; k++) ctx.lineTo(c.pts[k][0] + 0.5, c.pts[k][1] + 0.5);
          ctx.stroke();
        }
      }
      for (let i = 0; i < d.rebar.length; i++) {
        const r = d.rebar[i];
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(r.pts[0][0], r.pts[0][1]);
        for (let k = 1; k < r.pts.length; k++) ctx.lineTo(r.pts[k][0], r.pts[k][1]);
        ctx.stroke();
      }
      for (let i = 0; i < d.rubble.length; i++) {
        const r = d.rubble[i];
        for (let k = 0; k < r.pieces.length; k++) {
          const pc = r.pieces[k];
          ctx.fillStyle = pc.c;
          ctx.fillRect(r.x + pc.dx, r.y + pc.dy, pc.w, pc.h);
        }
      }
      for (let i = 0; i < d.plates.length; i++) {
        const p = d.plates[i];
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = '#59636e';
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.fillStyle = '#7f8b98';
        ctx.fillRect(-p.w / 2 + 1, -p.h / 2 + 1, p.w - 2, 1);
        ctx.fillStyle = '#3a424b';
        for (let k = -1; k <= 1; k++) ctx.fillRect(k * (p.w / 3), -p.h / 2 + 1, 1, p.h - 2);
        ctx.restore();
      }
    }

    clearDecalsNear(x, y, r) {
      const far = (p) => Math.hypot(p.x - x, p.y - y) > r * 1.8;
      this.decals.scorch = this.decals.scorch.filter(far);
      this.decals.rubble = this.decals.rubble.filter(far);
      this.decals.cracks = this.decals.cracks.filter((c) => Math.hypot(c.pts[0][0] - x, c.pts[0][1] - y) > r * 1.8);
      this.decals.rebar = this.decals.rebar.filter((c) => Math.hypot(c.pts[0][0] - x, c.pts[0][1] - y) > r * 1.8);
      this.decals.plates = this.decals.plates.filter(far);
    }

    heal(x, y, r) {
      r = r || 10;
      if (y > 204 && !this.inBuilding(x, y)) {
        this.clearGround(x, y, r);
        this.clearDecalsNear(x, y, r);
        this.clearRubble(x, r * 1.3);
        // убираем улёгшиеся обломки в зоне ремонта
        for (let i = this.fragments.length - 1; i >= 0; i--) {
          const f = this.fragments[i];
          if (f.settled && Math.abs(f.x - x) < r * 1.3) this.fragments.splice(i, 1);
        }
        return;
      }
      const c = this.cell;
      const gx0 = Math.max(0, Math.floor((x - r) / c));
      const gx1 = Math.min(this.gw - 1, Math.floor((x + r) / c));
      const gy0 = Math.max(0, Math.floor((y - r) / c));
      const gy1 = Math.min(this.gh - 1, Math.floor((y + r) / c));
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const px = gx * c + c / 2;
          const py = gy * c + c / 2;
          if (Math.hypot(px - x, py - y) <= r) this.dmg[gy * this.gw + gx] = 0;
        }
      }
      this.clearDecalsNear(x, y, r);
      if (this.decals.plates.length < 80) {
        this.decals.plates.push({ x: x, y: y, w: 8 + Math.random() * 6, h: 5 + Math.random() * 4, rot: (Math.random() - 0.5) * 0.4 });
      }
      // ремонт убирает кучи и улёгшиеся обломки рядом
      this.clearRubble(x, r * 1.3);
      for (let i = this.fragments.length - 1; i >= 0; i--) {
        const f = this.fragments[i];
        if (f.settled && Math.hypot(f.x - x, f.y - y) < r * 1.6) this.fragments.splice(i, 1);
      }
      this.rebuildMask();
      this.rebuildHoleEdges();
    }

    clearGround(x, y, r) {
      const c = this.cell;
      const gx0 = Math.max(0, Math.floor((x - r) / c));
      const gx1 = Math.min(this.gw - 1, Math.floor((x + r) / c));
      const gy0 = Math.max(102, Math.floor((y - r) / c));
      const gy1 = Math.min(this.gh - 1, Math.floor((y + r) / c));
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const px = gx * c + c / 2;
          const py = gy * c + c / 2;
          if (Math.hypot(px - x, py - y) <= r) this.groundDmg[gy * this.gw + gx] = 0;
        }
      }
    }

    rebuildMask() {
      const g = this.mctx;
      g.clearRect(0, 0, W, H);
      g.fillStyle = '#000';
      const c = this.cell;
      for (let gy = 0; gy < this.gh; gy++) {
        for (let gx = 0; gx < this.gw; gx++) {
          if (this.dmg[gy * this.gw + gx]) g.fillRect(gx * c, gy * c, c, c);
        }
      }
    }

    // полное восстановление зоны после обрушения (инструмент «Ремонт»)
    rebuildZone(zone) {
      const rects = {
        hall: L.hall, annex: L.annex, turb: L.turb, deaer: L.deaer, lab: L.lab,
        base: L.base, tower1: L.tow1, tower2: L.tow2, vent: L.vent, yard: L.yard
      };
      const r = rects[zone];
      if (!r) return;
      const c = this.cell;
      const g = this.mctx;
      // стираем пробоины зоны из маски и сетки
      const gx0 = Math.max(0, Math.floor(r.x / c));
      const gx1 = Math.min(this.gw - 1, Math.ceil((r.x + r.w) / c));
      const gy0 = Math.max(0, Math.floor(r.y / c));
      const gy1 = Math.min(this.gh - 1, Math.ceil((r.y + r.h) / c));
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          this.dmg[gy * this.gw + gx] = 0;
        }
      }
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(r.x * 2, r.y * 2, r.w * 2, r.h * 2);
      g.restore();
      // возвращаем строительные блоки
      this.ensureParts();
      for (let i = 0; i < this.partsFlat.length; i++) {
        const p = this.partsFlat[i];
        if (p.zone === zone) { p.alive = true; p.hp = p.hp0; }
      }
      // убираем кучи и улёгшиеся обломки
      const x0 = clamp(Math.round(r.x), 0, W), x1 = clamp(Math.round(r.x + r.w), 0, W);
      for (let i = x0; i <= x1; i++) { this.rubbleG[i] = 0; this.rubbleU[i] = 0; }
      for (let i = this.fragments.length - 1; i >= 0; i--) {
        const f = this.fragments[i];
        if (f.settled && f.x >= r.x - 6 && f.x <= r.x + r.w + 6 &&
          f.y >= r.y - 6 && f.y <= r.y + r.h + 20) {
          this.fragments.splice(i, 1);
        }
      }
      this.clearDecalsNear(r.x + r.w / 2, r.y + r.h / 2, Math.max(r.w, r.h) * 0.7);
      delete this.collapsedSeen[zone];
      if (this.collapseDone) delete this.collapseDone[zone];
      this.rebuildMask();
      this.rebuildHoleEdges();
      this.sfxq('creak', 0.4);
    }

    clearDamage() {
      this.dmg.fill(0);
      this.groundDmg.fill(0);
      this.topDmg.fill(0);
      this.topMarks = [];
      this.holeEdges = [];
      this.decals = { scorch: [], cracks: [], rubble: [], rebar: [], plates: [] };
      this.fragments = [];
      this.collapsedSeen = {};
      this.collapseDone = {};
      this.collapseQueue = [];
      this.blastRings = [];
      this.rubbleG.fill(0);
      this.rubbleU.fill(0);
      this.sfx = [];
      this.buildingParts = null;
      this.props = this.makeProps();
      this.mctx.clearRect(0, 0, W, H);
      this.lastExplosionId = 0;
      this.prevDamage = {};
    }

    toJSON() {
      const enc = (arr) => {
        let s = '';
        for (let i = 0; i < arr.length; i += 0x8000) {
          s += String.fromCharCode.apply(null, arr.subarray(i, i + 0x8000));
        }
        return btoa(s);
      };
      const enc8 = (arr) => {
        const u = new Uint8Array(arr.length);
        for (let i = 0; i < arr.length; i++) u[i] = clamp(Math.round(arr[i] * 8), 0, 255);
        return enc(u);
      };
      return {
        dmg: enc(this.dmg), ground: enc(this.groundDmg), top: enc(this.topDmg),
        topMarks: this.topMarks, decals: this.decals,
        parts: this.buildingParts ? this.partsFlat.map((p) => p.alive ? (p.hp > 1 ? 1 : 2) : 0) : null,
        props: this.props.map((p) => ({ x: p.x, y: p.y, loose: p.loose ? 1 : 0, settled: p.settled ? 1 : 0, rot: p.rot })),
        rubG: enc8(this.rubbleG), rubU: enc8(this.rubbleU),
        collapsedSeen: Object.assign({}, this.collapsedSeen)
      };
    }

    fromJSON(d) {
      if (!d) return;
      const dec = (str, out) => {
        if (typeof str !== 'string') return;
        const s = atob(str);
        if (s.length !== out.length) return;
        for (let i = 0; i < out.length; i++) out[i] = s.charCodeAt(i);
      };
      this.dmg.fill(0);
      this.groundDmg.fill(0);
      this.topDmg.fill(0);
      dec(d.dmg, this.dmg);
      dec(d.ground, this.groundDmg);
      dec(d.top, this.topDmg);
      this.topMarks = Array.isArray(d.topMarks) ? d.topMarks.slice(0, 100) : [];
      if (d.decals && typeof d.decals === 'object') {
        ['scorch', 'cracks', 'rubble', 'rebar', 'plates'].forEach((k) => {
          this.decals[k] = Array.isArray(d.decals[k]) ? d.decals[k].slice(0, 600) : [];
        });
      }
      this.ensureParts();
      if (Array.isArray(d.parts) && d.parts.length === this.partsFlat.length) {
        for (let i = 0; i < this.partsFlat.length; i++) {
          const v = d.parts[i];
          this.partsFlat[i].alive = v !== 0;
          // 1 = здоров (старый формат), 2 = на грани
          this.partsFlat[i].hp = v === 2 ? 1 : this.partsFlat[i].hp0;
        }
      } else {
        this.partsFlat.forEach((p) => { p.alive = true; p.hp = p.hp0; });
      }
      if (Array.isArray(d.props) && d.props.length === this.props.length) {
        for (let i = 0; i < this.props.length; i++) {
          const s = d.props[i];
          if (!s) continue;
          if (typeof s.x === 'number') this.props[i].x = s.x;
          if (typeof s.y === 'number') this.props[i].y = s.y;
          if (typeof s.rot === 'number') this.props[i].rot = s.rot;
          this.props[i].loose = !!s.loose;
          this.props[i].settled = !!s.settled;
        }
      }
      // кучи щебня
      this.rubbleG.fill(0);
      this.rubbleU.fill(0);
      const decRubble = (str, out) => {
        if (typeof str !== 'string') return;
        try {
          const s = atob(str);
          if (s.length !== out.length) return;
          for (let i = 0; i < out.length; i++) out[i] = clamp(s.charCodeAt(i) / 8, 0, 30);
        } catch (e) { /* старое сохранение без куч */ }
      };
      decRubble(d.rubG, this.rubbleG);
      decRubble(d.rubU, this.rubbleU);
      this.collapsedSeen = (d.collapsedSeen && typeof d.collapsedSeen === 'object')
        ? Object.assign({}, d.collapsedSeen) : {};
      this.collapseDone = Object.assign({}, this.collapsedSeen);
      this.collapseQueue = [];
      this.blastRings = [];
      this.rebuildMask();
      this.rebuildHoleEdges();
      this.prevDamage = {};
    }

    topPick(x, y) {
      if (this.mode !== 'top') return null;
      const N = 45, step = 4.7;
      const cx = 218, cy = 178, R = 112;
      const gx0 = cx - (N * step) / 2 + step / 2;
      const gy0 = cy - (N * step) / 2 + step / 2;
      const i = Math.floor((x - gx0 + step / 2) / step);
      const j = Math.floor((y - gy0 + step / 2) / step);
      if (i < 0 || j < 0 || i >= N || j >= N) return null;
      const px = gx0 + i * step, py = gy0 + j * step;
      if (Math.hypot(px - cx, py - cy) > R - 8) return null;
      const h = this.hash(i * 3 + 1, j * 5 + 2);
      return { i: i, j: j, x: px, y: py, rod: h < 0.125 };
    }

    topPickComp(x, y) {
      if (this.mode !== 'top') return null;
      const list = [
        ['drumA1', 48, 58, 40, 16], ['drumA2', 48, 82, 40, 16],
        ['drumB1', 336, 58, 40, 16], ['drumB2', 336, 82, 40, 16]
      ];
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (x >= d[1] && x <= d[1] + d[3] && y >= d[2] && y <= d[2] + d[4]) {
          return { id: d[0], x: d[1], y: d[2], w: d[3], h: d[4] };
        }
      }
      return null;
    }

    topImpact(x, y, r) {
      if (this.topMarks.length > 90) this.topMarks.shift();
      this.topMarks.push({ x: x, y: y, r: r || 7 });
      this.impactFlash = Math.max(this.impactFlash, 0.12);
      for (let i = 0; i < 5; i++) {
        this.spawn('dust', x + (Math.random() - 0.5) * r, y + (Math.random() - 0.5) * r,
          (Math.random() - 0.5) * 10, -3 - Math.random() * 7, 0.5 + Math.random() * 0.4, 2 + Math.random() * 2);
      }
    }

    topCut(x, y, r) {
      if (x < 30 || x > 426 || y < 46 || y > 326) return 0;
      const c = this.cell;
      let added = 0;
      const gx0 = Math.max(0, Math.floor((x - r) / c));
      const gx1 = Math.min(this.gw - 1, Math.floor((x + r) / c));
      const gy0 = Math.max(0, Math.floor((y - r) / c));
      const gy1 = Math.min(this.gh - 1, Math.floor((y + r) / c));
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const px = gx * c + c / 2, py = gy * c + c / 2;
          if (px < 30 || px > 424 || py < 46 || py > 324) continue;
          const rr = r * (0.8 + 0.2 * this.hash(gx + 4, gy + 9));
          if (Math.hypot(px - x, py - y) > rr) continue;
          const idx = gy * this.gw + gx;
          if (this.topDmg[idx]) continue;
          this.topDmg[idx] = 1;
          added++;
        }
      }
      if (added) {
        if (this.topMarks.length > 80) this.topMarks.shift();
        this.topMarks.push({ x: x, y: y, r: r });
      }
      return added;
    }

    topHeal(x, y, r) {
      this.topMarks = this.topMarks.filter((m) => Math.hypot(m.x - x, m.y - y) > r * 1.5);
      const c = this.cell;
      const gx0 = Math.max(0, Math.floor((x - r) / c));
      const gx1 = Math.min(this.gw - 1, Math.floor((x + r) / c));
      const gy0 = Math.max(0, Math.floor((y - r) / c));
      const gy1 = Math.min(this.gh - 1, Math.floor((y + r) / c));
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const px = gx * c + c / 2, py = gy * c + c / 2;
          if (Math.hypot(px - x, py - y) <= r) this.topDmg[gy * this.gw + gx] = 0;
        }
      }
    }

    zoneAt(x, y) {
      const H1 = L.hall, A = L.annex, T = L.turb;
      if (x >= H1.x && x <= H1.x + H1.w && y >= H1.y && y <= H1.y + H1.h) return 'hall';
      if (x >= A.x && x <= A.x + A.w && y >= A.y && y <= A.y + A.h) return 'annex';
      if (x >= T.x && x <= T.x + T.w && y >= T.y && y <= T.y + T.h) return 'turb';
      if (x >= L.deaer.x && x <= L.deaer.x + L.deaer.w && y >= L.deaer.y && y <= L.deaer.y + L.deaer.h) return 'deaer';
      if (x >= L.lab.x && x <= L.lab.x + L.lab.w && y >= L.lab.y && y <= L.lab.y + L.lab.h) return 'lab';
      if (x >= L.base.x && x <= L.base.x + L.base.w && y >= L.base.y && y <= L.base.y + L.base.h) return 'base';
      if (x >= L.tow1.x && x <= L.tow1.x + L.tow1.w && y >= L.tow1.y && y <= L.tow1.y + L.tow1.h) return 'tower1';
      if (x >= L.tow2.x && x <= L.tow2.x + L.tow2.w && y >= L.tow2.y && y <= L.tow2.y + L.tow2.h) return 'tower2';
      if (x >= L.vent.x && x <= L.vent.x + L.vent.w && y >= L.vent.y && y <= L.vent.y + L.vent.h) return 'vent';
      if (x >= L.yard.x && x <= L.yard.x + L.yard.w && y >= L.yard.y && y <= L.yard.y + L.yard.h) return 'yard';
      return null;
    }

    pipeAt(x, y) {
      const pipes = [
        { id: 'steamL', pts: [[44, 126], [44, 124], [210, 124], [210, 172]] },
        { id: 'steamR', pts: [[146, 126], [146, 124], [220, 124], [220, 172]] },
        { id: 'feed', pts: [[204, 158], [192, 158], [192, 156], [150, 156]] },
        { id: 'downA', pts: [[48, 138], [48, 182]] },
        { id: 'downB', pts: [[138, 138], [138, 182]] },
        { id: 'cond', pts: [[322, 202], [344, 202], [344, 190], [402, 190]] }
      ];
      for (let i = 0; i < pipes.length; i++) {
        const ps = pipes[i].pts;
        for (let j = 0; j < ps.length - 1; j++) {
          if (this.segDist(x, y, ps[j][0], ps[j][1], ps[j + 1][0], ps[j + 1][1]) < 3.4) return pipes[i].id;
        }
      }
      return null;
    }

    segDist(px, py, x1, y1, x2, y2) {
      const dx = x2 - x1, dy = y2 - y1;
      const l2 = dx * dx + dy * dy;
      let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
      t = clamp(t, 0, 1);
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }

    inBuilding(x, y) {
      const H1 = L.hall, A = L.annex, T = L.turb, D = L.deaer, B = L.base, Lb = L.lab;
      return (x >= H1.x && x <= H1.x + H1.w && y >= H1.y && y <= H1.y + H1.h) ||
        (x >= A.x && x <= A.x + A.w && y >= A.y && y <= A.y + A.h) ||
        (x >= T.x && x <= T.x + T.w && y >= T.y && y <= T.y + T.h) ||
        (x >= D.x && x <= D.x + D.w && y >= D.y && y <= D.y + D.h) ||
        (x >= B.x && x <= B.x + B.w && y >= B.y && y <= B.y + B.h) ||
        (x >= Lb.x && x <= Lb.x + Lb.w && y >= Lb.y && y <= Lb.y + Lb.h);
    }

    /* ---------- обломки ---------- */
    debris(x, y, id, amount) {
      let mat = 'concrete';
      if (['reactor'].includes(id)) mat = 'graphite';
      else if (['drumA1', 'drumA2', 'drumB1', 'drumB2', 'turbine1', 'turbine2', 'diesel', 'transformer', 'pumpsL', 'pumpsR', 'deaerator'].includes(id)) mat = 'metal';
      else if (['vent'].includes(id)) mat = 'concrete';
      else if (['bshu', 'pool', 'cable', 'water', 'eccs', 'lab'].includes(id)) mat = 'concrete';
      else if (id === 'dirt') mat = 'dirt';
      const pal = {
        concrete: ['#b8bdc2', '#a6abb1', '#cfd3d7'],
        graphite: ['#4d5259', '#5f656d', '#3c4148'],
        metal: ['#d8b24a', '#e8b84b', '#8f7a2e'],
        dirt: ['#6b4a2d', '#7a5837', '#543a22']
      }[mat];
      const n = amount || 10;
      for (let i = 0; i < n; i++) {
        this.parts.push({
          type: 'debris',
          x: x + (Math.random() - 0.5) * 10,
          y: y + (Math.random() - 0.5) * 8,
          vx: (Math.random() - 0.5) * 90,
          vy: -20 - Math.random() * 70,
          life: 1.2 + Math.random() * 1.4,
          max: 2.6,
          size: 0.8 + Math.random() * 1.4,
          color: pal[(Math.random() * pal.length) | 0],
          rot: Math.random() * 6.28,
          vr: (Math.random() - 0.5) * 12
        });
      }
    }

    checkDamage(sim) {
      const list = global.NPP.COMPONENTS;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const cur = sim.damage[c.id];
        const prev = this.prevDamage[c.id];
        if (prev === undefined) { this.prevDamage[c.id] = cur; continue; }
        if (cur < prev - 0.001) {
          const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
          this.debris(cx, cy, c.id, cur <= 0.001 ? 26 : 12);
          if (cur <= 0.001) this.shake = 8;
        }
        this.prevDamage[c.id] = cur;
      }
    }

    /* ---------- частицы ---------- */
    spawn(type, x, y, vx, vy, life, size, color) {
      if (this.parts.length > 820) {
        // вытесняем самых старых фоновых частиц
        let culled = false;
        for (let i = 0; i < this.parts.length && i < 60; i++) {
          const q = this.parts[i];
          if (q.type === 'steam' || q.type === 'smoke' || q.type === 'dust' || q.type === 'rad') {
            this.parts.splice(i, 1);
            culled = true;
            break;
          }
        }
        if (!culled && this.parts.length > 900) this.parts.shift();
        if (!culled && this.parts.length > 820) return;
      }
      this.parts.push({ type: type, x: x, y: y, vx: vx, vy: vy, life: life, max: life, size: size, color: color });
    }

    spawnAmbient(sim, dt) {
      const rate = dt * 60;
      const steam = sim.steam;
      if (steam > 0.05 && sim.damage.tower1 > 0.3) {
        for (let i = 0; i < rate * steam * 1.6; i++) {
          this.spawn('steam', L.tow1.x + L.tow1.w / 2 + (Math.random() - 0.5) * 12, 121, (Math.random() - 0.2) * 5, -13 - Math.random() * 9, 2.2 + Math.random() * 1.2, 6 + Math.random() * 4);
        }
      }
      if (steam > 0.05 && sim.damage.tower2 > 0.3) {
        for (let i = 0; i < rate * steam * 1.6; i++) {
          this.spawn('steam', L.tow2.x + L.tow2.w / 2 + (Math.random() - 0.5) * 12, 121, (Math.random() - 0.2) * 5, -13 - Math.random() * 9, 2.2 + Math.random() * 1.2, 6 + Math.random() * 4);
        }
      }
      if (sim.power > 80 && sim.damage.vent > 0.3) {
        for (let i = 0; i < rate * 0.35; i++) {
          this.spawn('smoke', L.vent.x + 4 + (Math.random() - 0.5) * 3, 94, (Math.random() - 0.2) * 3, -8 - Math.random() * 5, 2.4 + Math.random(), 3 + Math.random() * 2);
        }
      }
      // пар из повреждённых барабанов/труб
      if (sim.leak > 0.05) {
        for (let i = 0; i < rate * 0.7 * sim.leak; i++) {
          this.spawn('steam', 126 + Math.random() * 18, 152 + Math.random() * 26, 8 + Math.random() * 12, -4 - Math.random() * 6, 1.1 + Math.random() * 0.6, 2 + Math.random() * 2);
        }
      }
      // пожары — теперь от живых очагов sim.fires (см. spawnFires)
      // дым от повреждённых узлов
      const comps = global.NPP.COMPONENTS;
      for (let i = 0; i < comps.length; i++) {
        const c = comps[i];
        const hp = sim.damage[c.id];
        if (hp >= 0.6) continue;
        if (Math.random() > rate * 0.05 * (1 - hp)) continue;
        this.spawn('smoke', c.x + c.w * 0.5, c.y + 3, (Math.random() - 0.2) * 3 + sim.wind * 2, -7 - Math.random() * 6,
          2 + Math.random(), 3 + Math.random() * 3);
      }
      // обрушения: пыль и огонь
      const col = sim.collapsed || {};
      if (col.hall) {
        for (let k = 0; k < rate * 0.5; k++) {
          this.spawn('smoke', 48 + Math.random() * 90, 150 + Math.random() * 25, (Math.random() - 0.3) * 4,
            -8 - Math.random() * 8, 2.5 + Math.random() * 2, 5 + Math.random() * 5);
        }
        for (let k = 0; k < rate * 0.25; k++) {
          this.spawn('fire', 55 + Math.random() * 75, 172 + Math.random() * 16, (Math.random() - 0.5) * 6,
            -10 - Math.random() * 10, 0.8 + Math.random(), 2 + Math.random() * 2);
        }
      }
      if (col.turb) {
        for (let k = 0; k < rate * 0.3; k++) {
          this.spawn('smoke', 220 + Math.random() * 90, 180 + Math.random() * 12, (Math.random() - 0.3) * 3,
            -7 - Math.random() * 6, 2.2 + Math.random(), 4 + Math.random() * 4);
        }
      }
    }

    /* ---------- живые пожары из sim.fires ---------- */
    spawnFires(sim, dt) {
      const fires = sim.fires || {};
      const ids = Object.keys(fires);
      if (!ids.length) return;
      const rate = dt * 60;
      const wind = sim.wind || 1;
      for (let n = 0; n < ids.length; n++) {
        const id = ids[n];
        const f = fires[id];
        const c = global.NPP.COMPONENTS.find((k) => k.id === id);
        if (!c) continue;
        const i = f.i;
        const cx = c.x + c.w / 2, cy = c.y + c.h * 0.4;
        const flames = rate * (0.9 + i * 2.4);
        for (let k = 0; k < flames; k++) {
          this.spawn('fire',
            c.x + Math.random() * c.w, c.y + Math.random() * c.h * 0.7,
            (Math.random() - 0.5) * 5 + wind * 3, -12 - Math.random() * 12 - i * 8,
            0.5 + Math.random() * 0.5 + i * 0.4, 1.6 + Math.random() * 2 + i * 2.4);
        }
        const embers = rate * i * 0.7;
        for (let k = 0; k < embers; k++) {
          this.spawn('ember', cx + (Math.random() - 0.5) * c.w, cy,
            (Math.random() - 0.5) * 12 + wind * 8, -26 - Math.random() * 34,
            0.8 + Math.random() * 1.1, 0.6 + Math.random() * 0.7);
        }
        const smoke = rate * (0.4 + i * 1.1);
        for (let k = 0; k < smoke; k++) {
          this.spawn('smoke', cx + (Math.random() - 0.5) * c.w * 0.8, c.y - 2,
            (Math.random() - 0.4) * 4 + wind * 5, -8 - Math.random() * 7,
            2 + Math.random() + i * 1.4, 3 + Math.random() * 3 + i * 3);
        }
      }
    }

    drawFireGlow(ctx, sim) {
      const fires = sim.fires || {};
      const ids = Object.keys(fires);
      if (!ids.length) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let n = 0; n < ids.length; n++) {
        const f = fires[ids[n]];
        const c = global.NPP.COMPONENTS.find((k) => k.id === ids[n]);
        if (!c) continue;
        const cx = c.x + c.w / 2, cy = c.y + c.h * 0.5;
        const flick = 0.72 + 0.28 * Math.sin(this.t * 11 + c.x) * Math.sin(this.t * 7.3 + c.y);
        const rad = 14 + f.i * 30;
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
        g.addColorStop(0, 'rgba(255,150,50,' + (0.16 * f.i * flick) + ')');
        g.addColorStop(0.5, 'rgba(255,90,30,' + (0.07 * f.i * flick) + ')');
        g.addColorStop(1, 'rgba(255,60,20,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    updateParts(dt, sim) {
      const wind = sim && sim.wind ? sim.wind : 1;
      for (let i = this.parts.length - 1; i >= 0; i--) {
        const p = this.parts[i];
        p.life -= dt;
        if (p.life <= 0) { this.parts.splice(i, 1); continue; }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.type === 'steam') { p.size += dt * 5; p.vy *= 0.99; p.vx += wind * 0.5 * dt; }
        if (p.type === 'smoke') { p.size += dt * 3; p.vx += (0.5 + wind * 0.9) * dt; }
        if (p.type === 'rad') { p.size += dt * 2; p.vx += (1 + wind) * dt; p.vy += 0.6 * dt; }
        if (p.type === 'fire') { p.vy -= 2 * dt; p.vx += wind * 0.8 * dt; }
        if (p.type === 'ember') {
          p.vy -= 34 * dt;
          p.vx += Math.sin(this.t * 9 + p.y * 0.3) * 12 * dt + wind * 2.4 * dt;
        }
        if (p.type === 'debris') {
          p.vy += 150 * dt;
          p.rot += p.vr * dt;
          if (p.y > GY - 1) { p.y = GY - 1; p.vy *= -0.35; p.vx *= 0.7; }
        }
        if (p.type === 'dust') { p.size += dt * 2.5; p.vx *= 0.97; p.vy -= 1.5 * dt; }
      }
    }

    drawPeople(ctx, sim) {
      const list = sim.people || [];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.state === 'gone') continue;
        const x = Math.round(p.x);
        const y = p.y || 207;
        const flee = p.state === 'flee';
        const bob = flee ? Math.sin(this.t * 16 + p.phase) * 1.5 : Math.sin(this.t * 2.2 + p.phase) * 0.7;
        const stride = flee ? Math.sin(this.t * 16 + p.phase) * 2 : Math.sin(this.t * 3 + p.phase) * 0.8;
        const col = p.role === 'operator' ? '#e5e9ee' : p.role === 'engineer' ? '#7fb2d9' : '#e0a33a';
        const hat = p.role === 'operator' ? '#f0d38a' : '#e8b84b';

        ctx.fillStyle = 'rgba(10,10,10,0.28)';
        ctx.beginPath();
        ctx.ellipse(x, y + 1, 4, 1, 0, 0, Math.PI * 2);
        ctx.fill();

        // ноги
        ctx.strokeStyle = '#252b33';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x - 1, y - 3);
        ctx.lineTo(x - 2 + stride, y);
        ctx.moveTo(x + 1, y - 3);
        ctx.lineTo(x + 2 - stride, y);
        ctx.stroke();

        // тело
        ctx.fillStyle = col;
        ctx.fillRect(x - 2, y - 7 + bob, 4, 4);
        ctx.fillStyle = 'rgba(20,24,30,0.45)';
        ctx.fillRect(x - 2, y - 5 + bob, 4, 1);

        // голова и каска
        ctx.fillStyle = '#c99f78';
        ctx.fillRect(x - 1, y - 9 + bob, 2, 2);
        ctx.fillStyle = hat;
        ctx.fillRect(x - 2, y - 10 + bob, 4, 1);
        ctx.fillRect(x - 1, y - 11 + bob, 2, 1);

        // при эвакуации — поднятая рука
        if (flee) {
          ctx.strokeStyle = col;
          ctx.beginPath();
          ctx.moveTo(x + 2, y - 6 + bob);
          ctx.lineTo(x + 3, y - 9 + bob);
          ctx.stroke();
        }
      }
    }

    drawParts(ctx) {
      for (let i = 0; i < this.parts.length; i++) {
        const p = this.parts[i];
        const a = clamp(p.life / p.max, 0, 1);
        if (p.type === 'steam') ctx.fillStyle = 'rgba(245,250,255,' + (a * 0.5) + ')';
        else if (p.type === 'smoke') ctx.fillStyle = 'rgba(64,66,70,' + (a * 0.42) + ')';
        else if (p.type === 'fire') ctx.fillStyle = 'rgba(255,' + Math.round(120 + 100 * a) + ',40,' + (a * 0.8) + ')';
        else if (p.type === 'rad') ctx.fillStyle = 'rgba(120,230,120,' + (a * 0.22) + ')';
        else if (p.type === 'debris') {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot || 0);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.7);
          ctx.restore();
          continue;
        } else if (p.type === 'ember') {
          const flick = 0.5 + 0.5 * Math.sin(this.t * 20 + p.x);
          ctx.fillStyle = 'rgba(255,' + Math.round(140 + 90 * a) + ',' + Math.round(40 + 40 * flick) + ',' + (a * 0.9) + ')';
          ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
          continue;
        } else if (p.type === 'dust') {
          ctx.fillStyle = p.color || '#c6cacd';
          ctx.globalAlpha = a * 0.28;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          continue;
        } else ctx.fillStyle = p.color || 'rgba(255,255,255,0.5)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.6 + 0.4 * a), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawExplosion(ctx, sim) {
      const t = sim.explosionT;
      if (!t || t > 3) return;
      const kind = sim.explosionKind || 'melt';
      const cx = kind === 'hydrogen' ? 104 : 100;
      const cy = kind === 'hydrogen' ? 158 : 174;

      if (sim.explosionId !== this.lastExplosionId) {
        this.lastExplosionId = sim.explosionId;
        this.shake = 18;
        this.debris(cx, cy, 'reactor', 44);
        this.debris(cx, cy, 'concrete', 22);
        for (let i = 0; i < 42; i++) {
          this.spawn('fire', cx + (Math.random() - 0.5) * 18, cy + (Math.random() - 0.5) * 14,
            (Math.random() - 0.5) * 90, -20 - Math.random() * 90,
            0.8 + Math.random() * 1.5, 3 + Math.random() * 5);
        }
        for (let i = 0; i < 30; i++) {
          this.spawn('smoke', cx + (Math.random() - 0.5) * 24, cy - Math.random() * 18,
            (Math.random() - 0.3) * 20, -8 - Math.random() * 15,
            2 + Math.random() * 2, 5 + Math.random() * 6);
        }
        for (let i = 0; i < 16; i++) {
          this.spawn('rad', cx + (Math.random() - 0.5) * 30, cy + (Math.random() - 0.5) * 24,
            (Math.random() - 0.5) * 15, -5 - Math.random() * 8,
            2 + Math.random() * 2, 2 + Math.random() * 3);
        }
      }

      // вспышка
      if (t < 0.42) {
        const a = Math.pow(1 - t / 0.42, 2);
        ctx.fillStyle = 'rgba(255,246,205,' + (a * 0.72) + ')';
        ctx.fillRect(0, 0, W, H);
      }

      // огненный шар
      const rad = 24 + t * 56;
      const fire = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
      fire.addColorStop(0, 'rgba(255,255,225,' + Math.max(0, 0.85 - t * 0.28) + ')');
      fire.addColorStop(0.25, 'rgba(255,200,80,' + Math.max(0, 0.65 - t * 0.2) + ')');
      fire.addColorStop(0.6, 'rgba(230,80,40,' + Math.max(0, 0.42 - t * 0.14) + ')');
      fire.addColorStop(1, 'rgba(40,20,16,0)');
      ctx.fillStyle = fire;
      ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);

      // ударные кольца
      for (let i = 0; i < 3; i++) {
        const rr = t * (70 + i * 28) - i * 8;
        if (rr <= 0) continue;
        ctx.strokeStyle = 'rgba(230,220,190,' + Math.max(0, 0.34 - t * 0.1 - i * 0.07) + ')';
        ctx.lineWidth = 2 - i * 0.4;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // столб дыма
      for (let i = 0; i < 5; i++) {
        const yy = cy - t * 22 - i * 12;
        const alpha = Math.max(0, 0.24 - t * 0.07) * (1 - i * 0.12);
        ctx.fillStyle = 'rgba(36,38,42,' + alpha + ')';
        ctx.beginPath();
        ctx.arc(cx + Math.sin(t * 2 + i) * 8, yy, 10 + i * 3 + t * 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawPlume(ctx, sim) {
      const r = sim.release;
      if (r <= 0.02) return;
      const bx = 116, by = 122;
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = 'rgba(120,220,120,' + (0.04 + r * 0.07) + ')';
        ctx.beginPath();
        ctx.ellipse(bx + 16 + i * 15 + r * 18, by - 2 - i * 4, 12 + i * 7, 6 + i * 4, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    /* ---------- вид сверху: центральный зал ---------- */
    drawTopView(sim, dt) {
      const ctx = this.ctx;
      const N = 45, step = 4.7;
      const cx = 218, cy = 178, R = 112;

      ctx.fillStyle = '#070b0f';
      ctx.fillRect(0, 0, W, H);
      // сетка пола
      ctx.strokeStyle = 'rgba(70,82,96,0.12)';
      for (let x = 0; x < W; x += 20) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      }
      for (let y = 0; y < H; y += 20) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }

      // заголовок
      ctx.fillStyle = '#e8b84b';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.fillText('ЦЕНТРАЛЬНЫЙ ЗАЛ · ВИД СВЕРХУ', 18, 20);
      ctx.fillStyle = '#7f8b98';
      ctx.font = '7px Consolas, monospace';
      ctx.fillText('РБМК-1000 · 1661 ТВС · 211 СУЗ · КП-1', 18, 30);

      // пол зала
      this.fill(ctx, 'concrete', 24, 42, 396, 282);
      ctx.strokeStyle = '#20262c';
      ctx.strokeRect(24.5, 42.5, 395, 281);
      ctx.fillStyle = 'rgba(20,24,30,0.12)';
      ctx.fillRect(34, 50, 376, 266);

      // периметр и рельсы крана
      ctx.strokeStyle = '#5b6672';
      ctx.lineWidth = 2;
      ctx.strokeRect(36, 52, 372, 262);
      ctx.strokeStyle = 'rgba(216,178,74,0.45)';
      ctx.beginPath();
      ctx.moveTo(44, 176); ctx.lineTo(400, 176);
      ctx.moveTo(44, 180); ctx.lineTo(400, 180);
      ctx.stroke();
      ctx.lineWidth = 1;

      // защитная плита
      ctx.fillStyle = '#242b34';
      ctx.beginPath(); ctx.arc(cx, cy, R + 16, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#59616b';
      ctx.beginPath(); ctx.arc(cx, cy, R + 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#8d969f';
      ctx.beginPath(); ctx.arc(cx, cy, R + 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#a6abb1';
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

      // кольцо облицовки
      ctx.strokeStyle = '#6d757f';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, R - 2, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#c9a35b';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx, cy, R + 6, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1;

      // каналы: квадратные крышки с цветными метками
      const gx0 = cx - (N * step) / 2 + step / 2;
      const gy0 = cy - (N * step) / 2 + step / 2;
      let fuelN = 0;
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const x = gx0 + i * step, y = gy0 + j * step;
          const dx = x - cx, dy = y - cy;
          if (Math.hypot(dx, dy) > R - 8) continue;
          const h = this.hash(i * 3 + 1, j * 5 + 2);
          const isRod = h < 0.125;
          const sc = Math.floor(i / N * (sim.cols || 7));
          const sr = Math.floor(j / N * (sim.rows || 7));
          const sec = sim.sectors ? sim.sectors[(sim.sectorIndex ? sim.sectorIndex(sc, sr) : sr * sim.cols + sc)] : null;
          const heat = sec ? sec.fuel : sim.fuelT;
          const hot = clamp(heat / 800, 0, 1.4);
          if (sec && sec.damage > 0.04) {
            ctx.fillStyle = '#17120d';
            ctx.fillRect(x - 2, y - 2, 4, 4);
            ctx.fillStyle = '#6b4a2f';
            ctx.fillRect(x - 2, y - 2, 4, 1);
            continue;
          }
          if (isRod) {
            ctx.fillStyle = '#1b2633';
            ctx.fillRect(x - 2, y - 2, 4, 4);
            ctx.fillStyle = '#7fb2d9';
            ctx.fillRect(x - 1, y - 1, 2, 2);
            const inserted = 1 - sim.rods / 100;
            if (inserted > 0.05) {
              ctx.fillStyle = '#10151b';
              ctx.fillRect(x - 2, y - 2, 4, Math.max(1, 4 * inserted));
            }
          } else {
            fuelN++;
            ctx.fillStyle = hot > 1.05 ? '#c9a35b' : '#b8bdc2';
            ctx.fillRect(x - 2, y - 2, 4, 4);
            ctx.fillStyle = 'rgba(255,255,255,0.35)';
            ctx.fillRect(x - 2, y - 2, 3, 1);
            const col = ['#b8443c', '#3c7fb8', '#d8b24a', '#4f9a5a'][(i + j * 2) % 4];
            ctx.fillStyle = col;
            ctx.fillRect(x + 1, y + 1, 1, 1);
            // отверстие канала
            ctx.fillStyle = '#3a434e';
            ctx.fillRect(x - 1, y, 1, 1);
          }
        }
      }

      // границы секторов 7×7
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R - 8, 0, Math.PI * 2); ctx.clip();
      ctx.strokeStyle = 'rgba(30,42,52,0.28)';
      for (let k = 1; k < 7; k++) {
        const xx = cx - (N * step) / 2 + (k / 7) * N * step;
        const yy = cy - (N * step) / 2 + (k / 7) * N * step;
        ctx.beginPath(); ctx.moveTo(xx, cy - R); ctx.lineTo(xx, cy + R); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx - R, yy); ctx.lineTo(cx + R, yy); ctx.stroke();
      }
      ctx.restore();

      // внешние плиты и болты
      for (let a = 0; a < 36; a++) {
        const ang = (a / 36) * Math.PI * 2;
        const px = cx + Math.cos(ang) * (R + 2);
        const py = cy + Math.sin(ang) * (R + 2);
        ctx.fillStyle = a % 2 ? '#7d858d' : '#949ca4';
        ctx.fillRect(px - 2, py - 2, 4, 4);
        ctx.fillStyle = '#3a434e';
        ctx.fillRect(px, py, 1, 1);
      }

      // кран-перегружатель
      const bridgeY = 176;
      ctx.fillStyle = '#d8b24a';
      ctx.fillRect(52, bridgeY - 4, 336, 7);
      ctx.fillStyle = '#8f7a2e';
      ctx.fillRect(52, bridgeY + 2, 336, 2);
      const trolleyX = cx + Math.sin(this.t * 0.35) * 42;
      ctx.fillStyle = '#b9ac7d';
      ctx.fillRect(trolleyX - 10, bridgeY - 8, 20, 12);
      ctx.fillStyle = '#2a2f36';
      ctx.fillRect(trolleyX - 5, bridgeY + 3, 10, 5);
      ctx.fillStyle = '#1b1f25';
      ctx.fillRect(trolleyX - 1, bridgeY + 8, 2, 8);
      ctx.fillStyle = '#d8b24a';
      ctx.fillRect(trolleyX - 4, bridgeY + 16, 8, 2);
      ctx.fillStyle = '#7f8b98';
      ctx.font = '5px Consolas, monospace';
      ctx.fillText('КП-1', trolleyX + 12, bridgeY - 3);

      // четыре барабана-сепаратора по сторонам зала
      const drums = [
        ['А1', 48, 58], ['А2', 48, 82], ['Б1', 336, 58], ['Б2', 336, 82]
      ];
      for (let i = 0; i < drums.length; i++) {
        const d = drums[i];
        const id = ['drumA1', 'drumA2', 'drumB1', 'drumB2'][i];
        const dhp = sim.damage[id];
        ctx.fillStyle = dhp <= 0.001 ? '#1b1712' : '#74684a';
        ctx.fillRect(d[1], d[2], 40, 16);
        ctx.fillStyle = dhp <= 0.001 ? '#2a2118' : '#d8c58a';
        ctx.fillRect(d[1] + 1, d[2] + 1, 38, 14);
        if (dhp <= 0.001) {
          this.rubble(ctx, d[1] + 4, d[2] + 7, 32, 8);
        } else {
          ctx.fillStyle = 'rgba(90,160,200,0.5)';
          ctx.fillRect(d[1] + 2, d[2] + 9, 36, 4);
        }
        ctx.strokeStyle = '#4d4632';
        ctx.strokeRect(d[1] + 0.5, d[2] + 0.5, 39, 15);
        ctx.fillStyle = '#e8e2d0';
        ctx.font = 'bold 6px Consolas, monospace';
        ctx.fillText(d[0], d[1] + 16, d[2] + 7);
        // паровая линия к стене зала, не через шахту
        ctx.strokeStyle = '#e8e0cc';
        ctx.beginPath();
        ctx.moveTo(d[1] + (i % 2 ? 0 : 40), d[2] + 8);
        ctx.lineTo(i < 2 ? 38 : 402, d[2] + 8);
        ctx.stroke();
      }

      // пробоины в плане: тёмный грунт, кромка, обломки
      const c2 = this.cell;
      for (let gy = 0; gy < this.gh; gy++) {
        for (let gx = 0; gx < this.gw; gx++) {
          if (!this.topDmg[gy * this.gw + gx]) continue;
          const px = gx * c2, py = gy * c2;
          ctx.fillStyle = '#1a120c';
          ctx.fillRect(px, py, c2, c2);
          if (gy === 0 || !this.topDmg[(gy - 1) * this.gw + gx]) {
            ctx.fillStyle = '#4b3522';
            ctx.fillRect(px, py, c2, 1);
          }
          if (this.hash(gx + 5, gy + 8) > 0.86) {
            ctx.fillStyle = '#5c6067';
            ctx.fillRect(px, py, 1, 1);
          }
        }
      }

      // кромка и трещины вокруг пробоин
      for (let gy = 0; gy < this.gh; gy++) {
        for (let gx = 0; gx < this.gw; gx++) {
          if (!this.topDmg[gy * this.gw + gx]) continue;
          const px = gx * c2, py = gy * c2;
          if (gx === 0 || !this.topDmg[gy * this.gw + gx - 1]) {
            ctx.fillStyle = '#6a6258';
            ctx.fillRect(px, py, 1, c2);
          }
          if (gx === this.gw - 1 || !this.topDmg[gy * this.gw + gx + 1]) {
            ctx.fillStyle = '#2c2722';
            ctx.fillRect(px + c2 - 1, py, 1, c2);
          }
        }
      }
      for (let i = 0; i < this.topMarks.length; i++) {
        const m = this.topMarks[i];
        const g = ctx.createRadialGradient(m.x, m.y, 1, m.x, m.y, m.r * 2.3);
        g.addColorStop(0, 'rgba(8,7,6,0.45)');
        g.addColorStop(0.55, 'rgba(20,16,12,0.25)');
        g.addColorStop(1, 'rgba(20,16,12,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r * 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(14,14,15,0.66)';
        ctx.lineWidth = 0.8;
        for (let k = 0; k < 7; k++) {
          const a0 = this.hash(i + 1, k + 3) * Math.PI * 2;
          let px = m.x + Math.cos(a0) * m.r * 0.7;
          let py = m.y + Math.sin(a0) * m.r * 0.7;
          ctx.beginPath();
          ctx.moveTo(px, py);
          for (let q = 0; q < 3; q++) {
            const aa = a0 + (this.hash(i + q, k + 7) - 0.5) * 0.7;
            px += Math.cos(aa) * m.r * 0.55;
            py += Math.sin(aa) * m.r * 0.55;
            ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
        for (let k = 0; k < 14; k++) {
          const aa = this.hash(i + 4, k + 9) * Math.PI * 2;
          const rr = m.r * (1.1 + this.hash(i + 6, k + 2) * 0.9);
          ctx.fillStyle = k % 2 ? '#8d939a' : '#5c6067';
          ctx.fillRect(m.x + Math.cos(aa) * rr, m.y + Math.sin(aa) * rr, 1 + (k % 2), 1);
        }
      }

      // подписи
      ctx.fillStyle = 'rgba(8,12,16,0.72)';
      ctx.fillRect(54, 298, 112, 12);
      ctx.fillRect(cx - 40, 298, 80, 12);
      ctx.fillRect(340, 298, 32, 12);
      ctx.fillStyle = '#d7e1eb';
      ctx.font = '7px Consolas, monospace';
      ctx.fillText('БАССЕЙН ВЫДЕРЖКИ', 60, 306);
      ctx.fillText('ШАХТА РЕАКТОРА', cx - 34, 306);
      ctx.fillText('БЩУ', 350, 306);

      // правая панель
      const px = 436;
      ctx.fillStyle = '#0e141a';
      ctx.fillRect(px, 42, 148, 282);
      ctx.strokeStyle = '#2b343e';
      ctx.strokeRect(px + 0.5, 42.5, 147, 281);
      ctx.fillStyle = '#e8b84b';
      ctx.font = 'bold 9px Consolas, monospace';
      ctx.fillText('БЩУ · КОНТРОЛЬ', px + 8, 56);

      const rows = [
        ['Мощность', (sim.power / sim.R.thermal * 100).toFixed(0) + ' %'],
        ['Тепло', (sim.coolT).toFixed(0) + ' °C'],
        ['Давление', sim.pressure.toFixed(1) + ' МПа'],
        ['Уровень А', sim.levelA.toFixed(0) + ' %'],
        ['Уровень Б', sim.levelB.toFixed(0) + ' %'],
        ['Расход А', (sim.flowA * 100).toFixed(0) + ' %'],
        ['Расход Б', (sim.flowB * 100).toFixed(0) + ' %'],
        ['Стержни', sim.rods.toFixed(0) + ' %'],
        ['ОРМ', sim.orm.toFixed(0)],
        ['Турбина', (sim.turbineSpeed * 100).toFixed(0) + ' %'],
        ['Выброс', (sim.release * 100).toFixed(2) + ' %']
      ];
      ctx.font = '7px Consolas, monospace';
      for (let i = 0; i < rows.length; i++) {
        const yy = 66 + i * 12;
        ctx.fillStyle = '#7f8b98';
        ctx.fillText(rows[i][0], px + 6, yy);
        ctx.fillStyle = i > 5 && rows[i][0].indexOf('Расход') === 0 && parseFloat(rows[i][1]) < 20 ? '#e05252' : '#dfe4ea';
        ctx.fillText(rows[i][1], px + 96, yy);
        ctx.fillStyle = '#202a34';
        ctx.fillRect(px + 6, yy + 3, 134, 2);
      }

      // полосы контуров
      const bars = [
        ['А', sim.levelA, '#4f86b8'],
        ['Б', sim.levelB, '#4f86b8'],
        ['А', sim.flowA * 100, '#58c47a'],
        ['Б', sim.flowB * 100, '#58c47a']
      ];
      for (let i = 0; i < bars.length; i++) {
        const yy = 202 + i * 12;
        ctx.fillStyle = '#7f8b98';
        ctx.fillText(bars[i][0], px + 6, yy + 4);
        ctx.fillStyle = '#202a34';
        ctx.fillRect(px + 16, yy, 122, 5);
        ctx.fillStyle = bars[i][2];
        ctx.fillRect(px + 16, yy, 122 * clamp(bars[i][1] / 100, 0, 1), 5);
      }

      // аварийные плитки
      ctx.fillStyle = '#e8b84b';
      ctx.font = 'bold 7px Consolas, monospace';
      ctx.fillText('СИГНАЛЫ', px + 6, 258);
      const al = sim.alarms.slice(0, 4);
      ctx.font = '7px Consolas, monospace';
      if (!al.length) {
        ctx.fillStyle = '#58c47a';
        ctx.fillText('НЕТ ОТКЛОНЕНИЙ', px + 6, 270);
      } else {
        for (let i = 0; i < al.length; i++) {
          ctx.fillStyle = '#3a1717';
          ctx.fillRect(px + 6, 264 + i * 11, 136, 9);
          ctx.fillStyle = al[i].level === 'bad' ? '#ff8f8f' : '#e8b84b';
          ctx.fillText(al[i].text.slice(0, 24), px + 8, 271 + i * 11);
        }
      }

      // легенда
      ctx.fillStyle = '#7f8b98';
      ctx.fillText('ТВС', px + 8, 314);
      ctx.fillStyle = '#b8bdc2'; ctx.fillRect(px + 24, 310, 4, 4);
      ctx.fillStyle = '#7f8b98'; ctx.fillText('СУЗ', px + 36, 314);
      ctx.fillStyle = '#1b2633'; ctx.fillRect(px + 52, 310, 4, 4);
      ctx.fillStyle = '#7f8b98'; ctx.fillText('МЕТКИ', px + 64, 314);
      ctx.fillStyle = '#b8443c'; ctx.fillRect(px + 94, 310, 3, 3);
      ctx.fillStyle = '#d8b24a'; ctx.fillRect(px + 100, 310, 3, 3);
      ctx.fillStyle = '#3c7fb8'; ctx.fillRect(px + 106, 310, 3, 3);

      // сканирующая линия
      const scanY = 52 + ((this.t * 26) % 262);
      ctx.fillStyle = 'rgba(120,220,160,0.06)';
      ctx.fillRect(40, scanY, 364, 1);

      // подсветка канала под курсором
      if (this.topHover) {
        ctx.strokeStyle = '#e8b84b';
        ctx.lineWidth = 1;
        ctx.strokeRect(this.topHover.x - 3, this.topHover.y - 3, 6, 6);
        ctx.fillStyle = '#e8b84b';
        ctx.font = '6px Consolas, monospace';
        ctx.fillText((this.topHover.rod ? 'СУЗ ' : 'ТВС ') + (this.topHover.i + 1) + '–' + (this.topHover.j + 1), 40, 334);
      }

      // вспышка взрыва в плане
      if (sim.explosionT > 0 && sim.explosionT < 0.7) {
        ctx.fillStyle = 'rgba(255,230,170,' + Math.max(0, 0.5 - sim.explosionT * 0.65) + ')';
        ctx.fillRect(0, 0, W, H);
      }
    }

    drawMimic(canvas, sim) {
      const ctx = canvas.getContext('2d');
      const w = canvas.width / 2, h = canvas.height / 2;
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#080d12';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#1c2833';
      for (let x = 0; x < w; x += 16) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let y = 0; y < h; y += 16) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
      const cx = w / 2, cy = h / 2 + 4;
      // карта 7×7: локальные температуры секторов
      ctx.fillStyle = '#0a0f14';
      ctx.fillRect(cx - 19, cy - 23, 38, 46);
      const cell = 5;
      const ox = cx - 17.5, oy = cy - 21.5;
      if (sim.sectors) {
        for (let j = 0; j < sim.rows; j++) {
          for (let i = 0; i < sim.cols; i++) {
            const s = sim.sectors[sim.sectorIndex ? sim.sectorIndex(i, j) : j * sim.cols + i];
            ctx.fillStyle = this.coreColor(s.fuel, sim.power);
            ctx.fillRect(ox + i * cell, oy + j * cell, cell - 1, cell - 1);
          }
        }
      }
      ctx.strokeStyle = '#6d5a30';
      ctx.strokeRect(cx - 19.5, cy - 23.5, 39, 47);
      ctx.fillStyle = 'rgba(20,26,34,0.65)';
      const insert = 1 - sim.rods / 100;
      for (let j = 0; j < 7; j++) {
        for (let i = 0; i < 7; i++) {
          if (this.hash(i + 1, j + 3) < 0.12) {
            ctx.fillRect(ox + i * cell + 1, oy + j * cell + 1, 2, Math.max(1, 3 * insert));
          }
        }
      }
      ctx.fillStyle = '#e8b84b';
      ctx.font = 'bold 7px Consolas, monospace';
      ctx.fillText('7×7', cx - 8, cy + 27);

      const loops = [
        { x: 24, label: 'А', level: sim.levelA, flow: sim.flowA, press: sim.pressureA },
        { x: w - 92, label: 'Б', level: sim.levelB, flow: sim.flowB, press: sim.pressureB }
      ];
      for (let i = 0; i < loops.length; i++) {
        const l = loops[i];
        const dir = i ? -1 : 1;
        // барабаны
        ctx.fillStyle = '#d8c58a';
        ctx.fillRect(l.x + 10, cy - 48, 48, 12);
        ctx.fillRect(l.x + 10, cy - 32, 48, 12);
        ctx.fillStyle = 'rgba(80,160,200,0.45)';
        ctx.fillRect(l.x + 11, cy - 39, 46, 3);
        ctx.fillStyle = '#7f8b98';
        ctx.fillText(l.label + '1', l.x + 32, cy - 53);
        ctx.fillText(l.label + '2', l.x + 32, cy - 37);
        // ГЦН
        for (let k = 0; k < 4; k++) {
          ctx.fillStyle = '#c9a33a';
          ctx.fillRect(l.x + 14 + k * 11, cy + 18, 6, 12);
        }
        // линии
        ctx.strokeStyle = '#4f86b8';
        ctx.beginPath();
        ctx.moveTo(l.x + 34, cy - 20);
        ctx.lineTo(l.x + 34, cy + 12);
        ctx.lineTo(cx + dir * 24, cy + 12);
        ctx.stroke();
        ctx.strokeStyle = '#c46a3a';
        ctx.beginPath();
        ctx.moveTo(cx + dir * 18, cy - 22);
        ctx.lineTo(l.x + 40, cy - 22);
        ctx.lineTo(l.x + 40, cy - 48);
        ctx.stroke();
        // параметры
        ctx.fillStyle = l.flow < 0.2 ? '#e05252' : '#58c47a';
        ctx.fillText('расход ' + (l.flow * 100).toFixed(0) + '%', l.x + 4, cy + 48);
        ctx.fillStyle = '#7f8b98';
        ctx.fillText('уровень ' + l.level.toFixed(0) + '%', l.x + 4, cy + 58);
        ctx.fillText('P ' + l.press.toFixed(1) + ' МПа', l.x + 4, cy + 68);
      }

      // турбина и сеть
      ctx.fillStyle = '#8d99a5';
      ctx.fillRect(cx + 46, cy + 30, 40, 12);
      ctx.fillStyle = '#58c47a';
      ctx.fillRect(cx + 90, cy + 28, 16, 16);
      ctx.fillStyle = '#7f8b98';
      ctx.fillText('ТГ', cx + 54, cy + 39);
      ctx.fillText('СЕТЬ', cx + 91, cy + 25);
      ctx.strokeStyle = '#e8e0cc';
      ctx.beginPath();
      ctx.moveTo(cx + 18, cy + 12);
      ctx.lineTo(cx + 40, cy + 12);
      ctx.lineTo(cx + 46, cy + 36);
      ctx.stroke();

      // стержни / ОРМ
      ctx.fillStyle = '#7fb2d9';
      ctx.fillRect(12, 12, 8, 8);
      ctx.fillStyle = '#dfe4ea';
      ctx.fillText('СУЗ ' + sim.rods.toFixed(0) + '%', 24, 20);
      ctx.fillStyle = sim.scram ? '#e05252' : '#58c47a';
      ctx.fillText(sim.status().text, w - 70, 20);
    }

    maskPolygon(pts) {
      let minX = W, minY = H, maxX = 0, maxY = 0;
      for (let i = 0; i < pts.length; i++) {
        minX = Math.min(minX, pts[i][0]); minY = Math.min(minY, pts[i][1]);
        maxX = Math.max(maxX, pts[i][0]); maxY = Math.max(maxY, pts[i][1]);
      }
      for (let gy = Math.max(0, Math.floor(minY)); gy < Math.min(this.gh, Math.ceil(maxY)); gy++) {
        for (let gx = Math.max(0, Math.floor(minX)); gx < Math.min(this.gw, Math.ceil(maxX)); gx++) {
          if (this.pointInPoly(gx + 0.5, gy + 0.5, pts)) this.dmg[gy * this.gw + gx] = 1;
        }
      }
      const g = this.mctx;
      g.fillStyle = '#000';
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.closePath();
      g.fill();
    }

    makePolyChunk(pts, cx, cy, ground, opts) {
      opts = opts || {};
      let minX = W, minY = H, maxX = 0, maxY = 0;
      for (let i = 0; i < pts.length; i++) {
        minX = Math.min(minX, pts[i][0]); minY = Math.min(minY, pts[i][1]);
        maxX = Math.max(maxX, pts[i][0]); maxY = Math.max(maxY, pts[i][1]);
      }
      const w = Math.max(2, maxX - minX), h = Math.max(2, maxY - minY);
      this.trimFragments();
      const cv = document.createElement('canvas');
      cv.width = Math.max(2, Math.round(w * 2));
      cv.height = Math.max(2, Math.round(h * 2));
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.save();
      g.beginPath();
      g.moveTo((pts[0][0] - minX) * 2, (pts[0][1] - minY) * 2);
      for (let i = 1; i < pts.length; i++) g.lineTo((pts[i][0] - minX) * 2, (pts[i][1] - minY) * 2);
      g.closePath();
      g.clip();
      g.drawImage(this.station, minX * 2, minY * 2, w * 2, h * 2, 0, 0, w * 2, h * 2);
      g.restore();
      this.fragments.push({
        img: cv, x: cx, y: cy, w: w, h: h,
        vx: opts.vx !== undefined ? opts.vx : (Math.random() - 0.5) * 90,
        vy: opts.vy !== undefined ? opts.vy : -6 - Math.random() * 30,
        rot: (Math.random() - 0.5) * 0.4,
        vr: opts.vr !== undefined ? opts.vr : (Math.random() - 0.5) * 1.8,
        ground: ground, settled: false, mat: opts.mat || 'concrete', rest: 0
      });
    }

    // держа́ть пул обломков в рамках: старые улёгшиеся запекаются в кучи
    trimFragments() {
      if (this.fragments.length <= 260) return;
      for (let i = this.fragments.length - 1; i >= 0 && this.fragments.length > 200; i--) {
        const f = this.fragments[i];
        if (f.settled) this.bakeFragment(f, i);
      }
      while (this.fragments.length > 260) this.fragments.shift();
    }

    fracture(x, y, r, mat, power) {
      const zone = this.zoneAt(x, y);
      if (!this.inBuilding(x, y) && !global.NPP.COMPONENTS.find((k) =>
        x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h)) return false;
      const ground = y > 302 ? 320 : (y > 212 ? 300 : 204);
      const kind = this.decalMat(mat || zone || 'concrete');
      const mp = (global.NPP.MATERIALS && global.NPP.MATERIALS[kind]) ||
        { brittle: 0.6, density: 2.4, bounce: 0.2 };
      power = power || 1;

      // хрупкий материал крошится на много мелких кусков, пластичный — на крупные
      const n = clamp(Math.round((2 + mp.brittle * 3.5) * (0.7 + power * 0.5)), 2, 9);
      for (let i = 0; i < n; i++) {
        const a0 = Math.random() * Math.PI * 2;
        const dist = Math.random() * r * 0.8;
        const cx = x + Math.cos(a0) * dist;
        const cy = y + Math.sin(a0) * dist;
        const scale = (1.35 - mp.brittle * 0.6) * (0.7 + power * 0.3);
        const rx = (4 + Math.random() * 9) * scale;
        const ry = (4 + Math.random() * 8) * scale;
        const sides = 5 + (Math.random() * 3 | 0);
        const pts = [];
        const base = Math.random() * 6.28;
        for (let k = 0; k < sides; k++) {
          const aa = base + k / sides * Math.PI * 2;
          const rr = 0.65 + Math.random() * 0.45;
          pts.push([cx + Math.cos(aa) * rx * rr, cy + Math.sin(aa) * ry * rr]);
        }
        this.maskPolygon(pts);
        // вылет направлен от точки удара: ударная волна толкает куски наружу
        const dirx = cx - x, diry = cy - y;
        const dl = Math.max(1, Math.hypot(dirx, diry));
        const spd = (26 + power * 30) * (0.5 + dl / (r + 1));
        this.makePolyChunk(pts, cx, cy, ground, {
          vx: dirx / dl * spd + (Math.random() - 0.5) * 30,
          vy: diry / dl * spd * 0.5 - 12 - Math.random() * 34,
          vr: (Math.random() - 0.5) * (2.4 + power),
          mat: kind
        });
      }

      // россыпь мелких осколков того же материала
      const chipPal = {
        concrete: ['#8d939a', '#aab0b6', '#6e747b'],
        metal: ['#c7a640', '#b8953c', '#8f7a2e'],
        graphite: ['#4d5259', '#5f656d', '#3c4148'],
        dirt: ['#7a4b2a', '#6b4a2d', '#543a22']
      }[kind] || ['#8d939a', '#aab0b6'];
      const chips = Math.round((5 + mp.brittle * 5) * (0.6 + power * 0.5));
      for (let i = 0; i < chips; i++) {
        if (this.fragments.length > 240) this.fragments.shift();
        const a0 = Math.random() * Math.PI * 2;
        const spd = 40 + Math.random() * 100 * power;
        this.fragments.push({
          x: x + (Math.random() - 0.5) * r, y: y + (Math.random() - 0.5) * r * 0.8,
          w: 1 + Math.random() * 4 * (1.3 - mp.brittle * 0.5),
          h: 1 + Math.random() * 3.4,
          vx: Math.cos(a0) * spd, vy: Math.sin(a0) * spd * 0.6 - 14 - Math.random() * 34,
          rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 10,
          ground: ground, settled: false, mat: kind,
          color: chipPal[(Math.random() * chipPal.length) | 0]
        });
      }

      // радиальные трещины от точки удара
      const cracks = 4 + Math.round(power * 3);
      for (let i = 0; i < cracks; i++) {
        if (this.decals.cracks.length > 600) this.decals.cracks.shift();
        const a0 = Math.random() * Math.PI * 2;
        const len = r * (1.4 + Math.random() * 2.6);
        let px = x, py = y;
        const pts = [[px, py]];
        const steps = 4 + (Math.random() * 3 | 0);
        for (let k = 1; k <= steps; k++) {
          const aa = a0 + (Math.random() - 0.5) * 0.5;
          px += Math.cos(aa) * len / steps;
          py += Math.sin(aa) * len / steps;
          pts.push([px, py]);
        }
        this.decals.cracks.push({ pts: pts, w: Math.random() > 0.6 ? 1 : 0.5, a: 0.4 + Math.random() * 0.35 });
      }

      // стёкла в АБК и пристройке вылетают от любого сильного удара рядом
      if ((zone === 'lab' || zone === 'annex') && power >= 0.8) {
        this.spawnGlass(x, y, ground, power);
      }

      this.impact(x, y, r, mat || zone || 'concrete', power);
      for (let i = 0; i < 12; i++) {
        this.spawn('dust', x + (Math.random() - 0.5) * r * 2, y + (Math.random() - 0.5) * r,
          (Math.random() - 0.5) * 24, -3 - Math.random() * 12, 1.4 + Math.random() * 1,
          4 + Math.random() * 6);
      }
      this.shake = Math.max(this.shake, 5 + power * 2);
      this.sfxq(kind === 'metal' ? 'creak' : 'thud', 0.5 + power * 0.2);
      this.rebuildMask();
      this.rebuildHoleEdges();
      return true;
    }

    // стеклянная крошка: мелкие быстрые осколки со звоном
    spawnGlass(x, y, ground, power) {
      const n = 6 + Math.round(power * 5);
      for (let i = 0; i < n; i++) {
        if (this.fragments.length > 260) this.fragments.shift();
        const a0 = Math.random() * Math.PI * 2;
        const spd = 50 + Math.random() * 130;
        this.fragments.push({
          x: x + (Math.random() - 0.5) * 14, y: y + (Math.random() - 0.5) * 10,
          w: 0.8 + Math.random() * 2.2, h: 0.8 + Math.random() * 2,
          vx: Math.cos(a0) * spd, vy: Math.sin(a0) * spd * 0.5 - 20 - Math.random() * 30,
          rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 14,
          ground: ground, settled: false, glass: true, mat: 'glass',
          color: Math.random() > 0.5 ? '#9fd4e8' : '#cfeaf5'
        });
      }
      this.sfxq('glass', power || 1);
    }

    ensureParts() {
      if (this.buildingParts) return;
      const defs = [
        { zone: 'hall', x: 36, y: 120, w: 118, h: 84, cols: 6, rows: 4, ground: 204, hp: 3 },
        { zone: 'turb', x: 206, y: 168, w: 116, h: 36, cols: 6, rows: 2, ground: 204, hp: 2 },
        { zone: 'annex', x: 162, y: 160, w: 30, h: 42, cols: 2, rows: 3, ground: 204, hp: 2 },
        { zone: 'lab', x: 488, y: 156, w: 102, h: 46, cols: 5, rows: 3, ground: 204, hp: 2 },
        { zone: 'base', x: 30, y: 250, w: 296, h: 48, cols: 8, rows: 3, ground: 300, hp: 3 },
        { zone: 'deaer', x: 208, y: 148, w: 112, h: 14, cols: 5, rows: 1, ground: 204, hp: 1, anchored: true }
      ];
      this.buildingParts = {};
      this.partsFlat = [];
      for (let d = 0; d < defs.length; d++) {
        const def = defs[d];
        const grid = [];
        const arr = [];
        for (let r = 0; r < def.rows; r++) {
          grid[r] = [];
          for (let c = 0; c < def.cols; c++) {
            const x0 = def.x + c * def.w / def.cols;
            const x1 = def.x + (c + 1) * def.w / def.cols;
            const y0 = def.y + r * def.h / def.rows;
            const y1 = def.y + (r + 1) * def.h / def.rows;
            const j = 1.4;
            const pts = [
              [x0 + (this.hash(c + 1, r + 2) - 0.5) * j, y0 + (this.hash(c + 4, r + 1) - 0.5) * j],
              [x1 + (this.hash(c + 7, r + 3) - 0.5) * j, y0 + (this.hash(c + 2, r + 6) - 0.5) * j],
              [x1 + (this.hash(c + 5, r + 8) - 0.5) * j, y1 + (this.hash(c + 9, r + 4) - 0.5) * j],
              [x0 + (this.hash(c + 3, r + 9) - 0.5) * j, y1 + (this.hash(c + 8, r + 5) - 0.5) * j]
            ];
            const p = {
              zone: def.zone, row: r, col: c, cols: def.cols, rows: def.rows,
              x: x0, y: y0, w: x1 - x0, h: y1 - y0, pts: pts,
              ground: def.ground, grounded: !!def.anchored || r === def.rows - 1,
              alive: true, hp: def.hp || 2, hp0: def.hp || 2,
              neighbors: [], hneighbors: []
            };
            grid[r][c] = p;
            arr.push(p);
            this.partsFlat.push(p);
          }
        }
        for (let r = 0; r < def.rows; r++) {
          for (let c = 0; c < def.cols; c++) {
            const p = grid[r][c];
            if (r > 0) {                              // вертикальные связи — опора
              p.neighbors.push(grid[r - 1][c]);
              grid[r - 1][c].neighbors.push(p);
            }
            if (c > 0) {                              // горизонтальные — консоль
              p.hneighbors.push(grid[r][c - 1]);
              grid[r][c - 1].hneighbors.push(p);
            }
          }
        }
        this.buildingParts[def.zone] = arr;
      }
    }

    zoneHasParts(zone) {
      this.ensureParts();
      return !!(this.buildingParts && this.buildingParts[zone]);
    }

    killPart(p, silent, vel, noChunk) {
      if (!p.alive) return false;
      p.alive = false;
      this.maskPolygon(p.pts);
      if (!noChunk) {
        this.makePolyChunk(p.pts, p.x + p.w / 2, p.y + p.h / 2, p.ground, vel || {
          vx: (Math.random() - 0.5) * 40, vy: 6 + Math.random() * 16,
          vr: (Math.random() - 0.5) * 1.2, mat: 'concrete'
        });
      }
      this.impact(p.x + p.w / 2, p.y + p.h / 2, Math.max(p.w, p.h) * 0.35, 'concrete', 2);
      this.debris(p.x + p.w / 2, p.y + p.h / 2, 'concrete', 7);
      if (this.decals.rubble.length > 120) this.decals.rubble.shift();
      const pieces = [];
      for (let i = 0; i < 7; i++) {
        pieces.push({
          dx: (Math.random() - 0.5) * p.w, dy: (Math.random() - 0.2) * 4,
          w: 1 + Math.random() * 3, h: 0.7 + Math.random() * 2,
          c: i % 2 ? '#a9aeb4' : '#7f858c'
        });
      }
      this.decals.rubble.push({ x: p.x + p.w / 2, y: p.y + p.h - 3, pieces: pieces });
      if (this.decals.rebar.length > 160) this.decals.rebar.shift();
      this.decals.rebar.push({
        pts: [[p.x + 2, p.y + p.h - 2], [p.x + 5, p.y + p.h + 4], [p.x + 9, p.y + p.h + 1]],
        color: '#6e5a45'
      });
      for (let i = 0; i < 3; i++) {
        this.spawn('smoke', p.x + p.w * 0.5, p.y + p.h * 0.4,
          (Math.random() - 0.5) * 10, -5 - Math.random() * 8, 1.8 + Math.random(), 3 + Math.random() * 3);
      }
      for (let i = 0; i < 6; i++) {
        this.spawn('dust', p.x + p.w * 0.5 + (Math.random() - 0.5) * p.w, p.y + p.h * 0.5,
          (Math.random() - 0.5) * 16, -3 - Math.random() * 8, 1.4 + Math.random(), 4 + Math.random() * 5);
      }
      if (!silent) this.shake = Math.max(this.shake, 9);
      return true;
    }

    /* Поддержка: блок держится, если стоит на земле/на другом опорном блоке
       (вертикаль), либо висит консолью не дальше 2 блоков от опорной колонны. */
    stabilizeParts() {
      this.ensureParts();
      const CANTILEVER = 2;
      let changed = true;
      let guard = 0;
      while (changed && guard++ < 10) {
        changed = false;
        // 1) вертикальная опора от земли
        const supported = new Set();
        const queue = [];
        for (let i = 0; i < this.partsFlat.length; i++) {
          const p = this.partsFlat[i];
          if (p.alive && p.grounded) { supported.add(p); queue.push(p); }
        }
        while (queue.length) {
          const p = queue.pop();
          for (let k = 0; k < p.neighbors.length; k++) {
            const n = p.neighbors[k];
            if (n.alive && !supported.has(n)) { supported.add(n); queue.push(n); }
          }
        }
        // 2) консольный вылет от опорных блоков (горизонталь, до CANTILEVER шагов)
        const hanging = new Map();
        const hq = [];
        supported.forEach((p) => { hanging.set(p, 0); hq.push(p); });
        while (hq.length) {
          const p = hq.pop();
          const d = hanging.get(p);
          if (d >= CANTILEVER) continue;
          for (let k = 0; k < p.hneighbors.length; k++) {
            const n = p.hneighbors[k];
            if (n.alive && !hanging.has(n)) { hanging.set(n, d + 1); hq.push(n); }
          }
        }
        // 3) всё, что не держится, — падает
        for (let i = 0; i < this.partsFlat.length; i++) {
          const p = this.partsFlat[i];
          if (p.alive && !hanging.has(p)) {
            const vx = (Math.random() - 0.5) * 26;
            this.killPart(p, true, {
              vx: vx, vy: 4 + Math.random() * 10, vr: (Math.random() - 0.5) * 1.4, mat: 'concrete'
            });
            changed = true;
          }
        }
      }
      this.rebuildMask();
      this.rebuildHoleEdges();
    }

    hitParts(x, y, r, mat, power) {
      this.ensureParts();
      const zone = this.zoneAt(x, y);
      if (!zone || !this.buildingParts[zone]) return false;
      power = power || 1;
      let hit = null;
      let best = 1e9;
      for (let i = 0; i < this.partsFlat.length; i++) {
        const p = this.partsFlat[i];
        if (!p.alive || p.zone !== zone) continue;
        const dx = Math.max(p.x - x, 0, x - (p.x + p.w));
        const dy = Math.max(p.y - y, 0, y - (p.y + p.h));
        const dist = Math.hypot(dx, dy);
        if (dist < best) { best = dist; hit = p; }
      }
      if (!hit) return false;
      if (hit.hp > 1) {
        hit.hp--;
        this.spall(hit, x, y, r, mat, power);
        this.knockProps(x, y, r + 7, power);
        this.impact(x, y, r, mat || 'concrete', power);
        this.sfxq('thud', 0.4);
        return true;
      }
      this.killPart(hit, false, {
        vx: (x - (hit.x + hit.w / 2)) * -1.6 + (Math.random() - 0.5) * 20,
        vy: -10 - Math.random() * 18, vr: (Math.random() - 0.5) * 2.2, mat: 'concrete'
      });
      this.knockProps(x, y, r + 9, power);
      this.impact(x, y, r, mat || 'concrete', power);
      // ударная волна по соседним блокам
      this.damagePartsIn(x, y, r * 1.5, power * 0.55, hit);
      this.stabilizeParts();
      this.sfxq('thud', 0.6);
      return true;
    }

    // урон блокам в радиусе (взрывы, тяжёлые удары)
    damagePartsIn(x, y, r, power, skip) {
      this.ensureParts();
      let killed = 0;
      for (let i = 0; i < this.partsFlat.length; i++) {
        const p = this.partsFlat[i];
        if (!p.alive || p === skip) continue;
        const dx = Math.max(p.x - x, 0, x - (p.x + p.w));
        const dy = Math.max(p.y - y, 0, y - (p.y + p.h));
        const dist = Math.hypot(dx, dy);
        if (dist > r) continue;
        const fall = 1 - dist / r;
        const dmg = power * fall * 2.2;
        p.hp -= dmg;
        if (p.hp <= 0) {
          const dirx = (p.x + p.w / 2 - x) / Math.max(1, dist);
          const diry = (p.y + p.h / 2 - y) / Math.max(1, dist);
          this.killPart(p, true, {
            vx: dirx * (30 + power * 60) + (Math.random() - 0.5) * 24,
            vy: diry * (20 + power * 40) - 10 - Math.random() * 20,
            vr: (Math.random() - 0.5) * (2 + power * 2), mat: 'concrete'
          });
          killed++;
        } else if (dmg > 0.4) {
          const sx = clamp(x, p.x, p.x + p.w);
          const sy = clamp(y, p.y, p.y + p.h);
          this.spall(p, sx, sy, Math.min(r, 8), 'concrete', power * 0.5);
        }
      }
      if (killed) this.stabilizeParts();
      return killed;
    }

    spall(p, x, y, r, mat, power) {
      for (let i = 0; i < 4; i++) {
        const a0 = Math.random() * 6.28;
        const cx = x + Math.cos(a0) * Math.random() * r * 0.7;
        const cy = y + Math.sin(a0) * Math.random() * r * 0.7;
        const rx = 2.5 + Math.random() * 4;
        const ry = 2.5 + Math.random() * 3.5;
        const pts = [];
        for (let k = 0; k < 5; k++) {
          const aa = a0 + k / 5 * Math.PI * 2;
          pts.push([cx + Math.cos(aa) * rx * (0.7 + Math.random() * 0.4),
            cy + Math.sin(aa) * ry * (0.7 + Math.random() * 0.4)]);
        }
        this.makePolyChunk(pts, cx, cy, p.ground);
      }
      const cols = ['#8d939a', '#aab0b6', '#7a4b2a', '#c7a640', '#8bb6c9'];
      for (let i = 0; i < 5; i++) {
        this.fragments.push({
          x: x + (Math.random() - 0.5) * r, y: y + (Math.random() - 0.5) * r * 0.7,
          w: 1.5 + Math.random() * 4, h: 1.5 + Math.random() * 3,
          vx: (Math.random() - 0.5) * 120, vy: -8 - Math.random() * 40,
          rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 8,
          ground: p.ground, settled: false, mat: 'concrete',
          color: cols[(Math.random() * cols.length) | 0]
        });
      }
      this.debris(x, y, 'concrete', 5);
      for (let i = 0; i < 5; i++) {
        this.spawn('dust', x + (Math.random() - 0.5) * r, y, (Math.random() - 0.5) * 18,
          -3 - Math.random() * 10, 1.2 + Math.random(), 3 + Math.random() * 4);
      }
    }

    killZoneParts(zone, opts) {
      this.ensureParts();
      const arr = this.buildingParts[zone];
      if (!arr) return false;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i].alive) this.killPart(arr[i], true, null, opts && opts.noChunks);
      }
      this.stabilizeParts();
      return true;
    }

    collapseRegion(zone) {
      // координаты строго по геометрии станци (L.*), куски сверху вниз
      const R = {
        hall: {
          pieces: [[36, 122, 40, 40], [76, 122, 40, 44], [116, 122, 38, 42],
            [40, 162, 50, 40], [90, 162, 56, 40]],
          ground: 204
        },
        turb: {
          pieces: [[206, 170, 40, 34], [246, 170, 40, 34], [286, 172, 36, 32]],
          ground: 204
        },
        annex: {
          pieces: [[162, 160, 32, 24], [162, 184, 32, 22]],
          ground: 204
        },
        lab: {
          pieces: [[488, 154, 50, 30], [538, 154, 52, 30], [490, 184, 48, 20], [540, 184, 50, 20]],
          ground: 204
        },
        deaer: {
          pieces: [[208, 148, 54, 14], [262, 148, 56, 14]],
          ground: 204
        },
        base: {
          pieces: [[30, 250, 92, 48], [126, 250, 72, 48], [228, 250, 94, 48]],
          ground: 300
        },
        tower1: {
          pieces: [[351, 124, 40, 28], [352, 152, 38, 28], [353, 180, 38, 28]],
          ground: 204, topple: -1
        },
        tower2: {
          pieces: [[403, 124, 40, 28], [404, 152, 38, 28], [405, 180, 38, 28]],
          ground: 204, topple: 1
        },
        vent: {
          pieces: [[331, 96, 10, 36], [331, 132, 10, 38], [331, 170, 10, 38]],
          ground: 204, topple: -1
        },
        yard: {
          pieces: [[450, 178, 28, 18], [452, 196, 24, 12]],
          ground: 204
        }
      };
      return R[zone] || null;
    }

    pointInPoly(x, y, pts) {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
      }
      return inside;
    }

    makeChunk(x, y, w, h, ground, opts) {
      opts = opts || {};
      this.trimFragments();
      const cv = document.createElement('canvas');
      cv.width = Math.max(2, Math.round(w * 2));
      cv.height = Math.max(2, Math.round(h * 2));
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(this.station, Math.max(0, x * 2), Math.max(0, y * 2),
        Math.min(cv.width, W * 2), Math.min(cv.height, H * 2), 0, 0, cv.width, cv.height);
      this.fragments.push({
        img: cv, x: x + w / 2, y: y + h / 2, w: w, h: h,
        vx: opts.vx !== undefined ? opts.vx : (Math.random() - 0.5) * 110,
        vy: opts.vy !== undefined ? opts.vy : -12 - Math.random() * 45,
        rot: opts.rot !== undefined ? opts.rot : (Math.random() - 0.5) * 0.3,
        vr: opts.vr !== undefined ? opts.vr : (Math.random() - 0.5) * 1.8,
        ground: ground, settled: false, mat: opts.mat || 'concrete', rest: 0
      });
    }

    // кусок из заранее снятого снимка зоны (для прогрессирующего обрушения)
    chunkFromSnapshot(snap, ox, oy, x, y, w, h, ground, opts) {
      opts = opts || {};
      this.trimFragments();
      const cv = document.createElement('canvas');
      cv.width = Math.max(2, Math.round(w * 2));
      cv.height = Math.max(2, Math.round(h * 2));
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(snap,
        Math.max(0, (x - ox) * 2), Math.max(0, (y - oy) * 2), w * 2, h * 2,
        0, 0, w * 2, h * 2);
      this.fragments.push({
        img: cv, x: x + w / 2, y: y + h / 2, w: w, h: h,
        vx: opts.vx !== undefined ? opts.vx : (Math.random() - 0.5) * 40,
        vy: opts.vy !== undefined ? opts.vy : Math.random() * 20,
        rot: opts.rot !== undefined ? opts.rot : 0,
        vr: opts.vr !== undefined ? opts.vr : (Math.random() - 0.5) * 0.8,
        ground: ground, settled: false, mat: opts.mat || 'concrete', rest: 0
      });
    }

    // снимок прямоугольника станции для обрушения
    captureRegion(x, y, w, h) {
      const cv = document.createElement('canvas');
      cv.width = Math.max(2, Math.round(w * 2));
      cv.height = Math.max(2, Math.round(h * 2));
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(this.station, x * 2, y * 2, w * 2, h * 2, 0, 0, w * 2, h * 2);
      return cv;
    }

    // прямоугольник в маску пробоин
    maskRect(x, y, w, h) {
      const c = this.cell;
      for (let gy = Math.max(0, Math.floor(y)); gy < Math.min(this.gh, Math.ceil(y + h)); gy++) {
        for (let gx = Math.max(0, Math.floor(x)); gx < Math.min(this.gw, Math.ceil(x + w)); gx++) {
          this.dmg[gy * this.gw + gx] = 1;
        }
      }
      const g = this.mctx;
      g.fillStyle = '#000';
      g.fillRect(x, y, w, h);
    }

    spawnCollapse(zone) {
      const r = this.collapseRegion(zone);
      if (!r) return;
      for (let i = 0; i < r.pieces.length; i++) {
        const p = r.pieces[i];
        this.makeChunk(p[0], p[1], p[2], p[3], r.ground);
      }
      // мебель, стекло, бетон и металл — россыпью, как в WreckBox
      const cols = ['#8d939a', '#6e747b', '#5f656c', '#aab0b6', '#7a4b2a', '#b0543f',
        '#c7a640', '#8bb6c9', '#d9d2c4', '#4e5a63'];
      for (let i = 0; i < 26; i++) {
        const bx = r.pieces[0][0] + Math.random() * (r.pieces[r.pieces.length - 1][0] + r.pieces[r.pieces.length - 1][2] - r.pieces[0][0]);
        const by = r.pieces[0][1] + Math.random() * 42;
        this.fragments.push({
          x: bx, y: by, w: 2 + Math.random() * 9, h: 2 + Math.random() * 7,
          vx: (Math.random() - 0.5) * 115, vy: -10 - Math.random() * 45,
          rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 6,
          ground: r.ground, settled: false, mat: 'concrete',
          color: cols[(Math.random() * cols.length) | 0]
        });
      }
      this.debris(r.pieces[0][0] + 10, r.pieces[0][1] + 10, 'concrete', 18);
      for (let i = 0; i < 8; i++) {
        this.spawn('dust', r.pieces[0][0] + Math.random() * 90, r.pieces[0][1] + Math.random() * 50,
          (Math.random() - 0.5) * 24, -4 - Math.random() * 12, 1.2 + Math.random(), 3 + Math.random() * 4);
      }
      this.shake = Math.max(this.shake, 12);
    }

    maskCollapse(zone) {
      const r = this.collapseRegion(zone);
      if (!r) return;
      let minX = W, minY = H, maxX = 0, maxY = 0;
      for (let i = 0; i < r.pieces.length; i++) {
        const p = r.pieces[i];
        minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]);
        maxX = Math.max(maxX, p[0] + p[2]); maxY = Math.max(maxY, p[1] + p[3]);
      }
      const c = this.cell;
      for (let gy = Math.max(0, Math.floor(minY)); gy < Math.min(this.gh, Math.ceil(maxY)); gy++) {
        for (let gx = Math.max(0, Math.floor(minX)); gx < Math.min(this.gw, Math.ceil(maxX)); gx++) {
          this.dmg[gy * this.gw + gx] = 1;
        }
      }
      const g = this.mctx;
      g.fillStyle = '#000';
      g.fillRect(minX, minY, maxX - minX, maxY - minY);
      this.rebuildHoleEdges();
    }

    handleCollapses(sim) {
      const col = sim.collapsed || {};
      Object.keys(col).forEach((zone) => {
        if (!col[zone] || this.collapsedSeen[zone]) return;
        this.collapsedSeen[zone] = true;
        this.dropProps(zone);

        const reg = this.collapseRegion(zone);
        // строительные блоки зоны умирают сразу, но без своих кусков:
        // визуал дают плиты из снимка, падающие по очереди
        if (this.zoneHasParts(zone)) this.killZoneParts(zone, { noChunks: true });

        let snap = null, ox = 0, oy = 0;
        if (reg) {
          let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
          for (let i = 0; i < reg.pieces.length; i++) {
            const p = reg.pieces[i];
            minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]);
            maxX = Math.max(maxX, p[0] + p[2]); maxY = Math.max(maxY, p[1] + p[3]);
          }
          ox = minX; oy = minY;
          snap = this.captureRegion(minX, minY, maxX - minX, maxY - minY);
          this.collapseQueue.push({
            zone: zone, reg: reg, snap: snap, ox: ox, oy: oy,
            i: 0, t: 0, step: reg.topple ? 0.3 : 0.17
          });
        } else {
          this.maskCollapse(zone);
        }
        this.sfxq('crumble', 1);
        this.shake = Math.max(this.shake, 11);
        if (sim.scarePeople) {
          const c = sim.zoneCenter(zone);
          sim.scarePeople(c.x, c.y, 84);
        }
      });
    }

    updateCollapseQueue(dt, sim) {
      let reMask = false;
      for (let qi = this.collapseQueue.length - 1; qi >= 0; qi--) {
        const q = this.collapseQueue[qi];
        q.t += dt;
        const reg = q.reg;
        while (q.i < reg.pieces.length && q.t >= q.i * q.step + 0.06) {
          const p = reg.pieces[q.i];
          const dir = reg.topple || 0;
          const opts = dir
            ? { // труба/градирня валятся на бок: верхушка улетает дальше
              vx: dir * (20 + q.i * 22) + (Math.random() - 0.5) * 10,
              vy: -2 + Math.random() * 8,
              vr: dir * (0.45 + Math.random() * 0.6),
              rot: 0, mat: 'concrete'
            }
            : { // плиты перекрытия оседают вниз
              vx: (Math.random() - 0.5) * 30,
              vy: 4 + Math.random() * 16,
              vr: (Math.random() - 0.5) * 0.9,
              rot: 0, mat: 'concrete'
            };
          if (q.snap) {
            this.chunkFromSnapshot(q.snap, q.ox, q.oy, p[0], p[1], p[2], p[3], reg.ground, opts);
          } else {
            this.makeChunk(p[0], p[1], p[2], p[3], reg.ground, opts);
          }
          this.maskRect(p[0], p[1], p[2], p[3]);
          reMask = true;
          // пыль и мелкий щебень из-под плиты
          for (let k = 0; k < 7; k++) {
            this.spawn('dust', p[0] + Math.random() * p[2], p[1] + p[3] - 2,
              (Math.random() - 0.5) * 26, -2 - Math.random() * 10,
              1.2 + Math.random(), 3 + Math.random() * 5);
          }
          for (let k = 0; k < 4; k++) {
            if (this.fragments.length > 250) break;
            this.fragments.push({
              x: p[0] + Math.random() * p[2], y: p[1] + p[3] - 3,
              w: 1.5 + Math.random() * 4, h: 1.5 + Math.random() * 3,
              vx: (Math.random() - 0.5) * 80, vy: -6 - Math.random() * 26,
              rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 7,
              ground: reg.ground, settled: false, mat: 'concrete',
              color: ['#8d939a', '#6e747b', '#aab0b6'][(Math.random() * 3) | 0]
            });
          }
          this.shake = Math.max(this.shake, 8);
          this.sfxq('thud', 0.8);
          q.i++;
        }
        if (q.i >= reg.pieces.length) {
          // зона обрушилась полностью: контрольная маска и финальный завал
          this.maskCollapse(q.zone);
          const last = reg.pieces[reg.pieces.length - 1];
          this.debris(last[0] + last[2] / 2, reg.ground - 8, 'concrete', 16);
          for (let k = 0; k < 14; k++) {
            this.spawn('dust', last[0] + Math.random() * (last[2] + 40) - 20, reg.ground - 4 - Math.random() * 10,
              (Math.random() - 0.5) * 34, -4 - Math.random() * 14, 1.8 + Math.random() * 1.6, 5 + Math.random() * 7);
          }
          this.collapseDone = this.collapseDone || {};
          this.collapseDone[q.zone] = true;
          this.collapseQueue.splice(qi, 1);
          this.shake = Math.max(this.shake, 10);
        }
      }
      if (reMask) this.rebuildHoleEdges();
    }

    updateFragments(dt, sim) {
      const BOUNCE = { concrete: 0.18, metal: 0.34, graphite: 0.22, dirt: 0.06, glass: 0.12 };
      dt = Math.min(dt, 0.05);
      for (let i = this.fragments.length - 1; i >= 0; i--) {
        const f = this.fragments[i];

        // улёгшиеся стареют и запекаются в кучу
        if (f.settled) {
          f.rest = (f.rest || 0) + dt;
          if (f.rest > 18 || this.fragments.length > 260) {
            this.bakeFragment(f, i);
          }
          continue;
        }

        const mat = f.mat || (f.img ? 'concrete' : f.glass ? 'glass' : 'concrete');
        const mass = f.img ? Math.max(0.6, f.w * f.h * 0.02) : Math.max(0.15, f.w * f.h * 0.05);

        // гравитация + сопротивление воздуха (лёгкие куски парят)
        f.vy += 135 * dt;
        const drag = 0.42 / Math.max(0.3, mass);
        const k = Math.max(0, 1 - drag * dt);
        f.vx *= k;
        f.vy *= Math.max(0, 1 - drag * 0.35 * dt);
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.rot += f.vr * dt;
        f.vr *= Math.max(0, 1 - 0.5 * dt);

        // стена мира
        if (f.x < 4) { f.x = 4; f.vx = Math.abs(f.vx) * 0.3; }
        if (f.x > W - 4) { f.x = W - 4; f.vx = -Math.abs(f.vx) * 0.3; }

        // поверхность: земля + куча обломков
        const surf = f.ground - this.rubbleAt(f.x, f.ground);
        if (f.y + f.h / 2 >= surf) {
          const impactV = Math.abs(f.vy);
          const energy = mass * impactV / 100;         // «джоули» мира 600×340
          f.y = surf - f.h / 2;

          if (impactV > 26) {
            // звонкий удар: пыль, тряска, звук, урон тому, что внизу
            const bounce = BOUNCE[mat] || 0.2;
            f.vy = -impactV * bounce;
            f.vx *= 0.62;
            f.vr = f.vr * 0.4 + (Math.random() - 0.5) * impactV * 0.02;
            if (energy > 0.25) {
              const dustN = Math.min(9, 2 + Math.round(energy * 5));
              for (let q = 0; q < dustN; q++) {
                this.spawn('dust', f.x + (Math.random() - 0.5) * f.w * 1.6, surf - 1,
                  (Math.random() - 0.5) * (14 + energy * 30), -3 - Math.random() * (6 + energy * 10),
                  0.9 + Math.random() * 0.9, 2.5 + Math.random() * 3 + energy * 2);
              }
              this.shake = Math.min(16, this.shake + energy * 1.4);
              if (energy > 0.5) this.sfxq('thud', Math.min(1, energy / 2));
              if (sim && sim.debrisImpact) {
                sim.debrisImpact(f.x, surf, Math.min(3, energy), mat);
              }
              // тяжёлая плита при жёсткой посадке колется на осколки
              if (f.img && impactV > 150 && this.fragments.length < 240) {
                const cols = ['#8d939a', '#aab0b6', '#6e747b', '#7f858c'];
                for (let q = 0; q < 4; q++) {
                  this.fragments.push({
                    x: f.x + (Math.random() - 0.5) * f.w, y: surf - 2,
                    w: 1.5 + Math.random() * 3.5, h: 1.5 + Math.random() * 3,
                    vx: (Math.random() - 0.5) * 90, vy: -20 - Math.random() * 50,
                    rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 9,
                    ground: f.ground, settled: false, mat: mat,
                    color: cols[(Math.random() * cols.length) | 0]
                  });
                }
                f.w *= 0.7; f.h *= 0.7;
                f.img = null;
                f.color = cols[(Math.random() * cols.length) | 0];
              }
            }
          } else {
            // мягкая посадка: улёгся в кучу
            f.vy = 0; f.vx = 0; f.vr = 0;
            f.settled = true;
            f.rest = 0;
            f.y = surf - f.h / 2;
            this.addRubble(f.x, Math.max(3, f.w), Math.min(4, f.h * 0.34), f.ground);
            if (mass > 1.2) {
              this.spawn('dust', f.x, surf - 1, (Math.random() - 0.5) * 10, -2 - Math.random() * 5,
                0.7, 2 + Math.random() * 2);
              this.sfxq('thud', 0.25);
            }
          }
          // уголёк/искра от металла
          if (mat === 'metal' && impactV > 90 && Math.random() < 0.5) {
            this.spawn('ember', f.x, surf - 2, (Math.random() - 0.5) * 30, -20 - Math.random() * 40,
              0.4 + Math.random() * 0.4, 0.8);
          }
        }
      }
    }

    // улёгшийся обломок запекается в кучу: кусок исчезает, силуэт и декор остаются
    bakeFragment(f, idx) {
      if (this.decals.rubble.length > 150) this.decals.rubble.shift();
      const kind = f.mat || (f.img ? 'concrete' : 'concrete');
      const pal = kind === 'metal' ? ['#b8953c', '#6f6030', '#8f7a2e']
        : kind === 'dirt' ? ['#6b4a2d', '#51371f', '#7a5837']
          : kind === 'graphite' ? ['#4d5259', '#3c4148', '#5f656d']
            : ['#a9aeb4', '#7f858c', '#8d939a'];
      const pieces = [];
      const n = clamp(Math.round(f.w * 0.8), 2, 8);
      for (let q = 0; q < n; q++) {
        pieces.push({
          dx: (Math.random() - 0.5) * f.w * 1.4,
          dy: (Math.random() - 0.8) * 3,
          w: 1 + Math.random() * Math.min(4, f.w * 0.4),
          h: 0.8 + Math.random() * 2,
          c: pal[(Math.random() * pal.length) | 0]
        });
      }
      this.decals.rubble.push({ x: f.x, y: f.ground - this.rubbleAt(f.x, f.ground), pieces: pieces });
      this.fragments.splice(idx, 1);
    }

    drawFragments(ctx, minG, maxG) {
      minG = minG === undefined ? -1e9 : minG;
      maxG = maxG === undefined ? 1e9 : maxG;
      for (let i = 0; i < this.fragments.length; i++) {
        const f = this.fragments[i];
        if (f.ground < minG || f.ground >= maxG) continue;
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.rot);
        if (f.img) {
          ctx.drawImage(f.img, -f.w / 2, -f.h / 2, f.w, f.h);
          // кромка скола на летящей плите
          ctx.fillStyle = 'rgba(30,33,38,0.4)';
          ctx.fillRect(-f.w / 2, f.h / 2 - 1, f.w, 1);
        } else if (f.glass) {
          ctx.globalAlpha = 0.75;
          ctx.fillStyle = f.color || '#9fd4e8';
          ctx.fillRect(-f.w / 2, -f.h / 2, f.w, f.h);
          ctx.globalAlpha = 0.9;
          ctx.fillStyle = 'rgba(255,255,255,0.55)';
          ctx.fillRect(-f.w / 2, -f.h / 2, Math.max(0.5, f.w * 0.3), 0.5);
          ctx.globalAlpha = 1;
        } else {
          ctx.fillStyle = f.color || '#7d858d';
          ctx.fillRect(-f.w / 2, -f.h / 2, f.w, f.h);
          ctx.fillStyle = 'rgba(20,22,25,0.35)';
          ctx.fillRect(-f.w / 2, -f.h / 2, f.w, 1);
          if (f.w > 5) {
            ctx.fillStyle = 'rgba(255,255,255,0.18)';
            ctx.fillRect(-f.w / 2 + 1, 0, f.w - 2, 0.7);
          }
        }
        ctx.restore();
      }
    }

    // кучи щебня: силуэт по полю высот + крапинки
    drawRubblePiles(ctx, underground) {
      const layers = underground
        ? [{ arr: this.rubbleU, base: 300, c1: '#5f656c', c2: '#7f858c', c3: '#4a5057' }]
        : [{ arr: this.rubbleG, base: 208, c1: '#6d737a', c2: '#8d939a', c3: '#565c63' }];
      for (let li = 0; li < layers.length; li++) {
        const L2 = layers[li];
        const a = L2.arr;
        let any = false;
        for (let x = 0; x <= W; x++) if (a[x] > 0.4) { any = true; break; }
        if (!any) continue;
        ctx.beginPath();
        ctx.moveTo(0, L2.base + 4);
        for (let x = 0; x <= W; x++) {
          ctx.lineTo(x, L2.base - a[x]);
        }
        ctx.lineTo(W, L2.base + 4);
        ctx.closePath();
        ctx.fillStyle = L2.c1;
        ctx.fill();
        // крапинки щебня
        for (let x = 0; x <= W; x += 2) {
          const h = a[x];
          if (h < 0.8) continue;
          const hh = this.hash(x + 3, li * 77 + 11);
          const hh2 = this.hash(x * 7 + 1, li * 33 + 5);
          ctx.fillStyle = hh > 0.6 ? L2.c2 : L2.c3;
          const px = x;
          const py = L2.base - hh2 * h;
          ctx.fillRect(px, py, 1 + (hh > 0.85 ? 1 : 0), 1);
          if (h > 3 && hh2 > 0.8) {
            ctx.fillStyle = 'rgba(20,22,25,0.4)';
            ctx.fillRect(px + 1, py + 1, 1, 1);
          }
        }
      }
    }

    spawnExplosionFragments(cx, cy, e) {
      e = e || 1;
      const n = Math.min(20, Math.round(6 + e * 9));
      for (let i = 0; i < n; i++) {
        const w = 6 + Math.random() * (10 + e * 8);
        const h = 5 + Math.random() * (8 + e * 6);
        const a = Math.random() * Math.PI * 2;
        const spd = (90 + Math.random() * 130) * (0.5 + e);
        this.makeChunk(cx - w / 2 + Math.cos(a) * (4 + Math.random() * 10),
          cy - h / 2 + Math.sin(a) * (4 + Math.random() * 8),
          w, h, cy > 302 ? 320 : (cy > 212 ? 300 : 204), {
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd * 0.7 - 30 - Math.random() * 40,
            vr: (Math.random() - 0.5) * (3 + e * 4),
            rot: (Math.random() - 0.5) * 0.5,
            mat: Math.random() < 0.3 ? 'metal' : 'concrete'
          });
      }
      // стеклянная крошка и щепки
      for (let i = 0; i < Math.round(8 + e * 12); i++) {
        if (this.fragments.length > 250) break;
        const a = Math.random() * Math.PI * 2;
        const spd = (120 + Math.random() * 180) * (0.5 + e);
        this.fragments.push({
          x: cx, y: cy,
          w: 1.5 + Math.random() * 5, h: 1.5 + Math.random() * 4,
          vx: Math.cos(a) * spd, vy: Math.sin(a) * spd * 0.7 - 40 - Math.random() * 50,
          rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 14,
          ground: cy > 302 ? 320 : (cy > 212 ? 300 : 204), settled: false,
          mat: Math.random() < 0.4 ? 'metal' : 'concrete',
          color: ['#8d939a', '#6e747b', '#c7a640', '#b0543f', '#aab0b6'][(Math.random() * 5) | 0]
        });
      }
    }

    // ударная волна толкает всё незакреплённое
    blastImpulse(cx, cy, r, e) {
      const push = (obj, massK) => {
        const dx = obj.x - cx, dy = obj.y - cy;
        const d = Math.max(4, Math.hypot(dx, dy));
        if (d > r) return;
        const fall = 1 - d / r;
        const imp = e * fall * 240 * massK;
        obj.vx = (obj.vx || 0) + dx / d * imp;
        obj.vy = (obj.vy || 0) + dy / d * imp * 0.8 - fall * e * 30;
        if (obj.settled && imp > 24) {
          // куча разлетается от близкого взрыва
          obj.settled = false;
          obj.rest = 0;
          obj.vr = (obj.vr || 0) + (Math.random() - 0.5) * imp * 0.08;
        }
      };
      for (let i = 0; i < this.fragments.length; i++) {
        const f = this.fragments[i];
        const massK = f.img ? 1.6 / Math.max(0.6, f.w * f.h * 0.02) : 1.2 / Math.max(0.2, f.w * f.h * 0.05);
        push(f, Math.min(2.4, massK));
      }
      for (let i = 0; i < this.parts.length; i++) {
        const p = this.parts[i];
        if (p.type === 'debris' || p.type === 'dust' || p.type === 'smoke' || p.type === 'steam') {
          push(p, 1.4);
        }
      }
      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i];
        const dx = p.x + p.w / 2 - cx, dy = p.y + p.h / 2 - cy;
        const d = Math.max(4, Math.hypot(dx, dy));
        if (d > r) continue;
        p.loose = true;
        p.settled = false;
        const fall = 1 - d / r;
        p.vx = dx / d * fall * e * 190;
        p.vy = dy / d * fall * e * 110 - fall * e * 40;
        p.vr = (Math.random() - 0.5) * e * 8;
      }
    }

    handleBlasts(sim, dt) {
      const list = sim.blasts || [];
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b._seen) continue;
        b._seen = true;
        this.blastRings.push({ x: b.x, y: b.y, r: 5, max: b.r * 2.1, t: 0, e: b.e });
        if (this.blastRings.length > 8) this.blastRings.shift();
        this.shake = Math.max(this.shake, 6 + b.e * 13);
        this.impactFlash = Math.max(this.impactFlash, 0.14 + b.e * 0.2);
        this.spawnExplosionFragments(b.x, b.y, b.e);
        this.blastImpulse(b.x, b.y, b.r * 1.5, b.e);
        this.damagePartsIn(b.x, b.y, b.r * 0.85, b.e * 1.5);
        this.knockProps(b.x, b.y, b.r * 1.2, b.e);
        // пыль кольцом
        const n = Math.round(12 + b.e * 16);
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          this.spawn('dust', b.x + Math.cos(a) * 6, b.y + Math.sin(a) * 5,
            Math.cos(a) * (40 + b.e * 70), Math.sin(a) * (30 + b.e * 50) - 10,
            1 + Math.random() * 1.2, 3 + Math.random() * 5);
        }
        for (let k = 0; k < Math.round(6 + b.e * 8); k++) {
          this.spawn('fire', b.x + (Math.random() - 0.5) * 14, b.y + (Math.random() - 0.5) * 10,
            (Math.random() - 0.5) * 80 * b.e, -14 - Math.random() * 60 * b.e,
            0.4 + Math.random() * 0.7, 2 + Math.random() * 4);
        }
        // опалина в эпицентре
        if (this.decals.scorch.length > 110) this.decals.scorch.shift();
        this.decals.scorch.push({
          x: b.x, y: b.y, rx: b.r * (0.5 + b.e * 0.3), ry: b.r * (0.3 + b.e * 0.2),
          rot: Math.random() * 6.28, a: 0.2 + b.e * 0.14, kind: 'concrete'
        });
        if (b.y > 204 && !this.inBuilding(b.x, b.y)) {
          this.destroyGround(b.x, b.y, 5 + b.e * 8);
        }
      }
      // кольца расширяются и гаснут
      for (let i = this.blastRings.length - 1; i >= 0; i--) {
        const rg = this.blastRings[i];
        rg.t += dt;
        rg.r = rg.max * (1 - Math.exp(-rg.t * 7));
        if (rg.t > 0.75) this.blastRings.splice(i, 1);
      }
    }

    drawBlastRings(ctx) {
      for (let i = 0; i < this.blastRings.length; i++) {
        const rg = this.blastRings[i];
        const a = Math.max(0, 1 - rg.t / 0.75);
        ctx.strokeStyle = 'rgba(255,238,200,' + (a * 0.5 * Math.min(1, rg.e)) + ')';
        ctx.lineWidth = 1 + a * 2;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(200,210,220,' + (a * 0.22) + ')';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, rg.r * 0.82, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.lineWidth = 1;
    }

    makeProps() {
      const defs = [
        { zone: 'lab', type: 'desk', x: 498, y: 183, w: 16, h: 7, ground: 190 },
        { zone: 'lab', type: 'chair', x: 518, y: 184, w: 6, h: 6, ground: 190 },
        { zone: 'lab', type: 'cabinet', x: 560, y: 176, w: 10, h: 14, ground: 190 },
        { zone: 'lab', type: 'monitor', x: 540, y: 181, w: 8, h: 9, ground: 190 },
        { zone: 'hall', type: 'barrel', x: 44, y: 188, w: 8, h: 10, ground: 198 },
        { zone: 'hall', type: 'crate', x: 142, y: 188, w: 10, h: 10, ground: 198 },
        { zone: 'hall', type: 'toolbox', x: 80, y: 192, w: 11, h: 6, ground: 198 },
        { zone: 'turb', type: 'toolbox', x: 226, y: 194, w: 12, h: 6, ground: 200 },
        { zone: 'turb', type: 'crate', x: 300, y: 191, w: 9, h: 9, ground: 200 },
        { zone: 'annex', type: 'desk', x: 168, y: 183, w: 14, h: 7, ground: 190 },
        { zone: 'base', type: 'barrel', x: 56, y: 296, w: 8, h: 10, ground: 306 },
        { zone: 'base', type: 'crate', x: 200, y: 297, w: 9, h: 9, ground: 306 },
        { zone: 'base', type: 'toolbox', x: 252, y: 300, w: 10, h: 6, ground: 306 }
      ];
      return defs.map((p) => ({
        zone: p.zone, type: p.type, x: p.x, y: p.y, w: p.w, h: p.h,
        ground: p.ground, loose: false, settled: false,
        vx: 0, vy: 0, rot: 0, vr: 0
      }));
    }

    knockProps(x, y, r, power) {
      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i];
        if (p.loose) continue;
        if (Math.hypot(p.x + p.w / 2 - x, p.y + p.h / 2 - y) > r) continue;
        p.loose = true;
        p.vx = (Math.random() - 0.5) * (50 + 40 * (power || 1));
        p.vy = -12 - Math.random() * 34;
        p.vr = (Math.random() - 0.5) * 5;
      }
    }

    dropProps(zone) {
      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i];
        if (zone && p.zone !== zone) continue;
        if (p.loose) continue;
        p.loose = true;
        p.vx = (Math.random() - 0.5) * 42;
        p.vy = -8 - Math.random() * 28;
        p.vr = (Math.random() - 0.5) * 4;
      }
    }

    updateProps(dt) {
      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i];
        if (!p.loose || p.settled) continue;
        p.vy += 160 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        // мебель падает на кучи щебня
        const surf = p.ground - this.rubbleAt(p.x + p.w / 2, p.ground);
        if (p.y + p.h >= surf) {
          const impactV = Math.abs(p.vy);
          p.y = surf - p.h;
          p.vy *= -0.2;
          p.vx *= 0.5;
          p.vr *= 0.5;
          if (impactV < 26) {
            p.settled = true; p.vy = 0; p.vx = 0; p.vr = 0;
            for (let k = 0; k < 2; k++) {
              this.spawn('dust', p.x + p.w / 2, surf - 1, (Math.random() - 0.5) * 8,
                -2 - Math.random() * 4, 0.6, 2);
            }
            if (impactV > 12) this.sfxq('thud', 0.3);
          }
        }
        p.x = clamp(p.x, 2, W - p.w - 2);
      }
    }

    drawProps(ctx, minG, maxG) {
      minG = minG === undefined ? -1e9 : minG;
      maxG = maxG === undefined ? 1e9 : maxG;
      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i];
        if (p.ground < minG || p.ground >= maxG) continue;
        ctx.save();
        ctx.translate(p.x + p.w / 2, p.y + p.h / 2);
        ctx.rotate(p.rot || 0);
        const hw = p.w / 2, hh = p.h / 2;
        ctx.fillStyle = 'rgba(10,10,10,0.25)';
        ctx.fillRect(-hw, hh - 1, p.w, 1);
        if (p.type === 'desk') {
          ctx.fillStyle = '#7a5534';
          ctx.fillRect(-hw, -hh + 1, p.w, 2);
          ctx.fillStyle = '#9a6c42';
          ctx.fillRect(-hw + 1, -hh + 1, p.w - 2, 1);
          ctx.fillStyle = '#5c3f27';
          ctx.fillRect(-hw + 2, -hh + 3, 1, p.h - 2);
          ctx.fillRect(hw - 3, -hh + 3, 1, p.h - 2);
          ctx.fillStyle = '#e5e0d2';
          ctx.fillRect(-hw + 4, -hh, 4, 2);
          ctx.fillStyle = '#3d4852';
          ctx.fillRect(hw - 7, -hh - 1, 3, 2);
        } else if (p.type === 'chair') {
          ctx.fillStyle = '#3e4a55';
          ctx.fillRect(-hw + 1, -hh + 2, p.w - 2, 2);
          ctx.fillRect(-hw + 1, -hh - 2, 1, 5);
          ctx.fillStyle = '#57646f';
          ctx.fillRect(-hw + 1, -hh + 1, p.w - 2, 1);
        } else if (p.type === 'cabinet') {
          ctx.fillStyle = '#7c858d';
          ctx.fillRect(-hw, -hh, p.w, p.h);
          ctx.fillStyle = '#9aa5ad';
          ctx.fillRect(-hw + 1, -hh + 1, p.w - 2, 1);
          ctx.fillStyle = '#4b555e';
          for (let k = 0; k < 3; k++) {
            ctx.fillRect(-hw + 2, -hh + 3 + k * 4, p.w - 4, 1);
            ctx.fillRect(hw - 3, -hh + 4 + k * 4, 1, 1);
          }
        } else if (p.type === 'barrel') {
          ctx.fillStyle = '#8d7a2f';
          ctx.fillRect(-hw, -hh, p.w, p.h);
          ctx.fillStyle = '#c7a640';
          ctx.fillRect(-hw + 1, -hh + 1, p.w - 2, 1);
          ctx.fillRect(-hw + 1, -1, p.w - 2, 1);
          ctx.fillStyle = '#4d4322';
          ctx.fillRect(-hw + 2, -hh - 1, p.w - 4, 1);
        } else if (p.type === 'crate') {
          ctx.fillStyle = '#8a6138';
          ctx.fillRect(-hw, -hh, p.w, p.h);
          ctx.strokeStyle = '#5b3d22';
          ctx.strokeRect(-hw + 0.5, -hh + 0.5, p.w - 1, p.h - 1);
          ctx.beginPath();
          ctx.moveTo(-hw + 1, -hh + 1); ctx.lineTo(hw - 1, hh - 1);
          ctx.moveTo(hw - 1, -hh + 1); ctx.lineTo(-hw + 1, hh - 1);
          ctx.stroke();
        } else if (p.type === 'toolbox') {
          ctx.fillStyle = '#b8443c';
          ctx.fillRect(-hw, -hh, p.w, p.h);
          ctx.fillStyle = '#d0d4d8';
          ctx.fillRect(-hw + 1, -hh + 1, p.w - 2, 1);
          ctx.fillStyle = '#3d4146';
          ctx.fillRect(-2, -hh - 2, 4, 2);
        } else if (p.type === 'monitor') {
          ctx.fillStyle = '#3d474f';
          ctx.fillRect(-hw, -hh, p.w, p.h - 3);
          ctx.fillStyle = '#0d151b';
          ctx.fillRect(-hw + 1, -hh + 1, p.w - 2, p.h - 5);
          ctx.fillStyle = '#58c47a';
          ctx.fillRect(-hw + 2, -hh + 2, 3, 1);
          ctx.fillStyle = '#2a333b';
          ctx.fillRect(-2, hh - 3, 4, 3);
        }
        ctx.restore();
      }
    }

    drawComponentDamage(ctx, sim) {
      const list = global.NPP.COMPONENTS;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const hp = sim.damage[c.id];
        if (hp >= 0.985) continue;
        const d = 1 - hp;
        ctx.save();
        ctx.beginPath();
        ctx.rect(c.x, c.y, c.w, c.h);
        ctx.clip();

        // сажа и выгоревшие пятна
        const spots = 2 + Math.round(d * 7);
        for (let k = 0; k < spots; k++) {
          const sx = c.x + 3 + this.hash(k + 1, c.x + 11) * (c.w - 6);
          const sy = c.y + 3 + this.hash(k + 4, c.y + 7) * (c.h - 6);
          ctx.fillStyle = 'rgba(10,9,8,' + (0.08 + d * 0.22) + ')';
          ctx.beginPath();
          ctx.ellipse(sx, sy, 3 + d * 8, 2 + d * 5, this.hash(k + 8, c.y) * 3, 0, Math.PI * 2);
          ctx.fill();
        }

        // трещины от краёв и разломы
        const cracks = Math.round(d * 9);
        ctx.strokeStyle = 'rgba(40,35,30,' + (0.18 + d * 0.35) + ')';
        ctx.lineWidth = d > 0.5 ? 1 : 0.6;
        for (let k = 0; k < cracks; k++) {
          let cx2 = c.x + 2 + this.hash(k + 2, c.y + 3) * (c.w - 4);
          let cy2 = c.y + 2 + this.hash(k + 6, c.y + 9) * (c.h - 4);
          ctx.beginPath();
          ctx.moveTo(cx2, cy2);
          for (let q = 0; q < 3; q++) {
            cx2 += (this.hash(k + q, c.x) - 0.5) * 9;
            cy2 += (this.hash(k + q + 4, c.y) - 0.5) * 7;
            ctx.lineTo(cx2, cy2);
          }
          ctx.stroke();
        }

        // выкрошенные края
        if (d > 0.25) {
          ctx.fillStyle = 'rgba(20,22,25,' + (0.2 + d * 0.4) + ')';
          for (let k = 0; k < Math.round(d * 16); k++) {
            const side = k % 4;
            const ex = side === 0 ? c.x : side === 1 ? c.x + c.w - 2 : c.x + this.hash(k + 1, c.x) * c.w;
            const ey = side === 2 ? c.y : side === 3 ? c.y + c.h - 2 : c.y + this.hash(k + 5, c.y) * c.h;
            ctx.fillRect(ex, ey, 1 + (k % 3), 1 + (k % 2));
          }
        }

        // уцелевшие обломки у основания
        if (hp < 0.35 && hp > 0.001) {
          this.rubble(ctx, c.x + 2, c.y + c.h - 6, c.w - 4, 6);
        }
        ctx.restore();
      }
    }

    // прогрессирующее обрушение зоны ещё идёт?
    collapseAnimDone(zone) {
      for (let i = 0; i < this.collapseQueue.length; i++) {
        if (this.collapseQueue[i].zone === zone) return false;
      }
      return true;
    }

    drawCollapse(ctx, sim) {
      const col = sim.collapsed || {};
      const done = (z) => this.collapseAnimDone(z);
      const dust = (x, y, w) => {
        ctx.fillStyle = 'rgba(150,146,135,0.22)';
        for (let i = 0; i < 7; i++) {
          ctx.beginPath();
          ctx.ellipse(x + i * w / 7, y + Math.sin(this.t + i) * 4, 9 + i * 3, 4 + i, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      };
      const slab = (x1, y1, x2, y2, th) => {
        const a = Math.atan2(y2 - y1, x2 - x1);
        const nx = Math.sin(a) * th, ny = -Math.cos(a) * th;
        ctx.fillStyle = '#6e747b';
        ctx.beginPath();
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        ctx.lineTo(x2 + nx, y2 + ny); ctx.lineTo(x1 + nx, y1 + ny);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#41474e';
        ctx.stroke();
        ctx.fillStyle = '#8d939a';
        ctx.fillRect(x1 + 3, y1 - 1, 5, 1);
        ctx.fillStyle = 'rgba(20,22,25,0.35)';
        for (let i = 0; i < 5; i++) {
          const q = i / 5;
          ctx.fillRect(x1 + (x2 - x1) * q, y1 + (y2 - y1) * q, 2 + (i % 3), 1);
        }
        ctx.strokeStyle = 'rgba(92,74,51,0.7)';
        ctx.beginPath();
        ctx.moveTo(x1 + 2, y1 + 3);
        ctx.lineTo(x2 - 3, y2 + 2);
        ctx.stroke();
      };

      if ((col.hall && done('hall')) || sim.structure.hall < 0.28) {
        // рухнувшая плита покрытия и завал у реактора
        ctx.fillStyle = 'rgba(20,22,25,0.35)';
        ctx.fillRect(34, 120, 120, 84);
        slab(38, 124, 145, 172, 5);
        slab(52, 132, 118, 194, 4);
        ctx.strokeStyle = '#5e4c38';
        ctx.lineWidth = 1;
        for (let i = 0; i < 6; i++) {
          ctx.beginPath();
          ctx.moveTo(55 + i * 10, 130 + (i % 3) * 12);
          ctx.lineTo(65 + i * 9, 160 + (i % 2) * 10);
          ctx.stroke();
        }
        this.rubble(ctx, 38, 194, 112, 12);
        dust(36, 172, 112);
      }
      if ((col.turb && done('turb')) || sim.structure.turb < 0.28) {
        ctx.fillStyle = 'rgba(16,18,21,0.3)';
        ctx.fillRect(206, 166, 116, 40);
        slab(207, 168, 316, 194, 4);
        slab(216, 176, 292, 204, 3);
        this.rubble(ctx, 208, 198, 108, 8);
        dust(210, 190, 104);
      }
      if ((col.annex && done('annex')) || sim.structure.annex < 0.3) {
        ctx.fillStyle = 'rgba(18,20,24,0.35)';
        ctx.fillRect(162, 160, 32, 46);
        slab(164, 164, 190, 198, 3);
        this.rubble(ctx, 164, 201, 28, 5);
      }
      if ((col.lab && done('lab')) || sim.structure.lab < 0.3) {
        ctx.fillStyle = 'rgba(18,20,24,0.32)';
        ctx.fillRect(488, 154, 104, 54);
        slab(492, 158, 584, 196, 4);
        this.rubble(ctx, 490, 202, 100, 5);
        dust(492, 198, 96);
      }
      if ((col.deaer && done('deaer')) || sim.structure.deaer < 0.3) {
        slab(204, 150, 320, 160, 3);
        this.rubble(ctx, 206, 162, 112, 4);
      }
      if ((col.base && done('base')) || sim.structure.base < 0.28) {
        this.rubble(ctx, 30, 316, 296, 8);
      }
      if ((col.tower1 && done('tower1')) || sim.structure.tower1 < 0.28) {
        // верхушка градирни №1 завалена внутрь
        ctx.fillStyle = 'rgba(70,76,82,0.85)';
        ctx.beginPath();
        ctx.moveTo(356, 124); ctx.lineTo(388, 170); ctx.lineTo(356, 168); ctx.closePath(); ctx.fill();
        this.rubble(ctx, 348, 200, 44, 6);
        dust(352, 180, 40);
      }
      if ((col.tower2 && done('tower2')) || sim.structure.tower2 < 0.28) {
        ctx.fillStyle = 'rgba(70,76,82,0.85)';
        ctx.beginPath();
        ctx.moveTo(440, 124); ctx.lineTo(408, 170); ctx.lineTo(440, 168); ctx.closePath(); ctx.fill();
        this.rubble(ctx, 400, 200, 44, 6);
        dust(404, 180, 40);
      }
      if ((col.vent && done('vent')) || sim.structure.vent < 0.28) {
        // венттруба упала на бок, верхушка торчит слева
        ctx.fillStyle = '#4b4f54';
        ctx.save();
        ctx.translate(336, 200);
        ctx.rotate(-1.35);
        ctx.fillRect(-5, -58, 10, 60);
        ctx.fillStyle = '#5c6167';
        ctx.fillRect(-6, -58, 12, 4);
        ctx.restore();
        this.rubble(ctx, 322, 200, 26, 5);
        dust(326, 190, 24);
      }
      if ((col.yard && done('yard')) || sim.structure.yard < 0.28) {
        this.rubble(ctx, 444, 202, 40, 5);
      }
    }

    drawCracks(ctx, sim) {
      const zones = [
        { id: 'hall', x: 32, y: 118, w: 126, h: 92 },
        { id: 'annex', x: 160, y: 158, w: 36, h: 52 },
        { id: 'turb', x: 202, y: 166, w: 124, h: 44 },
        { id: 'deaer', x: 202, y: 146, w: 124, h: 18 },
        { id: 'lab', x: 486, y: 150, w: 108, h: 60 },
        { id: 'base', x: 24, y: 214, w: 310, h: 112 }
      ];
      for (let z = 0; z < zones.length; z++) {
        const o = zones[z];
        const st = sim.structure[o.id];
        if (st > 0.86) continue;
        const d = 1 - st;
        ctx.strokeStyle = 'rgba(46,40,34,' + Math.min(0.55, 0.12 + d * 0.5) + ')';
        ctx.lineWidth = 1;
        const cracks = Math.round(d * 8);
        for (let i = 0; i < cracks; i++) {
          let x = o.x + 5 + this.hash(i + 1, o.x) * (o.w - 10);
          let y = o.y + 3 + this.hash(i + 5, o.y) * (o.h - 8);
          const len = 4 + d * 12;
          ctx.beginPath();
          ctx.moveTo(x, y);
          for (let k = 0; k < 4; k++) {
            x += (this.hash(i * 9 + k, o.y) - 0.5) * 6;
            y += len / 4;
            ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        // выкрошенный бетон по краям
        ctx.fillStyle = 'rgba(26,30,36,' + Math.min(0.55, 0.15 + d * 0.45) + ')';
        const chips = Math.round(d * 28);
        for (let i = 0; i < chips; i++) {
          const edge = i % 2 ? o.x + 1 : o.x + o.w - 3;
          const cy = o.y + 4 + this.hash(i + 3, o.x + 7) * (o.h - 8);
          ctx.fillRect(edge, cy, 2, 1 + (i % 2));
        }
        // обломки у основания
        if (st < 0.4) {
          for (let i = 0; i < 9; i++) {
            const rx = o.x + 3 + this.hash(i + 11, o.y) * (o.w - 6);
            ctx.fillStyle = i % 2 ? '#8d939a' : '#a6abb1';
            ctx.fillRect(rx, o.y + o.h - 3 - (i % 3), 2 + (i % 3), 1 + (i % 2));
          }
        }
      }
    }

    drawHover(ctx) {
      if (!this.hoverId) return;
      const c = global.NPP.COMPONENTS.find((x) => x.id === this.hoverId);
      if (!c) return;
      ctx.strokeStyle = this.tool === 'damage' ? '#e05252' : this.tool === 'repair' ? '#58c47a' : '#e8b84b';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w - 1, c.h - 1);
      ctx.setLineDash([]);
    }

    drawAlarm(ctx, sim) {
      if (!sim.alarms.length) return;
      const bad = sim.alarms.some((a) => a.level === 'bad');
      const a = (bad ? 0.2 : 0.1) + 0.08 * Math.sin(this.t * 6);
      const g = ctx.createRadialGradient(W / 2, H / 2, 80, W / 2, H / 2, 280);
      g.addColorStop(0, 'rgba(224,60,60,0)');
      g.addColorStop(1, 'rgba(224,60,60,' + a + ')');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  global.NPP = global.NPP || {};
  global.NPP.Renderer = Renderer;
})(window);
