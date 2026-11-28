'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/battleDestroyedSwarmTagAdapter');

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
const monsterIds=unique('monster',8),spellIds=unique('spell',4),trapIds=unique('trap',4);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,4);assert.equal(trapIds.length,4);assert.equal(fusionIds.length,5);
const fixture={momonga:monsterIds[0],germ:monsterIds[1],other:monsterIds[2],other2:monsterIds[3],other3:monsterIds[4]};
const mainDeck=[fixture.momonga,fixture.momonga,fixture.momonga,fixture.germ,fixture.germ,fixture.germ,
 ...monsterIds.slice(2,8),...spellIds,...trapIds];
assert.equal(mainDeck.length,20);
const definitions={
 [fixture.momonga]:{id:adapter.NIMBLE_MOMONGA_ID,name:'Nimble Momonga',kind:'monster',effect:'nimble-momonga'},
 [fixture.germ]:{id:adapter.GIANT_GERM_ID,name:'Giant Germ',kind:'monster',effect:'giant-germ'}
};
function lookup(id){return definitions[id];}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...mainDeck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m708-persisted-duel-random'});
 return adapter.createSwarmSession(duel,lookup,isNegated);
}
function holder(duel,seat){
 const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function returnCopiesToDeck(session,seat,id){
 const held=holder(session.duel,seat);
 for(let i=held.hand.length-1;i>=0;i--)if(held.hand[i].id===id)held.deck.push(held.hand.splice(i,1)[0]);
 synchronizeCardLifetimes(session.duel.core);
}
function moveSourceToGrave(session,team,ownerSeat,id){
 returnCopiesToDeck(session,ownerSeat,id);
 const held=holder(session.duel,ownerSeat),index=held.deck.findIndex(card=>card.id===id);
 assert.notEqual(index,-1,'source fixture must exist in physical Deck');
 const [source]=held.deck.splice(index,1);
 session.duel.core.players[team].grave.push(source);
 synchronizeCardLifetimes(session.duel.core);
 return source;
}
function setTurn(session,currentTeam){
 const duel=session.duel,seat=duel.active[currentTeam];
 duel.cursor=seat;duel.core.current=currentTeam;duel.core.priority=currentTeam;
 duel.core.phase='battle';duel.core.resume='battle';
 if(duel.core.teamRotation){
  duel.core.teamRotation.cursor=duel.cursor;
  duel.core.teamRotation.active=duel.active;
  duel.core.teamRotation.reserves=duel.reserves;
 }
}
function chooseCopies(session,seat,id,count){
 returnCopiesToDeck(session,seat,id);
 return holder(session.duel,seat).deck.filter(card=>card.id===id).slice(0,count).map(card=>card.uid);
}
function scenario(effect='nimble-momonga',count=2,options={}){
 const session=setup(options.first??2,options.isNegated??(()=>false));
 const team=options.team??0,ownerSeat=options.ownerSeat??(team===0?0:1);
 const id=effect==='nimble-momonga'?fixture.momonga:fixture.germ;
 const source=moveSourceToGrave(session,team,ownerSeat,id);
 setTurn(session,1-team);
 const activeSeat=session.duel.active[team];
 const event={eventId:options.eventId??'event-'+effect,turn:session.duel.core.turn,controllerTeam:team,
  activeSeat,sourceUid:source.uid,destruction:'battle',destination:'grave'};
 const selected=chooseCopies(session,activeSeat,id,count);
 const plan=adapter.prepareBattleDestroyedSwarm(session,event,selected);
 return {session,source,event,selected,plan,team,ownerSeat,activeSeat,id};
}
function inventory(duel){return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));}
function hands(duel){const out={};for(let seat=0;seat<4;seat++)out[seat]=holder(duel,seat).hand.map(card=>card.uid);return out;}
function decks(duel){const out={};for(let seat=0;seat<4;seat++)out[seat]=holder(duel,seat).deck.map(card=>card.uid);return out;}
function assertInventorySame(before,duel){
 const after=inventory(duel);assert.equal(after.size,before.size);
 for(const [uid,id] of before)assert.equal(after.get(uid),id);
}
function deployOther(session,team,seat,id){
 returnCopiesToDeck(session,seat,id);
 const held=holder(session.duel,seat),index=held.deck.findIndex(card=>card.id===id);
 assert.notEqual(index,-1);
 const [card]=held.deck.splice(index,1),turn=session.duel.core.turn;
 const monster={...card,position:'atk',faceUp:true,entered:turn,lastSummonedTurn:turn,changed:turn,
  attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(session.duel.core);return monster;
}

test('Official identities remain outside the playable catalog and certification set',()=>{
 assert.equal(adapter.NIMBLE_MOMONGA_ID,'22567609');assert.equal(adapter.NIMBLE_MOMONGA_KONAMI_CID,4922);
 assert.equal(adapter.GIANT_GERM_ID,'95178994');assert.equal(adapter.GIANT_GERM_KONAMI_CID,4921);
 for(const id of [adapter.NIMBLE_MOMONGA_ID,adapter.GIANT_GERM_ID]){
  assert.equal(enabledCardIds.includes(id),false);assert.equal(getDuelCard(id),undefined);
 }
});

test('Only battle destruction sent to the Graveyard is an eligible trigger',()=>{
 const x=scenario();
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,{...x.event,destruction:'effect'},x.selected),/Somente destruição em batalha/);
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,{...x.event,destination:'banished'},x.selected),/Somente destruição em batalha/);
});

