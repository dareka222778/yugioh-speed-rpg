const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m757-anti-spell-fragrance.json','utf8'));
const id='58921041';
assert.equal(evidence.mission,'M757');
assert.equal(evidence.cards.length,1);
assert.equal(evidence.cards[0].id,id);
assert.equal(evidence.cards[0].admitted,false);
assert.equal(evidence.cards[0].certified,false);
assert.equal(evidence.verification.newEngineCertifiedCards,0);
assert.equal(evidence.verification.automaticCertifications,0);
assert.equal(evidence.verification.inventoryGranted,0);
assert.equal(evidence.scope.resolverIntegration,false);
assert.equal(evidence.scope.discordIntegration,false);
assert.equal(evidence.scope.merge,false);
assert.equal(evidence.scope.deploy,false);
assert.ok(evidence.scenarioCount>=18);
assert.ok(evidence.sources.some(s=>s.publisher==='Konami Official Card Database'&&s.url.includes('cid=5008')));
const certText=fs.readFileSync('src/cardCertifications.ts','utf8');
const certIds=[...certText.matchAll(/^\s*"(\d{8})"\s*:/gm)].map(m=>m[1]);
assert.equal(new Set(certIds).size,certIds.length);
assert.equal(certIds.length,evidence.catalogAtStart.engineCertifiedCards);
assert.equal(certIds.length,959,'Use the explicit certificate object, not the release allowlist, as the certified count.');
const releaseText=fs.readFileSync('src/releasedCardIds.ts','utf8');
const releaseIds=[...releaseText.matchAll(/"(\d{8})"/g)].map(m=>m[1]);
assert.equal(new Set(releaseIds).size,releaseIds.length);
assert.equal(releaseIds.length,evidence.catalogAtStart.releasedAllowlistIds);
assert.ok(!certIds.includes(id));
assert.ok(!releaseIds.includes(id));
for(const file of ['src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts']){
 assert.ok(!fs.readFileSync(file,'utf8').includes(id),'Unexpected card admission in '+file);
}
function scan(dir){
 if(!fs.existsSync(dir))return [];
 return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  const full=path.join(dir,entry.name);
  return entry.isDirectory()?scan(full):entry.isFile()&&entry.name.endsWith('.ts')?[full]:[];
 });
}
for(const file of scan('src/generated'))assert.ok(!fs.readFileSync(file,'utf8').includes(id),'Unexpected generated metadata in '+file);
const testText=fs.readFileSync('tests/antiSpellFragranceTagAdapter.test.cjs','utf8');
assert.ok((testText.match(/\btest\(/g)||[]).length>=evidence.scenarioCount);
const runFile='coordination/runs/work-20261201T155843-0300-M757.json';
if(fs.existsSync(runFile)){
 const run=JSON.parse(fs.readFileSync(runFile,'utf8'));
 assert.equal(run.runId,evidence.runId);
 assert.equal(run.cardIds[0],id);
 assert.equal(run.counts.engineCertifiedCards,959);
 assert.equal(run.counts.inventoryGrants,0);
}
const base=process.env.M757_BASE_SHA;
if(base){
 const {execFileSync}=require('node:child_process');
 const changed=execFileSync('git',['diff','--name-only',base+'...HEAD'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
 const allowed=new Set([
  'src/antiSpellFragranceTagAdapter.ts',
  'tests/antiSpellFragranceTagAdapter.test.cjs',
  'docs/evidence/m757-anti-spell-fragrance.json',
  'scripts/audit-anti-spell-fragrance-m757.cjs',
  '.github/workflows/m757-anti-spell-fragrance.yml',
  runFile
 ]);
 for(const file of changed)assert.ok(allowed.has(file),'Unexpected changed path: '+file);
}
console.log('M757 audit passed: 959 explicit certificates, 969 release allowlist IDs, 1 adapter card not admitted, zero inventory grants.');
