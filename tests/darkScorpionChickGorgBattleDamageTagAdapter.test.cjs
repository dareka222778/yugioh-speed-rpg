'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory,publicTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/darkScorpionChickGorgBattleDamageTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',8);
const spellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field!==true).slice(0,5);
const trapIds=unique('trap',6);
const fieldSpellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
const fusionIds6=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,6);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,5);assert.equal(trapIds.length,6);
assert.equal(fieldSpellIds.length,1);assert.equal(fusionIds.length,5);assert.equal(fusionIds6.length,6);
const deck=[...monsterIds,...spellIds,...fieldSpellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={chick:monsterIds[0],gorg:monsterIds[1],target:monsterIds[2],other:monsterIds[3],other2:monsterIds[4],spell:spellIds[0],spell2:spellIds[1],trap:trapIds[0],field:fieldSpellIds[0],fusion:fusionIds[0]};
const definitions={
 [fixture.chick]:{id:adapter.DARK_SCORPION_CHICK_ID,name:'Dark Scorpion - Chick the Yellow',kind:'monster',effect:'chick'},
 [fixture.gorg]:{id:adapter.DARK_SCORPION_GORG_ID,name:'Dark Scorpion - Gorg the Strong',kind:'monster',effect:'gorg'}
};
function lookup(id){return definitions[id];}
function infoLookup(id){return getDuelCard(id);}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m717-dark-scorpion-chick-gorg'});
 return adapter.createScorpionSession(duel,lookup,infoLookup,isNegated);
}
function holder(duel,seat){
 const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function monsterFrom(card,team,turn,faceUp=true){
 return {...card,position:faceUp?'atk':'def',faceUp,entered:turn,lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
}
function deploy(session,team,id,seat=session.duel.active[team]){
 const card=take(session.duel,seat,id);
 const monster=monsterFrom(card,team,session.duel.core.turn,true);
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function placeMonster(session,team,seat,id,faceUp=true){
 const card=take(session.duel,seat,id);
 const monster=monsterFrom(card,team,session.duel.core.turn,faceUp);
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function placeFusionMonster(session,team,seat,id){
 const card=take(session.duel,seat,id);
 const monster=monsterFrom(card,team,session.duel.core.turn,true);
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function placeBackrow(session,team,seat,id,faceUp=false){
 const card=take(session.duel,seat,id);
 const backrow={...card,setTurn:0,faceUp};
 session.duel.core.players[team].backrow.push(backrow);
 synchronizeCardLifetimes(session.duel.core);return backrow;
}
function placeField(session,team,seat,id){
 const card=take(session.duel,seat,id);
 const field={...card,setTurn:0,faceUp:true};
 session.duel.core.players[team].field=field;
 synchronizeCardLifetimes(session.duel.core);return field;
}
function eventFor(session,source,defender,eventId='m717-dark-scorpion-event'){
 const duel=session.duel;duel.core.phase='battle';
 const team=source.owner,damageToTeam=1-team,damageToSeat=duel.active[damageToTeam];
 const opponentLpBefore=duel.core.players[damageToTeam].lp,amount=600;
 const opponentLpAfter=opponentLpBefore-amount;
 duel.core.players[damageToTeam].lp=opponentLpAfter;
 return {eventId,turn:duel.core.turn,activeSeat:duel.cursor,attackerUid:source.uid,
  ...(defender?{defenderUid:defender.uid}:{}),damageToTeam,damageToSeat,damageKind:'battle',amount,
  opponentLpBefore,opponentLpAfter,damageApplied:true,sourceWasFaceUp:source.faceUp===true};
}
function chickEvent(session,eventId='m717-chick-event'){
 const source=deploy(session,0,fixture.chick);
 return {source,event:eventFor(session,source,undefined,eventId)};
}
function gorgEvent(session,eventId='m717-gorg-event'){
 const source=deploy(session,0,fixture.gorg);
 return {source,event:eventFor(session,source,undefined,eventId)};
}
function inventory(duel){return tagInventory(duel).map(card=>card.uid+':'+card.id).sort();}
function noDuelMutation(session,before){assert.equal(JSON.stringify(session.duel),before);}
function moveDeckToGrave(duel,seat){
 const held=holder(duel,seat),cards=held.deck.splice(0);
 duel.core.players[seat%2].grave.push(...cards);synchronizeCardLifetimes(duel.core);
}
function prepareChick(session,mode,targetUid,eventId='m717-chick-event'){
 const {source,event}=chickEvent(session,eventId);
 const plan=adapter.prepareChickEffect(session,event,source.uid,mode,targetUid);
 return {source,event,plan};
}
function prepareGorg(session,mode,targetUid,eventId='m717-gorg-event'){
 const {source,event}=gorgEvent(session,eventId);
 const plan=adapter.prepareGorgEffect(session,event,source.uid,mode,targetUid);
 return {source,event,plan};
}

test('IDs oficiais e lookup distinguem Chick e Gorg',()=>{
 assert.equal(adapter.DARK_SCORPION_CHICK_ID,'61587183');
 assert.equal(adapter.DARK_SCORPION_CHICK_CID,5718);
 assert.equal(adapter.DARK_SCORPION_GORG_ID,'48768179');
 assert.equal(adapter.DARK_SCORPION_GORG_CID,5765);
 assert.equal(adapter.defaultScorpionLookup('61587183').effect,'chick');
 assert.equal(adapter.defaultScorpionLookup('48768179').effect,'gorg');
});

test('Chick prepara apenas depois de dano de batalha positivo',()=>{
 const session=setup(),{source,event,plan}=prepareChick(session,'peek-opponent-deck-top');
 assert.equal(plan.effect,'chick');assert.equal(plan.sourceUid,source.uid);
 assert.equal(plan.damageToSeat,3);assert.equal(event.amount,600);
});

test('Gorg prepara o modo de mill sem alvo',()=>{
 const session=setup(),{plan}=prepareGorg(session,'mill-opponent-deck-top');
 assert.equal(plan.effect,'gorg');assert.equal(plan.targetUid,undefined);
});

test('dano de efeito não dispara Chick',()=>{
 const session=setup(),{source,event}=chickEvent(session);
 event.damageKind='effect';
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'peek-opponent-deck-top'),/dano de batalha/);
});

test('dano zero não dispara Gorg',()=>{
 const session=setup(),{source,event}=gorgEvent(session);
 event.amount=0;event.opponentLpAfter=event.opponentLpBefore;
 session.duel.core.players[event.damageToTeam].lp=event.opponentLpAfter;
 assert.throws(()=>adapter.prepareGorgEffect(session,event,source.uid,'mill-opponent-deck-top'),/dano de batalha/);
});

test('dano negativo não dispara Chick',()=>{
 const session=setup(),{source,event}=chickEvent(session);
 event.amount=-10;event.opponentLpAfter=event.opponentLpBefore+10;
 session.duel.core.players[event.damageToTeam].lp=event.opponentLpAfter;
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'peek-opponent-deck-top'),/dano de batalha/);
});

test('delta de LP divergente é rejeitado',()=>{
 const session=setup(),{source,event}=gorgEvent(session);
 event.opponentLpAfter-=1;
 assert.throws(()=>adapter.prepareGorgEffect(session,event,source.uid,'mill-opponent-deck-top'),/dano de batalha/);
});

test('evento sem confirmação de dano aplicado é rejeitado',()=>{
 const session=setup(),{source,event}=chickEvent(session);
 event.damageApplied=false;
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'peek-opponent-deck-top'),/dano de batalha/);
});

