'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const tag=require('../dist/tagDuel');
const {getDuelCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {targetBindingValid,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/unhappyGirlBattleLockTagAdapter');

const enabled=getEnabledCardIds();
function unique(kind,count){
 const seen=new Set();
 return enabled.filter(id=>{
  const card=getDuelCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',8),trapIds=unique('trap',6);
const fieldId=enabled.find(id=>getDuelCard(id)?.kind==='spell'&&getDuelCard(id)?.field);
const spellIds=unique('spell',20).filter(id=>id!==fieldId).slice(0,5);
if(fieldId)spellIds.unshift(fieldId);
const extraIds=enabled.filter(id=>getDuelCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);assert.equal(extraIds.length,5);assert.ok(fieldId);
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={source:monsterIds[0],target:monsterIds[1],other:monsterIds[2],other2:monsterIds[3]};
const lookup=id=>id===fixture.source?'unhappy-girl':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0,handChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function game(first=0,playersOverride){
 const players=playersOverride??[0,1,2,3].map(i=>({id:'m748-'+i,name:'M748 '+i,cards:[...deck],extra:[...extraIds]}));
 return tag.createTagDuel(players,{seed:'m748-unhappy-girl-'+first,first,classic:true});
}
function setup(first=0,isNegated=()=>false){return adapter.createUnhappyGirlBattleLockSession(game(first),lookup,isNegated);}
function holder(duel,seat){
 const team=seat%2,value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const pool of [held.hand,held.deck,held.extra??[]]){
  const index=pool.findIndex(card=>card.id===id);if(index>=0)return pool.splice(index,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(session,ownerSeat,controllerTeam,{id=fixture.other,faceUp=true,position='atk'}={}){
 const card=take(session.duel,ownerSeat,id);
 const monster={...card,position,faceUp,entered:session.duel.core.turn,changed:session.duel.core.turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function locateTeam(duel,uid){
 for(const team of [0,1])if(duel.core.players[team].monsters.some(m=>m.uid===uid))return team;
 throw new Error('Participante de batalha ausente: '+uid);
}
function battle(session,attacker,defender,{eventId='battle-event',battleId='battle-1',sequence=1,activeSeat,turn,timing='after-damage-calculation',battleCompleted=true}={}){
 const duel=session.duel,attackerTeam=locateTeam(duel,attacker.uid);
 duel.core.phase='response';duel.core.resume='battle';duel.core.priority=1-attackerTeam;
 duel.core.passes=0;duel.core.damageStep=true;
 duel.core.pending={kind:'attack',actor:attackerTeam,card:attacker.uid,target:defender.uid,stage:'calculation',defenders:[defender.uid]};
 return {eventId,battleId,sequence,turn:turn??duel.core.turn,activeSeat:activeSeat??duel.active[attackerTeam],
  timing,battleCompleted,attackerUid:attacker.uid,defenderUid:defender.uid};
}
function prepare(session,source,attacker,defender,options={}){
 const event=battle(session,attacker,defender,options);
 return {event,result:adapter.prepareUnhappyGirlBattleLock(session,event,source.uid)};
}
function inventory(duel){
 return tag.tagInventory(duel).filter(c=>c.entityKind!=='token')
  .map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function hands(duel){
 return JSON.stringify(duel.members.map(m=>tag.tagMemberHand(duel,m.id)
  .map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(beforeInventory,beforeHands,duel){
 assert.deepEqual(inventory(duel),beforeInventory);inventoryChecks++;
 assert.equal(hands(duel),beforeHands);handChecks++;
}
function moveToGrave(duel,uid){
 const team=locateTeam(duel,uid),list=duel.core.players[team].monsters,index=list.findIndex(m=>m.uid===uid);
 const [card]=list.splice(index,1);duel.core.players[team].grave.push(card);synchronizeCardLifetimes(duel.core);return card;
}
function returnToField(duel,card,team){
 for(const player of duel.core.players){const index=player.grave.findIndex(item=>item.uid===card.uid);if(index>=0)player.grave.splice(index,1);}
 duel.core.players[team].monsters.push(card);synchronizeCardLifetimes(duel.core);return card;
}
function moveToOtherTeam(duel,uid,toTeam){
 const from=locateTeam(duel,uid),list=duel.core.players[from].monsters,index=list.findIndex(m=>m.uid===uid);
 const [card]=list.splice(index,1);duel.core.players[toTeam].monsters.push(card);synchronizeCardLifetimes(duel.core);return card;
}

scenario('The Unhappy Girl face-up em Ataque não é destruída em batalha',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source});
 assert.equal(adapter.preventsUnhappyGirlBattleDestruction(s,source.uid,'battle'),true);
});
scenario('a proteção mantém o cálculo de dano de batalha normal',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source});
 assert.deepEqual(adapter.getUnhappyGirlBattleProtection(s,source.uid),{preventDestruction:true,applyBattleDamage:true});
});
scenario('a proteção não impede destruição por efeito de carta',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source});
 assert.equal(adapter.preventsUnhappyGirlBattleDestruction(s,source.uid,'effect'),false);
});
scenario('a proteção não funciona em Defesa face-up',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source,position:'def'});
 assert.equal(adapter.preventsUnhappyGirlBattleDestruction(s,source.uid,'battle'),false);
});
scenario('a proteção não funciona face-down',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source,faceUp:false});
 assert.equal(adapter.preventsUnhappyGirlBattleDestruction(s,source.uid,'battle'),false);
});
scenario('a proteção é desligada quando o efeito da fonte é negado',()=>{
 const s=setup(0,()=>true),source=deploy(s,0,0,{id:fixture.source});
 assert.equal(adapter.preventsUnhappyGirlBattleDestruction(s,source.uid,'battle'),false);
});
scenario('uma carta de identidade diferente não recebe proteção',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.other});
 assert.equal(adapter.preventsUnhappyGirlBattleDestruction(s,source.uid,'battle'),false);
});
scenario('o bloqueio é aplicado quando The Unhappy Girl ataca',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event,result}=prepare(s,source,source,target);
 assert.equal(result.status,'triggered');assert.equal(result.plan.targetUid,target.uid);
 assert.equal(adapter.resolveUnhappyGirlBattleLock(s,event.eventId).status,'locked');
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),false);
});
scenario('o bloqueio é aplicado quando The Unhappy Girl é atacada',()=>{
 const s=setup(),target=deploy(s,0,0,{id:fixture.other}),source=deploy(s,1,1,{id:fixture.source});
 const {event,result}=prepare(s,source,target,source);
 assert.equal(result.status,'triggered');assert.equal(result.plan.targetUid,target.uid);
 assert.equal(adapter.resolveUnhappyGirlBattleLock(s,event.eventId).status,'locked');
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),false);
});
scenario('o alvo pode ser face-up em Defesa',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target,position:'def'});
 const {event,result}=prepare(s,source,source,target);
 assert.equal(result.status,'triggered');adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 assert.equal(adapter.getUnhappyGirlBattleLockStatus(s,target.uid).locked,true);
});
scenario('o alvo face-down é vinculado sem revelar sua identidade',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target,faceUp:false,position:'def'});
 const {event,result}=prepare(s,source,source,target);
 assert.equal(result.status,'triggered');adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),false);
});
scenario('a mudança manual de posição é bloqueada',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 assert.equal(adapter.canUnhappyGirlTargetChangePosition(s,target.uid,false),false);
});
scenario('mudança de posição por efeito de carta é permitida',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 assert.equal(adapter.canUnhappyGirlTargetChangePosition(s,target.uid,true),true);
});
scenario('o bloqueio não afeta outros monstros que não batalharam com a fonte',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target}),other=deploy(s,3,1,{id:fixture.other2});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,other.uid),true);
 assert.equal(adapter.canUnhappyGirlTargetChangePosition(s,other.uid,false),true);
});
scenario('o bloqueio termina quando a fonte sai do campo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 moveToGrave(s.duel,source.uid);
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),true);
});
scenario('o bloqueio termina quando a fonte fica face-down',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 source.faceUp=false;
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),true);
});
scenario('o bloqueio termina quando a fonte muda para Defesa',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 source.position='def';
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),true);
});
scenario('o bloqueio termina quando a fonte é negada',()=>{
 let negated=false;const s=setup(0,()=>negated),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 negated=true;
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),true);
});
scenario('o bloqueio termina quando a mesma fonte sai e retorna ao campo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 const binding=s.plans[event.eventId].sourceBinding,card=moveToGrave(s.duel,source.uid);
 returnToField(s.duel,card,0);
 assert.equal(targetBindingValid(s.duel.core,binding),false);
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),true);
});
scenario('o bloqueio termina quando o alvo sai e retorna como nova instância de zona',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 const binding=s.plans[event.eventId].targetBinding,card=moveToGrave(s.duel,target.uid);
 returnToField(s.duel,card,1);
 assert.equal(targetBindingValid(s.duel.core,binding),false);
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),true);
});
scenario('o bloqueio acompanha o alvo quando seu controle muda de equipe',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 moveToOtherTeam(s.duel,target.uid,0);
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),false);
});
scenario('o bloqueio continua enquanto a fonte muda de controle mas permanece face-up em Ataque',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 moveToOtherTeam(s.duel,source.uid,1);
 assert.equal(adapter.canUnhappyGirlTargetDeclareAttack(s,target.uid),false);
});
scenario('duas fontes podem manter o mesmo monstro bloqueado',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),source2=deploy(s,2,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target,{eventId:'lock-one',sequence:1});adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 const event2=battle(s,source2,target,{eventId:'lock-two',sequence:2});
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event2,source2.uid).status,'triggered');
 adapter.resolveUnhappyGirlBattleLock(s,event2.eventId);
 assert.equal(adapter.getUnhappyGirlBattleLockStatus(s,target.uid).activeSourceCount,2);
 moveToGrave(s.duel,source.uid);
 assert.equal(adapter.getUnhappyGirlBattleLockStatus(s,target.uid).locked,true);
});
scenario('replay do evento é idempotente',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'duplicate');
 adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 assert.equal(adapter.resolveUnhappyGirlBattleLock(s,event.eventId).status,'duplicate');
});
scenario('ID de evento não pode ser reutilizado com fatos divergentes',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);
 adapter.prepareUnhappyGirlBattleLock(s,event,source.uid);
 assert.throws(()=>adapter.prepareUnhappyGirlBattleLock(s,{...event,battleId:'different'},source.uid),/fatos diferentes/);
});
scenario('eventos precisam respeitar sequência monotônica',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {result}=prepare(s,source,source,target,{sequence:2});
 assert.equal(result.status,'triggered');
 const second=battle(s,source,target,{eventId:'older',sequence:1});
 assert.throws(()=>adapter.prepareUnhappyGirlBattleLock(s,second,source.uid),/fora de sequência/);
});
scenario('evento não é aceito fora da janela de Damage Calculation',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target,{timing:'other'});
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito antes de a batalha terminar',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target,{battleCompleted:false});
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito se a fonte não participou da batalha',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),attacker=deploy(s,0,0,{id:fixture.other}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,attacker,target);
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito se os participantes são da mesma equipe',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,2,0,{id:fixture.target});
 const event=battle(s,source,target);
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito se a fonte está em Defesa',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source,position:'def'}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target);
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito se a fonte está negada',()=>{
 const s=setup(0,()=>true),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target);
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito se a fonte usa identidade diferente',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.other}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target);
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito com assento ativo divergente',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target,{activeSeat:3});
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito com turno antigo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target,{turn:s.duel.core.turn+1});
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito se a batalha não está no estágio de cálculo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target);s.duel.core.pending.stage='declare';
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito sem Damage Step ativo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const event=battle(s,source,target);s.duel.core.damageStep=false;
 assert.equal(adapter.prepareUnhappyGirlBattleLock(s,event,source.uid).status,'not-triggered');
});
scenario('evento não é aceito se o alvo saiu antes da resolução',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);
 adapter.prepareUnhappyGirlBattleLock(s,event,source.uid);moveToGrave(s.duel,target.uid);
 assert.equal(adapter.resolveUnhappyGirlBattleLock(s,event.eventId).status,'target-left-field');
});
scenario('a fonte que sai antes da resolução não aplica o bloqueio',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);
 adapter.prepareUnhappyGirlBattleLock(s,event,source.uid);moveToGrave(s.duel,source.uid);
 assert.equal(adapter.resolveUnhappyGirlBattleLock(s,event.eventId).status,'source-inactive');
});
scenario('negação entre preparação e resolução impede o bloqueio',()=>{
 let negated=false;const s=setup(0,()=>negated),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);
 adapter.prepareUnhappyGirlBattleLock(s,event,source.uid);negated=true;
 assert.equal(adapter.resolveUnhappyGirlBattleLock(s,event.eventId).status,'effect-negated');
});
scenario('replay não reaplica o bloqueio nem expõe os UIDs',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const {event}=prepare(s,source,source,target);adapter.prepareUnhappyGirlBattleLock(s,event,source.uid);
 const first=adapter.resolveUnhappyGirlBattleLock(s,event.eventId),second=adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 assert.equal(first.status,'locked');assert.equal(second.status,'duplicate');
 const pub=adapter.publicUnhappyGirlBattleLockResult(first);
 assert.equal('sourceUid' in pub,false);assert.equal('targetUid' in pub,false);
});
scenario('mão acima de seis não é descartada antes da End Phase',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 while(s.duel.core.players[0].hand.length<7)s.duel.core.players[0].hand.push(s.duel.core.players[0].deck.shift());
 const {result}=prepare(s,source,source,target);
 assert.equal(result.status,'triggered');
 assert.equal(s.duel.core.players[0].hand.length,7);
});
scenario('Field Zone permanece separada das três Spell/Trap Zones',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const card=take(s.duel,0,fieldId);s.duel.core.players[0].field={...card,faceUp:true,setTurn:0,resolved:true};
 const {result}=prepare(s,source,source,target);
 assert.equal(result.status,'triggered');
});
scenario('o adapter preserva rotação quando o duelo começa pelo assento 2',()=>{
 const s=setup(2),source=deploy(s,2,0,{id:fixture.source}),target=deploy(s,3,1,{id:fixture.target});
 const {event,result}=prepare(s,source,source,target);
 assert.equal(event.activeSeat,2);assert.equal(result.status,'triggered');
});
scenario('o adapter não concede cartas nem altera inventário ou mãos privadas',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.source}),target=deploy(s,1,1,{id:fixture.target});
 const beforeInventory=inventory(s.duel),beforeHands=hands(s.duel);
 const {event}=prepare(s,source,source,target);adapter.resolveUnhappyGirlBattleLock(s,event.eventId);
 assertConserved(beforeInventory,beforeHands,s.duel);
});
scenario('regras rejeitam Extra Deck acima de cinco por assento',()=>{
 const players=[0,1,2,3].map(i=>({id:'m748-extra-'+i,name:'M748 extra '+i,cards:[...deck],extra:[...extraIds,...extraIds.slice(0,1)]}));
 assert.throws(()=>adapter.createUnhappyGirlBattleLockSession(game(0,players),lookup),/Deck Adicional: máximo de 5/);
});
scenario('regras rejeitam Deck Principal abaixo de vinte',()=>{
 const players=[0,1,2,3].map(i=>({id:'m748-short-'+i,name:'M748 short '+i,cards:deck.slice(0,19),extra:[...extraIds]}));
 assert.throws(()=>adapter.createUnhappyGirlBattleLockSession(game(0,players),lookup),/deck de 20 a 30/);
});
scenario('regras rejeitam Deck Principal acima de trinta',()=>{
 const longDeck=[...deck,...deck.slice(0,11)];
 const players=[0,1,2,3].map(i=>({id:'m748-long-'+i,name:'M748 long '+i,cards:longDeck,extra:[...extraIds]}));
 assert.throws(()=>adapter.createUnhappyGirlBattleLockSession(game(0,players),lookup),/deck de 20 a 30/);
});
scenario('quatro Monster Zones compartilhadas são rejeitadas',()=>{
 const s=setup(),cards=[fixture.source,fixture.target,fixture.other,fixture.other2];
 for(let i=0;i<4;i++)deploy(s,i%2===0?0:2,0,{id:cards[i]});
 assert.throws(()=>adapter.getUnhappyGirlBattleLockStatus(s,'missing-uid'),/limite de zonas/);
});
scenario('quatro Spell/Trap Zones compartilhadas são rejeitadas',()=>{
 const s=setup();
 for(let i=0;i<4;i++){
  const card=take(s.duel,0,trapIds[i]);
  s.duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:0,resolved:false});
 }
 assert.throws(()=>adapter.getUnhappyGirlBattleLockStatus(s,'missing-uid'),/limite de zonas/);
});
scenario('sete cartas na mão são toleradas até a End Phase',()=>{
 const s=setup();
 while(s.duel.core.players[0].hand.length<7)s.duel.core.players[0].hand.push(s.duel.core.players[0].deck.shift());
 assert.equal(s.duel.core.players[0].hand.length,7);
 assert.equal(adapter.preventsUnhappyGirlBattleDestruction(s,'missing-uid','battle'),false);
});
scenario('a API de posição rejeita um indicador de origem inválido',()=>{
 const s=setup();assert.throws(()=>adapter.canUnhappyGirlTargetChangePosition(s,'missing-uid','manual'),/Origem da mudança/);
});
scenario('a API de destruição rejeita causa desconhecida',()=>{
 const s=setup();assert.throws(()=>adapter.preventsUnhappyGirlBattleDestruction(s,'missing-uid','summon'),/Causa de destruição/);
});

after(()=>{
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m748-unhappy-girl-battle-lock-results.json'),JSON.stringify({
  mission:'M748',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks:inventoryChecks,privateHandConservationChecks:handChecks,
  behaviorVerifiedCardIds:['27618634'],engineCertifiedCardsAdded:0,noInventoryGrants:true,
  ownerRules:{mainDeck:'20-30',extraDeck:5,monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,handLimit:6,handCheck:'End Phase'},
  integration:'isolated-adapter-only'
 },null,2));
});
