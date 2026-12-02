'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const evidence=JSON.parse(fs.readFileSync(path.join(root,'docs/evidence/m716-dark-scorpion-meanae-battle-damage.json'),'utf8'));
const source=fs.readFileSync(path.join(root,'src/darkScorpionMeanaeBattleDamageTagAdapter.ts'),'utf8');
const tests=fs.readFileSync(path.join(root,'tests/darkScorpionMeanaeBattleDamageTagAdapter.test.cjs'),'utf8');
const metadata=fs.readFileSync(path.join(root,'src/cardMetadata.ts'),'utf8');
const certifications=fs.readFileSync(path.join(root,'src/cardCertifications.ts'),'utf8');
const registry=require('../dist/effectRegistry');
const scenarios=(tests.match(/\btest\(/g)||[]).length;
assert.equal(evidence.format,1);
assert.equal(evidence.mission,'M716');
assert.equal(evidence.status,'isolated-adapter-only');
assert.equal(evidence.cards.length,1);
assert.equal(evidence.cards[0].id,'74153887');
assert.equal(evidence.cards[0].konamiCid,5766);
assert.equal(evidence.behaviorTests.authoredCases,scenarios,'contagem de cenários divergente');
assert.ok(scenarios>=30,'cobertura comportamental insuficiente');
assert.equal(evidence.baseline.engineV9Certified,969);
assert.equal(evidence.baseline.newEngineCertifiedCards,0);
assert.equal(evidence.baseline.automaticCertifications,0);
assert.equal(evidence.baseline.inventoryGranted,0);
assert.equal(evidence.ownerRules.mainDeckMin,20);
assert.equal(evidence.ownerRules.mainDeckMax,30);
assert.equal(evidence.ownerRules.handLimit,6);
assert.equal(evidence.ownerRules.handCheck,'End Phase');
assert.equal(evidence.ownerRules.monsterZones,3);
assert.equal(evidence.ownerRules.spellTrapZones,3);
assert.equal(evidence.ownerRules.extraDeckMax,5);
assert.equal(evidence.ownerRules.fieldZoneSeparate,true);
assert.equal(evidence.integration.adapterOnly,true);
assert.equal(evidence.integration.centralResolverModified,false);
assert.equal(evidence.integration.cardMetadataModified,false);
assert.equal(evidence.integration.cardCertificationsModified,false);
assert.equal(evidence.integration.commandsModified,false);
assert.equal(evidence.integration.sqliteModified,false);
assert.equal(evidence.integration.playerDataModified,false);
assert.equal(evidence.production.discordLive,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
assert.equal(evidence.production.backupVerified,false);
assert.equal(metadata.includes(evidence.cards[0].id),false);
assert.equal(certifications.includes(evidence.cards[0].id),false);
assert.equal(registry.getPlayableCard(evidence.cards[0].id),undefined);
assert.equal(registry.getDuelCard(evidence.cards[0].id),undefined);
assert.equal(registry.getEnabledCardIds().includes(evidence.cards[0].id),false);
for(const token of [
 'prepareMeanaeEffect','getMeanaeChoiceOptions','resolveMeanaeEffect',
 'assertRules','assertDamageEvent','targetBindingValid','physicalSeat','damageToSeat',
 'opponentLpBefore','opponentLpAfter','damageApplied','sourceWasFaceUp',
 'optionSnapshots','ownerSeat','destinationSeat'
])assert.ok(source.includes(token),'contrato ausente: '+token);
assert.equal(source.includes('Math.random'),false,'aleatoriedade não determinística');
assert.equal(source.includes('cardCertifications'),false,'o adapter não deve editar certificações');
assert.equal(source.includes('cardMetadata'),false,'o adapter não deve editar metadata');
if(evidence.verification.status==='verified'){
 assert.equal(evidence.behaviorTests.passedCases,scenarios);
 assert.equal(evidence.behaviorTests.failedCases,0);
 assert.equal(evidence.behaviorTests.verifiedCards,1);
 assert.equal(evidence.baseline.adapterBehaviorVerifiedCards,1);
 assert.equal(evidence.verification.typecheck,'passed');
 assert.equal(evidence.verification.build,'passed');
 assert.equal(evidence.verification.audit,'passed');
 assert.ok(Number.isInteger(evidence.verification.workflowRun));
}else{
 assert.equal(evidence.verification.status,'pending');
 assert.equal(evidence.behaviorTests.passedCases,0);
 assert.equal(evidence.behaviorTests.verifiedCards,0);
 assert.equal(evidence.baseline.adapterBehaviorVerifiedCards,0);
}
console.log(JSON.stringify({
 mission:'M716',status:evidence.verification.status,cards:evidence.cards.map(card=>card.name),
 authoredScenarios:scenarios,engineCertified:evidence.baseline.engineV9Certified,
 newEngineCertified:evidence.baseline.newEngineCertifiedCards,
 adapterVerified:evidence.baseline.adapterBehaviorVerifiedCards,
 inventoryGranted:evidence.baseline.inventoryGranted
},null,2));