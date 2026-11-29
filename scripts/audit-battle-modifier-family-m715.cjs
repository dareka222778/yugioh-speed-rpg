'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const evidence=JSON.parse(fs.readFileSync(path.join(root,'docs/evidence/m715-battle-modifier-family.json'),'utf8'));
const source=fs.readFileSync(path.join(root,'src/battleModifierTagAdapter.ts'),'utf8');
const tests=fs.readFileSync(path.join(root,'tests/battleModifierTagAdapter.test.cjs'),'utf8');
const metadata=fs.readFileSync(path.join(root,'src/cardMetadata.ts'),'utf8');
const certifications=fs.readFileSync(path.join(root,'src/cardCertifications.ts'),'utf8');
const registry=require('../dist/effectRegistry');
const scenarios=(tests.match(/\btest\(/g)||[]).length;
assert.equal(evidence.mission,'M715');
assert.equal(evidence.cards.length,3);
assert.equal(evidence.behaviorTests.authoredCases,scenarios,'contagem de testes divergente');
assert.equal(evidence.baseline.engineV9Certified,969);
assert.equal(evidence.baseline.newEngineCertifiedCards,0);
assert.equal(evidence.baseline.inventoryGranted,0);
assert.equal(evidence.ownerRules.mainDeckMin,20);
assert.equal(evidence.ownerRules.mainDeckMax,30);
assert.equal(evidence.ownerRules.handLimit,6);
assert.equal(evidence.ownerRules.handCheck,'End Phase');
assert.equal(evidence.ownerRules.monsterZones,3);
assert.equal(evidence.ownerRules.spellTrapZones,3);
assert.equal(evidence.ownerRules.extraDeckMax,5);
assert.equal(evidence.integration.centralResolverModified,false);
assert.equal(evidence.integration.cardMetadataModified,false);
assert.equal(evidence.integration.cardCertificationsModified,false);
assert.equal(evidence.integration.commandsModified,false);
assert.equal(evidence.integration.sqliteModified,false);
assert.equal(evidence.production.discordLive,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
assert.equal(evidence.production.backupVerified,false);
for(const card of evidence.cards){
 assert.equal(card.historicallyEligible,true,card.name+' fora do corte histórico');
 assert.equal(card.admitted,false,card.name+' foi admitida sem autorização');
 assert.equal(card.certified,false,card.name+' foi certificada sem integração');
 assert.equal(card.behaviorVerified,evidence.verification.status==='verified',card.name+' status de comportamento divergente');
 assert.equal(metadata.includes(card.id),false,card.name+' apareceu em cardMetadata');
 assert.equal(certifications.includes(card.id),false,card.name+' apareceu em cardCertifications');
 assert.equal(registry.enabledCardIds.includes(card.id),false,card.name+' apareceu no catálogo habilitado');
 assert.equal(registry.engineCard(card.id),undefined,card.name+' apareceu no metadata ativo');
 assert.equal(registry.getCardStatus(card.id),undefined,card.name+' recebeu status de certificação');
 assert.equal(registry.getDuelCard(card.id),undefined,card.name+' ficou jogável');
}
for(const token of [
 'prepareHunterDeclaration','calculateHunterAtkBonus','resolveRocketWarriorBattleProtection',
 'resolveRocketWarriorAfterDamage','redirectAmazonessBattleDamage','assertRules',
 'assertInventoryUnchanged','assertPublicUnchanged'
])assert.ok(source.includes(token),'função ausente: '+token);
assert.equal(source.includes('Math.random'),false,'aleatoriedade não determinística');
if(evidence.verification.status==='verified'){
 assert.equal(evidence.behaviorTests.passedCases,scenarios);
 assert.equal(evidence.behaviorTests.failedCases,0);
 assert.equal(evidence.behaviorTests.verifiedCards,3);
 assert.equal(evidence.baseline.adapterBehaviorVerifiedCards,3);
 assert.equal(evidence.cards.every(card=>card.behaviorVerified),true);
 assert.equal(evidence.verification.typecheck,'passed');
 assert.equal(evidence.verification.build,'passed');
 assert.ok(['pending','passed'].includes(evidence.verification.audit));
}else{
 assert.equal(evidence.behaviorTests.passedCases,0);
 assert.equal(evidence.behaviorTests.verifiedCards,0);
}
console.log(JSON.stringify({
 mission:evidence.mission,status:evidence.verification.status,cards:evidence.cards.map(card=>card.name),
 authoredScenarios:scenarios,engineCertified:evidence.baseline.engineV9Certified,
 newEngineCertified:evidence.baseline.newEngineCertifiedCards,
 adapterVerified:evidence.baseline.adapterBehaviorVerifiedCards,
 inventoryGranted:evidence.baseline.inventoryGranted
},null,2));
