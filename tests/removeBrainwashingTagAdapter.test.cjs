'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const {getDuelCard,getPlayableCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {createTokenGroup}=require('../dist/tokens');
const {
 REMOVE_BRAINWASHING_ID,assertRemoveBrainwashingRules,assertPhysicalExtraDeckCounts,
 removeBrainwashingActions,applyRemoveBrainwashing,removeBrainwashingStateFingerprint
}=require('../dist/removeBrainwashingTagAdapter');

const TRAP_FIXTURE='56120475'; // supported Trap fixture, renamed only in the test lookup
const SPELL_FIXTURE='55144522';
const JINZO_ID='77585513';
const normalDeck=tag.tagNormalCardIds.slice(0,20);
assert.equal(normalDeck.length,20);
const TARGET_A=normalDeck[0],TARGET_B=normalDeck[1],TARGET_C=normalDeck[2];
const overrides=new Map();
const lookup=id=>{
 if(id===TRAP_FIXTURE)return {kind:'trap',name:'Remove Brainwashing'};
 const card=getDuelCard(id);
 if(!card)return undefined;
 return {kind:card.kind,name:overrides.get(id)??card.englishName??card.name};
};
function makeDuel(first=0){
 const players=[0,1,2,3].map(seat=>({
  id:'m755-seat-'+seat,name:'M755 Seat '+seat,cards:[...normalDeck],extra:[]
 }));
 const duel=tag.createTagDuel(players,{seed:'m755-remove-brainwashing-'+first,first,classic:true});
 duel.core.turn=3;duel.core.phase='main';duel.core.resume='main';
 duel.core.pending={kind:'none'};duel.core.chain=[];duel.core.priority=first%2;
 duel.core.passes=0;duel.core.damageStep=false;duel.core.turnEnding=false;
 duel.core.pendingNegated=false;duel.core.handFlow=undefined;duel.core.choice=undefined;
 assertRemoveBrainwashingRules(duel);
 return duel;
}
function privateZone(duel,seat,zone){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team][zone]:duel.reserves[String(seat)][zone];
}
function placeTrap(duel,ownerSeat,controllerTeam,{faceUp=true,resolved=true}={}){
 const hand=privateZone(duel,ownerSeat,'hand'),deck=privateZone(duel,ownerSeat,'deck');
 if(!hand.length){const drawn=deck.shift();assert.ok(drawn,'fixture needs another card');hand.push(drawn);}
 const card=hand[hand.length-1],uid=card.uid;
 card.id=TRAP_FIXTURE;
 const index=hand.findIndex(candidate=>candidate.uid===uid);
 const [placed]=hand.splice(index,1);
 duel.core.players[controllerTeam].backrow.push({
  ...placed,faceUp,setTurn:duel.core.turn,resolved
 });
 synchronizeCardLifetimes(duel.core);
 return uid;
}
function placeMonster(duel,ownerSeat,controllerTeam,id=TARGET_A,faceUp=true){
 const hand=privateZone(duel,ownerSeat,'hand'),deck=privateZone(duel,ownerSeat,'deck');
 if(!hand.length){const drawn=deck.shift();assert.ok(drawn,'fixture needs another card');hand.push(drawn);}
 const [card]=hand.splice(0,1);
 card.id=id;
 duel.core.players[controllerTeam].monsters.push({
  ...card,owner:ownerSeat%2,position:faceUp?'atk':'def',faceUp,
  entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0
 });
 synchronizeCardLifetimes(duel.core);
 return card.uid;
}
function placeBackrow(duel,ownerSeat,controllerTeam,id=SPELL_FIXTURE,targetUid){
 const hand=privateZone(duel,ownerSeat,'hand'),deck=privateZone(duel,ownerSeat,'deck');
 if(!hand.length){const drawn=deck.shift();assert.ok(drawn,'fixture needs another card');hand.push(drawn);}
 const [card]=hand.splice(0,1);
 card.id=id;
 duel.core.players[controllerTeam].backrow.push({
  ...card,faceUp:true,setTurn:duel.core.turn,resolved:true,
  ...(targetUid?{equippedTo:targetUid}:{})
 });
 synchronizeCardLifetimes(duel.core);
 return card.uid;
}
function setup({first=0,sourceTeam=1,faceUp=true,resolved=true}={}){
 const duel=makeDuel(first),sourceSeat=duel.active[sourceTeam];
 const sourceUid=placeTrap(duel,sourceSeat,sourceTeam,{faceUp,resolved});
 return {duel,sourceUid,sourceTeam};
}
function apply(f,choices={}) {
 const options={cardId:TRAP_FIXTURE,overflowChoices:choices};
 if(Object.keys(choices).length)options.expectedStateFingerprint=removeBrainwashingStateFingerprint(f.duel);
 return applyRemoveBrainwashing(f.duel,f.sourceUid,lookup,options);
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function graveHas(duel,team,uid){return duel.core.players[team].grave.some(card=>card.uid===uid);}
function monsterOn(duel,team,uid){return duel.core.players[team].monsters.find(card=>card.uid===uid);}

test('Remove Brainwashing remains unadmitted and the owner rules keep Extra Deck at five',()=>{
 assert.equal(getPlayableCard(REMOVE_BRAINWASHING_ID),undefined);
 assert.equal(getDuelCard(REMOVE_BRAINWASHING_ID),undefined);
 const f=setup();
 assertRemoveBrainwashingRules(f.duel);
 assertPhysicalExtraDeckCounts([0,1,2,3],5);
 assert.throws(()=>assertPhysicalExtraDeckCounts([0,1,6,3],5),/cinco/);
});

test('the face-up Continuous Trap returns every eligible monster by physical UID owner team',()=>{
 const f=setup();
 const a=placeMonster(f.duel,0,1,TARGET_A),b=placeMonster(f.duel,2,1,TARGET_B);
 const own=placeMonster(f.duel,1,1,TARGET_C),faceDown=placeMonster(f.duel,0,1,TARGET_C,false);
 const before=inventory(f.duel);
 const actions=removeBrainwashingActions(f.duel,f.sourceUid,lookup,{cardId:TRAP_FIXTURE});
 assert.deepEqual(actions.filter(x=>x.kind==='return').map(x=>x.uid),[a,b]);
 const result=apply(f);
 assert.deepEqual(result.result.returnedUids,[a,b]);
 assert.equal(monsterOn(result.duel,0,a)?.owner,0);
 assert.equal(monsterOn(result.duel,0,b)?.owner,0);
 assert.ok(monsterOn(result.duel,1,own));
 assert.ok(monsterOn(result.duel,1,faceDown));
 assert.deepEqual(inventory(result.duel),before);
 assertRemoveBrainwashingRules(result.duel);
});

test('physical UID, not a stale controller owner field, determines the return team',()=>{
 const f=setup(),uid=placeMonster(f.duel,2,1,TARGET_A);
 monsterOn(f.duel,1,uid).owner=1;
 const result=apply(f);
 assert.ok(monsterOn(result.duel,0,uid));
 assert.equal(monsterOn(result.duel,0,uid).owner,0);
});

test('face-down monsters are not returned by Remove Brainwashing',()=>{
 const f=setup(),uid=placeMonster(f.duel,0,1,TARGET_A,false);
 assert.deepEqual(removeBrainwashingActions(f.duel,f.sourceUid,lookup,{cardId:TRAP_FIXTURE}),[]);
 const result=apply(f);
 assert.equal(result.result.applied,false);
 assert.ok(monsterOn(result.duel,1,uid));
});

test('Blindly Loyal Goblin is not returned while face-up',()=>{
 const f=setup(),uid=placeMonster(f.duel,0,1,TARGET_A);
 overrides.set(TARGET_A,'Blindly Loyal Goblin');
 try{
  const result=apply(f);
  assert.deepEqual(result.result.returnedUids,[]);
  assert.ok(result.result.blockedUids.includes(uid));
  assert.ok(monsterOn(result.duel,1,uid));
 }finally{overrides.delete(TARGET_A);}
});

test('Mataza is unaffected by the opposing controller team but can return to its owner team',()=>{
 const blocked=setup({sourceTeam:0}),blockedUid=placeMonster(blocked.duel,1,1,TARGET_A);
 overrides.set(TARGET_A,'Mataza the Zapper');
 try{
  const noChange=applyRemoveBrainwashing(blocked.duel,blocked.sourceUid,lookup,{cardId:TRAP_FIXTURE});
  assert.ok(noChange.result.blockedUids.includes(blockedUid));
  assert.ok(monsterOn(noChange.duel,1,blockedUid));
  const friendly=setup({sourceTeam:1}),friendlyUid=placeMonster(friendly.duel,0,1,TARGET_A);
  const returned=applyRemoveBrainwashing(friendly.duel,friendly.sourceUid,lookup,{cardId:TRAP_FIXTURE});
  assert.ok(returned.result.returnedUids.includes(friendlyUid));
  assert.ok(monsterOn(returned.duel,0,friendlyUid));
 }finally{overrides.delete(TARGET_A);}
});

test('a face-down or unresolved Trap is inert',()=>{
 for(const options of [{faceUp:false,resolved:true},{faceUp:true,resolved:false}]){
  const f=setup({sourceTeam:1,...options}),uid=placeMonster(f.duel,0,1,TARGET_A);
  assert.deepEqual(removeBrainwashingActions(f.duel,f.sourceUid,lookup,{cardId:TRAP_FIXTURE}),[]);
  assert.equal(apply(f).result.active,false);
  assert.ok(monsterOn(f.duel,1,uid));
 }
});

test('Jinzo negates the Continuous Trap without changing inventory',()=>{
 const f=setup({sourceTeam:1}),uid=placeMonster(f.duel,0,0,JINZO_ID);
 const target=placeMonster(f.duel,0,1,TARGET_A);
 const before=inventory(f.duel);
 assert.ok(monsterOn(f.duel,0,uid));
 const result=apply(f);
 assert.equal(result.result.active,false);
 assert.ok(monsterOn(result.duel,1,target));
 assert.deepEqual(inventory(result.duel),before);
});

test('overflow asks the regaining team to choose a monster and does not partially mutate',()=>{
 const f=setup({sourceTeam:1});
 const evictA=placeMonster(f.duel,0,0,TARGET_A);
 placeMonster(f.duel,2,0,TARGET_B);
 placeMonster(f.duel,0,0,TARGET_C);
 const incoming=placeMonster(f.duel,0,1,TARGET_A);
 const before=structuredClone(f.duel);
 const pending=apply(f);
 assert.deepEqual(pending.result.pendingChoice,{
  returningUid:incoming,choosingTeam:0,choices:[evictA,...f.duel.core.players[0].monsters.slice(1).map(m=>m.uid)],
  stateFingerprint:removeBrainwashingStateFingerprint(f.duel)
 });
 assert.deepEqual(pending.duel,before);
});

test('overflow destroys the selected card to its physical owner Graveyard, then returns the incoming monster',()=>{
 const f=setup({sourceTeam:1});
 const evictA=placeMonster(f.duel,0,0,TARGET_A);
 placeMonster(f.duel,2,0,TARGET_B);
 placeMonster(f.duel,0,0,TARGET_C);
 const incoming=placeMonster(f.duel,0,1,TARGET_A);
 const before=inventory(f.duel);
 const result=apply(f,{[incoming]:evictA});
 assert.deepEqual(result.result.destroyedUids,[evictA]);
 assert.deepEqual(result.result.returnedUids,[incoming]);
 assert.ok(graveHas(result.duel,0,evictA));
 assert.ok(monsterOn(result.duel,0,incoming));
 assert.equal(result.duel.core.players[0].monsters.length,3);
 assert.deepEqual(inventory(result.duel),before);
});

test('overflow sends an evicted stolen monster to its physical owner Graveyard',()=>{
 const f=setup({sourceTeam:1});
 const ownA=placeMonster(f.duel,0,0,TARGET_A);
 const ownB=placeMonster(f.duel,2,0,TARGET_B);
 const mataza=placeMonster(f.duel,1,0,TARGET_C);
 overrides.set(TARGET_C,'Mataza the Zapper');
 const incoming=placeMonster(f.duel,0,1,TARGET_A);
 try{
  const result=apply(f,{[incoming]:mataza});
  assert.ok(result.result.blockedUids.includes(mataza));
  assert.ok(graveHas(result.duel,1,mataza));
  assert.ok(!monsterOn(result.duel,0,mataza));
  assert.ok(monsterOn(result.duel,0,incoming));
  assert.ok(monsterOn(result.duel,0,ownA));
  assert.ok(monsterOn(result.duel,0,ownB));
 }finally{overrides.delete(TARGET_C);}
});

test('overflow destroys an evicted token through its owner ledger and never creates a Graveyard token',()=>{
 const f=setup({sourceTeam:1});
 const token=createTokenGroup(f.duel.core,0,1)[0];
 const first=placeMonster(f.duel,0,0,TARGET_A);
 placeMonster(f.duel,2,0,TARGET_B);
 const incoming=placeMonster(f.duel,0,1,TARGET_C);
 const before=inventory(f.duel);
 const result=apply(f,{[incoming]:token.uid});
 const entry=result.duel.core.tokenLedger.entries.find(item=>item.uid===token.uid);
 assert.equal(entry.status,'removed');
 assert.equal(entry.cause,'destroy');
 assert.ok(!result.duel.core.players.some(p=>p.grave.some(card=>card.uid===token.uid)));
 assert.ok(monsterOn(result.duel,0,first));
 assert.ok(monsterOn(result.duel,0,incoming));
 assert.deepEqual(inventory(result.duel),before);
});

test('a returning token follows the token ledger physical owner and remains a field token',()=>{
 const f=setup({sourceTeam:0});
 const token=createTokenGroup(f.duel.core,1,1)[0];
 const index=f.duel.core.players[1].monsters.findIndex(monster=>monster.uid===token.uid);
 const [moved]=f.duel.core.players[1].monsters.splice(index,1);
 f.duel.core.players[0].monsters.push(moved);
 synchronizeCardLifetimes(f.duel.core);
 const result=apply(f);
 assert.ok(monsterOn(result.duel,1,token.uid));
 assert.equal(result.duel.core.tokenLedger.entries.find(item=>item.uid===token.uid).status,'active');
});

test('multiple overflow choices are resolved sequentially against the updated shared field',()=>{
 const f=setup({sourceTeam:1});
 const evictA=placeMonster(f.duel,0,0,TARGET_A);
 const evictB=placeMonster(f.duel,2,0,TARGET_B);
 placeMonster(f.duel,0,0,TARGET_C);
 const incomingA=placeMonster(f.duel,0,1,TARGET_A);
 const incomingB=placeMonster(f.duel,2,1,TARGET_B);
 const result=apply(f,{[incomingA]:evictA,[incomingB]:evictB});
 assert.deepEqual(result.result.destroyedUids,[evictA,evictB]);
 assert.deepEqual(result.result.returnedUids,[incomingA,incomingB]);
 assert.ok(monsterOn(result.duel,0,incomingA));
 assert.ok(monsterOn(result.duel,0,incomingB));
});

test('stale and unrelated overflow choices are rejected',()=>{
 const f=setup({sourceTeam:1});
 const incoming=placeMonster(f.duel,0,1,TARGET_A);
 placeMonster(f.duel,0,0,TARGET_A);
 placeMonster(f.duel,2,0,TARGET_B);
 placeMonster(f.duel,0,0,TARGET_C);
 assert.throws(()=>apply(f,{[incoming]:'m0:not-on-field'}),/overflow/);
 const roomy=setup({sourceTeam:1}),target=placeMonster(roomy.duel,0,1,TARGET_A);
 assert.throws(()=>apply(roomy,{[target]:'m0:not-on-field'}),/sem evento/);
});

test('overflow choice is rejected after any state change since the prompt',()=>{
 const f=setup({sourceTeam:1});
 const evict=placeMonster(f.duel,0,0,TARGET_A);
 placeMonster(f.duel,2,0,TARGET_B);
 placeMonster(f.duel,0,0,TARGET_C);
 const incoming=placeMonster(f.duel,0,1,TARGET_A);
 const pending=apply(f);
 const fingerprint=pending.result.pendingChoice.stateFingerprint;
 f.duel.core.turn++;
 assert.throws(()=>applyRemoveBrainwashing(f.duel,f.sourceUid,lookup,{
  cardId:TRAP_FIXTURE,overflowChoices:{[incoming]:evict},expectedStateFingerprint:fingerprint
 }),/Estado mudou/);
});

test('an evicted monster also sends its attached Equip cards to their physical owners Graveyard',()=>{
 const f=setup({sourceTeam:1});
 const evict=placeMonster(f.duel,0,0,TARGET_A);
 placeMonster(f.duel,2,0,TARGET_B);
 placeMonster(f.duel,0,0,TARGET_C);
 const incoming=placeMonster(f.duel,0,1,TARGET_A);
 const equip=placeBackrow(f.duel,1,1,SPELL_FIXTURE,evict);
 const result=apply(f,{[incoming]:evict});
 assert.ok(graveHas(result.duel,1,equip));
 assert.ok(graveHas(result.duel,0,evict));
 assert.ok(monsterOn(result.duel,0,incoming));
});

test('the adapter never enforces the hand limit before End Phase',()=>{
 const f=setup({sourceTeam:1}),seat=f.duel.active[0];
 const hand=privateZone(f.duel,seat,'hand'),deck=privateZone(f.duel,seat,'deck');
 while(hand.length<7)hand.push(deck.shift());
 const handBefore=hand.length;
 placeMonster(f.duel,2,1,TARGET_A);
 const result=apply(f);
 assert.equal(privateZone(result.duel,seat,'hand').length,handBefore);
 assertRemoveBrainwashingRules(result.duel);
});

test('applying the same continuous state twice is idempotent',()=>{
 const f=setup(),uid=placeMonster(f.duel,0,1,TARGET_A);
 const first=apply(f);
 const second=applyRemoveBrainwashing(first.duel,f.sourceUid,lookup,{cardId:TRAP_FIXTURE});
 assert.ok(first.result.returnedUids.includes(uid));
 assert.equal(second.result.applied,false);
 assert.deepEqual(second.result.returnedUids,[]);
});

test('the Field Zone remains separate and shared zone caps are never exceeded',()=>{
 const f=setup();
 for(let i=0;i<3;i++)placeMonster(f.duel,0,1,[TARGET_A,TARGET_B,TARGET_C][i]);
 const result=apply(f);
 for(const player of result.duel.core.players){
  assert.ok(player.monsters.length<=3);
  assert.ok(player.backrow.length<=3);
 }
 assertRemoveBrainwashingRules(result.duel);
});