test('The destroyed source must already be in its controller team Graveyard',()=>{
 const x=scenario();
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,{...x.event,sourceUid:'m0:missing'},[]),/Cemitério compartilhado/);
});

test('Nimble Momonga gains 1000 LP and summons selected copies face-down in Defense',()=>{
 const x=scenario('nimble-momonga',2),beforeLP=x.session.duel.core.players[x.team].lp;
 const before=inventory(x.session.duel),result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.status,'resolved');assert.equal(result.lifePointTeam,x.team);assert.equal(result.lifePointDelta,1000);
 assert.equal(x.session.duel.core.players[x.team].lp,beforeLP+1000);
 assert.equal(result.summonedUids.length,2);
 const summoned=x.session.duel.core.players[x.team].monsters.filter(m=>result.summonedUids.includes(m.uid));
 assert.equal(summoned.length,2);assert.ok(summoned.every(m=>m.faceUp===false&&m.position==='def'));
 assert.ok(summoned.every(m=>m.uid.startsWith('m'+x.activeSeat+':')));
 assertInventorySame(before,x.session.duel);
});

test('Giant Germ inflicts 500 LP damage and summons selected copies face-up in Attack',()=>{
 const x=scenario('giant-germ',2),opponent=1-x.team,beforeLP=x.session.duel.core.players[opponent].lp;
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.lifePointTeam,opponent);assert.equal(result.lifePointDelta,-500);
 assert.equal(x.session.duel.core.players[opponent].lp,beforeLP-500);
 const summoned=x.session.duel.core.players[x.team].monsters.filter(m=>result.summonedUids.includes(m.uid));
 assert.equal(summoned.length,2);assert.ok(summoned.every(m=>m.faceUp===true&&m.position==='atk'));
});

test('Nimble Momonga applies its gain to the shared team LP pool',()=>{
 const x=scenario('nimble-momonga',0),before=x.session.duel.core.players[x.team].lp;
 adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(x.session.duel.core.players[x.team].lp,before+1000);
});

test('Giant Germ applies burn to the opposing shared team LP pool',()=>{
 const x=scenario('giant-germ',0),opponent=1-x.team,before=x.session.duel.core.players[opponent].lp;
 adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(x.session.duel.core.players[opponent].lp,before-500);
});

test('The optional summon may select zero copies while the mandatory LP effect resolves',()=>{
 const x=scenario('nimble-momonga',0),beforeDeck=decks(x.session.duel),counter=x.session.duel.core.random.counter;
 const before=x.session.duel.core.players[x.team].lp,result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.lifePointDelta,1000);assert.equal(result.summonedUids.length,0);
 assert.deepEqual(decks(x.session.duel),beforeDeck);assert.equal(x.session.duel.core.random.counter,counter);
 assert.equal(x.session.duel.core.players[x.team].lp,before+1000);
});

test('Selection cannot read the inactive partner physical Deck',()=>{
 const x=scenario('nimble-momonga',0),inactive=(x.activeSeat+2)%4;
 const foreign=holder(x.session.duel,inactive).deck.find(card=>card.id===fixture.momonga);
 assert.ok(foreign);
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,x.event,[foreign.uid]),/Deck físico ativo/);
});

test('Selection must match the destroyed card identity',()=>{
 const x=scenario('nimble-momonga',0),foreign=chooseCopies(x.session,x.activeSeat,fixture.germ,1)[0];
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,x.event,[foreign]),/mesmo nome/);
});

test('Duplicate selected UIDs are rejected',()=>{
 const x=scenario('nimble-momonga',1),uid=x.selected[0];
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,{...x.event,eventId:'duplicate-selection'},[uid,uid]),/UIDs duplicados/);
});

