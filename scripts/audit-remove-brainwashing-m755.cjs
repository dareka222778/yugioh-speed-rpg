'use strict';
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {getDuelCard,getPlayableCard}=require('../dist/effectRegistry');
const cardId='94739788';
const allowed=new Set([
 'src/removeBrainwashingTagAdapter.ts',
 'tests/removeBrainwashingTagAdapter.test.cjs',
 'scripts/audit-remove-brainwashing-m755.cjs',
 'docs/evidence/m755-remove-brainwashing.json',
 '.github/workflows/m755-remove-brainwashing.yml'
]);
const changed=execFileSync('git',['diff','--name-only','65452e135e8b953362494852fd5ee3ad985b9246...HEAD'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
const unexpected=changed.filter(path=>!allowed.has(path));
if(unexpected.length)throw new Error('Arquivos fora do escopo M755: '+unexpected.join(', '));
for(const path of ['src/cardMetadata.ts','src/cardCertifications.ts','src/effectRegistry.ts','src/duelEngineCurrent.ts','src/monsterEffects.ts']){
 if(fs.readFileSync(path,'utf8').includes(cardId))throw new Error('Passcode foi admitido fora do adapter: '+path);
}
if(getDuelCard(cardId)!==undefined||getPlayableCard(cardId)!==undefined)throw new Error('Remove Brainwashing foi admitida no catálogo.');
const evidence=JSON.parse(fs.readFileSync('docs/evidence/m755-remove-brainwashing.json','utf8'));
if(evidence.card.id!==cardId||evidence.counts.newEngineCertifiedCards!==0||evidence.counts.inventoryGrants!==0){
 throw new Error('Evidência M755 inconsistente.');
}
console.log(JSON.stringify({
 mission:'M755',adapterOnly:true,cardId,changedFiles:changed,
 engineCertifiedCards:evidence.counts.engineCertifiedCards,
 newEngineCertifiedCards:0,adapterBehaviorVerifiedCards:evidence.counts.adapterBehaviorVerifiedCards,
 inventoryGrants:0,discordLive:false
},null,2));
