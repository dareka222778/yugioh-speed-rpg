'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { auditReservations, extractCardIds } = require('../scripts/audit-reservation-overlaps.cjs');

const reservation = (mission, runId, scope, reservedFiles = []) => ({
  mission,
  runId,
  branch: `feat/${mission.toLowerCase()}`,
  scope,
  reservedFiles,
});

test('detects a card passcode reserved by two independent missions', () => {
  const report = auditReservations([
    reservation('M701', 'run-701', 'D.D. Scout Plane (03773196/CID 5822) and Dimension Fusion (23557835)'),
    reservation('M725', 'run-725', 'D.D. Survivor (48092532) and D.D. Scout Plane (03773196)'),
  ]);
  assert.equal(report.status, 'review-required');
  assert.deepEqual(report.cardOverlaps.map(item => item.cardId), ['03773196']);
  assert.deepEqual(report.cardOverlaps[0].reservations.map(item => item.mission), ['M701', 'M725']);
});

test('detects a shared reserved file without releasing either reservation', () => {
  const report = auditReservations([
    reservation('M1', 'run-1', 'Card A (11111111)', ['src/a.ts']),
    reservation('M2', 'run-2', 'Card B (22222222)', ['src/a.ts']),
  ]);
  assert.deepEqual(report.reservedFileOverlaps.map(item => item.path), ['src/a.ts']);
  assert.equal(report.policy.noAutomaticReservationRelease, true);
});

test('does not treat repeated mention inside one reservation as a cross-agent overlap', () => {
  const report = auditReservations([
    reservation('M1', 'run-1', 'Card A (11111111) and the same Card A (11111111)'),
  ]);
  assert.equal(report.cardOverlaps.length, 0);
  assert.equal(report.status, 'clear');
});

test('reads structured card IDs as well as scope passcodes and ignores non-card numbers', () => {
  const item = {
    mission: 'M3',
    runId: 'work-20261129T123000-0300-M3',
    scope: 'Pay 1000 LP; card passcode 33333333.',
    cardIds: ['55555555'],
    research: { officialCards: [{ id: '44444444', name: 'Example' }] },
  };
  assert.deepEqual(extractCardIds(item), ['33333333', '44444444', '55555555']);
});

test('returns a clear report for independent reservations', () => {
  const report = auditReservations([
    reservation('M1', 'run-1', 'Card A (11111111)', ['src/a.ts']),
    reservation('M2', 'run-2', 'Card B (22222222)', ['src/b.ts']),
  ]);
  assert.equal(report.status, 'clear');
  assert.equal(report.requiresExplicitOwnerResolution, false);
});

test('rejects malformed reservation collections instead of silently certifying them', () => {
  assert.throws(() => auditReservations({}), /array/i);
});
