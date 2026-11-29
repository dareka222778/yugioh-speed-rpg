'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const evidence=JSON.parse(fs.readFileSync(path.join(root,'docs/evidence/m717-dark-scorpion-chick-gorg.json'),'utf8'));
const source=fs.readFileSync(path.join(root,'src/darkScorpionChickGorgBattleDamageTagAdapter.ts'),'utf8');
const tests=fs.readFileSync(path.join(root,'tests/darkScorpionChickGorgBattleDamageTagAdapter.test.cjs'),'utf8');
const metadata=fs.readFileSync(path.join(root,'src/cardMetadata.ts'),'utf8');
const certifications=fs.readFileSync(path.join(root,'src/cardCertifications.ts'),'utf8');
const registry=require('../dist/effectRegistry');
const scenarios=(tests.match(/\btest\(/g)||[]).length;
const expected=[{id:'61587183',cid:5718},{id:'48768179',cid:5765}];
assert.equal(evidence.format,1);
assert.equal(evidence.mission,'M717');
assert.equal(evidence.status,'isolated-adapter-only');
assert.equal(evidence.cards.length,2);
for(let i=0;i<expected.length;i++){
 const card=evidence.cards[i];
 assert.equal(card.id,expected[i].id);
 assert.equal(card.konamiCid,expected[i].cid);
 assert.equal(card.historicallyEligible,true);
 assert.equal(card.admitted,false);
 assert.equal(card.certified,false);
 assert.equal(metadata.includes(card.id),false);
 assert.equal(certifications.includes(card.id),false);
 assert.equal(registry.getPlayableCard(card.id),undefined);
 assert.equal(registry.getDuelCard(card.id),undefined);
 assert.equal(registry.getEnabledCardIds().includes(card.id),false);
}
assert.equal(evidence.behaviorTests.authoredCases,scenarios,'contagem de cenários divergente');
assert.ok(scenarios>=50,'cobertura comportamental insuficiente');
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
for(const token of [
 'prepareChickEffect','getChickPrivatePeek','resolveChickEffect',
 'prepareGorgEffect','resolveGorgEffect','projectScorpionResult',
 'assertRules','assertDamageEvent','targetBindingValid','physicalSeat',
 'damageToSeat','opponentLpBefore','opponentLpAfter','damageApplied',
 'sourceWasFaceUp','destinationSeat','return-field-card-to-owner-hand',
 'reorder-opponent-deck-top','return-opponent-monster-to-owner-deck-top',
 'send-opponent-deck-top-to-shared-grave'
])assert.ok(source.includes(token),'contrato ausente: '+token);
assert.equal(source.includes('Math.random'),false,'aleatoriedade não determinística');
assert.equal(source.includes('cardCertifications'),false,'o adapter não deve editar certificações');
assert.equal(source.includes('cardMetadata'),false,'o adapter não deve editar metadata');
if(evidence.verification.status==='verified'){
 assert.equal(evidence.behaviorTests.passedCases,scenarios);
 assert.equal(evidence.behaviorTests.failedCases,0);
 assert.equal(evidence.behaviorTests.verifiedCards,2);
 assert.equal(evidence.baseline.adapterBehaviorVerifiedCards,2);
 assert.equal(evidence.verification.typecheck,'passed');
 assert.equal(evidence.verification.build,'passed');
 assert.equal(evidence.verification.focusedTests,'passed');
 assert.equal(evidence.verification.audit,'passed');
 assert.ok(Number.isInteger(evidence.verification.workflowRun));
}else{
 assert.equal(evidence.verification.status,'pending');
 assert.equal(evidence.behaviorTests.passedCases,0);
 assert.equal(evidence.behaviorTests.verifiedCards,0);
 assert.equal(evidence.baseline.adapterBehaviorVerifiedCards,0);
}
console.log(JSON.stringify({
 mission:'M717',status:evidence.verification.status,cards:evidence.cards.map(card=>card.name),
 authoredScenarios:scenarios,engineCertified:evidence.baseline.engineV9Certified,
 newEngineCertified:evidence.baseline.newEngineCertifiedCards,
 adapterVerified:evidence.baseline.adapterBehaviorVerifiedCards,
 inventoryGranted:evidence.baseline.inventoryGranted
},null,2));
