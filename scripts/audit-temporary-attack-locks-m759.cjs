const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m759-temporary-attack-locks.json','utf8'));
const ids=['72302403','58775978'];
assert.equal(evidence.mission,'M759');
assert.equal(evidence.cards.length,2);
assert.deepEqual(evidence.cards.map(c=>c.id),ids);
assert.ok(evidence.cards.every(c=>c.admitted===false&&c.certified===false));
assert.equal(evidence.verification.newEngineCertifiedCards,0);
assert.equal(evidence.verification.automaticCertifications,0);
assert.equal(evidence.verification.inventoryGranted,0);
assert.equal(evidence.scope.resolverIntegration,false);
assert.equal(evidence.scope.discordIntegration,false);
assert.equal(evidence.scope.merge,false);
assert.equal(evidence.scope.deploy,false);
assert.equal(evidence.scenarioCount,20);
for(const [id,cid] of [['72302403',4354],['58775978',5120]]){
 assert.ok(evidence.sources.some(s=>s.publisher==='Konami Official Card Database'&&s.url.includes('cid='+cid)));
}
const certText=fs.readFileSync('src/cardCertifications.ts','utf8');
const certIds=[...certText.matchAll(/^\s*"(\d{8})"\s*:/gm)].map(m=>m[1]);
assert.equal(new Set(certIds).size,certIds.length);
assert.equal(certIds.length,evidence.catalogAtStart.engineCertifiedCards);
assert.equal(certIds.length,959,'Use explicit certificate objects, not the release allowlist.');
const releaseText=fs.readFileSync('src/releasedCardIds.ts','utf8');
const releaseIds=[...releaseText.matchAll(/"(\d{8})"/g)].map(m=>m[1]);
assert.equal(new Set(releaseIds).size,releaseIds.length);
assert.equal(releaseIds.length,evidence.catalogAtStart.releasedAllowlistIds);
assert.equal(releaseIds.length,969);
for(const id of ids){
 assert.ok(!certIds.includes(id));
 assert.ok(!releaseIds.includes(id));
 for(const file of ['src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts'])assert.ok(!fs.readFileSync(file,'utf8').includes(id),'Unexpected admission in '+file);
}
function scan(dir){
 if(!fs.existsSync(dir))return [];
 return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  const full=path.join(dir,entry.name);
  return entry.isDirectory()?scan(full):entry.isFile()&&entry.name.endsWith('.ts')?[full]:[];
 });
}
for(const file of scan('src/generated'))for(const id of ids)assert.ok(!fs.readFileSync(file,'utf8').includes(id),'Unexpected generated metadata in '+file);
const tests=fs.readFileSync('tests/turnCountAttackLockTagAdapter.test.cjs','utf8');
assert.ok((tests.match(/\btest\(/g)||[]).length>=evidence.scenarioCount);
const runPath='coordination/runs/work-202612011637-0300-M759.json';
if(fs.existsSync(runPath)){
 const run=JSON.parse(fs.readFileSync(runPath,'utf8'));
 assert.equal(run.runId,evidence.runId);
 assert.deepEqual(run.cardIds,ids);
 assert.equal(run.counts.engineCertifiedCards,959);
 assert.equal(run.counts.inventoryGrants,0);
}
const base=process.env.M759_BASE_SHA;
if(base){
 const {execFileSync}=require('node:child_process');
 const changed=execFileSync('git',['diff','--name-only',base+'...HEAD'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
 const allowed=new Set([
  'src/turnCountAttackLockTagAdapter.ts',
  'tests/turnCountAttackLockTagAdapter.test.cjs',
  'docs/evidence/m759-temporary-attack-locks.json',
  'scripts/audit-temporary-attack-locks-m759.cjs',
  '.github/workflows/m759-temporary-attack-locks.yml',
  runPath
 ]);
 for(const file of changed)assert.ok(allowed.has(file),'Unexpected changed path: '+file);
}
console.log('M759 audit passed: 959 explicit certificates, 969 allowlist IDs, 2 cards not admitted, zero inventory grants.');
