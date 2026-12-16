/* Headless-проверка физики РБМК: node tests/sim-check.js */
global.window = global;
require('../js/data.js');
require('../js/sim.js');

function run(scenario, secs, every) {
  const s = new window.NPP.Sim('rbmk');
  s.loadScenario(scenario);
  const rows = [];
  const step = every || 60;
  for (let t = 0; t < secs; t += 1) {
    s.advance(1);
    if ((t + 1) % step === 0) {
      rows.push({
        t: t + 1,
        power: +(s.power / s.R.thermal * 100).toFixed(1),
        mwe: +s.output.toFixed(0),
        fuel: +s.fuelT.toFixed(0),
        cool: +s.coolT.toFixed(0),
        press: +s.pressure.toFixed(1),
        levelA: +s.levelA.toFixed(0),
        levelB: +s.levelB.toFixed(0),
        flowA: +s.flowA.toFixed(2),
        flowB: +s.flowB.toFixed(2),
        void: +(s.void * 100).toFixed(0),
        h2: +s.h2.toFixed(1),
        rel: +s.release.toFixed(2)
      });
    }
  }
  return { s: s, rows: rows };
}

function show(title, scenario, secs) {
  const r = run(scenario, secs);
  console.log('\n=== ' + title + ' / ' + scenario + ' ===');
  r.rows.forEach(function (x) { console.log(JSON.stringify(x)); });
  console.log('status:', r.s.status().text, 'events:', r.s.events.length, 'alarms:', r.s.alarms.map(a => a.text).join(' | '));
}

show('Номинал 10 мин', 'nominal', 600);
show('Посадка турбины 5 мин', 'turbine', 300);
show('SBO 15 мин', 'sbo', 900);
show('Разрыв канала 5 мин', 'loca', 300);
show('Разгон 5 мин', 'runaway', 300);
show('Разбаланс контуров 5 мин', 'loop', 300);

// проверка повреждения барабана: должна появиться течь
const s = new window.NPP.Sim('rbmk');
s.damageComp('drumA2', 0.6);
s.advance(2);
console.log('\n=== Повреждение барабана ===');
console.log('leak:', s.leak, 'release:', s.release.toFixed(3), 'status:', s.status().text);

// проверка конструкций: 20 ударов по залу без прямого попадания в реактор
const h = new window.NPP.Sim('rbmk');
for (let i = 0; i < 20; i++) h.damageStructure('hall', 0.05);
h.advance(40);
console.log('\n=== 20 ударов по реакторному залу ===');
console.log('structure:', h.structure.hall.toFixed(2), 'reactor:', h.damage.reactor.toFixed(2),
  'leak:', h.leak, 'status:', h.status().text, 'alarms:', h.alarms.map(a => a.text).join(' | '));
assert(h.collapsed.hall, 'зал обрушивается при потере несущей способности');

const hsave = new window.NPP.Sim('rbmk');
hsave.fromJSON(JSON.parse(JSON.stringify(h.toJSON())));
assert(hsave.collapsed.hall, 'обрушение сохраняется');
assert(hsave.damage.reactor <= 0.16, 'обрушение зала задевает реактор');

// проверка конструкций турбинного зала
const t = new window.NPP.Sim('rbmk');
for (let i = 0; i < 20; i++) t.damageStructure('turb', 0.05);
t.advance(40);
console.log('\n=== 20 ударов по турбинному залу ===');
console.log('structure:', t.structure.turb.toFixed(2), 'mwe:', t.output.toFixed(0),
  'turbines:', t.damage.turbine1.toFixed(2), t.damage.turbine2.toFixed(2), 'status:', t.status().text);
assert(t.collapsed.turb, 'турбинный зал обрушивается');

// проверка разрыва паровой линии
const p = new window.NPP.Sim('rbmk');
p.pipeBreak('steamL');
p.advance(2);
console.log('\n=== Разрыв паровой линии ===');
console.log('leak:', p.leak, 'pressure:', p.pressure.toFixed(1), 'status:', p.status().text);

