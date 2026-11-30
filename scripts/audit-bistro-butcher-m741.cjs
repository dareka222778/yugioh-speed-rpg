#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {getEnabledCardIds,getDuelCard,engineCatalog}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m741-bistro-butcher.json','utf8'));
const results=JSON.parse(fs.readFileSync('artifacts/m741-bistro-butcher-results.json','utf8'));
const source=fs.readFileSync('src/bistroButcherBattleDamageTagAdapter.ts','utf8');
const tests=fs.readFileSync('tests/bistroButcherBattleDamageTagAdapter.test.cjs','utf8');
const certificates=fs.readFileSync('src/cardCertifications.ts','utf8');
const enabled=getEnabledCardIds();
assert.equal(evidence.mission,'M741');
assert.equal(evidence.card.id,'71107816');
assert.equal(evidence.card.konamiId,4529);
assert.equal(evidence.certification.engineCertifiedCardsBefore,969);
assert.equal(evidence.certification.newEngineCertifications,0);
assert.equal(evidence.certification.adapterBehaviorVerifiedCards,1);
assert.equal(evidence.certification.status,'adapter-behavior-verified-not-engine-certified');
assert.equal(evidence.integration.status,'isolated-adapter-only');
assert.equal(evidence.integration.cardMetadataChanged,false);
assert.equal(evidence.integration.cardCertificationsChanged,false);
assert.equal(evidence.integration.effectRegistryChanged,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
assert.equal(enabled.includes('71107816'),false);
assert.equal(getDuelCard('71107816'),undefined);
assert.equal(certificates.includes('"71107816"'),false);
assert.ok(source.includes('opponentActiveSeat'));
assert.ok(source.includes('deckOutPending'));
assert.ok(source.includes('synchronizeCardLifetimes'));
assert.ok(source.includes('tagInventory'));
assert.equal(source.includes('Math.random'),false);
assert.ok(results.scenarioCount>=24);
assert.equal(evidence.scenarioCount,results.scenarioCount);
assert.equal(results.completed,results.scenarioCount);
assert.equal(results.failed,0);
assert.ok(results.inventoryConservationChecks>=10);
assert.ok(results.privateHandRoutingChecks>=1);
assert.equal(results.noInventoryGrants,true);
assert.equal(results.physicalInventoryConserved,true);
assert.equal(results.privateHandsPreserved,true);
assert.equal(results.engineCertifications,0);
assert.equal(results.integration,'isolated-adapter-only');
assert.ok((tests.match(/\bscenario\(/g)||[]).length>=24);
console.log(JSON.stringify({
 mission:'M741',catalogMetadataCards:engineCatalog.length,engineCertifiedCards:enabled.length,
 candidate:'71107816',adapterBehaviorVerifiedCards:1,scenarioCount:results.scenarioCount,
 completed:results.completed,inventoryConservationChecks:results.inventoryConservationChecks,
 privateHandRoutingChecks:results.privateHandRoutingChecks,newEngineCertifications:0,
 automaticCertifications:0,inventoryGrants:0,centralIntegration:'pending-handoff'
},null,2));
