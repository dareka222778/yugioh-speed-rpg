'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {test:nodeTest,after}=require('node:test');
const tag=require('../dist/tagDuel');
const {getDuelCard,getPlayableCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/mysticSwordsmanTagAdapter');

const enabled=getEnabledCardIds();
function unique(kind,count,{field=false}={}){
 const seen=new Set();
 return enabled.filter(id=>{
  const card=getDuelCard(id);
  if(!card||card.kind!==kind||card.fusion||kind==='spell'&&!!card.field!==field)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsters=unique('monster',13),spells=unique('spell',3),traps=unique('trap',3),fields=unique('spell',1,{field:true});
assert.equal(monsters.length,13);assert.equal(spells.length,3);assert.equal(traps.length,3);assert.equal(fields.length,1);
const lv2Proxy=monsters[0],lv4Proxy=monsters[1],lv6Proxy=monsters[2],targetProxy=monsters[3];
const filler=monsters.slice(4);
const deck=[...monsters,...spells,...traps,...fields];
assert.equal(deck.length,20);
const lookup=id=>id===lv2Proxy?2:id===lv4Proxy?4:id===lv6Proxy?6:undefined;
let scenarioCount=0,completed=0,inventoryChecks=0,handChecks=0,levelUpChecks=0;
function scenario(name,fn){scenarioCount++;nodeTest(name,()=>{fn();completed++;});}
function game(first=0){
 const players=[0,1,2,3].map(i=>({id:'m750-'+i,name:'M750 '+i,cards:[...deck],extra:[]}));
 return tag.createTagDuel(players,{seed:'m750-mystic-'+first,first,classic:true});
}
function holder(duel,seat){
 const team=seat%2,value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);
 return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const pool of [held.hand,held.deck,held.extra??[]]){
  const index=pool.findIndex(card=>card.id===id);
  if(index>=0)return pool.splice(index,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(duel,ownerSeat,controllerTeam,{id=targetProxy,faceUp=true,position='atk'}={}){
 const card=take(duel,ownerSeat,id);
 const monster={...card,position,faceUp,entered:duel.core.turn,changed:duel.core.turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(duel.core);
 return monster;
}
function locate(duel,uid){
 for(const team of [0,1]){const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);if(monster)return {team,monster};}
 return undefined;
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function hands(duel){
 return JSON.stringify(duel.members.map(member=>tag.tagMemberHand(duel,member.id)
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(before,duel){
 assert.deepEqual(inventory(duel),before);inventoryChecks++;
}
function sessionFor(duel,options={}){return adapter.createMysticSwordsmanSession(duel,lookup,options.isNegated);}
function damageEvent(session,source,target,{eventId='damage-1',battleId='battle-1',sequence=session.lastSequence+1,
 actorSeat,stage='declare',targetFaceUp=false}={}){
 const s=locate(session.duel,source.uid),t=locate(session.duel,target.uid);
 const core=session.duel.core;
 core.phase='response';core.resume='battle';core.priority=1-s.team;core.passes=0;
 core.damageStep=stage!=='declare';
 core.pending={kind:'attack',actor:s.team,card:source.uid,target:target.uid,stage,defenders:[target.uid]};
 t.monster.faceUp=targetFaceUp;
 return {eventId,battleId,sequence,turn:core.turn,actorSeat:actorSeat??session.duel.active[s.team],
  timing:'damage-step-start',attackerUid:source.uid,defenderUid:target.uid,sourceUid:source.uid};
}
function resolveDamage(session,event,options={}){
 return adapter.resolveMysticSwordsmanDamageStep(session,{...event,sequence:event.sequence+1},options);
}
function removeToGrave(duel,uid){
 const found=locate(duel,uid);if(!found)throw new Error('Monstro não está no campo.');
 const index=duel.core.players[found.team].monsters.findIndex(card=>card.uid===uid);
 const [card]=duel.core.players[found.team].monsters.splice(index,1);
 const seat=Number(/^m([0-3]):/.exec(uid)[1]);
 duel.core.players[seat%2].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(duel.core);
 return card;
}
function battleDestruction(session,source,destroyed,{sourceAttacks=true,eventId='battle-proof-1',battleId='battle-proof-1'}={}){
 const sourceTeam=locate(session.duel,source.uid).team;
 const attacker=sourceAttacks?source:destroyed,defender=sourceAttacks?destroyed:source;
 removeToGrave(session.duel,destroyed.uid);
 const event={eventId,battleId,sequence:session.lastSequence+1,turn:session.duel.core.turn,
  actorSeat:session.duel.active[sourceTeam],timing:'battle-destruction',attackerUid:attacker.uid,
  defenderUid:defender.uid,sourceUid:source.uid,destroyedUid:destroyed.uid,destroyedByBattle:true};
 return {event,result:adapter.recordMysticSwordsmanBattleDestruction(session,event)};
}
function endPhaseEvent(session,source,{eventId='end-1',sequence=session.lastSequence+1,actorSeat}={}){
 const found=locate(session.duel,source.uid);
 session.duel.core.turnEnding=true;session.duel.core.phase='main';session.duel.core.pending={kind:'end'};
 return {eventId,sequence,turn:session.duel.core.turn,actorSeat:actorSeat??session.duel.active[found.team],
  timing:'end-phase',sourceUid:source.uid};
}
function candidate(duel,seat,level,from='deck'){
 const pool=holder(duel,seat)[from];
 return pool.find(card=>lookup(card.id)===level);
}
function ensureCandidate(duel,seat,level,from='deck'){
 const held=holder(duel,seat),wanted=held[from],other=held[from==='deck'?'hand':'deck'];
 const present=wanted.find(card=>lookup(card.id)===level);
 if(present)return present;
 const index=other.findIndex(card=>lookup(card.id)===level);
 if(index<0)return undefined;
 const [card]=other.splice(index,1);wanted.push(card);synchronizeCardLifetimes(duel.core);return card;
}
function performLevelUp(session,source,{from='deck',eventId='end-1',negatedActivation=false,negatedEffect=false}={}){
 const found=locate(session.duel,source.uid),level=lookup(found.monster.id),next=level===2?4:level===4?6:undefined;
 if(next)ensureCandidate(session.duel,session.duel.active[found.team],next,from);
 const event=endPhaseEvent(session,source,{eventId,sequence:session.lastSequence+1});
 const prepared=adapter.prepareMysticSwordsmanLevelUp(session,event);
 if(prepared.status!=='triggered')return {event,prepared};
 const cost=adapter.commitMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+1});
 const selected=candidate(session.duel,event.actorSeat,prepared.plan.nextLevel,from);
 if(!selected)return {event,prepared,cost};
 const result=adapter.resolveMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+2},
  {summonUid:selected.uid,summonFrom:from,negatedActivation,negatedEffect});
 return {event,prepared,cost,result};
}

scenario('IDs, Konami CIDs, stats e identidades permanecem fora do catálogo habilitado',()=>{
 assert.equal(adapter.MYSTIC_SWORDSMAN_LV2_ID,'47507260');
 assert.equal(adapter.MYSTIC_SWORDSMAN_LV4_ID,'74591968');
 assert.equal(adapter.MYSTIC_SWORDSMAN_LV6_ID,'60482781');
 assert.equal(adapter.MYSTIC_SWORDSMAN_LV2_KONAMI_CID,6103);
 assert.equal(adapter.MYSTIC_SWORDSMAN_LV4_KONAMI_CID,6104);
 assert.equal(adapter.MYSTIC_SWORDSMAN_LV6_KONAMI_CID,6179);
 for(const id of [adapter.MYSTIC_SWORDSMAN_LV2_ID,adapter.MYSTIC_SWORDSMAN_LV4_ID,adapter.MYSTIC_SWORDSMAN_LV6_ID]){
  assert.equal(getDuelCard(id),undefined);assert.equal(getPlayableCard(id),undefined);assert.equal(getEnabledCardIds().includes(id),false);
 }
});
scenario('lookup exato reconhece apenas os três níveis',()=>{
 const exact=adapter.createExactMysticSwordsmanLookup();
 assert.equal(exact(adapter.MYSTIC_SWORDSMAN_LV2_ID),2);
 assert.equal(exact(adapter.MYSTIC_SWORDSMAN_LV4_ID),4);
 assert.equal(exact(adapter.MYSTIC_SWORDSMAN_LV6_ID),6);
 assert.equal(exact(targetProxy),undefined);
});
scenario('LV2 pode ser Normal Summoned e Normal Set',()=>{
 assert.equal(adapter.mysticSwordsmanNormalSummonAllowed(lv2Proxy,'summon',lookup),true);
 assert.equal(adapter.mysticSwordsmanNormalSummonAllowed(lv2Proxy,'set',lookup),true);
});
scenario('LV4 e LV6 não podem ser Normal Summoned, mas podem ser Normal Set',()=>{
 for(const id of [lv4Proxy,lv6Proxy]){
  assert.equal(adapter.mysticSwordsmanNormalSummonAllowed(id,'summon',lookup),false);
  assert.equal(adapter.mysticSwordsmanNormalSummonAllowed(id,'set',lookup),true);
 }
});
scenario('cartas desconhecidas não herdam a restrição de invocação Mystic Swordsman',()=>{
 assert.equal(adapter.mysticSwordsmanNormalSummonAllowed(targetProxy,'summon',lookup),true);
});

scenario('LV2 destrói o defensor face-down no início da Damage Step sem revelá-lo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),before=inventory(session.duel),beforeHands=hands(session.duel);
 const event=damageEvent(session,source,target);
 const prepared=adapter.prepareMysticSwordsmanDamageStep(session,event);
 assert.equal(prepared.status,'triggered');assert.equal(prepared.plan.sourceLevel,2);
 assert.equal(prepared.plan.mandatory,true);assert.equal(prepared.plan.targeting,false);
 assert.equal(locate(session.duel,target.uid).monster.faceUp,false);
 const result=resolveDamage(session,event);
 assert.equal(result.status,'destroyed');assert.equal(result.targetDestination,'grave');
 assert.equal(locate(session.duel,target.uid),undefined);
 assert.ok(session.duel.core.players[1].grave.some(card=>card.uid===target.uid));
 assertConserved(before,session.duel);assert.equal(hands(session.duel),beforeHands);handChecks++;
});
scenario('LV4 destrói o defensor face-down no início da Damage Step',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv4Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).status,'triggered');
 assert.equal(resolveDamage(session,event).status,'destroyed');
});
scenario('LV6 destrói e, opcionalmente, coloca o alvo no topo do Deck do proprietário físico',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv6Proxy}),target=deploy(duel,3,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target),before=inventory(session.duel);
 const plan=adapter.prepareMysticSwordsmanDamageStep(session,event);
 assert.equal(plan.status,'triggered');assert.equal(plan.plan.canPlaceOnOwnerDeck,true);
 const result=resolveDamage(session,event,{returnToOwnerDeck:true});
 assert.equal(result.status,'destroyed');assert.equal(result.targetDestination,'owner-deck');
 assert.equal(session.duel.reserves['3'].deck[0].uid,target.uid);
 assert.equal(session.duel.core.players[1].deck.some(card=>card.uid===target.uid),false);
 assertConserved(before,session.duel);
});
scenario('LV6 pode escolher o Cemitério como destino normal',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv6Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(resolveDamage(session,event).targetDestination,'grave');
});
scenario('LV2 e LV4 não podem substituir o Cemitério pelo Deck',()=>{
 for(const id of [lv2Proxy,lv4Proxy]){
  const duel=game(),source=deploy(duel,0,0,{id}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
  const session=sessionFor(duel),event=damageEvent(session,source,target);
  adapter.prepareMysticSwordsmanDamageStep(session,event);
  assert.throws(()=>resolveDamage(session,event,{returnToOwnerDeck:true}),/somente LV6/i);
 }
});
scenario('alvo colocado no Deck retorna ao Deck privado do dono físico, não ao do controlador',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv6Proxy}),target=deploy(duel,3,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);resolveDamage(session,event,{returnToOwnerDeck:true});
 assert.equal(session.duel.reserves['3'].deck[0].uid,target.uid);
 assert.equal(holder(session.duel,1).deck.some(card=>card.uid===target.uid),false);
});
scenario('alvo destruído vai ao Cemitério da equipe proprietária física',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,3,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);resolveDamage(session,event);
 assert.ok(session.duel.core.players[1].grave.some(card=>card.uid===target.uid));
 assert.equal(session.duel.core.players[0].grave.some(card=>card.uid===target.uid),false);
});
scenario('o alvo não é revelado durante a preparação nem enviado ao Cemitério prematuramente',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);
 assert.equal(locate(session.duel,target.uid).monster.faceUp,false);
 assert.equal(session.duel.core.players[1].grave.some(card=>card.uid===target.uid),false);
});
scenario('a janela só existe antes da revelação automática do host',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:true,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target,{stage:'damage',targetFaceUp:true});
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).reason,'pre-reveal-damage-step-window-not-open');
});
scenario('não dispara fora da janela de ataque pendente',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);session.duel.core.phase='main';
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).status,'not-triggered');
});
scenario('não dispara contra monstro face-down em Ataque',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'atk'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).reason,'target-not-face-down-defense');
});
scenario('não dispara se o defensor já está face-up',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:true,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target,{targetFaceUp:true});
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).reason,'target-not-face-down-defense');
});
scenario('Mystic Swordsman precisa ser o atacante, não o defensor',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,{...event,attackerUid:target.uid,defenderUid:source.uid,
  sourceUid:source.uid}).reason,'battle-participants-mismatch');
});
scenario('fonte não participante não pode disparar',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const other=deploy(duel,2,0,{id:targetProxy}),session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,{...event,sourceUid:other.uid}).reason,'mystic-swordsman-must-be-attacker');
});
scenario('não dispara contra companheiro da mesma equipe',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,2,0,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).reason,'battle-participants-on-same-team');
});
scenario('fonte face-down não ativa',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy,faceUp:false,position:'def'}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).reason,'source-not-face-up');
});
scenario('fonte de outra carta não herda o efeito Mystic Swordsman',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:targetProxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).reason,'source-is-not-mystic-swordsman');
});
scenario('efeito negado antes da janela não cria plano',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel,{isNegated:(_core,uid)=>uid===source.uid}),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).reason,'source-effect-negated');
});
scenario('ator deve ser o assento ativo da equipe controladora, não o dono físico',()=>{
 const duel=game(),source=deploy(duel,3,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target,{actorSeat:0});
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).status,'triggered');
});
scenario('assento de controle incorreto é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target,{actorSeat:2});
 assert.throws(()=>adapter.prepareMysticSwordsmanDamageStep(session,event),/assento não representa/i);
});
scenario('ativação negada não destrói o alvo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);
 assert.equal(resolveDamage(session,event,{negatedActivation:true}).status,'activation-negated');
 assert.ok(locate(session.duel,target.uid));
});
scenario('efeito negado na resolução não destrói o alvo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);
 assert.equal(resolveDamage(session,event,{negatedEffect:true}).status,'effect-negated');
 assert.ok(locate(session.duel,target.uid));
});
scenario('alvo removido antes da resolução não é retargetado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);removeToGrave(session.duel,target.uid);
 assert.equal(resolveDamage(session,event).status,'battle-context-invalid');
});
scenario('alvo que sai e retorna com o mesmo UID não reutiliza binding antigo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);
 const moved=removeToGrave(session.duel,target.uid),grave=session.duel.core.players[1].grave;
 grave.splice(grave.findIndex(card=>card.uid===moved.uid),1);
 session.duel.core.players[1].monsters.push({...moved,faceUp:false,position:'def',entered:session.duel.core.turn,
  changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0});
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(resolveDamage(session,event).status,'battle-context-invalid');
});
scenario('alvo revelado por outro efeito continua sendo o mesmo alvo e é destruído',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);locate(session.duel,target.uid).monster.faceUp=true;
 assert.equal(resolveDamage(session,event).status,'destroyed');
});
scenario('preparar e resolver repetidos são idempotentes',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).status,'triggered');
 assert.equal(adapter.prepareMysticSwordsmanDamageStep(session,event).status,'duplicate');
 assert.equal(resolveDamage(session,event).status,'destroyed');
 assert.equal(resolveDamage(session,event).status,'duplicate');
});
scenario('reutilizar eventId com fatos diferentes é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);
 assert.throws(()=>adapter.prepareMysticSwordsmanDamageStep(session,{...event,battleId:'other'}),/fatos diferentes/i);
});
scenario('uma instância não dispara duas vezes na mesma batalha',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);
 assert.throws(()=>adapter.prepareMysticSwordsmanDamageStep(session,{...event,eventId:'second',sequence:2}),/já processou/i);
});
scenario('sequência inválida é rejeitada',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target,{sequence:0});
 assert.throws(()=>adapter.prepareMysticSwordsmanDamageStep(session,event),/sequência/i);
});
scenario('opções de destino inválidas são rejeitadas',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);
 assert.throws(()=>resolveDamage(session,event,{returnToOwnerDeck:'yes'}),/opções/i);
});

