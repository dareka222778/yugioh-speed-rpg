'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {getPlayableCard,getDuelCard}=require('../dist/effectRegistry');
const evidencePath=path.join(__dirname,'..','docs','evidence','m705-flip-control-theft.json');
const testPath=path.join(__dirname,'..','tests','flipControlTheftTagAdapter.test.cjs');
const evidence=JSON.parse(fs.readFileSync(evidencePath,'utf8'));
const testSource=fs.readFileSync(testPath,'utf8');
if(evidence.format!==1||evidence.mission!=='M705')throw new Error('Cabeçalho de evidência M705 inválido.');
if(!Array.isArray(evidence.cards)||evidence.cards.length!==2)throw new Error('M705 exige exatamente duas cartas candidatas.');
const expected=new Set(['05257687','37620434']);
if(evidence.cards.some(card=>!expected.has(card.id)||card.admitted!==false||card.certified!==false))
 throw new Error('Carta fora do escopo ou admissão/certificação indevida.');
for(const id of expected){
 if(getPlayableCard(id)||getDuelCard(id))throw new Error('Carta M705 foi admitida indevidamente: '+id);
}
const scenarioCount=(testSource.match(/\btest\(/g)||[]).length;
if(scenarioCount<25||evidence.scenarioCount!==scenarioCount)
 throw new Error('Contagem de cenários não corresponde à suíte focada.');
if(evidence.verification.automaticCertifications!==0||evidence.verification.behaviorCertifiedCards!==0||
 evidence.verification.inventoryGranted!==0)throw new Error('Evidência registra efeito colateral proibido.');
if(evidence.production.merge!==false||evidence.production.deploy!==false||
 evidence.production.liveDiscordValidation!==false)throw new Error('A evidência não pode declarar merge/deploy/Discord sem autorização.');
console.log(JSON.stringify({
 mission:'M705',cards:2,scenarios:scenarioCount,admitted:0,certified:0,
 automaticCertifications:0,inventoryGranted:0
}));
