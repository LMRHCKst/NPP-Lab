/* АЭС·ЛАБ — данные: РБМК-1000, сценарии, узлы станции */
(function (global) {
  'use strict';

  const REACTORS = {
    rbmk: {
      id: 'rbmk',
      name: 'РБМК-1000',
      subtitle: 'графит · канальный · без гермооболочки',
      thermal: 3200,          // МВт тепловых
      electric: 1000,         // МВт электрических (2 × 500)
      p0: 7.0,                // МПа, контур КМПЦ
      t0: 284,                // °C на выходе каналов
      sgT0: 240,              // °C в барабанах-сепараторах
      sgP0: 3.3,              // МПа пара перед турбиной
      rod0: 51,
      voidCoeff: +0.050,      // положительный — главная беда
      doppler: -1.2e-5,       // 1/°C
      critRod: 50,
      containment: false,
      coolant: 'вода',
      moderator: 'графит',
      color: '#c9a35b',
      coreCols: 41,
      coreRows: 41
    }
  };

  const SCENARIOS = [
    {
      id: 'nominal',
      name: 'Номинал · 100 %',
      hint: 'Станция на мощности. Все узлы целы.',
      apply: function (s) {
        s.reset(s.typeId);
        s.auto = true;
        s.target = 1.0;
      }
    },
    {
      id: 'turbine',
      name: 'Посадка турбины',
      hint: 'Одна турбина отключена, пар идёт в байпас. Смотри за давлением в барабанах.',
      apply: function (s) {
        s.valve = 0.35;
        s.damage.turbine1 = 0.4;
        s.auto = false;
        s.pushEvent('Сценарий: посадка турбины');
      }
    },
    {
      id: 'sbo',
      name: 'Полное обесточивание',
      hint: 'Трансформатор разрушен, дизели не запустились. Остаточное тепло и ГЦН.',
      apply: function (s) {
        s.damage.transformer = 0.0;
        s.diesel = false;
        s.pumpA = 0;
        s.pumpB = 0;
        s.feed = 0;
        s.auto = false;
        s.autoFeed = false;
        s.valve = 0.1;
        s.pushEvent('Сценарий: полное обесточивание');
      }
    },
    {
      id: 'loca',
      name: 'Разрыв канала',
      hint: 'Разрыв трубы контура. Давление падает, уровень уходит, пар валит наружу.',
      apply: function (s) {
        s.leak = 0.75;
        s.level = 62;
        s.auto = false;
        s.pushEvent('Сценарий: разрыв канала КМПЦ');
      }
    },
    {
      id: 'runaway',
      name: 'Разгон РБМК',
      hint: 'Потеря расхода при положительном паровом коэффициенте.',
      apply: function (s) {
        s.pumpA = 0.18;
        s.pumpB = 0.18;
        s.rods = 78;
        s.auto = false;
        s.autoFeed = true;
        s.protection = false;
        s.scram = false;
        s.pushEvent('Сценарий: потеря расхода ГЦН');
      }
    },
    {
      id: 'loop',
      name: 'Разбаланс контуров',
      hint: 'Контур А теряет расход. Мощность держится, но уровень и давление расходятся.',
      apply: function (s) {
        s.pumpA = 0.5;
        s.pumpB = 1.0;
        s.levelA = 64;
        s.levelB = 76;
        s.level = 70;
        s.protection = false;
        s.auto = true;
        s.target = 0.95;
        s.pushEvent('Сценарий: разбаланс контуров А/Б');
      }
    },
    {
      id: 'orm',
      name: 'Низкий ОРМ',
      hint: 'Стержни выведены, оперативный запас реактивности ниже нормы. Смотри на ОРМ и пустотность.',
      apply: function (s) {
        s.rods = 88;
        s.boron = 1000;
        s.auto = false;
        s.protection = false;
        s.target = 0.95;
        s.pushEvent('Сценарий: низкий оперативный запас реактивности');
      }
    },
    {
      id: 'az5',
      name: 'Проверка АЗ-5',
      hint: 'Низкий ОРМ, стержни выведены. Нажми АЗ-5: сначала сработают вытеснители, потом стержни пойдут вниз.',
      apply: function (s) {
        s.rods = 92;
        s.boron = 1200;
        s.auto = false;
        s.protection = false;
        s.target = 1.0;
        s.pushEvent('Сценарий: проверка АЗ-5 при низком ОРМ');
      }
    },
    {
      id: 'grid',
      name: 'Сброс нагрузки',
      hint: 'Сеть сбросила нагрузку. Турбина разгоняется, частота уходит вверх.',
      apply: function (s) {
        s.demand = 300;
        s.auto = true;
        s.target = 1.0;
        s.pushEvent('Сценарий: сброс нагрузки в сеть');
      }
    }
  ];

  // Прямоугольники в мировых координатах (600×340) для наведения и удара.
  const COMPONENTS = [
    { id: 'reactor', name: 'Реактор · 1661 канал', x: 76, y: 148, w: 48, h: 54 },
    { id: 'drumA1', name: 'Барабан-сепаратор А1', x: 36, y: 124, w: 28, h: 12 },
    { id: 'drumA2', name: 'Барабан-сепаратор А2', x: 36, y: 139, w: 28, h: 12 },
    { id: 'drumB1', name: 'Барабан-сепаратор Б1', x: 126, y: 124, w: 28, h: 12 },
    { id: 'drumB2', name: 'Барабан-сепаратор Б2', x: 126, y: 139, w: 28, h: 12 },
    { id: 'pumpsL', name: 'ГЦН · контур А (4 шт.)', x: 38, y: 182, w: 28, h: 20 },
    { id: 'pumpsR', name: 'ГЦН · контур Б (4 шт.)', x: 126, y: 182, w: 28, h: 20 },
    { id: 'turbine1', name: 'Турбогенератор №1', x: 220, y: 182, w: 48, h: 22 },
    { id: 'turbine2', name: 'Турбогенератор №2', x: 274, y: 182, w: 48, h: 22 },
    { id: 'deaerator', name: 'Деаэраторная галерея', x: 202, y: 146, w: 124, h: 18 },
    { id: 'tower1', name: 'Градирня №1', x: 350, y: 124, w: 42, h: 86 },
    { id: 'tower2', name: 'Градирня №2', x: 402, y: 124, w: 42, h: 86 },
    { id: 'vent', name: 'Вентиляционная труба', x: 332, y: 96, w: 8, h: 114 },
    { id: 'transformer', name: 'Блочный трансформатор', x: 450, y: 176, w: 28, h: 34 },
    { id: 'lab', name: 'АБК · лаборатории', x: 486, y: 150, w: 108, h: 60 },
    { id: 'diesel', name: 'Дизель-генераторы', x: 160, y: 190, w: 20, h: 16 },
    { id: 'bshu', name: 'БЩУ · главный пульт', x: 160, y: 158, w: 36, h: 30 },
    { id: 'pool', name: 'Бассейн выдержки', x: 40, y: 170, w: 26, h: 8 },
    { id: 'cable', name: 'Кабельный тоннель', x: 30, y: 250, w: 100, h: 50 },
    { id: 'water', name: 'Водоподготовка', x: 140, y: 250, w: 78, h: 50 },
    { id: 'eccs', name: 'САОЗ · насосы и ёмкости', x: 228, y: 250, w: 98, h: 50 }
  ];

  /* ---------- физика разрушения 2.0: материалы ---------- */
  // res — сопротивление удару, brittle — хрупкость (сколько осколков),
  // density — масса куска, vuln — уязвимость оборудования к бетону сверху,
  // bounce — коэффициент упругости обломков
  const MATERIALS = {
    concrete: { name: 'бетон', res: 0.62, brittle: 0.75, density: 2.4, vuln: 0.9, bounce: 0.18 },
    metal: { name: 'сталь', res: 0.80, brittle: 0.30, density: 7.8, vuln: 1.2, bounce: 0.34 },
    graphite: { name: 'графит', res: 0.82, brittle: 0.85, density: 1.7, vuln: 0.8, bounce: 0.22 },
    electric: { name: 'электрика', res: 0.90, brittle: 0.45, density: 3.0, vuln: 1.4, bounce: 0.25 },
    dirt: { name: 'грунт', res: 0.40, brittle: 1.00, density: 1.6, vuln: 1.0, bounce: 0.06 }
  };

  /* ---------- зоны конструкций: геометрия и уровень земли ---------- */
  const ZONES = {
    hall: { x: 32, y: 118, w: 126, h: 92, gy: 204 },
    annex: { x: 160, y: 158, w: 36, h: 52, gy: 204 },
    turb: { x: 202, y: 166, w: 124, h: 44, gy: 204 },
    deaer: { x: 202, y: 146, w: 124, h: 18, gy: 204 },
    lab: { x: 486, y: 150, w: 108, h: 60, gy: 204 },
    base: { x: 24, y: 214, w: 310, h: 112, gy: 326 },
    tower1: { x: 350, y: 124, w: 42, h: 86, gy: 204 },
    tower2: { x: 402, y: 124, w: 42, h: 86, gy: 204 },
    vent: { x: 332, y: 96, w: 8, h: 114, gy: 204 },
    yard: { x: 450, y: 176, w: 28, h: 34, gy: 204 }
  };

  /* ---------- какое оборудование живёт в какой зоне ---------- */
  const ZONE_COMPS = {
    hall: ['reactor', 'drumA1', 'drumA2', 'drumB1', 'drumB2', 'pumpsL', 'pumpsR', 'pool'],
    annex: ['bshu', 'diesel'],
    turb: ['turbine1', 'turbine2'],
    deaer: ['deaerator'],
    lab: ['lab'],
    base: ['cable', 'water', 'eccs'],
    tower1: ['tower1'],
    tower2: ['tower2'],
    vent: ['vent'],
    yard: ['transformer']
  };

  /* ---------- граф опор: кто держит кого ---------- */
  // support — вертикальные опоры (потеря ведёт к осадке и обрушению)
  // brace — боковые связи (частичная поддержка, 22 % веса)
  const ZONE_SUPPORT = {
    base: [],
    hall: ['base'],
    annex: ['base'],
    turb: ['base'],
    deaer: ['turb'],
    lab: [],
    tower1: [], tower2: [], vent: [], yard: []
  };
  const ZONE_BRACE = {
    base: [],
    hall: ['annex', 'turb'],
    annex: ['hall', 'turb'],
    turb: ['annex', 'hall'],
    deaer: [],
    lab: [],
    tower1: ['tower2'], tower2: ['tower1'], vent: [], yard: []
  };

  global.NPP = global.NPP || {};
  global.NPP.REACTORS = REACTORS;
  global.NPP.SCENARIOS = SCENARIOS;
  global.NPP.COMPONENTS = COMPONENTS;
  global.NPP.MATERIALS = MATERIALS;
  global.NPP.ZONES = ZONES;
  global.NPP.ZONE_COMPS = ZONE_COMPS;
  global.NPP.ZONE_SUPPORT = ZONE_SUPPORT;
  global.NPP.ZONE_BRACE = ZONE_BRACE;
})(window);
