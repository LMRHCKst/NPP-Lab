/* АЭС·ЛАБ — сборка: UI, ввод, цикл */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const SAVE_KEY = 'npp-lab-save-v1';

  window.addEventListener('error', function (e) {
    const box = $('err');
    box.style.display = 'block';
    box.textContent = 'Ошибка: ' + e.message + '  (' + (e.filename || '') + ':' + (e.lineno || '') + ')';
  });

  const sim = new NPP.Sim('rbmk');
  const renderer = new NPP.Renderer($('view'));
  const audio = new NPP.Audio();
  document.documentElement.style.setProperty('--tex-panel', 'url(' + renderer.panelTexture() + ')');

  let lastEventT = -1;
  let speed = 1;
  let lastSpeed = 1;
  let uiTimer = 0;
  let logTimer = 0;
  let saveTimer = 0;

  function ensureAudio() { audio.ensure(); }
  window.addEventListener('pointerdown', ensureAudio);
  window.addEventListener('keydown', ensureAudio);

  function matOf(id) {
    return ['drumA1', 'drumA2', 'drumB1', 'drumB2', 'turbine1', 'turbine2',
      'pumpsL', 'pumpsR', 'diesel', 'transformer', 'deaerator'].indexOf(id) >= 0
      ? 'metal' : 'concrete';
  }

  const stage = $('stage');
  const tooltip = $('tooltip');

  /* ---------- сценарии ---------- */
  const scenarioSel = $('scenario');
  NPP.SCENARIOS.forEach(function (s) {
    const o = document.createElement('option');
    o.value = s.id;
    o.textContent = s.name;
    scenarioSel.appendChild(o);
  });

  /* ---------- параметры ---------- */
  const PARAMS = [
    { id: 'power', name: 'Мощность', unit: '%', max: 120, warn: 106, get: (s) => (s.power + s.decay * s.R.thermal) / s.R.thermal * 100, fmt: (v) => v.toFixed(0), color: '#e8b84b' },
    { id: 'mwe', name: 'Эл. мощность', unit: 'МВт', max: 1100, warn: 1060, get: (s) => s.output, fmt: (v) => v.toFixed(0), color: '#58c47a' },
    { id: 'fuel', name: 'Топливо', unit: '°C', max: 2500, warn: 1200, get: (s) => s.fuelT, fmt: (v) => v.toFixed(0), color: '#e07a3a' },
    { id: 'cool', name: 'Теплоноситель', unit: '°C', max: 400, warn: 345, get: (s) => s.coolT, fmt: (v) => v.toFixed(0), color: '#e0a33a' },
    { id: 'press', name: 'Давление', unit: 'МПа', max: 20, warn: 17.5, get: (s) => s.pressure, fmt: (v) => v.toFixed(1), color: '#7fb2d9' },
    { id: 'level', name: 'Уровень', unit: '%', max: 110, warn: 40, low: true, get: (s) => s.level, fmt: (v) => v.toFixed(0), color: '#4f9fd0' },
    { id: 'orm', name: 'ОРМ', unit: '', max: 40, warn: 18, low: true, get: (s) => s.orm, fmt: (v) => v.toFixed(0), color: '#b07ed9' },
    { id: 'hot', name: 'Макс. топливо', unit: '°C', max: 2500, warn: 1400, get: (s) => s.maxFuel, fmt: (v) => v.toFixed(0), color: '#e07a3a' },
    { id: 'rpm', name: 'Турбина', unit: '%', max: 125, warn: 112, get: (s) => s.turbineSpeed * 100, fmt: (v) => v.toFixed(0), color: '#7fb2d9' },
    { id: 'void', name: 'Пустотность', unit: '%', max: 100, warn: 35, get: (s) => s.void * 100, fmt: (v) => v.toFixed(0), color: '#c9a35b' },
    { id: 'xenon', name: 'Ксенон', unit: '%', max: 200, warn: 135, get: (s) => s.xenon / 5.7 * 100, fmt: (v) => v.toFixed(0), color: '#b07ed9' },
    { id: 'h2', name: 'Водород', unit: '%', max: 15, warn: 4, get: (s) => s.h2, fmt: (v) => v.toFixed(1), color: '#e05252' },
    { id: 'release', name: 'Выброс', unit: '%', max: 100, warn: 3, get: (s) => s.release * 100, fmt: (v) => v.toFixed(1), color: '#78e678' },
    { id: 'hall', name: 'Зал', unit: '%', max: 100, warn: 60, low: true, get: (s) => s.structure.hall * 100, fmt: (v) => v.toFixed(0), color: '#c9a35b' },
    { id: 'turb', name: 'Турбинный', unit: '%', max: 100, warn: 60, low: true, get: (s) => s.structure.turb * 100, fmt: (v) => v.toFixed(0), color: '#c9a35b' }
  ];

  const paramEls = {};
  const paramsBox = $('params');
  PARAMS.forEach(function (p) {
    const wrap = document.createElement('div');
    wrap.className = 'param';
    wrap.innerHTML = '<div class="row"><span class="nm">' + p.name + '</span><span class="vl" id="pv_' + p.id + '">0</span></div>' +
      '<div class="bar"><i id="pb_' + p.id + '" style="background:' + p.color + '"></i></div>';
    paramsBox.appendChild(wrap);
    paramEls[p.id] = { v: $('pv_' + p.id), b: $('pb_' + p.id) };
  });

  /* ---------- элементы ---------- */
  const clock = $('clock');
  const stateEl = $('state');
  const mweEl = $('mwe');
  const thermalEl = $('thermalPct');
  const statusText = $('statusText');
  const freqEl = $('freq');
  const ormEl = $('ormTag');
  const doseEl = $('dose');
  const boronEl = $('boronTag');
  const typeinfo = $('typeinfo');
  const alarmBar = $('alarmBar');
  const logEl = $('log');
  const loopsEl = $('loops');

  const sliders = {
    rods: $('rods'), pumpA: $('pumpA'), pumpB: $('pumpB'),
    feed: $('feed'), valve: $('valve'), target: $('target')
  };
  const labels = {
    rods: $('rodsVal'), pumpA: $('pumpAVal'), pumpB: $('pumpBVal'),
    feed: $('feedVal'), valve: $('valveVal'), target: $('targetVal')
  };

  /* ---------- подгонка канваса ---------- */
  function fit() {
    const pad = 22;
    const w = stage.clientWidth - pad;
    const h = stage.clientHeight - pad;
    const cw0 = $('view').width, ch0 = $('view').height;
    const sc = Math.min(w / cw0, h / ch0);
    const cw = Math.max(320, Math.floor(cw0 * sc));
    const ch = Math.round(cw * ch0 / cw0);
    $('view').style.width = cw + 'px';
    $('view').style.height = ch + 'px';
  }
  window.addEventListener('resize', fit);
  fit();

  /* ---------- мышь ---------- */
  let hover = null;
  function toWorld(e) {
    const r = $('view').getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / r.width * 600,
      y: (e.clientY - r.top) / r.height * 340
    };
  }
  function pick(x, y) {
    let best = null;
    let area = 1e9;
    NPP.COMPONENTS.forEach(function (c) {
      if (sim.damage[c.id] <= 0.001) return;
      if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) {
        const a = c.w * c.h;
        if (a < area) { area = a; best = c; }
      }
    });
    return best;
  }

  // единая точка удара: и для мыши, и для отладочных прогонов
  // серия быстрых ударов раскачивает кувалду: power растёт до 1.66
  const combo = { n: 0, t: 0 };
  function strikePower() {
    const now = performance.now() / 1000;
    combo.n = (now - combo.t < 0.75) ? Math.min(combo.n + 1, 7) : 1;
    combo.t = now;
    return 1 + (combo.n - 1) * 0.11;
  }

  function strike(x, y, repair) {
    if (renderer.mode === 'top') return;
    const c = pick(x, y);
    const zone = renderer.zoneAt(x, y);
    if (repair) {
      renderer.heal(x, y, 10);
      if (c) sim.repairComp(c.id, 0.25);
      if (zone) {
        sim.repairStructure(zone, 0.1);
        // зона восстановлена выше порога — отстраиваем её заново
        if (!sim.collapsed[zone] && renderer.collapsedSeen[zone]) {
          renderer.rebuildZone(zone);
        }
      }
      return;
    }
    if (y > 204 && !c && !zone) {
      // открытый грунт: воронка, комья земли, глухой удар
      const power = strikePower();
      renderer.destroyGround(x, y, 7 + power * 3);
      renderer.impact(x, y, 10, 'dirt', 2 * power, true);
      renderer.fractureGroundChunks(x, y, power);
      sim.quake = Math.min(10, sim.quake + 1.5 * power);
      audio.hit('concrete');
      return;
    }
    if (!c && !zone) return;
    const power = strikePower();
    if (c) {
      audio.hit(matOf(c.id));
      sim.strikeWorld(x, y, power, c.id);
      if (!renderer.hitParts(x, y, 13, c.id, power)) {
        if (!renderer.fracture(x, y, 11, c.id, power)) renderer.impact(x, y, 9, c.id, 2 * power);
      }
    } else {
      const pipe = renderer.pipeAt(x, y);
      if (pipe) {
        sim.pipeBreak(pipe);
        if (!renderer.hitParts(x, y, 13, 'metal', power)) {
          if (!renderer.fracture(x, y, 11, 'metal', power)) renderer.impact(x, y, 9, 'metal', 2 * power);
        }
      } else {
        audio.hit('concrete');
        sim.strikeWorld(x, y, power, null, zone);
        if (!renderer.hitParts(x, y, 13, zone || 'concrete', power)) {
          if (!renderer.fracture(x, y, 11, zone || 'concrete', power)) renderer.impact(x, y, 9, zone || 'concrete', power);
        }
      }
    }
  }

  function strikeTop(x, y, repair) {
    const comp = renderer.topPickComp(x, y);
    const cell = renderer.topPick(x, y);

    if (repair) {
      renderer.topHeal(x, y, 11);
      if (comp) sim.repairComp(comp.id, 0.25);
      if (cell) {
        const sc = Math.floor(cell.i / 45 * sim.cols);
        const sr = Math.floor(cell.j / 45 * sim.rows);
        sim.repairSector(sc, sr, 0.15);
      }
      return;
    }

    if (comp) {
      sim.hitComp(comp.id, 1);
      renderer.topImpact(comp.x + comp.w / 2, comp.y + comp.h / 2, 8);
      audio.hit('metal');
      return;
    }

    if (cell) {
      const sc = Math.floor(cell.i / 45 * sim.cols);
      const sr = Math.floor(cell.j / 45 * sim.rows);
      renderer.topImpact(cell.x, cell.y, 8);
      audio.hit('concrete');
      sim.damageSector(sc, sr, 0.12);
      sim.hitComp('reactor', 0.15);
      sim.hitStructure('hall', 0.2);
      return;
    }

    if (x > 30 && x < 424 && y > 46 && y < 324) {
      renderer.topImpact(x, y, 8);
      audio.hit('concrete');
      sim.hitStructure('hall', 0.4);
    }
  }

  $('view').addEventListener('mousemove', function (e) {
    const p = toWorld(e);
    if (renderer.mode === 'top') {
      const comp = renderer.topPickComp(p.x, p.y);
      if (comp) {
        renderer.topHover = null;
        tooltip.innerHTML = '<b>' + sim.compName(comp.id) + '</b><br><span class="hp">' +
          sim.materialName(comp.id) + ' · ' + Math.round(sim.damage[comp.id] * 100) + ' % · ' +
          sim.compState(comp.id) + '</span>';
        const st = stage.getBoundingClientRect();
        tooltip.style.display = 'block';
        tooltip.style.left = (e.clientX - st.left + 16) + 'px';
        tooltip.style.top = (e.clientY - st.top + 12) + 'px';
        return;
      }
      const cell = renderer.topPick(p.x, p.y);
      renderer.topHover = cell;
      if (!cell) { tooltip.style.display = 'none'; return; }
      const sc = Math.floor(cell.i / 45 * sim.cols);
      const sr = Math.floor(cell.j / 45 * sim.rows);
      tooltip.innerHTML = '<b>Сектор ' + (sc + 1) + '–' + (sr + 1) + '</b><br><span class="hp">' +
        (cell.rod ? 'стержень СУЗ' : 'ТВС · канал') + ' · ' +
        Math.round(sim.sectors[sim.sectorIndex(sc, sr)].damage * 100) + ' % повреждения</span>';
      const st = stage.getBoundingClientRect();
      tooltip.style.display = 'block';
      tooltip.style.left = (e.clientX - st.left + 16) + 'px';
      tooltip.style.top = (e.clientY - st.top + 12) + 'px';
      return;
    }
    const c = pick(p.x, p.y);
    hover = c;
    renderer.hoverId = c ? c.id : null;
    if (!c) { tooltip.style.display = 'none'; return; }
    const hp = Math.round(sim.damage[c.id] * 100);
    tooltip.innerHTML = '<b>' + c.name + '</b><br><span class="hp">' + sim.materialName(c.id) +
      ' · прочность ' + hp + ' %</span><br><span class="hp">состояние: ' + sim.compState(c.id) + '</span>';
    const st = stage.getBoundingClientRect();
    tooltip.style.display = 'block';
    tooltip.style.left = (e.clientX - st.left + 16) + 'px';
    tooltip.style.top = (e.clientY - st.top + 12) + 'px';
  });
  $('view').addEventListener('mouseleave', function () {
    hover = null;
    renderer.hoverId = null;
    renderer.topHover = null;
    tooltip.style.display = 'none';
  });
  $('view').addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    const p = toWorld(e);
    if (renderer.mode === 'top') {
      if (renderer.tool === 'inspect') return;
      strikeTop(p.x, p.y, renderer.tool === 'repair');
      return;
    }
    const c = pick(p.x, p.y);
    if (renderer.tool === 'inspect') {
      if (c && c.id === 'bshu') openModal('bshuModal');
      return;
    }
    strike(p.x, p.y, renderer.tool === 'repair');
  });

  /* ---------- панель управления ---------- */
  sliders.rods.addEventListener('input', function () {
    sim.scram = false;
    sim.auto = false;
    sim.rods = +this.value;
  });
  sliders.pumpA.addEventListener('input', function () {
    sim.pumpA = +this.value / 100;
  });
  sliders.pumpB.addEventListener('input', function () {
    sim.pumpB = +this.value / 100;
  });
  sliders.feed.addEventListener('input', function () {
    sim.autoFeed = false;
    sim.feed = +this.value / 100;
  });
  sliders.valve.addEventListener('input', function () {
    sim.valve = +this.value / 100;
  });
  sliders.target.addEventListener('input', function () {
    sim.target = +this.value / 100;
  });

  $('scram').addEventListener('click', function () { sim.setScram(); });
  $('resetScram').addEventListener('click', function () { sim.resetScram(); });
  $('boron').addEventListener('click', function () { sim.injectBoron(100); });
  $('eccs').addEventListener('click', function () {
    sim.eccs = !sim.eccs;
    this.classList.toggle('on', sim.eccs);
  });
  $('diesel').addEventListener('click', function () {
    sim.diesel = !sim.diesel;
    this.classList.toggle('on', sim.diesel);
    sim.pushEvent(sim.diesel ? 'Дизель-генераторы запущены' : 'Дизель-генераторы остановлены', 'info');
  });
  $('auto').addEventListener('click', function () {
    sim.auto = !sim.auto;
    this.classList.toggle('on', sim.auto);
  });
  $('protect').addEventListener('change', function () {
    sim.protection = this.checked;
    sim.pushEvent(this.checked ? 'Авто-АЗ включена' : 'Авто-АЗ отключена', this.checked ? 'ok' : 'warn');
  });
  $('sound').addEventListener('click', function (e) {
    e.stopPropagation();
    const muted = audio.toggle();
    this.textContent = muted ? '🔇' : '🔊';
    this.classList.toggle('off', muted);
  });

  document.querySelectorAll('[data-tool]').forEach(function (b) {
    b.addEventListener('click', function () {
      renderer.tool = b.dataset.tool;
      document.querySelectorAll('[data-tool]').forEach(function (x) { x.classList.toggle('on', x === b); });
    });
  });

  document.querySelectorAll('#speed button').forEach(function (b) {
    b.addEventListener('click', function () {
      setSpeed(+b.dataset.speed);
    });
  });
  function setSpeed(v) {
    if (v === 0 && speed !== 0) lastSpeed = speed;
    speed = v;
    document.querySelectorAll('#speed button').forEach(function (x) {
      x.classList.toggle('on', +x.dataset.speed === v);
    });
  }

  function resetAll() {
    sim.reset('rbmk');
    sim.loadScenario('nominal');
    scenarioSel.value = 'nominal';
    renderer.clearDamage();
    lastEventT = -1;
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
  }

  $('reset').addEventListener('click', resetAll);
  scenarioSel.addEventListener('change', function () {
    const id = scenarioSel.value;
    sim.reset('rbmk');
    sim.loadScenario(id);
    renderer.clearDamage();
    lastEventT = -1;
  });

  /* ---------- режимы и модальные окна ---------- */
  function openModal(id) {
    const el = $(id);
    if (el) el.classList.add('on');
    if (id === 'bshuModal') drawBshu();
    if (id === 'trendsModal') drawTrends();
  }
  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.remove('on');
  }
  document.querySelectorAll('[data-close]').forEach(function (b) {
    b.addEventListener('click', function () { closeModal(b.dataset.close); });
  });
  document.querySelectorAll('.modal').forEach(function (m) {
    m.addEventListener('mousedown', function (e) {
      if (e.target === m) m.classList.remove('on');
    });
  });

  $('viewMode').addEventListener('click', function () {
    renderer.mode = renderer.mode === 'top' ? 'side' : 'top';
    renderer.topHover = null;
    this.textContent = renderer.mode === 'top' ? 'Разрез' : 'План';
    this.classList.toggle('on', renderer.mode === 'top');
    stage.classList.toggle('topMode', renderer.mode === 'top');
    $('hint').innerHTML = renderer.mode === 'top'
      ? '<span class="hintTop">План: наведи на канал · кувалда тоже работает</span>'
      : 'Кувалда: ЛКМ, серия ударов бьёт сильнее · Обломки калечат то, что под ними · Огонь расползается по станции · пробел — пауза';
    tooltip.style.display = 'none';
  });

  $('bshuBtn').addEventListener('click', function () { openModal('bshuModal'); });
  $('trendsBtn').addEventListener('click', function () { openModal('trendsModal'); });
  $('save').addEventListener('click', function () { saveGame(true); });

  document.querySelectorAll('[data-fault]').forEach(function (b) {
    b.addEventListener('click', function () {
      const kind = b.dataset.fault;
      sim.setFault(kind, !sim.faults[kind]);
      b.classList.toggle('on', sim.faults[kind]);
    });
  });

  function bshuAction(action) {
    if (action === 'scram') sim.setScram();
    else if (action === 'resetScram') sim.resetScram();
    else if (action === 'boron') sim.injectBoron(100);
    else if (action === 'auto') sim.auto = !sim.auto;
    else if (action === 'eccs') sim.eccs = !sim.eccs;
    else if (action === 'diesel') sim.diesel = !sim.diesel;
    drawBshu();
  }
  document.querySelectorAll('[data-bshu]').forEach(function (b) {
    b.addEventListener('click', function () { bshuAction(b.dataset.bshu); });
  });

  /* ---------- сохранение ---------- */
  function saveGame(manual) {
    try {
      const data = {
        v: 1,
        sim: sim.toJSON(),
        dmg: renderer.toJSON(),
        scenario: scenarioSel.value,
        speed: speed
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      if (manual) {
        sim.pushEvent('Сохранение: ' + new Date().toLocaleTimeString('ru-RU'), 'ok');
        lastEventT = -1;
      }
    } catch (e) {
      if (manual) sim.pushEvent('Не удалось сохранить: ' + e.message, 'warn');
    }
  }
  function loadGame() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || !data.sim) return false;
      if (!sim.fromJSON(data.sim)) return false;
      renderer.fromJSON(data.dmg);
      renderer.collapsedSeen = Object.assign({}, sim.collapsed);
      renderer.fragments = [];
      scenarioSel.value = data.scenario || 'nominal';
      if (typeof data.speed === 'number') setSpeed(data.speed);
      lastEventT = -1;
      sim.pushEvent('Загружено сохранение', 'ok');
      return true;
    } catch (e) {
      return false;
    }
  }
  window.addEventListener('beforeunload', function () { saveGame(false); });

  /* ---------- отрисовка UI ---------- */
  function fmtTime(t) {
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function drawLoops() {
    const rows = [
      { k: 'A', name: 'Контур А', level: sim.levelA, flow: sim.flowA, press: sim.pressureA },
      { k: 'B', name: 'Контур Б', level: sim.levelB, flow: sim.flowB, press: sim.pressureB }
    ];
    loopsEl.innerHTML = rows.map(function (r) {
      const flowCol = r.flow < 0.15 ? '#e05252' : r.flow < 0.6 ? '#e8b84b' : '#58c47a';
      const levCol = r.level < 40 ? '#e05252' : r.level < 55 ? '#e8b84b' : '#4f9fd0';
      return '<div class="loopRow">' +
        '<div class="lhead"><span>' + r.name + '</span><b>' + (r.flow * 100).toFixed(0) + ' % · ' + r.level.toFixed(0) + ' %</b></div>' +
        '<div class="lbar"><i style="width:' + clamp(r.flow * 100, 0, 100) + '%;background:' + flowCol + '"></i></div>' +
        '<div class="lbar"><i style="width:' + clamp(r.level, 0, 100) + '%;background:' + levCol + '"></i></div>' +
        '<div class="lsub"><span>P ' + r.press.toFixed(1) + ' МПа</span><span>уровень ' + r.level.toFixed(0) + ' %</span></div>' +
        '</div>';
    }).join('');
  }

  function drawBshu() {
    renderer.drawMimic($('bshuMimic'), sim);
    const box = $('bshuAlarms');
    if (!sim.alarms.length) {
      box.innerHTML = '<div class="alarmTile" style="background:#102418;border-color:#2f5c3c;color:#58c47a">НЕТ ОТКЛОНЕНИЙ</div>';
    } else {
      box.innerHTML = sim.alarms.slice(0, 6).map(function (a) {
        return '<div class="alarmTile ' + (a.level === 'bad' ? '' : 'warn') + '">' + a.text + '</div>';
      }).join('');
    }
    document.querySelectorAll('[data-bshu="auto"]').forEach(function (b) { b.classList.toggle('on', sim.auto); });
    document.querySelectorAll('[data-bshu="eccs"]').forEach(function (b) { b.classList.toggle('on', sim.eccs); });
    document.querySelectorAll('[data-bshu="diesel"]').forEach(function (b) { b.classList.toggle('on', sim.diesel); });
  }

  function drawTrends() {
    const c = $('trendsCanvas');
    const g = c.getContext('2d');
    const w = c.width, h = c.height;
    g.fillStyle = '#070b0f';
    g.fillRect(0, 0, w, h);
    const hist = sim.history;
    const panels = [
      { x: 8, y: 8, w: 266, h: 124, title: 'МОЩНОСТЬ', max: 1.5, unit: '%', series: [['heat', '#e8b84b'], ['power', '#e07a3a']] },
      { x: 286, y: 8, w: 266, h: 124, title: 'ЭЛ. МОЩНОСТЬ', max: 1.1, unit: '%', series: [['mwe', '#58c47a']] },
      { x: 8, y: 148, w: 266, h: 124, title: 'ТЕМПЕРАТУРЫ', max: 1600, unit: '°C', series: [['fuel', '#e07a3a'], ['cool', '#7fb2d9']] },
      { x: 286, y: 148, w: 266, h: 124, title: 'ДАВЛЕНИЕ / УРОВНИ', max: 110, unit: '', series: [['press', '#b07ed9'], ['levelA', '#4f9fd0'], ['levelB', '#7fb2d9']] }
    ];
    panels.forEach(function (p) {
      g.fillStyle = '#0b1117';
      g.fillRect(p.x, p.y, p.w, p.h);
      g.strokeStyle = '#202a34';
      g.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
      g.fillStyle = '#8b95a1';
      g.font = '7px Consolas, monospace';
      g.fillText(p.title, p.x + 6, p.y + 11);
      g.fillStyle = '#4f5d6b';
      g.font = '6px Consolas, monospace';
      g.fillText(p.max + '', p.x + 6, p.y + 21);
      g.fillText('0', p.x + 6, p.y + p.h - 10);
      for (let i = 1; i < 4; i++) {
        g.strokeStyle = 'rgba(60,72,86,0.35)';
        g.beginPath();
        g.moveTo(p.x + 16, p.y + 16 + i * (p.h - 24) / 4);
        g.lineTo(p.x + p.w - 6, p.y + 16 + i * (p.h - 24) / 4);
        g.stroke();
      }
      if (hist.length < 2) return;
      const start = Math.max(0, hist.length - 300);
      const n = hist.length - start;
      p.series.forEach(function (s) {
        g.strokeStyle = s[1];
        g.lineWidth = 1;
        g.beginPath();
        for (let i = 0; i < n; i++) {
          const d = hist[start + i];
          const v = clamp((d[s[0]] || 0) / p.max, 0, 1);
          const x = p.x + 18 + (i / (n - 1)) * (p.w - 24);
          const y = p.y + p.h - 10 - v * (p.h - 28);
          if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      });
      const lastD = hist[hist.length - 1];
      if (lastD) {
        const s0 = p.series[0];
        const raw = lastD[s0[0]] || 0;
        const txt = p.unit === '%' ? Math.round(raw * 100) + ' %' : Math.round(raw) + ' ' + p.unit;
        g.fillStyle = s0[1];
        g.font = '7px Consolas, monospace';
        g.fillText(txt, p.x + p.w - 6 - g.measureText(txt).width, p.y + 11);
      }
    });
    g.fillStyle = '#5f6b78';
    g.font = '6px Consolas, monospace';
    g.fillText('последние ' + Math.min(300, hist.length) + ' точек · ' + fmtTime(sim.time), 10, h - 4);
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function updateUI() {
    const st = sim.status();
    stateEl.textContent = st.text;
    stateEl.className = st.cls;
    clock.textContent = fmtTime(sim.time);
    mweEl.textContent = sim.output.toFixed(0);
    thermalEl.textContent = ((sim.power + sim.decay * sim.R.thermal) / sim.R.thermal * 100).toFixed(0);
    statusText.textContent = sim.scram ? 'аварийная защита' : sim.auto ? 'автомат держит мощность' : 'ручное управление';
    freqEl.textContent = sim.gridFreq.toFixed(1) + ' Гц';
    freqEl.style.color = (sim.gridFreq < 49.2 || sim.gridFreq > 50.8) ? 'var(--red)' : '';
    ormEl.textContent = 'ОРМ ' + sim.orm.toFixed(0);
    ormEl.style.color = sim.orm < 10 ? 'var(--red)' : sim.orm < 18 ? 'var(--yellow)' : '';
    doseEl.textContent = sim.dose.toFixed(1) + ' мЗв';
    boronEl.textContent = 'бор ' + Math.round(sim.boron) + ' ppm';
    typeinfo.textContent = sim.R.name + ' · ' + sim.R.moderator + ' · α_void ' +
      (sim.R.voidCoeff > 0 ? '+' : '') + sim.R.voidCoeff.toFixed(3) +
      ' · гермооболочка: ' + (sim.R.containment ? 'есть' : 'нет');

    PARAMS.forEach(function (p) {
      const v = p.get(sim);
      const el = paramEls[p.id];
      el.v.textContent = p.fmt(v) + ' ' + p.unit;
      const bad = p.low ? v < p.warn : (p.warn && v > p.warn);
      el.v.className = 'vl' + (bad ? (p.low ? ' bad' : ' warn') : '');
      const pct = Math.max(0, Math.min(1, v / p.max)) * 100;
      el.b.style.width = pct.toFixed(1) + '%';
    });

    if (document.activeElement !== sliders.rods) sliders.rods.value = sim.rods;
    if (document.activeElement !== sliders.pumpA) sliders.pumpA.value = sim.pumpA * 100;
    if (document.activeElement !== sliders.pumpB) sliders.pumpB.value = sim.pumpB * 100;
    if (document.activeElement !== sliders.feed) sliders.feed.value = sim.feed * 100;
    if (document.activeElement !== sliders.valve) sliders.valve.value = sim.valve * 100;
    if (document.activeElement !== sliders.target) sliders.target.value = sim.target * 100;
    labels.rods.textContent = Math.round(sim.rods) + ' %';
    labels.pumpA.textContent = Math.round(sim.pumpA * 100) + ' %';
    labels.pumpB.textContent = Math.round(sim.pumpB * 100) + ' %';
    labels.feed.textContent = Math.round(sim.feed * 100) + ' %';
    labels.valve.textContent = Math.round(sim.valve * 100) + ' %';
    labels.target.textContent = Math.round(sim.target * 100) + ' %';

    $('eccs').classList.toggle('on', sim.eccs);
    $('diesel').classList.toggle('on', sim.diesel);
    $('auto').classList.toggle('on', sim.auto);
    $('protect').checked = sim.protection;
    document.querySelectorAll('[data-fault]').forEach(function (b) {
      b.classList.toggle('on', !!sim.faults[b.dataset.fault]);
    });
    $('viewMode').textContent = renderer.mode === 'top' ? 'Разрез' : 'План';
    $('viewMode').classList.toggle('on', renderer.mode === 'top');

    drawLoops();

    alarmBar.innerHTML = sim.alarms.slice(0, 4).map(function (a) {
      return '<span>' + a.text + '</span>';
    }).join('');

    if ($('bshuModal').classList.contains('on')) drawBshu();
    if ($('trendsModal').classList.contains('on')) drawTrends();

    const ev = sim.events[sim.events.length - 1];
    if (ev && ev.t > lastEventT + 0.001) {
      lastEventT = ev.t;
      // взрывы и обрушения теперь озвучены очередью sfx — здесь только писк аварии
      if (ev.level === 'bad' && !/ВЗРЫВ|ОБРУШЕНИЕ|РАЗНОС/i.test(ev.text)) audio.beep();
    }

    if (renderer.hoverId) {
      const hc = NPP.COMPONENTS.find(function (x) { return x.id === renderer.hoverId; });
      if (!hc || sim.damage[hc.id] <= 0.001) {
        renderer.hoverId = null;
        tooltip.style.display = 'none';
      }
    }
  }

  function drawLog() {
    const evs = sim.events.slice(-9).reverse();
    logEl.innerHTML = evs.map(function (e) {
      return '<div class="ev ' + e.level + '"><time>' + fmtTime(e.t) + '</time><span>' + e.text + '</span></div>';
    }).join('');
  }

  /* ---------- цикл ---------- */
  function drainSfx(q) {
    if (!q) return;
    while (q.length) {
      const e = q.shift();
      const fn = audio[e.type];
      if (typeof fn === 'function') {
        try { fn.call(audio, e.power); } catch (err) { /* звук не критичен */ }
      }
    }
  }

  let last = performance.now();
  function frame(now) {
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;

    if (speed > 0) sim.advance(dt * speed);
    audio.update(sim, dt);
    drainSfx(sim.sfx);
    renderer.draw(sim, dt * Math.min(3, speed || 1));
    drainSfx(renderer.sfx);

    uiTimer += dt;
    if (uiTimer > 0.1) { uiTimer = 0; updateUI(); }
    logTimer += dt;
    if (logTimer > 0.25) { logTimer = 0; drawLog(); }
    saveTimer += dt;
    if (saveTimer > 15) { saveTimer = 0; if (speed > 0) saveGame(false); }

    requestAnimationFrame(frame);
  }

  /* ---------- клавиши ---------- */
  window.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal.on').forEach(function (m) { m.classList.remove('on'); });
      return;
    }
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); setSpeed(speed === 0 ? lastSpeed : 0); }
    else if (k === '1') setSpeed(1);
    else if (k === '2') setSpeed(5);
    else if (k === '3') setSpeed(20);
    else if (k === 's') sim.setScram();
    else if (k === 'b') sim.injectBoron(100);
    else if (k === 'd') { sim.diesel = !sim.diesel; }
    else if (k === 'e') { sim.eccs = !sim.eccs; }
    else if (k === 'r') { resetAll(); }
  });

  /* ---------- стартовые параметры из URL ---------- */
  const q = new URLSearchParams(location.search);
  const debug = ['scenario', 'warp', 'dead', 'holes', 'hurt', 'craters', 'paused', 'speed', 'view', 'bshu', 'trends', 'selftest', 'scram', 'fault', 'explode', 'basehurt', 'basehole', 'topstrike', 'lab', 'collapse'].some(function (k) {
    return q.has(k);
  });

  if (!debug && loadGame()) {
    // сохранение загружено
  } else {
    sim.loadScenario(q.get('scenario') || 'nominal');
    scenarioSel.value = q.get('scenario') || 'nominal';
  }
  if (q.get('speed') !== null) setSpeed(+q.get('speed'));
  if (q.get('paused') === '1') setSpeed(0);
  if (q.get('view') === 'top') {
    renderer.mode = 'top';
    $('viewMode').textContent = 'Разрез';
    $('viewMode').classList.add('on');
    $('hint').innerHTML = '<span class="hintTop">План: обзор каналов · кувалда тоже работает</span>';
  }
  if (q.get('bshu') === '1') openModal('bshuModal');
  if (q.get('trends') === '1') openModal('trendsModal');

  const warp = +(q.get('warp') || 0);
  if (q.get('dead') === '1') {
    ['turbine1', 'reactor', 'drumA1', 'drumB1', 'pumpsL', 'transformer', 'vent', 'pool', 'cable'].forEach(function (id) {
      for (let i = 0; i < 4; i++) sim.damageComp(id, 0.25);
    });
    sim.advance(0.5);
  }
  if (q.get('craters') === '1') {
    for (let i = 0; i < 6; i++) strike(360 + i * 35, 222 + (i % 2) * 5, false);
    for (let i = 0; i < 12; i++) strike(500 + (i % 6) * 3, 232 + (i % 3) * 4, false);
    sim.advance(0.5);
  }
  if (warp > 0) sim.advance(warp);
  if (q.get('hurt') === '1') {
    sim.damageComp('tower1', 0.85);
    sim.damageComp('turbine1', 0.6);
    sim.damageComp('transformer', 0.85);
    sim.damageStructure('hall', 0.35);
    sim.damageStructure('turb', 0.35);
    sim.damageStructure('yard', 0.4);
    sim.damageStructure('base', 0.4);
    renderer.impact(371, 170, 11, 'concrete', 3);
    renderer.impact(244, 188, 10, 'metal', 3);
    sim.advance(1.2);
  }
  if (q.get('holes') === '1') {
    [[70, 168, 10], [250, 188, 10], [371, 160, 11], [464, 190, 9], [110, 130, 8], [200, 216, 9], [280, 280, 9]].forEach(function (p) {
      strike(p[0], p[1], false);
    });
    sim.advance(2);
  }
  if (q.get('selftest') === '1') {
    saveGame(false);
    const ok = loadGame();
    sim.pushEvent('Self-test сохранения: ' + (ok ? 'ok' : 'fail'), ok ? 'ok' : 'bad');
  }
  if (q.get('fault')) sim.setFault(q.get('fault'), true);
  if (q.get('basehurt')) sim.damageStructure('base', clamp(+q.get('basehurt') || 0.1, 0, 1));
  if (q.get('basehole') === '1') {
    for (let i = 0; i < 2; i++) strike(80, 276, false);
    sim.advance(0.4);
  }
  if (q.get('scram') === '1') {
    sim.setScram();
    sim.advance(0.6);
  }
  if (q.get('explode') === '1') {
    sim.explode('melt');
    sim.advance(0.12);
  }
  if (q.get('topstrike') === '1') {
    renderer.mode = 'top';
    strikeTop(218, 178, false);
    strikeTop(205, 190, false);
    strikeTop(230, 165, false);
    sim.advance(0.3);
  }
  if (q.get('lab') === '1') {
    for (let i = 0; i < 4; i++) sim.damageComp('lab', 0.25);
    sim.advance(0.4);
  }
  if (q.get('collapse')) {
    const zone = q.get('collapse');
    if (zone in sim.structure) {
      sim.damageStructure(zone, 0.7);
      sim.advance(0.8);
    }
  }

  updateUI();
  drawLog();
  requestAnimationFrame(frame);

  // для отладки из консоли
  window.NPP_GAME = { sim: sim, renderer: renderer, saveGame: saveGame, loadGame: loadGame };
})();
