/* ============================================================================
 *  do-schedule.js — Dō's scheduling layer.
 *  ----------------------------------------------------------------------------
 *  ONE place that turns "these tasks, these busy blocks, this readiness
 *  reading, these preferences" into a list of dated sessions. Extracted from
 *  the planner in app.projects.js, which used to build the schedule inline
 *  while also touching the DOM, alert(), and Math.random().
 *
 *  plan(blocks, tasks, readiness, prefs) -> schedule
 *
 *  PURE ON PURPOSE
 *  No DOM, no network, no AI calls, no reads of app globals (poolTasks,
 *  editingProjId, $(...), ...) and no Math.random() — same input always
 *  produces the same output. That's what makes it unit-testable without
 *  booting the app in jsdom, and it's why the tie-breaking below is a
 *  deterministic least-used/highest-priority rule instead of a weighted
 *  random pick.
 *
 *  All calendar arithmetic goes through DoTime (its only dependency), so
 *  scheduling across a DST boundary is exact — see do-time.js's own DST note.
 *
 *  INPUTS
 *    blocks     [{date, timeStart?, timeEnd?}, ...]   existing busy periods.
 *               A block with no timeStart/timeEnd occupies the WHOLE day.
 *    tasks      [{id, name, intensity(1-5), priority(1-5)}, ...]  the pool.
 *    readiness  {date, score(0-100)} | null   most recent readiness reading.
 *               When its date matches a candidate slot and score is below
 *               prefs.readinessThreshold, high-intensity (>=4) tasks are
 *               excluded from that slot.
 *    prefs      {
 *                 startDate,               "YYYY-MM-DD", required — no slot
 *                                           is ever placed before this day.
 *                 deadline,                "YYYY-MM-DD" | null — hard cap.
 *                 activeDays,               Set|array of weekday numbers,
 *                                           JS Date#getDay() convention
 *                                           (0=Sun … 6=Sat).
 *                 sessionsPerWeek,          cap on sessions per week.
 *                 weeks,                    how many weeks to plan.
 *                 restGap,                  min days between two
 *                                           high-intensity (>=4) sessions.
 *                 readinessThreshold,       default 55 (see above).
 *                 urgencyWindowDays,        default 7 — see DEADLINE PRESSURE.
 *                 sessionStart, sessionEnd, "HH:MM" — the time window a
 *                                           session would occupy. Omit to
 *                                           treat any block on a date as
 *                                           occupying that whole date.
 *
 *                 --- user preferences (see do-store.js DEFAULT_PREFS) ---
 *                 wakingHoursStart/End,     "HH:MM" — sessionStart/sessionEnd
 *                                           (when given) must fall entirely
 *                                           inside this range, or plan()
 *                                           returns [] (the requested time
 *                                           of day isn't liveable).
 *                 eveningRestStart/End,     "HH:MM" — protected wind-down
 *                                           window, may wrap midnight (e.g.
 *                                           21:00-07:00). sessionStart/End
 *                                           must not overlap it, or plan()
 *                                           returns [].
 *                 maxSessionsPerDay,        default Infinity. A date already
 *                                           holding this many `blocks`
 *                                           entries is skipped as a slot,
 *                                           regardless of time-of-day overlap.
 *                 lowReadinessMaxIntensity, default 3. On a low-readiness
 *                                           date, tasks with intensity above
 *                                           this are excluded (replaces a
 *                                           hardcoded >=4 cutoff).
 *                 preferredDays,            weekday numbers (JS getDay()
 *                                           convention) — intersected with
 *                                           activeDays when non-empty, so it
 *                                           can only narrow, never widen it.
 *               }
 *
 *  OUTPUT
 *    [{date, taskId, taskName, intensity, priority}, ...] sorted by date.
 *    Missing/invalid required input (no tasks, no active days, bad
 *    startDate) yields [] rather than throwing — plan() is total.
 *
 *  DEADLINE PRESSURE
 *  Inside prefs.urgencyWindowDays of the deadline, the pool narrows to only
 *  the highest-priority remaining candidate(s) and the back-to-back "don't
 *  repeat the last task" rule is relaxed — cramming the most important task
 *  repeatedly is preferable to spreading effort evenly once time is short.
 * ==========================================================================*/
