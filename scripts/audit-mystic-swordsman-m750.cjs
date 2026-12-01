'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {getEnabledCardIds,getPlayableCard}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/evidence/m750-mystic-swordsman.json'),'utf8'));
const results=JSON.parse(fs.readFileSync(path.join(__dirname,'../artifacts/m750-mystic-swordsman-results.json'),'utf8'));
const source=fs.readFileSync(path.join(__dirname,'../src/mysticSwordsmanTagAdapter.ts'),'utf8');
assert.equal(evidence.mission,'M750');
assert.equal(results.mission,'M750');
assert.equal(results.scenarioCount,evidence.scenarioCount);
assert.ok(results.scenarioCount>=evidence.minimumScenarios);
assert.equal(results.completed,results.scenarioCount);
assert.equal(results.failed,0);
assert.ok(results.inventoryConservationChecks>=5);
assert.ok(results.privateHandChecks>=2);
assert.ok(results.levelUpChecks>=4);
assert.equal(results.noInventoryGrants,true);
assert.equal(results.physicalInventoryConserved,true);
assert.equal(results.privateHandsPreserved,true);
assert.equal(results.newEngineCertifications,0);
assert.equal(results.engineCertifiedCards,969);
assert.equal(getEnabledCardIds().length,969);
assert.equal(results.adapterBehaviorVerifiedCards,3);
assert.equal(results.certification,'not-certified');
assert.equal(results.integration,'isolated-adapter-only');
assert.equal(results.inventoryGrants,0);
assert.equal(evidence.counts.engineCertifiedCardsBefore,969);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.certification,'not-certified');
assert.equal(evidence.ownerRules.mainDeckMin,20);
assert.equal(evidence.ownerRules.mainDeckMax,30);
assert.equal(evidence.ownerRules.handLimit,6);
assert.equal(evidence.ownerRules.handCheck,'End Phase only');
assert.equal(evidence.ownerRules.monsterZones,3);
assert.equal(evidence.ownerRules.spellTrapZones,3);
assert.equal(evidence.ownerRules.fieldZoneSeparate,true);
assert.equal(evidence.ownerRules.extraDeckMax,5);
for(const id of ['47507260','74591968','60482781']){
 assert.equal(getPlayableCard(id),undefined);
 assert.equal(getEnabledCardIds().includes(id),false);
}
assert.equal(source.includes('Math.random'),false);
assert.ok(source.includes("timing:'damage-step-start'"));
assert.ok(source.includes('targetBindingValid'));
assert.ok(source.includes('turnEnding'));
assert.ok(source.includes('privateZones'));
assert.ok(source.includes('owner-deck'));
assert.ok(source.includes('mysticSwordsmanNormalSummonAllowed'));
assert.ok(source.includes('costPaid:true'));
assert.ok(source.includes('send-source-to-owner-grave'));
assert.ok(source.includes('damageStep===true'));
console.log(JSON.stringify({mission:'M750',scenarioCount:results.scenarioCount,completed:results.completed,
 inventoryConservationChecks:results.inventoryConservationChecks,privateHandChecks:results.privateHandChecks,
 levelUpChecks:results.levelUpChecks,engineCertifiedCards:969,newEngineCertifications:0,
 adapterBehaviorVerifiedCards:3,inventoryGrants:0,certification:'not-certified'},null,2));
