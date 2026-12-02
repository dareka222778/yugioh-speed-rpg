#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {getPlayableCard,getDuelCard,getEnabledCardIds,engineCatalog}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m706-battle-damage-deck-effects.json','utf8'));
const source=fs.readFileSync('src/battleDamageDeckTagAdapter.ts','utf8');
const tests=fs.readFileSync('tests/battleDamageDeckTagAdapter.test.cjs','utf8');
const certificates=fs.readFileSync('src/cardCertifications.ts','utf8');
assert.equal(evidence.format,1);
assert.equal(evidence.mission,'M706');
assert.equal(evidence.status,'isolated-adapter-only');
assert.equal(evidence.cards.length,2);
assert.equal(evidence.counts.newEngineCertificates,0);
assert.equal(evidence.counts.automaticCertifications,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.integration.centralFilesModified,false);
assert.equal(evidence.integration.catalogModified,false);
assert.equal(evidence.integration.certificationsModified,false);
assert.equal(evidence.integration.playerDataModified,false);
assert.equal(evidence.integration.productionTouched,false);
assert.ok(source.includes('listVampireLadyDeckOptions'));
assert.ok(source.includes('ownedPrivateZone'));
assert.ok(source.includes('synchronizeCardLifetimes'));
assert.ok(source.includes('handSnapshot'));
for(const card of evidence.cards){
 assert.ok(card.source.startsWith('https://www.db.yugioh-card.com/yugiohdb/card_search.action'));
 assert.equal(card.admitted,false);
 assert.equal(card.certified,false);
 assert.equal(getPlayableCard(card.id),undefined,'candidate must not be admitted: '+card.id);
 assert.equal(getDuelCard(card.id),undefined,'candidate must not be duel-playable: '+card.id);
 assert.ok(!getEnabledCardIds().includes(card.id));
 assert.ok(!certificates.includes("'"+card.id+"'"));
}
const scenarioCount=(tests.match(/\btest\(/g)||[]).length;
assert.ok(scenarioCount>=15,'expected at least 15 executable behavior scenarios');
assert.equal(evidence.behaviorTests.suite,'tests/battleDamageDeckTagAdapter.test.cjs');
assert.equal(evidence.behaviorTests.authoredCases,scenarioCount);
assert.equal(evidence.behaviorTests.adapterBehaviorVerifiedCards,2);
assert.equal(evidence.behaviorTests.engineBehaviorCertifiedCards,0);
assert.equal(evidence.ownerRules.mainDeckMin,20);
assert.equal(evidence.ownerRules.mainDeckMax,30);
assert.equal(evidence.ownerRules.extraDeckMax,5);
assert.equal(evidence.ownerRules.monsterZones,3);
assert.equal(evidence.ownerRules.spellTrapZones,3);
assert.equal(evidence.ownerRules.handLimit,6);
assert.equal(evidence.ownerRules.handCheck,'end');
console.log(JSON.stringify({
 mission:'M706',cards:2,scenarios:scenarioCount,catalogMetadataCards:engineCatalog.length,
 engineCertifiedCards:getEnabledCardIds().length,newEngineCertificates:0,
 automaticCertifications:0,inventoryGrants:0,centralIntegration:'pending-handoff'
},null,2));
