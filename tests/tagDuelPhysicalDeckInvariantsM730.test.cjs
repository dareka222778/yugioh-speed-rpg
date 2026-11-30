'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel}=require('../dist/tagDuel');
const {assertDuelState,duelCards}=require('../dist/duelIntegrity');
const {step,legalActions}=require('../dist/duelEngine');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||card.field)return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name||id;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',9),spellIds=unique('spell',5),trapIds=unique('trap',6);
const fieldId=enabledCardIds.find(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true);
const fusionIds=enabledCardIds.filter(id=>engineCard(id)?.fusion).slice(0,6);
assert.equal(monsterIds.length,9);
assert.equal(spellIds.length,5);
assert.equal(trapIds.length,6);
assert.ok(fieldId);
assert.equal(fusionIds.length,6);
const deck=[...monsterIds.slice(0,8),...spellIds,fieldId,...trapIds];
assert.equal(deck.length,20);
const extra=fusionIds.slice(0,5);

function setup(first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...extra]}));
 return createTagDuel(players,{classic:true,first,seed:'m730-physical-owner-invariants'});
}
function heldFor(duel,seat){
 const team=seat%2;
 return duel.core.teamRotation.active[team]===seat
  ?duel.core.players[team]
  :duel.core.teamRotation.reserves[String(seat)];
}
function moveFromDeck(player,id){
 const index=player.deck.findIndex(card=>card.id===id);
 assert.notEqual(index,-1,'fixture card must exist in physical deck');
 return player.deck.splice(index,1)[0];
}
function takeFromPrivate(player,id){
 for(const zone of ['hand','deck']){
  const index=player[zone].findIndex(card=>card.id===id);
  if(index>=0)return player[zone].splice(index,1)[0];
 }
 throw new Error('fixture card must exist in private hand or deck');
}
function inventory(state){
 return duelCards(state).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}

test('TagDuel baseline preserves four physical Main Decks 20–30 and Extra Deck 5',()=>{
 const duel=setup();
 assert.doesNotThrow(()=>assertDuelState(duel.core));
 for(let seat=0;seat<4;seat++){
  const held=heldFor(duel,seat);
  assert.equal(held.deck.length+held.hand.length,20);
  assert.equal(held.extra.length,5);
 }
});

test('legacy saved rules profiles keep their historical validation behavior',()=>{
 const duel=setup();
 duel.core.rulesVersion='speed-rpg-v2';
 heldFor(duel,3).deck.pop();
 assert.doesNotThrow(()=>assertDuelState(duel.core));
});

test('each of the four physical seats must retain at least twenty Main Deck cards across all zones',()=>{
 for(let seat=0;seat<4;seat++){
  const duel=setup();
  heldFor(duel,seat).deck.pop();
  assert.throws(()=>assertDuelState(duel.core),/Deck Principal físico/);
 }
});

test('the thirty-first Main Deck card is rejected for its physical owner',()=>{
 const duel=setup(),held=heldFor(duel,2);
 const overflowIds=enabledCardIds.filter(id=>!engineCard(id)?.fusion&&!engineCard(id)?.field&&!deck.includes(id)).slice(0,11);
 assert.equal(overflowIds.length,11);
 overflowIds.forEach((id,index)=>held.deck.push({uid:'m2:m730-main-'+(index+21),id}));
 assert.throws(()=>assertDuelState(duel.core),/Deck Principal físico/);
});

test('a Fusion monster already in the Graveyard still counts toward its owner Extra Deck cap',()=>{
 const duel=setup();
 duel.core.players[0].grave.push({uid:'m0:m730-extra-six',id:fusionIds[5]});
 assert.throws(()=>assertDuelState(duel.core),/Deck Adicional físico/);
});

test('physical ownership survives movement to the opposing team public Graveyard',()=>{
 const duel=setup();
 const card=heldFor(duel,0).deck.pop();
 duel.core.players[1].grave.push(card);
 assert.doesNotThrow(()=>assertDuelState(duel.core));
 assert.ok(duel.core.players[1].grave.some(item=>item.uid===card.uid));
});

test('three Monster Zones and three Spell/Trap Zones are enforced while Field Zone stays separate',()=>{
 const monsterDuel=setup(),monsterPlayer=monsterDuel.core.players[0];
 const fourMonsters=monsterPlayer.deck.filter(card=>engineCard(card.id)?.kind==='monster').slice(0,4);
 for(const card of fourMonsters){
  monsterPlayer.deck.splice(monsterPlayer.deck.findIndex(item=>item.uid===card.uid),1);
  monsterPlayer.monsters.push({...card,position:'atk',faceUp:true,entered:1,changed:1,attacked:0,atkBoost:0,defBoost:0});
 }
 assert.throws(()=>assertDuelState(monsterDuel.core),/limite de zonas/);

 const backrowDuel=setup(),backrowPlayer=backrowDuel.core.players[0];
 const fourBackrow=backrowPlayer.deck.filter(card=>{
  const info=engineCard(card.id);return (info?.kind==='spell'||info?.kind==='trap')&&!info.field;
 }).slice(0,4);
 for(const card of fourBackrow){
  backrowPlayer.deck.splice(backrowPlayer.deck.findIndex(item=>item.uid===card.uid),1);
  backrowPlayer.backrow.push({...card,setTurn:0,faceUp:false});
 }
 assert.throws(()=>assertDuelState(backrowDuel.core),/limite de zonas/);

 const validDuel=setup(),validPlayer=validDuel.core.players[0];
 const field=takeFromPrivate(validPlayer,fieldId);
 validPlayer.field={...field,faceUp:true,setTurn:0};
 const threeBackrow=validPlayer.deck.filter(card=>{
  const info=engineCard(card.id);return (info?.kind==='spell'||info?.kind==='trap')&&!info.field;
 }).slice(0,3);
 for(const card of threeBackrow){
  validPlayer.deck.splice(validPlayer.deck.findIndex(item=>item.uid===card.uid),1);
  validPlayer.backrow.push({...card,setTurn:0,faceUp:false});
 }
 assert.equal(validPlayer.backrow.length,3);
 assert.doesNotThrow(()=>assertDuelState(validDuel.core));
});

test('hand size six is enforced only at End Phase and discard conserves every physical card',()=>{
 const duel=setup(),before=inventory(duel.core),player=duel.core.players[0];
 player.hand.push(...player.deck.splice(0,3));
 assert.equal(player.hand.length,7);
 assert.doesNotThrow(()=>assertDuelState(duel.core));
 const end=legalActions(duel.core,'tag-team-0').find(action=>action.kind==='end');
 assert.ok(end,'active team must be able to end its turn');
 const waiting=step(duel.core,'tag-team-0',end);
 assert.equal(waiting.phase,'discard');
 assert.equal(waiting.players[0].hand.length,7);
 assert.equal(waiting.turn,1);
 const discard=legalActions(waiting,'tag-team-0').find(action=>action.kind==='discard');
 assert.ok(discard,'End Phase must require one discard');
 const after=step(waiting,'tag-team-0',discard);
 assert.equal(after.players[0].hand.length,6);
 assert.equal(after.turn,2);
 assert.equal(after.current,1);
 assert.deepEqual(inventory(after),before);
});
