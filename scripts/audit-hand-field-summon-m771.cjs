const fs=require('node:fs');
const read=path=>fs.readFileSync(path,'utf8');
const source=read('src/handFieldSummonConditionTagAdapter.ts');
const tests=read('tests/handFieldSummonConditionTagAdapter.test.cjs');
const evidence=JSON.parse(read('docs/evidence/m771-hand-field-summons.json'));
const run=JSON.parse(read('coordination/runs/work-20261202T065300-0300-M771.json'));
const ids=['66362965','16589042'];
for(const id of ids){
 if(!source.includes(id))throw new Error('Passcode ausente do adapter: '+id);
 for(const path of ['src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts','src/cardCertifications.ts','src/releasedCardIds.ts']){
  if(read(path).includes(id))throw new Error('Admissão central não autorizada: '+id+' em '+path);
 }
}
const staticScenarios=(tests.match(/scenario\('/g)||[]).length;
const generatedSeatScenarios=tests.includes('for(const seat of [0,1,2,3])scenariosForFiend()')?4:0;
const generatedCountScenarios=tests.includes('for(const [own,opponent] of [[0,0]')?10:0;
const scenarioCount=staticScenarios+generatedSeatScenarios+generatedCountScenarios;
if(scenarioCount<60)throw new Error('Menos de 60 cenários comportamentais: '+scenarioCount);
for(const token of ['evaluateFiendMegacyber','evaluateSwiftGaia','targetBindingValid','assertHandFieldSummonRules','tributeCount:0','handForSeat']){
 if(!source.includes(token))throw new Error('Adapter sem guarda de comportamento: '+token);
}
if(evidence.cards.map(c=>c.id).sort().join(',')!==ids.slice().sort().join(','))throw new Error('IDs de evidência não correspondem ao escopo.');
if(evidence.counts.engineCertifiedCards!==969||evidence.counts.releasedAllowlistIds!==969||
 evidence.counts.newEngineCertifiedCards!==0||evidence.counts.inventoryGrants!==0)throw new Error('Contagens centrais ou inventário alterados indevidamente.');
if(evidence.verification.scenarioCount!==scenarioCount)throw new Error('Contagem de cenários divergente: '+scenarioCount);
if(run.mission!=='M771'||run.cardIds.slice().sort().join(',')!==ids.slice().sort().join(','))throw new Error('Checkpoint não corresponde ao lote.');
if(evidence.verification.status==='pending-focused-ci'){
 if(evidence.counts.adapterBehaviorVerifiedCards!==0||evidence.verification.verifiedScenarios!==0)throw new Error('Cenários pendentes não podem ser certificados.');
}else if(evidence.verification.status==='focused-ci-green'){
 if(evidence.counts.adapterBehaviorVerifiedCards!==2||evidence.verification.verifiedScenarios<60)throw new Error('CI verde sem evidência comportamental completa.');
}else throw new Error('Estado de verificação desconhecido.');
console.log(JSON.stringify({mission:'M771',staticScenarios,generatedSeatScenarios,generatedCountScenarios,scenarioCount,
 adapterBehaviorVerifiedCards:evidence.counts.adapterBehaviorVerifiedCards,
 engineCertifiedCards:evidence.counts.engineCertifiedCards,releasedAllowlistIds:evidence.counts.releasedAllowlistIds,
 inventoryGrants:evidence.counts.inventoryGrants,status:evidence.verification.status},null,2));
