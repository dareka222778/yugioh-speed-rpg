const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const base=process.env.M764_BASE_SHA;
assert.ok(base,'M764_BASE_SHA is required');
const allowed=new Set([
 'src/guardianSphinxTagAdapter.ts',
 'tests/guardianSphinxTagAdapter.test.cjs',
 'docs/evidence/m764-guardian-sphinx.json',
 'scripts/audit-guardian-sphinx-m764.cjs',
 '.github/workflows/m764-guardian-sphinx.yml'
]);
const changed=execFileSync('git',['diff','--name-only',base+'...HEAD'],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
assert.ok(changed.length>=5,'expected the five isolated implementation paths');
for(const path of changed)assert.ok(allowed.has(path),'unexpected path outside M764 scope: '+path);
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m764-guardian-sphinx.json','utf8'));
const tests=fs.readFileSync('tests/guardianSphinxTagAdapter.test.cjs','utf8');
const scenarios=(tests.match(/\btest\(/g)||[]).length;
assert.equal(evidence.mission,'M764');
assert.deepEqual(evidence.cardIds,['40659562']);
assert.equal(evidence.counts.adapterBehaviorVerifiedCards,1);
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
 const other=matches.split(/\r?\n/).filter(Boolean).filter(line=>!line.startsWith('src/guardianSphinxTagAdapter.ts:'));
 assert.equal(other.length,0,'passcode leaked into central source files');
}
const adapter=fs.readFileSync('src/guardianSphinxTagAdapter.ts','utf8');
assert.match(adapter,/guardianSphinxFlipSummonDecision/);
assert.match(adapter,/guardianSphinxSetDecision/);
assert.match(adapter,/guardianSphinxReturnBindingValid/);
assert.match(adapter,/destination:'remove-token'/);
assert.match(adapter,/targetBindingValid/);
assert.match(adapter,/rules\.handCheck!=='end'/);
assert.doesNotMatch(adapter,/grantInventory|grantCard|addInventory/i);
console.log(JSON.stringify({
 mission:'M764',changedFiles:changed,scenarios,engineCertifiedCards:certCount,
 releasedAllowlistIds:allowCount,adapterBehaviorVerifiedCards:1,newEngineCertifiedCards:0,inventoryGrants:0
},null,2));
