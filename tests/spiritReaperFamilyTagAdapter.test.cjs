'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/spiritReaperFamilyTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||card.field===true)return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',10),spellIds=unique('spell',6),trapIds=unique('trap',6);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,10);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);assert.equal(fusionIds.length,5);
const deck=[...monsterIds.slice(0,8),...spellIds,...trapIds];assert.equal(deck.length,20);
const fixture={spirit:monsterIds[0],nightmare:fusionIds[0],enemy:monsterIds[1],other:monsterIds[2]};
const definitions={
 [fixture.spirit]:{kind:'monster',effect:'spirit-reaper'},
 [fixture.nightmare]:{kind:'monster',effect:'reaper-on-the-nightmare'}
};
const lookup=id=>definitions[id];
let scenarioCount=0,completed=0,inventoryChecks=0,privateHandChecks=0;
function check(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m734-spirit-reaper-family'});
 return adapter.createSpiritReaperFamilySession(duel,lookup,isNegated);
}
function holder(duel,seat){const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];}
function take(duel,seat,id,zones=['hand','deck','extra']){
 const held=holder(duel,seat);
 for(const zone of zones){const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];}
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function deploy(session,ownerSeat,team,id,faceUp=true,position='atk'){
 const card=take(session.duel,ownerSeat,id),turn=session.duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,lastSummonedTurn:turn,changed:turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(session.duel.core);return monster;
}
function directEvent(session,eventId,source,sequence=1,amount=300){
 session.duel.core.phase='battle';session.duel.core.resume='battle';
 return {eventId,sequence,turn:session.duel.core.turn,activeSeat:session.duel.cursor,
  sourceUid:source.uid,damageToTeam:(1-(session.duel.cursor%2))%2,damageKind:'battle',directAttack:true,amount};
}
function targetEvent(session,eventId,target,sourceKind='spell',sequence=1){
 session.duel.core.phase='main';
 return {eventId,sequence,turn:session.duel.core.turn,activeSeat:session.duel.cursor,targetUid:target.uid,sourceKind};
}
function targetResolution(event,overrides={}){
 return {eventId:event.eventId+'-resolve',activationEventId:event.eventId,sequence:event.sequence+1,
  turn:event.turn,activeSeat:event.activeSeat,effectResolved:true,...overrides};
}
function inventory(duel){return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));}
function assertInventorySame(before,duel){
 const after=inventory(duel);assert.equal(after.size,before.size);
 for(const [uid,id] of before)assert.equal(after.get(uid),id);inventoryChecks++;
}
function hands(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).hand.map(card=>card.uid);return result;
}
function assertHandsSame(before,duel){assert.deepEqual(hands(duel),before);privateHandChecks++;}
function removeAndReenter(session,team,monster){
 const player=session.duel.core.players[team],index=player.monsters.findIndex(card=>card.uid===monster.uid);
 assert.notEqual(index,-1);const [card]=player.monsters.splice(index,1);
 player.grave.push({uid:card.uid,id:card.id});synchronizeCardLifetimes(session.duel.core);
 const graveIndex=player.grave.findIndex(card=>card.uid===monster.uid),[ref]=player.grave.splice(graveIndex,1);
 player.monsters.push({...ref,position:'atk',faceUp:true,entered:session.duel.core.turn,
  lastSummonedTurn:session.duel.core.turn,changed:session.duel.core.turn,attacked:0,atkBoost:0,
  defBoost:0,owner:monster.owner});synchronizeCardLifetimes(session.duel.core);
}
function prepareDirect(session,eventId,kind='spirit'){
 const team=session.duel.cursor%2,source=deploy(session,session.duel.cursor,team,kind==='spirit'?fixture.spirit:fixture.nightmare);
 const event=directEvent(session,eventId,source),plan=adapter.prepareDirectAttackDamage(session,event);
 return {source,event,plan};
}
function prepareTarget(session,eventId,kind='spirit',ownerSeat=0,team=1,sourceKind='spell',faceUp=true){
 const target=deploy(session,ownerSeat,team,kind==='spirit'?fixture.spirit:fixture.nightmare,faceUp);
 const event=targetEvent(session,eventId,target,sourceKind),plan=adapter.prepareTargetedEffect(session,event);
 return {target,event,plan};
}

