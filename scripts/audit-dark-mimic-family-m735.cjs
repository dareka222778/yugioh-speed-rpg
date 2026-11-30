'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const read=p=>fs.readFileSync(p,'utf8'),ids=['74713516','01102515'];
const adapter=read('src/darkMimicFamilyTagAdapter.ts');
const evidence=JSON.parse(read('artifacts/m735-dark-mimic-family-results.json'));
const docs=JSON.parse(read('docs/evidence/m735-dark-mimic-family.json'));
const manifest=JSON.parse(read('catalog/engine-v9/manifest.json')),rev=manifest.revisions.find(x=>x.id===manifest.current);
assert.ok(rev);const catalog=JSON.parse(read('catalog/engine-v9/'+rev.file)),catalogIds=new Set(catalog.cards.map(c=>String(c.id)));
const cert=read('src/cardCertifications.ts'),certCount=(cert.match(/\b\d{8}\b/g)||[]).length;
assert.equal(certCount,catalog.cards.length);assert.equal(evidence.mission,'M735');assert.equal(evidence.passed,true);
assert.ok(evidence.scenarioCount>=24);assert.equal(evidence.completed,evidence.scenarioCount);assert.equal(evidence.verifiedCards,2);
assert.equal(evidence.catalogRevision,manifest.current);assert.equal(evidence.certifiedCardsBefore,catalog.cards.length);
assert.equal(evidence.certifiedCardsAfter,catalog.cards.length);assert.equal(evidence.newCertifications,0);
assert.equal(evidence.inventoryGrants,0);assert.ok(evidence.inventoryChecks>=8);assert.ok(evidence.privateChecks>=8);
assert.equal(evidence.cardsAbsentFromEngineCatalog,true);assert.equal(docs.baseline.engineCertifiedCards,catalog.cards.length);
assert.equal(docs.baseline.catalogRevision,manifest.current);
for(const id of ids){assert.equal(catalogIds.has(id),false);assert.equal(cert.includes('"'+id+'":'),false);
 for(const file of ['src/cardMetadata.ts','src/effectDefinitions.ts','src/releasedCardIds.ts'])assert.equal(read(file).includes(id),false);}
for(const symbol of ['prepareDarkMimicFlip','resolveDarkMimicFlip','prepareDarkMimicStandby',
 'resolveDarkMimicStandby','prepareDarkMimicBattleDestroyed','resolveDarkMimicBattleDestroyed',
 'snapshotDarkMimicMetadata','targetBindingValid','drawCards','sendMonsterToGrave','assertDarkMimicRules'])
 assert.ok(adapter.includes(symbol),'Comportamento ausente: '+symbol);
assert.equal(docs.expected.adapterBehaviorVerifiedCards,2);assert.equal(docs.expected.newEngineCertifications,0);
assert.equal(docs.expected.inventoryGrants,0);assert.equal(docs.integration.centralResolverModified,false);
assert.equal(docs.integration.commandsModified,false);assert.equal(docs.production.discordLive,false);
assert.equal(docs.production.merge,false);assert.equal(docs.production.deploy,false);
const base=process.env.GITHUB_BASE_REF||'feat/rea-engine-recovery-20261026',baseRef='origin/'+base;
execFileSync('git',['fetch','origin',base+':refs/remotes/origin/'+base],{stdio:'inherit'});
const mb=execFileSync('git',['merge-base',baseRef,'HEAD'],{encoding:'utf8'}).trim();
const changed=execFileSync('git',['diff','--name-only',mb+'..HEAD'],{encoding:'utf8'}).split(/\r?\n/).filter(Boolean).sort();
const allowed=new Set(['src/darkMimicFamilyTagAdapter.ts','tests/darkMimicFamilyTagAdapter.test.cjs',
 'docs/evidence/m735-dark-mimic-family.json','scripts/audit-dark-mimic-family-m735.cjs',
 '.github/workflows/m735-dark-mimic-family.yml','coordination/runs/work-20261130T094200-0300-M735.json']);
assert.deepEqual(changed.filter(x=>!allowed.has(x)),[]);for(const file of allowed)assert.ok(changed.includes(file),file+' ausente.');
const protectedChanged=changed.filter(x=>['src/duelEngine.ts','src/duelEngineCurrent.ts','src/monsterEffects.ts',
 'src/effectRegistry.ts','src/cardMetadata.ts','src/cardCertifications.ts','src/effectDefinitions.ts',
 'src/releasedCardIds.ts','src/tagDuel.ts','src/index.ts'].includes(x)||x.startsWith('src/commands/')||x.startsWith('src/database/'));
assert.deepEqual(protectedChanged,[]);execFileSync('git',['diff','--check',mb+'..HEAD'],{stdio:'inherit'});
const report={mission:'M735',base,mergeBase:mb,changed,scenarioCount:evidence.scenarioCount,
 engineCertifiedCards:catalog.cards.length,newEngineCertifications:0,adapterBehaviorVerifiedCards:2,
 inventoryGrants:0,centralResolverModified:false,discordLive:false,merge:false,deploy:false};
fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/m735-dark-mimic-family-audit.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
