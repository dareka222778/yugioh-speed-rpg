'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const read=path=>fs.readFileSync(path,'utf8');
const adapter=read('src/chaosEnvoyTagAdapter.ts');
const tests=read('tests/chaosEnvoyTagAdapter.test.cjs');
const evidence=JSON.parse(read('docs/evidence/m729-chaos-envoy.json'));
const ids=['09596126','72989439'];
assert.ok(adapter.includes("CHAOS_SORCERER_ID='09596126'"));
assert.ok(adapter.includes("BLACK_LUSTER_SOLDIER_ID='72989439'"));
assert.ok(adapter.includes('executeChaosSummon')&&adapter.includes('activateChaosBanish'));
assert.ok(adapter.includes('resolveChaosBanish')&&adapter.includes('executeBlackLusterSecondAttack'));
assert.ok(adapter.includes('assertInventoryUnchanged'));
assert.ok(adapter.includes("handCheck!=='end'"));
assert.ok(adapter.includes('player.backrow.length>3')&&adapter.includes('player.monsters.length>3'));
assert.ok(adapter.includes('extraDeckMax!==5'));
const scenarioCount=(tests.match(/\btest\(/g)||[]).length;
assert.equal(scenarioCount,43,'A suíte deve executar 43 cenários focados.');
assert.equal(evidence.counts.scenarioCount,scenarioCount);
assert.equal(evidence.cards.map(card=>card.id).sort().join(','),ids.slice().sort().join(','));
assert.equal(evidence.counts.engineCertifiedCards,969);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.adapterBehaviorVerifiedCards,2);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.scope.centralResolverModified,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
for(const path of ['src/cardMetadata.ts','src/cardCertifications.ts','src/effectDefinitions.ts','src/releasedCardIds.ts']){
 const source=read(path);
 for(const id of ids)assert.equal(source.includes(id),false,path+' não deve admitir/certificar automaticamente '+id);
}
const base=process.env.GITHUB_BASE_REF||'feat/rea-engine-recovery-20261026';
const baseRef='origin/'+base;
const mergeBase=execFileSync('git',['merge-base',baseRef,'HEAD'],{encoding:'utf8'}).trim();
const changed=execFileSync('git',['diff','--name-only',mergeBase+'..HEAD'],{encoding:'utf8'})
 .split(/\r?\n/).filter(Boolean).sort();
const allowed=new Set([
 'src/chaosEnvoyTagAdapter.ts',
 'tests/chaosEnvoyTagAdapter.test.cjs',
 'docs/evidence/m729-chaos-envoy.json',
 'scripts/audit-chaos-envoy-m729.cjs',
 '.github/workflows/m729-chaos-envoy.yml',
 'coordination/runs/work-20261129T190000-0300-M729.json'
]);
const unexpected=changed.filter(path=>!allowed.has(path));
assert.deepEqual(unexpected,[],'A branch alterou arquivos fora da reserva M729.');
for(const path of ['src/chaosEnvoyTagAdapter.ts','tests/chaosEnvoyTagAdapter.test.cjs','docs/evidence/m729-chaos-envoy.json'])
 assert.ok(changed.includes(path));
assert.equal(changed.includes('coordination/state.json'),false,'A branch isolada não pode sobrescrever coordenação compartilhada.');
const protectedChanged=changed.filter(path=>
 ['src/duelEngineCurrent.ts','src/duelEngine.ts','src/monsterEffects.ts','src/effectRegistry.ts',
  'src/cardMetadata.ts','src/cardCertifications.ts','src/effectDefinitions.ts','src/releasedCardIds.ts',
  'src/tagDuel.ts','src/index.ts'].includes(path)||path.startsWith('src/commands/')||path.startsWith('src/database/')
);
assert.deepEqual(protectedChanged,[],'Resolver, catálogo, comandos, banco e dados de jogadores devem permanecer intactos.');
execFileSync('git',['diff','--check',mergeBase+'..HEAD'],{stdio:'inherit'});
const report={
 mission:'M729',branch:process.env.GITHUB_REF_NAME||'feat/work-m729-chaos-envoy-20261129',
 base,mergeBase,changed,scenarioCount,adapterBehaviorVerifiedCards:2,
 engineCertifiedCards:969,newEngineCertifiedCards:0,inventoryGrants:0,
 centralResolverModified:false,discordLive:false,merge:false,deploy:false
};
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/m729-chaos-envoy-audit.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
