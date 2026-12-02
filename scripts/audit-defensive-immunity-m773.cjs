const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const registry=require('../dist/effectRegistry');
const {cardCertifications}=require('../dist/cardCertifications');
const {releasedCardIds}=require('../dist/releasedCardIds');

const ids=['09633505','50939127','95515060'];
const excluded=new Set(['guardianKayestDifferentDimensionTagAdapter.ts']);
const root=path.join(__dirname,'..','src');
function walk(dir){
 return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  const full=path.join(dir,entry.name);
  if(entry.isDirectory())return walk(full);
  return entry.isFile()&&entry.name.endsWith('.ts')&&!excluded.has(entry.name)?[full]:[];
 });
}
const sourceFiles=walk(root);
for(const id of ids){
 const hits=sourceFiles.filter(file=>fs.readFileSync(file,'utf8').includes(id));
 assert.deepEqual(hits,[],'Passcode '+id+' vazou para metadata/definitions/registry/certificates ou outro módulo central.');
 assert.equal(registry.engineCatalog.some(card=>card.id===id),false,'Passcode '+id+' não pode entrar no catálogo nesta missão.');
 assert.equal(Object.hasOwn(cardCertifications,id),false,'Passcode '+id+' não pode receber certificado por importação.');
 assert.equal(releasedCardIds.has(id),false,'Passcode '+id+' não pode entrar na allowlist de distribuição.');
}
assert.equal(registry.engineCatalog.length,969,'Snapshot de catálogo mudou; revisar a contagem antes de aceitar a evidência.');
assert.equal(Object.keys(cardCertifications).length,969,'Contagem de certificados explícitos mudou; revisar a evidência.');
assert.equal(releasedCardIds.size,969,'Allowlist mudou; revisar a evidência.');
console.log(JSON.stringify({
 audit:'passed',
 engineCatalogCards:registry.engineCatalog.length,
 explicitCardCertificates:Object.keys(cardCertifications).length,
 releasedAllowlistIds:releasedCardIds.size,
 excludedCandidateIds:ids,
 newEngineCertifiedCards:0,
 inventoryGrants:0
},null,2));
