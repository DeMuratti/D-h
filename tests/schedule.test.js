/* schedule.test.js — unit tests for do-schedule.js (DoSchedule.plan()).
 *
 * Registered into tests/run-tests.js rather than run standalone, so its
 * pass/fail counts roll into the one suite total `npm test` reports.
 * Exports a function that takes the harness's own t/eq/ok/section helpers. */

const path = require('path');
const DoTime = require(path.join(__dirname, '..', 'do-time.js'));
const DoSchedule = require(path.join(__dirname, '..', 'do-schedule.js'));

module.exports = function registerScheduleTests(t, eq, ok, section) {

  /* ── rest gaps ─────────────────────────────────────────────────── */
  section('do-schedule.js — rest gaps');

  t('high-intensity sessions stay at least restGap+1 days apart', () => {
    const tasks = [
      { id: 'gym', name: 'Gym', intensity: 5, priority: 3 },
      { id: 'walk', name: 'Walk', intensity: 2, priority: 3 },
    ];
    const prefs = {
      startDate: '2026-07-06', // Monday
      activeDays: [0, 1, 2, 3, 4, 5, 6],
      weeks: 1, sessionsPerWeek: 7, restGap: 2,
    };
    const schedule = DoSchedule.plan([], tasks, null, prefs);
    eq(schedule.length, 7);

    const highDates = schedule.filter((s) => s.intensity >= 4).map((s) => s.date);
    ok(highDates.length >= 2, 'expected at least two high-intensity picks to test spacing');
    for (let i = 1; i < highDates.length; i++) {
      const gap = DoTime.diffDays(highDates[i - 1], highDates[i]);
      ok(gap > prefs.restGap, `expected gap > ${prefs.restGap} between ${highDates[i - 1]} and ${highDates[i]}, got ${gap}`);
    }
  });

  t('rest gap yields to the low-intensity task while it is in effect', () => {
    const tasks = [
      { id: 'gym', name: 'Gym', intensity: 5, priority: 3 },
      { id: 'walk', name: 'Walk', intensity: 2, priority: 3 },
    ];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2], weeks: 1, sessionsPerWeek: 2, restGap: 5,
    });
    // Mon picked (tie -> first task in pool order), Tue must be forced low-intensity.
    eq(schedule[0].taskId, 'gym');
    eq(schedule[1].taskId, 'walk');
  });

  t('restGap: 0 (default) allows high intensity back-to-back weeks with no forced rest', () => {
    const tasks = [{ id: 'only', name: 'Only', intensity: 5, priority: 3 }];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3], weeks: 1, sessionsPerWeek: 3, restGap: 0,
    });
    eq(schedule.map((s) => s.taskId), ['only', 'only', 'only']);
  });

  /* ── overlap avoidance ─────────────────────────────────────────── */
  section('do-schedule.js — overlap avoidance');

  t('an all-day block removes that date from the schedule entirely', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const blocks = [{ date: '2026-07-08' }]; // Wednesday
    const schedule = DoSchedule.plan(blocks, tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3, 4, 5], weeks: 1, sessionsPerWeek: 5,
    });
    const dates = schedule.map((s) => s.date);
    eq(dates, ['2026-07-06', '2026-07-07', '2026-07-09', '2026-07-10']);
    ok(!dates.includes('2026-07-08'), 'blocked date must not appear');
  });

  t('with a session time window, only time-overlapping blocks exclude the day', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const blocks = [
      { date: '2026-07-08', timeStart: '09:00', timeEnd: '10:00' }, // no overlap with 18-19
      { date: '2026-07-09', timeStart: '18:30', timeEnd: '19:30' }, // overlaps 18-19
    ];
    const schedule = DoSchedule.plan(blocks, tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3, 4, 5], weeks: 1, sessionsPerWeek: 5,
      sessionStart: '18:00', sessionEnd: '19:00',
    });
    const dates = schedule.map((s) => s.date);
    eq(dates, ['2026-07-06', '2026-07-07', '2026-07-08', '2026-07-10']);
    ok(!dates.includes('2026-07-09'), 'time-overlapping block must exclude the day');
  });

  t('an already-scheduled-task block (no explicit time) still counts as all-day busy', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const blocks = [{ date: '2026-07-07' }]; // e.g. a task already on the calendar that day
    const schedule = DoSchedule.plan(blocks, tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3, 4, 5], weeks: 1, sessionsPerWeek: 5,
      sessionStart: '18:00', sessionEnd: '19:00', // even with a window set, no-time block is all-day
    });
    ok(!schedule.some((s) => s.date === '2026-07-07'), 'no-time block should still occupy the whole day');
  });

  /* ── deadline pressure ────────────────────────────────────────────
   * hi = priority 5, lo = priority 2. Far from the deadline, sessions
   * alternate (least-used tie-break + no-repeat). Inside the urgency
   * window, only the top-priority task is picked, repeats allowed. */
  section('do-schedule.js — deadline pressure');

  t('sessions favour the highest-priority task once inside the urgency window', () => {
    const tasks = [
      { id: 'hi', name: 'High', intensity: 3, priority: 5 },
      { id: 'lo', name: 'Low', intensity: 2, priority: 2 },
    ];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', // Monday
      deadline: '2026-07-17', // Friday, week 2
      activeDays: [1, 2, 3, 4, 5],
      weeks: 2, sessionsPerWeek: 5,
      urgencyWindowDays: 3,
    });
    eq(schedule.length, 10);

    const ids = schedule.map((s) => s.taskId);
    // Week 1 (>3 days from deadline throughout): alternates, no back-to-back repeats.
    eq(ids.slice(0, 5), ['hi', 'lo', 'hi', 'lo', 'hi']);
    // Week 2: Jul 13 is still 4 days out (not urgent yet); Jul 14-17 are within
    // the 3-day urgency window and lock onto the top-priority task, repeats allowed.
    eq(ids.slice(5), ['lo', 'hi', 'hi', 'hi', 'hi']);
  });

  t('outside any urgency window (no deadline), sessions keep alternating', () => {
    const tasks = [
      { id: 'hi', name: 'High', intensity: 3, priority: 5 },
      { id: 'lo', name: 'Low', intensity: 2, priority: 2 },
    ];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3, 4], weeks: 1, sessionsPerWeek: 4,
    });
    eq(schedule.map((s) => s.taskId), ['hi', 'lo', 'hi', 'lo']);
  });

  /* ── DST-boundary days ─────────────────────────────────────────── */
  section('do-schedule.js — DST-boundary days');

  t('slot dates stay calendar-exact across the EU spring-forward change (29 Mar 2026)', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-03-23', // Monday of the week containing the DST change
      activeDays: [0, 1, 2, 3, 4, 5, 6],
      weeks: 1, sessionsPerWeek: 7,
    });
    const dates = schedule.map((s) => s.date);
    eq(dates, ['2026-03-23', '2026-03-24', '2026-03-25', '2026-03-26', '2026-03-27', '2026-03-28', '2026-03-29']);
    // Every consecutive pair is exactly one calendar day apart, including the
    // pair either side of the DST change itself.
    for (let i = 1; i < dates.length; i++) {
      eq(DoTime.diffDays(dates[i - 1], dates[i]), 1, `${dates[i - 1]} -> ${dates[i]}`);
    }
  });

  t('slot dates stay calendar-exact across the EU fall-back change (25 Oct 2026)', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-10-19', // Monday of the week containing the DST change
      activeDays: [0, 1, 2, 3, 4, 5, 6],
      weeks: 1, sessionsPerWeek: 7,
    });
    const dates = schedule.map((s) => s.date);
    eq(dates, ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25']);
    for (let i = 1; i < dates.length; i++) {
      eq(DoTime.diffDays(dates[i - 1], dates[i]), 1, `${dates[i - 1]} -> ${dates[i]}`);
    }
  });

  t('rest-gap spacing across a DST boundary is still exact', () => {
    // Two high-intensity-capable tasks, restGap=2, spanning 29 Mar 2026.
    const tasks = [
      { id: 'gym', name: 'Gym', intensity: 5, priority: 3 },
      { id: 'walk', name: 'Walk', intensity: 2, priority: 3 },
    ];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-03-27', activeDays: [5, 6, 0], // Fri 27, Sat 28, Sun 29
      weeks: 1, sessionsPerWeek: 3, restGap: 2,
    });
    const highDates = schedule.filter((s) => s.intensity >= 4).map((s) => s.date);
    for (let i = 1; i < highDates.length; i++) {
      ok(DoTime.diffDays(highDates[i - 1], highDates[i]) > 2, `gap must exceed restGap across ${highDates[i - 1]} -> ${highDates[i]}`);
    }
  });

  /* ── purity / total-function edge cases ──────────────────────────── */
  section('do-schedule.js — edge cases');

  t('no named tasks yields an empty schedule, not a throw', () => {
    eq(DoSchedule.plan([], [], null, { startDate: '2026-07-06', activeDays: [1] }), []);
  });

  t('no active days yields an empty schedule', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    eq(DoSchedule.plan([], tasks, null, { startDate: '2026-07-06', activeDays: [] }), []);
  });

  t('missing/invalid startDate yields an empty schedule', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    eq(DoSchedule.plan([], tasks, null, { activeDays: [1] }), []);
  });

  t('calling plan() twice with identical input produces identical output (pure)', () => {
    const tasks = [
      { id: 'hi', name: 'High', intensity: 5, priority: 5 },
      { id: 'lo', name: 'Low', intensity: 2, priority: 2 },
    ];
    const blocks = [{ date: '2026-07-08' }];
    const prefs = { startDate: '2026-07-06', activeDays: [1, 2, 3, 4, 5], weeks: 1, sessionsPerWeek: 5, restGap: 1 };
    const a = DoSchedule.plan(blocks, tasks, { date: '2026-07-06', score: 30 }, prefs);
    const b = DoSchedule.plan(blocks, tasks, { date: '2026-07-06', score: 30 }, prefs);
    eq(a, b);
  });

  t('low readiness on its date excludes high-intensity tasks that day', () => {
    const tasks = [
      { id: 'gym', name: 'Gym', intensity: 5, priority: 3 },
      { id: 'walk', name: 'Walk', intensity: 2, priority: 3 },
    ];
    const schedule = DoSchedule.plan([], tasks, { date: '2026-07-06', score: 20 }, {
      startDate: '2026-07-06', activeDays: [1], weeks: 1, sessionsPerWeek: 1, readinessThreshold: 55,
    });
    eq(schedule[0].taskId, 'walk');
  });

  /* ── preferences: waking hours, protected evening, max sessions/day,
   *    low-readiness intensity cap, preferred days ─────────────────── */
  section('do-schedule.js — preferences (prefs)');

  t('a session window entirely inside the protected evening rest window caps the schedule to nothing', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3, 4, 5], weeks: 1, sessionsPerWeek: 5,
      sessionStart: '22:00', sessionEnd: '23:00', // inside the 21:00-07:00 rest window
      eveningRestStart: '21:00', eveningRestEnd: '07:00',
    });
    eq(schedule, []);
  });

  t('a session window clear of the protected evening rest window schedules normally', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3, 4, 5], weeks: 1, sessionsPerWeek: 5,
      sessionStart: '18:00', sessionEnd: '19:00',
      eveningRestStart: '21:00', eveningRestEnd: '07:00',
    });
    eq(schedule.length, 5);
  });

  t('a session window outside waking hours caps the schedule to nothing', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', activeDays: [1], weeks: 1, sessionsPerWeek: 1,
      sessionStart: '06:00', sessionEnd: '06:30', // before waking hours start
      wakingHoursStart: '07:00', wakingHoursEnd: '22:00',
    });
    eq(schedule, []);
  });

  t('a day already at maxSessionsPerDay is skipped even with no time-of-day overlap', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    // Two non-overlapping busy blocks already on the 7th — a full day by prefs.
    const blocks = [
      { date: '2026-07-07', timeStart: '09:00', timeEnd: '10:00' },
      { date: '2026-07-07', timeStart: '12:00', timeEnd: '13:00' },
    ];
    const schedule = DoSchedule.plan(blocks, tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3, 4, 5], weeks: 1, sessionsPerWeek: 5,
      sessionStart: '18:00', sessionEnd: '19:00', // no overlap with either existing block
      maxSessionsPerDay: 2,
    });
    const dates = schedule.map((s) => s.date);
    ok(!dates.includes('2026-07-07'), 'busy day at capacity must be skipped');
    eq(dates, ['2026-07-06', '2026-07-08', '2026-07-09', '2026-07-10']);
  });

  t('the same busy day is available when maxSessionsPerDay is not reached', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const blocks = [{ date: '2026-07-07', timeStart: '09:00', timeEnd: '10:00' }];
    const schedule = DoSchedule.plan(blocks, tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2], weeks: 1, sessionsPerWeek: 2,
      sessionStart: '18:00', sessionEnd: '19:00',
      maxSessionsPerDay: 2,
    });
    eq(schedule.map((s) => s.date), ['2026-07-06', '2026-07-07']);
  });

  t('lowReadinessMaxIntensity caps which tasks are eligible on a low-readiness day', () => {
    const tasks = [
      { id: 'max', name: 'Max effort', intensity: 5, priority: 3 },
      { id: 'mod', name: 'Moderate', intensity: 3, priority: 3 },
      { id: 'easy', name: 'Easy', intensity: 1, priority: 3 },
    ];
    const schedule = DoSchedule.plan([], tasks, { date: '2026-07-06', score: 20 }, {
      startDate: '2026-07-06', activeDays: [1], weeks: 1, sessionsPerWeek: 1,
      readinessThreshold: 55, lowReadinessMaxIntensity: 1,
    });
    eq(schedule[0].taskId, 'easy');
  });

  t('preferredDays narrows activeDays instead of widening it', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2, 3], weeks: 1, sessionsPerWeek: 3,
      preferredDays: [2, 6], // Tue is in both; Sat isn't in activeDays so it can't appear
    });
    eq(schedule.map((s) => s.date), ['2026-07-07']); // just Tuesday
  });

  t('an empty preferredDays list leaves activeDays untouched', () => {
    const tasks = [{ id: 't1', name: 'Task', intensity: 2, priority: 3 }];
    const schedule = DoSchedule.plan([], tasks, null, {
      startDate: '2026-07-06', activeDays: [1, 2], weeks: 1, sessionsPerWeek: 2, preferredDays: [],
    });
    eq(schedule.map((s) => s.date), ['2026-07-06', '2026-07-07']);
  });

  /* ── mergeDay ──────────────────────────────────────────────────── */
  section('do-schedule.js — mergeDay');

  const DAY_PREFS = { wakingHoursStart: '07:00', wakingHoursEnd: '22:00', eveningRestStart: '21:00', eveningRestEnd: '07:00' };

  t('covers the full day with no gaps or overlaps', () => {
    const { segments } = DoSchedule.mergeDay('2026-07-06', [
      { kind: 'commitment', title: 'Standup', start: '09:00', end: '09:30' },
      { kind: 'session', title: 'Gym', start: '18:00', end: '19:00' },
    ], DAY_PREFS);
    eq(segments[0].start, '00:00');
    eq(segments[segments.length - 1].end, '00:00'); // wraps to midnight
    for (let i = 1; i < segments.length; i++) eq(segments[i - 1].end, segments[i].start);
  });

  t('classifies commitments, sessions, free and rest correctly, in time order', () => {
    const { segments } = DoSchedule.mergeDay('2026-07-06', [
      { kind: 'commitment', title: 'Standup', start: '09:00', end: '09:30' },
      { kind: 'session', title: 'Gym', start: '18:00', end: '19:00' },
    ], DAY_PREFS);
    const kinds = segments.map((s) => s.kind);
    eq(kinds, ['rest', 'free', 'commitment', 'free', 'session', 'free', 'rest']);
    eq(segments[2].title, 'Standup');
    eq(segments[4].title, 'Gym');
  });

  t('evening rest window wrapping past midnight is still classified as rest', () => {
    const { segments } = DoSchedule.mergeDay('2026-07-06', [], DAY_PREFS);
    // 21:00 the evening before through 07:00 waking start should all read 'rest'
    const eveningRest = segments.find((s) => s.start === '21:00');
    eq(eveningRest.kind, 'rest');
    eq(eveningRest.end, '00:00');
  });

  t('an item with no time goes to untimed, not into the segments', () => {
    const { segments, untimed } = DoSchedule.mergeDay('2026-07-06', [
      { kind: 'session', title: 'Read', start: null, end: null },
    ], DAY_PREFS);
    eq(untimed.length, 1);
    eq(untimed[0].title, 'Read');
    ok(!segments.some((s) => s.kind === 'session'), 'untimed item leaked into the timeline');
  });

  t('with no prefs, the whole day outside items is free (no rest window)', () => {
    const { segments } = DoSchedule.mergeDay('2026-07-06', [
      { kind: 'commitment', title: 'X', start: '10:00', end: '11:00' },
    ], {});
    eq(segments.map((s) => s.kind), ['free', 'commitment', 'free']);
  });

  t('mergeDay is pure — same input produces identical output', () => {
    const items = [{ kind: 'commitment', title: 'X', start: '10:00', end: '11:00' }];
    const a = DoSchedule.mergeDay('2026-07-06', items, DAY_PREFS);
    const b = DoSchedule.mergeDay('2026-07-06', items, DAY_PREFS);
    eq(a, b);
  });
};
