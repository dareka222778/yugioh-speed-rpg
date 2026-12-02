'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/donZaloogBattleDamageTagAdapter');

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
const monsterIds=unique('monster',8),spellIds=unique('spell',6),trapIds=unique('trap',6);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);assert.equal(fusionIds.length,5);
const deck=[...monsterIds,...spellIds,...trapIds];assert.equal(deck.length,20);
const fixture={don:monsterIds[0],enemy:monsterIds[1]};
const definitions={[fixture.don]:{id:adapter.DON_ZALOOG_ID,name:'Don Zaloog',kind:'monster',effect:'don-zaloog',level:4}};
function lookup(id){return definitions[id];}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m707-persisted-duel-random'});
 return adapter.createDonZaloogSession(duel,lookup,isNegated);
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
 throw new Error('Fixture card not found: '+id);
}
function deploy(session,team,id,seat=session.duel.active[team]){
 const card=take(session.duel,seat,id),turn=session.duel.core.turn;
 const monster={...card,position:'atk',faceUp:true,entered:turn,lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(session.duel.core);return monster;
}
function battle(session,eventId,attacker,defender){
 session.duel.core.phase='battle';
 return {eventId,turn:session.duel.core.turn,activeSeat:session.duel.cursor,attackerUid:attacker.uid,
  ...(defender?{defenderUid:defender.uid}:{}),damageToTeam:(1-(session.duel.cursor%2))%2,damageKind:'battle',amount:600};
}
function prepare(session,eventId='don-event',mode='random-discard'){
 const source=deploy(session,0,fixture.don),defender=deploy(session,1,fixture.enemy);
 const event=battle(session,eventId,source,defender);
 const plan=adapter.prepareDonZaloogEffect(session,event,source.uid,mode);
 return {source,defender,event,plan};
}
function inventory(duel){
 return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));
}
function hands(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).hand.map(card=>card.uid);return result;
}
function decks(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).deck.map(card=>card.uid);return result;
}
function assertInventorySame(before,duel){
 const after=inventory(duel);assert.equal(after.size,before.size);
 for(const [uid,id] of before)assert.equal(after.get(uid),id);
}

test('Don Zaloog official identity is not admitted or certified by the adapter',()=>{
 assert.equal(adapter.DON_ZALOOG_ID,'76922029');assert.equal(adapter.DON_ZALOOG_KONAMI_CID,5426);
 assert.equal(enabledCardIds.includes(adapter.DON_ZALOOG_ID),false);
 assert.equal(getDuelCard(adapter.DON_ZALOOG_ID),undefined);
});

test('Only positive battle damage can prepare Don Zaloog',()=>{
 const session=setup(),source=deploy(session,0,fixture.don),defender=deploy(session,1,fixture.enemy);
 const event=battle(session,'invalid-damage',source,defender);
 assert.throws(()=>adapter.prepareDonZaloogEffect(session,{...event,damageKind:'effect'},source.uid,'random-discard'),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareDonZaloogEffect(session,{...event,amount:0},source.uid,'random-discard'),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareDonZaloogEffect(session,{...event,damageToTeam:0},source.uid,'random-discard'),/dano de batalha válido/);
});

test('Direct battle damage is a valid trigger without a defender UID',()=>{
 const session=setup(),source=deploy(session,0,fixture.don);
 const event=battle(session,'direct-damage',source,undefined);
 const plan=adapter.prepareDonZaloogEffect(session,event,source.uid,'mill-two');
 assert.equal(plan.mode,'mill-two');
});

test('Random discard selects one card only from the active opponent physical hand',()=>{
 const session=setup(),{event,plan}=prepare(session,'random-discard','random-discard');
 const before=inventory(session.duel),beforeHands=hands(session.duel),beforeDecks=decks(session.duel);
 const counter=session.duel.core.random.counter;
 const result=adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.equal(result.status,'random-discarded');assert.ok(result.discardedUid);
 assert.ok(session.duel.core.players[1].grave.some(card=>card.uid===result.discardedUid));
 assert.ok(!session.duel.core.players[1].hand.some(card=>card.uid===result.discardedUid));
 assert.equal(holder(session.duel,plan.opponentSeat).hand.length,beforeHands[plan.opponentSeat].length-1);
 assert.deepEqual(hands(session.duel)[(plan.opponentSeat+2)%4],beforeHands[(plan.opponentSeat+2)%4]);
 assert.deepEqual(decks(session.duel),beforeDecks);
 assert.ok(result.randomCounterAfter>counter);
 assert.equal(Object.hasOwn(result,'seed'),false);
 assertInventorySame(before,session.duel);
});

