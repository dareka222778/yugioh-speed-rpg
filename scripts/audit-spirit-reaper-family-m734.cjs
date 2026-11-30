'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const read=path=>fs.readFileSync(path,'utf8');
const ids=['23205979','85684223'];
const adapter=read('src/spiritReaperFamilyTagAdapter.ts');
const evidence=JSON.parse(read('artifacts/m734-spirit-reaper-family-results.json'));
const docs=JSON.parse(read('docs/evidence/m734-spirit-reaper-family.json'));
const manifest=JSON.parse(read('catalog/engine-v9/manifest.json'));
const revision=manifest.revisions.find(item=>item.id===manifest.current);
assert.ok(revision,'Revisão engine-v9 atual ausente.');
const catalog=JSON.parse(read('catalog/engine-v9/'+revision.file));
const cert=read('src/cardCertifications.ts');
const certifiedCount=(cert.match(/\b\d{8}\b/g)||[]).length;
const catalogIds=new Set(catalog.cards.map(card=>String(card.id)));
assert.equal(certifiedCount,catalog.cards.length,'Certificações e catálogo precisam concordar.');
assert.equal(evidence.mission,'M734');assert.equal(evidence.passed,true);
assert.ok(evidence.scenarioCount>=24);assert.equal(evidence.completed,evidence.scenarioCount);
assert.equal(evidence.verifiedCards,2);assert.equal(evidence.catalogRevision,manifest.current);
assert.equal(evidence.certifiedCardsBefore,catalog.cards.length);assert.equal(evidence.certifiedCardsAfter,catalog.cards.length);
assert.equal(evidence.newCertifications,0);assert.equal(evidence.inventoryGrants,0);
assert.ok(evidence.inventoryChecks>=8);assert.ok(evidence.privateHandChecks>=4);
assert.equal(evidence.cardsAbsentFromEngineCatalog,true);
assert.equal(docs.baseline.engineCertifiedCards,catalog.cards.length);
assert.equal(docs.baseline.catalogRevision,manifest.current);
for(const id of ids){
 assert.equal(catalogIds.has(id),false,'Carta não pode ser admitida automaticamente.');
 assert.equal(cert.includes('"'+id+'"'),false,'Carta não pode ser certificada pelo adapter.');
 for(const file of ['src/cardMetadata.ts','src/effectDefinitions.ts','src/releasedCardIds.ts'])
  assert.equal(read(file).includes(id),false,file+' não deve admitir a carta.');
}
for(const symbol of ['isBattleIndestructible','canDeclareDirectAttack','prepareDirectAttackDamage',
 'resolveDirectAttackDamage','prepareTargetedEffect','resolveTargetedEffect','targetBindingValid',
 'randomIndex','assertDuelRandom','cleanEquips','assertSpiritReaperFamilyRules'])
 assert.ok(adapter.includes(symbol),'Símbolo comportamental ausente: '+symbol);
assert.equal(docs.expected.adapterBehaviorVerifiedCards,2);assert.equal(docs.expected.newEngineCertifications,0);
assert.equal(docs.expected.inventoryGrants,0);assert.equal(docs.integration.centralResolverModified,false);
assert.equal(docs.integration.commandsModified,false);assert.equal(docs.production.discordLive,false);
assert.equal(docs.production.merge,false);assert.equal(docs.production.deploy,false);
const base=process.env.GITHUB_BASE_REF||'feat/rea-engine-recovery-20261026',baseRef='origin/'+base;
execFileSync('git',['fetch','origin',base+':refs/remotes/origin/'+base],{stdio:'inherit'});
const mergeBase=execFileSync('git',['merge-base',baseRef,'HEAD'],{encoding:'utf8'}).trim();
const changed=execFileSync('git',['diff','--name-only',mergeBase+'..HEAD'],{encoding:'utf8'}).split(/\r?\n/).filter(Boolean).sort();
const allowed=new Set(['src/spiritReaperFamilyTagAdapter.ts','tests/spiritReaperFamilyTagAdapter.test.cjs',
 'docs/evidence/m734-spirit-reaper-family.json','scripts/audit-spirit-reaper-family-m734.cjs',
 '.github/workflows/m734-spirit-reaper-family.yml','coordination/runs/work-20261130T004611-0300-M734.json']);
assert.deepEqual(changed.filter(file=>!allowed.has(file)),[],'Alteração fora da reserva M734.');
for(const file of allowed)assert.ok(changed.includes(file),file+' ausente do diff.');
const protectedChanged=changed.filter(file=>['src/duelEngine.ts','src/duelEngineCurrent.ts','src/monsterEffects.ts',
 'src/effectRegistry.ts','src/cardMetadata.ts','src/cardCertifications.ts','src/effectDefinitions.ts',
 'src/releasedCardIds.ts','src/tagDuel.ts','src/index.ts'].includes(file)||file.startsWith('src/commands/')||file.startsWith('src/database/'));
assert.deepEqual(protectedChanged,[],'Resolver, catálogo, comandos, banco e dados persistentes intactos.');
execFileSync('git',['diff','--check',mergeBase+'..HEAD'],{stdio:'inherit'});
const report={mission:'M734',base,mergeBase,changed,scenarioCount:evidence.scenarioCount,
 engineCertifiedCards:catalog.cards.length,newEngineCertifications:0,adapterBehaviorVerifiedCards:2,
 inventoryGrants:0,centralResolverModified:false,discordLive:false,merge:false,deploy:false};
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/m734-spirit-reaper-family-audit.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
