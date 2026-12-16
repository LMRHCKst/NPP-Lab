/* АЭС·ЛАБ — ядро симуляции. Чистая физика, без DOM. */
(function (global) {
  'use strict';

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const satP = (t) => 0.1013 * Math.pow(Math.max(20, t) / 100, 4);      // МПа
  const satT = (p) => 100 * Math.pow(Math.max(0.02, p) / 0.1013, 0.25); // °C

  const DAMAGE_KEYS = [
    'reactor', 'drumA1', 'drumA2', 'drumB1', 'drumB2',
    'pumpsL', 'pumpsR', 'turbine1', 'turbine2', 'tower1', 'tower2',
    'vent', 'transformer', 'diesel', 'bshu', 'pool',
    'deaerator', 'cable', 'water', 'eccs', 'lab'
  ];

  const STRUCTURE_KEYS = [
    'hall', 'annex', 'turb', 'base', 'deaer', 'lab',
    'tower1', 'tower2', 'vent', 'yard'
  ];

  function blankDamage() {
    const o = {};
    DAMAGE_KEYS.forEach((k) => { o[k] = 1; });
    return o;
  }

  function blankStructure() {
    const o = {};
    STRUCTURE_KEYS.forEach((k) => { o[k] = 1; });
    return o;
  }

  class Sim {
    constructor(typeId) {
      this.reset(typeId || 'rbmk');
    }

    reset(typeId) {
      const R = global.NPP.REACTORS[typeId] || global.NPP.REACTORS.rbmk;
      this.R = R;
      this.typeId = R.id;
      this.time = 0;

      // мощность и тепло
      this.power = R.thermal * 0.94;   // МВт тепловых от деления
      this.decay = 0.06;               // доля остаточного тепла
      this.fuelT = R.t0 + 366;
      this.coolT = R.t0;
      this.sgT = R.sgT0;
      this.sgP = satP(R.sgT0);
      this.pressure = R.p0;
      this.void = 0;

      // два контура: уровни, расходы, давления
      this.level = 70;
      this.levelA = 70;
      this.levelB = 70;
      this.flowA = 1;
      this.flowB = 1;
      this.pumpFlow = 1;
      this.pressureA = R.p0;
      this.pressureB = R.p0;

      // секторная активная зона 7×7
      this.cols = 7;
      this.rows = 7;
      this.sectors = [];
      this.orm = 27;
      this.burnup = 0;
      this.voidCoeffEff = R.voidCoeff;
      this.maxFuel = this.fuelT;
      this.maxVoid = 0;

      // персонал станции
      this.people = [];
      this.evacuated = false;

      // АЗ-5 и положительный эффект вытеснителей
      this.scramT = 0;
      this.scramPulse = 0;

      // визуальный и физический взрыв
      this.explosionId = 0;
      this.explosionT = 0;
      this.explosionKind = '';
      this.explosionPower = 0;

      // турбина и сеть
      this.turbineSpeed = 1;
      this.breaker = true;
      this.gridVoltage = 1;
      this.faults = {
        pumpA: false, pumpB: false, turbine: false, generator: false,
        feed: false, channel: false
      };

      // управление
      this.rods = R.rod0;                  // % выведены
      this.boron = 0;
      this.pumpA = 1;
      this.pumpB = 1;
      this.feed = 1;
      this.valve = 1;
      this.auto = true;
      this.autoFeed = true;
      this.target = 1.0;
      this.scram = false;
      this.eccs = false;
      this.diesel = false;
      this.protection = true;
      this.demand = 900;

      // второй контур и сеть
      this.steam = 1;
      this.vacuum = 1;
      this.turbinePower = R.electric;
      this.gridFreq = 50;
      this.output = R.electric;

      // ксенон
      this.iodine = 13.3;
      this.xenon = 5.7;

      // авария
      this.h2 = 0;
      this.contP = 1;
      this.breach = false;
      this.leak = 0;
      this.release = 0;
      this.dose = 0;
      this.melted = false;
      this.h2boom = false;
      this.wind = 1.0;

      this.damage = blankDamage();
      this.structure = blankStructure();
      this.collapsed = {};
      this.initSectors();
      this.initPeople();

      this.history = [];
      this.events = [];
      this.historyT = 0;
      this.alarms = [];
      this.alarmOn = {};
      this.alarmT = {};
      this.running = true;

      this.pushEvent('Стенд собран: ' + R.name, 'ok');
    }

    initSectors() {
      const n = this.cols * this.rows;
      const baseFuel = this.fuelT;
      this.sectors = [];
      let sum = 0;
      for (let j = 0; j < this.rows; j++) {
        for (let i = 0; i < this.cols; i++) {
          const dx = (i - (this.cols - 1) / 2) / ((this.cols - 1) / 2);
          const dy = (j - (this.rows - 1) / 2) / ((this.rows - 1) / 2);
          const r = Math.min(1, Math.hypot(dx, dy));
          const shape = 0.62 + 0.38 * Math.cos(r * Math.PI / 2);
          this.sectors.push({
            share: shape,
            fuel: baseFuel - r * 10,
            void: 0,
            xenon: 5.7,
            iodine: 13.3,
            burnup: 0,
            damage: 0
          });
          sum += shape;
        }
      }
      this.sectors.forEach((s) => { s.share /= sum; });
      this.syncSectors();
    }

    sectorIndex(i, j) {
      return j * this.cols + i;
    }

    syncSectors() {
      if (!this.sectors || !this.sectors.length) return;
      let fuel = 0, voidv = 0, xen = 0, iod = 0;
      for (let k = 0; k < this.sectors.length; k++) {
        const s = this.sectors[k];
        fuel += s.fuel * s.share;
        voidv += s.void * s.share;
        xen += s.xenon * s.share;
        iod += s.iodine * s.share;
      }
      this.fuelT = fuel;
      this.void = clamp(voidv, 0, 1);
      this.xenon = clamp(xen, 0, 30);
      this.iodine = clamp(iod, 0, 40);
    }

    initPeople() {
      const spots = [
        { x: 26, role: 'worker' }, { x: 166, role: 'operator' },
        { x: 188, role: 'worker' }, { x: 336, role: 'worker' },
        { x: 446, role: 'engineer' }, { x: 492, role: 'operator' },
        { x: 558, role: 'worker' }, { x: 78, role: 'operator' }
      ];
      this.people = spots.map((p, i) => ({
        baseX: p.x, x: p.x, y: 207, role: p.role,
        phase: i * 1.37, state: 'work', targetX: p.x
      }));
      this.evacuated = false;
    }

    updatePeople(dt) {
      if (!this.people) return;
      for (let i = 0; i < this.people.length; i++) {
        const p = this.people[i];
        if (p.state === 'gone') continue;
        if (p.state === 'flee') {
          const dx = p.targetX - p.x;
          p.x += Math.sign(dx) * Math.min(Math.abs(dx), 26 * dt);
          if (Math.abs(dx) < 4) p.state = 'gone';
        } else {
          p.x = p.baseX + Math.sin(this.time * 0.35 + p.phase) * 2.5;
        }
      }
    }

    evacuate() {
      if (this.evacuated) return;
      this.evacuated = true;
      if (this.people) {
        this.people.forEach((p) => {
          p.state = 'flee';
          p.targetX = p.x < 300 ? 12 : 588;
        });
      }
      this.pushEvent('Персонал эвакуирован из зоны', 'warn');
    }

    damageSector(i, j, amount) {
      if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return;
      const s = this.sectors[this.sectorIndex(i, j)];
      s.damage = clamp(s.damage + amount, 0, 1);
      s.share *= (1 - amount * 0.12);
      let norm = 0;
      for (let k = 0; k < this.sectors.length; k++) norm += this.sectors[k].share;
      for (let k = 0; k < this.sectors.length; k++) this.sectors[k].share /= (norm || 1);
      this.pushEvent('Повреждён сектор ' + (i + 1) + '–' + (j + 1) + ': ' +
        Math.round(s.damage * 100) + ' %', 'warn');
      this.syncSectors();
    }

    repairSector(i, j, amount) {
      if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return;
      const s = this.sectors[this.sectorIndex(i, j)];
      s.damage = clamp(s.damage - amount, 0, 1);
    }

    ormTarget() {
      let base = 14 + (100 - this.rods) * 0.26;
      if (this.scram) base -= 8;
      if (this.faults && this.faults.channel) base -= 1.5;
      return clamp(base, 0, 40);
    }

    setFault(kind, on) {
      if (!(kind in this.faults)) return;
      this.faults[kind] = !!on;
      if (kind === 'generator' && !on) this.breaker = true;
      const name = {
        pumpA: 'ГЦН А', pumpB: 'ГЦН Б', turbine: 'турбина',
        generator: 'генератор', feed: 'питательная вода', channel: 'канал'
      }[kind] || kind;
      this.pushEvent('Отказ: ' + name + (on ? ' — включён' : ' — устранён'), on ? 'warn' : 'ok');
    }

    explode(kind) {
      if (this.explosionT > 0 && this.explosionT < 2.5) return;
      this.explosionId++;
      this.explosionT = 0.001;
      this.explosionKind = kind;
      this.explosionPower = kind === 'hydrogen' ? 0.7 : 1.0;
      this.breach = true;
      this.contP = Math.max(this.contP, kind === 'hydrogen' ? 3.2 : 5.5);
      this.release = Math.max(this.release, kind === 'hydrogen' ? 0.55 : 0.9);
      this.leak = Math.max(this.leak, kind === 'hydrogen' ? 0.25 : 0.45);
      this.structure.hall = Math.min(this.structure.hall, kind === 'hydrogen' ? 0.42 : 0.3);
      this.structure.turb = Math.min(this.structure.turb, 0.7);
      if (kind === 'melt') {
        this.melted = true;
        this.damage.reactor = 0;
      } else {
        this.damage.reactor = Math.min(this.damage.reactor, 0.35);
      }
      this.damage.drumA1 = Math.min(this.damage.drumA1, 0.45);
      this.damage.drumB1 = Math.min(this.damage.drumB1, 0.45);
      this.collapseZone('hall');
      if (kind === 'melt') this.damage.reactor = 0;
      this.evacuate();
      this.pushEvent(kind === 'hydrogen' ? 'ВЗРЫВ ВОДОРОДА' : 'ТЕПЛОВОЙ ВЗРЫВ АКТИВНОЙ ЗОНЫ', 'bad');
    }

    pushEvent(text, level) {
      this.events.push({ t: this.time, text: text, level: level || 'info' });
      if (this.events.length > 80) this.events.shift();
    }

    loadScenario(id) {
      const sc = global.NPP.SCENARIOS.find((s) => s.id === id);
      if (!sc) return;
      sc.apply(this);
      this.pushEvent(sc.name + ': ' + sc.hint, 'info');
    }

    /* ---------- контуры ---------- */

    drumA() {
      return (this.damage.drumA1 + this.damage.drumA2) / 2;
    }

    drumB() {
      return (this.damage.drumB1 + this.damage.drumB2) / 2;
    }

    powered() {
      const source = this.damage.transformer > 0.2 || (this.diesel && this.damage.diesel > 0.3);
      return source && this.damage.cable > 0.2;
    }

    feedCapacity() {
      return clamp(this.damage.water, 0.1, 1) * clamp(this.damage.deaerator, 0.15, 1);
    }

    injectBoron(ppm) {
      this.boron = clamp(this.boron + ppm, 0, 2500);
      this.pushEvent('Впрыск бора: ' + Math.round(this.boron) + ' ppm', 'info');
    }

    damageStructure(zone, amount) {
      if (!(zone in this.structure)) return;
      const before = this.structure[zone];
      this.structure[zone] = clamp(before - amount, 0, 1);

      // удар по несущей конструкции задевает оборудование рядом
      if (zone === 'hall') this.damage.reactor = clamp(this.damage.reactor - 0.02, 0, 1);
      if (zone === 'turb') {
        this.damage.turbine1 = clamp(this.damage.turbine1 - 0.02, 0, 1);
        this.damage.turbine2 = clamp(this.damage.turbine2 - 0.02, 0, 1);
      }
      if (zone === 'annex') this.damage.bshu = clamp(this.damage.bshu - 0.02, 0, 1);
      if (zone === 'yard') this.damage.transformer = clamp(this.damage.transformer - 0.02, 0, 1);
      if (zone === 'lab') this.damage.lab = clamp(this.damage.lab - 0.02, 0, 1);

      const s = this.structure[zone];
      if (zone === 'hall') {
        if (s <= 0.85) this.leak = Math.max(this.leak, 0.03);
        if (s <= 0.6) {
          this.leak = Math.max(this.leak, 0.1);
          this.damage.reactor = Math.min(this.damage.reactor, 0.7);
        }
        if (s <= 0.45) {
          this.leak = Math.max(this.leak, 0.18);
          this.damage.reactor = Math.min(this.damage.reactor, 0.4);
          if (!this.scram) this.setScram();
        }
        if (s <= 0.25) {
          this.leak = Math.max(this.leak, 0.3);
          this.damage.reactor = Math.min(this.damage.reactor, 0.1);
        }
      }
      if (zone === 'turb') {
        if (s <= 0.7) {
          this.damage.turbine1 = Math.min(this.damage.turbine1, 0.7);
          this.damage.turbine2 = Math.min(this.damage.turbine2, 0.7);
          this.vacuum = Math.min(this.vacuum, 0.85);
        }
        if (s <= 0.4) {
          this.damage.turbine1 = Math.min(this.damage.turbine1, 0.2);
          this.damage.turbine2 = Math.min(this.damage.turbine2, 0.2);
          this.vacuum = Math.min(this.vacuum, 0.5);
        }
        if (s <= 0.2) {
          this.damage.turbine1 = Math.min(this.damage.turbine1, 0.05);
          this.damage.turbine2 = Math.min(this.damage.turbine2, 0.05);
          this.vacuum = Math.min(this.vacuum, 0.3);
        }
      }
      if (zone === 'annex' && s <= 0.6) {
        this.auto = false;
        this.damage.bshu = Math.min(this.damage.bshu, 0.4);
      }
      if (zone === 'base') {
        const k = s <= 0.7 ? 0.2 : 0;
        if (k) {
          this.damage.cable = Math.min(this.damage.cable, 0.65);
          this.damage.water = Math.min(this.damage.water, 0.65);
          this.damage.eccs = Math.min(this.damage.eccs, 0.65);
        }
        if (s <= 0.4) {
          this.damage.cable = Math.min(this.damage.cable, 0.3);
          this.damage.water = Math.min(this.damage.water, 0.3);
          this.damage.eccs = Math.min(this.damage.eccs, 0.3);
          this.leak = Math.max(this.leak, 0.06);
        }
        if (s <= 0.18) {
          this.damage.cable = Math.min(this.damage.cable, 0.05);
          this.damage.water = Math.min(this.damage.water, 0.1);
          this.damage.eccs = Math.min(this.damage.eccs, 0.1);
          this.leak = Math.max(this.leak, 0.16);
        }
      }
      if (zone === 'deaer' && s <= 0.6) {
        this.damage.deaerator = Math.min(this.damage.deaerator, 0.5);
      }
      if (zone === 'lab' && s <= 0.5) {
        this.damage.bshu = Math.min(this.damage.bshu, 0.6);
        this.damage.lab = Math.min(this.damage.lab, 0.55);
        this.auto = false;
        this.evacuate();
        this.pushEvent('АБК: авторегулятор потерян, персонал выведен', 'bad');
      }
      if (zone === 'yard' && s <= 0.6) {
        this.damage.transformer = Math.min(this.damage.transformer, 0.5);
      }
      if (zone === 'yard' && s <= 0.35) {
        this.damage.transformer = Math.min(this.damage.transformer, 0.15);
      }

      if (before > 0.5 && this.structure[zone] <= 0.5) {
        this.pushEvent('Несущие конструкции: ' + this.zoneName(zone) + ' повреждены', 'bad');
      }
      if (this.structure[zone] <= 0.35) this.collapseZone(zone);
      if (before > 0.2 && this.structure[zone] <= 0.2) {
        this.pushEvent('Несущие конструкции: ' + this.zoneName(zone) + ' разрушены', 'bad');
      }
    }

    repairStructure(zone, amount) {
      if (!(zone in this.structure)) return;
      this.structure[zone] = clamp(this.structure[zone] + amount, 0, 1);
      if (this.structure[zone] > 0.65) delete this.collapsed[zone];
    }

    zoneName(zone) {
      return {
        hall: 'реакторный зал', annex: 'БЩУ', turb: 'турбинный зал',
        base: 'подземная часть', deaer: 'деаэраторная галерея', lab: 'АБК',
        tower1: 'градирня №1', tower2: 'градирня №2', vent: 'венттруба', yard: 'ОРУ'
      }[zone] || zone;
    }

    materialOf(id) {
      if (id === 'reactor') return 'graphite';
      if (['drumA1', 'drumA2', 'drumB1', 'drumB2', 'turbine1', 'turbine2',
        'pumpsL', 'pumpsR', 'deaerator'].indexOf(id) >= 0) return 'metal';
      if (['diesel', 'transformer'].indexOf(id) >= 0) return 'electric';
      if (['hall', 'annex', 'turb', 'base', 'deaer', 'lab', 'vent'].indexOf(id) >= 0) return 'concrete';
      return 'concrete';
    }

    materialName(id) {
      return {
        graphite: 'графит', metal: 'сталь', electric: 'электрика',
        concrete: 'бетон'
      }[this.materialOf(id)] || 'бетон';
    }

    compState(id) {
      const hp = this.damage[id];
      if (hp <= 0.001) return 'разрушен';
      if (hp < 0.3) return 'критично';
      if (hp < 0.7) return 'повреждён';
      if (hp < 0.99) return 'задета';
      return 'цел';
    }

    hitComp(id, power) {
      const res = { graphite: 0.82, metal: 0.8, electric: 0.9, concrete: 0.62 };
      const amount = clamp(0.13 * (power || 1) / (res[this.materialOf(id)] || 0.7), 0.04, 0.3);
      this.damageComp(id, amount);
      return amount;
    }

    hitStructure(zone, power) {
      const amount = clamp(0.052 * (power || 1) / 0.62, 0.02, 0.12);
      this.damageStructure(zone, amount);
      return amount;
    }

    collapseZone(zone) {
      if (this.collapsed[zone]) return;
      this.collapsed[zone] = true;
      const name = this.zoneName(zone);
      this.pushEvent('ОБРУШЕНИЕ: ' + name, 'bad');

      if (zone === 'hall') {
        this.damage.reactor = Math.min(this.damage.reactor, 0.15);
        this.damage.drumA1 = Math.min(this.damage.drumA1, 0.2);
        this.damage.drumB1 = Math.min(this.damage.drumB1, 0.2);
        this.leak = Math.max(this.leak, 0.3);
        if (!this.scram) this.setScram();
      } else if (zone === 'turb') {
        this.damage.turbine1 = 0;
        this.damage.turbine2 = 0;
        this.vacuum = Math.min(this.vacuum, 0.3);
      } else if (zone === 'annex') {
        this.damage.bshu = Math.min(this.damage.bshu, 0.15);
        this.auto = false;
      } else if (zone === 'lab') {
        this.damage.lab = 0;
        this.auto = false;
        this.evacuate();
      } else if (zone === 'base') {
        this.damage.cable = Math.min(this.damage.cable, 0.05);
        this.damage.water = Math.min(this.damage.water, 0.05);
        this.damage.eccs = Math.min(this.damage.eccs, 0.05);
        this.leak = Math.max(this.leak, 0.2);
      } else if (zone === 'deaer') {
        this.damage.deaerator = 0;
      } else if (zone === 'yard') {
        this.damage.transformer = 0;
        this.breach = true;
      } else if (zone === 'tower1') {
        this.damage.tower1 = Math.min(this.damage.tower1, 0.1);
      } else if (zone === 'tower2') {
        this.damage.tower2 = Math.min(this.damage.tower2, 0.1);
      } else if (zone === 'vent') {
        this.damage.vent = 0;
      }
    }

    updateCollapse(dt) {
      if (this.collapsed.hall && this.structure.turb > 0.08) {
        this.structure.turb = clamp(this.structure.turb - 0.004 * dt, 0, 1);
        if (this.structure.turb <= 0.35) this.collapseZone('turb');
      }
      if (this.collapsed.turb && this.structure.deaer > 0.08) {
        this.structure.deaer = clamp(this.structure.deaer - 0.0025 * dt, 0, 1);
        if (this.structure.deaer <= 0.35) this.collapseZone('deaer');
      }
      if (this.collapsed.annex && this.structure.lab > 0.12) {
        this.structure.lab = clamp(this.structure.lab - 0.0015 * dt, 0, 1);
        if (this.structure.lab <= 0.35) this.collapseZone('lab');
      }
    }

    pipeBreak(kind) {
      if (kind === 'steamL' || kind === 'steamR') {
        this.leak = Math.max(this.leak, 0.3);
        if (kind === 'steamL') {
          this.damage.drumA1 = clamp(this.damage.drumA1 - 0.12, 0, 1);
          this.damage.drumA2 = clamp(this.damage.drumA2 - 0.12, 0, 1);
        } else {
          this.damage.drumB1 = clamp(this.damage.drumB1 - 0.12, 0, 1);
          this.damage.drumB2 = clamp(this.damage.drumB2 - 0.12, 0, 1);
        }
        this.pressure = Math.max(0.4, this.pressure - 1.2);
        this.pushEvent('Разрыв паровой линии', 'bad');
      } else if (kind === 'feed') {
        this.levelA = Math.max(0, this.levelA - 4);
        this.levelB = Math.max(0, this.levelB - 4);
        this.level = (this.levelA + this.levelB) / 2;
        this.pushEvent('Разрыв питательной линии', 'bad');
      } else if (kind === 'downL' || kind === 'downR') {
        this.damage.pumpsL = clamp(this.damage.pumpsL - 0.15, 0, 1);
        this.damage.pumpsR = clamp(this.damage.pumpsR - 0.15, 0, 1);
        this.pushEvent('Разрыв опускной трубы', 'bad');
      } else if (kind === 'cond') {
        this.vacuum = Math.max(0.05, this.vacuum - 0.25);
        this.pushEvent('Разрыв циркуляционной линии', 'warn');
      }
    }

    setScram() {
      if (this.scram) return;
      this.scram = true;
      this.auto = false;
      this.scramT = 0;
      this.scramPulse = 0;
      const lowOrm = this.orm < 20;
      this.pushEvent(lowOrm
        ? 'АЗ-5: низкий ОРМ, вытеснители дают положительный импульс'
        : 'АЗ-5: стержни вводятся, вытеснители дают импульс', lowOrm ? 'bad' : 'warn');
    }

    resetScram() {
      this.scram = false;
      this.rods = 30;
      this.scramT = 0;
      this.scramPulse = 0;
      if (!this.faults.generator) this.breaker = true;
      this.pushEvent('АЗ сброшена, стержни подняты до 30 %', 'info');
    }

    damageComp(id, amount) {
      if (!(id in this.damage)) return;
      const before = this.damage[id];
      this.damage[id] = clamp(this.damage[id] - amount, 0, 1);
      if (this.damage[id] <= 0.001) {
        this.damage[id] = 0;
        this.pushEvent(this.compName(id) + ' разрушен', 'bad');
      } else {
        this.pushEvent(this.compName(id) + ': ' + Math.round(this.damage[id] * 100) + ' %', 'warn');
      }

      const drumIds = ['drumA1', 'drumA2', 'drumB1', 'drumB2'];
      if (drumIds.indexOf(id) >= 0) {
        const g = id[4] === 'A' ? this.drumA() : this.drumB();
        if (g < 0.82) this.leak = Math.max(this.leak, 0.15);
      }
      if (id === 'pool') this.release = Math.max(this.release, 0.15);
      if (id === 'reactor' && this.damage.reactor < 0.5) this.leak = Math.max(this.leak, 0.2);
      if (id === 'bshu' && this.damage.bshu < 0.3) this.auto = false;
      if (id === 'lab') {
        if (this.damage.lab < 0.55 && before >= 0.55) {
          this.auto = false;
          this.evacuate();
          this.pushEvent('АБК повреждён: авторегулятор отключён', 'bad');
        }
        if (this.damage.lab <= 0.001) {
          this.structure.lab = Math.min(this.structure.lab, 0.2);
          this.pushEvent('АБК разрушен: лаборатории и персонал выведены', 'bad');
        }
      }
      if (id === 'cable' && before > 0.3 && this.damage.cable <= 0.3) {
        this.pushEvent('Кабельный тоннель: потеря собственного питания', 'bad');
      }
      if (id === 'water' && this.damage.water < 0.4) {
        this.pushEvent('Водоподготовка: питательная вода ограничена', 'warn');
      }
      if (id === 'deaerator' && this.damage.deaerator < 0.4) {
        this.pushEvent('Деаэраторная: питание ограничено', 'warn');
      }
    }

    repairComp(id, amount) {
      if (!(id in this.damage)) return;
      this.damage[id] = clamp(this.damage[id] + amount, 0, 1);
      this.pushEvent(this.compName(id) + ' отремонтирован: ' + Math.round(this.damage[id] * 100) + ' %', 'ok');
    }

    compName(id) {
      const c = global.NPP.COMPONENTS.find((x) => x.id === id);
      return c ? c.name : id;
    }

    advance(seconds) {
      let left = seconds;
      let guard = 0;
      while (left > 0 && guard++ < 20000) {
        const dt = Math.min(0.1, left);
        this.step(dt);
        left -= dt;
      }
    }

    step(dt) {
      const R = this.R;
      this.time += dt;
      const dmg = this.damage;
      const powered = this.powered();
      const st = this.structure;

      // разрушение несущих конструкций тянет за собой оборудование
      if (st.hall < 0.85) {
        this.damage.reactor = clamp(this.damage.reactor - (0.85 - st.hall) * 0.03 * dt, 0, 1);
        if (st.hall < 0.7) this.leak = Math.max(this.leak, 0.06);
        if (st.hall < 0.5) this.leak = Math.max(this.leak, 0.12);
        if (st.hall < 0.25 && !this.scram) this.setScram();
        if (st.hall < 0.15) {
          ['drumA1', 'drumA2', 'drumB1', 'drumB2'].forEach((id) => {
            this.damage[id] = clamp(this.damage[id] - 0.01 * dt, 0, 1);
          });
        }
      }
      if (st.turb < 0.85) {
        const k = (0.85 - st.turb) * 0.025;
        this.damage.turbine1 = clamp(this.damage.turbine1 - k * dt, 0, 1);
        this.damage.turbine2 = clamp(this.damage.turbine2 - k * dt, 0, 1);
      }
      if (st.annex < 0.7) {
        this.auto = false;
        if (st.annex < 0.4) {
          this.damage.diesel = clamp(this.damage.diesel - 0.02 * dt, 0, 1);
          this.damage.bshu = clamp(this.damage.bshu - 0.02 * dt, 0, 1);
        }
      }
      if (st.base < 0.8) {
        const k = (0.8 - st.base) * 0.03 * dt;
        this.damage.cable = clamp(this.damage.cable - k, 0, 1);
        this.damage.water = clamp(this.damage.water - k, 0, 1);
        this.damage.eccs = clamp(this.damage.eccs - k, 0, 1);
        if (st.base < 0.3) this.leak = Math.max(this.leak, 0.05);
      }
      if (st.deaer < 0.8) {
        this.damage.deaerator = clamp(this.damage.deaerator - (0.8 - st.deaer) * 0.02 * dt, 0, 1);
      }
      if (st.yard < 0.6) {
        this.damage.transformer = clamp(this.damage.transformer - (0.6 - st.yard) * 0.04 * dt, 0, 1);
      }

      // --- стержни, ОРМ, паровой коэффициент ---
      if (this.scram) {
        this.rods = Math.max(0, this.rods - 65 * dt);
        this.scramT += dt;
      } else if (this.auto) {
        const err = this.target - (this.power + this.decay * R.thermal) / R.thermal;
        if (Math.abs(err) > 0.008) this.rods = clamp(this.rods + err * dt * 2.5, 0, 100);
      }
      const targetOrm = this.ormTarget();
      this.orm += (targetOrm - this.orm) * dt / 1.2;
      this.orm = clamp(this.orm, 0, 40);
      this.burnup = clamp(this.burnup + clamp(this.power / R.thermal, 0, 1.2) * dt / 86400, 0, 0.5);
      this.voidCoeffEff = R.voidCoeff *
        (1 + clamp((24 - this.orm) / 24, 0, 1) * 0.7) *
        (1 + this.burnup * 0.3);

      // --- два контура: расходы ---
      const drumA = this.drumA();
      const drumB = this.drumB();
      const faultA = this.faults.pumpA ? 0.2 : 1;
      const faultB = this.faults.pumpB ? 0.2 : 1;
      const flowA = this.pumpA * drumA * (powered ? 1 : 0) * (this.levelA > 15 ? 1 : 0.25) * faultA;
      const flowB = this.pumpB * drumB * (powered ? 1 : 0) * (this.levelB > 15 ? 1 : 0.25) * faultB;
      this.flowA = clamp(flowA, 0, 1.4);
      this.flowB = clamp(flowB, 0, 1.4);
      const pumpFlow = (this.flowA + this.flowB) / 2;
      this.pumpFlow = pumpFlow;

      if (this.autoFeed && !this.scram) {
        const need = this.steam + (70 - this.level) * 0.02;
        this.feed = clamp(need, 0, 1.2);
      }
      const feedCap = this.feedCapacity() * (this.faults.feed ? 0.25 : 1);
      const feedFlow = this.feed * (powered ? 1 : 0) * feedCap * (this.level < 100 ? 1 : 0.4);

      // автоматическая аварийная защита
      if (this.protection && !this.scram) {
        if (this.level < 20 || this.pressure < 3.5 || this.pressure > R.p0 * 1.1 ||
            (pumpFlow < 0.12 && this.power > R.thermal * 0.1)) {
          this.setScram();
        }
      }

      // --- секторная активная зона 7×7 ---
      const tsat = satT(this.pressure);
      let qfc = 0;
      let maxFuel = 0;
      let maxVoid = 0;
      for (let j = 0; j < this.rows; j++) {
        for (let i = 0; i < this.cols; i++) {
          const idx = this.sectorIndex(i, j);
          const s = this.sectors[idx];
          const localFlow = (i < (this.cols - 1) / 2 ? this.flowA : this.flowB) *
            (this.faults.channel && idx === 24 ? 0.35 : 1);
          const pS = this.power * s.share;
          const pnS = pS / R.thermal;
          const heatS = pS + this.decay * R.thermal / this.sectors.length +
            (s.fuel > 900 ? (s.fuel - 900) * 0.8 / this.sectors.length : 0);
          const wetted = 0.05 + 0.95 * clamp(this.level / 45, 0, 1);
          const qcool = Math.min(8.2 * (s.fuel - this.coolT) * wetted, 6000 * localFlow + 25) / this.sectors.length;
          s.fuel += (heatS - qcool) / (160 / this.sectors.length) * dt;
          s.fuel = clamp(s.fuel, 20, 3200);
          const localCool = this.coolT + (s.fuel - this.fuelT) * 0.03;
          const vt = clamp((localCool - tsat) / 25, 0, 1) * 0.5 +
            clamp((1 - localFlow) * 0.35, 0, 0.4);
          s.void += (vt - s.void) * dt * 0.8;
          s.void = clamp(s.void, 0, 1);
          s.iodine += (0.02 * pnS - 0.0015 * s.iodine) * dt;
          s.xenon += (0.0015 * s.iodine - 0.0015 * s.xenon - 0.002 * pnS * s.xenon) * dt;
          s.iodine = clamp(s.iodine, 0, 40);
          s.xenon = clamp(s.xenon, 0, 30);
          s.burnup = clamp(s.burnup + pnS * dt / 86400, 0, 0.5);
          qfc += qcool;
          if (s.fuel > maxFuel) maxFuel = s.fuel;
          if (s.void > maxVoid) maxVoid = s.void;
        }
      }
      this.syncSectors();
      this.maxFuel = maxFuel;
      this.maxVoid = maxVoid;

      // форма энерговыделения: локальные реактивности перераспределяют мощность
      let avgLocal = 0;
      for (let k = 0; k < this.sectors.length; k++) {
        const s = this.sectors[k];
        const i = k % this.cols;
        const r = Math.abs(i - (this.cols - 1) / 2) / ((this.cols - 1) / 2);
        const rodLocal = -(100 - this.rods) * 0.00002 * (1 - r * 0.5);
        s.localRho = this.voidCoeffEff * s.void + R.doppler * (s.fuel - 600) -
          0.008 * (s.xenon / 5.7 - 1) + rodLocal - s.damage * 0.02;
        avgLocal += s.localRho * s.share;
      }
      for (let k = 0; k < this.sectors.length; k++) {
        const s = this.sectors[k];
        const targetShare = s.share * (1 + clamp((s.localRho - avgLocal) * 1.0, -0.25, 0.3));
        s.share = s.share * (1 - dt * 0.12) + targetShare * dt * 0.12;
        s.share = clamp(s.share, 0.005, 0.03);
      }
      let norm = 0;
      for (let k = 0; k < this.sectors.length; k++) norm += this.sectors[k].share;
      for (let k = 0; k < this.sectors.length; k++) this.sectors[k].share /= norm;
      this.syncSectors();

      // --- реактивность и мощность ---
      const rodR = clamp((this.rods - R.critRod) * 0.0007, -0.02, 0.008);
      const boronR = -this.boron * 6e-6;
      const dopR = R.doppler * (this.fuelT - 600);
      const voidR = this.voidCoeffEff * this.void;
      const xenonR = -0.008 * (this.xenon / 5.7 - 1);
      let scramRho = 0;
      if (this.scram) {
        const lowOrm = clamp((22 - this.orm) / 12, 0, 1);
        const withdrawn = clamp(this.rods / 100, 0, 1);
        this.scramPulse = lowOrm * withdrawn * Math.exp(-this.scramT / 1.1) * 0.15;
        scramRho = this.scramPulse - 0.2 * clamp((100 - this.rods) / 100, 0, 1);
      } else {
        this.scramPulse = 0;
      }
      let rho = rodR + boronR + dopR + voidR + xenonR + scramRho;

      const beta = 0.0065;
      const powerBefore = this.power;
      if (!this.melted) {
        if (rho < beta) {
          this.power += (this.power * rho / 6) * dt;
        } else {
          this.power += this.power * ((rho - beta) / 0.0002 + beta / 6) * dt;
        }
        this.power = clamp(this.power, 0, R.thermal * 3);
        if (this.scram) this.power = Math.min(this.power, powerBefore * (1 + 0.25 * dt));
      } else {
        this.power *= Math.exp(-dt / 1.5);
      }

      // --- остаточное тепло ---
      const targetDecay = 0.06 * (this.power / R.thermal);
      const tau = this.power > 0.05 * R.thermal ? 40 : 900;
      this.decay += (targetDecay - this.decay) * dt / tau;
      this.decay = clamp(this.decay, 0.0015, 0.08);

      // --- теплоноситель и второй контур ---
      const qsgA = 75 * this.flowA * (this.coolT - this.sgT) * drumA;
      const qsgB = 75 * this.flowB * (this.coolT - this.sgT) * drumB;
      const qsg = (qsgA + qsgB) / 2;
      this.coolT += (qfc - qsg) / 520 * dt;
      this.coolT = clamp(this.coolT, 20, 1500);

      // --- давление первого контура ---
      const pTarget = R.p0 + (this.coolT - R.t0) * 0.12 + this.void * 3.0 - this.leak * 10;
      this.pressure += (pTarget - this.pressure) * dt / 3;
      const pMax = R.p0 * 1.18;
      if (this.pressure > pMax) this.pressure -= (this.pressure - pMax) * dt * 4;
      this.pressure = clamp(this.pressure, 0.15, pMax + 0.6);

      // --- уровни в барабанах: два контура ---
      const split = clamp(0.5 + (this.levelB - this.levelA) * 0.012, 0.15, 0.85);
      const feedA = feedFlow * split;
      const feedB = feedFlow - feedA;
      const boilA = this.void * 0.025 + this.leak * 0.6 + (this.flowA < 0.15 ? this.void * 0.04 : 0);
      const boilB = this.void * 0.025 + this.leak * 0.6 + (this.flowB < 0.15 ? this.void * 0.04 : 0);
      this.levelA += (feedA - this.steam * 0.5 - boilA) * dt * 0.30;
      this.levelB += (feedB - this.steam * 0.5 - boilB) * dt * 0.30;
      if (this.eccs && powered && this.level < 75 && this.damage.eccs > 0.2) {
        const k = clamp(this.damage.eccs, 0, 1);
        this.levelA += 0.05 * dt * k;
        this.levelB += 0.05 * dt * k;
        this.coolT -= 1.5 * dt;
        this.pressure -= 0.02 * dt;
      }
      this.levelA = clamp(this.levelA, 0, 110);
      this.levelB = clamp(this.levelB, 0, 110);
      this.level = (this.levelA + this.levelB) / 2;

      const sgTargetT = R.sgT0 + clamp((this.coolT - R.t0) * 0.12, -30, 50);
      this.sgT += (sgTargetT - this.sgT) * dt / 10;
      this.sgT += (qsg - this.steam * R.thermal) / 900 * dt;
      this.sgT = clamp(this.sgT, 60, 420);
      this.sgP = satP(this.sgT);
      const steamTarget = this.valve * clamp(this.sgP / R.sgP0, 0, 1.0) * (0.35 + 0.65 * this.vacuum);
      this.steam += (steamTarget - this.steam) * dt / 2;
      this.steam = clamp(this.steam, 0, 1.0);
      if (this.sgP > 8.2) this.steam += (this.sgP - 8.2) * dt * 0.3;

      // --- конденсатор и вакуум ---
      const coolCap = ((dmg.tower1 + dmg.tower2) / 2) * ((dmg.turbine1 + dmg.turbine2) / 2) * (0.3 + 0.7 * pumpFlow);
      const vTarget = clamp(1.15 - 0.15 * this.steam / Math.max(0.15, coolCap), 0.05, 1) *
        (st.turb < 0.5 ? 0.4 + st.turb * 1.2 : 1);
      this.vacuum += (vTarget - this.vacuum) * dt / 5;
      this.vacuum = clamp(this.vacuum, 0, 1);

      // --- турбина, генератор, сеть ---
      const turbineHealth = (dmg.turbine1 + dmg.turbine2) / 2;
      const mech = this.steam * turbineHealth * (this.faults.turbine ? 0 : 1) * (0.85 + 0.15 * this.vacuum);
      const speedTarget = this.breaker ? clamp(0.35 + 0.65 * mech, 0, 1.1) : (mech > 0.05 ? 1.18 : 0.2);
      this.turbineSpeed += (speedTarget - this.turbineSpeed) * dt / 4;
      if (this.turbineSpeed > 1.18 && this.breaker) {
        this.breaker = false;
        this.pushEvent('Разгон турбины: генератор отключён', 'bad');
      }
      if (!this.breaker && !this.faults.generator && this.turbineSpeed < 1.04 && mech < 0.2) {
        this.breaker = true;
        this.pushEvent('Генератор снова включён', 'ok');
      }
      let tPower = this.steam * R.electric * turbineHealth *
        (0.75 + 0.25 * clamp(this.turbineSpeed, 0, 1.2)) * (0.85 + 0.15 * this.vacuum);
      if (this.scram) tPower = 0;
      if (this.melted) tPower = 0;
      if (this.faults.generator) {
        tPower = 0;
        this.breaker = false;
      }
      if (!this.breaker) tPower = 0;
      const supply = tPower * (powered ? 1 : 0);
      this.turbinePower = clamp(tPower, 0, R.electric);
      this.output = clamp(supply, 0, R.electric);
      const gridTarget = 50 + (this.output - this.demand) * 0.0025 - (this.faults.generator ? 0.7 : 0);
      this.gridFreq += (gridTarget - this.gridFreq) * dt / 2;
      this.gridFreq = clamp(this.gridFreq, 42, 58);
      this.gridVoltage = clamp(1 + (this.output - this.demand) * 0.0003 - (this.faults.generator ? 0.08 : 0), 0.75, 1.1);

      // --- давление по контурам (для приборов и БЩУ) ---
      const dp = (this.flowA - this.flowB) * 0.45 + (this.levelA - this.levelB) * 0.012;
      this.pressureA = clamp(this.pressure + dp, 0.1, 20);
      this.pressureB = clamp(this.pressure - dp, 0.1, 20);

      // --- водород и оболочка ---
      if (this.fuelT > 900 && this.level < 50) {
        this.h2 += (this.fuelT - 900) * 0.0001 * dt * (1 - this.level / 100);
      }
      this.h2 = clamp(this.h2, 0, 30);

      if (this.h2 > 8 && !this.h2boom) {
        this.h2boom = true;
        this.h2 = 0;
        this.contP = 2.0;
        this.explode('hydrogen');
      }

      if (this.melted) {
        this.breach = true;
        this.contP += 0.2 * dt;
      } else if (this.breach) {
        this.contP += (1.2 - this.contP) * dt / 6;
      } else {
        const ct = 1 + this.leak * 2.2 + this.void * 0.25;
        this.contP += (ct - this.contP) * dt / 8;
      }
      this.contP = clamp(this.contP, 0.8, 12);

      // --- выброс ---
      let rel = 0;
      if (this.melted) rel = 1;
      else if (this.breach) rel = clamp(this.contP * 0.25, 0.15, 1);
      else if (this.contP > 3.4) rel = (this.contP - 3.4) * 0.3;
      if (!R.containment && (this.leak > 0.02 || this.melted)) {
        rel = Math.max(rel, clamp(this.leak * 2.2, 0, 1) * 0.6);
      }
      this.release += (rel - this.release) * dt / 3;
      this.release = clamp(this.release, 0, 1);
      this.dose += this.release * dt * 0.5;

      // --- плавление и тепловой взрыв ---
      if (this.fuelT > 1800 && !this.melted) {
        this.melted = true;
        this.damage.reactor = 0;
        this.explode('melt');
      }

      if (this.explosionT > 0) this.explosionT = Math.min(3, this.explosionT + dt);

      this.updatePeople(dt);
      this.updateCollapse(dt);
      if (this.release > 0.02 || this.melted || this.damage.lab <= 0.001 || this.structure.hall < 0.35) {
        this.evacuate();
      }

      this.updateAlarms();
      this.sampleHistory(dt);
    }

    updateAlarms() {
      const R = this.R;
      const list = [];
      const check = (id, on, text, level) => {
        if (on) list.push({ id: id, text: text, level: level || 'warn' });
        if (on && !this.alarmOn[id] && (!this.alarmT[id] || this.time - this.alarmT[id] > 20)) {
          this.pushEvent(text, level || 'warn');
          this.alarmT[id] = this.time;
        }
        this.alarmOn[id] = on;
      };
      check('power', this.power > R.thermal * 1.08, 'Мощность выше номинала', 'warn');
      check('fuel', this.fuelT > 1200, 'Перегрев топлива', 'bad');
      check('level', this.level < 40, 'Оголение активной зоны', 'bad');
      check('press', this.pressure > 17.5, 'Давление в первом контуре', 'warn');
      check('h2', this.h2 > 4, 'Водород в оболочке', 'bad');
      check('release', this.release > 0.01, 'Выброс радиоактивности', 'bad');
      check('grid', this.gridFreq < 49.2 || this.gridFreq > 50.8, 'Частота сети', 'warn');
      check('blackout', !this.powered(), 'Станция обесточена', 'bad');
      check('scram', this.scram, 'АЗ сработала', 'warn');
      check('structHall', this.structure.hall < 0.6, 'Несущие конструкции зала', 'bad');
      check('structTurb', this.structure.turb < 0.6, 'Несущие конструкции турбинного зала', 'bad');
      check('structBase', this.structure.base < 0.5, 'Подземная часть повреждена', 'bad');
      check('loopA', this.flowA < 0.15 && this.power > R.thermal * 0.1, 'Контур А: потеря расхода', 'bad');
      check('loopB', this.flowB < 0.15 && this.power > R.thermal * 0.1, 'Контур Б: потеря расхода', 'bad');
      check('balance', this.power > R.thermal * 0.1 && Math.abs(this.flowA - this.flowB) > 0.35, 'Разбаланс контуров', 'warn');
      check('levelA', this.levelA < 40, 'Барабаны А: низкий уровень', 'bad');
      check('levelB', this.levelB < 40, 'Барабаны Б: низкий уровень', 'bad');
      check('cable', this.damage.cable < 0.3, 'Кабельный тоннель', 'bad');
      const colN = Object.keys(this.collapsed || {}).length;
      check('collapse', colN > 0, 'Обрушения: ' + colN, 'bad');
      check('faultA', this.faults.pumpA, 'Отказ ГЦН А', 'warn');
      check('faultB', this.faults.pumpB, 'Отказ ГЦН Б', 'warn');
      check('faultTurb', this.faults.turbine, 'Отказ турбины', 'warn');
      check('faultGen', this.faults.generator, 'Отказ генератора', 'bad');
      check('faultFeed', this.faults.feed, 'Отказ питательной воды', 'warn');
      check('orm', this.orm < 18, 'Низкий ОРМ', 'warn');
      check('ormCrit', this.orm < 10, 'ОРМ ниже предела', 'bad');
      check('hotSector', this.maxFuel > 1400, 'Локальный перегрев зоны', 'bad');
      check('channel', this.faults.channel, 'Засор канала', 'warn');
      check('turbine', this.turbineSpeed > 1.12, 'Разгон турбины', 'bad');
      check('breaker', !this.breaker, 'Генератор отключён', 'warn');
      this.alarms = list;
    }

    sampleHistory(dt) {
      this.historyT += dt;
      if (this.historyT < 0.5) return;
      this.historyT = 0;
      this.history.push({
        t: this.time,
        power: this.power / this.R.thermal,
        heat: (this.power + this.decay * this.R.thermal) / this.R.thermal,
        mwe: this.turbinePower / this.R.electric,
        fuel: this.fuelT,
        cool: this.coolT,
        press: this.pressure,
        level: this.level,
        levelA: this.levelA,
        levelB: this.levelB,
        flowA: this.flowA,
        flowB: this.flowB,
        pressA: this.pressureA,
        pressB: this.pressureB,
        void: this.void,
        xenon: this.xenon,
        freq: this.gridFreq,
        orm: this.orm,
        maxFuel: this.maxFuel,
        maxVoid: this.maxVoid,
        turbineSpeed: this.turbineSpeed,
        gridVoltage: this.gridVoltage,
        release: this.release
      });
      if (this.history.length > 600) this.history.shift();
    }

    status() {
      if (this.release > 0.02 || this.melted || this.breach) return { text: 'АВАРИЯ', cls: 'bad' };
      if (this.structure.hall < 0.15 || this.structure.turb < 0.15 || this.structure.base < 0.15) {
        return { text: 'РАЗРУШЕНА', cls: 'bad' };
      }
      if (this.scram) return { text: 'ЗАГЛУШЕН', cls: 'warn' };
      if (!this.powered()) return { text: 'ОБЕСТОЧЕН', cls: 'bad' };
      if (this.power > this.R.thermal * 0.05) return { text: 'РАБОТАЕТ', cls: 'ok' };
      return { text: 'ОСТАНОВ', cls: 'warn' };
    }

    /* ---------- сохранение ---------- */

    toJSON() {
      return {
        v: 2,
        typeId: this.typeId,
        time: this.time,
        power: this.power,
        decay: this.decay,
        fuelT: this.fuelT,
        coolT: this.coolT,
        sgT: this.sgT,
        sgP: this.sgP,
        pressure: this.pressure,
        void: this.void,
        level: this.level,
        levelA: this.levelA,
        levelB: this.levelB,
        flowA: this.flowA,
        flowB: this.flowB,
        pumpFlow: this.pumpFlow,
        pressureA: this.pressureA,
        pressureB: this.pressureB,
        rods: this.rods,
        boron: this.boron,
        pumpA: this.pumpA,
        pumpB: this.pumpB,
        feed: this.feed,
        valve: this.valve,
        auto: this.auto,
        autoFeed: this.autoFeed,
        target: this.target,
        scram: this.scram,
        eccs: this.eccs,
        diesel: this.diesel,
        protection: this.protection,
        demand: this.demand,
        steam: this.steam,
        vacuum: this.vacuum,
        turbinePower: this.turbinePower,
        turbineSpeed: this.turbineSpeed,
        breaker: this.breaker,
        gridFreq: this.gridFreq,
        gridVoltage: this.gridVoltage,
        output: this.output,
        iodine: this.iodine,
        xenon: this.xenon,
        orm: this.orm,
        burnup: this.burnup,
        voidCoeffEff: this.voidCoeffEff,
        maxFuel: this.maxFuel,
        maxVoid: this.maxVoid,
        scramT: this.scramT,
        scramPulse: this.scramPulse,
        explosionId: this.explosionId,
        explosionT: this.explosionT,
        explosionKind: this.explosionKind,
        explosionPower: this.explosionPower,
        faults: Object.assign({}, this.faults),
        sectors: this.sectors.map((s) => ({
          share: s.share, fuel: s.fuel, void: s.void,
          xenon: s.xenon, iodine: s.iodine, burnup: s.burnup, damage: s.damage
        })),
        people: this.people ? this.people.map((p) => ({
          baseX: p.baseX, x: p.x, y: p.y, role: p.role,
          phase: p.phase, state: p.state, targetX: p.targetX
        })) : [],
        evacuated: this.evacuated,
        h2: this.h2,
        contP: this.contP,
        breach: this.breach,
        leak: this.leak,
        release: this.release,
        dose: this.dose,
        melted: this.melted,
        h2boom: this.h2boom,
        wind: this.wind,
        damage: Object.assign({}, this.damage),
        structure: Object.assign({}, this.structure),
        collapsed: Object.assign({}, this.collapsed),
        events: this.events.slice(-50).map((e) => ({ t: e.t, text: e.text, level: e.level })),
        history: this.history.slice(-180).map((h) => Object.assign({}, h))
      };
    }

    fromJSON(d) {
      if (!d || typeof d !== 'object') return false;
      this.reset(d.typeId || 'rbmk');
      const numeric = [
        'time', 'power', 'decay', 'fuelT', 'coolT', 'sgT', 'sgP', 'pressure', 'void',
        'level', 'levelA', 'levelB', 'flowA', 'flowB', 'pumpFlow', 'pressureA', 'pressureB',
        'rods', 'boron', 'pumpA', 'pumpB', 'feed', 'valve', 'target', 'demand',
        'steam', 'vacuum', 'turbinePower', 'turbineSpeed', 'gridFreq', 'gridVoltage', 'output',
        'iodine', 'xenon', 'orm', 'burnup', 'voidCoeffEff', 'maxFuel', 'maxVoid',
        'scramT', 'scramPulse', 'explosionId', 'explosionT', 'explosionPower',
        'h2', 'contP', 'leak', 'release', 'dose', 'wind'
      ];
      numeric.forEach((k) => {
        if (typeof d[k] === 'number' && isFinite(d[k])) this[k] = d[k];
      });
      ['auto', 'autoFeed', 'scram', 'eccs', 'diesel', 'protection', 'breach', 'melted', 'h2boom', 'breaker'].forEach((k) => {
        if (typeof d[k] === 'boolean') this[k] = d[k];
      });
      if (d.faults) {
        Object.keys(this.faults).forEach((k) => {
          if (typeof d.faults[k] === 'boolean') this.faults[k] = d.faults[k];
        });
      }
      if (Array.isArray(d.sectors) && d.sectors.length === this.sectors.length) {
        for (let i = 0; i < this.sectors.length; i++) {
          const src = d.sectors[i] || {};
          const s = this.sectors[i];
          if (typeof src.share === 'number') s.share = clamp(src.share, 0.001, 0.1);
          if (typeof src.fuel === 'number') s.fuel = clamp(src.fuel, 20, 3200);
          if (typeof src.void === 'number') s.void = clamp(src.void, 0, 1);
          if (typeof src.xenon === 'number') s.xenon = clamp(src.xenon, 0, 30);
          if (typeof src.iodine === 'number') s.iodine = clamp(src.iodine, 0, 40);
          if (typeof src.burnup === 'number') s.burnup = clamp(src.burnup, 0, 0.5);
          if (typeof src.damage === 'number') s.damage = clamp(src.damage, 0, 1);
        }
        let sum = 0;
        for (let i = 0; i < this.sectors.length; i++) sum += this.sectors[i].share;
        for (let i = 0; i < this.sectors.length; i++) this.sectors[i].share /= (sum || 1);
        this.syncSectors();
      }
      if (d.damage) {
        Object.keys(this.damage).forEach((k) => {
          if (typeof d.damage[k] === 'number') this.damage[k] = clamp(d.damage[k], 0, 1);
        });
      }
      if (d.structure) {
        Object.keys(this.structure).forEach((k) => {
          if (typeof d.structure[k] === 'number') this.structure[k] = clamp(d.structure[k], 0, 1);
        });
      }
      if (d.collapsed && typeof d.collapsed === 'object') {
        this.collapsed = {};
        STRUCTURE_KEYS.forEach((k) => { if (d.collapsed[k]) this.collapsed[k] = true; });
      }
      this.events = Array.isArray(d.events) ? d.events.slice(-50) : [];
      this.history = Array.isArray(d.history) ? d.history.slice(-180) : [];
      this.explosionKind = typeof d.explosionKind === 'string' ? d.explosionKind : '';
      if (Array.isArray(d.people) && d.people.length) {
        this.people = d.people.slice(0, 12).map((p, i) => ({
          baseX: typeof p.baseX === 'number' ? p.baseX : 40 + i * 40,
          x: typeof p.x === 'number' ? p.x : 40 + i * 40,
          y: typeof p.y === 'number' ? p.y : 207,
          role: typeof p.role === 'string' ? p.role : 'worker',
          phase: typeof p.phase === 'number' ? p.phase : i,
          state: p.state === 'gone' || p.state === 'flee' ? p.state : 'work',
          targetX: typeof p.targetX === 'number' ? p.targetX : 40 + i * 40
        }));
        this.evacuated = !!d.evacuated;
      } else {
        this.initPeople();
      }
      this.alarms = [];
      this.alarmOn = {};
      this.alarmT = {};
      this.time = Math.max(0, this.time || 0);
      this.level = (this.levelA + this.levelB) / 2;
      this.orm = clamp(this.orm, 0, 40);
      if (this.sectors.length) {
        this.maxFuel = Math.max.apply(null, this.sectors.map((s) => s.fuel));
        this.maxVoid = Math.max.apply(null, this.sectors.map((s) => s.void));
      }
      return true;
    }
  }

  global.NPP = global.NPP || {};
  global.NPP.Sim = Sim;
  global.NPP.satP = satP;
  global.NPP.satT = satT;
})(window);