test('fonte não confirmada face-up é rejeitada',()=>{
 const session=setup(),{source,event}=gorgEvent(session);
 event.sourceWasFaceUp=false;
 assert.throws(()=>adapter.prepareGorgEffect(session,event,source.uid,'mill-opponent-deck-top'),/dano de batalha/);
});

test('assento físico errado que recebeu dano é rejeitado',()=>{
 const session=setup(),{source,event}=chickEvent(session);
 event.damageToSeat=1;
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'peek-opponent-deck-top'),/assento físico/);
});

test('defensor precisa pertencer à equipe que recebeu o dano',()=>{
 const session=setup(),wrongDefender=placeMonster(session,0,0,fixture.other);
 const {source,event}=chickEvent(session);
 event.defenderUid=wrongDefender.uid;
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'peek-opponent-deck-top'),/Defensor/);
});

test('a fonte deve ser exatamente o atacante do evento',()=>{
 const session=setup(),{source,event}=chickEvent(session);
 event.attackerUid='m0:missing-attacker';
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'peek-opponent-deck-top'),/dano de batalha válido/);
});

test('efeito de Chick negado antes da ativação não prepara plano',()=>{
 const session=setup(2,()=>true),source=deploy(session,0,fixture.chick),event=eventFor(session,source);
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'peek-opponent-deck-top'),/efeito ativo/);
});

