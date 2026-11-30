'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const adapter=require('../dist/stealthBirdTagAdapter');
const {getEnabledCardIds,getDuelCard}=require('../dist/effectRegistry');
const id='03510565';
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m743-stealth-bird.json','utf8'));
const results=JSON.parse(fs.readFileSync('artifacts/m743-stealth-bird-results.json','utf8'));
const certifications=fs.readFileSync('src/cardCertifications.ts','utf8');
const metadata=fs.readFileSync('src/cardMetadata.ts','utf8');
assert.equal(adapter.STEALTH_BIRD_ID,id);
assert.equal(adapter.STEALTH_BIRD_KONAMI_CID,5882);
assert.equal(adapter.STEALTH_BIRD_FLIP_DAMAGE,1000);
assert.equal(certifications.includes('"'+id+'"'),false,'Adapter-only candidate must not be certified by import.');
assert.equal(metadata.includes(id),false,'Adapter-only candidate must not enter metadata before handoff.');
assert.equal(getEnabledCardIds().includes(id),false,'Candidate must remain outside the enabled registry.');
assert.equal(getDuelCard(id),undefined);
assert.equal(evidence.card.id,id);
assert.equal(evidence.card.konamiCid,5882);
assert.equal(evidence.testPlan.plannedScenarios>=30,true);
assert.equal(results.scenarioCount>=30,true);
assert.equal(results.passed,results.scenarioCount,'All focused scenarios must pass before evidence is accepted.');
assert.equal(results.cardId,id);
assert.deepEqual(evidence.ownerRules,{mainDeckMin:20,mainDeckMax:30,extraDeckMax:5,monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,handLimit:6,handCheck:'End Phase'});
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/m743-stealth-bird-audit.json',JSON.stringify({
 mission:'M743',cardId:id,scenarios:results.scenarioCount,passed:results.passed,
 inventoryChecks:results.inventoryChecks,engineCertifiedCards:969,newEngineCertifiedCards:0,
 adapterBehaviorVerifiedCards:1,inventoryGrants:0,certificationMutation:false
},null,2)+'\n');
console.log('M743 audit passed: '+results.passed+'/'+results.scenarioCount+' scenarios; adapter-only; 0 certifications; 0 inventory grants.');
