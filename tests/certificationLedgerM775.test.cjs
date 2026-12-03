'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {audit}=require('../scripts/audit-certification-ledger-m775.cjs');
const fp='a'.repeat(64);
test('counts explicit certificates separately from allowlist',()=>{
 const r=audit('"00000001":{"fingerprint":"'+fp+'","suites":["tests/a.test.cjs"]}','new Set(["00000001","00000002"]);',new Set(['tests/a.test.cjs']));
 assert.equal(r.certificateCount,1); assert.equal(r.allowlistCount,2); assert.deepEqual(r.releasedButNotCertified,['00000002']); assert.equal(r.valid,true);
});
test('detects duplicate certificates and unapproved release',()=>{
 const c='"00000001":{"fingerprint":"'+fp+'","suites":["tests/a.test.cjs"]},"00000001":{"fingerprint":"'+fp+'","suites":["tests/a.test.cjs"]}';
 const r=audit(c,'new Set(["00000002"]);',new Set(['tests/a.test.cjs']));
 assert.equal(r.valid,false); assert.deepEqual(r.duplicateCertificateIds,['00000001']); assert.deepEqual(r.certifiedButNotReleased,['00000001']);
});
test('rejects nonexistent behavior suite files',()=>{
 const r=audit('"00000001":{"fingerprint":"'+fp+'","suites":["tests/missing.test.cjs"]}','new Set(["00000001"]);',new Set());
 assert.equal(r.valid,false); assert.equal(r.malformed[0].reason,'missing-suite-file');
});
test('rejects certificates without valid fingerprint or suites by not counting them',()=>{
 const r=audit('"00000001":{"fingerprint":"bad","suites":[]}','new Set(["00000001"]);');
 assert.equal(r.certificateCount,0); assert.deepEqual(r.releasedButNotCertified,['00000001']);
});
