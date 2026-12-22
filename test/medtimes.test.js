import test from 'node:test';
import assert from 'node:assert/strict';
import { medTimes } from '../api/_medtimes.js';

test('keeps exact 24-hour times', () => {
  assert.deepEqual(medTimes({ addTimes: ['10:30'], stopTimes: ['11:00'] }), { addTimes: ['10:30'], stopTimes: ['11:00'] });
});
test('drops anything that is not a real clock time', () => {
  assert.deepEqual(medTimes({ addTimes: ['10:30 AM', '25:00', 'noon', 7, null], stopTimes: ['9:00', '11:60'] }), { addTimes: [], stopTimes: [] });
});
test('a time both added and stopped is unclear, so neither', () => {
  assert.deepEqual(medTimes({ addTimes: ['11:00', '10:30'], stopTimes: ['11:00'] }), { addTimes: ['10:30'], stopTimes: [] });
});
test('missing or wrong shapes are safe', () => {
  assert.deepEqual(medTimes(null), { addTimes: [], stopTimes: [] });
  assert.deepEqual(medTimes({ addTimes: '10:30' }), { addTimes: [], stopTimes: [] });
  assert.deepEqual(medTimes({ addTimes: ['10:30', '10:30'] }), { addTimes: ['10:30'], stopTimes: [] });
});
