#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {getPlayableCard,getDuelCard,getEnabledCardIds,engineCatalog}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m711-banished-count-effects.json','utf8'));
const source=fs.readFileSync('src/banishedCountEffectsTagAdapter.ts','utf8');
const tests=fs.readFileSync('tests/banishedCountEffectsTagAdapter.test.cjs','utf8');
const metadata=fs.readFileSync('src/cardMetadata.ts','utf8');
const certifications=fs.readFileSync('src/cardCertifications.ts','utf8');
assert.equal(evidence.format,1);assert.equal(evidence.mission,'M711');
assert.ok(['candidate-tests-authored-awaiting-ci','adapter-behavior-verified-pending-engine-integration'].includes(evidence.status));
assert.equal(evidence.cards.length,3);
assert.deepEqual(evidence.cards.map(card=>card.id).sort(),['36584821','61528025','68073522']);
for(const card of evidence.cards){
 assert.equal(card.admitted,false);assert.equal(card.certified,false);
 assert.ok(card.firstTCGRelease<='2004-09-30');
 assert.ok(card.officialSource.startsWith('https://www.db.yugioh-card.com/'));
 assert.equal(getPlayableCard(card.id),undefined);assert.equal(getDuelCard(card.id),undefined);
 assert.ok(!getEnabledCardIds().includes(card.id));
 assert.ok(!metadata.includes(card.id));assert.ok(!certifications.includes('"'+card.id+'"'));
}
assert.equal(evidence.counts.engineCertifiedCardsAtStart,969);
assert.equal(getEnabledCardIds().length,evidence.counts.engineCertifiedCardsAtStart);
assert.equal(evidence.counts.engineCertifiedCardsAfter,969);
assert.equal(evidence.counts.newEngineCertificates,0);
assert.equal(evidence.counts.automaticCertifications,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.ok(source.includes('applyBanisherOfLightReplacement'));
assert.ok(source.includes('BANISHER_OF_THE_LIGHT_ID'));
assert.ok(source.includes('removeToken'));
assert.ok(source.includes('prepareSoulAbsorptionBatch'));
assert.ok(source.includes('resolveSoulAbsorptionBatch'));
assert.ok(source.includes('calculateGrenMajuStats'));
assert.ok(source.includes('plan.banishedCount*500'));
assert.ok(source.includes('banishedCount*400'));
assert.ok(source.includes('afterChain!==true'));
assert.ok(source.includes('bindTarget'));
assert.ok(source.includes('assertInventoryUnchanged'));
assert.ok(source.includes('monsterEffectsNegated'));
assert.ok(source.includes("rules.handLimit!==6"));
assert.ok(source.includes("rules.handCheck!=='end'"));
assert.ok(!source.includes('Math.random'));
const scenarios=(tests.match(/\btest\(/g)||[]).length;
assert.equal(evidence.behaviorTests.authoredCases,scenarios);
assert.equal(evidence.behaviorTests.engineBehaviorCertifiedCards,0);
if(evidence.status==='candidate-tests-authored-awaiting-ci'){
 assert.equal(evidence.behaviorTests.passedCases,0);
 assert.equal(evidence.behaviorTests.adapterBehaviorVerifiedCards,0);
 assert.equal(evidence.counts.adapterBehaviorVerifiedCards,0);
 assert.ok(evidence.cards.every(card=>card.behaviorVerified===false));
}else{
 assert.equal(evidence.behaviorTests.passedCases,scenarios);
 assert.ok(evidence.verification&&evidence.verification.focusedTests===scenarios&&evidence.verification.passed===scenarios&&evidence.verification.failed===0);
 assert.equal(evidence.behaviorTests.adapterBehaviorVerifiedCards,3);
 assert.equal(evidence.counts.adapterBehaviorVerifiedCards,3);
 assert.ok(evidence.cards.every(card=>card.behaviorVerified===true));
}
for(const key of ['centralFilesModified','catalogModified','certificationsModified','commandsModified','sqliteModified','playerDataModified','inventoryGranted','productionTouched','discordLive'])
 assert.equal(evidence.integration[key],false);
assert.equal(evidence.ownerRules.mainDeckMin,20);assert.equal(evidence.ownerRules.mainDeckMax,30);
assert.equal(evidence.ownerRules.extraDeckMax,5);assert.equal(evidence.ownerRules.monsterZones,3);
assert.equal(evidence.ownerRules.spellTrapZones,3);assert.equal(evidence.ownerRules.fieldZoneSeparate,true);
assert.equal(evidence.ownerRules.handLimit,6);assert.equal(evidence.ownerRules.handCheck,'end');
console.log(JSON.stringify({
 mission:'M711',status:evidence.status,candidateCards:evidence.cards.length,authoredScenarios:scenarios,
 engineCatalogCards:engineCatalog.length,engineCertifiedCards:getEnabledCardIds().length,
 adapterBehaviorVerifiedCards:evidence.counts.adapterBehaviorVerifiedCards,
 newEngineCertificates:0,automaticCertifications:0,inventoryGrants:0
},null,2));