test('Random discard never reads or changes the inactive partner hand',()=>{
 const session=setup(),{event,plan}=prepare(session,'random-private','random-discard');
 const inactiveSeat=(plan.opponentSeat+2)%4,before=hands(session.duel);
 adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.deepEqual(hands(session.duel)[inactiveSeat],before[inactiveSeat]);
 assert.equal(hands(session.duel)[plan.opponentSeat].length,before[plan.opponentSeat].length-1);
});

test('Persisted DuelRandom makes the same random discard reproducible across identical states',()=>{
 const first=setup(),second=setup();
 const a=prepare(first,'same-event','random-discard'),b=prepare(second,'same-event','random-discard');
 const beforeA=first.duel.core.random.counter,beforeB=second.duel.core.random.counter;
 const ra=adapter.resolveDonZaloogEffect(first,a.event.eventId),rb=adapter.resolveDonZaloogEffect(second,b.event.eventId);
 assert.equal(ra.discardedUid,rb.discardedUid);
 assert.equal(ra.randomCounterBefore,beforeA);assert.equal(rb.randomCounterBefore,beforeB);
 assert.equal(ra.randomCounterAfter,rb.randomCounterAfter);
 assert.equal(first.duel.core.random.seed,second.duel.core.random.seed);
});

test('Empty active opponent hand resolves without consuming random state',()=>{
 const session=setup(),{event,plan}=prepare(session,'empty-hand','random-discard');
 const hand=session.duel.core.players[plan.opponentTeam].hand;
 session.duel.core.players[plan.opponentTeam].deck.push(...hand.splice(0));
 synchronizeCardLifetimes(session.duel.core);
 const counter=session.duel.core.random.counter,before=inventory(session.duel);
 const result=adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.equal(result.status,'no-op-empty-hand');
 assert.equal(session.duel.core.random.counter,counter);
 assertInventorySame(before,session.duel);
});

test('Mill-two sends the top two cards of the active opponent Deck in order',()=>{
 const session=setup(),{event,plan}=prepare(session,'mill-two','mill-two');
 const deck=session.duel.core.players[plan.opponentTeam].deck,top=deck.slice(0,2).map(card=>card.uid);
 const before=inventory(session.duel),beforeHands=hands(session.duel),beforeDecks=decks(session.duel);
 const result=adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.equal(result.status,'milled');assert.deepEqual(result.milledUids,top);
 assert.deepEqual(session.duel.core.players[plan.opponentTeam].grave.slice(-2).map(card=>card.uid),top);
 assert.deepEqual(hands(session.duel),beforeHands);
 assert.equal(decks(session.duel)[plan.opponentSeat].length,beforeDecks[plan.opponentSeat].length-2);
 assert.deepEqual(decks(session.duel)[(plan.opponentSeat+2)%4],beforeDecks[(plan.opponentSeat+2)%4]);
 assertInventorySame(before,session.duel);
});

test('Mill-two sends only the one remaining card when the active Deck has one',()=>{
 const session=setup(),{event,plan}=prepare(session,'mill-one','mill-two');
 const deck=session.duel.core.players[plan.opponentTeam].deck;
 while(deck.length>1)session.duel.core.players[plan.opponentTeam].grave.push(deck.pop());
 synchronizeCardLifetimes(session.duel.core);
 const only=deck[0].uid,result=adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.equal(result.status,'milled');assert.deepEqual(result.milledUids,[only]);
 assert.equal(deck.length,0);
});

test('Empty active opponent Deck resolves without inventing cards',()=>{
 const session=setup(),{event,plan}=prepare(session,'empty-deck','mill-two');
 const deck=session.duel.core.players[plan.opponentTeam].deck;
 session.duel.core.players[plan.opponentTeam].grave.push(...deck.splice(0));
 synchronizeCardLifetimes(session.duel.core);
 const before=inventory(session.duel),result=adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.equal(result.status,'no-op-empty-deck');assertInventorySame(before,session.duel);
});

