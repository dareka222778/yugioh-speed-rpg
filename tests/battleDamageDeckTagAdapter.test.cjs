'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard,getEffect}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/battleDamageDeckTagAdapter');

const continuousSpellId=enabledCardIds.find(id=>getDuelCard(id)?.kind==='spell'&&getEffect(id)?.kind==='continuous');
assert.ok(continuousSpellId,'engine-v9 precisa de ao menos uma Magia Contínua habilitada para a fixture');
const ordinarySpellId=enabledCardIds.find(id=>getDuelCard(id)?.kind==='spell'&&getEffect(id)?.kind!=='continuous'&&!getDuelCard(id)?.field);
assert.ok(ordinarySpellId,'fixture precisa de uma Magia não-Contínua');
function unique(kind,count,excluded=[]){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||excluded.includes(id))return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',8);
const spellIds=[continuousSpellId,...unique('spell',5,[continuousSpellId,ordinarySpellId])];
if(!spellIds.includes(ordinarySpellId))spellIds[5]=ordinarySpellId;
const trapIds=unique('trap',6);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);assert.equal(fusionIds.length,5);
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={vampire:monsterIds[0],nubian:monsterIds[1],enemy:monsterIds[2],enemy2:monsterIds[3]};
const definitions={
 [fixture.vampire]:{id:adapter.VAMPIRE_LADY_ID,name:'Vampire Lady',kind:'monster',effect:'vampire-lady',level:4},
 [fixture.nubian]:{id:adapter.NUBIAN_GUARD_ID,name:'Nubian Guard',kind:'monster',effect:'nubian-guard',level:2}
};
function lookup(id){return definitions[id];}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m706-battle-damage'});
 return adapter.createBattleDamageSession(duel,lookup,isNegated);
}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+id);
}
function deploy(session,team,id,seat=session.duel.active[team],options={}){
 const card=take(session.duel,seat,id),turn=session.duel.core.turn;
 const monster={...card,position:options.position||'atk',faceUp:options.faceUp!==false,entered:turn,lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function moveToGrave(session,seat,id){
 const card=take(session.duel,seat,id);
 session.duel.core.players[seat%2].grave.push(card);
 synchronizeCardLifetimes(session.duel.core);return card;
}
function ensureInDeck(session,seat,id){
 const held=holder(session.duel,seat);
 const found=held.deck.find(card=>card.id===id);
 if(found)return found;
 const index=held.hand.findIndex(card=>card.id===id);
 if(index<0)throw new Error('Card is not in private hand or Deck: '+id);
 const [card]=held.hand.splice(index,1);
 held.deck.unshift(card);synchronizeCardLifetimes(session.duel.core);return card;
}
function battle(session,eventId,attacker,defender){
 session.duel.core.phase='battle';
 return {eventId,turn:session.duel.core.turn,activeSeat:session.duel.cursor,attackerUid:attacker.uid,
  ...(defender?{defenderUid:defender.uid}:{}),damageToTeam:(1-(session.duel.cursor%2))%2,damageKind:'battle',amount:450};
}
function inventory(duel){
 return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));
}
function assertInventorySame(before,duel){
 const after=inventory(duel);assert.equal(after.size,before.size);
 for(const [uid,id] of before)assert.equal(after.get(uid),id);
}
function hands(duel){
 const result={};
 for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).hand.map(card=>card.uid).sort();
 return result;
}
function prepareVampire(session,eventId='vampire-event',kind='spell'){
 const source=deploy(session,0,fixture.vampire),defender=deploy(session,1,fixture.enemy);
 const event=battle(session,eventId,source,defender);
 const plan=adapter.prepareVampireLadyEffect(session,event,source.uid,kind);
 return {source,defender,event,plan};
}
function prepareNubian(session,eventId='nubian-event',ownerSeat=0){
 const source=deploy(session,0,fixture.nubian),defender=deploy(session,1,fixture.enemy);
 const target=moveToGrave(session,ownerSeat,continuousSpellId);
 const event=battle(session,eventId,source,defender);
 const plan=adapter.prepareNubianGuardRecovery(session,event,source.uid,target.uid);
 return {source,defender,target,event,plan};
}