test('Chick pode selecionar carta em qualquer lado do campo',()=>{
 const session=setup(),target=placeField(session,1,1,fixture.field);
 const {plan}=prepareChick(session,'return-field-card',target.uid);
 assert.equal(plan.targetUid,target.uid);assert.equal(plan.targetOwnerSeat,1);
});

test('Chick devolve carta Set à mão física do proprietário sem revelar identidade',()=>{
 const session=setup(),target=placeBackrow(session,1,1,fixture.trap,false);
 const {plan}=prepareChick(session,'return-field-card',target.uid);
 const before=JSON.stringify(session.duel),result=adapter.resolveChickEffect(session,plan.eventId);
 assert.equal(result.public.status,'resolved');
 assert.equal(result.resolution.destinationSeat,1);assert.equal(result.resolution.destinationZone,'hand');
 assert.equal(result.public.revealedCardId,undefined);
 assert.equal(result.private.recipientSeat,1);assert.equal(result.private.cardId,target.id);
 assert.equal(adapter.projectScorpionResult(result,2).private,undefined);
 assert.equal(adapter.projectScorpionResult(result,1).private.cardId,target.id);
 noDuelMutation(session,before);
});

test('Chick retorna carta face-up com identidade pública',()=>{
 const session=setup(),target=placeField(session,1,1,fixture.field);
 const {plan}=prepareChick(session,'return-field-card',target.uid);
 const result=adapter.resolveChickEffect(session,plan.eventId);
 assert.equal(result.public.revealedCardId,target.id);
 assert.equal(result.resolution.destinationZone,'hand');
});

test('Chick devolve Fusion ao Extra Deck físico do dono',()=>{
 const session=setup(),target=placeFusionMonster(session,1,1,fixture.fusion);
 const {plan}=prepareChick(session,'return-field-card',target.uid);
 const result=adapter.resolveChickEffect(session,plan.eventId);
 assert.equal(result.resolution.destinationSeat,1);
 assert.equal(result.resolution.destinationZone,'extra');
 assert.equal(result.public.operation,'return-field-card-to-owner-extra');
});

test('Chick rejeita alvo que não está no campo',()=>{
 const session=setup(),uid=holder(session.duel,1).deck[0].uid;
 const {source,event}=chickEvent(session);
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'return-field-card',uid),/atualmente no campo/);
});

test('Chick não retargeta se o alvo sair do campo',()=>{
 const session=setup(),target=placeBackrow(session,1,1,fixture.spell,false);
 const {plan}=prepareChick(session,'return-field-card',target.uid);
 const moved=session.duel.core.players[1].backrow.pop();
 session.duel.core.players[1].grave.push(moved);synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveChickEffect(session,plan.eventId);
 assert.equal(result.public.status,'stale-target');
});

test('peek de Chick revela o topo apenas ao assento ativo que causou dano',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 const top=holder(session.duel,3).deck[0];
 const peek=adapter.getChickPrivatePeek(session,plan.eventId,2);
 assert.equal(peek.recipientSeat,2);assert.equal(peek.cardUid,top.uid);assert.equal(peek.cardId,top.id);
 assert.throws(()=>adapter.getChickPrivatePeek(session,plan.eventId,3),/somente para o assento controlador/);
 assert.equal(JSON.stringify(publicTagDuel(session.duel)).includes(top.id),false);
});

test('peek de Chick não expõe a carta ao outro assento na projeção',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 const peek=adapter.getChickPrivatePeek(session,plan.eventId,2);
 const result=adapter.resolveChickEffect(session,plan.eventId,'top');
 assert.equal(result.private.cardId,peek.cardId);
 assert.equal(adapter.projectScorpionResult(result,2).private.cardId,peek.cardId);
 assert.equal(adapter.projectScorpionResult(result,3).private,undefined);
});

test('Chick pode manter o topo após o peek privado sem alterar o Deck no adapter',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 const before=JSON.stringify(session.duel);
 adapter.getChickPrivatePeek(session,plan.eventId,2);
 const result=adapter.resolveChickEffect(session,plan.eventId,'top');
 assert.equal(result.public.operation,'reorder-opponent-deck-top');
 assert.equal(result.resolution.placement,'top');noDuelMutation(session,before);
});

test('Chick pode colocar o topo no fundo após o peek privado',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 adapter.getChickPrivatePeek(session,plan.eventId,2);
 const result=adapter.resolveChickEffect(session,plan.eventId,'bottom');
 assert.equal(result.public.status,'resolved');assert.equal(result.private.placement,'bottom');
 assert.equal(result.resolution.placement,'bottom');
});