test('Selection cannot exceed the number of free shared Monster Zones',()=>{
 const x=scenario('nimble-momonga',0);
 deployOther(x.session,x.team,x.activeSeat,fixture.other);
 deployOther(x.session,x.team,x.activeSeat,fixture.other2);
 const copies=chooseCopies(x.session,x.activeSeat,fixture.momonga,2);
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,{...x.event,eventId:'zone-capacity'},copies),/zonas de Monstro livres/);
});

test('Resolution rechecks capacity and summons only what still fits',()=>{
 const x=scenario('nimble-momonga',2);
 deployOther(x.session,x.team,x.activeSeat,fixture.other);
 deployOther(x.session,x.team,x.activeSeat,fixture.other2);
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.summonedUids.length,1);
 assert.equal(x.session.duel.core.players[x.team].monsters.length,3);
});

test('A full field still resolves the LP effect without exceeding three Monster Zones',()=>{
 const x=scenario('giant-germ',0);
 deployOther(x.session,x.team,x.activeSeat,fixture.other);
 deployOther(x.session,x.team,x.activeSeat,fixture.other2);
 deployOther(x.session,x.team,x.activeSeat,fixture.other3);
 const before=x.session.duel.core.players[1-x.team].lp;
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.lifePointDelta,-500);assert.equal(result.summonedUids.length,0);
 assert.equal(x.session.duel.core.players[x.team].monsters.length,3);
 assert.equal(x.session.duel.core.players[1-x.team].lp,before-500);
});

test('A card owned by the inactive teammate recruits only from the active teammate Deck',()=>{
 const x=scenario('nimble-momonga',2,{ownerSeat:0,first:2});
 assert.ok(x.source.uid.startsWith('m0:'));assert.equal(x.activeSeat,2);
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.summonedUids.length,2);assert.ok(result.summonedUids.every(uid=>uid.startsWith('m2:')));
});

test('The inactive partner Deck remains unchanged by the active teammate search',()=>{
 const x=scenario('nimble-momonga',2,{ownerSeat:0,first:2}),before=decks(x.session.duel);
 adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 const after=decks(x.session.duel),inactive=(x.activeSeat+2)%4;
 assert.deepEqual(new Set(after[inactive]),new Set(before[inactive]));
});

test('A seven-card hand remains intact during Battle Phase; no early End Phase discard',()=>{
 const x=scenario('nimble-momonga',1),held=holder(x.session.duel,x.activeSeat);
 while(held.hand.length<7){const card=held.deck.shift();assert.ok(card);held.hand.push(card);}
 synchronizeCardLifetimes(x.session.duel.core);
 const before=held.hand.map(card=>card.uid);
 adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.deepEqual(held.hand.map(card=>card.uid),before);assert.equal(held.hand.length,7);
});

test('Extra Deck, backrow and the separate Field Zone are not modified',()=>{
 const x=scenario('giant-germ',2),field=x.session.duel.core.players[x.team].field;
 const backrow=x.session.duel.core.players[x.team].backrow.map(card=>card.uid);
 const extra=x.session.duel.core.players[x.team].extra.map(card=>card.uid);
 adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.deepEqual(x.session.duel.core.players[x.team].field,field);
 assert.deepEqual(x.session.duel.core.players[x.team].backrow.map(card=>card.uid),backrow);
 assert.deepEqual(x.session.duel.core.players[x.team].extra.map(card=>card.uid),extra);
 assert.ok(x.session.duel.core.players[x.team].monsters.length<=3);
 assert.ok(x.session.duel.core.players[x.team].backrow.length<=3);
 assert.equal(x.session.duel.core.players[x.team].extra.length,5);
});

test('Identical persisted HMAC states produce identical Deck shuffles',()=>{
 const a=scenario('giant-germ',2,{eventId:'same-rng'}),b=scenario('giant-germ',2,{eventId:'same-rng'});
 const ra=adapter.resolveBattleDestroyedSwarm(a.session,a.event.eventId);
 const rb=adapter.resolveBattleDestroyedSwarm(b.session,b.event.eventId);
 assert.deepEqual(decks(a.session.duel),decks(b.session.duel));
 assert.equal(ra.randomCounterAfter,rb.randomCounterAfter);
});

test('The random seed is never included in the public result',()=>{
 const x=scenario('giant-germ',2),result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(Object.hasOwn(result,'seed'),false);assert.equal(Object.hasOwn(result,'randomSeed'),false);
});

