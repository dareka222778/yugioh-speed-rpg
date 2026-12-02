const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const base=process.env.M762_BASE_SHA;
assert.ok(base,'M762_BASE_SHA is required');
const allowed=new Set(['src/lpFusionSummonTagAdapter.ts','tests/lpFusionSummonTagAdapter.test.cjs','docs/evidence/m762-lp-fusion-summon.json','scripts/audit-lp-fusion-summon-m762.cjs','.github/workflows/m762-lp-fusion-summon.yml']);
const changed=execFileSync('git',['diff','--name-only',base+'...HEAD'],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
assert.ok(changed.length>=5);
for(const path of changed)assert.ok(allowed.has(path),'unexpected shared path: '+path);
const e=JSON.parse(fs.readFileSync('docs/evidence/m762-lp-fusion-summon.json','utf8'));
const tests=fs.readFileSync('tests/lpFusionSummonTagAdapter.test.cjs','utf8');
const scenarios=(tests.match(/\btest\(/g)||[]).length;
assert.equal(e.mission,'M762');assert.deepEqual(e.cardIds,['34206604','14644902']);
assert.equal(e.counts.adapterBehaviorVerifiedCards,2);assert.equal(e.counts.adapterBehaviorScenarios,scenarios);
assert.ok(scenarios>=50);assert.equal(e.counts.inventoryGrants,0);assert.equal(e.counts.newEngineCertifiedCards,0);
assert.equal(e.production.merge,false);assert.equal(e.production.deploy,false);assert.equal(e.tests.discordLive,false);
const cert=fs.readFileSync('src/cardCertifications.ts','utf8'),allow=fs.readFileSync('src/releasedCardIds.ts','utf8');
const certCount=(cert.match(/"\\d{8}"\\s*:/g)||[]).length,allowCount=(allow.match(/"\\d{8}"/g)||[]).length;
assert.equal(e.counts.engineCertifiedCards,certCount);assert.equal(e.counts.releasedAllowlistIds,allowCount);
for(const id of e.cardIds){
 assert.ok(!cert.includes('"'+id+'"'));assert.ok(!allow.includes('"'+id+'"'));
 let matches='';try{matches=execFileSync('git',['grep','-n',id,'--','src'],{encoding:'utf8'});}catch(err){if(err.status!==1)throw err;}
 const other=matches.split(/\r?\n/).filter(Boolean).filter(line=>!line.startsWith('src/lpFusionSummonTagAdapter.ts:'));
 assert.equal(other.length,0,'passcode leaked into central source metadata');
}
const adapter=fs.readFileSync('src/lpFusionSummonTagAdapter.ts','utf8');
assert.match(adapter,/monsterType==='fusion'/);assert.match(adapter,/Array\.isArray\(card\.fusion\)/);
assert.doesNotMatch(adapter,/grantInventory|grantCard|addInventory/i);
console.log(JSON.stringify({mission:'M762',changedFiles:changed,scenarios,engineCertifiedCards:certCount,releasedAllowlistIds:allowCount,adapterBehaviorVerifiedCards:2,newEngineCertifiedCards:0,inventoryGrants:0},null,2));