import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const exportPath = process.argv[2];
if (!exportPath) {
  console.log('Schema 8 real-export test skipped: pass the actual extractor JSON path.');
  process.exit(0);
}
const incoming = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
assert.equal(Number(incoming.schemaVersion), 8);
assert.ok(Array.isArray(incoming.daily));
assert.ok(Array.isArray(incoming.activity?.daily));
assert.ok(incoming.nutrition?.daily && typeof incoming.nutrition.daily === 'object');

const isValidDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '') || Number(value.slice(0,4)) < 2000) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0,10) === value;
};
const activityDays = incoming.daily.map(x => x?.activity ? Object.assign({date:x.date},x.activity) : x).filter(x => x && isValidDate(x.date));
const nutritionByDate = incoming.nutrition.daily;
const restingByDate = {};
for (const day of activityDays) {
  const bySource = day.restingEnergyKcalBySource;
  if (bySource && typeof bySource === 'object') {
    const vals = Object.values(bySource).map(Number).filter(Number.isFinite);
    if (vals.length) restingByDate[day.date] = vals.reduce((a,b)=>a+b,0);
  }
}
for (const r of incoming.activity.restingEnergyRecords || []) {
  if (isValidDate(r.date) && r.value != null && restingByDate[r.date] == null) {
    const n=Number(r.value); if (Number.isFinite(n)) restingByDate[r.date]=(restingByDate[r.date]||0)+n;
  }
}
const dates = new Set(activityDays.map(x=>x.date));
Object.keys(nutritionByDate).filter(isValidDate).forEach(d=>dates.add(d));
Object.keys(restingByDate).filter(isValidDate).forEach(d=>dates.add(d));
const activeDays = activityDays.filter(x=>x.activeCalories != null && Number.isFinite(Number(x.activeCalories))).length;
const jan14 = nutritionByDate['2026-01-14'];
assert.equal(activityDays.length, 2019, 'valid activity dates; invalid 1969 dates excluded');
assert.equal(activeDays, 1475);
assert.equal(Object.keys(restingByDate).length, 1641);
assert.equal(Object.keys(nutritionByDate).length, 519);
assert.equal(incoming.activity.workouts.length, 615);
assert.equal(jan14.caloriesConsumed, 1675.92);
assert.equal(jan14.proteinGrams, 136.6);
assert.equal(jan14.carbohydrateGrams, 105.0);
assert.equal(jan14.fatGrams, 80.08);
const jan14Activity=activityDays.find(x=>x.date==='2026-01-14');
const deficit=restingByDate['2026-01-14']+Number(jan14Activity.activeCalories)-jan14.caloriesConsumed;
assert.equal(Number(deficit.toFixed(2)),1495.29);
console.log(JSON.stringify({schema:8,validActivityDates:activityDays.length,totalDates:dates.size,activeEnergyDays:activeDays,restingEnergyDays:Object.keys(restingByDate).length,nutritionDays:Object.keys(nutritionByDate).length,workoutsSkipped:incoming.activity.workouts.length,jan14Deficit:Number(deficit.toFixed(2))},null,2));
