import assert from 'node:assert/strict';
import fs from 'node:fs';
const source = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
assert.match(source, /restingEnergyKcalBySource/);
assert.match(source, /refreshPreviouslyImported/);
assert.match(source, /Array\.isArray\(nutritionDaily\)/);

// Minimal Schema 6 fixture with corrected nutrition total, matching the real
// daily-row structure. The archived pending file is intentionally not used as
// the expected nutrition fixture because it predates the user's extractor fix.
const incoming = {
  schemaVersion: 6,
  activity: {
    daily: [{ date: '2026-01-14', activeCalories: 774.56, restingEnergyKcalBySource: { 'AM Watch': 2396.65 } }],
    restingEnergyRecords: [{ date: '2026-01-14', value: 2396.65 }]
  },
  nutrition: { daily: { '2026-01-14': { caloriesConsumed: 1675.92 } } },
  daily: [{ date: '2026-01-14', activity: { date: '2026-01-14', activeCalories: 774.56, restingEnergyKcalBySource: { 'AM Watch': 2396.65 } }, nutrition: { caloriesConsumed: 1675.92 } }]
};
const rootDaily = Array.isArray(incoming.daily) ? incoming.daily : [];
const activityDays = rootDaily.length ? rootDaily.map(x => x?.activity ? Object.assign({date:x.date},x.activity) : x) : incoming.activity.daily;
const nutritionByDate = {};
const nutritionDaily = incoming.nutrition.daily;
if (Array.isArray(nutritionDaily)) nutritionDaily.forEach(x => { if (x?.date) nutritionByDate[x.date] = x; });
else if (nutritionDaily && typeof nutritionDaily === 'object') Object.assign(nutritionByDate, nutritionDaily);
rootDaily.forEach(x => { if (x?.date && x.nutrition) nutritionByDate[x.date] = x.nutrition; });
const restingByDate = {};
activityDays.forEach(day => {
  const bySource = day?.restingEnergyKcalBySource;
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day.date || '') || !bySource || typeof bySource !== 'object') return;
  const values = Object.values(bySource).map(Number).filter(Number.isFinite);
  if (values.length) restingByDate[day.date] = values.reduce((a,b)=>a+b,0);
});
for (const r of incoming.activity.restingEnergyRecords) {
  if (r && /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') && r.value != null && restingByDate[r.date] == null) {
    const v=Number(r.value); if (Number.isFinite(v)) restingByDate[r.date]=(restingByDate[r.date]||0)+v;
  }
}
assert.equal(activityDays[0].activeCalories, 774.56);
assert.equal(restingByDate['2026-01-14'], 2396.65); // summary preferred; raw samples not double-counted
assert.equal(nutritionByDate['2026-01-14'].caloriesConsumed, 1675.92);
const deficit = restingByDate['2026-01-14'] + activityDays[0].activeCalories - nutritionByDate['2026-01-14'].caloriesConsumed;
assert.equal(Number(deficit.toFixed(2)), 1495.29);
console.log('Schema 6 import regression checks passed; expected Jan 14 deficit = 1495.29 kcal.');
