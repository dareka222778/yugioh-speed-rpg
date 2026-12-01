const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m760-attack-declaration-defense.json','utf8'));
const ids=['36361633','98427577'];
assert.equal(evidence.mission,'M760');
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
for(const [id,cid] of [['36361633',6278],['98427577',7694]])assert.ok(evidence.sources.some(s=>s.publisher==='Konami Official Card Database'&&s.url.includes('cid='+cid)));
const certText=fs.readFileSync('src/cardCertifications.ts','utf8');
const certIds=[...certText.matchAll(/^\s*"(\d{8})"\s*:/gm)].map(m=>m[1]);
assert.equal(new Set(certIds).size,certIds.length);
assert.equal(certIds.length,evidence.catalogAtStart.engineCertifiedCards);
assert.equal(certIds.length,959);
const releaseText=fs.readFileSync('src/releasedCardIds.ts','utf8');
const releaseIds=[...releaseText.matchAll(/"(\d{8})"/g)].map(m=>m[1]);
assert.equal(new Set(releaseIds).size,releaseIds.length);
assert.equal(releaseIds.length,evidence.catalogAtStart.releasedAllowlistIds);
assert.equal(releaseIds.length,969);
for(const id of ids){
 assert.ok(!certIds.includes(id));assert.ok(!releaseIds.includes(id));
 for(const file of ['src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts'])assert.ok(!fs.readFileSync(file,'utf8').includes(id),'Unexpected admission in '+file);
}
function scan(dir){
 if(!fs.existsSync(dir))return [];
 return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  const full=path.join(dir,entry.name);
  return entry.isDirectory()?scan(full):entry.isFile()&&entry.name.endsWith('.ts')?[full]:[];
 });
}
for(const file of scan('src/generated'))for(const id of ids)assert.ok(!fs.readFileSync(file,'utf8').includes(id));
const tests=fs.readFileSync('tests/attackDeclarationDefenseTagAdapter.test.cjs','utf8');
assert.ok((tests.match(/\btest\(/g)||[]).length>=evidence.scenarioCount);
const runPath='coordination/runs/'+evidence.runId+'.json';
if(fs.existsSync(runPath)){
 const run=JSON.parse(fs.readFileSync(runPath,'utf8'));
 assert.equal(run.runId,evidence.runId);assert.deepEqual(run.cardIds,ids);
 assert.equal(run.counts.engineCertifiedCards,959);assert.equal(run.counts.inventoryGrants,0);
}
const base=process.env.M760_BASE_SHA;
if(base){
 const {execFileSync}=require('node:child_process');
 const changed=execFileSync('git',['diff','--name-only',base+'...HEAD'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
 const allowed=new Set([
  'src/attackDeclarationDefenseTagAdapter.ts',
  'tests/attackDeclarationDefenseTagAdapter.test.cjs',
  'docs/evidence/m760-attack-declaration-defense.json',
  'scripts/audit-attack-declaration-defense-m760.cjs',
  '.github/workflows/m760-attack-declaration-defense.yml',
  runPath
 ]);
 for(const file of changed)assert.ok(allowed.has(file),'Unexpected changed path: '+file);
}
console.log('M760 audit passed: 959 explicit certificates, 969 allowlist IDs, 2 cards not admitted, zero inventory grants.');