test('M706 identities and official CIDs remain outside playable metadata/certification',()=>{
 assert.equal(adapter.VAMPIRE_LADY_ID,'26495087');assert.equal(adapter.VAMPIRE_LADY_KONAMI_CID,5958);
 assert.equal(adapter.NUBIAN_GUARD_ID,'51616747');assert.equal(adapter.NUBIAN_GUARD_KONAMI_CID,6028);
 for(const id of [adapter.VAMPIRE_LADY_ID,adapter.NUBIAN_GUARD_ID]){
  assert.equal(enabledCardIds.includes(id),false);assert.equal(getDuelCard(id),undefined);
 }
});

test("battle damage event rejects effect damage, zero damage and damage to the attacker's own team",()=>{
 const session=setup(),source=deploy(session,0,fixture.vampire),defender=deploy(session,1,fixture.enemy);
 const event=battle(session,'bad-event',source,defender);
 assert.throws(()=>adapter.prepareVampireLadyEffect(session,{...event,damageKind:'effect'},source.uid,'monster'),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareVampireLadyEffect(session,{...event,amount:0},source.uid,'monster'),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareVampireLadyEffect(session,{...event,damageToTeam:0},source.uid,'monster'),/não representa dano/);
});

test('Vampire Lady permits a direct battle-damage event without inventing a defender',()=>{
 const session=setup(),source=deploy(session,0,fixture.vampire);
 const event=battle(session,'direct-damage',source,undefined);
 const plan=adapter.prepareVampireLadyEffect(session,event,source.uid,'monster');
 const options=adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat);
 assert.ok(options.length>0);
});

test('Vampire Lady exposes only matching cards to the active physical opponent seat',()=>{
 const session=setup(),{event,plan}=prepareVampire(session,'vampire-private','spell');
 const options=adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat);
 assert.ok(options.length>0);
 assert.ok(options.every(option=>getDuelCard(option.id)?.kind==='spell'));
 assert.ok(options.every(option=>option.uid.startsWith('m'+plan.opponentSeat+':')));
 assert.throws(()=>adapter.listVampireLadyDeckOptions(session,event.eventId,plan.activeSeat),/privada/);
 assert.equal(adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat).length,options.length);
});

test('Vampire Lady sends the selected card from the opponent active Deck to the shared Graveyard',()=>{
 const session=setup(),{event,plan}=prepareVampire(session,'vampire-send','spell');
 const options=adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat);
 const selected=options[0],before=inventory(session.duel),handsBefore=hands(session.duel);
 const activeDeck=session.duel.core.players[plan.opponentTeam].deck;
 const result=adapter.resolveVampireLadyEffect(session,event.eventId,selected.uid);
 assert.equal(result.status,'sent-to-grave');assert.equal(result.sentUid,selected.uid);assert.equal(result.sentCardId,selected.id);
 assert.equal(activeDeck.some(card=>card.uid===selected.uid),false);
 assert.ok(session.duel.core.players[plan.opponentTeam].grave.some(card=>card.uid===selected.uid));
 assertInventorySame(before,session.duel);assert.deepEqual(hands(session.duel),handsBefore);
});

test('Vampire Lady never inspects the inactive partner Deck or reveals it to another seat',()=>{
 const session=setup(),{event,plan}=prepareVampire(session,'vampire-partner','monster');
 const inactiveSeat=(plan.opponentSeat+2)%4;
 const inactiveDeck=holder(session.duel,inactiveSeat).deck;
 const inactiveCard=inactiveDeck[0];
 const options=adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat);
 assert.ok(options.every(option=>!inactiveDeck.some(card=>card.uid===option.uid)));
 assert.ok(options.every(option=>!option.uid.startsWith('m'+inactiveSeat+':')));
 assert.throws(()=>adapter.listVampireLadyDeckOptions(session,event.eventId,inactiveSeat),/privada/);
 assert.ok(inactiveCard);
});

test('Vampire Lady rejects a forged selection of the wrong card type',()=>{
 const session=setup(),{event,plan}=prepareVampire(session,'vampire-forged','spell');
 adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat);
 const wrong=ensureInDeck(session,plan.opponentSeat,fixture.enemy2);
 assert.throws(()=>adapter.resolveVampireLadyEffect(session,event.eventId,wrong.uid),/lista privada/);
});

