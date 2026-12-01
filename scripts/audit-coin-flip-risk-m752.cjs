#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const evidence = JSON.parse(fs.readFileSync('docs/evidence/m752-coin-flip-risk.json','utf8'));
const adapter = fs.readFileSync('src/coinFlipRiskTagAdapter.ts','utf8');
const tests = fs.readFileSync('tests/coinFlipRiskTagAdapter.test.cjs','utf8');
const metadata = fs.readFileSync('src/cardMetadata.ts','utf8');
const certifications = fs.readFileSync('src/cardCertifications.ts','utf8');
const registry = fs.readFileSync('src/effectRegistry.ts','utf8');
const central = fs.readFileSync('src/duelEngineCurrent.ts','utf8');
const engineTypes = fs.readFileSync('src/duelEngineCurrent.ts','utf8');
const rules = require('../dist/rulesProfile.js').RULES_PROFILE;

assert.deepEqual(evidence.cards.map(card => card.id), ['71625222','94773007','36562627']);
assert.deepEqual(evidence.cards.map(card => card.konamiCid), [4022,4373,5391]);
assert.deepEqual(evidence.cards.map(card => card.firstTcgRelease), ['2002-06-26','2002-06-26','2003-06-06']);
assert.ok(evidence.cards.every(card => card.officialUrl.startsWith('https://www.db.yugioh-card.com/')));
for (const id of ['71625222','94773007','36562627']) {
  assert.ok(!metadata.includes(id), `metadata já contém ${id}`);
  assert.ok(!certifications.includes(id), `certificações já contêm ${id}`);
  assert.ok(!registry.includes(id), `registry central já contém ${id}`);
  assert.ok(!central.includes(id), `resolver central já contém ${id}`);
  assert.ok(adapter.includes(id), `adapter não declara ${id}`);
  assert.ok(tests.includes(id), `testes não identificam ${id}`);
}
assert.deepEqual({
  mainDeckMin:rules.mainDeckMin,mainDeckMax:rules.mainDeckMax,
  extraDeckMax:rules.extraDeckMax,monsterZones:rules.monsterZones,
  spellTrapZones:rules.spellTrapZones,handLimit:rules.handLimit,
  handCheck:rules.handCheck
}, {
  mainDeckMin:20,mainDeckMax:30,extraDeckMax:5,monsterZones:3,
  spellTrapZones:3,handLimit:6,handCheck:'end'
});
assert.ok(!adapter.includes('Math.random('), 'coin toss precisa vir do PRNG injetado');
assert.ok(engineTypes.includes('field?:Backrow|null'), 'campo separado precisa existir no modelo de jogador');
assert.ok(!adapter.includes('better-sqlite3') && !adapter.includes('discord.js'));
assert.ok(!/inventory\\s*\\.(?:push|add|grant)/i.test(adapter));
assert.ok(tests.split("test(").length - 1 >= 23, 'suíte focada insuficiente');
assert.equal(evidence.counts.engineCertifiedCards,969);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.integration.adapterOnly,true);
console.log('M752 audit passed: 2 card adapters isolated; 969 engine-certified; 0 new certifications; 0 inventory grants.');
