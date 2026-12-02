const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const base=process.env.M765_BASE_SHA;
assert.ok(base,'M765_BASE_SHA is required');
const allowed=new Set([
 'src/battleDestroyedSwarmerTagAdapter.ts',
 'tests/battleDestroyedSwarmerTagAdapter.test.cjs',
 'docs/evidence/m765-battle-destroyed-swarmers.json',
 'scripts/audit-battle-destroyed-swarmers-m765.cjs',
 '.github/workflows/m765-battle-destroyed-swarmers.yml'
]);
const changed=execFileSync('git',['diff','--name-only',base+'...HEAD'],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
assert.ok(changed.length>=5,'expected the five isolated M765 paths');
for(const path of changed)assert.ok(allowed.has(path),'unexpected path outside M765 scope: '+path);
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m765-battle-destroyed-swarmers.json','utf8'));
const tests=fs.readFileSync('tests/battleDestroyedSwarmerTagAdapter.test.cjs','utf8');
const scenarios=(tests.match(/\btest\(/g)||[]).length;
assert.equal(evidence.mission,'M765');
assert.deepEqual(evidence.cardIds,['95178994','22567609']);
assert.equal(evidence.counts.adapterBehaviorVerifiedCards,2);
assert.equal(evidence.counts.adapterBehaviorScenarios,scenarios);
assert.ok(scenarios>=50,'at least fifty focused behavior scenarios are required');
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
assert.equal(evidence.tests.discordLive,false);
const cert=fs.readFileSync('src/cardCertifications.ts','utf8');
const allow=fs.readFileSync('src/releasedCardIds.ts','utf8');
const certCount=(cert.match(/"\d{8}"\s*:/g)||[]).length;
const allowCount=(allow.match(/"\d{8}"/g)||[]).length;
assert.equal(evidence.counts.engineCertifiedCards,certCount);
assert.equal(evidence.counts.releasedAllowlistIds,allowCount);
for(const id of evidence.cardIds){
 assert.ok(!cert.includes('"'+id+'"'),'card must not be certified by this adapter');
 assert.ok(!allow.includes('"'+id+'"'),'card must not be released by this adapter');
 let matches='';
 try{matches=execFileSync('git',['grep','-n',id,'--','src'],{encoding:'utf8'});}
 catch(error){if(error.status!==1)throw error;}
 const other=matches.split(/\r?\n/).filter(Boolean).filter(line=>!line.startsWith('src/battleDestroyedSwarmerTagAdapter.ts:'));
 assert.equal(other.length,0,'passcode leaked into central source files');
}
const adapter=fs.readFileSync('src/battleDestroyedSwarmerTagAdapter.ts','utf8');
assert.match(adapter,/battleDestroyedSwarmerDecision/);
assert.match(adapter,/battleDestroyedSwarmerSelectionDecision/);
assert.match(adapter,/battleDestroyedSwarmerSummonBindingValid/);
assert.match(adapter,/resolutionOrder:\['mandatory-lp-change','optional-summon-selection'\]/);
assert.match(adapter,/privateToSeat/);
assert.match(adapter,/rules\.handCheck!=='end'/);
assert.doesNotMatch(adapter,/grantInventory|grantCard|addInventory/i);
console.log(JSON.stringify({mission:'M765',changedFiles:changed,scenarios,engineCertifiedCards:certCount,releasedAllowlistIds:allowCount,adapterBehaviorVerifiedCards:2,newEngineCertifiedCards:0,inventoryGrants:0},null,2));