test('Vampire Lady resolves without moving a card when the declared type is absent from the Deck',()=>{
 const session=setup(),{event,plan}=prepareVampire(session,'vampire-empty','trap');
 const deck=session.duel.core.players[plan.opponentTeam].deck;
 const traps=deck.filter(card=>getDuelCard(card.id)?.kind==='trap');
 for(const card of traps){
  const index=deck.findIndex(value=>value.uid===card.uid);
  if(index>=0)session.duel.core.players[plan.opponentTeam].grave.push(...deck.splice(index,1));
 }
 synchronizeCardLifetimes(session.duel.core);
 const before=inventory(session.duel);
 assert.deepEqual(adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat),[]);
 const result=adapter.resolveVampireLadyEffect(session,event.eventId);
 assert.equal(result.status,'no-eligible-card');assertInventorySame(before,session.duel);
});

test('Vampire Lady effect resolves even if its source leaves the field after activation',()=>{
 const session=setup(),{source,event,plan}=prepareVampire(session,'vampire-source-leaves','spell');
 const options=adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat);
 const index=session.duel.core.players[0].monsters.findIndex(card=>card.uid===source.uid);
 const [card]=session.duel.core.players[0].monsters.splice(index,1);
 session.duel.core.players[0].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(adapter.resolveVampireLadyEffect(session,event.eventId,options[0].uid).status,'sent-to-grave');
});

test('Vampire Lady checks activation negation, effect negation and replay idempotence separately',()=>{
 const blocked=setup(2,()=>true),source=deploy(blocked,0,fixture.vampire),defender=deploy(blocked,1,fixture.enemy);
 assert.throws(()=>adapter.prepareVampireLadyEffect(blocked,battle(blocked,'vampire-negated-at-activation',source,defender),source.uid,'spell'),/efeito ativo/);
 const negated=setup(),negatedPlan=prepareVampire(negated,'vampire-effect-negated','spell');
 const beforeNegated=inventory(negated.duel);
 assert.equal(adapter.resolveVampireLadyEffect(negated,negatedPlan.event.eventId,undefined,true).status,'effect-negated');
 assertInventorySame(beforeNegated,negated.duel);
 const live=setup(),next=prepareVampire(live,'vampire-once','spell');
 const options=adapter.listVampireLadyDeckOptions(live,next.event.eventId,next.plan.opponentSeat);
 const before=inventory(live.duel),first=adapter.resolveVampireLadyEffect(live,next.event.eventId,options[0].uid);
 const replay=adapter.resolveVampireLadyEffect(live,next.event.eventId,options[0].uid);
 assert.equal(first.status,'sent-to-grave');assert.equal(replay.status,'duplicate');assertInventorySame(before,live.duel);
});

test('Vampire Lady does not discard a seven-card hand during the Battle Phase',()=>{
 const session=setup(),{event,plan}=prepareVampire(session,'vampire-hand-seven','monster');
 const opponent=session.duel.core.players[plan.opponentTeam];
 while(opponent.hand.length<7){
  const next=opponent.deck.shift();assert.ok(next);opponent.hand.push(next);
 }
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(opponent.hand.length,7);
 const options=adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat);
 assert.ok(options.length>0);
 const result=adapter.resolveVampireLadyEffect(session,event.eventId,options[0].uid);
 assert.equal(result.status,'sent-to-grave');assert.equal(opponent.hand.length,7);
});

test('Nubian Guard returns a Continuous Spell to the original physical owner Deck top',()=>{
 const session=setup(),{event,plan,target}=prepareNubian(session,'nubian-owner-top',0);
 const ownerDeck=session.duel.reserves['0'].deck,activeDeck=session.duel.core.players[0].deck;
 const ownerTop=ownerDeck[0]?.uid,activeTop=activeDeck[0]?.uid,before=inventory(session.duel),handsBefore=hands(session.duel);
 const result=adapter.resolveNubianGuardRecovery(session,event.eventId);
 assert.equal(result.status,'returned-to-owner-deck-top');assert.equal(result.ownerSeat,0);
 assert.equal(ownerDeck[0].uid,target.uid);assert.equal(activeDeck[0]?.uid,activeTop);
 assert.notEqual(ownerDeck[0]?.uid,ownerTop);
 assertInventorySame(before,session.duel);assert.deepEqual(hands(session.duel),handsBefore);
});

test('Nubian Guard returns a Continuous Spell to the active physical owner Deck when appropriate',()=>{
 const session=setup(),{event,target}=prepareNubian(session,'nubian-active-owner',2);
 const deck=session.duel.core.players[0].deck;
 adapter.resolveNubianGuardRecovery(session,event.eventId);
 assert.equal(deck[0].uid,target.uid);
});