test('Chick não usa uma carta diferente se o topo mudar após o peek',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 adapter.getChickPrivatePeek(session,plan.eventId,2);
 const deck=holder(session.duel,3).deck;deck.push(deck.shift());synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveChickEffect(session,plan.eventId,'bottom');
 assert.equal(result.public.status,'stale-choice');
});

test('peek de Chick em Deck vazio resolve sem inventar carta',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 moveDeckToGrave(session.duel,3);
 assert.equal(adapter.getChickPrivatePeek(session,plan.eventId,2),null);
 const result=adapter.resolveChickEffect(session,plan.eventId);
 assert.equal(result.public.status,'no-op-empty-deck');
 assert.equal(result.resolution,undefined);
});

test('Gorg aceita somente monstro controlado pela equipe adversária',()=>{
 const session=setup(),target=placeMonster(session,1,1,fixture.target);
 const {plan}=prepareGorg(session,'return-opponent-monster-to-deck-top',target.uid);
 assert.equal(plan.targetOwnerSeat,1);assert.equal(plan.targetUid,target.uid);
});

test('Gorg rejeita monstro da própria equipe',()=>{
 const session=setup(),target=placeMonster(session,0,0,fixture.target);
 const {source,event}=gorgEvent(session);
 assert.throws(()=>adapter.prepareGorgEffect(session,event,source.uid,'return-opponent-monster-to-deck-top',target.uid),/equipe adversária/);
});

test('Gorg rejeita Spell/Trap como alvo de retorno',()=>{
 const session=setup(),target=placeBackrow(session,1,1,fixture.trap,false);
 const {source,event}=gorgEvent(session);
 assert.throws(()=>adapter.prepareGorgEffect(session,event,source.uid,'return-opponent-monster-to-deck-top',target.uid),/equipe adversária/);
});

test('Gorg devolve ao topo do Deck do proprietário físico, não ao Deck do parceiro ativo',()=>{
 const session=setup(),target=placeMonster(session,1,1,fixture.target);
 const {plan}=prepareGorg(session,'return-opponent-monster-to-deck-top',target.uid);
 const result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(result.public.status,'resolved');
 assert.equal(result.resolution.destinationSeat,1);
 assert.equal(result.resolution.destinationZone,'deck');
 assert.equal(result.public.operation,'return-opponent-monster-to-owner-deck-top');
 assert.equal(result.public.revealedCardId,target.id);
});

test('Gorg devolve Fusion do oponente ao Extra Deck físico do dono',()=>{
 const session=setup(),target=placeFusionMonster(session,1,1,fixture.fusion);
 const {plan}=prepareGorg(session,'return-opponent-monster-to-deck-top',target.uid);
 const result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(result.resolution.destinationSeat,1);assert.equal(result.resolution.destinationZone,'extra');
 assert.equal(result.public.operation,'return-opponent-fusion-to-owner-extra');
});

test('Gorg mantém privado o nome de monstro adversário face-down',()=>{
 const session=setup(),target=placeMonster(session,1,1,fixture.target,false);
 const {plan}=prepareGorg(session,'return-opponent-monster-to-deck-top',target.uid);
 const result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(result.public.revealedCardId,undefined);
 assert.equal(result.private.recipientSeat,1);assert.equal(result.private.cardId,target.id);
 assert.equal(adapter.projectScorpionResult(result,2).private,undefined);
 assert.equal(adapter.projectScorpionResult(result,1).private.cardId,target.id);
});

test('Gorg não retargeta monstro que saiu do campo',()=>{
 const session=setup(),target=placeMonster(session,1,1,fixture.target);
 const {plan}=prepareGorg(session,'return-opponent-monster-to-deck-top',target.uid);
 const moved=session.duel.core.players[1].monsters.pop();
 session.duel.core.players[1].grave.push({uid:moved.uid,id:moved.id});synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(result.public.status,'stale-target');
});

test('Gorg envia ao Cemitério compartilhado o topo do Deck do assento atingido',()=>{
 const session=setup(),{plan}=prepareGorg(session,'mill-opponent-deck-top');
 const top=holder(session.duel,3).deck[0],before=JSON.stringify(session.duel);
 const result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(result.public.status,'resolved');
 assert.equal(result.public.revealedCardUid,top.uid);assert.equal(result.public.revealedCardId,top.id);
 assert.equal(result.resolution.sourceDeckSeat,3);assert.equal(result.resolution.graveTeam,1);
 assert.equal(result.resolution.destinationZone,'shared-grave');noDuelMutation(session,before);
});

