// Exact clock times for a medicine change heard in a visit ("take it at 10:30, not 11").
// Only real 24-hour times get through; a time that is both added and stopped is unclear, so it is left out of both.

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * @param {unknown} v
 * @returns {string[]}
 */
const clocks = (v) => [...new Set((Array.isArray(v) ? v : []).filter((t) => typeof t === 'string' && CLOCK.test(t)))].slice(0, 8);

/**
 * @param {{ addTimes?: unknown, stopTimes?: unknown } | null | undefined} m
 * @returns {{ addTimes: string[], stopTimes: string[] }}
 */
export function medTimes(m) {
  const add = clocks(m && m.addTimes);
  const stop = clocks(m && m.stopTimes);
  return { addTimes: add.filter((t) => !stop.includes(t)), stopTimes: stop.filter((t) => !add.includes(t)) };
}
