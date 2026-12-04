const test = require('node:test');
const assert = require('node:assert/strict');
const { RULES_VERSION, RULES_PROFILE, rulesFor, supportedRulesVersion } = require('../dist/rulesProfile.js');

test('classic profile preserves owner-approved duel limits', () => {
  assert.equal(RULES_VERSION, 'speed-rpg-classic-v1');
  assert.equal(RULES_PROFILE.mainDeckMin, 20);
  assert.equal(RULES_PROFILE.mainDeckMax, 30);
  assert.equal(RULES_PROFILE.extraDeckMax, 5);
  assert.equal(RULES_PROFILE.monsterZones, 3);
  assert.equal(RULES_PROFILE.spellTrapZones, 3);
  assert.equal(RULES_PROFILE.handLimit, 6);
  assert.equal(RULES_PROFILE.handCheck, 'end');
});

test('classic profile does not discard before End Phase', () => {
  assert.equal(RULES_PROFILE.handCheck, 'end');
  assert.equal(RULES_PROFILE.handLimit, 6);
});

test('saved v1 duels retain their six-card Extra Deck profile', () => {
  const profile = rulesFor({ rulesVersion: 'speed-rpg-v1' });
  assert.equal(profile.id, 'speed-rpg-v1');
  assert.equal(profile.extraDeckMax, 6);
  assert.equal(profile.handLimit, 6);
});

test('saved v2 duels retain seven-card hand and before-draw check', () => {
  const profile = rulesFor({ rulesVersion: 'speed-rpg-v2' });
  assert.equal(profile.id, 'speed-rpg-v2');
  assert.equal(profile.extraDeckMax, 6);
  assert.equal(profile.handLimit, 7);
  assert.equal(profile.handCheck, 'before-draw');
});

test('missing version resolves to the legacy v1 profile, not a silent migration', () => {
  assert.equal(rulesFor({}).id, 'speed-rpg-v1');
});

test('only declared rules versions are accepted', () => {
  assert.equal(supportedRulesVersion(undefined), true);
  assert.equal(supportedRulesVersion('speed-rpg-classic-v1'), true);
  assert.equal(supportedRulesVersion('speed-rpg-v1'), true);
  assert.equal(supportedRulesVersion('speed-rpg-v2'), true);
  assert.equal(supportedRulesVersion('speed-rpg-v3'), false);
  assert.equal(supportedRulesVersion(null), false);
});