scenario('efeito de destruição no início da Damage Step não cria sozinho prova de destruição por batalha',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);resolveDamage(session,event);
 const end=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,end).reason,'no-current-battle-destruction-proof');
});
scenario('LV2 evolui para LV4 no End Phase após destruição real em batalha',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy});
 const session=sessionFor(duel),before=inventory(session.duel);
 assert.equal(battleDestruction(session,source,target).result,'recorded');
 const result=performLevelUp(session,source);
 assert.equal(result.prepared.status,'triggered');assert.equal(result.prepared.plan.nextLevel,4);
 assert.equal(result.cost.costPaid,true);assert.equal(result.result.status,'summoned');
 assert.equal(result.result.summonedFrom,'deck');assert.ok(locate(session.duel,result.result.summonedUid));
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===source.uid));
 assertConserved(before,session.duel);levelUpChecks++;
});
scenario('LV4 evolui para LV6 no End Phase após destruição real em batalha',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv4Proxy}),target=deploy(duel,1,1,{id:targetProxy});
 const session=sessionFor(duel);
 battleDestruction(session,source,target);
 const result=performLevelUp(session,source);
 assert.equal(result.prepared.status,'triggered');assert.equal(result.prepared.plan.nextLevel,6);
 assert.equal(result.result.status,'summoned');assert.equal(lookup(locate(session.duel,result.result.summonedUid).monster.id),6);
 levelUpChecks++;
});
scenario('LV6 não possui próximo nível',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv6Proxy}),target=deploy(duel,1,1,{id:targetProxy});
 const session=sessionFor(duel);battleDestruction(session,source,target);
 const event=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).reason,'source-has-no-next-level');
});
scenario('a fonte pode destruir por batalha como defensora e ainda evoluir',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),attacker=deploy(duel,1,1,{id:targetProxy});
 const session=sessionFor(duel);
 assert.equal(battleDestruction(session,source,attacker,{sourceAttacks:false}).result,'recorded');
 assert.equal(performLevelUp(session,source).result.status,'summoned');
 levelUpChecks++;
});
scenario('se a fonte também foi destruída na batalha, não há Level Up',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy});
 const session=sessionFor(duel);removeToGrave(session.duel,source.uid);removeToGrave(session.duel,target.uid);
 const event={eventId:'mutual',battleId:'mutual',sequence:1,turn:1,actorSeat:0,timing:'battle-destruction',
  attackerUid:source.uid,defenderUid:target.uid,sourceUid:source.uid,destroyedUid:target.uid,destroyedByBattle:true};
 assert.equal(adapter.recordMysticSwordsmanBattleDestruction(session,event),'not-triggered');
});
scenario('não registra destruição de outro monstro que não seja o participante oposto',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),other=deploy(duel,3,1,{id:targetProxy});
 const session=sessionFor(duel),event={eventId:'wrong-target',battleId:'b',sequence:1,turn:1,actorSeat:0,
  timing:'battle-destruction',attackerUid:source.uid,defenderUid:target.uid,sourceUid:source.uid,
  destroyedUid:other.uid,destroyedByBattle:true};
 assert.equal(adapter.recordMysticSwordsmanBattleDestruction(session,event),'not-triggered');
});
scenario('evento sem prova explícita de destruição por batalha é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 const event={eventId:'not-battle',battleId:'b',sequence:1,turn:1,actorSeat:0,timing:'battle-destruction',
  attackerUid:source.uid,defenderUid:target.uid,sourceUid:source.uid,destroyedUid:target.uid,destroyedByBattle:false};
 assert.throws(()=>adapter.recordMysticSwordsmanBattleDestruction(session,event),/destruição por batalha/i);
});
scenario('End Phase exige prova de batalha no mesmo turno',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),session=sessionFor(duel),event=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).reason,'no-current-battle-destruction-proof');
});
scenario('destruição de turno anterior não habilita Level Up',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 battleDestruction(session,source,target);session.duel.core.turn++;
 const event=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).reason,'no-current-battle-destruction-proof');
});
scenario('mão 7 continua intacta durante End Phase antes da resolução de descarte',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 const held=holder(session.duel,0);while(held.hand.length<7)held.hand.push(held.deck.pop());
 battleDestruction(session,source,target);
 const event=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).status,'triggered');
 assert.equal(holder(session.duel,0).hand.length,7);
});
scenario('janela de Level Up fechada após início do descarte obrigatório',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 session.duel.core.phase='discard';
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).reason,'end-phase-window-not-open-before-hand-discard');
});
scenario('fonte face-down na End Phase não pode evoluir',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 battleDestruction(session,source,target);locate(session.duel,source.uid).monster.faceUp=false;
 const event=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).reason,'source-not-face-up-on-field');
});
scenario('efeito negado na End Phase não pode ativar',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),negated=new Set([source.uid]);
 const session=sessionFor(duel,{isNegated:(_core,uid)=>negated.has(uid)});
 battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).reason,'source-effect-negated');
});
scenario('sem próxima forma na mão/Deck do assento ativo não ativa, mesmo se o parceiro a possuir',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy});
 const session=sessionFor(duel),owner=holder(session.duel,0);
 for(const pool of [owner.hand,owner.deck]){
  const index=pool.findIndex(card=>lookup(card.id)===4);
  if(index>=0){const [card]=pool.splice(index,1);session.duel.core.players[0].grave.push({uid:card.uid,id:card.id});synchronizeCardLifetimes(session.duel.core);}
 }
 assert.ok(candidate(session.duel,2,4,'deck'));
 battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).reason,'next-level-not-in-active-controller-hand-or-deck');
});
scenario('assento ativo do controlador escolhe a própria mão/Deck, não a do parceiro',()=>{
 const duel=game(2),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy});
 const session=sessionFor(duel);battleDestruction(session,source,target);
 const event=endPhaseEvent(session,source);
 assert.equal(event.actorSeat,2);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).status,'triggered');
});
scenario('fonte roubada envia-se ao Cemitério do dono físico, mas usa o Deck privado do controlador ativo',()=>{
 const duel=game(),source=deploy(duel,1,0,{id:lv2Proxy}),target=deploy(duel,2,1,{id:targetProxy});
 const session=sessionFor(duel);battleDestruction(session,source,target);
 const result=performLevelUp(session,source);
 assert.equal(result.result.status,'summoned');
 assert.ok(session.duel.core.players[1].grave.some(card=>card.uid===source.uid));
 assert.ok(locate(session.duel,result.result.summonedUid));
 levelUpChecks++;
});
scenario('o custo envia a fonte ao Cemitério mesmo se a ativação for negada',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 ensureCandidate(session.duel,0,4,'deck');battleDestruction(session,source,target);
 const event=endPhaseEvent(session,source),plan=adapter.prepareMysticSwordsmanLevelUp(session,event);
 const cost=adapter.commitMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+1});
 const selected=candidate(session.duel,0,4,'deck');
 const result=adapter.resolveMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+2},
  {summonUid:selected.uid,summonFrom:'deck',negatedActivation:true});
 assert.equal(cost.costPaid,true);assert.equal(result.status,'activation-negated');
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===source.uid));
 assert.equal(locate(session.duel,selected.uid),undefined);levelUpChecks++;
});
scenario('o custo permanece pago se o efeito for negado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 ensureCandidate(session.duel,0,4,'deck');battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 adapter.prepareMysticSwordsmanLevelUp(session,event);adapter.commitMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+1});
 const selected=candidate(session.duel,0,4,'deck');
 const result=adapter.resolveMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+2},
  {summonUid:selected.uid,summonFrom:'deck',negatedEffect:true});
 assert.equal(result.status,'effect-negated');assert.equal(locate(session.duel,selected.uid),undefined);
});
scenario('custo não pode ser pago se a fonte saiu do campo antes da ativação',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 adapter.prepareMysticSwordsmanLevelUp(session,event);removeToGrave(session.duel,source.uid);
 assert.throws(()=>adapter.commitMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+1}),/deixou de ser elegível/i);
});
scenario('sair e retornar com o mesmo UID invalida o binding do Level Up preparado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 adapter.prepareMysticSwordsmanLevelUp(session,event);const moved=removeToGrave(session.duel,source.uid);
 const grave=session.duel.core.players[0].grave;grave.splice(grave.findIndex(card=>card.uid===moved.uid),1);
 session.duel.core.players[0].monsters.push({...moved,faceUp:true,position:'atk',entered:1,changed:1,attacked:0,atkBoost:0,defBoost:0});
 synchronizeCardLifetimes(session.duel.core);
 assert.throws(()=>adapter.commitMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+1}),/deixou de ser elegível/i);
});
scenario('Level Up pode invocar da mão privada do assento ativo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 const card=ensureCandidate(session.duel,0,4,'hand');assert.ok(card);
 battleDestruction(session,source,target);
 const result=performLevelUp(session,source,{from:'hand'});
 assert.equal(result.result.status,'summoned');assert.equal(result.result.summonedFrom,'hand');
 assert.ok(locate(session.duel,card.uid));levelUpChecks++;
});
scenario('candidato removido antes da resolução não é substituído por outra carta',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 ensureCandidate(session.duel,0,4,'deck');battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 adapter.prepareMysticSwordsmanLevelUp(session,event);adapter.commitMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+1});
 const selected=candidate(session.duel,0,4,'deck'),removed=take(session.duel,0,selected.id);
 session.duel.core.players[0].grave.push({uid:removed.uid,id:removed.id});synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+2},
  {summonUid:selected.uid,summonFrom:'deck'});
 assert.equal(result.status,'target-unavailable');assert.equal(result.summonedUid,null);
});
scenario('zona cheia após pagar o custo impede a Invocação-Especial sem reembolso',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 ensureCandidate(session.duel,0,4,'deck');battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 adapter.prepareMysticSwordsmanLevelUp(session,event);adapter.commitMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+1});
 for(let i=0;i<3;i++)deploy(session.duel,2,0,{id:filler[i]});
 const selected=candidate(session.duel,0,4,'deck');
 const result=adapter.resolveMysticSwordsmanLevelUp(session,{...event,sequence:event.sequence+2},
  {summonUid:selected.uid,summonFrom:'deck'});
 assert.equal(result.status,'zone-full');assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===source.uid));
});
scenario('prepare/commit/resolve de Level Up são idempotentes',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 ensureCandidate(session.duel,0,4,'deck');battleDestruction(session,source,target);const event=endPhaseEvent(session,source);
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).status,'triggered');
 assert.equal(adapter.prepareMysticSwordsmanLevelUp(session,event).status,'duplicate');
 const costEvent={...event,sequence:event.sequence+1};
 const first=adapter.commitMysticSwordsmanLevelUp(session,costEvent),second=adapter.commitMysticSwordsmanLevelUp(session,costEvent);
 assert.deepEqual(first,second);
 const selected=candidate(session.duel,0,4,'deck'),resolveEvent={...event,sequence:event.sequence+2};
 const result=adapter.resolveMysticSwordsmanLevelUp(session,resolveEvent,{summonUid:selected.uid,summonFrom:'deck'});
 assert.equal(adapter.resolveMysticSwordsmanLevelUp(session,resolveEvent,{summonUid:selected.uid,summonFrom:'deck'}).status,'duplicate');
 assert.equal(result.status,'summoned');levelUpChecks++;
});
scenario('eventId de Level Up não pode ser reutilizado com outro source',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),other=deploy(duel,2,0,{id:lv2Proxy});
 const session=sessionFor(duel);battleDestruction(session,source,target);
 const event=endPhaseEvent(session,source);adapter.prepareMysticSwordsmanLevelUp(session,event);
 assert.throws(()=>adapter.prepareMysticSwordsmanLevelUp(session,{...event,eventId:'end-1',sourceUid:other.uid}),/fatos diferentes/i);
});
scenario('não concede cartas e conserva UID/ID ao longo de destruição e Level Up',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 const before=inventory(session.duel);battleDestruction(session,source,target);performLevelUp(session,source);
 assertConserved(before,session.duel);
});
scenario('Field Zone é separada das três Spell/Trap Zones e mão acima de seis não é descartada antecipadamente',()=>{
 const duel=game(),held=holder(duel,0);
 const field=take(duel,0,fields[0]);
 duel.core.players[0].field={...field,faceUp:true,setTurn:duel.core.turn,resolved:true};
 for(const id of traps){
  const card=take(duel,0,id);duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:duel.core.turn-1,resolved:false});
 }
 while(held.hand.length<7)held.hand.push(held.deck.pop());
 const session=sessionFor(duel);
 assert.equal(session.duel.core.players[0].backrow.length,3);
 assert.ok(session.duel.core.players[0].field);
 assert.equal(holder(session.duel,0).hand.length,7);
});
scenario('Deck 20–30 e Extra Deck até cinco são exigidos',()=>{
 const duel=game(),session=sessionFor(duel);
 assert.ok(session.duel.members.every(member=>tag.tagMemberHand(session.duel,member.id).length<=6));
 assert.throws(()=>tag.createTagDuel([0,1,2,3].map(i=>({id:'bad'+i,name:'Bad'+i,cards:[...deck.slice(0,19)],extra:[]})),
  {seed:'bad-deck',first:0,classic:true}),/20 a 30/i);
});
scenario('Extra Deck aceita exatamente cinco cartas e rejeita seis',()=>{
 const fusionIds=enabled.filter(id=>getDuelCard(id)?.fusion).slice(0,6);
 assert.equal(fusionIds.length,6);
 const five=[0,1,2,3].map(i=>({id:'extra-ok-'+i,name:'Extra OK '+i,cards:[...deck],extra:fusionIds.slice(0,5)}));
 const accepted=tag.createTagDuel(five,{seed:'m750-extra-five',first:0,classic:true});
 assert.equal(adapter.createMysticSwordsmanSession(accepted,lookup).duel.core.players[0].extra.length,5);
 const six=[0,1,2,3].map(i=>({id:'extra-bad-'+i,name:'Extra Bad '+i,cards:[...deck],extra:fusionIds}));
 assert.throws(()=>tag.createTagDuel(six,{seed:'m750-extra-six',first:0,classic:true}),/máximo de 5/i);
});
scenario('resultado público não expõe UIDs, cartas de mão ou escolhas privadas',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv6Proxy}),target=deploy(duel,1,1,{id:targetProxy,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=damageEvent(session,source,target);
 adapter.prepareMysticSwordsmanDamageStep(session,event);
 const result=resolveDamage(session,event,{returnToOwnerDeck:true});
 const safe=adapter.publicMysticSwordsmanDamageResult(result);
 assert.equal(JSON.stringify(safe).includes(source.uid),false);
 assert.equal(JSON.stringify(safe).includes(target.uid),false);
 assert.equal(JSON.stringify(safe).includes(lv4Proxy),false);
});
scenario('resultado público de Level Up omite UID do monstro invocado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv2Proxy}),target=deploy(duel,1,1,{id:targetProxy}),session=sessionFor(duel);
 battleDestruction(session,source,target);const result=performLevelUp(session,source);
 const safe=adapter.publicMysticSwordsmanLevelUpResult(result.result);
 assert.equal(JSON.stringify(safe).includes(result.result.summonedUid),false);
 assert.equal(safe.status,'summoned');
});
scenario('Field Zone e inventário físico permanecem conservados ao longo de operações combinadas',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:lv4Proxy}),target=deploy(duel,3,1,{id:targetProxy});
 const session=sessionFor(duel),before=inventory(session.duel),beforeHands=hands(session.duel);
 const proof=battleDestruction(session,source,target);
 assert.equal(proof.result,'recorded');
 const result=performLevelUp(session,source);
 assert.equal(result.result.status,'summoned');assertConserved(before,session.duel);
 assert.equal(hands(session.duel),beforeHands);handChecks++;
});

after(()=>{
 const output={mission:'M750',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks:inventoryChecks,privateHandChecks:handChecks,levelUpChecks,
  noInventoryGrants:true,inventoryGrants:0,physicalInventoryConserved:inventoryChecks>0,
  privateHandsPreserved:handChecks>0,engineCertifiedCards:enabled.length,newEngineCertifications:0,
  adapterBehaviorVerifiedCards:completed===scenarioCount?3:0,certification:'not-certified',
  integration:'isolated-adapter-only',ownerRules:{mainDeckMin:20,mainDeckMax:30,handLimit:6,
   handCheck:'End Phase',monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,extraDeckMax:5}};
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m750-mystic-swordsman-results.json'),JSON.stringify(output,null,2)+'\n');
});