// подземная часть: кабель и водоподготовка
const b = new window.NPP.Sim('rbmk');
b.damageComp('cable', 0.9);
b.damageComp('water', 0.7);
b.advance(5);
console.log('\n=== Подземная часть ===');
console.log('powered:', b.powered(), 'cable:', b.damage.cable.toFixed(2), 'water:', b.damage.water.toFixed(2),
  'feedCap:', b.feedCapacity().toFixed(2), 'status:', b.status().text, 'alarms:', b.alarms.map(a => a.text).join(' | '));

// сохранение / загрузка
const j = new window.NPP.Sim('rbmk');
j.loadScenario('loop');
j.advance(30);
const saved = JSON.parse(JSON.stringify(j.toJSON()));
const c = new window.NPP.Sim('rbmk');
const ok = c.fromJSON(saved);
console.log('\n=== Сохранение / загрузка ===');
console.log('ok:', ok, 'time:', c.time.toFixed(1), 'power:', c.power.toFixed(0),
  'levelA:', c.levelA.toFixed(1), 'levelB:', c.levelB.toFixed(1),
  'damageKeys:', Object.keys(c.damage).length, 'structureKeys:', Object.keys(c.structure).length,
  'sectors:', c.sectors.length, 'orm:', c.orm.toFixed(1));

// --- этап 2: сектора, ОРМ, АЗ-5, сеть, отказы ---
function assert(cond, text) {
  if (!cond) { console.log('FAIL:', text); process.exitCode = 1; }
  else console.log('ok:', text);
}

const nominal = new window.NPP.Sim('rbmk');
nominal.loadScenario('nominal');
nominal.advance(60);
assert(nominal.sectors.length === 49, '49 секторов активной зоны');
assert(nominal.orm > 20, 'ОРМ в норме на номинале: ' + nominal.orm.toFixed(1));
assert(nominal.maxFuel < 1200, 'нет локального перегрева на номинале: ' + nominal.maxFuel.toFixed(0));

const az = new window.NPP.Sim('rbmk');
az.loadScenario('az5');
az.advance(5);
const azBefore = az.power;
az.setScram();
let azPeak = azBefore;
let azPulse = 0;
for (let i = 0; i < 60; i++) {
  az.advance(0.1);
  azPeak = Math.max(azPeak, az.power);
  azPulse = Math.max(azPulse, az.scramPulse);
}
console.log('АЗ-5: до', (azBefore / az.R.thermal * 100).toFixed(1),
  'пик', (azPeak / az.R.thermal * 100).toFixed(1),
  'импульс', azPulse.toFixed(4));
assert(azPeak > azBefore * 1.01, 'АЗ-5 даёт положительный импульс');
assert(azPulse > 0.005, 'вытеснители дают реактивность');

const grid = new window.NPP.Sim('rbmk');
grid.demand = 300;
grid.advance(20);
assert(grid.gridFreq > 50.5, 'сброс нагрузки поднимает частоту: ' + grid.gridFreq.toFixed(1));

const fault = new window.NPP.Sim('rbmk');
fault.setFault('pumpA', true);
fault.advance(10);
assert(fault.flowA < 0.4, 'отказ ГЦН А роняет расход: ' + fault.flowA.toFixed(2));
assert(fault.alarms.some(a => a.text.indexOf('ГЦН А') >= 0), 'отказ ГЦН А в сигнализации');

const hot = new window.NPP.Sim('rbmk');
hot.setFault('channel', true);
hot.advance(30);
assert(hot.maxFuel > hot.fuelT + 20, 'засор канала даёт локальный перегрев');

const boom = new window.NPP.Sim('rbmk');
boom.explode('melt');
boom.advance(0.2);
console.log('Взрыв: t', boom.explosionT.toFixed(2), 'kind', boom.explosionKind,
  'hall', boom.structure.hall.toFixed(2), 'release', boom.release.toFixed(2));
assert(boom.explosionT > 0 && boom.explosionId > 0, 'взрыв запускает визуальный импульс');
assert(boom.structure.hall <= 0.3, 'взрыв разрушает зал');
assert(boom.release > 0.5, 'взрыв даёт выброс');


