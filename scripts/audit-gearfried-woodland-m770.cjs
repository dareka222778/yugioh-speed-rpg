const fs=require('node:fs');
const read=path=>fs.readFileSync(path,'utf8');
const source=read('src/gearfriedWoodlandEquipTagAdapter.ts');
const tests=read('tests/gearfriedWoodlandEquipTagAdapter.test.cjs');
const evidence=JSON.parse(read('docs/evidence/m770-gearfried-woodland.json'));
const run=JSON.parse(read('coordination/runs/work-20261202T063308-0300-M770.json'));
const ids=['00423705','06979239'];
for(const id of ids){
 if(!source.includes(id))throw new Error('Passcode ausente do adapter: '+id);
 for(const path of ['src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts','src/cardCertifications.ts','src/releasedCardIds.ts']){
  if(read(path).includes(id))throw new Error('Admissão central não autorizada: '+id+' em '+path);
 }
}
const scenarioCount=(tests.match(/scenario\('/g)||[]).length;
if(scenarioCount<60)throw new Error('Menos de 60 cenários comportamentais: '+scenarioCount);
if(!source.includes('targetBindingValid')||!source.includes('recordWoodlandCostPayment')||
 !source.includes('assertGearfriedWoodlandTagRules')||!source.includes('replayed'))throw new Error('Adapter sem guardas de identidade/custo/idempotência.');
if(evidence.cards.map(c=>c.id).sort().join(',')!==ids.slice().sort().join(','))throw new Error('IDs de evidência não correspondem ao escopo.');
if(evidence.counts.engineCertifiedCards!==969||evidence.counts.releasedAllowlistIds!==969||
 evidence.counts.newEngineCertifiedCards!==0||evidence.counts.inventoryGrants!==0)throw new Error('Contagens centrais ou inventário alterados indevidamente.');
if(run.mission!=='M770'||run.cardIds.slice().sort().join(',')!==ids.slice().sort().join(','))throw new Error('Checkpoint não corresponde ao lote.');
if(evidence.verification.status==='pending-focused-ci'){
 if(evidence.counts.adapterBehaviorVerifiedCards!==0||evidence.verification.verifiedScenarios!==0)throw new Error('Cenários pendentes não podem ser contados como certificados.');
}else if(evidence.verification.status==='focused-ci-green'){
 if(evidence.counts.adapterBehaviorVerifiedCards!==2||evidence.verification.verifiedScenarios<60)throw new Error('CI verde sem evidência comportamental completa.');
}else throw new Error('Estado de verificação desconhecido.');
console.log(JSON.stringify({mission:'M770',scenarioCount,adapterBehaviorVerifiedCards:evidence.counts.adapterBehaviorVerifiedCards,
 engineCertifiedCards:evidence.counts.engineCertifiedCards,releasedAllowlistIds:evidence.counts.releasedAllowlistIds,
 inventoryGrants:evidence.counts.inventoryGrants,status:evidence.verification.status},null,2));