test('Don Zaloog rejects an invalid mode and activation while negated',()=>{
 const blocked=setup(2,()=>true),source=deploy(blocked,0,fixture.don),defender=deploy(blocked,1,fixture.enemy);
 const event=battle(blocked,'blocked-mode',source,defender);
 assert.throws(()=>adapter.prepareDonZaloogEffect(blocked,event,source.uid,'invalid'),/Modo Don Zaloog inválido/);
 assert.throws(()=>adapter.prepareDonZaloogEffect(blocked,event,source.uid,'random-discard'),/efeito ativo/);
});

test('An activated Don Zaloog trigger still resolves if the source leaves the field',()=>{
 const session=setup(),{source,event}=prepare(session,'source-leaves','mill-two');
 const index=session.duel.core.players[0].monsters.findIndex(card=>card.uid===source.uid);
 const [card]=session.duel.core.players[0].monsters.splice(index,1);
 session.duel.core.players[0].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(adapter.resolveDonZaloogEffect(session,event.eventId).status,'milled');
});

test('Effect negation at resolution prevents both modes without moving cards',()=>{
 const session=setup(),{event}=prepare(session,'effect-negated','mill-two');
 const before=inventory(session.duel),beforeDecks=decks(session.duel),counter=session.duel.core.random.counter;
 const result=adapter.resolveDonZaloogEffect(session,event.eventId,true);
 assert.equal(result.status,'effect-negated');assert.deepEqual(decks(session.duel),beforeDecks);
 assert.equal(session.duel.core.random.counter,counter);assertInventorySame(before,session.duel);
});

test('Random discard leaves an eight-card hand at seven during Battle Phase, not six',()=>{
 const session=setup(),{event,plan}=prepare(session,'hand-eight','random-discard');
 const opponent=session.duel.core.players[plan.opponentTeam];
 while(opponent.hand.length<8){
  const next=opponent.deck.shift();assert.ok(next);opponent.hand.push(next);
 }
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(opponent.hand.length,8);
 const result=adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.equal(result.status,'random-discarded');assert.equal(opponent.hand.length,7);
});

test('Mill-two leaves the seven-card hand unchanged during Battle Phase',()=>{
 const session=setup(),{event,plan}=prepare(session,'mill-hand-seven','mill-two');
 const opponent=session.duel.core.players[plan.opponentTeam];
 while(opponent.hand.length<7){
  const next=opponent.deck.shift();assert.ok(next);opponent.hand.push(next);
 }
 synchronizeCardLifetimes(session.duel.core);
 const before=opponent.hand.map(card=>card.uid);
 adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.deepEqual(opponent.hand.map(card=>card.uid),before);
});

test('Mill-two does not consume the random stream because its order is deterministic',()=>{
 const session=setup(),{event}=prepare(session,'mill-no-rng','mill-two');
 const before=session.duel.core.random.counter;
 const result=adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.equal(result.status,'milled');assert.equal(session.duel.core.random.counter,before);
 assert.equal(result.randomCounterBefore,before);assert.equal(result.randomCounterAfter,before);
});
test('Replay is idempotent and does not advance the persisted random stream twice',()=>{
 const session=setup(),{event}=prepare(session,'replay-random','random-discard');
 const first=adapter.resolveDonZaloogEffect(session,event.eventId),counter=session.duel.core.random.counter;
 const replay=adapter.resolveDonZaloogEffect(session,event.eventId);
 assert.equal(first.status,'random-discarded');assert.equal(replay.status,'duplicate');
 assert.equal(session.duel.core.random.counter,counter);
});

test('Physical UIDs, four private hands, four private Decks, 3+3 zones and Extra Deck 5 are conserved',()=>{
 const session=setup(),{event,plan}=prepare(session,'invariants','mill-two');
 const before=inventory(session.duel),beforeHands=hands(session.duel),beforeDecks=decks(session.duel);
 adapter.resolveDonZaloogEffect(session,event.eventId);
 assertInventorySame(before,session.duel);
 for(const player of session.duel.core.players){
  assert.ok(player.monsters.length<=3);assert.ok(player.backrow.length<=3);
 }
 for(const held of Object.values(session.duel.reserves))assert.ok(held.extra.length<=5);
 assert.equal(beforeHands[plan.opponentSeat].length,hands(session.duel)[plan.opponentSeat].length);
 assert.equal(session.duel.core.random.algorithm,'hmac-sha256-v1');
});