check('As identidades oficiais e CIDs são conhecidos, mas nenhuma carta é certificada',()=>{
 assert.equal(adapter.SPIRIT_REAPER_ID,'23205979');assert.equal(adapter.REAPER_ON_THE_NIGHTMARE_ID,'85684223');
 assert.equal(adapter.SPIRIT_REAPER_KONAMI_CID,5526);assert.equal(adapter.REAPER_ON_THE_NIGHTMARE_KONAMI_CID,5528);
 for(const id of [adapter.SPIRIT_REAPER_ID,adapter.REAPER_ON_THE_NIGHTMARE_ID]){
  assert.equal(enabledCardIds.includes(id),false);assert.equal(getDuelCard(id),undefined);}
 assert.deepEqual(adapter.defaultSpiritReaperFamilyLookup(adapter.SPIRIT_REAPER_ID),{kind:'monster',effect:'spirit-reaper'});
 assert.deepEqual(adapter.defaultSpiritReaperFamilyLookup(adapter.REAPER_ON_THE_NIGHTMARE_ID),{kind:'monster',effect:'reaper-on-the-nightmare'});
});
check('Ambos resistem à destruição em batalha quando face-up e não negados',()=>{
 const session=setup(),spirit=deploy(session,0,0,fixture.spirit),nightmare=deploy(session,1,1,fixture.nightmare);
 assert.equal(adapter.isBattleIndestructible(session,spirit.uid),true);
 assert.equal(adapter.isBattleIndestructible(session,nightmare.uid),true);
});
check('A proteção de batalha deixa de existir se o monstro estiver face-down',()=>{
 const session=setup(),spirit=deploy(session,0,0,fixture.spirit,false,'def');
 assert.equal(adapter.isBattleIndestructible(session,spirit.uid),false);
});
check('A negação desativa a proteção de batalha',()=>{
 let blocked='';const session=setup(2,(duel,uid)=>uid===blocked),spirit=deploy(session,2,0,fixture.spirit);
 blocked=spirit.uid;assert.equal(adapter.isBattleIndestructible(session,spirit.uid),false);
});
check('Reaper on the Nightmare pode atacar diretamente mesmo com monstros adversários',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.nightmare),enemy=deploy(session,3,1,fixture.enemy);
 assert.ok(enemy.uid);assert.equal(adapter.canDeclareDirectAttack(session,source.uid),true);
});
check('Spirit Reaper respeita a regra normal e não ganha ataque direto com monstros adversários',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.spirit);deploy(session,3,1,fixture.enemy);
 assert.equal(adapter.canDeclareDirectAttack(session,source.uid),false);
});
check('Spirit Reaper pode atacar diretamente quando a equipe adversária não controla monstros',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.spirit);
 assert.equal(adapter.canDeclareDirectAttack(session,source.uid),true);
});
check('Uma carta que não pertence à família nunca recebe o ataque direto adicional',()=>{
 const session=setup(),other=deploy(session,2,0,fixture.other);
 assert.equal(adapter.canDeclareDirectAttack(session,other.uid),false);
});
check('O dano direto positivo de Spirit Reaper descarta uma carta da mão privada ativa do oponente em todas as rotações',()=>{
 for(const first of [0,1,2,3]){
  const session=setup(first),team=first%2,source=deploy(session,first,team,fixture.spirit);
  session.duel.core.phase='battle';session.duel.core.resume='battle';
  const event=directEvent(session,'spirit-direct-'+first,source),plan=adapter.prepareDirectAttackDamage(session,event);
  const beforeHands=hands(session.duel),before=inventory(session.duel),counter=session.duel.core.random.counter;
  const result=adapter.resolveDirectAttackDamage(session,{eventId:event.eventId+'-resolve',activationEventId:event.eventId,
   sequence:2,turn:event.turn,activeSeat:event.activeSeat});
  assert.equal(result.status,'random-discarded');
  assert.equal(holder(session.duel,plan.opponentSeat).hand.length,beforeHands[plan.opponentSeat].length-1);
  const inactive=(plan.opponentSeat+2)%4;assert.deepEqual(hands(session.duel)[inactive],beforeHands[inactive]);
  assert.ok(session.duel.core.players[plan.opponentTeam].grave.length>0);
  assert.ok(session.duel.core.random.counter>counter);
  assert.equal(Object.hasOwn(result,'discardedUid'),false);assert.equal(Object.hasOwn(result,'discardedCardId'),false);
  assertInventorySame(before,session.duel);
 }
});
check('Reaper on the Nightmare descarta somente após dano direto positivo, mesmo com monstros adversários',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.nightmare);deploy(session,3,1,fixture.enemy);
 const event=directEvent(session,'nightmare-direct',source,1,800),plan=adapter.prepareDirectAttackDamage(session,event),before=hands(session.duel);
 const result=adapter.resolveDirectAttackDamage(session,{eventId:'nightmare-direct-resolve',activationEventId:event.eventId,
  sequence:2,turn:event.turn,activeSeat:event.activeSeat});
 assert.equal(result.status,'random-discarded');
 assert.equal(holder(session.duel,plan.opponentSeat).hand.length,before[plan.opponentSeat].length-1);
});
check('Ataque sem dano positivo não pode preparar o gatilho',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.spirit);
 assert.throws(()=>adapter.prepareDirectAttackDamage(session,directEvent(session,'zero-damage',source,1,0)),/dano de batalha positivo/);
});
check('Dano de efeito ou dano de batalha contra monstro não prepara descarte',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.spirit),event=directEvent(session,'wrong-damage',source);
 assert.throws(()=>adapter.prepareDirectAttackDamage(session,{...event,damageKind:'effect'}),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareDirectAttackDamage(session,{...event,directAttack:false}),/dano de batalha positivo/);
});
check('Uma fonte negada antes do ataque não prepara o gatilho',()=>{
 const session=setup(2,()=>true),source=deploy(session,2,0,fixture.spirit);
 assert.throws(()=>adapter.prepareDirectAttackDamage(session,directEvent(session,'negated-source',source)),/Reaper face-up ativo/);
});
check('A saída da fonte após ativação impede o descarte sem alterar mãos',()=>{
 const session=setup(),{source,event,plan}=prepareDirect(session,'source-left');
 const before=hands(session.duel),inventoryBefore=inventory(session.duel),player=session.duel.core.players[plan.team];
 const index=player.monsters.findIndex(card=>card.uid===source.uid),[card]=player.monsters.splice(index,1);
 player.grave.push({uid:card.uid,id:card.id});synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveDirectAttackDamage(session,{eventId:'source-left-resolve',activationEventId:event.eventId,
  sequence:2,turn:event.turn,activeSeat:event.activeSeat});
 assert.equal(result.status,'source-lost');assertHandsSame(before,session.duel);assertInventorySame(inventoryBefore,session.duel);
});
check('A negação da ativação do gatilho de dano direto não descarta',()=>{
 const session=setup(),{event}=prepareDirect(session,'trigger-negated'),before=hands(session.duel),counter=session.duel.core.random.counter;
 const result=adapter.resolveDirectAttackDamage(session,{eventId:'trigger-negated-resolve',activationEventId:event.eventId,
  sequence:2,turn:event.turn,activeSeat:event.activeSeat,effectNegated:true});
 assert.equal(result.status,'effect-negated');assertHandsSame(before,session.duel);assert.equal(session.duel.core.random.counter,counter);
});
check('Mão vazia do representante adversário resolve sem consumir aleatoriedade',()=>{
 const session=setup(),{event,plan}=prepareDirect(session,'empty-opponent-hand'),held=holder(session.duel,plan.opponentSeat);
 held.deck.push(...held.hand.splice(0));synchronizeCardLifetimes(session.duel.core);
 const counter=session.duel.core.random.counter,before=inventory(session.duel);
 const result=adapter.resolveDirectAttackDamage(session,{eventId:'empty-opponent-hand-resolve',activationEventId:event.eventId,
  sequence:2,turn:event.turn,activeSeat:event.activeSeat});
 assert.equal(result.status,'no-op-empty-hand');assert.equal(session.duel.core.random.counter,counter);assertInventorySame(before,session.duel);
});
check('O descarte não aplica a regra de mão 6 antes da End Phase',()=>{
 const session=setup(),{event,plan}=prepareDirect(session,'hand-eight'),held=holder(session.duel,plan.opponentSeat);
 while(held.hand.length<8){const card=held.deck.shift();assert.ok(card);held.hand.push(card);}
 synchronizeCardLifetimes(session.duel.core);const before=held.hand.length;
 const result=adapter.resolveDirectAttackDamage(session,{eventId:'hand-eight-resolve',activationEventId:event.eventId,
  sequence:2,turn:event.turn,activeSeat:event.activeSeat});
 assert.equal(result.status,'random-discarded');assert.equal(held.hand.length,before-1);assert.equal(held.hand.length,7);
});
check('O mesmo estado e a semente persistida reproduzem a mesma carta descartada',()=>{
 const first=setup(),second=setup(),a=prepareDirect(first,'same-random'),b=prepareDirect(second,'same-random');
 const ra=first.duel.core.players[a.plan.opponentTeam].hand.map(card=>card.uid);
 const rb=second.duel.core.players[b.plan.opponentTeam].hand.map(card=>card.uid);assert.deepEqual(ra,rb);
 adapter.resolveDirectAttackDamage(first,{eventId:'same-random-resolve',activationEventId:a.event.eventId,
  sequence:2,turn:a.event.turn,activeSeat:a.event.activeSeat});
 adapter.resolveDirectAttackDamage(second,{eventId:'same-random-resolve',activationEventId:b.event.eventId,
  sequence:2,turn:b.event.turn,activeSeat:b.event.activeSeat});
 assert.deepEqual(first.duel.core.players[a.plan.opponentTeam].grave.map(card=>card.uid),
  second.duel.core.players[b.plan.opponentTeam].grave.map(card=>card.uid));
});
check('Replay de dano direto é idempotente e não consome o fluxo aleatório duas vezes',()=>{
 const session=setup(),{event}=prepareDirect(session,'direct-replay');
 const resolution={eventId:'direct-replay-resolve',activationEventId:event.eventId,sequence:2,turn:event.turn,activeSeat:event.activeSeat};
 const first=adapter.resolveDirectAttackDamage(session,resolution),counter=session.duel.core.random.counter;
 const replay=adapter.resolveDirectAttackDamage(session,resolution);
 assert.equal(first.status,'random-discarded');assert.equal(replay.status,'duplicate');assert.equal(session.duel.core.random.counter,counter);
});
check('Alvo face-up de Spell é destruído após a resolução e retorna ao Cemitério do proprietário físico',()=>{
 const session=setup(),{target,event,plan}=prepareTarget(session,'target-spell','spirit',0,1,'spell');
 assert.ok(plan);const before=inventory(session.duel),result=adapter.resolveTargetedEffect(session,targetResolution(event));
 assert.equal(result.status,'destroyed');assert.equal(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid),false);
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===target.uid));
 assert.equal(session.duel.core.players[1].grave.some(card=>card.uid===target.uid),false);assertInventorySame(before,session.duel);
});
check('Alvo face-up de Trap ou Effect Monster também ativa a autodestruição',()=>{
 for(const sourceKind of ['trap','effect-monster']){
  const session=setup(),{target,event,plan}=prepareTarget(session,'target-'+sourceKind,'nightmare',0,1,sourceKind);
  assert.ok(plan);assert.equal(adapter.resolveTargetedEffect(session,targetResolution(event)).status,'destroyed');
  assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===target.uid));
 }
});
check('Efeito-alvo não resolvido não destrói o Reaper',()=>{
 const session=setup(),{target,event,plan}=prepareTarget(session,'target-not-resolved');
 assert.ok(plan);const before=inventory(session.duel);
 assert.equal(adapter.resolveTargetedEffect(session,targetResolution(event,{effectResolved:false})).status,'effect-not-resolved');
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));assertInventorySame(before,session.duel);
});
check('Negação do efeito que escolheu o alvo impede a autodestruição',()=>{
 const session=setup(),{target,event,plan}=prepareTarget(session,'target-effect-negated');
 assert.ok(plan);const before=inventory(session.duel);
 assert.equal(adapter.resolveTargetedEffect(session,targetResolution(event,{effectNegated:true})).status,'effect-negated');
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));assertInventorySame(before,session.duel);
});
check('Reaper face-down no momento da seleção não cria gatilho de autodestruição',()=>{
 const session=setup(),target=deploy(session,0,1,fixture.spirit,false,'def');
 assert.equal(adapter.prepareTargetedEffect(session,targetEvent(session,'target-face-down-at-start',target)),undefined);
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
});
check('Reaper que fica face-down antes da resolução não é destruído',()=>{
 const session=setup(),{target,event,plan}=prepareTarget(session,'target-flips-down');
 assert.ok(plan);target.faceUp=false;target.position='def';
 assert.equal(adapter.resolveTargetedEffect(session,targetResolution(event)).status,'target-face-down');
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
});
check('Sair e retornar ao campo cria novo epoch e invalida o alvo original',()=>{
 const session=setup(),{target,event,plan}=prepareTarget(session,'target-reentered');
 assert.ok(plan);removeAndReenter(session,1,target);
 assert.equal(adapter.resolveTargetedEffect(session,targetResolution(event)).status,'target-lost');
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
});
check('A negação do próprio Reaper na resolução desativa a autodestruição',()=>{
 let blocked='';const session=setup(2,(duel,uid)=>uid===blocked),{target,event,plan}=prepareTarget(session,'target-self-negated');
 assert.ok(plan);blocked=target.uid;
 assert.equal(adapter.resolveTargetedEffect(session,targetResolution(event)).status,'target-negated');
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
});
check('Replay da autodestruição não move a carta duas vezes',()=>{
 const session=setup(),{target,event,plan}=prepareTarget(session,'target-replay');assert.ok(plan);
 const resolution=targetResolution(event),first=adapter.resolveTargetedEffect(session,resolution),replay=adapter.resolveTargetedEffect(session,resolution);
 assert.equal(first.status,'destroyed');assert.equal(replay.status,'duplicate');
 assert.equal(session.duel.core.players[0].grave.filter(card=>card.uid===target.uid).length,1);
});
check('A identidade física, quatro mãos privadas, zonas 3+3 e Extra Deck 5 são conservados',()=>{
 const session=setup(),{event,plan}=prepareDirect(session,'owner-rules'),before=inventory(session.duel),beforeHands=hands(session.duel);
 adapter.resolveDirectAttackDamage(session,{eventId:'owner-rules-resolve',activationEventId:event.eventId,
  sequence:2,turn:event.turn,activeSeat:event.activeSeat});
 assertInventorySame(before,session.duel);for(const player of session.duel.core.players){
  assert.ok(player.monsters.length<=3);assert.ok(player.backrow.length<=3);}
 for(const held of Object.values(session.duel.reserves))assert.ok(held.extra.length<=5);
 assert.equal(hands(session.duel)[(plan.opponentSeat+2)%4].length,beforeHands[(plan.opponentSeat+2)%4].length);
 assert.equal(session.duel.core.random.algorithm,'hmac-sha256-v1');
});
after(()=>{
 const root=path.resolve(__dirname,'..'),manifest=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9/manifest.json'),'utf8'));
 const revision=manifest.revisions.find(item=>item.id===manifest.current);
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9',revision.file),'utf8'));
 const evidence={mission:'M734',passed:completed===scenarioCount,scenarioCount,completed,
  cards:[{id:adapter.SPIRIT_REAPER_ID,name:'Spirit Reaper'},{id:adapter.REAPER_ON_THE_NIGHTMARE_ID,name:'Reaper on the Nightmare'}],
  verifiedCards:2,catalogRevision:manifest.current,certifiedCardsBefore:catalog.cards.length,
  certifiedCardsAfter:catalog.cards.length,newCertifications:0,
  cardsAbsentFromEngineCatalog:!catalog.cards.some(card=>[adapter.SPIRIT_REAPER_ID,adapter.REAPER_ON_THE_NIGHTMARE_ID].includes(String(card.id))),
  inventoryChecks,privateHandChecks,inventoryGrants:0,integratedIntoCentralResolver:false,discordLiveValidated:false,productionChanged:false};
 fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
 fs.writeFileSync(path.join(root,'artifacts/m734-spirit-reaper-family-results.json'),JSON.stringify(evidence,null,2)+'\n');
});
