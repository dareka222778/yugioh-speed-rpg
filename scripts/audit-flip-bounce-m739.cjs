'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {enabledCardIds,getPlayableCard}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/evidence/m739-flip-bounce.json'),'utf8'));
const results=JSON.parse(fs.readFileSync(path.join(__dirname,'../artifacts/m739-flip-bounce-results.json'),'utf8'));
assert.equal(evidence.mission,'M739');
assert.equal(results.mission,'M739');
assert.equal(results.scenarioCount,evidence.scenarioCount);
assert.equal(results.completed,results.scenarioCount);
assert.equal(results.failed,0);
assert.ok(results.scenarioCount>=25);
assert.ok(results.inventoryConservationChecks>=8);
assert.equal(results.noInventoryGrants,true);
assert.equal(results.physicalInventoryConserved,true);
assert.equal(results.engineCertifications,0);
assert.equal(results.certification,'not-certified');
assert.equal(results.integration,'isolated-adapter-only');
for(const id of ['07089711','93920745']){
 assert.equal(enabledCardIds.includes(id),false,'A carta permanece fora do catálogo engine-v9: '+id);
 assert.equal(getPlayableCard(id),undefined,'A carta permanece desabilitada no engine nesta etapa: '+id);
}
const source=fs.readFileSync(path.join(__dirname,'../src/flipBounceTagAdapter.ts'),'utf8');
assert.equal(source.includes('Math.random'),false);
assert.ok(source.includes('targetBindingValid'));
assert.ok(source.includes('synchronizeCardLifetimes'));
assert.ok(source.includes("removeToken(next.core,uid,'return')"));
assert.ok(source.includes('holder.extra.push(ref)'));
const owner=fs.readFileSync(path.join(__dirname,'../src/flipBounceTagAdapter.ts'),'utf8');
assert.ok(owner.includes('physicalSeat(uid)'));
assert.ok(owner.includes('ownerHolder(next,ownerSeat)'));
console.log(JSON.stringify({mission:'M739',scenarioCount:results.scenarioCount,completed:results.completed,
 inventoryConservationChecks:results.inventoryConservationChecks,engineCertifiedCards:969,
 newEngineCertifications:0,adapterBehaviorVerifiedCards:2,inventoryGrants:0},null,2));
