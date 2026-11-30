'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const adapter=require('../dist/injectionFairyLilyDamageCalculationTagAdapter');
const {getEnabledCardIds,getDuelCard,getPlayableCard}=require('../dist/effectRegistry');
const id='79575620';
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m744-injection-fairy-lily.json','utf8'));
const results=JSON.parse(fs.readFileSync('artifacts/m744-injection-fairy-lily-results.json','utf8'));
const certifications=fs.readFileSync('src/cardCertifications.ts','utf8');
const metadata=fs.readFileSync('src/cardMetadata.ts','utf8');
assert.equal(adapter.INJECTION_FAIRY_LILY_ID,id);
assert.equal(adapter.INJECTION_FAIRY_LILY_KONAMI_CID,5031);
assert.equal(adapter.INJECTION_FAIRY_LILY_LP_COST,2000);
assert.equal(adapter.INJECTION_FAIRY_LILY_ATK_BONUS,3000);
assert.equal(certifications.includes('"'+id+'"'),false,'Adapter-only card must not be certified by import.');
assert.equal(metadata.includes(id),false,'Adapter-only card must not enter metadata before handoff.');
assert.equal(getEnabledCardIds().includes(id),false);
assert.equal(getDuelCard(id),undefined);
assert.equal(getPlayableCard(id),undefined);
assert.equal(evidence.card.id,id);
assert.equal(evidence.card.konamiCid,5031);
assert.equal(evidence.testPlan.plannedScenarios>=40,true);
assert.equal(results.scenarioCount>=40,true);
assert.equal(results.passed,results.scenarioCount,'All focused scenarios must pass.');
assert.equal(results.cardId,id);
assert.deepEqual(evidence.ownerRules,{mainDeckMin:20,mainDeckMax:30,extraDeckMax:5,monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,handLimit:6,handCheck:'End Phase'});
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/m744-injection-fairy-lily-audit.json',JSON.stringify({
 mission:'M744',cardId:id,scenarios:results.scenarioCount,passed:results.passed,
 inventoryChecks:results.inventoryChecks,handChecks:results.handChecks,
 engineCertifiedCards:969,newEngineCertifiedCards:0,adapterBehaviorVerifiedCards:1,
 inventoryGrants:0,certificationMutation:false
},null,2)+'\n');
console.log('M744 audit passed: '+results.passed+'/'+results.scenarioCount+' scenarios; adapter-only; 0 certifications; 0 inventory grants.');
