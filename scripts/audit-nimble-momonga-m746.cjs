'use strict';
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const fail=message=>{console.error('[M746 audit] '+message);process.exitCode=1;};
const read=relative=>fs.readFileSync(path.join(root,relative),'utf8');
const resultsPath=path.join(root,'artifacts/m746-nimble-momonga-results.json');
if(!fs.existsSync(resultsPath)){fail('artefato de cenários ausente');process.exit(1);}
const result=JSON.parse(fs.readFileSync(resultsPath,'utf8'));
const evidence=JSON.parse(read('docs/evidence/m746-nimble-momonga.json'));
const certifications=read('src/cardCertifications.ts');
const metadata=read('src/cardMetadata.ts');
const adapter=read('src/nimbleMomongaTagAdapter.ts');
const reservation=JSON.parse(read('coordination/state.json'));
const certCount=[...certifications.matchAll(/^\s*"\d{8}"\s*:/gm)].length;
const id='22567609';
if(result.mission!=='M746')fail('mission ID divergente');
if(result.scenarioCount<30||result.completed!==result.scenarioCount||result.failed!==0)fail('suite focada não completou 30+ cenários');
if(result.inventoryConservationChecks<8||!result.noInventoryGrants||!result.physicalInventoryConserved||!result.privateHandsPreserved)fail('invariantes de inventário/mãos não foram comprovadas');
if(certCount!==969||result.engineCertifiedCards!==969||result.newEngineCertifiedCards!==0)fail('baseline de certificação mudou; este adapter não pode certificar cartas');
if(certifications.includes(id)||metadata.includes(id))fail('passcode já consta no catálogo/certificações');
if(!adapter.includes("NIMBLE_MOMONGA_ID='22567609'")||!adapter.includes('lpGain:1000'))fail('contrato do adapter incompleto');
if(evidence.card.id!==id||evidence.card.konamiCid!==4922||evidence.scope!=='isolated-adapter-only')fail('evidência de identidade/escopo inválida');
const active=(reservation.activeReservations||[]).filter(item=>item.runId!=='work-20261201T012920-0300-M746');
if(active.some(item=>(item.cardIds||[]).includes(id)))fail('passcode já reservado por outro agente');
if(result.adapterBehaviorVerifiedCards!==1||result.certification!=='not-certified')fail('contagem de comportamento/certificação inconsistente');
if(process.exitCode){process.exit(process.exitCode);}
console.log(JSON.stringify({mission:'M746',scenarios:result.scenarioCount,passed:result.completed,
 certificationBaseline:certCount,newEngineCertifiedCards:0,adapterBehaviorVerifiedCards:1,
 inventoryConservationChecks:result.inventoryConservationChecks,inventoryGrants:0,audit:'passed'},null,2));
