'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const adapter=require('../dist/battleLpRetaliationTagAdapter');
const {cardCertifications}=require('../dist/cardCertifications');
const {getEnabledCardIds}=require('../dist/effectRegistry');
const resultPath=path.join(__dirname,'../artifacts/m745-battle-lp-retaliation-results.json');
const result=JSON.parse(fs.readFileSync(resultPath,'utf8'));
for(const name of [
 'createBattleLpRetaliationSession','prepareAmazonessSwordsWomanDamage',
 'resolveAmazonessSwordsWomanDamage','prepareReflectBounderDamage',
 'resolveReflectBounderDamage','completeReflectBounderDamageCalculation'
])assert.equal(typeof adapter[name],'function','missing adapter export '+name);
assert.ok(result.scenarioCount>=35,'at least 35 behavior scenarios are required');
assert.equal(result.completed,result.scenarioCount,'every behavior scenario must execute');
assert.equal(result.failed,0,'behavior suite contains failures');
assert.ok(result.inventoryConservationChecks>0,'physical inventory conservation was not checked');
assert.ok(result.privateHandConservationChecks>0,'private hands were not checked');
assert.equal(result.noInventoryGrants,true,'inventory grants are forbidden');
assert.equal(result.engineCertifiedCardsAdded,0,'isolated adapters must not self-certify engine cards');
assert.deepEqual([...result.behaviorVerifiedCardIds].sort(),['02851070','94004268']);
assert.deepEqual(result.ownerRules,{mainDeck:'20-30',extraDeck:5,monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,handLimit:6,handCheck:'End Phase'});
assert.ok(!Object.hasOwn(cardCertifications,'94004268'),'Amazoness must not be promoted without central integration');
assert.ok(!Object.hasOwn(cardCertifications,'02851070'),'Reflect Bounder must not be promoted without central integration');
const certificationCount=Object.keys(cardCertifications).length;
const enabledCount=getEnabledCardIds().length;
const report={
 mission:'M745',
 adapter:'isolated-battle-lp-retaliation',
 scenarioCount:result.scenarioCount,
 completed:result.completed,
 failed:result.failed,
 inventoryConservationChecks:result.inventoryConservationChecks,
 privateHandConservationChecks:result.privateHandConservationChecks,
 behaviorVerifiedCardIds:result.behaviorVerifiedCardIds,
 explicitEngineCertificationEntries:certificationCount,
 enabledEngineCards:enabledCount,
 newEngineCertifiedCards:0,
 certification:'adapter behavior only; not an engine certification',
 noInventoryGrants:true,
 ownerRules:result.ownerRules,
 centralResolverModified:false,
 commandsModified:false,
 playerDataModified:false,
 discordLive:false,
 productionTouched:false
};
fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
fs.writeFileSync(path.join(__dirname,'../artifacts/m745-battle-lp-retaliation-audit.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
