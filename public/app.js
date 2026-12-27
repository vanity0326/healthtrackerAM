(function () {
  "use strict";
  const KEY = "daily-health-tracker-v1";
  const app = document.getElementById("view-content");
  const navButtons = Array.from(document.querySelectorAll(".tab"));
  const seed = window.DAILY_TRACKER_HISTORY_SEED || { dailyLogDays: {}, weighIns: {}, importSummary: {} };
  const BASE = { food: 11900, move: 5250, exercise: 4375, steps: 10000 };
  const CURRENT = { food: 11900, move: 5250, exercise: 2000, steps: 5600 };
  const BUILT_IN_MEASUREMENTS = [
    { name: "Neck", unit: "in" }, { name: "Shoulders", unit: "in" },
    { name: "Chest", unit: "in" }, { name: "Band (chest)", unit: "in" },
    { name: "Bicep", unit: "in" }, { name: "Waist", unit: "in" },
    { name: "Hips", unit: "in" }, { name: "Thigh", unit: "in" }, { name: "Calf", unit: "in" }
  ];
  const WEIGHT_METRICS = [
    { label: "Weight", key: "weightLbs", unit: "lb", digits: 2 },
    { label: "Fat Mass %", key: "fatMassPct", unit: "%", digits: 2 },
    { label: "Lean Mass %", key: "leanMassPct", unit: "%", digits: 2 },
    { label: "BMI", key: "bmi", unit: "", digits: 2 },
    { label: "Muscle Mass %", key: "muscleMassPct", unit: "%", digits: 2 }
  ];
  let flash = "";
  let importStatus = "No import attempted in this session.";
  let state;
  let syncStatus = "loading";
  let syncETag = null;
  let lastSharedState = null;
  let syncTimer = null;
  let syncInFlight = false;
  let syncQueued = false;
  let syncErrorDetail = "";
  let appReady = false;
  const SYNC_URL = "/api/data";

  function copy(x) { return JSON.parse(JSON.stringify(x)); }
  function localISO(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function today() { return localISO(new Date()); }
  function dateObj(s) { return new Date(s + "T12:00:00"); }
  function addDays(s, n) { const d = dateObj(s); d.setDate(d.getDate() + n); return localISO(d); }
  function monday(s) {
    const d = dateObj(s);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return localISO(d);
  }
  function nextMonday(s) { return addDays(monday(s), 7); }
  function fmt(s, options) {
    return new Intl.DateTimeFormat("en-US", options || { month: "short", day: "numeric" }).format(dateObj(s));
  }
  function number(v, digits) {
    return Number(v).toLocaleString("en-US", { maximumFractionDigits: digits || 0 });
  }
  function randomId() {
    return window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2);
  }
  function node(tag, cls, text) {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text !== undefined && text !== null) x.textContent = String(text);
    return x;
  }
  function button(text, cls, action) {
    const b = node("button", cls || "secondary-button", text);
    b.type = "button";
    if (action) b.dataset.action = action;
    return b;
  }
  function field(labelText, name, value, opts) {
    opts = opts || {};
    const wrap = node("div", "field");
    const label = node("label", "", labelText);
    label.htmlFor = opts.id || name;
    const input = document.createElement(opts.select ? "select" : "input");
    input.id = opts.id || name;
    input.name = name;
    if (opts.select) {
      opts.options.forEach(function (item) {
        const option = node("option", "", item.label);
        option.value = item.value;
        input.appendChild(option);
      });
      input.value = value == null ? "" : String(value);
    } else {
      input.type = opts.type || "number";
      if (opts.type !== "text" && opts.type !== "time" && opts.type !== "month" && opts.type !== "date") {
        input.min = "0";
        input.step = opts.step || "1";
      }
      if (value !== null && value !== undefined) input.value = String(value);
      if (opts.placeholder) input.placeholder = opts.placeholder;
      if (opts.maxlength) input.maxLength = opts.maxlength;
    }
    wrap.append(label, input);
    return wrap;
  }
  function datePicker(id, value, label) {
    const wrap = node("label", "date-control-wrap");
    wrap.appendChild(node("span", "field-hint", label));
    const input = document.createElement("input");
    input.type = "date";
    input.id = id;
    input.value = value;
    input.className = "date-control";
    wrap.appendChild(input);
    return wrap;
  }
  function monthPicker(id, value, label) {
    const wrap = node("label", "date-control-wrap");
    wrap.appendChild(node("span", "field-hint", label));
    const input = document.createElement("input");
    input.type = "month";
    input.id = id;
    input.value = value;
    input.className = "date-control";
    wrap.appendChild(input);
    return wrap;
  }
  function card(title, subtitle) {
    const c = node("section", "card");
    if (title) c.appendChild(node("h3", "", title));
    if (subtitle) c.appendChild(node("p", "card-intro", subtitle));
    return c;
  }
  function form(id, cls) {
    const f = node("form", cls === undefined ? "card" : cls);
    f.id = id;
    return f;
  }
  function titleBlock(title, subtitle, extra) {
    const wrap = node("div", "page-title");
    const left = node("div");
    left.append(node("h2", "", title), node("p", "", subtitle));
    wrap.appendChild(left);
    if (extra) wrap.appendChild(extra);
    return wrap;
  }
  function messageNode(text, warning) { return node("p", warning ? "message warning" : "message", text); }
  function empty(text) { return node("p", "empty-state", text); }
  function addFlash(container) { if (flash) container.appendChild(messageNode(flash)); }

  function getTargets(date) {
    const start = monday(date);
    const entries = state.settings.targets.slice().sort(function (a, b) { return a.effectiveFrom.localeCompare(b.effectiveFrom); });
    let result = entries[0] || Object.assign({ effectiveFrom: "2026-01-05" }, BASE);
    entries.forEach(function (entry) { if (entry.effectiveFrom <= start) result = entry; });
    return result;
  }
  function guides(date) {
    const t = getTargets(date);
    const out = { foodDaily: t.food / 7, moveDaily: t.move / 7, exerciseDaily: t.exercise / 7, stepsDaily: t.steps };
    const override = state.settings.dailyOverrides[date] || {};
    Object.keys(out).forEach(function (key) { if (Number.isFinite(override[key])) out[key] = override[key]; });
    return out;
  }
  function foodBounds(date) {
    const upper = guides(date).foodDaily;
    return { lower: Math.min(upper, Math.max(1200, upper - 200)), upper: upper };
  }
  function foodStatus(value, date) {
    const range = foodBounds(date);
    if (value < range.lower) return { key: "below", text: "Below range by " + number(range.lower - value) + " calories" };
    if (value > range.upper) return { key: "above", text: "Above range by " + number(value - range.upper) + " calories" };
    return { key: "within", text: "Within range · " + number(range.lower) + "–" + number(range.upper) + " calories" };
  }
  function foodRangeVisual(date, value) {
    const range = foodBounds(date);
    const scaleMax = Math.max(2400, Math.ceil(range.upper * 1.4 / 100) * 100,
      value === null ? 0 : Math.ceil(value * 1.1 / 100) * 100);
    const visual = node("div", "food-range-visual");
    visual.setAttribute("role", "img");
    visual.setAttribute("aria-label", value === null
      ? "Daily food target range " + number(range.lower) + " to " + number(range.upper) + " calories"
      : "Food intake " + number(value) + " calories. " + foodStatus(value, date).text);
    const track = node("div", "food-range-track");
    const band = node("span", "food-range-band");
    band.style.left = (range.lower / scaleMax * 100) + "%";
    band.style.width = ((range.upper - range.lower) / scaleMax * 100) + "%";
    track.appendChild(band);
    if (value !== null) {
      const marker = node("span", "food-range-marker " + foodStatus(value, date).key);
      marker.style.left = Math.min(100, Math.max(0, value / scaleMax * 100)) + "%";
      track.appendChild(marker);
    }
    visual.appendChild(track);
    const axis = node("div", "food-range-axis");
    axis.append(node("span", "", "0"), node("span", "", "Target " + number(range.lower) + "–" + number(range.upper)), node("span", "", number(scaleMax) + "+"));
    visual.appendChild(axis);
    return visual;
  }
  function getMetric(log, metric) {
    if (!log) return null;
    if (metric === "exercise") {
      if (!log.exerciseLogged && !(log.sessions || []).length) return null;
      return (log.sessions || []).reduce(function (sum, session) { return sum + (Number(session.activeCalories) || 0); }, 0);
    }
    if (log[metric] === null || log[metric] === undefined || log[metric] === "") return null;
    const value = Number(log[metric]);
    return Number.isFinite(value) ? value : null;
  }
  function hasEntry(log) {
    return !!log && (getMetric(log, "food") !== null || getMetric(log, "move") !== null ||
      getMetric(log, "steps") !== null || Number(log.waterOz) > 0 || !!String(log.notes || "").trim() || log.exerciseLogged === true ||
      !!(log.sessions && log.sessions.length) || !!log.historicalActivityType || log.restDay === true ||
      log.appleHealthActiveCalories !== null && log.appleHealthActiveCalories !== undefined ||
      log.restingEnergy !== null && log.restingEnergy !== undefined ||
      log.dietaryCalories !== null && log.dietaryCalories !== undefined);
  }
  // A green consistency day means all four core Daily Log metrics were explicitly recorded.
  // Numeric zero is a valid saved value; blank/missing values are not. Exercise zero is
  // represented by the explicit no-workout/exerciseLogged flag.
  function hasAllCoreMetrics(log) {
    return !!log && ["food", "move", "exercise", "steps"].every(function (metric) {
      return getMetric(log, metric) !== null;
    });
  }
  function daysOf(start) { return Array.from({ length: 7 }, function (_, i) { return addDays(start, i); }); }
  function weekData(start) {
    const result = {};
    ["food", "move", "exercise", "steps"].forEach(function (key) {
      const values = daysOf(start).map(function (day) { return getMetric(state.logs[day], key); }).filter(function (v) { return v !== null; });
      result[key] = { sum: values.reduce(function (a, b) { return a + b; }, 0), count: values.length, average: values.length ? values.reduce(function (a, b) { return a + b; }, 0) / values.length : null };
    });
    return result;
  }
  function shortDay(s) { return ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][dateObj(s).getDay()]; }
  function dayStrip(metric, start, selected, compactSteps) {
    const strip = node("div", "day-strip");
    strip.setAttribute("aria-label", metric + " entries by day");
    daysOf(start).forEach(function (day) {
      const value = getMetric(state.logs[day], metric);
      const foodState = metric === "food" && value !== null ? foodStatus(value, day).key : null;
      const cls = "day-cell" + (day === selected ? " selected" : "") +
        (value === null ? " empty" : metric === "food" ? " food-entry food-" + foodState : " recorded");
      const b = button("", cls, "select-date");
      b.dataset.date = day;
      const foodLabel = foodState ? " · " + foodStatus(value, day).text : "";
      b.setAttribute("aria-label", shortDay(day) + ", " + (value === null ? "not logged" : number(value) + (metric === "steps" ? " steps" : " calories" + foodLabel)));
      b.appendChild(node("span", "dow", shortDay(day)));
      let shown = value === null ? "—" : number(value);
      if (compactSteps && value !== null && value >= 10000) shown = (value / 1000).toFixed(0) + "k";
      b.appendChild(node("span", "day-value", shown));
      strip.appendChild(b);
    });
    return strip;
  }
  function dateRange(s) { return fmt(s) + "–" + fmt(addDays(s, 6), { month: "short", day: "numeric" }); }
  function addWeeklyTotal(container, actual, target, label, count) {
    const row = node("div", "weekly-total");
    row.append(node("strong", "", actual), node("span", "", label + " · " + count + " of 7 days with entries"));
    row.appendChild(node("span", "", "Target: " + number(target)));
    container.appendChild(row);
  }
  function makeDateActions(date) {
    const wrap = node("div", "date-row");
    const prev = button("‹", "date-nav", "shift-date");
    const next = button("›", "date-nav", "shift-date");
    prev.dataset.delta = "-1"; next.dataset.delta = "1";
    wrap.append(prev, datePicker("selectedDate", date, "Selected day"), next);
    if (date !== today()) wrap.appendChild(button("Today", "text-button", "jump-today"));
    return wrap;
  }


  function renderHydration() {
    app.appendChild(titleBlock("Hydration", "Track water and other beverages separately from your Daily Log."));
    addFlash(app);
    const fluidDate = state.ui.fluidDate || today();
    const fluidLog = state.logs[fluidDate] || {};
    const waterCard = card("Hydration", "Log water and other beverages for the selected date.");
    const bottle = Number(state.settings.bottleOz) || 16;
    const beverageDefs = [{key:"water",label:"Water",color:"#45B8E8"},{key:"dietSoda",label:"Diet soda",color:"#70432F"},{key:"regularSoda",label:"Regular Coke / soda",color:"#A85B2A"},{key:"tea",label:"Tea",color:"#C99554"},{key:"juice",label:"Juice",color:"#F59A23"},{key:"other",label:"Other beverages",color:"#C5A0E8"}];
    const bev = Object.assign({water:0,dietSoda:0,regularSoda:0,tea:0,juice:0,other:0}, fluidLog.beverages || {});
    if (!fluidLog.beverages && Number(fluidLog.waterOz)>0) bev.water=Number(fluidLog.waterOz);
    const fluidTotal = beverageDefs.reduce((n,x)=>n+(Number(bev[x.key])||0),0);
    const goal = Number(state.settings.fluidGoalOz) || 64;
    const flaskWrap = node("div","flask-wrap");
    const flask = document.createElementNS("http://www.w3.org/2000/svg","svg"); flask.setAttribute("viewBox","0 0 140 220"); flask.setAttribute("class","fluid-flask"); flask.setAttribute("role","img"); flask.setAttribute("aria-label",number(fluidTotal)+" ounces of fluids recorded");
    const defs=document.createElementNS(flask.namespaceURI,"defs"), clip=document.createElementNS(flask.namespaceURI,"clipPath"); clip.setAttribute("id","fluidFlaskClip"); const clipRect=document.createElementNS(flask.namespaceURI,"rect"); clipRect.setAttribute("x","36");clipRect.setAttribute("y","49");clipRect.setAttribute("width","68");clipRect.setAttribute("height","150");clipRect.setAttribute("rx","18");clip.appendChild(clipRect);defs.appendChild(clip);flask.appendChild(defs);
    const cap=document.createElementNS(flask.namespaceURI,"rect");cap.setAttribute("x","52");cap.setAttribute("y","20");cap.setAttribute("width","36");cap.setAttribute("height","17");cap.setAttribute("rx","4");cap.setAttribute("fill","#91A8B8");flask.appendChild(cap);
    const neck=document.createElementNS(flask.namespaceURI,"rect");neck.setAttribute("x","47");neck.setAttribute("y","34");neck.setAttribute("width","46");neck.setAttribute("height","15");neck.setAttribute("rx","5");neck.setAttribute("fill","#91A8B8");flask.appendChild(neck);
    const layers=document.createElementNS(flask.namespaceURI,"g");layers.setAttribute("clip-path","url(#fluidFlaskClip)");let bottom=199;
    beverageDefs.forEach(def=>{const amount=Number(bev[def.key])||0;if(amount<=0)return;const h=Math.min(150,amount/Math.max(goal,fluidTotal,1)*150);const r=document.createElementNS(flask.namespaceURI,"rect");r.setAttribute("x","36");r.setAttribute("y",String(bottom-h));r.setAttribute("width","68");r.setAttribute("height",String(h+1));r.setAttribute("fill",def.color);layers.appendChild(r);bottom-=h;});flask.appendChild(layers);
    const outline=document.createElementNS(flask.namespaceURI,"rect");outline.setAttribute("x","36");outline.setAttribute("y","47");outline.setAttribute("width","68");outline.setAttribute("height","154");outline.setAttribute("rx","20");outline.setAttribute("fill","none");outline.setAttribute("stroke","#668DA5");outline.setAttribute("stroke-width","4");flask.appendChild(outline);
    flaskWrap.append(flask); const fluidStats=node("div","fluid-stats");fluidStats.append(node("div","fluid-total",number(fluidTotal)+" oz"),node("div","hint",number(Math.round(fluidTotal/goal*100))+"% of "+number(goal)+" oz daily reference"));
    const breakdown=node("div","fluid-breakdown");beverageDefs.forEach(def=>{const line=node("div","fluid-key");const swatch=node("span","fluid-swatch");swatch.style.background=def.color;line.append(swatch,node("span","",def.label),node("strong","",number(bev[def.key])+" oz"));breakdown.appendChild(line);});fluidStats.appendChild(breakdown);flaskWrap.appendChild(fluidStats);waterCard.appendChild(flaskWrap);
    const fluidDateRow=node("div","date-row");
    fluidDateRow.append(node("strong","","Fluid date"),datePicker("fluidDate",fluidDate,"Fluid date"));
    if (fluidDate !== today()) fluidDateRow.appendChild(button("Today","text-button","jump-fluid-today"));
    waterCard.appendChild(fluidDateRow);
    const waterForm=form("waterForm","");const waterDate=document.createElement("input");waterDate.type="hidden";waterDate.name="date";waterDate.value=fluidDate;waterForm.appendChild(waterDate);
    const waterGrid=node("div","form-grid");waterGrid.append(field("Beverage","beverageType","water",{select:true,options:beverageDefs.map(x=>({label:x.label,value:x.key}))}));waterGrid.append(field("Amount (oz)","waterAdd","",{placeholder:"e.g. 8"}));waterForm.appendChild(waterGrid);
    const waterButtons=node("div","button-row");const addWater=button("Add amount","primary-button");addWater.type="submit";const addBottle=button("Add bottle","secondary-button","add-water-bottle");addBottle.dataset.date=fluidDate;const clearFluids=button("Clear total","text-button","clear-water");clearFluids.dataset.date=fluidDate;waterButtons.append(addWater,addBottle,clearFluids);waterForm.appendChild(waterButtons);waterCard.appendChild(waterForm);
    waterCard.appendChild(node("p","hint","Add bottle records your configured bottle size for the selected beverage. Clear total removes all beverage entries for this date."));app.appendChild(waterCard);


  }
  function renderToday() {
    const date = state.ui.selectedDate;
    const weekStart = monday(date);
    const target = getTargets(date);
    const log = state.logs[date] || {};
    const totals = weekData(weekStart);
    const foodValue = log.dietaryCalories != null ? Number(log.dietaryCalories) : getMetric(log, "food");
    app.appendChild(titleBlock("Daily Log", fmt(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" }), makeDateActions(date)));
    addFlash(app);
    const status = node("div", "log-status");
    status.append(node("span", "positive-note", hasEntry(log) ? "This date is logged. You can add more later." : "A partial entry is enough to get started."));
    status.append(node("span", "tag", hasEntry(log) ? "Saved" : "Not logged yet"));
    app.appendChild(status);

    const foodRange = foodBounds(date);
    const foodCard = card("Food", "Daily range · weekly goal " + number(target.food) + " calories");
    const head = node("div", "card-head");
    const headLeft = node("div");
    headLeft.appendChild(node("p", "card-intro", foodValue === null ? "No food total entered yet." : number(foodValue) + " calories logged for this date"));
    head.append(headLeft, node("span", "tag", "Target " + number(foodRange.lower) + "–" + number(foodRange.upper)));
    foodCard.appendChild(head);
    foodCard.appendChild(foodRangeVisual(date, foodValue));
    if (foodValue !== null) {
      const detail = node("div", "food-values");
      detail.append(node("span", "", number(foodValue) + " logged"), node("strong", "food-range-status " + foodStatus(foodValue, date).key, foodStatus(foodValue, date).text));
      foodCard.appendChild(detail);
    } else foodCard.appendChild(empty("Log a total to see whether it falls below, within, or above your range."));
    addWeeklyTotal(foodCard, totals.food.count ? number(totals.food.sum) + " cal" : "No totals yet", target.food, "This week", totals.food.count);
    foodCard.appendChild(dayStrip("food", weekStart, date, false));
    app.appendChild(foodCard);

    const dailyForm = form("dailyForm");
    dailyForm.append(node("h3", "", "Entries for this date"), node("p", "card-intro", "Save what you have now and update it later."));
    const hiddenDate = document.createElement("input"); hiddenDate.type = "hidden"; hiddenDate.name = "date"; hiddenDate.value = date;
    dailyForm.appendChild(hiddenDate);
    const inputGrid = node("div", "form-grid");
    inputGrid.append(field("Food total (calories)", "food", log.dietaryCalories != null ? log.dietaryCalories : log.food, { placeholder: "Enter daily total from Lose It! if not imported" }));
    dailyForm.appendChild(inputGrid);
    const energyInfo=node("div","energy-source-summary");
    const activeValue=log.appleHealthActiveCalories;
    energyInfo.append(node("strong","",activeValue==null?"Apple Health active energy not imported":number(activeValue)+" active calories"),node("p","hint",activeValue==null?"Import your Apple Health JSON under More to bring in all-day active energy.":"Imported from Apple Health. Workout details remain in Total Training Tracker."));
    dailyForm.appendChild(energyInfo);
    const saveDaily = button("Save daily entries", "primary-button"); saveDaily.type = "submit";
    dailyForm.appendChild(saveDaily);
    const dailySaveStatus = node("p", "daily-save-status", state.ui.dailySaveAt ? "Saved successfully on this device · " + new Date(state.ui.dailySaveAt).toLocaleString() : "Not saved yet");
    dailySaveStatus.id = "dailySaveStatus";
    dailyForm.appendChild(dailySaveStatus); app.appendChild(dailyForm);

    const notesCard = card("Daily notes & recovery", "Optional observations: energy, sleep, soreness, Pilates, water retention, or a planned rest day.");
    const notesForm = form("notesForm", "");
    const notesDate = document.createElement("input"); notesDate.type = "hidden"; notesDate.name = "date"; notesDate.value = date;
    notesForm.appendChild(notesDate);
    const notes = document.createElement("textarea"); notes.name = "notes"; notes.rows = 3; notes.maxLength = 2000; notes.placeholder = "A few notes about today…"; notes.value = log.notes || ""; notes.className = "notes-input";
    notesForm.appendChild(notes);
    const recovery = node("label", "form-check"); const rest = document.createElement("input"); rest.type = "checkbox"; rest.name = "restDay"; rest.checked = !!log.restDay;
    recovery.append(rest, node("span", "", "Intentional recovery / rest day")); notesForm.appendChild(recovery);
    const saveNotes = button("Save notes", "secondary-button"); saveNotes.type = "submit"; notesForm.appendChild(saveNotes);
    notesCard.appendChild(notesForm); app.appendChild(notesCard);

    const pointsCard = card("Logging reward", "One point for your first saved daily entry each calendar day, even when you log yesterday. Missed days never erase points.");
    pointsCard.appendChild(node("div", "big-value", String(state.settings.logPoints.length) + " points"));
    app.appendChild(pointsCard);
  }

  function reviewMetric(container, title, metric, target, unit, weekStart) {
    const data = weekData(weekStart)[metric];
    const actual = metric === "steps" ? data.average : data.sum;
    const end = addDays(weekStart, 6);
    let detail = data.count ? (end < today() ? data.count + " of 7 days recorded" : data.count + " days recorded so far") + (metric === "steps" ? " · mean of recorded days" : "") : "No entries; blank days are not zero.";
    if (metric === "food" && data.count) {
      const inRange = daysOf(weekStart).filter(function (day) {
        const value = getMetric(state.logs[day], "food");
        return value !== null && value >= foodBounds(day).lower && value <= foodBounds(day).upper;
      }).length;
      detail += " · avg " + number(data.average) + " cal/day · " + inRange + " of " + data.count + " logged in range";
    }
    const wrap = node("div", "target-row");
    const left = node("div");
    left.append(node("strong", "", title), node("div", "target-label", detail));
    const actualText = actual === null ? "—" : number(actual) + (metric === "steps" ? " steps/day" : " " + unit);
    wrap.append(left, node("span", "target-number", actualText), node("span", "target-label", "Target " + number(target) + (metric === "steps" ? " avg/day" : " " + unit)));
    container.appendChild(wrap);
  }
  function lastMondayWeights(weekStart) {
    const end = addDays(weekStart, 6);
    const dates = Object.keys(state.weighIns).filter(function (d) { return d <= end && Number.isFinite(state.weighIns[d].weightLbs); }).sort();
    if (!dates.length) return [];
    const latest = dates[dates.length - 1];
    const from = addDays(latest, -28);
    return dates.filter(function (d) { return d >= from; });
  }
  function dailyEnergy(date) {
    const log = state.logs[date] || {};
    const intake = log.dietaryCalories != null ? Number(log.dietaryCalories) : (log.food != null ? Number(log.food) : null);
    const resting = log.restingEnergy != null ? Number(log.restingEnergy) : null;
    const active = log.appleHealthActiveCalories != null ? Number(log.appleHealthActiveCalories) : (log.move != null ? Number(log.move) : null);
    if (![intake, resting, active].every(v => v !== null && Number.isFinite(v))) return null;
    return { intake, resting, active, burned: resting + active, deficit: resting + active - intake };
  }
  function renderDeficitCalendar(start) {
    const cardBox = card("Calorie balance", "Daily intake compared with resting and active energy. Missing source data stays blank—not zero.");
    const days = daysOf(start);
    let weekly = 0, count = 0;
    const grid = node("div", "deficit-calendar");
    days.forEach(date => {
      const e = dailyEnergy(date);
      if (e) { weekly += e.deficit; count += 1; }
      const dailyGoal = (Number(state.settings.weightLossGoalPerWeek) || 2) * 500;
      const cell = button("", "deficit-day " + (!e ? "no-data" : e.deficit >= dailyGoal ? "goal-met" : "has-data"), "show-energy-day");
      cell.dataset.date = date;
      cell.setAttribute("aria-label", fmt(date,{weekday:"long",month:"long",day:"numeric"}) + (e ? ", calorie balance " + number(e.deficit) + " calories" : ", calorie balance unavailable"));
      cell.appendChild(node("span", "heart", !e ? "♡" : e.deficit > 0 ? "♥" : "♡"));
      cell.appendChild(node("span", "dow", shortDay(date)));
      cell.appendChild(node("strong", "deficit-value", e ? (e.deficit > 0 ? "−" : "+") + number(Math.abs(e.deficit)) : "—"));
      grid.appendChild(cell);
    });
    cardBox.appendChild(grid);
    const total = node("div", "deficit-week-total");
    total.append(node("span", "", "Weekly accumulated calorie deficit"), node("strong", "", count ? number(weekly) + " cal · " + count + "/7 days" : "Not available yet"));
    cardBox.appendChild(total);
    cardBox.appendChild(node("p", "hint", "Red filled heart: daily deficit goal achieved. Outlined heart: data recorded but daily goal not achieved. Gray heart: missing data. Tap a day for the breakdown."));
    app.appendChild(cardBox);
  }
  function renderEnergyDay(date) {
    const e = dailyEnergy(date);
    const box = card("Calorie balance · " + fmt(date,{weekday:"long",month:"long",day:"numeric",year:"numeric"}), "Daily energy breakdown");
    if (!e) box.appendChild(messageNode("A complete calculation needs food calories, resting energy, and active energy for this date. No missing value is treated as zero.", true));
    else {
      [["Food consumed",e.intake],["Resting energy",e.resting],["Active energy",e.active],["Total energy burned",e.burned],[e.deficit >= 0 ? "Calorie deficit" : "Calorie surplus",Math.abs(e.deficit)]].forEach(([label,value])=>{
        const row=node("div","list-row");row.append(node("span","",label),node("strong","",number(value)+" cal"));box.appendChild(row);
      });
    }
    const close=button("Close breakdown","text-button","close-energy-day");box.appendChild(close);app.appendChild(box);
  }
  async function importAppleHealth(file) {
    importStatus = "Selected " + (file && file.name || "JSON file") + " · reading file…"; render();
    try {
      if (!file || !/\.json$/i.test(file.name || "")) throw new Error("Choose the .json export created by the Apple Health Extractor.");
      if (file.size > 250 * 1024 * 1024) throw new Error("This JSON file is larger than the 250 MB supported limit.");
      const raw = await file.text();
      importStatus = "File read (" + number(file.size / 1024 / 1024, 1) + " MB) · validating JSON…"; render();
      if (!raw || !raw.trim()) throw new Error("The selected JSON file is empty.");
      let incoming;
      try { incoming = JSON.parse(raw); }
      catch (err) { throw new Error("The file could not be parsed as JSON. " + (err && err.message ? err.message : "Check the export and try again.")); }
      if (!incoming || ![5, 6, 8].includes(Number(incoming.schemaVersion))) {
        throw new Error("Unsupported Apple Health Extractor JSON schema. Expected version 5, 6, or 8; found " + (incoming && incoming.schemaVersion != null ? incoming.schemaVersion : "unknown") + ".");
      }
      // Schema 6 has combined daily rows at root.daily, with activity and nutrition
      // nested on each row. It also retains activity.daily and nutrition.daily maps.
      const rootDaily = Array.isArray(incoming.daily) ? incoming.daily : [];
      const activityDays = rootDaily.length
        ? rootDaily.map(x => x && x.activity ? Object.assign({ date: x.date }, x.activity) : x)
        : (incoming.activity && Array.isArray(incoming.activity.daily) ? incoming.activity.daily : []);
      if (!activityDays.length) throw new Error("No daily activity records were found in this Apple Health JSON.");
      const nutritionByDate = {};
      const nutritionDaily = incoming.nutrition && incoming.nutrition.daily;
      if (Array.isArray(nutritionDaily)) {
        nutritionDaily.forEach(x => { if (x && x.date) nutritionByDate[x.date] = x; });
      } else if (nutritionDaily && typeof nutritionDaily === "object") {
        Object.assign(nutritionByDate, nutritionDaily);
      }
      rootDaily.forEach(x => { if (x && x.date && x.nutrition) nutritionByDate[x.date] = x.nutrition; });

      // Schema 6 daily activity rows already contain restingEnergyKcalBySource.
      // Prefer that daily summary; only aggregate raw resting-energy samples for
      // dates where the daily summary is absent, so the same energy is never counted twice.
      const restingByDate = {};
      activityDays.forEach(day => {
        const bySource = day && day.restingEnergyKcalBySource;
        if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day.date || "") || !bySource || typeof bySource !== "object") return;
        const values = Object.values(bySource).map(Number).filter(Number.isFinite);
        if (values.length) restingByDate[day.date] = values.reduce((sum, value) => sum + value, 0);
      });
      const restingRecords = incoming.activity && Array.isArray(incoming.activity.restingEnergyRecords) ? incoming.activity.restingEnergyRecords : [];
      for (let i = 0; i < restingRecords.length; i++) {
        const r = restingRecords[i];
        if (r && /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") && r.value != null && restingByDate[r.date] == null) {
          const v = Number(r.value);
          if (Number.isFinite(v)) restingByDate[r.date] = (restingByDate[r.date] || 0) + v;
        }
        if (i && i % 25000 === 0) {
          importStatus = "Validating resting-energy records… " + number(i) + " of " + number(restingRecords.length);
          render(); await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      const isValidDate = value => { if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "") || Number(value.slice(0,4)) < 2000) return false; const d = new Date(value + "T00:00:00Z"); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0,10) === value; };
      const valid = activityDays.filter(x => x && isValidDate(x.date));
      if (!valid.length) throw new Error("No valid dated daily activity records were found in this file.");
      const dates = new Set(valid.map(x => x.date));
      Object.keys(nutritionByDate).forEach(d => { if (isValidDate(d)) dates.add(d); });
      Object.keys(restingByDate).forEach(d => { if (isValidDate(d)) dates.add(d); });
      const allDates = Array.from(dates).sort();
      if (!window.confirm("Import Apple Health data for " + allDates.length + " dates? Existing manual entries will be preserved. Individual workouts will not be imported.")) { importStatus = "JSON loaded and validated · import cancelled before records were changed."; render(); return; }
      importStatus = "JSON validated · importing " + allDates.length + " dates…"; render();
      let added=0, updated=0, restingDays=0, nutritionDays=0, activeEnergyDays=0;
      // A prior Apple Health import owns these dedicated fields. On subsequent
      // imports, refresh them from the new file (e.g. corrected extractor output),
      // while leaving manually entered Daily Log fields untouched.
      const refreshPreviouslyImported = !!(state.settings && state.settings.appleHealthImport);
      const activityByDate = {};
      valid.forEach(day => { activityByDate[day.date] = day; });
      for (let i = 0; i < allDates.length; i++) {
        const date = allDates[i];
        const existing = state.logs[date];
        const log = existing || {sessions:[]};
        let changed = false;
        const activity = activityByDate[date] || {};
        if (activity.activeCalories != null && Number.isFinite(Number(activity.activeCalories))) {
          activeEnergyDays++;
          const value = Number(activity.activeCalories);
          if (log.appleHealthActiveCalories == null || (refreshPreviouslyImported && log.appleHealthActiveCalories !== value)) { log.appleHealthActiveCalories=value; changed=true; }
        }
        const resting = restingByDate[date];
        if (resting != null && Number.isFinite(Number(resting))) {
          restingDays++;
          const value = Number(resting);
          if (log.restingEnergy == null || (refreshPreviouslyImported && log.restingEnergy !== value)) { log.restingEnergy=value; changed=true; }
        }
        const nutrition = nutritionByDate[date] || {};
        const intake = nutrition.caloriesConsumed ?? nutrition.dietaryCalories ?? nutrition.totalCaloriesConsumed ?? nutrition.calories;
        if (intake != null && Number.isFinite(Number(intake))) {
          nutritionDays++;
          const value = Number(intake);
          if (log.dietaryCalories == null || (refreshPreviouslyImported && log.dietaryCalories !== value)) { log.dietaryCalories=value; changed=true; }
        }
        const protein = nutrition.proteinGrams ?? nutrition.protein;
        const carbs = nutrition.carbohydrateGrams ?? nutrition.carbsGrams ?? nutrition.carbs;
        const fat = nutrition.fatGrams ?? nutrition.fat;
        const importedNutrition = log.appleHealthImportedNutrition && typeof log.appleHealthImportedNutrition === "object"
          ? log.appleHealthImportedNutrition : {};
        [["proteinGrams",protein],["carbsGrams",carbs],["fatGrams",fat]].forEach(([key,val]) => {
          if (val == null || !Number.isFinite(Number(val))) return;
          const value = Number(val);
          // Only refresh fields previously marked as Apple Health-owned. Existing
          // unmarked values may be manual entries, so fill them only when empty.
          if (log[key] == null || (Object.prototype.hasOwnProperty.call(importedNutrition, key) && log[key] === importedNutrition[key])) {
            if (log[key] !== value) { log[key] = value; changed = true; }
            if (importedNutrition[key] !== value) { importedNutrition[key] = value; changed = true; }
          }
        });
        if (Object.keys(importedNutrition).length) log.appleHealthImportedNutrition = importedNutrition;
        if (changed) { state.logs[date]=log; if (existing) updated++; else added++; }
        else if (!existing) { state.logs[date]=log; added++; }
        if (i && i % 250 === 0) {
          importStatus = "Importing records… " + number(i) + " of " + number(allDates.length) + " dates";
          render(); await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      state.settings.appleHealthImport = {
        schemaVersion: incoming.schemaVersion, generatedAt: incoming.generatedAt||null,
        sourceFile: incoming.sourceFile||null, importedAt:new Date().toISOString(),
        dailyRecords:allDates.length, activeEnergyDays, restingEnergyDays:restingDays, nutritionDays,
        workoutsSkipped: incoming.activity && Array.isArray(incoming.activity.workouts) ? incoming.activity.workouts.length : (Array.isArray(incoming.workouts)?incoming.workouts.length:0)
      };
      save(); importStatus = "Import complete · " + allDates.length + " dates reviewed; " + activeEnergyDays + " active-energy days; " + restingDays + " resting-energy days; " + nutritionDays + " nutrition days."; render();
      notify("Apple Health import complete: "+allDates.length+" dates reviewed; "+activeEnergyDays+" active-energy days, "+restingDays+" resting-energy days, and "+nutritionDays+" nutrition days. Existing manual entries were preserved; workouts were skipped.");
    } catch(err) {
      importStatus = "Import failed · " + (err && err.message ? err.message : "Unknown error");
      render(); notify(importStatus);
    }
  }

  function renderReview() {
    const start = state.ui.reviewWeek || monday(today());
    const targets = getTargets(start);
    const right = node("div", "date-row review-controls");
    const prev = button("‹", "date-nav", "shift-week"); prev.dataset.delta = "-1";
    const next = button("›", "date-nav", "shift-week"); next.dataset.delta = "1";
    right.append(prev, node("span", "tag", dateRange(start)), next);
    right.appendChild(datePicker("reviewDate", start, "Jump to week"));
    const period = field("Review period", "reviewPeriod", state.ui.reviewPeriod || "week", { select: true, options: [{label:"Calendar week",value:"week"},{label:"Last 7 days",value:"7"},{label:"Last 30 days",value:"30"},{label:"This month",value:"month"}] });
    right.appendChild(period);
    app.appendChild(titleBlock("Progress review", "Review activity, consistency, water, and body changes without treating missing entries as zero.", right));
    addFlash(app);
    renderDeficitCalendar(start);
    if (state.ui.energyDay) renderEnergyDay(state.ui.energyDay);
    const rangeStart = (state.ui.reviewPeriod === "7" || state.ui.reviewPeriod === "30") ? addDays(today(), -(Number(state.ui.reviewPeriod)-1)) : (state.ui.reviewPeriod === "month" ? today().slice(0,7)+"-01" : start);
    const rangeEnd = state.ui.reviewPeriod === "week" || !state.ui.reviewPeriod ? addDays(start,6) : today();
    const dates = []; for (let d=rangeStart; d<=rangeEnd; d=addDays(d,1)) dates.push(d);

    const trend = card("Four-week weight trend", "Monday readings from your Withings scale.");
    trend.appendChild(node("div", "tag", "Goal: lose " + number(state.settings.weightLossGoalPerWeek, 1) + " lb/week"));
    const points = lastMondayWeights(start);
    if (!points.length) trend.appendChild(empty("Your Monday readings will build the trend here."));
    else if (points.length < 5) {
      trend.appendChild(node("p", "hint", points.length + " Monday reading" + (points.length === 1 ? "" : "s") + " in the current window. Five readings span four weeks."));
      points.forEach(function (day) {
        const row = node("div", "weight-trend-row");
        const previous = points[points.indexOf(day) - 1];
        const currentWeight = Number(state.weighIns[day].weightLbs);
        const previousWeight = previous ? Number(state.weighIns[previous].weightLbs) : null;
        const arrow = previousWeight == null || currentWeight === previousWeight ? "→" : currentWeight < previousWeight ? "↓" : "↑";
        const arrowClass = previousWeight == null || currentWeight === previousWeight ? "neutral" : currentWeight < previousWeight ? "down" : "up";
        row.append(node("span", "weight-trend-date", fmt(day, { month: "short", day: "numeric" })), node("strong", "weight-trend-value", number(currentWeight, 2) + " lb"), node("span", "weight-trend-arrow " + arrowClass, arrow));
        trend.appendChild(row);
      });
    } else {
      const first = state.weighIns[points[0]].weightLbs;
      const last = state.weighIns[points[points.length - 1]].weightLbs;
      const delta = last - first;
      const rate = delta / 4;
      const sign = delta > 0 ? "+" : "";
      const rateSign = rate > 0 ? "+" : "";
      trend.appendChild(node("div", "trend-summary", sign + number(delta, 1) + " lb over four weeks · " + rateSign + number(rate, 1) + " lb/week"));
      const values = node("div", "trend-values");
      points.forEach(function (day) {
        const chip = node("span", "", fmt(day, { month: "short", day: "numeric" }));
        chip.appendChild(node("strong", "", number(state.weighIns[day].weightLbs, 2) + " lb"));
        values.appendChild(chip);
      });
      trend.appendChild(values);
      trend.appendChild(node("p", "hint", "Compare with your 2 lb/week aim. Review your logs and decide whether to adjust targets; nothing changes automatically."));
    }
    app.appendChild(trend);
    const logs = dates.map(d=>state.logs[d] || {});
    const waterAmount = l => l.beverages ? Object.values(l.beverages).reduce((n,v)=>n+(Number(v)||0),0) : (Number(l.waterOz)||0);
    const waterDays = logs.filter(l=>waterAmount(l)>0).length;
    const waterTotal = logs.reduce((n,l)=>n+waterAmount(l),0);
    const dash = card("Hydration summary", fmt(rangeStart,{month:"short",day:"numeric"})+" – "+fmt(rangeEnd,{month:"short",day:"numeric",year:"numeric"}));
    const grid = node("div","metrics-grid");
    [["Total fluids",number(waterTotal)+" oz"],["Average per recorded day",waterDays?number(waterTotal/waterDays,1)+" oz":"—"],["Days with fluids",waterDays+" / "+dates.length]].forEach(([k,v])=>{const m=node("div","metric-card");m.append(node("span","metric-name",k),node("span","metric-number",v));grid.appendChild(m);});
    dash.appendChild(grid); app.appendChild(dash);
    const notesHistory=card("Notes history", "Your saved daily observations, newest first.");
    const noteDays=Object.keys(state.logs).filter(d=>String(state.logs[d].notes||"").trim()).sort().reverse();
    if(!noteDays.length) notesHistory.appendChild(empty("No saved notes yet."));
    noteDays.slice(0,30).forEach(d=>{const row=node("div","note-history-row");row.append(node("strong","",fmt(d,{weekday:"short",month:"short",day:"numeric",year:"numeric"})),node("p","",state.logs[d].notes));const edit=button("Open day","text-button","edit-date");edit.dataset.date=d;row.appendChild(edit);notesHistory.appendChild(row);});
    app.appendChild(notesHistory);
    const milestones=card("Personal milestones", "Highlights from your recorded history. These are observations, not targets or rewards.");
    const allSessions=Object.values(state.logs).flatMap(l=>l.sessions||[]);
    const longest=Math.max(0,...allSessions.map(x=>Number(x.minutes)||0));
    const bestCalories=Math.max(0,...Object.values(state.logs).map(l=>(l.sessions||[]).reduce((a,x)=>a+(Number(x.activeCalories)||0),0)));
    milestones.append(node("div","list-row","Longest recorded workout: "+number(longest)+" minutes"),node("div","list-row","Highest single-day workout Active Calories: "+number(bestCalories)));
    app.appendChild(milestones);
    const nextCard = card("Adjusting targets", "Weekly changes start the following Monday. You stay in control of adjustments.");
    nextCard.appendChild(button("Review targets and reminders", "secondary-button", "go-settings"));
    app.appendChild(nextCard);
  }

  function pct(v) { return v == null ? "—" : number(v, 2) + "%"; }
  function renderWeight() {
    const selected = state.ui.weightDate || monday(today());
    const record = state.weighIns[selected] || {};
    app.appendChild(titleBlock("Monday weigh-in", "Enter the Withings scale reading for a Monday.", datePicker("weightDate", selected, "Weigh-in date")));
    addFlash(app);
    const f = form("weightForm");
    f.append(node("h3", "", "Withings reading"), node("p", "card-intro", "Record what the scale shows and leave unavailable fields blank."));
    if (dateObj(selected).getDay() !== 1) f.appendChild(messageNode("Choose a Monday for the weekly weigh-in.", true));
    const grid = node("div", "form-grid");
    [["Weight (lb)", "weightLbs"], ["Fat mass (%)", "fatMassPct"], ["Lean mass (%)", "leanMassPct"], ["BMI", "bmi"], ["Muscle mass (%)", "muscleMassPct"]].forEach(function (pair) {
      grid.appendChild(field(pair[0], pair[1], record[pair[1]], { step: "0.01", placeholder: "Optional" }));
    });
    f.appendChild(grid);
    const hidden = document.createElement("input"); hidden.type = "hidden"; hidden.name = "date"; hidden.value = selected;
    const saveWeight = button("Save Monday reading", "primary-button"); saveWeight.type = "submit";
    f.append(hidden, saveWeight); app.appendChild(f);
    const month = state.ui.measurementMonth || monthString(today());
    const types = registeredMeasurementTypes();
    const extraMeasurements = node("div", "date-row");
    extraMeasurements.appendChild(monthPicker("measurementMonth", month, "Month to log"));
    app.appendChild(titleBlock("Monthly measurements", "Log these once a month. Add any other measurement and unit whenever you want.", extraMeasurements));
    const controls = node("div", "button-row");
    controls.appendChild(button("＋ Add measurement type", "secondary-button", "open-measurement-type"));
    app.appendChild(controls);
    if (state.ui.measurementTypeFormOpen) app.appendChild(renderMeasurementTypeForm());
    if (state.ui.measurementFormOpen) app.appendChild(renderMeasurementEntryForm(month, types));
    const measurementList = node("div", "measurement-cards");
    types.forEach(function (type) {
      const reading = state.measurements.find(function (item) {
        return item.month === month && item.name.toLowerCase() === type.name.toLowerCase();
      });
      const c = card(type.name, "Monthly measurement · " + type.unit);
      const summary = node("div", "measurement-current");
      summary.appendChild(node("strong", "", reading ? number(reading.value, 1) + " " + (reading.unit || type.unit) : "No reading yet"));
      summary.appendChild(node("span", "", monthLabel(month)));
      c.appendChild(summary);
      const action = node("div", "button-row");
      const log = button((reading ? "Update " : "Log ") + monthLabel(month), "secondary-button", "log-measurement");
      log.dataset.name = type.name;
      action.appendChild(log);
      c.appendChild(action);
      measurementList.appendChild(c);
    });
    app.appendChild(measurementList);
    const history = card("Recent weigh-ins", "Imported scale history; unavailable values remain blank.");
    const dates = Object.keys(state.weighIns).filter(function (day) { return Number.isFinite(state.weighIns[day].weightLbs); }).sort().reverse().slice(0, 8);
    if (!dates.length) history.appendChild(empty("No weigh-ins recorded."));
    dates.forEach(function (day) {
      const r = node("div", "list-row");
      const h = node("div", "list-row-head");
      h.append(node("strong", "", fmt(day, { month: "long", day: "numeric", year: "numeric" })), node("span", "small-value", number(state.weighIns[day].weightLbs, 2) + " lb"));
      const v = state.weighIns[day];
      r.append(h, node("p", "hint", "Fat " + pct(v.fatMassPct) + " · Lean " + pct(v.leanMassPct) + " · BMI " + (v.bmi == null ? "—" : number(v.bmi, 2)) + " · Muscle " + pct(v.muscleMassPct)));
      history.appendChild(r);
    });
    app.appendChild(history);
  }

  function monthString(s) { return s.slice(0, 7); }
  function shiftMonth(month, delta) {
    const parts = month.split("-").map(Number);
    const d = new Date(parts[0], parts[1] - 1 + delta, 1, 12);
    return localISO(d).slice(0, 7);
  }
  function monthLabel(month) {
    const p = month.split("-").map(Number);
    return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date(p[0], p[1] - 1, 1, 12));
  }
  function registeredMeasurementTypes() {
    const types = new Map();
    BUILT_IN_MEASUREMENTS.forEach(function (type) { types.set(type.name.toLowerCase(), type); });
    (state.settings.measurementTypes || []).forEach(function (type) {
      if (type && type.name) types.set(type.name.toLowerCase(), { name: type.name, unit: type.unit || "in" });
    });
    state.measurements.forEach(function (item) {
      if (item && item.name && !types.has(item.name.toLowerCase())) types.set(item.name.toLowerCase(), { name: item.name, unit: item.unit || "in" });
    });
    return Array.from(types.values()).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  function measurementTrend(container, type) {
    const records = state.measurements.filter(function (item) {
      return item.name.toLowerCase() === type.name.toLowerCase() && item.month <= monthString(today());
    }).sort(function (a, b) { return a.month.localeCompare(b.month); }).slice(-6);
    if (!records.length) {
      container.appendChild(empty("No entries yet. Your first monthly reading will start the trend."));
      return;
    }
    const latest = records[records.length - 1];
    const previous = records.length > 1 ? records[records.length - 2] : null;
    const summary = node("div", "measurement-current");
    summary.appendChild(node("strong", "", number(latest.value, 1) + " " + (latest.unit || type.unit)));
    summary.appendChild(node("span", "", monthLabel(latest.month)));
    container.appendChild(summary);
    if (previous) {
      const delta = latest.value - previous.value;
      const prefix = delta > 0 ? "+" : "";
      container.appendChild(node("p", "measurement-change", prefix + number(delta, 1) + " " + (latest.unit || type.unit) + " since " + monthLabel(previous.month)));
      const svgNS = "http://www.w3.org/2000/svg";
      const chart = document.createElementNS(svgNS, "svg");
      chart.setAttribute("viewBox", "0 0 300 56");
      chart.setAttribute("role", "img");
      chart.setAttribute("aria-label", type.name + " monthly trend in " + (latest.unit || type.unit));
      const title = document.createElementNS(svgNS, "title");
      title.textContent = type.name + " monthly measurements";
      chart.appendChild(title);
      const values = records.map(function (item) { return item.value; });
      const low = Math.min.apply(null, values), high = Math.max.apply(null, values);
      const span = high - low || 1;
      const coords = records.map(function (item, index) {
        return { x: 8 + index * (284 / Math.max(1, records.length - 1)), y: 43 - ((item.value - low) / span) * 32, item: item };
      });
      const baseline = document.createElementNS(svgNS, "path");
      baseline.setAttribute("class", "measurement-baseline");
      baseline.setAttribute("d", "M4 47H296");
      chart.appendChild(baseline);
      const line = document.createElementNS(svgNS, "path");
      line.setAttribute("class", "measurement-line");
      line.setAttribute("d", coords.map(function (point, index) { return (index ? "L" : "M") + point.x.toFixed(1) + " " + point.y.toFixed(1); }).join(" "));
      chart.appendChild(line);
      coords.forEach(function (point, index) {
        const dot = document.createElementNS(svgNS, "circle");
        dot.setAttribute("cx", point.x.toFixed(1)); dot.setAttribute("cy", point.y.toFixed(1));
        dot.setAttribute("r", index === coords.length - 1 ? "4" : "3");
        chart.appendChild(dot);
      });
      container.appendChild(chart);
      const labels = node("div", "measurement-months");
      labels.style.gridTemplateColumns = "repeat(" + records.length + ", minmax(0, 1fr))";
      records.forEach(function (item) { labels.appendChild(node("span", "", monthLabel(item.month).split(" ")[0])); });
      container.appendChild(labels);
    } else {
      container.appendChild(node("p", "hint", "One reading recorded · add another month to see a trend."));
    }
  }
  function latestWeightRecords(metric) {
    return Object.keys(state.weighIns).filter(function (day) {
      return day <= today() && Number.isFinite(state.weighIns[day][metric.key]);
    }).sort().slice(-6).map(function (day) { return { day: day, value: state.weighIns[day][metric.key] }; });
  }
  function monthlyWeightRecords() {
    const firstByMonth = {};
    Object.keys(state.weighIns).filter(function (day) {
      return day <= today() && Number.isFinite(state.weighIns[day].weightLbs);
    }).sort().forEach(function (day) {
      const month = monthString(day);
      if (!firstByMonth[month]) firstByMonth[month] = { month: month, day: day, value: state.weighIns[day].weightLbs };
    });
    return Object.keys(firstByMonth).sort().slice(-12).map(function (month) { return firstByMonth[month]; });
  }
  function weightMetricCard(metric) {
    const c = card(metric.label, "Latest saved reading from the Weight tab");
    const records = latestWeightRecords(metric);
    if (!records.length) {
      c.appendChild(empty("No " + metric.label.toLowerCase() + " readings yet. Add them on the Weight tab."));
      return c;
    }
    const latest = records[records.length - 1], previous = records.length > 1 ? records[records.length - 2] : null;
    const summary = node("div", "measurement-current");
    summary.appendChild(node("strong", "", number(latest.value, metric.digits) + (metric.unit ? " " + metric.unit : "")));
    summary.appendChild(node("span", "", fmt(latest.day, { month: "short", day: "numeric", year: "numeric" })));
    c.appendChild(summary);
    if (previous) {
      const delta = latest.value - previous.value;
      c.appendChild(node("p", "measurement-change", (delta > 0 ? "+" : "") + number(delta, metric.digits) + (metric.unit ? " " + metric.unit : "") + " since " + fmt(previous.day, { month: "short", day: "numeric" })));
      const svgNS = "http://www.w3.org/2000/svg", chart = document.createElementNS(svgNS, "svg");
      chart.setAttribute("viewBox", "0 0 300 56"); chart.setAttribute("role", "img");
      chart.setAttribute("aria-label", metric.label + " weekly trend from Weight tab");
      const values = records.map(function (item) { return item.value; });
      const low = Math.min.apply(null, values), high = Math.max.apply(null, values), span = high - low || 1;
      const coords = records.map(function (item, index) { return { x: 8 + index * (284 / Math.max(1, records.length - 1)), y: 43 - ((item.value - low) / span) * 32 }; });
      const baseline = document.createElementNS(svgNS, "path"); baseline.setAttribute("class", "measurement-baseline"); baseline.setAttribute("d", "M4 47H296"); chart.appendChild(baseline);
      const line = document.createElementNS(svgNS, "path"); line.setAttribute("class", "measurement-line");
      line.setAttribute("d", coords.map(function (point, index) { return (index ? "L" : "M") + point.x.toFixed(1) + " " + point.y.toFixed(1); }).join(" ")); chart.appendChild(line);
      coords.forEach(function (point, index) { const dot = document.createElementNS(svgNS, "circle"); dot.setAttribute("cx", point.x.toFixed(1)); dot.setAttribute("cy", point.y.toFixed(1)); dot.setAttribute("r", index === coords.length - 1 ? "4" : "3"); chart.appendChild(dot); });
      c.appendChild(chart);
      const labels = node("div", "measurement-months"); labels.style.gridTemplateColumns = "repeat(" + records.length + ", minmax(0, 1fr))";
      records.forEach(function (item) { labels.appendChild(node("span", "", fmt(item.day, { month: "short", day: "numeric" }))); });
      c.appendChild(labels);
    } else c.appendChild(node("p", "hint", "One weigh-in recorded · another Monday reading will add to this trend."));
    return c;
  }
  function monthlyWeightTrendCard() {
    const c = card("Monthly Weight Trend", "Closest saved weigh-in on or after the first day of each month · last 12 months");
    const records = monthlyWeightRecords();
    if (!records.length) {
      c.appendChild(empty("The monthly trend will begin when a weigh-in is saved this month."));
      return c;
    }
    const svgNS = "http://www.w3.org/2000/svg", chart = document.createElementNS(svgNS, "svg");
    chart.setAttribute("viewBox", "0 0 300 72");
    chart.setAttribute("role", "img");
    chart.setAttribute("aria-label", "Monthly weight trend using the first available weigh-in in each month");
    const title = document.createElementNS(svgNS, "title");
    title.textContent = "Weight at the first available weigh-in of each month";
    chart.appendChild(title);
    const values = records.map(function (item) { return item.value; });
    const low = Math.min.apply(null, values), high = Math.max.apply(null, values), span = high - low || 1;
    const coords = records.map(function (item, index) {
      return { x: 8 + index * (284 / Math.max(1, records.length - 1)), y: 53 - ((item.value - low) / span) * 40, item: item };
    });
    const baseline = document.createElementNS(svgNS, "path");
    baseline.setAttribute("class", "measurement-baseline"); baseline.setAttribute("d", "M4 57H296"); chart.appendChild(baseline);
    const line = document.createElementNS(svgNS, "path"); line.setAttribute("class", "measurement-line");
    line.setAttribute("d", coords.map(function (point, index) { return (index ? "L" : "M") + point.x.toFixed(1) + " " + point.y.toFixed(1); }).join(" ")); chart.appendChild(line);
    coords.forEach(function (point, index) {
      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", point.x.toFixed(1)); dot.setAttribute("cy", point.y.toFixed(1));
      dot.setAttribute("r", index === coords.length - 1 ? "4" : "3");
      const pointTitle = document.createElementNS(svgNS, "title");
      pointTitle.textContent = monthLabel(point.item.month) + ": " + number(point.item.value, 1) + " lb (" + fmt(point.item.day, { month: "short", day: "numeric" }) + ")";
      dot.appendChild(pointTitle); chart.appendChild(dot);
    });
    chart.classList.add("monthly-weight-chart");
    c.appendChild(chart);
    const labels = node("div", "measurement-months");
    labels.style.gridTemplateColumns = "repeat(" + records.length + ", minmax(0, 1fr))";
    records.forEach(function (item) { labels.appendChild(node("span", "", monthLabel(item.month).split(" ")[0].slice(0, 3))); });
    c.appendChild(labels);
    return c;
  }
  function renderMeasurementTypeForm() {
    const f = form("measurementTypeForm", "card");
    f.append(node("h3", "", "Add a measurement type"), node("p", "card-intro", "Name any measurement you want to follow and choose its unit."));
    const grid = node("div", "measure-grid");
    grid.append(field("Name", "name", "", { type: "text", maxlength: 40, placeholder: "e.g., waist" }));
    grid.append(field("Unit", "unit", "in", { type: "text", maxlength: 12, placeholder: "in, cm, etc." }));
    const actions = node("div", "button-row");
    const add = button("Add type", "primary-button"); add.type = "submit";
    actions.append(add, button("Cancel", "text-button", "cancel-measurement-type"));
    f.append(grid, actions);
    return f;
  }
  function renderMeasurementEntryForm(month, types) {
    if (!types.length) return null;
    const name = state.ui.measurementType && types.some(function (item) { return item.name === state.ui.measurementType; }) ? state.ui.measurementType : types[0].name;
    const type = types.find(function (item) { return item.name === name; }) || types[0];
    const existing = state.measurements.find(function (item) {
      return item.month === month && item.name.toLowerCase() === name.toLowerCase();
    });
    const f = form("measurementForm", "card");
    f.append(node("h3", "", "Log a monthly measurement"), node("p", "card-intro", "Add one reading for the selected month. You can update it later."));
    const hidden = document.createElement("input"); hidden.type = "hidden"; hidden.name = "month"; hidden.value = month;
    f.appendChild(hidden);
    const grid = node("div", "measure-grid");
    grid.append(field("Measurement type", "name", name, { select: true, id: "measurementTypeSelect", options: types.map(function (item) { return { label: item.name, value: item.name }; }) }));
    grid.append(field("Value", "value", existing ? existing.value : "", { step: "0.1", placeholder: "Monthly reading" }));
    grid.appendChild(node("span", "measurement-unit-hint", "Unit: " + type.unit));
    const add = button("Save reading", "primary-button"); add.type = "submit";
    const actions = node("div", "button-row");
    actions.append(add, button("Cancel", "text-button", "cancel-measurement-entry"));
    f.append(grid, actions);
    return f;
  }
  function renderMeasurements() {
    const types = registeredMeasurementTypes();
    app.appendChild(titleBlock("Measures", "Review progress from your Weight-tab readings and monthly measurements."));
    addFlash(app);
    app.appendChild(node("h2", "section-title", "From your Weight tab"));
    app.appendChild(node("p", "card-intro", "These cards show your latest saved readings. The monthly graph uses the first available weigh-in in each calendar month."));
    const weightCards = node("div", "measurement-cards measurement-source-cards");
    WEIGHT_METRICS.forEach(function (metric) { weightCards.appendChild(weightMetricCard(metric)); });
    weightCards.appendChild(monthlyWeightTrendCard());
    app.appendChild(weightCards);
    app.appendChild(node("h2", "section-title", "Monthly measurements"));
    app.appendChild(node("p", "card-intro", "Monthly measurement trends use your saved readings. Add or update entries on the Weight tab."));
    const list = node("div", "measurement-cards");
    types.forEach(function (type) {
      const c = card(type.name, "Monthly measurement · " + type.unit);
      const trend = node("div", "measurement-trend");
      measurementTrend(trend, type);
      c.appendChild(trend);
      list.appendChild(c);
    });
    app.appendChild(list);
  }

  function renderHistory(month) {
    const data = Object.keys(state.logs).filter(function (day) { return monthString(day) === month && hasEntry(state.logs[day]); }).sort().reverse();
    if (!data.length) return empty("No daily entries recorded for " + monthLabel(month) + ".");
    const wrap = node("div");
    data.forEach(function (day) {
      const log = state.logs[day];
      const line = node("div", "list-row");
      const head = node("div", "list-row-head");
      head.appendChild(node("strong", "", fmt(day, { month: "short", day: "numeric", year: "numeric" })));
      const open = button("Open day", "text-button", "edit-date"); open.dataset.date = day; head.appendChild(open);
      const details = [];
      [["Food", "food"], ["Move", "move"], ["Exercise", "exercise"], ["Steps", "steps"]].forEach(function (pair) {
        const value = getMetric(log, pair[1]);
        details.push(pair[0] + " " + (value === null ? "—" : number(value)));
      });
      line.append(head, node("p", "hint", details.join(" · ") + (log.historicalActivityType ? " · " + log.historicalActivityType : "")));
      wrap.appendChild(line);
    });
    return wrap;
  }

  function renderTargetsTable() {
    const wrap = node("div", "table-wrap");
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const headRow = document.createElement("tr");
    ["Starts Monday", "Food/wk", "Move/wk", "Exercise/wk", "Steps avg/day"].forEach(function (text) { headRow.appendChild(node("th", "", text)); });
    head.appendChild(headRow); table.appendChild(head);
    const body = document.createElement("tbody");
    state.settings.targets.slice().sort(function (a, b) { return a.effectiveFrom.localeCompare(b.effectiveFrom); }).forEach(function (t) {
      const row = document.createElement("tr");
      [fmt(t.effectiveFrom, { month: "short", day: "numeric", year: "numeric" }), number(t.food), number(t.move), number(t.exercise), number(t.steps)].forEach(function (text) { row.appendChild(node("td", "", text)); });
      body.appendChild(row);
    });
    table.appendChild(body); wrap.appendChild(table);
    return wrap;
  }

  function renderMore() {
    const start = nextMonday(today());
    const targets = getTargets(start);
    app.appendChild(titleBlock("More", "Apple Health import, reminders, history, and backup."));
    addFlash(app);
    const healthImportCard = card("Apple Health import", "Import the daily JSON file from your existing Apple Health Extractor. This app receives the file; it does not change the extractor.");
    healthImportCard.appendChild(node("p", "hint", "Daily active energy is imported for calorie-balance calculations. Resting energy and Lose It! nutrition are imported when those fields are present in the JSON. Steps and exercise minutes are intentionally not imported here, and individual workouts are skipped because they belong in your training app."));
    const importRow=node("div","button-row");
    const importButton=button("Choose Apple Health JSON", "primary-button", "open-apple-health-import");
    const importFile=document.createElement("input");importFile.type="file";importFile.accept=".json,application/json";importFile.id="appleHealthImportFile";importFile.className="hidden";
    // Bind directly to this exact file input. The More page is rebuilt by render(),
    // so a document-level delegated handler can miss the selected control in some browsers.
    importFile.addEventListener("change", function () {
      const file = importFile.files && importFile.files[0];
      if (!file) { importStatus = "File selection cancelled; no import was started."; render(); return; }
      importFile.disabled = true;
      importAppleHealth(file).finally(function () { importFile.value = ""; importFile.disabled = false; });
    });
    importRow.append(importButton,importFile);healthImportCard.appendChild(importRow);
    healthImportCard.appendChild(node("p", "import-status" + (importStatus.startsWith("Import failed") ? " error" : importStatus.startsWith("Import complete") ? " success" : ""), importStatus));
    const ah=state.settings.appleHealthImport;
    healthImportCard.appendChild(node("p","hint",ah ? "Last imported " + number(ah.dailyRecords||0) + " daily records · " + number(ah.activeEnergyDays||0) + " with active energy · " + number(ah.restingEnergyDays||0) + " with resting energy · " + number(ah.nutritionDays||0) + " with nutrition · " + number(ah.workoutsSkipped||0) + " workouts skipped." : "No Apple Health file imported yet."));
    app.appendChild(healthImportCard);
    const targetsCard = card("Weekly targets", "Changes start the following Monday and carry forward. One-week changes return to prior targets; one-day guides are separate.");
    targetsCard.appendChild(messageNode("Next target change date: " + fmt(start, { weekday: "long", month: "long", day: "numeric" }) + "."));
    const targetsForm = form("weeklyTargetsForm", "");
    const grid = node("div", "form-grid");
    grid.append(field("Food (calories/week)", "food", targets.food, { step: "1" }));
    grid.append(field("Move (Active Calories/week)", "move", targets.move, { step: "1" }));
    grid.append(field("Exercise (workout Active Calories/week)", "exercise", targets.exercise, { step: "1" }));
    grid.append(field("Steps (daily average)", "steps", targets.steps, { step: "1" }));
    targetsForm.appendChild(grid);
    targetsForm.appendChild(field("Duration", "duration", "ongoing", { select: true, options: [{ label: "Carry forward until changed", value: "ongoing" }, { label: "One week, then return to prior targets", value: "one-week" }] }));
    const saveGoals = button("Schedule target change", "primary-button"); saveGoals.type = "submit";
    targetsForm.appendChild(saveGoals); targetsCard.appendChild(targetsForm);
    targetsCard.append(node("hr", "section-divider"), node("h4", "", "Target history"), node("p", "hint", "Earlier weekly targets stay attached to the weeks they applied to."));
    targetsCard.appendChild(renderTargetsTable()); app.appendChild(targetsCard);

    const overrideCard = card("One-day target override", "Use a different daily guide for one date; weekly totals remain unchanged.");
    const overrideForm = form("dailyOverrideForm", "");
    overrideForm.appendChild(datePicker("overrideDate", state.ui.overrideDate, "Override date"));
    const values = state.settings.dailyOverrides[state.ui.overrideDate] || {};
    const overrideGrid = node("div", "form-grid");
    [["Food guide (calories)", "foodDaily"], ["Move guide (calories)", "moveDaily"], ["Exercise guide (Active Calories)", "exerciseDaily"], ["Steps guide", "stepsDaily"]].forEach(function (x) {
      overrideGrid.appendChild(field(x[0], x[1], values[x[1]], { placeholder: "Use weekly default" }));
    });
    overrideForm.appendChild(overrideGrid);
    const saveOverride = button("Save one-day override", "secondary-button"); saveOverride.type = "submit";
    overrideForm.append(saveOverride, button("Clear override", "text-button", "clear-override"));
    overrideCard.appendChild(overrideForm); app.appendChild(overrideCard);

    const remindersCard = card("Device reminders", "After three consecutive unlogged days: one gentle notification, then one repeat the following day. Any saved entry resets the count.");
    const remindersForm = form("reminderForm", "");
    const reminderGrid = node("div", "form-grid");
    reminderGrid.append(field("Reminder time (local)", "time", state.settings.reminder.time || "09:00", { type: "time" }));
    reminderGrid.append(field("Private setup key", "apiKey", state.settings.reminder.apiKey || "", { type: "password", placeholder: "Set during deployment" }));
    remindersForm.appendChild(reminderGrid);
    remindersForm.appendChild(node("p", "hint", "The app must be installed and deployed with push keys. Reminder settings are per device; tracker data syncs across devices when online."));
    const enable = button(state.settings.reminder.enabled ? "Update reminder settings" : "Enable device reminders", "primary-button"); enable.type = "submit";
    remindersForm.appendChild(enable);
    if (state.settings.reminder.enabled) remindersForm.appendChild(button("Turn reminders off", "secondary-button", "disable-reminders"));
    remindersForm.appendChild(node("p", "hint", state.settings.reminder.enabled ? "Reminders are enabled on this device." : "Reminders are currently off."));
    remindersCard.appendChild(remindersForm); app.appendChild(remindersCard);

    const bottleCard = card("Water settings", "Choose the bottle size used by the daily quick-add button.");
    const bottleForm = form("bottleForm", "");
    bottleForm.appendChild(field("Bottle size (ounces)", "bottleOz", state.settings.bottleOz || 16, {step:"0.5"}));
    const bottleSave = button("Save bottle size", "secondary-button"); bottleSave.type="submit"; bottleForm.appendChild(bottleSave);
    bottleForm.appendChild(field("Daily fluid reference (oz)","fluidGoalOz",state.settings.fluidGoalOz||64,{step:"1"}));
    bottleCard.appendChild(bottleForm); app.appendChild(bottleCard);

    const summary = state.settings.importSummary || {};
    const range = summary.firstDailyDate ? fmt(summary.firstDailyDate, { month: "short", day: "numeric", year: "numeric" }) + "–" + fmt(summary.lastDailyDate, { month: "short", day: "numeric", year: "numeric" }) : "no daily records";
    const historyCard = card("History and backup", "Imported " + number(summary.dailyRecordDays || 0) + " days with at least one spreadsheet entry (" + range + ") and " + number(summary.weighIns || 0) + " Monday weigh-ins. Missing values stay blank.");
    historyCard.appendChild(node("p", "hint", "Workbook exercise calories were daily totals, so each imported amount stays one dated total rather than a fabricated session breakdown. Imported history does not add reward points."));
    const row = node("div", "button-row");
    row.append(button("Download backup", "secondary-button", "export-backup"), button("Export CSV", "secondary-button", "export-csv"), button("Restore backup", "secondary-button", "open-restore"));
    const restore = document.createElement("input"); restore.type = "file"; restore.accept = "application/json"; restore.id = "restoreFile"; restore.className = "hidden";
    row.appendChild(restore); historyCard.appendChild(row);
    historyCard.appendChild(node("p", "hint", "Workbook history is included automatically. New logs, targets, weigh-ins, and measurements sync through Netlify when online; a local copy keeps the app usable offline."));
    historyCard.appendChild(node("hr", "section-divider"));
    const historyHead = node("div", "card-head");
    const left = node("div");
    left.append(node("h4", "", "Daily history"), node("p", "hint", "Open a recorded day to review or edit it."));
    historyHead.append(left, monthPicker("historyMonth", state.ui.historyMonth, "History month"));
    historyCard.appendChild(historyHead);
    historyCard.appendChild(renderHistory(state.ui.historyMonth));
    app.appendChild(historyCard);
  }

  function monthPicker(id, value, label) {
    const wrap = node("label", "date-control-wrap");
    wrap.appendChild(node("span", "field-hint", label));
    const input = document.createElement("input");
    input.type = "month"; input.id = id; input.value = value; input.className = "date-control";
    wrap.appendChild(input);
    return wrap;
  }

  function render() {
    navButtons.forEach(function (b) { b.classList.toggle("active", b.dataset.view === state.ui.view); });
    const points = document.getElementById("logPoints");
    points.textContent = state.settings.logPoints.length + " log point" + (state.settings.logPoints.length === 1 ? "" : "s");
    app.replaceChildren();
    const pages = { today: renderToday, hydration: renderHydration, review: renderReview, weight: renderWeight, measurements: renderMeasurements, more: renderMore };
    (pages[state.ui.view] || renderToday)();
    const status = document.getElementById("saveStatus");
    if (status) status.textContent = syncLabel();
  }
  function syncLabel() {
    if (!supportsRemoteSync()) return "Saved on this device";
    if (syncStatus === "retrying" && state._sync && state._sync.lastSyncedAt) return "Last synced across devices · connection retrying";
    return ({ loading: "Connecting…", syncing: "Syncing…", synced: "Synced across devices", offline: "Saved here · will sync when online", error: "Saved here · sync unavailable" })[syncStatus] || "Saved on this device";
  }
  function updateSyncLabel() {
    const badge = document.getElementById("saveStatus");
    if (badge) { badge.textContent = syncLabel(); badge.title = syncErrorDetail ? "Most recent sync check: " + syncErrorDetail : ""; }
    const dailyStatus = document.getElementById("dailySaveStatus");
    if (dailyStatus && state.ui.dailySaveAt) {
      const syncText = !supportsRemoteSync() ? "" : syncStatus === "synced" ? " · synced across devices" : syncStatus === "retrying" && state._sync && state._sync.lastSyncedAt ? " · last sync succeeded; connection retrying" : syncStatus === "error" || syncStatus === "offline" ? " · sync pending" : " · syncing across devices";
      dailyStatus.textContent = "Saved successfully on this device · " + new Date(state.ui.dailySaveAt).toLocaleString() + syncText;
    }
    const footer = document.getElementById("syncFooter");
    if (footer) footer.textContent = supportsRemoteSync() ? "Changes sync across devices when online." : "Entries save on this device only.";
  }
  function supportsRemoteSync() {
    return location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
  }
  function sharedState() {
    const settings = copy(state.settings);
    delete settings.reminder;
    return {
      schemaVersion: 1,
      logs: copy(state.logs),
      weighIns: copy(state.weighIns),
      measurements: copy(state.measurements),
      settings
    };
  }
  function mergeHistoryIntoState(target, incoming) {
    if (!incoming || incoming.source !== "MASTER_SPREADSHEET.xlsx") return false;
    let changed = false;
    Object.entries(incoming.dailyLogDays || {}).forEach(function (pair) {
      const date = pair[0], imported = pair[1], current = target.logs[date];
      if (!current) { target.logs[date] = copy(imported); changed = true; return; }
      Object.keys(imported).forEach(function (key) {
        if (key === "sessions") {
          if (!(current.sessions || []).length && !current.noWorkout && imported.sessions && imported.sessions.length) { current.sessions = copy(imported.sessions); changed = true; }
        } else if (key === "exerciseLogged" && imported[key] === true && current[key] !== true && !current.noWorkout) { current[key] = true; changed = true; }
        else if (current[key] === null || current[key] === undefined) { current[key] = imported[key]; changed = true; }
      });
    });
    Object.entries(incoming.weighIns || {}).forEach(function (pair) {
      const date = pair[0], imported = pair[1], current = target.weighIns[date] || {};
      Object.keys(imported).forEach(function (key) {
        if (current[key] === null || current[key] === undefined) { current[key] = imported[key]; changed = true; }
      });
      target.weighIns[date] = current;
    });
    target.settings.importSummary = incoming.importSummary || target.settings.importSummary || {};
    target.settings.importedFrom = incoming.source;
    return changed;
  }
  function recordKeysChanged(before, after) {
    const oldMap = before || {}, newMap = after || {};
    return Array.from(new Set(Object.keys(oldMap).concat(Object.keys(newMap)))).filter(function (key) {
      return JSON.stringify(oldMap[key]) !== JSON.stringify(newMap[key]);
    });
  }
  function mapById(items) {
    const result = {};
    (items || []).forEach(function (item) { result[String(item.id)] = item; });
    return result;
  }
  function addDirtyChanges(before, after) {
    const sync = state._sync || (state._sync = { dirtyKeys: { logs: [], weighIns: [], measurements: [], settings: false } });
    const dirty = sync.dirtyKeys || (sync.dirtyKeys = { logs: [], weighIns: [], measurements: [], settings: false });
    ["logs", "weighIns"].forEach(function (section) {
      const keys = recordKeysChanged(before && before[section], after[section]);
      dirty[section] = Array.from(new Set((dirty[section] || []).concat(keys)));
    });
    const measureChanges = recordKeysChanged(mapById(before && before.measurements), mapById(after.measurements));
    dirty.measurements = Array.from(new Set((dirty.measurements || []).concat(measureChanges)));
    if (JSON.stringify(before && before.settings) !== JSON.stringify(after.settings)) dirty.settings = true;
  }
  function hasDirtyChanges() {
    const d = state._sync && state._sync.dirtyKeys;
    return !!d && (d.settings || ["logs", "weighIns", "measurements"].some(function (key) { return (d[key] || []).length > 0; }));
  }
  function clearDirtyChanges() {
    state._sync = state._sync || {};
    state._sync.dirtyKeys = { logs: [], weighIns: [], measurements: [], settings: false };
  }
  function mergeConcurrent(remote, local) {
    const merged = copy(remote || local);
    const dirty = state._sync && state._sync.dirtyKeys || {};
    ["logs", "weighIns"].forEach(function (section) {
      merged[section] = Object.assign({}, (remote && remote[section]) || {});
      (dirty[section] || []).forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call((local && local[section]) || {}, key)) merged[section][key] = copy(local[section][key]);
        else delete merged[section][key];
      });
    });
    const mergedMeasures = mapById((remote && remote.measurements) || []);
    const localMeasures = mapById((local && local.measurements) || []);
    (dirty.measurements || []).forEach(function (id) {
      if (Object.prototype.hasOwnProperty.call(localMeasures, id)) mergedMeasures[id] = copy(localMeasures[id]);
      else delete mergedMeasures[id];
    });
    merged.measurements = Object.values(mergedMeasures);
    if (dirty.settings) merged.settings = copy(local.settings);
    return merged;
  }
  function applySharedState(shared) {
    const localUi = state.ui || {};
    const localReminder = state.settings && state.settings.reminder;
    state = Object.assign({}, copy(shared), {
      ui: localUi,
      settings: Object.assign({}, copy(shared.settings || {}), { reminder: localReminder || { enabled: false, time: "09:00", apiKey: "", userId: randomId(), lastLogDate: null } }),
      _sync: state._sync || {}
    });
    state.logs = state.logs || {};
    state.weighIns = state.weighIns || {};
    state.measurements = state.measurements || [];
    state.settings.targets = state.settings.targets || [{ effectiveFrom: "2026-01-05", ...BASE }, { effectiveFrom: "2026-11-02", ...CURRENT }];
    state.settings.dailyOverrides = state.settings.dailyOverrides || {};
    state.settings.measurementTypes = state.settings.measurementTypes || [];
    state.settings.logPoints = state.settings.logPoints || [];
  }
  function persistLocal() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch { const status = document.getElementById("saveStatus"); if (status) status.textContent = "Could not save"; return false; }
  }
  function scheduleRemoteSync() {
    if (!supportsRemoteSync() || !appReady) return;
    clearTimeout(syncTimer);
    syncTimer = window.setTimeout(function () { syncNow(false); }, 700);
  }
  async function putSharedState(shared) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const headers = { "Content-Type": "application/json" };
      if (syncETag) headers["If-Match"] = syncETag;
      const response = await fetch(SYNC_URL, { method: "PUT", headers, body: JSON.stringify({ state: shared }) });
      const payload = await response.json().catch(function () { return {}; });
      if (response.status === 409 && payload.state) {
        const currentLocal = sharedState();
        const merged = mergeConcurrent(payload.state, currentLocal);
        syncETag = payload.etag || null;
        state._sync.etag = syncETag;
        applySharedState(merged);
        shared = sharedState();
        continue;
      }
      if (!response.ok) throw new Error(payload.error || "Could not sync tracker data.");
      syncETag = payload.etag || syncETag;
      state._sync.etag = syncETag;
      const savedShared = sharedState();
      if (JSON.stringify(savedShared) === JSON.stringify(shared)) {
        state._sync.dirty = false;
        clearDirtyChanges();
        lastSharedState = copy(savedShared);
        syncStatus = "synced";
        syncErrorDetail = "";
        state._sync.lastSyncedAt = Date.now();
        updateSyncLabel();
      } else {
        state._sync.dirty = true;
        scheduleRemoteSync();
      }
      persistLocal();
      return;
    }
    throw new Error("Tracker data changed on another device. Try syncing again.");
  }
  function isEditingWeightOrMeasurements() {
    const active = document.activeElement;
    if (!active || !active.closest) return false;
    const activeForm = active.closest("form");
    return !!activeForm && (
      activeForm.id === "weightForm" ||
      activeForm.id === "measurementEntryForm" ||
      activeForm.id === "measurementTypeForm"
    );
  }

  async function syncNow(refreshView) {
    if (!supportsRemoteSync()) { syncStatus = "local"; updateSyncLabel(); return; }
    if (syncInFlight) { syncQueued = true; return; }
    syncInFlight = true;
    syncStatus = navigator.onLine ? "syncing" : "offline";
    updateSyncLabel();
    try {
      const response = await fetch(SYNC_URL, { cache: "no-store" });
      if (!response.ok) throw new Error("Shared storage is not available.");
      const payload = await response.json();
      if (payload.state) {
        if (state._sync && state._sync.dirty && hasDirtyChanges()) {
          const merged = mergeConcurrent(payload.state, sharedState());
          syncETag = payload.etag || null;
          state._sync.etag = syncETag;
          applySharedState(merged);
          await putSharedState(sharedState());
        } else {
          syncETag = payload.etag || null;
          applySharedState(payload.state);
          state._sync.etag = syncETag;
          state._sync.dirty = false;
          clearDirtyChanges();
          lastSharedState = copy(sharedState());
          persistLocal();
          syncStatus = "synced";
          syncErrorDetail = "";
          state._sync.lastSyncedAt = Date.now();
          updateSyncLabel();
          // Background synchronization must never replace an active Weight or
          // Measurements form: doing so discards values that have not been saved yet.
          if (refreshView && !isEditingWeightOrMeasurements()) render();
        }
      } else {
        state._sync = state._sync || {};
        state._sync.dirty = true;
        if (!hasDirtyChanges()) {
          state._sync.dirtyKeys = { logs: Object.keys(state.logs), weighIns: Object.keys(state.weighIns), measurements: Object.keys(mapById(state.measurements)), settings: true };
        }
        await putSharedState(sharedState());
      }
    } catch (error) {
      syncErrorDetail = error && error.message ? error.message : "Unknown synchronization error";
      const hasUnsyncedChanges = !!(state._sync && state._sync.dirty) || hasDirtyChanges();
      if (!navigator.onLine) syncStatus = "offline";
      else if (hasUnsyncedChanges || !(state._sync && state._sync.lastSyncedAt)) syncStatus = "error";
      else syncStatus = "retrying";
      updateSyncLabel();
    } finally {
      syncInFlight = false;
      if (syncQueued) { syncQueued = false; syncNow(true); }
    }
  }
  function save() {
    const after = sharedState();
    if (lastSharedState) addDirtyChanges(lastSharedState, after);
    lastSharedState = copy(after);
    state._sync = state._sync || { dirty: false, dirtyKeys: { logs: [], weighIns: [], measurements: [], settings: false } };
    if (hasDirtyChanges()) state._sync.dirty = true;
    persistLocal();
    if (state._sync.dirty) scheduleRemoteSync();
    updateSyncLabel();
  }
  function notify(message) {
    flash = message; render();
    window.setTimeout(function () { flash = ""; render(); }, 4500);
  }
  function awardPoint() {
    const loggedOn = today();
    if (!state.settings.logPoints.includes(loggedOn)) state.settings.logPoints.push(loggedOn);
  }

  async function syncReminder(date) {
    const r = state.settings.reminder;
    if (!r.enabled || !r.apiKey) return;
    try {
      const registration = await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.getSubscription();
      if (!sub) return;
      await fetch("./api/reminders", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + r.apiKey },
        body: JSON.stringify({ userId: r.userId, subscription: sub.toJSON(), lastLogDate: date,
          time: r.time || "09:00", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Chicago" })
      });
      r.lastLogDate = date; save();
    } catch { /* An offline entry remains saved locally. */ }
  }

  function addFluid(date, beverage, amount) {
    const allowed=["water","dietSoda","regularSoda","tea","juice","other"];
    if(!allowed.includes(beverage)||!Number.isFinite(amount)||amount<=0){notify("Choose a beverage and enter a positive amount.");return;}
    const log=state.logs[date]||{sessions:[]};const legacyWater=!log.beverages?(Number(log.waterOz)||0):0;log.beverages=Object.assign({water:legacyWater,dietSoda:0,regularSoda:0,tea:0,juice:0,other:0},log.beverages||{});
    log.beverages[beverage]=(Number(log.beverages[beverage])||0)+amount;
    log.waterOz=Object.values(log.beverages).reduce((n,v)=>n+(Number(v)||0),0);
    state.logs[date]=log;awardPoint();save();render();notify(number(amount)+" oz added to "+({water:"water",dietSoda:"diet soda",regularSoda:"regular soda",tea:"tea",juice:"juice",other:"other beverages"}[beverage])+".");
  }
  async function submitDaily(f) {
    const statusNode = document.getElementById("dailySaveStatus");
    if (statusNode) statusNode.textContent = "Saving…";
    await new Promise(function (resolve) { requestAnimationFrame(resolve); });
    const date = f.elements.date.value;
    const current = state.logs[date] || { sessions: [] };
    const next = Object.assign({}, current);
    next.sessions = (current.sessions || []).slice();
    ["food"].forEach(function (key) {
      const raw = String(f.elements[key].value).trim();
      if (!raw) delete next[key]; else next[key] = Number(raw);
    });
    if (f.elements.noWorkout && f.elements.noWorkout.checked && next.sessions.length) { notify("Remove the workout sessions before marking a no-workout day."); return; }
    if (f.elements.noWorkout && f.elements.noWorkout.checked) { next.noWorkout = true; next.exerciseLogged = true; next.sessions = []; }
    if (hasEntry(next)) { state.logs[date] = next; awardPoint(); }
    else delete state.logs[date];
    state.ui.dailySaveAt = Date.now();
    if (!persistLocal()) { const status = document.getElementById("dailySaveStatus"); if (status) status.textContent = "Save failed. Your entry was not confirmed as saved. Please try again."; notify("Could not save this entry on this device. Please try again."); return; }
    save(); render();
    if (hasEntry(next)) await syncReminder(today());
    const savedNode = document.getElementById("dailySaveStatus");
    if (savedNode) savedNode.textContent = "Saved successfully on this device · " + new Date(state.ui.dailySaveAt).toLocaleString() + (supportsRemoteSync() ? " · syncing across devices when online" : "");
    notify("Saved. Add another entry whenever you’re ready.");
  }
  async function submitWorkout(f) {
    const date = f.elements.date.value;
    const name = f.elements.name.value.trim();
    const raw = String(f.elements.activeCalories.value).trim();
    if (!name || raw === "" || !Number.isFinite(Number(raw))) { notify("Enter the workout name and its Active Calories."); return; }
    const log = state.logs[date] || { sessions: [] };
    log.sessions = log.sessions || [];
    log.sessions.push({ id: randomId(), name: name, activityType: String(f.elements.activityType.value || "other"), minutes: Math.max(0, Number(f.elements.minutes.value) || 0), activeCalories: Number(raw), source: "manual" });
    log.exerciseLogged = true; log.noWorkout = false; state.logs[date] = log;
    awardPoint(); save(); render();
    await syncReminder(today());
    notify("Workout added to the daily exercise total.");
  }
  function submitWeight(f) {
    const date = f.elements.date.value;
    if (dateObj(date).getDay() !== 1) { notify("Choose a Monday for the weekly Withings reading."); return; }
    const record = {};
    ["weightLbs", "fatMassPct", "leanMassPct", "bmi", "muscleMassPct"].forEach(function (key) {
      const v = String(f.elements[key].value).trim(); if (v !== "") record[key] = Math.round(Number(v) * 100) / 100;
    });
    if (Object.keys(record).length) state.weighIns[date] = record; else delete state.weighIns[date];
    save(); render(); notify("Monday weigh-in saved.");
  }
  function submitMeasurementType(f) {
    const name = f.elements.name.value.trim(), unit = f.elements.unit.value.trim();
    if (!name || !unit) { notify("Enter a measurement name and unit."); return; }
    state.settings.measurementTypes = state.settings.measurementTypes || [];
    if (registeredMeasurementTypes().some(function (item) { return item.name.toLowerCase() === name.toLowerCase(); })) {
      notify("That measurement type already exists."); return;
    }
    state.settings.measurementTypes.push({ name: name, unit: unit });
    state.ui.measurementType = name;
    state.ui.measurementTypeFormOpen = false;
    state.ui.measurementFormOpen = true;
    save(); render(); notify(name + " added. Enter a monthly reading whenever you’re ready.");
  }
  function submitMeasurement(f) {
    const month = f.elements.month.value, name = f.elements.name.value.trim(), raw = String(f.elements.value.value).trim();
    if (!name || raw === "" || !Number.isFinite(Number(raw))) { notify("Choose a measurement type and enter its monthly value."); return; }
    const type = registeredMeasurementTypes().find(function (item) { return item.name === name; });
    if (!type) { notify("Add this measurement type first."); return; }
    state.measurements = state.measurements.filter(function (m) { return !(m.month === month && m.name.toLowerCase() === name.toLowerCase()); });
    state.measurements.push({ id: randomId(), month: month, name: name, value: Number(raw), unit: type.unit });
    state.ui.measurementFormOpen = false;
    save(); render(); notify("Monthly measurement saved.");
  }
  function submitTargets(f) {
    const start = nextMonday(today()), target = {};
    for (const key of ["food", "move", "exercise", "steps"]) {
      const v = String(f.elements[key].value).trim();
      if (v === "" || Number(v) < 0) { notify("Enter all four weekly targets."); return; }
      target[key] = Number(v);
    }
    const revert = getTargets(addDays(start, 7));
    state.settings.targets = state.settings.targets.filter(function (t) { return t.effectiveFrom < start; });
    state.settings.targets.push(Object.assign({ effectiveFrom: start }, target));
    if (f.elements.duration.value === "one-week") state.settings.targets.push(Object.assign({}, revert, { effectiveFrom: addDays(start, 7) }));
    state.settings.targets.sort(function (a, b) { return a.effectiveFrom.localeCompare(b.effectiveFrom); });
    save(); render(); notify("Target change scheduled for Monday, " + fmt(start, { month: "long", day: "numeric" }) + ".");
  }
  function submitOverride(f) {
    const date = state.ui.overrideDate, values = {};
    ["foodDaily", "moveDaily", "exerciseDaily", "stepsDaily"].forEach(function (key) {
      const v = String(f.elements[key].value).trim(); if (v !== "") values[key] = Number(v);
    });
    if (Object.keys(values).length) state.settings.dailyOverrides[date] = values;
    else delete state.settings.dailyOverrides[date];
    save(); render(); notify("One-day guide saved.");
  }

  function downloadBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "tonis-health-planner-backup-" + today() + ".json"; a.click();
    URL.revokeObjectURL(url); notify("Backup downloaded.");
  }
  function downloadCSV() {
    const rows=[["Date","Food Calories","Move Active Calories","Exercise Active Calories","Steps","Water oz","Workout minutes","Workout types","Notes","Rest day"]];
    Object.keys(state.logs).sort().forEach(date=>{const l=state.logs[date]||{}, sessions=l.sessions||[];rows.push([date,l.food??"",l.move??"",sessions.reduce((a,x)=>a+(Number(x.activeCalories)||0),0),l.steps??"",l.waterOz??"",sessions.reduce((a,x)=>a+(Number(x.minutes)||0),0),sessions.map(x=>x.activityType||x.name||"Workout").join("; "),l.notes||"",l.restDay?"Yes":"No"]);});
    const csv=rows.map(r=>r.map(v=>{let x=String(v??"");if(/^[=+@\-]/.test(x))x="'"+x;return '"'+x.replace(/"/g,'""')+'"';}).join(",")).join("\r\n");
    const blob=new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=node("a");a.href=url;a.download="tonis-health-planner-history-"+today()+".csv";a.click();URL.revokeObjectURL(url);notify("CSV export downloaded.");
  }
  async function restoreBackup(file) {
    try {
      const incoming = JSON.parse(await file.text());
      if (!incoming || incoming.schemaVersion !== 1 || !incoming.logs || !incoming.weighIns || !incoming.settings) throw new Error("That file is not a Health Planner backup.");
      if (!window.confirm("Replace the data on this device with this backup?")) return;
      state = incoming; state.ui = state.ui || { view: "review", selectedDate: today(), reviewWeek: monday(today()) };
      save(); render(); notify("Backup restored.");
    } catch (err) { notify(err.message || "Could not read that backup."); }
  }
  async function importWorkbookHistory(file) {
    try {
      const incoming = JSON.parse(await file.text());
      if (!incoming || incoming.source !== "MASTER_SPREADSHEET.xlsx" || !incoming.dailyLogDays || !incoming.weighIns) {
        throw new Error("Select the Health Planner workbook history import file.");
      }
      if (!window.confirm("Add the workbook history to this device? Existing app entries take priority; missing values stay blank.")) return;
      const incomingDays = Object.entries(incoming.dailyLogDays);
      incomingDays.forEach(function (pair) {
        const date = pair[0], imported = pair[1], current = state.logs[date];
        if (!current) state.logs[date] = copy(imported);
        else {
          Object.keys(imported).forEach(function (key) {
            if (key === "sessions") {
              if (!(current.sessions || []).length && !current.noWorkout && imported.sessions && imported.sessions.length) current.sessions = copy(imported.sessions);
            } else if (key === "exerciseLogged" && imported[key] === true && current[key] !== true && !current.noWorkout) current[key] = true;
            else if (current[key] === null || current[key] === undefined) current[key] = imported[key];
          });
        }
      });
      Object.entries(incoming.weighIns).forEach(function (pair) {
        const date = pair[0], imported = pair[1], current = state.weighIns[date] || {};
        Object.keys(imported).forEach(function (key) {
          if (current[key] === null || current[key] === undefined) current[key] = imported[key];
        });
        state.weighIns[date] = current;
      });
      state.settings.importSummary = incoming.importSummary || {};
      state.settings.importedFrom = incoming.source;
      state.settings.historyImportedAt = new Date().toISOString();
      save(); render();
      notify("Imported " + incomingDays.length + " daily record dates and " + Object.keys(incoming.weighIns).length + " weigh-ins. Blank fields remain blank.");
    } catch (error) { notify(error.message || "Could not import workbook history."); }
  }

  function base64Bytes(key) {
    const base = (key + "=".repeat((4 - key.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(base), function (c) { return c.charCodeAt(0); });
  }
  async function enableReminder(f) {
    const time = f.elements.time.value || "09:00";
    const apiKey = f.elements.apiKey.value.trim();
    if (!apiKey) { notify("Enter the private setup key after the reminder service is configured."); return; }
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) { notify("Install this app in a browser that supports device push reminders."); return; }
    if (location.protocol !== "https:" && location.hostname !== "localhost") { notify("Device reminders need the app's secure web address."); return; }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { notify("Allow notifications in your device settings to enable reminders."); return; }
      const configResponse = await fetch("./api/reminder-config", { cache: "no-store" });
      if (!configResponse.ok) throw new Error("The reminder service is not configured yet.");
      const cfg = await configResponse.json();
      if (!cfg.publicKey) throw new Error("The app host has no push public key configured.");
      await navigator.serviceWorker.register("./sw.js");
      const registration = await navigator.serviceWorker.ready;
      let sub = await registration.pushManager.getSubscription();
      if (!sub) sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64Bytes(cfg.publicKey) });
      const r = state.settings.reminder;
      r.enabled = true; r.time = time; r.apiKey = apiKey; r.userId = r.userId || randomId(); r.lastLogDate = today();
      const response = await fetch("./api/reminders", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + apiKey },
        body: JSON.stringify({ userId: r.userId, subscription: sub.toJSON(), lastLogDate: today(),
          time: time, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Chicago" })
      });
      if (!response.ok) throw new Error("The reminder service rejected the setup key or subscription.");
      save(); render(); notify("Device reminders enabled. The three-day count starts today.");
    } catch (err) { state.settings.reminder.enabled = false; save(); render(); notify(err.message || "Could not enable device reminders."); }
  }
  async function disableReminder() {
    const r = state.settings.reminder;
    try {
      if (r.apiKey && r.userId) await fetch("./api/reminders", { method: "DELETE", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + r.apiKey }, body: JSON.stringify({ userId: r.userId }) });
      const reg = await navigator.serviceWorker.getRegistration("./");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch {}
    r.enabled = false; save(); render(); notify("Device reminders turned off.");
  }

  app.addEventListener("click", async function (event) {
    const tab = event.target.closest("[data-view]");
    if (tab) { state.ui.view = tab.dataset.view; flash = ""; save(); render(); return; }
    const b = event.target.closest("[data-action]");
    if (!b) return;
    const action = b.dataset.action;
    if (action === "add-water-bottle") { addFluid(b.dataset.date, document.querySelector('#waterForm [name="beverageType"]')?.value || "water", Number(state.settings.bottleOz)||16); }
    else if (action === "clear-water") { const date=b.dataset.date; if (window.confirm("Clear all beverage entries for this date?")) { const log=state.logs[date]; if(log){delete log.beverages;delete log.waterOz;if(!hasEntry(log))delete state.logs[date];}save();render();notify("Fluid total cleared for this date."); } }
    else if (action === "jump-today") { state.ui.selectedDate = today(); save(); render(); }
    else if (action === "jump-fluid-today") { state.ui.fluidDate = today(); save(); render(); }
    else if (action === "open-measurement-type") { state.ui.measurementTypeFormOpen = true; state.ui.measurementFormOpen = false; save(); render(); }
    else if (action === "cancel-measurement-type") { state.ui.measurementTypeFormOpen = false; save(); render(); }
    else if (action === "cancel-measurement-entry") { state.ui.measurementFormOpen = false; save(); render(); }
    else if (action === "log-measurement") { state.ui.measurementType = b.dataset.name; state.ui.measurementFormOpen = true; state.ui.measurementTypeFormOpen = false; save(); render(); }
    else if (action === "shift-date") { state.ui.selectedDate = addDays(state.ui.selectedDate, Number(b.dataset.delta)); save(); render(); }
    else if (action === "shift-week") { state.ui.reviewWeek = addDays(state.ui.reviewWeek, Number(b.dataset.delta) * 7); save(); render(); }
    else if (action === "select-date" || action === "edit-date") { state.ui.selectedDate = b.dataset.date; state.ui.view = "today"; save(); render(); }
    else if (action === "remove-session") {
      const log = state.logs[b.dataset.date]; if (!log) return;
      log.sessions = (log.sessions || []).filter(function (s) { return s.id !== b.dataset.id; });
      if (!log.sessions.length && !log.noWorkout) log.exerciseLogged = false;
      if (!hasEntry(log)) delete state.logs[b.dataset.date];
      save(); render(); notify("Workout removed.");
    } else if (action === "go-settings") { state.ui.view = "more"; save(); render(); }
    else if (action === "clear-override") { delete state.settings.dailyOverrides[state.ui.overrideDate]; save(); render(); notify("One-day override cleared."); }
    else if (action === "remove-measurement") { state.measurements = state.measurements.filter(function (x) { return x.id !== b.dataset.id; }); save(); render(); notify("Measurement removed."); }
    else if (action === "export-backup") downloadBackup();
    else if (action === "export-csv") downloadCSV();
    else if (action === "open-restore") document.getElementById("restoreFile").click();
    else if (action === "open-history-import") document.getElementById("historyImportFile").click();
    else if (action === "open-apple-health-import") { const picker=document.getElementById("appleHealthImportFile"); if (picker) { picker.value=""; picker.click(); } else { importStatus="Import control unavailable. Reload the app and try again."; render(); } }
    else if (action === "show-energy-day") { state.ui.energyDay=b.dataset.date; render(); }
    else if (action === "close-energy-day") { state.ui.energyDay=null; render(); }
    else if (action === "disable-reminders") await disableReminder();
  });
  app.addEventListener("change", function (event) {
    const e = event.target;
    if (e.id === "selectedDate") state.ui.selectedDate = e.value || today();
    else if (e.id === "fluidDate") state.ui.fluidDate = e.value || today();
    else if (e.id === "weightDate") state.ui.weightDate = e.value || monday(today());
    else if (e.id === "reviewDate") { state.ui.reviewWeek = monday(e.value || today()); state.ui.energyDay = null; }
    else if (e.id === "measurementMonth") state.ui.measurementMonth = e.value || monthString(today());
    else if (e.id === "measurementTypeSelect") state.ui.measurementType = e.value;
    else if (e.id === "historyMonth") state.ui.historyMonth = e.value || monthString(today());
    else if (e.id === "overrideDate") state.ui.overrideDate = e.value || today();
    else if (e.id === "restoreFile" && e.files && e.files[0]) { const file=e.files[0]; restoreBackup(file).finally(function(){ e.value=""; }); return; }
    else if (e.id === "historyImportFile" && e.files && e.files[0]) { importWorkbookHistory(e.files[0]); return; }
    else return;
    save(); render();
  });


  app.addEventListener("submit", async function (event) {
    const f = event.target;
    if (!(f instanceof HTMLFormElement)) return;
    event.preventDefault();
    if (f.id === "dailyForm") await submitDaily(f);
    else if (f.id === "waterForm") { const amount=Number(f.elements.waterAdd.value); if(!Number.isFinite(amount)||amount<=0){notify("Enter an amount greater than zero.");return;} addFluid(f.elements.date.value,f.elements.beverageType.value,amount); }
    else if (f.id === "notesForm") { const date=f.elements.date.value;const log=state.logs[date]||{sessions:[]};log.notes=f.elements.notes.value.trim();log.restDay=!!f.elements.restDay.checked;if(!log.notes&&!log.restDay&&!hasEntry(log))delete state.logs[date];else state.logs[date]=log;awardPoint();save();render();notify("Daily note saved."); }
    else if (f.id === "workoutForm") await submitWorkout(f);
    else if (f.id === "weightForm") submitWeight(f);
    else if (f.id === "measurementForm") submitMeasurement(f);
    else if (f.id === "measurementTypeForm") submitMeasurementType(f);
    else if (f.id === "weeklyTargetsForm") submitTargets(f);
    else if (f.id === "dailyOverrideForm") submitOverride(f);
    else if (f.id === "bottleForm") { const size=Number(f.elements.bottleOz.value),goal=Number(f.elements.fluidGoalOz.value);if(!Number.isFinite(size)||size<=0||!Number.isFinite(goal)||goal<=0){notify("Enter positive bottle and daily fluid amounts.");return;}state.settings.bottleOz=size;state.settings.fluidGoalOz=goal;save();render();notify("Fluid settings saved."); }
    else if (f.id === "reminderForm") await enableReminder(f);
  });

  function initialState() {
    return {
      schemaVersion: 1,
      logs: copy(seed.dailyLogDays || {}),
      weighIns: copy(seed.weighIns || {}),
      measurements: [],
      settings: {
        targets: [{ effectiveFrom: "2026-01-05", ...BASE }, { effectiveFrom: "2026-11-02", ...CURRENT }],
        dailyOverrides: {},
        measurementTypes: [],
        weightLossGoalPerWeek: 2,
        logPoints: [],
        reminder: { enabled: false, time: "09:00", apiKey: "", userId: randomId(), lastLogDate: null },
        importedFrom: "MASTER_SPREADSHEET.xlsx",
        importSummary: copy(seed.importSummary || {}),
        firstUseDate: today()
      },
      ui: { view: "review", selectedDate: addDays(today(), -1), fluidDate: today(), reviewWeek: monday(today()), weightDate: monday(today()),
        measurementMonth: monthString(today()), historyMonth: monthString(today()), overrideDate: today() }
    };
  }
  let hadLocalState = false;
  try {
    const saved = localStorage.getItem(KEY);
    hadLocalState = !!saved;
    state = saved ? JSON.parse(saved) : initialState();
    if (state && state.ui) state.ui.view = "review";
  } catch { state = initialState(); }
  if (!state || state.schemaVersion !== 1) { state = initialState(); hadLocalState = false; }
  try {
    if (hadLocalState && !localStorage.getItem("daily-health-tracker-v4-pre-v5-backup")) {
      const raw = localStorage.getItem(KEY); if (raw) localStorage.setItem("daily-health-tracker-v4-pre-v5-backup", raw);
    }
  } catch { /* Existing data remains in place if browser storage is full. */ }
  state.logs = state.logs || {};
  state.weighIns = state.weighIns || {};
  state.measurements = state.measurements || [];
  state.settings = state.settings || {};
  state.settings.targets = state.settings.targets || [{ effectiveFrom: "2026-01-05", ...BASE }, { effectiveFrom: "2026-11-02", ...CURRENT }];
  state.settings.dailyOverrides = state.settings.dailyOverrides || {};
  state.settings.measurementTypes = state.settings.measurementTypes || [];
  state.settings.logPoints = state.settings.logPoints || [];
  state.settings.reminder = state.settings.reminder || { enabled: false, time: "09:00", apiKey: "", userId: randomId(), lastLogDate: null };
  state.settings.importSummary = state.settings.importSummary || copy(seed.importSummary || {});
  state.settings.bottleOz = Number(state.settings.bottleOz) || 16;
  state.settings.fluidGoalOz = Number(state.settings.fluidGoalOz) || 64;
  // Start each new app session on the current calendar week. The selector remains
  // available for other review periods until the next app launch.
  state.ui.reviewPeriod = "week";
  state.ui = state.ui || {};
  state.ui.view = ["today","hydration","review","weight","measurements","more"].includes(state.ui.view) ? state.ui.view : "today";
  state.ui.selectedDate = state.ui.selectedDate || addDays(today(), -1);
  state.ui.fluidDate = today();
  // Always open Review on the current Monday–Sunday week after a fresh app launch.
  // In-session week navigation remains available and is not interrupted.
  state.ui.reviewWeek = monday(today());
  state.ui.weightDate = state.ui.weightDate || monday(today());
  state.ui.measurementMonth = state.ui.measurementMonth || monthString(today());
  state.ui.measurementTypeFormOpen = !!state.ui.measurementTypeFormOpen;
  state.ui.measurementFormOpen = !!state.ui.measurementFormOpen;
  state.ui.historyMonth = state.ui.historyMonth || monthString(today());
  state.ui.overrideDate = state.ui.overrideDate || today();
  const priorShared = sharedState();
  const historyAdded = mergeHistoryIntoState(state, seed);
  state._sync = state._sync || { etag: null, dirty: false, dirtyKeys: { logs: [], weighIns: [], measurements: [], settings: false } };
  state._sync.dirtyKeys = state._sync.dirtyKeys || { logs: [], weighIns: [], measurements: [], settings: false };
  if (hadLocalState && !state._sync.etag) {
    state._sync.dirtyKeys = { logs: Object.keys(state.logs), weighIns: Object.keys(state.weighIns), measurements: Object.keys(mapById(state.measurements)), settings: true };
    state._sync.dirty = true;
  }
  if (historyAdded) {
    addDirtyChanges(priorShared, sharedState());
    state._sync.dirty = true;
  }
  lastSharedState = copy(sharedState());
  persistLocal();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("./sw.js").catch(function () {});
  render();
  appReady = true;
  if (supportsRemoteSync()) syncNow(false);
  else { syncStatus = "local"; updateSyncLabel(); }
  window.addEventListener("online", function () { syncNow(true); });
  window.addEventListener("focus", function () { syncNow(true); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) syncNow(true); });
  if (supportsRemoteSync()) window.setInterval(function () { if (!document.hidden) syncNow(true); }, 45000);
  navButtons.forEach(function (b) { b.addEventListener("click", function () { state.ui.view = b.dataset.view; flash = ""; save(); render(); }); });
  document.querySelectorAll(".app-footer [data-view]").forEach(function (b) { b.addEventListener("click", function () { state.ui.view = b.dataset.view; flash = ""; save(); render(); }); });
  render();
})();
