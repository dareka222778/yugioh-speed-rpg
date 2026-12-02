#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m753-life-absorbing-machine.json','utf8'));
const adapter=fs.readFileSync('src/lifeAbsorbingMachineTagAdapter.ts','utf8');
const tests=fs.readFileSync('tests/lifeAbsorbingMachineTagAdapter.test.cjs','utf8');
const metadata=fs.readFileSync('src/cardMetadata.ts','utf8');
const certifications=fs.readFileSync('src/cardCertifications.ts','utf8');
const registry=fs.readFileSync('src/effectRegistry.ts','utf8');
const central=fs.readFileSync('src/duelEngineCurrent.ts','utf8');
const rules=require('../dist/rulesProfile.js').RULES_PROFILE;
assert.equal(evidence.card.id,'14318794');
assert.equal(evidence.card.konamiCid,5312);
assert.equal(evidence.card.firstTcgRelease,'2003-06-06');
assert.ok(evidence.card.officialUrl.startsWith('https://www.db.yugioh-card.com/'));
for(const id of ['14318794']){
 assert.ok(!metadata.includes(id),'metadata already contains '+id);
 assert.ok(!certifications.includes(id),'certifications already contain '+id);
 assert.ok(!registry.includes(id),'registry already contains '+id);
 assert.ok(!central.includes(id),'central resolver already contains '+id);
 assert.ok(adapter.includes(id),'adapter omits '+id);
 assert.ok(tests.includes(id),'tests omit '+id);
}
assert.deepEqual({
 mainDeckMin:rules.mainDeckMin,mainDeckMax:rules.mainDeckMax,
 extraDeckMax:rules.extraDeckMax,monsterZones:rules.monsterZones,
 spellTrapZones:rules.spellTrapZones,handLimit:rules.handLimit,handCheck:rules.handCheck
},{mainDeckMin:20,mainDeckMax:30,extraDeckMax:5,monsterZones:3,spellTrapZones:3,handLimit:6,handCheck:'end'});
assert.ok(central.includes('field?:Backrow|null'),'field zone must remain separate');
assert.ok(!adapter.includes('Math.random('),'ledger must not invent randomness');
assert.ok(adapter.includes('resolvedReceiptIds') && adapter.includes('already-resolved'),'Standby replay guard is required');
assert.ok(adapter.includes('Math.ceil(event.amount / 2)'),'each paid cost must be recovered separately');
assert.ok(!adapter.includes('better-sqlite3')&&!adapter.includes('discord.js'));
assert.ok(!/inventory\s*\.(?:push|add|grant)/i.test(adapter));
assert.ok(tests.split("test(").length-1>=19,'focused suite too small');
assert.equal(evidence.counts.engineCertifiedCards,969);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.integration.adapterOnly,true);
console.log('M753 audit passed: isolated Life Absorbing Machine adapter; per-cost rounding and Standby replay guard; 969 engine-certified; 0 new certifications; 0 inventory grants.');