(function (global) {
  'use strict';

  const DoTime = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./do-time.js')
    : global.DoTime;

  const DEFAULTS = {
    deadline: null,
    activeDays: [],
    sessionsPerWeek: Infinity,
    weeks: 1,
    restGap: 0,
    readinessThreshold: 55,
    urgencyWindowDays: 7,
    sessionStart: null,
    sessionEnd: null,
    // user preferences — see do-store.js DEFAULT_PREFS for the persisted shape
    wakingHoursStart: null,
    wakingHoursEnd: null,
    eveningRestStart: null,
    eveningRestEnd: null,
    maxSessionsPerDay: Infinity,
    lowReadinessMaxIntensity: 3,
    preferredDays: [],
  };

  function normalizeActiveDays(activeDays) {
    const arr = Array.isArray(activeDays) ? activeDays : [...(activeDays || [])];
    return [...new Set(arr.map(Number))]
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      .sort((a, b) => a - b);
  }

  // All slot dates in [startDate, deadline] that fall on an active weekday,
  // one week at a time starting from startDate's own Monday-start week.
  function collectSlots(startDate, deadline, activeDays, weeks) {
    const baseMonday = DoTime.startOfWeek(startDate);
    const raw = [];
    for (let w = 0; w < weeks; w++) {
      const weekMonday = DoTime.addDays(baseMonday, w * 7);
      activeDays.forEach((dow) => {
        const monOffset = (dow + 6) % 7; // JS getDay() (0=Sun) -> Mon-based offset
        const slotDate = DoTime.addDays(weekMonday, monOffset);
        const afterStart = DoTime.diffDays(startDate, slotDate) >= 0;
        const beforeDeadline = !deadline || DoTime.diffDays(slotDate, deadline) >= 0;
        if (afterStart && beforeDeadline) raw.push(slotDate);
      });
    }
    return [...new Set(raw)].sort();
  }

  function indexBlocks(blocks) {
    const byDate = Object.create(null);
    (blocks || []).forEach((b) => {
      if (!b || !DoTime.isDayKey(b.date)) return;
      (byDate[b.date] || (byDate[b.date] = [])).push(b);
    });
    return byDate;
  }

  // Is the session's own time window (if any) actually liveable — inside
  // waking hours and clear of the protected evening rest window? With no
  // explicit sessionStart/sessionEnd there's no time-of-day to check, so
  // nothing to reject. Rest window overlap handles wrapping past midnight
  // (e.g. 21:00-07:00) as two segments, [restStart,24:00) + [0,restEnd).
  function windowAllowed(sessionStart, sessionEnd, wakingStart, wakingEnd, restStart, restEnd) {
    if (!DoTime.isTime(sessionStart) || !DoTime.isTime(sessionEnd)) return true;
    const s = DoTime.toMinutes(sessionStart);
    const e = DoTime.toMinutes(sessionEnd);

    if (DoTime.isTime(wakingStart) && DoTime.isTime(wakingEnd)) {
      const ws = DoTime.toMinutes(wakingStart);
      const we = DoTime.toMinutes(wakingEnd);
      if (s < ws || e > we) return false;
    }

    if (DoTime.isTime(restStart) && DoTime.isTime(restEnd)) {
      const rs = DoTime.toMinutes(restStart);
      const re = DoTime.toMinutes(restEnd);
      const overlapsRest = rs < re ? (s < re && rs < e) : (s < re || e > rs);
      if (overlapsRest) return false;
    }

    return true;
  }

  function isSlotBlocked(date, blocksByDate, sessionStart, sessionEnd) {
    const dayBlocks = blocksByDate[date];
    if (!dayBlocks || !dayBlocks.length) return false;
    const haveWindow = DoTime.isTime(sessionStart) && DoTime.isTime(sessionEnd);
    if (!haveWindow) return true; // no session time given -> any block claims the whole day
    const sStart = DoTime.toMinutes(sessionStart);
    const sEnd = DoTime.toMinutes(sessionEnd);
    return dayBlocks.some((b) => {
      if (!DoTime.isTime(b.timeStart) || !DoTime.isTime(b.timeEnd)) return true; // all-day block
      const bStart = DoTime.toMinutes(b.timeStart);
      const bEnd = DoTime.toMinutes(b.timeEnd);
      return sStart < bEnd && bStart < sEnd; // half-open interval overlap
    });
  }

  // Narrow `candidates` by `pred`, falling back to `pool` filtered the same
  // way, then to `pool` unfiltered, so a slot is never left without a task.
  function filterWithFallback(candidates, pool, pred) {
    const primary = candidates.filter(pred);
    if (primary.length) return primary;
    const secondary = pool.filter(pred);
    if (secondary.length) return secondary;
    return pool;
  }

  // Deterministic pick: least-used task first, ties broken by higher
  // priority, further ties keep the original (stable-sort) pool order.
  function pickLeastUsed(candidates, usage) {
    return [...candidates].sort((a, b) => (usage[a.id] - usage[b.id]) || (b.priority - a.priority))[0];
  }

  function plan(blocks, tasks, readiness, prefs) {
    const P = Object.assign({}, DEFAULTS, prefs || {});
    const validTasks = (tasks || []).filter((t) => t && t.id != null && String(t.name || '').trim());
    let activeDays = normalizeActiveDays(P.activeDays);
    const preferredDays = normalizeActiveDays(P.preferredDays);
    if (preferredDays.length) {
      const preferredSet = new Set(preferredDays);
      activeDays = activeDays.filter((d) => preferredSet.has(d));
    }
    const deadline = DoTime.isDayKey(P.deadline) ? P.deadline : null;

    if (!validTasks.length || !activeDays.length || !DoTime.isDayKey(P.startDate)) return [];
    if (!windowAllowed(P.sessionStart, P.sessionEnd, P.wakingHoursStart, P.wakingHoursEnd, P.eveningRestStart, P.eveningRestEnd)) return [];

    const slots = collectSlots(P.startDate, deadline, activeDays, P.weeks);
    const blocksByDate = indexBlocks(blocks);
    const maxPerDay = P.maxSessionsPerDay;
    const openSlots = slots.filter((d) => {
      if (isSlotBlocked(d, blocksByDate, P.sessionStart, P.sessionEnd)) return false;
      if (Number.isFinite(maxPerDay) && (blocksByDate[d] || []).length >= maxPerDay) return false; // day already at capacity
      return true;
    });
    const maxSlots = P.sessionsPerWeek * P.weeks;
    const chosenSlots = openSlots.slice(0, maxSlots);

    const usage = Object.create(null);
    validTasks.forEach((t) => { usage[t.id] = 0; });

    const schedule = [];
    let lastHighIntensityDate = null;
    let lastUsedTaskId = null;

    chosenSlots.forEach((date) => {
      let candidates = validTasks;

      const lowReadiness = readiness && readiness.date === date
        && typeof readiness.score === 'number' && readiness.score < P.readinessThreshold;
      if (lowReadiness) {
        candidates = filterWithFallback(candidates, validTasks, (t) => t.intensity <= P.lowReadinessMaxIntensity);
      }

      if (lastHighIntensityDate && P.restGap > 0
        && DoTime.diffDays(lastHighIntensityDate, date) <= P.restGap) {
        candidates = filterWithFallback(candidates, validTasks, (t) => t.intensity < 4);
      }

      const daysLeft = deadline ? DoTime.diffDays(date, deadline) : Infinity;
      const urgent = Number.isFinite(daysLeft) && daysLeft <= P.urgencyWindowDays;

      if (!urgent && candidates.length > 1) {
        const noRepeat = candidates.filter((t) => t.id !== lastUsedTaskId);
        if (noRepeat.length) candidates = noRepeat;
      }
      if (urgent) {
        const maxPriority = Math.max(...candidates.map((t) => t.priority));
        candidates = candidates.filter((t) => t.priority === maxPriority);
      }

      const picked = pickLeastUsed(candidates, usage);
      schedule.push({
        date, taskId: picked.id, taskName: picked.name,
        intensity: picked.intensity, priority: picked.priority,
      });
      usage[picked.id]++;
      lastUsedTaskId = picked.id;
      if (picked.intensity >= 4) lastHighIntensityDate = date;
    });

    return schedule;
  }

  const DoSchedule = { plan };

  global.DoSchedule = DoSchedule;

  // CommonJS export so the test suite can require() this file in Node.
  if (typeof module !== 'undefined' && module.exports) module.exports = DoSchedule;

})(typeof globalThis !== 'undefined' ? globalThis : this);
