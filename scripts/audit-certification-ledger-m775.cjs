'use strict';
const fs = require('node:fs');
const path = require('node:path');
function audit(certSource, allowSource, existingSuites = null) {
  const certs = [];
  const seen = new Set();
  const errors = [];
  const re = /"([0-9]{8})"\s*:\s*\{\s*"fingerprint"\s*:\s*"([a-f0-9]{64})"\s*,\s*"suites"\s*:\s*\[([^\]]*)\]/g;
  for (const m of certSource.matchAll(re)) {
    const id = m[1];
    if (seen.has(id)) errors.push({id, reason:'duplicate-certificate'});
    seen.add(id);
    const suites = [...m[3].matchAll(/"([^"]+)"/g)].map(x=>x[1]);
    if (!suites.length) errors.push({id, reason:'missing-suite'});
    if (existingSuites) for (const suite of suites) if (!existingSuites.has(suite)) errors.push({id, reason:'missing-suite-file', suite});
    certs.push({id, fingerprint:m[2], suites});
  }
  const setMatch = allowSource.match(/new Set\(\s*\[([\s\S]*?)\]\s*\)/);
  if (!setMatch) throw new Error('releasedCardIds Set literal not found');
  const allowed = [...setMatch[1].matchAll(/"([0-9]{8})"/g)].map(x=>x[1]);
  const allowedSet = new Set(allowed), certSet = new Set(certs.map(x=>x.id));
  const duplicateAllowlistIds = [...new Set(allowed.filter((id,i)=>allowed.indexOf(id)!==i))];
  const certifiedButNotReleased = [...certSet].filter(id=>!allowedSet.has(id)).sort();
  const releasedButNotCertified = [...allowedSet].filter(id=>!certSet.has(id)).sort();
  return {certificateCount:certs.length,allowlistCount:allowed.length,duplicateCertificateIds:errors.filter(x=>x.reason==='duplicate-certificate').map(x=>x.id),duplicateAllowlistIds,malformed:errors,certifiedButNotReleased,releasedButNotCertified,valid:errors.length===0&&duplicateAllowlistIds.length===0&&certifiedButNotReleased.length===0};
}
if (require.main === module) {
  const root=process.cwd(), cert=fs.readFileSync(path.join(root,'src/cardCertifications.ts'),'utf8'), allow=fs.readFileSync(path.join(root,'src/releasedCardIds.ts'),'utf8');
  const suites=new Set([...cert.matchAll(/"suites"\s*:\s*\[([^\]]*)\]/g)].flatMap(m=>[...m[1].matchAll(/"([^"]+)"/g)].map(x=>x[1])).filter(p=>fs.existsSync(path.join(root,p))));
  const result=audit(cert,allow,suites); console.log(JSON.stringify(result,null,2)); if(!result.valid) process.exitCode=1;
}
module.exports={audit};