test('Gorg não envia carta inexistente quando o Deck adversário está vazio',()=>{
 const session=setup(),{plan}=prepareGorg(session,'mill-opponent-deck-top');
 moveDeckToGrave(session.duel,3);
 const result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(result.public.status,'no-op-empty-deck');
 assert.equal(result.public.revealedCardId,undefined);
});

test('efeito Chick negado na resolução não produz operação',()=>{
 const session=setup(),target=placeBackrow(session,1,1,fixture.spell,false);
 const {plan}=prepareChick(session,'return-field-card',target.uid);
 const result=adapter.resolveChickEffect(session,plan.eventId,undefined,true);
 assert.equal(result.public.status,'effect-negated');assert.equal(result.resolution,undefined);
});

test('efeito Gorg negado na resolução não produz operação',()=>{
 const session=setup(),{plan}=prepareGorg(session,'mill-opponent-deck-top');
 const result=adapter.resolveGorgEffect(session,plan.eventId,true);
 assert.equal(result.public.status,'effect-negated');assert.equal(result.resolution,undefined);
});

test('mudança de fase antes da resolução invalida o gatilho',()=>{
 const session=setup(),{plan}=prepareGorg(session,'mill-opponent-deck-top');
 session.duel.core.phase='main';
 const result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(result.public.status,'active-seat-changed');
});

test('resolução duplicada é idempotente',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 adapter.getChickPrivatePeek(session,plan.eventId,2);
 const first=adapter.resolveChickEffect(session,plan.eventId,'top');
 const replay=adapter.resolveChickEffect(session,plan.eventId,'top');
 assert.equal(first.public.status,'resolved');assert.equal(replay.public.status,'duplicate');
 assert.equal(replay.originalStatus,'resolved');
});

test('replay não pode trocar a escolha top por bottom',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 adapter.getChickPrivatePeek(session,plan.eventId,2);
 adapter.resolveChickEffect(session,plan.eventId,'top');
 assert.throws(()=>adapter.resolveChickEffect(session,plan.eventId,'bottom'),/alterar a escolha original/);
});

test('o adapter não altera LP, mão, Deck, Cemitério nem inventário',()=>{
 const session=setup(),{plan}=prepareGorg(session,'mill-opponent-deck-top');
 const before=JSON.stringify(session.duel),inventoryBefore=inventory(session.duel);
 adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(JSON.stringify(session.duel),before);
 assert.deepEqual(inventory(session.duel),inventoryBefore);
});

test('mão acima de seis não é descartada durante Battle Phase',()=>{
 const session=setup(),held=holder(session.duel,2);
 held.hand.push(held.deck.shift(),held.deck.shift());
 session.duel.core.phase='battle';
 const rebuilt=adapter.createScorpionSession(session.duel,lookup,infoLookup);
 assert.equal(holder(rebuilt.duel,2).hand.length,7);
});

test('Field Zone permanece separada das três Spell/Trap Zones',()=>{
 const session=setup();
 placeBackrow(session,1,1,fixture.spell,false);
 placeBackrow(session,1,1,fixture.spell2,false);
 placeBackrow(session,1,1,fixture.trap,false);
 placeField(session,1,1,fixture.field);
 const rebuilt=adapter.createScorpionSession(session.duel,lookup,infoLookup);
 assert.equal(rebuilt.duel.core.players[1].backrow.length,3);
 assert.ok(rebuilt.duel.core.players[1].field);
});

test('quatro monstros na equipe violam o limite 3+3',()=>{
 const session=setup();
 for(const id of monsterIds.slice(0,4))placeMonster(session,0,2,id,true);
 assert.throws(()=>adapter.createScorpionSession(session.duel,lookup,infoLookup),/Limite de zonas 3\\+3/);
});

test('Deck Principal abaixo de vinte é rejeitado',()=>{
 const shortDeck=deck.slice(0,19);
 const players=[0,1,2,3].map(i=>({id:'short'+i,name:'S'+i,cards:[...shortDeck],extra:[...fusionIds]}));
 assert.throws(()=>createTagDuel(players,{classic:true,first:2,seed:'m717-short'}));
});

test('Deck Principal acima de trinta é rejeitado',()=>{
 const longDeck=[...deck,...monsterIds.slice(0,11)];
 const players=[0,1,2,3].map(i=>({id:'long'+i,name:'L'+i,cards:[...longDeck],extra:[...fusionIds]}));
 assert.throws(()=>createTagDuel(players,{classic:true,first:2,seed:'m717-long'}));
});

