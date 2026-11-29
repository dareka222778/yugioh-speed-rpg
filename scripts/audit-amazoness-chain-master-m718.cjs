'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {getEnabledCardIds,engineCatalog,getDuelCard}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m718-amazoness-chain-master.json','utf8'));
const adapter=fs.readFileSync('src/amazonessChainMasterTagAdapter.ts','utf8');
const tests=fs.readFileSync('tests/amazonessChainMasterTagAdapter.test.cjs','utf8');
const certifications=fs.readFileSync('src/cardCertifications.ts','utf8');
const enabled=getEnabledCardIds();
const candidate=evidence.cards[0];
assert.equal(evidence.mission,'M718');
assert.equal(evidence.status,'isolated-adapter-only');
assert.equal(evidence.cards.length,1);
assert.equal(candidate.id,'29654737');
assert.equal(candidate.konamiCid,5291);
assert.equal(candidate.historicallyEligible,true);
assert.ok(candidate.officialSource.startsWith('https://www.db.yugioh-card.com/yugiohdb/card_search.action'));
assert.ok(adapter.includes(candidate.id),'adapter must bind the official card identity');
assert.ok(!enabled.includes(candidate.id),'candidate must remain disabled until engine integration');
assert.equal(getDuelCard(candidate.id),undefined,'candidate must not be playable or silently admitted');
assert.ok(!certifications.includes('"'+candidate.id+'"'),'candidate must not receive an implicit certificate');
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.automaticCertifications,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.integration.centralResolverModified,false);
assert.equal(evidence.integration.cardMetadataModified,false);
assert.equal(evidence.integration.cardCertificationsModified,false);
assert.equal(evidence.integration.commandsModified,false);
assert.equal(evidence.integration.productionTouched,false);
assert.equal(evidence.production.discordLive,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
assert.ok(adapter.includes('getAmazonessChainMasterPrivateHandView'));
assert.ok(adapter.includes('getAmazonessChainMasterChoiceOptions'));
assert.ok(adapter.includes('targetBindingValid'));
assert.ok(adapter.includes('costTiming'));
for(const forbidden of ['.hand.push(','.hand.splice(','.hand.pop(','.grave.push(','.grave.splice(','.banished.push(')){
 assert.ok(!adapter.includes(forbidden),'adapter must not mutate zones: '+forbidden);
}
assert.ok(!adapter.includes('.lp -=' )&&!adapter.includes('.lp +=' )&&!adapter.includes('Math.random'),
 'adapter must not pay LP or invent random hand choices');
const testCount=tests.split("test('").length-1;
assert.ok(testCount>=40,'expected at least 40 focused behavior scenarios');
assert.equal(evidence.behaviorTests.authoredCases,testCount);
const verified=evidence.behaviorTests.adapterBehaviorVerifiedCards;
assert.ok(verified===0||verified===1,'only one card may be promoted after actual CI');
if(evidence.verification.focusedTests==='passed')assert.equal(verified,1);
else assert.equal(verified,0);
assert.equal(evidence.behaviorTests.engineBehaviorCertifiedCards,0);
console.log(JSON.stringify({
 mission:evidence.mission,
 catalogMetadataCards:engineCatalog.length,
 engineCertifiedCards:enabled.length,
 candidateCards:1,
 authoredBehaviorCases:testCount,
 adapterBehaviorVerifiedCards:verified,
 newEngineCertificates:0,
 automaticCertifications:0,
 inventoryGrants:0,
 centralIntegration:'pending-handoff'
},null,2));
