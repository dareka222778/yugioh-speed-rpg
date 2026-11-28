#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=process.cwd();
const read=relative=>fs.readFileSync(path.join(root,relative),'utf8');
const evidence=JSON.parse(read('docs/evidence/m704-standby-endphase-burn.json'));
const metadata=read('src/cardMetadata.ts');
const certifications=read('src/cardCertifications.ts');
const adapter=read('src/standbyEndPhaseBurnTagAdapter.ts');
const tests=read('tests/standbyEndPhaseBurnTagAdapter.test.cjs');
const workflow=read('.github/workflows/m704-standby-endphase-burn.yml');
const ids=['45985838','52090844'];
assert.equal(evidence.mission,'M704');
assert.equal(evidence.behaviorVerification.adapterBehaviorVerifiedCards,2);
assert.equal(evidence.behaviorVerification.focusedTestCases,22);
assert.equal(evidence.behaviorVerification.engineCertifiedCards,0);
assert.equal(evidence.safety.inventoryGranted,0);
assert.equal(evidence.safety.centralResolverChanged,false);
assert.equal(evidence.safety.metadataChanged,false);
assert.equal(evidence.safety.certificationRegistryChanged,false);
assert.equal(evidence.safety.merge,false);
assert.equal(evidence.safety.deploy,false);
for(const id of ids){
 assert.equal(metadata.includes(id),false,'Card unexpectedly admitted to metadata: '+id);
 assert.equal(certifications.includes(id),false,'Card unexpectedly certified: '+id);
 assert.ok(adapter.includes(id),'Adapter identity constant missing: '+id);
}
assert.equal((tests.match(/\\btest\\(/g)||[]).length,22,'Focused test count changed; update evidence deliberately.');
assert.ok(workflow.includes('npm run check'));
assert.ok(workflow.includes('npm run build'));
assert.ok(workflow.includes('npm test'));
console.log('M704 evidence audit passed: 2 adapter behaviors; 0 engine certifications; 0 inventory grants.');
