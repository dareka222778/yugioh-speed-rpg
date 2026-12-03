const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const registry=require('../dist/effectRegistry');
const {cardCertifications}=require('../dist/cardCertifications');
const {releasedCardIds}=require('../dist/releasedCardIds');

const ids=['00062121','29155212'];
const testPath=path.join(__dirname,'..','tests','castlePumpkingTagAdapter.test.cjs');
const sourcePath=path.join(__dirname,'..','src','castlePumpkingTagAdapter.ts');
const suite=fs.readFileSync(testPath,'utf8');
const source=fs.readFileSync(sourcePath,'utf8');
const scenarioCount=(suite.match(/^\s*\['/gm)||[]).length;
assert.ok(scenarioCount>=60,'M774 precisa de pelo menos 60 cenários nomeados.');
assert.doesNotMatch(source,/stepTagDuel|createTagDuel|grantInventory|grantCard|INSERT\s+INTO/i,
 'O adapter não pode executar ações do duelo nem conceder inventário.');

for(const id of ids){
 assert.equal(registry.engineCard(id),undefined,'A carta não deve ser promovida ao catálogo por este adapter: '+id);
 assert.equal(registry.getPlayableCard(id),undefined,'A carta não deve ser distribuída: '+id);
 assert.equal(registry.getEffect(id),undefined,'A carta não deve entrar no resolver central: '+id);
 assert.equal(Object.hasOwn(cardCertifications,id),false,'A carta não deve receber certificado de engine automaticamente: '+id);
 assert.equal(releasedCardIds.has(id),false,'A carta não deve entrar na allowlist: '+id);
}
const result={
 mission:'M774',
 status:'adapter-behavior-suite-present; engine-admission-unchanged',
 cardIds:ids,
 engineCatalogCards:registry.engineCatalog.length,
 explicitEngineCertificates:Object.keys(cardCertifications).length,
 releasedAllowlistIds:releasedCardIds.size,
 adapterBehaviorCandidates:ids.length,
 namedBehaviorScenarios:scenarioCount,
 newEngineCertificates:0,
 inventoryGrants:0,
 centralResolverModified:false
};
console.log(JSON.stringify(result,null,2));
