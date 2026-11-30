#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {getEnabledCardIds,getDuelCard,engineCatalog}=require('../dist/effectRegistry');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m742-muka-muka.json','utf8'));
const results=JSON.parse(fs.readFileSync('artifacts/m742-muka-muka-results.json','utf8'));
const source=fs.readFileSync('src/mukaMukaTagAdapter.ts','utf8');
const tests=fs.readFileSync('tests/mukaMukaTagAdapter.test.cjs','utf8');
const certificates=fs.readFileSync('src/cardCertifications.ts','utf8');
const enabled=getEnabledCardIds();
assert.equal(evidence.mission,'M742');
assert.equal(evidence.card.id,'46657337');
assert.equal(evidence.card.konamiCid,4522);
assert.equal(evidence.certification.engineCertifiedCardsBefore,969);
assert.equal(evidence.certification.newEngineCertifications,0);
assert.equal(evidence.certification.adapterBehaviorVerifiedCards,1);
assert.equal(evidence.certification.status,'adapter-behavior-verified-not-engine-certified');
assert.equal(evidence.ruling.needsCentralConfirmation,true);
assert.equal(evidence.integration.status,'isolated-adapter-only');
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
assert.equal(enabled.includes('46657337'),false);
assert.equal(getDuelCard('46657337'),undefined);
assert.equal(certificates.includes('"46657337"'),false);
assert.ok(source.includes('duel.active[source.team]'));
assert.ok(source.includes('duel.core.players[source.team].hand'));
assert.ok(source.includes('handFingerprint'));
assert.ok(source.includes('bindTarget(structuredClone'));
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
assert.ok((tests.match(/\nscenario\(/g)||[]).length>=24);
console.log(JSON.stringify({
 mission:'M742',catalogMetadataCards:engineCatalog.length,engineCertifiedCards:enabled.length,
 candidate:'46657337',adapterBehaviorVerifiedCards:1,scenarioCount:results.scenarioCount,
 completed:results.completed,inventoryConservationChecks:results.inventoryConservationChecks,
 privateHandRoutingChecks:results.privateHandRoutingChecks,newEngineCertifications:0,
 automaticCertifications:0,inventoryGrants:0,controllerHandConvention:'active physical seat; central confirmation pending'
},null,2));
