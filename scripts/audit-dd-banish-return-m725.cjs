const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const evidencePath=path.join(root,'artifacts','m725-dd-banish-return-results.json');
if(!fs.existsSync(evidencePath))throw new Error('Evidência M725 ausente.');
const evidence=JSON.parse(fs.readFileSync(evidencePath,'utf8'));
const manifest=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9/manifest.json'),'utf8'));
const revision=manifest.revisions.find(item=>item.id===manifest.current);
if(!revision)throw new Error('Revisão engine-v9 atual ausente.');
const catalog=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9',revision.file),'utf8'));
const ids=new Set(catalog.cards.map(card=>String(card.id)));
if(evidence.mission!=='M725'||evidence.passed!==true||evidence.scenarioCount<30||
 evidence.completed!==evidence.scenarioCount||evidence.verifiedCards!==2)
 throw new Error('A suíte M725 não passou integralmente.');
if(evidence.certifiedCardsBefore!==catalog.cards.length||evidence.certifiedCardsAfter!==catalog.cards.length||
 evidence.newCertifications!==0||evidence.inventoryGrants!==0||evidence.catalogRevision!==manifest.current)
 throw new Error('Contagem/certificação/inventário inesperados.');
if(['48092532','03773196'].some(id=>ids.has(id))||evidence.cardsAbsentFromEngineCatalog!==true)
 throw new Error('Uma carta não testada foi liberada no catálogo.');
if(evidence.integratedIntoCentralResolver!==false||evidence.discordLiveValidated!==false||
 evidence.productionChanged!==false||evidence.inventoryConservedChecks<3)
 throw new Error('A evidência exagera integração, Discord ou produção.');
const protectedFiles={
 'src/duelEngineCurrent.ts':'7e16627a2d4e1c7d0aff52fc9e63dc6b85f0f867',
 'src/monsterEffects.ts':'c8ba857e3e6534b1a42dde35e9f2a3a36e51bdf2',
 'src/effectRegistry.ts':'568324c1fbd7a2e43e260625c9af77e76c851cda',
 'src/cardMetadata.ts':'2e9680f0f31824ba6abb59e4abdcd863cf68f2dd',
 'src/cardCertifications.ts':'3725be7ab73c4ce441cdf561037acfaeaa321f6e',
 'src/effectDefinitions.ts':'5f028fc86497aa35793a8bb3a722ef5c3697e9e3',
 'src/releasedCardIds.ts':'2220c352edd047a7cdc5881cb18f88282827b9f1',
 'catalog/engine-v9/manifest.json':'f59955155af85aa94b3a91231ff1a279a1d65f07'
};
for(const [file,expected] of Object.entries(protectedFiles)){
 const actual=execFileSync('git',['hash-object',file],{cwd:root,encoding:'utf8'}).trim();
 if(actual!==expected)throw new Error('Arquivo central/catálogo alterado: '+file);
}
console.log(JSON.stringify({
 mission:'M725',scenarios:evidence.scenarioCount,passed:evidence.completed,
 behaviorVerifiedCards:evidence.verifiedCards,engineCertifiedCards:catalog.cards.length,
 newEngineCertifications:0,inventoryGrants:0,catalogRevision:manifest.current
},null,2));
