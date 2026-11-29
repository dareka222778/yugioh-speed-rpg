'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const read=path=>fs.readFileSync(path,'utf8');
const adapter=read('src/paidSummonProcedureTagAdapter.ts');
const tests=read('tests/paidSummonProcedureTagAdapter.test.cjs');
const evidence=JSON.parse(read('docs/evidence/m728-paid-summon-procedures.json'));
const ids=['14778250','69015963'];
assert.ok(adapter.includes("THE_TRICKY_ID='14778250'"));
assert.ok(adapter.includes("CYBER_STEIN_ID='69015963'"));
assert.ok(adapter.includes('executeTheTricky')&&adapter.includes('executeCyberStein'));
assert.ok(adapter.includes('assertInventoryUnchanged'));
assert.ok(adapter.includes("handCheck!=='end'"));
assert.ok(adapter.includes('player.backrow.length>3'));
assert.ok(adapter.includes('player.monsters.length>3'));
assert.ok(adapter.includes('extraDeckMax!==5'));
assert.ok(adapter.includes('finishByLP'));
const scenarioCount=(tests.match(/\btest\(/g)||[]).length;
assert.equal(scenarioCount,32,'A suíte deve executar 32 cenários focados.');
assert.equal(evidence.scenarioCount,scenarioCount);
assert.deepEqual(evidence.cards.map(card=>card.id).sort(),ids.slice().sort());
assert.equal(evidence.counts.engineCertifiedCards,969);
assert.equal(evidence.counts.newEngineCertifiedCards,0);
assert.equal(evidence.counts.inventoryGrants,0);
assert.equal(evidence.scope.centralResolverModified,false);
assert.equal(evidence.production.merge,false);
assert.equal(evidence.production.deploy,false);
for(const path of ['src/cardCatalog.ts','src/cardMetadata.ts','src/cardCertifications.ts','src/releasedCardIds.ts']){
 const source=read(path);
 for(const id of ids)assert.equal(source.includes(id),false,path+' não deve admitir/certificar automaticamente '+id);
}
const base=process.env.GITHUB_BASE_REF||'feat/rea-engine-recovery-20261026';
const baseRef='origin/'+base;
const mergeBase=execFileSync('git',['merge-base',baseRef,'HEAD'],{encoding:'utf8'}).trim();
const changed=execFileSync('git',['diff','--name-only',mergeBase+'..HEAD'],{encoding:'utf8'})
 .split(/\r?\n/).filter(Boolean).sort();
const allowed=new Set([
 'src/paidSummonProcedureTagAdapter.ts',
 'tests/paidSummonProcedureTagAdapter.test.cjs',
 'docs/evidence/m728-paid-summon-procedures.json',
 'scripts/audit-paid-summon-procedures-m728.cjs',
 '.github/workflows/m728-paid-summon-procedures.yml',
 'coordination/runs/work-20261129T143414-0300-M728.json'
]);
const unexpected=changed.filter(path=>!allowed.has(path));
assert.deepEqual(unexpected,[],'A branch alterou arquivos fora da reserva M728.');
assert.ok(changed.includes('src/paidSummonProcedureTagAdapter.ts'));
assert.ok(changed.includes('tests/paidSummonProcedureTagAdapter.test.cjs'));
assert.ok(changed.includes('docs/evidence/m728-paid-summon-procedures.json'));
assert.equal(changed.includes('coordination/state.json'),false,'A branch de trabalho não pode sobrescrever coordenação compartilhada.');
const protectedChanged=changed.filter(path=>
 ['src/duelEngineCurrent.ts','src/duelEngine.ts','src/monsterEffects.ts','src/effectRegistry.ts',
  'src/cardMetadata.ts','src/cardCertifications.ts','src/effectDefinitions.ts','src/releasedCardIds.ts',
  'src/tagDuel.ts','src/index.ts'].includes(path)||path.startsWith('src/commands/')||path.startsWith('src/database/')
);
assert.deepEqual(protectedChanged,[],'Resolver, catálogo, comandos, banco e dados de jogadores devem permanecer intactos.');
execFileSync('git',['diff','--check',mergeBase+'..HEAD'],{stdio:'inherit'});
const report={
 mission:'M728',branch:process.env.GITHUB_REF_NAME||'feat/work-m728-paid-summon-procedures-20261129',
 base,mergeBase,changed,scenarioCount,
 adapterBehaviorVerifiedCards:2,engineCertifiedCards:969,newEngineCertifiedCards:0,
 inventoryGrants:0,centralResolverModified:false,discordLive:false,merge:false,deploy:false
};
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/m728-paid-summon-procedures-audit.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
