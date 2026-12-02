const assert=require('node:assert/strict');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const read=file=>fs.readFileSync(file,'utf8');
const ids=['30314994','92755808'];
const centralFiles=[
 'src/cardMetadata.ts','src/effectDefinitions.ts','src/effectRegistry.ts',
 'src/monsterEffects.ts','src/cardCertifications.ts','src/releasedCardIds.ts',
 'src/duelEngineCurrent.ts'
];
for(const id of ids)for(const file of centralFiles){
 assert.equal(read(file).includes(id),false,'M772 passcode promovido centralmente sem handoff: '+id+' em '+file);
}
const {engineCatalog,enabledCardIds}=require('../dist/effectRegistry');
const {cardCertifications}=require('../dist/cardCertifications');
const {releasedCardIds}=require('../dist/releasedCardIds');
const catalogIds=new Set(engineCatalog.map(card=>card.id));
const explicitIds=Object.keys(cardCertifications);
const explicitCertificatesInCatalog=explicitIds.filter(id=>catalogIds.has(id)).length;
const scenarioCount=(read('tests/elementAttributeSynergyTagAdapter.test.cjs').match(/^\s*scenario\(/gm)||[]).length;
assert.ok(scenarioCount>=60,'M772 precisa de pelo menos 60 cenários comportamentais');
const tests=read('tests/elementAttributeSynergyTagAdapter.test.cjs');
assert.doesNotMatch(tests,/test\.skip|test\.todo|TODO/,'Cenário ignorado ou TODO encontrado');
const adapter=read('src/elementAttributeSynergyTagAdapter.ts');
for(const required of ['assertElementAttributeTagRules','evaluateAtk','recordElementDragonAttack',
 'revalidateElementDragonAttack','recordElementSaurusNegation','revalidateElementSaurusNegation',
 'inventorySnapshot','targetBindingValid','fieldHasAttribute']){
 assert.ok(adapter.includes(required),'Contrato ausente: '+required);
}
const evidence=JSON.parse(read('docs/evidence/m772-element-attribute-synergy.json'));
assert.equal(evidence.cards.length,2);
assert.deepEqual(evidence.cards.map(card=>card.passcode).sort(),ids.slice().sort());
assert.equal(evidence.behavior.scenarioCount,scenarioCount);
assert.equal(evidence.counts.engineCatalogCards,engineCatalog.length);
assert.equal(evidence.counts.explicitCardCertificates,explicitCertificatesInCatalog);
assert.equal(evidence.counts.releasedAllowlistIds,releasedCardIds.size);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.adapterBehaviorVerifiedCards,2);
assert.equal(evidence.counts.adapterBehaviorScenarios,scenarioCount);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.ownerRules.mainDeckMin,20);
assert.equal(evidence.ownerRules.mainDeckMax,30);
assert.equal(evidence.ownerRules.handLimit,6);
assert.equal(evidence.ownerRules.handCheck,'End Phase');
assert.equal(evidence.ownerRules.monsterZones,3);
assert.equal(evidence.ownerRules.spellTrapZones,3);
assert.equal(evidence.ownerRules.extraDeckMax,5);
assert.equal(evidence.integration.adapterOnly,true);
assert.equal(evidence.integration.centralResolverModified,false);
assert.equal(evidence.integration.cardCertificationsModified,false);
assert.equal(evidence.production.discordLive,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
const progressRun=spawnSync(process.execPath,['scripts/project-progress.cjs','--json'],{encoding:'utf8'});
assert.equal(progressRun.status,0,progressRun.stderr);
const progress=JSON.parse(progressRun.stdout);
assert.equal(progress.certificationProgress.catalogCards,engineCatalog.length);
assert.equal(progress.certificationProgress.explicitCertificatesInCatalog,explicitCertificatesInCatalog);
assert.equal(progress.certificationProgress.releasedAllowlistIds,releasedCardIds.size);
assert.equal(progress.certificationProgress.remainingTo1000,Math.max(0,1000-explicitCertificatesInCatalog));
console.log(JSON.stringify({
 mission:'M772',passcodes:ids,scenarioCount,
 engineCatalogCards:engineCatalog.length,explicitCertificatesInCatalog,
 enabledCertifiedCards:enabledCardIds.length,releasedAllowlistIds:releasedCardIds.size,
 adapterBehaviorVerifiedCards:2,newEngineCertifiedCards:0,centralAdmission:false,inventoryGrants:0,
 remainingTo1000:Math.max(0,1000-explicitCertificatesInCatalog),adapterOnly:true
},null,2));