test('Deck Adicional acima de cinco é rejeitado',()=>{
 const players=[0,1,2,3].map(i=>({id:'extra'+i,name:'E'+i,cards:[...deck],extra:[...fusionIds6]}));
 assert.throws(()=>createTagDuel(players,{classic:true,first:2,seed:'m717-extra'}));
});

test('iniciar por outro assento mantém a identidade física do destinatário',()=>{
 const session=setup(1),source=deploy(session,1,fixture.gorg,1),event=eventFor(session,source);
 const top=holder(session.duel,0).deck[0];
 const plan=adapter.prepareGorgEffect(session,event,source.uid,'mill-opponent-deck-top');
 const result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.equal(plan.activeSeat,1);assert.equal(plan.damageToSeat,0);
 assert.equal(result.public.revealedCardUid,top.uid);assert.equal(result.resolution.sourceDeckSeat,0);
});

test('alvo Chick face-down não é revelado ao atacante, mas continua endereçado ao dono',()=>{
 const session=setup(),target=placeBackrow(session,0,0,fixture.trap,false);
 const source=deploy(session,0,fixture.chick),event=eventFor(session,source);
 const plan=adapter.prepareChickEffect(session,event,source.uid,'return-field-card',target.uid);
 const result=adapter.resolveChickEffect(session,plan.eventId);
 assert.equal(result.private.recipientSeat,0);assert.equal(result.resolution.destinationSeat,0);
 assert.equal(adapter.projectScorpionResult(result,2).private,undefined);
});

test('target binding de Chick inclui Field Zone e preserva o alvo original',()=>{
 const session=setup(),target=placeField(session,1,1,fixture.field);
 const source=deploy(session,0,fixture.chick),event=eventFor(session,source);
 const plan=adapter.prepareChickEffect(session,event,source.uid,'return-field-card',target.uid);
 assert.equal(plan.targetBinding.zone,'field');
 const result=adapter.resolveChickEffect(session,plan.eventId);
 assert.equal(result.resolution.targetUid,target.uid);
});

test('Gorg não altera a mão privada do oponente antes da resolução central',()=>{
 const session=setup(),target=placeMonster(session,1,1,fixture.target);
 const {plan}=prepareGorg(session,'return-opponent-monster-to-deck-top',target.uid);
 const before=JSON.stringify(session.duel);
 adapter.resolveGorgEffect(session,plan.eventId);
 noDuelMutation(session,before);
 assert.equal(holder(session.duel,1).hand.length,5);
});

test('Chick não altera o Deck adversário antes da resolução central',()=>{
 const session=setup(),{plan}=prepareChick(session,'peek-opponent-deck-top');
 const before=JSON.stringify(session.duel);
 adapter.getChickPrivatePeek(session,plan.eventId,2);
 adapter.resolveChickEffect(session,plan.eventId,'bottom');
 noDuelMutation(session,before);
});

test('Gorg mill revela a carta que será enviada, sem conceder inventário',()=>{
 const session=setup(),{plan}=prepareGorg(session,'mill-opponent-deck-top');
 const before=inventory(session.duel),result=adapter.resolveGorgEffect(session,plan.eventId);
 assert.ok(result.public.revealedCardId);
 assert.deepEqual(inventory(session.duel),before);
});

test('Chick rejeita modo desconhecido e alvo extra em modo de peek',()=>{
 const session=setup(),source=deploy(session,0,fixture.chick),event=eventFor(session,source);
 assert.throws(()=>adapter.prepareChickEffect(session,event,source.uid,'invalid'),/Modo Chick/);
 const session2=setup(),source2=deploy(session2,0,fixture.chick),event2=eventFor(session2,source2);
 assert.throws(()=>adapter.prepareChickEffect(session2,event2,source2.uid,'peek-opponent-deck-top','m1:unexpected'),/não recebe alvo/);
});

test('Gorg rejeita modo desconhecido e alvo em modo de mill',()=>{
 const session=setup(),source=deploy(session,0,fixture.gorg),event=eventFor(session,source);
 assert.throws(()=>adapter.prepareGorgEffect(session,event,source.uid,'invalid'),/Modo Gorg/);
 const session2=setup(),source2=deploy(session2,0,fixture.gorg),event2=eventFor(session2,source2);
 assert.throws(()=>adapter.prepareGorgEffect(session2,event2,source2.uid,'mill-opponent-deck-top','m1:unexpected'),/não recebe alvo/);
});
