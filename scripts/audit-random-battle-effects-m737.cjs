const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {enabledCardIds,getPlayableCard}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/evidence/m737-random-battle-effects.json'),'utf8'));
const results=JSON.parse(fs.readFileSync(path.join(__dirname,'../artifacts/m737-random-battle-effects-results.json'),'utf8'));
assert.equal(results.mission,'M737');
assert.equal(results.scenarioCount,evidence.scenarioCount);
assert.equal(results.completed,results.scenarioCount);
assert.equal(results.failed,0);
assert.ok(results.inventoryConservationChecks>=4);
assert.equal(results.noInventoryGrants,true);
assert.equal(results.physicalInventoryConserved,true);
assert.equal(results.certification,'not-certified');
assert.equal(results.integration,'isolated-adapter-only');
assert.equal(results.random,'persisted HMAC-SHA256; no seed exposed');
for(const id of ['64538655','46303688']){
 assert.equal(enabledCardIds.includes(id),false,'Carta não pode entrar no catálogo nesta etapa: '+id);
 assert.equal(getPlayableCard(id),undefined,'Carta não pode ser liberada nesta etapa: '+id);
}
const source=fs.readFileSync(path.join(__dirname,'../src/randomBattleEffectsTagAdapter.ts'),'utf8');
assert.equal(source.includes('Math.random'),false,'Sorteios do efeito não podem usar Math.random.');
assert.equal(source.includes('randomIndex(randomStream(session.duel)'),true,'O sorteio deve usar o fluxo HMAC persistido.');
console.log(JSON.stringify({
 mission:'M737',scenarioCount:results.scenarioCount,completed:results.completed,
 inventoryConservationChecks:results.inventoryConservationChecks,inventoryGrants:0,
 engineCertifications:0,cardsStillDisabled:2,random:'hmac-sha256-v1'
},null,2));
