const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=(file)=>fs.readFileSync(path.join(process.cwd(),file),'utf8');
const id='78636495';
const centralFiles=[
 'src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts',
 'src/cardCertifications.ts','src/releasedCardIds.ts','src/monsterEffects.ts',
 'src/duelEngineCurrent.ts'
];
for(const file of centralFiles)assert.equal(read(file).includes(id),false,'Passcode promoted into central engine: '+file);
const certificationText=read('src/cardCertifications.ts');
const allowlistText=read('src/releasedCardIds.ts');
const certificationIds=[...certificationText.matchAll(/"([0-9]{8})"\s*:\s*\{/g)].map(m=>m[1]);
const allowlistIds=[...allowlistText.matchAll(/"([0-9]{8})"/g)].map(m=>m[1]);
assert.equal(new Set(certificationIds).size,969,'Unexpected explicit certification baseline');
assert.equal(new Set(allowlistIds).size,969,'Unexpected distribution allowlist baseline');
const tests=read('tests/slateWarriorTagAdapter.test.cjs');
const scenarioCount=(tests.match(/\btest\(/g)||[]).length;
assert.equal(scenarioCount,70,'Expected 70 executable behavior scenarios');
assert.doesNotMatch(tests,/test\.skip|test\.todo|TODO/,'Skipped or TODO scenario found');
const adapter=read('src/slateWarriorTagAdapter.ts');
for(const required of ['assertSlateWarriorRules','slateWarriorFlipDecision','slateWarriorBattleDecision','targetBindingValid','atkDelta:500','defDelta:500','atkDelta:-500','defDelta:-500']){
 assert.ok(adapter.includes(required),'Missing adapter contract: '+required);
}
const evidence=JSON.parse(read('docs/evidence/m766-slate-warrior.json'));
assert.equal(evidence.card.passcode,id);
assert.equal(evidence.card.konamiId,5037);
assert.equal(evidence.behavior.scenarioCount,70);
assert.equal(evidence.counts.engineCertifiedCards,969);
assert.equal(evidence.counts.releasedAllowlistIds,969);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.integration.adapterOnly,true);
assert.equal(evidence.production.discordLive,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
console.log(JSON.stringify({
 mission:'M766',passcode:id,scenarioCount,
 engineCertifiedCards:new Set(certificationIds).size,
 releasedAllowlistIds:new Set(allowlistIds).size,
 centralAdmission:false,inventoryGrants:0,adapterOnly:true
},null,2));