test('Nubian Guard rejects a non-Continuous Spell and a target in the opponent Graveyard',()=>{
 const session=setup(),source=deploy(session,0,fixture.nubian),defender=deploy(session,1,fixture.enemy);
 const ordinary=moveToGrave(session,0,ordinarySpellId),event=battle(session,'nubian-not-continuous',source,defender);
 assert.throws(()=>adapter.prepareNubianGuardRecovery(session,event,source.uid,ordinary.uid),/Magia Contínua/);
 const opponentTarget=moveToGrave(session,3,continuousSpellId);
 const second=battle(session,'nubian-opponent-grave',source,defender);
 assert.throws(()=>adapter.prepareNubianGuardRecovery(session,second,source.uid,opponentTarget.uid),/própria equipe/);
});

test('Nubian Guard does not retarget a Continuous Spell that leaves the Graveyard',()=>{
 const session=setup(),{event,target}=prepareNubian(session,'nubian-stale',0);
 const grave=session.duel.core.players[0].grave,index=grave.findIndex(card=>card.uid===target.uid);
 const [card]=grave.splice(index,1);session.duel.core.players[0].banished.push(card);
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(adapter.resolveNubianGuardRecovery(session,event.eventId).status,'target-lost');
});

test('Nubian Guard resolves after its source leaves the field because the trigger already activated',()=>{
 const session=setup(),{event,source,target}=prepareNubian(session,'nubian-source-leaves',0);
 const index=session.duel.core.players[0].monsters.findIndex(card=>card.uid===source.uid);
 const [card]=session.duel.core.players[0].monsters.splice(index,1);
 session.duel.core.players[0].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveNubianGuardRecovery(session,event.eventId);
 assert.equal(result.status,'returned-to-owner-deck-top');
 assert.equal(session.duel.reserves['0'].deck[0].uid,target.uid);
});
test('Nubian Guard checks activation negation, effect negation and replay idempotence separately',()=>{
 const blocked=setup(2,()=>true),blockedSource=deploy(blocked,0,fixture.nubian),blockedDefender=deploy(blocked,1,fixture.enemy);
 const blockedTarget=moveToGrave(blocked,0,continuousSpellId);
 assert.throws(()=>adapter.prepareNubianGuardRecovery(blocked,battle(blocked,'nubian-negated-at-activation',blockedSource,blockedDefender),blockedSource.uid,blockedTarget.uid),/efeito ativo/);
 const negated=setup(),negatedPlan=prepareNubian(negated,'nubian-effect-negated',0),beforeNegated=inventory(negated.duel);
 assert.equal(adapter.resolveNubianGuardRecovery(negated,negatedPlan.event.eventId,true).status,'effect-negated');
 assertInventorySame(beforeNegated,negated.duel);
 const live=setup(),next=prepareNubian(live,'nubian-once',0),before=inventory(live.duel);
 const first=adapter.resolveNubianGuardRecovery(live,next.event.eventId);
 const replay=adapter.resolveNubianGuardRecovery(live,next.event.eventId);
 assert.equal(first.status,'returned-to-owner-deck-top');assert.equal(replay.status,'duplicate');
 assertInventorySame(before,live.duel);
});

test('Both adapters preserve four private hands, physical UIDs, 3+3 zones and Extra Deck limits',()=>{
 const session=setup(),{event,plan}=prepareVampire(session,'vampire-invariants','spell');
 const options=adapter.listVampireLadyDeckOptions(session,event.eventId,plan.opponentSeat);
 const before=inventory(session.duel),handsBefore=hands(session.duel);
 adapter.resolveVampireLadyEffect(session,event.eventId,options[0].uid);
 assertInventorySame(before,session.duel);assert.deepEqual(hands(session.duel),handsBefore);
 const second=setup(),nubian=prepareNubian(second,'nubian-invariants',0),beforeNubian=inventory(second.duel);
 adapter.resolveNubianGuardRecovery(second,nubian.event.eventId);
 assertInventorySame(beforeNubian,second.duel);
 for(const player of second.duel.core.players){
  assert.ok(player.monsters.length<=3);assert.ok(player.backrow.length<=3);
 }
 for(const held of Object.values(second.duel.reserves))assert.ok(held.extra.length<=5);
});
