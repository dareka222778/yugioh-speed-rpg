const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(process.cwd(),file),'utf8');
const ids=['23289281','25109950'];
const centralFiles=[
 'src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts',
 'src/monsterEffects.ts','src/cardCertifications.ts','src/releasedCardIds.ts',
 'src/duelEngineCurrent.ts'
];
for(const id of ids)for(const file of centralFiles){
 assert.equal(read(file).includes(id),false,'M769 passcode promoted centrally without handoff: '+id+' in '+file);
}
const certificationIds=[...read('src/cardCertifications.ts').matchAll(/"([0-9]{8})"\\s*:\\s*\\{/g)].map(m=>m[1]);
const allowlistIds=[...read('src/releasedCardIds.ts').matchAll(/"([0-9]{8})"/g)].map(m=>m[1]);
assert.equal(new Set(certificationIds).size,969,'Unexpected explicit certification baseline');
assert.equal(new Set(allowlistIds).size,969,'Unexpected distribution allowlist baseline');
const tests=read('tests/karateAileAtkTagAdapter.test.cjs');
const scenarioCount=(tests.match(/^\\s*\\['/gm)||[]).length;
assert.equal(scenarioCount,91,'Expected 91 executable behavior scenarios');
assert.doesNotMatch(tests,/test\\.skip|test\\.todo|TODO/,'Skipped or TODO scenario found');
const adapter=read('src/karateAileAtkTagAdapter.ts');
for(const required of ['assertKarateAileTagRules','activateKarateMan','activateLittleSwordsman','sourceBinding','targetBindingValid','effectiveAtk','endPhase','inventorySnapshot','cost-unpaid']){
 assert.ok(adapter.includes(required),'Missing adapter contract: '+required);
}
const evidence=JSON.parse(read('docs/evidence/m769-karate-aile-atk.json'));
assert.equal(evidence.cards.length,2);
assert.deepEqual(evidence.cards.map(c=>c.passcode).sort(),ids.slice().sort());
assert.equal(evidence.behavior.scenarioCount,91);
assert.equal(evidence.counts.engineCertifiedCards,969);
assert.equal(evidence.counts.releasedAllowlistIds,969);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.adapterBehaviorVerifiedCards,2);
assert.equal(evidence.counts.adapterBehaviorScenarios,91);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.ownerRules.mainDeckMin,20);
assert.equal(evidence.ownerRules.mainDeckMax,30);
assert.equal(evidence.ownerRules.handLimit,6);
assert.equal(evidence.ownerRules.handCheck,'End Phase');
assert.equal(evidence.ownerRules.monsterZones,3);
assert.equal(evidence.ownerRules.spellTrapZones,3);
assert.equal(evidence.ownerRules.extraDeckMax,5);
assert.equal(evidence.integration.adapterOnly,true);
assert.equal(evidence.integration.centralResolverModified,false);
assert.equal(evidence.integration.cardCertificationsModified,false);
assert.equal(evidence.production.discordLive,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
console.log(JSON.stringify({mission:'M769',passcodes:ids,scenarioCount,engineCertifiedCards:new Set(certificationIds).size,
 releasedAllowlistIds:new Set(allowlistIds).size,adapterBehaviorVerifiedCards:2,newEngineCertifiedCards:0,
 centralAdmission:false,inventoryGrants:0,adapterOnly:true},null,2));
