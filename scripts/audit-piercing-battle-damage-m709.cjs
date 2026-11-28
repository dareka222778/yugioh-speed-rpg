#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {getPlayableCard,getDuelCard,getEnabledCardIds,engineCatalog}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m709-piercing-battle-damage.json','utf8'));
const source=fs.readFileSync('src/piercingBattleDamageTagAdapter.ts','utf8');
const tests=fs.readFileSync('tests/piercingBattleDamageTagAdapter.test.cjs','utf8');
const metadata=fs.readFileSync('src/cardMetadata.ts','utf8');
const certificates=fs.readFileSync('src/cardCertifications.ts','utf8');
assert.equal(evidence.format,1);assert.equal(evidence.mission,'M709');
assert.equal(evidence.status,'isolated-adapter-awaiting-ci');
for(const card of evidence.cards){
 assert.equal(card.admitted,false);assert.equal(card.certified,false);
 assert.equal(getPlayableCard(card.id),undefined);assert.equal(getDuelCard(card.id),undefined);
 assert.ok(!getEnabledCardIds().includes(card.id));
 assert.ok(!metadata.includes(card.id));assert.ok(!certificates.includes('"'+card.id+'"'));
}
assert.ok(source.includes('calculatePiercingDamage'));assert.ok(source.includes('randomIndex'));
assert.ok(source.includes('spear-dragon'));assert.ok(source.includes('enraged-battle-ox'));
assert.ok(!source.includes('Math.random'));
assert.equal(evidence.counts.newEngineCertificates,0);
assert.equal(evidence.counts.automaticCertifications,0);assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.integration.centralFilesModified,false);
assert.equal(evidence.integration.catalogModified,false);assert.equal(evidence.integration.certificationsModified,false);
assert.equal(evidence.integration.playerDataModified,false);assert.equal(evidence.integration.productionTouched,false);
const scenarios=(tests.match(/\btest\(/g)||[]).length;
assert.equal(evidence.behaviorTests.authoredCases,scenarios);
assert.equal(evidence.cards.length,4);assert.equal(evidence.behaviorTests.engineBehaviorCertifiedCards,0);
assert.equal(evidence.ownerRules.mainDeckMin,20);assert.equal(evidence.ownerRules.mainDeckMax,30);
assert.equal(evidence.ownerRules.extraDeckMax,5);assert.equal(evidence.ownerRules.monsterZones,3);
assert.equal(evidence.ownerRules.spellTrapZones,3);assert.equal(evidence.ownerRules.handLimit,6);
assert.equal(evidence.ownerRules.handCheck,'end');
console.log(JSON.stringify({mission:'M709',candidateCards:4,scenarios,engineCatalogCards:engineCatalog.length,
 engineCertifiedCards:getEnabledCardIds().length,adapterBehaviorVerifiedCards:0,newEngineCertificates:0,
 automaticCertifications:0,inventoryGrants:0},null,2));