test('Replaying a resolved trigger is idempotent and does not repeat LP or summons',()=>{
 const x=scenario('nimble-momonga',2),before=x.session.duel.core.players[x.team].lp;
 const first=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId),counter=x.session.duel.core.random.counter;
 const replay=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(first.status,'resolved');assert.equal(replay.status,'duplicate');
 assert.equal(x.session.duel.core.players[x.team].lp,before+1000);
 assert.equal(x.session.duel.core.random.counter,counter);assert.equal(replay.replayed,true);
});

test('Effect negation prevents both the LP change and optional summons',()=>{
 const x=scenario('giant-germ',2),before=inventory(x.session.duel),lp=x.session.duel.core.players[1-x.team].lp;
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId,true);
 assert.equal(result.status,'effect-negated');assert.equal(result.lifePointDelta,0);
 assert.equal(x.session.duel.core.players[1-x.team].lp,lp);assert.equal(result.summonedUids.length,0);
 assertInventorySame(before,x.session.duel);
});

test('An activated trigger still resolves if its source leaves the Graveyard',()=>{
 const x=scenario('nimble-momonga',1),grave=x.session.duel.core.players[x.team].grave;
 const index=grave.findIndex(card=>card.uid===x.source.uid);const [source]=grave.splice(index,1);
 x.session.duel.core.players[x.team].banished.push(source);synchronizeCardLifetimes(x.session.duel.core);
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.status,'resolved');assert.equal(result.lifePointDelta,1000);
});

test('A trigger from a stale turn is not applied',()=>{
 const x=scenario('giant-germ',1),before=x.session.duel.core.players[1-x.team].lp;
 x.session.duel.core.turn++;
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.status,'stale-window');assert.equal(result.lifePointDelta,0);
 assert.equal(x.session.duel.core.players[1-x.team].lp,before);
});

test('A selected copy that leaves the Deck is not replaced by another copy',()=>{
 const x=scenario('nimble-momonga',1),uid=x.selected[0],deck=holder(x.session.duel,x.activeSeat).deck;
 const index=deck.findIndex(card=>card.uid===uid),[moved]=deck.splice(index,1);
 x.session.duel.core.players[x.team].grave.push(moved);synchronizeCardLifetimes(x.session.duel.core);
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.summonedUids.length,0);assert.equal(result.lifePointDelta,1000);
});

test('The active physical Deck is shuffled only after a successful summon',()=>{
 const x=scenario('nimble-momonga',0),counter=x.session.duel.core.random.counter;
 adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(x.session.duel.core.random.counter,counter);
 const y=scenario('nimble-momonga',2),before=y.session.duel.core.random.counter;
 adapter.resolveBattleDestroyedSwarm(y.session,y.event.eventId);
 assert.ok(y.session.duel.core.random.counter>before);
});

test('The effect can resolve during the opponent Battle Phase for the defending team',()=>{
 const x=scenario('nimble-momonga',1,{first:2,ownerSeat:0});
 assert.equal(x.session.duel.core.current,1-x.team);
 assert.notEqual(x.session.duel.cursor,x.activeSeat);
 const result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assert.equal(result.status,'resolved');assert.equal(result.lifePointDelta,1000);
});

test('Deck/hand privacy and physical inventory are conserved across all four seats',()=>{
 const x=scenario('giant-germ',2),before=inventory(x.session.duel),beforeHands=hands(x.session.duel);
 const beforeDecks=decks(x.session.duel),result=adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assertInventorySame(before,x.session.duel);assert.deepEqual(hands(x.session.duel),beforeHands);
 for(let seat=0;seat<4;seat++){
  const expected=new Set(beforeDecks[seat]);
  if(seat===x.activeSeat)for(const uid of result.summonedUids)expected.delete(uid);
  assert.deepEqual(new Set(decks(x.session.duel)[seat]),expected);
 }
});

test('Invalid team and non-active seat are rejected before reading a Deck',()=>{
 const x=scenario('nimble-momonga',0);
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,{...x.event,controllerTeam:2},[]),/Somente destruição em batalha/);
 assert.throws(()=>adapter.prepareBattleDestroyedSwarm(x.session,{...x.event,activeSeat:(x.activeSeat+2)%4},[]),/assento ativo/);
});

test('The adapter never grants inventory and preserves the owner rules profile',()=>{
 const x=scenario('nimble-momonga',2),before=inventory(x.session.duel);
 adapter.resolveBattleDestroyedSwarm(x.session,x.event.eventId);
 assertInventorySame(before,x.session.duel);
 for(const player of x.session.duel.core.players){
  assert.ok(player.monsters.length<=3);assert.ok(player.backrow.length<=3);assert.ok(player.extra.length<=5);
 }
});
