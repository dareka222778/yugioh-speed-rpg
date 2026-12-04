const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(process.cwd(),file),'utf8');
const ids=['85802526','64306248'];
const centralFiles=['src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts','src/monsterEffects.ts','src/cardCertifications.ts','src/releasedCardIds.ts','src/duelEngineCurrent.ts'];
for(const file of centralFiles)for(const id of ids)assert.equal(read(file).includes(id),false,'Passcode promoted into central engine: '+id+' / '+file);
const certificationIds=[...read('src/cardCertifications.ts').matchAll(/"([0-9]{8})"\s*:\s*\{/g)].map(m=>m[1]);
const allowlistIds=[...read('src/releasedCardIds.ts').matchAll(/"([0-9]{8})"/g)].map(m=>m[1]);
assert.equal(new Set(certificationIds).size,969,'Unexpected explicit certification baseline');
assert.equal(new Set(allowlistIds).size,969,'Unexpected distribution allowlist baseline');
const tests=read('tests/lpGainTriggersTagAdapter.test.cjs');
const scenarioCount=(tests.match(/\btest\(/g)||[]).length;
assert.equal(scenarioCount,69,'Expected 69 executable behavior scenarios');
assert.doesNotMatch(tests,/test\.skip|test\.todo|TODO/,'Skipped or TODO scenario found');
const adapter=read('src/lpGainTriggersTagAdapter.ts');
for(const required of ['assertLpGainTagRules','cureMermaidStandbyDecision','skullMarkLadybugGraveDecision','targetBindingValid','lpDelta:800','lpDelta:1000','physicalSeat','standbyKey']){
 assert.ok(adapter.includes(required),'Missing adapter contract: '+required);
}
const evidence=JSON.parse(read('docs/evidence/m767-lp-gain-triggers.json'));
assert.equal(evidence.cards.length,2);
assert.deepEqual(evidence.cards.map(c=>c.passcode).sort(),ids.slice().sort());
assert.equal(evidence.behavior.scenarioCount,69);
assert.equal(evidence.counts.engineCertifiedCards,969);
assert.equal(evidence.counts.releasedAllowlistIds,969);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.integration.adapterOnly,true);
assert.equal(evidence.production.discordLive,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
console.log(JSON.stringify({
 mission:'M767',passcodes:ids,scenarioCount,
 engineCertifiedCards:new Set(certificationIds).size,
 releasedAllowlistIds:new Set(allowlistIds).size,
 centralAdmission:false,inventoryGrants:0,adapterOnly:true
},null,2));
