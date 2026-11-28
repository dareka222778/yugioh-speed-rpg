'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const {getDuelCard,getPlayableCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {
 JOWLS_OF_DARK_DEMISE_ID,SHADOW_TAMER_ID,defaultFlipControlLookup,
 assertFlipControlRules,assertPhysicalExtraDeckCounts,createFlipControlTheftAdapter
}=require('../dist/flipControlTheftTagAdapter');

const FIEND_TARGET_ID='26202165'; // Sangan: certified Fiend fixture
const normalDeck=[...new Set([...tag.tagNormalCardIds.slice(0,19),FIEND_TARGET_ID])].slice(0,20);
assert.equal(normalDeck.length,20);
const SOURCE_JOWLS_FIXTURE=normalDeck[0];
const SOURCE_SHADOW_FIXTURE=normalDeck[1];
const NONFIEND_TARGET_FIXTURE=normalDeck[2];
const OTHER_TARGET_FIXTURE=normalDeck[3];
const lookup=id=>{
 if(id===SOURCE_JOWLS_FIXTURE)return {kind:'monster',effect:'jowls',race:'Fiend'};
 if(id===SOURCE_SHADOW_FIXTURE)return {kind:'monster',effect:'shadow-tamer',race:'Fiend'};
 if(id===NONFIEND_TARGET_FIXTURE)return {kind:'monster',race:'Warrior'};
 const card=getDuelCard(id);
 return card?{kind:card.kind,race:card.race}:undefined;
};
const adapter=createFlipControlTheftAdapter(lookup);
function makeDuel(first=0){
 const players=[0,1,2,3].map(seat=>({
  id:'m705-seat-'+seat,name:'M705 Seat '+seat,cards:[...normalDeck],extra:[]
 }));
 const duel=tag.createTagDuel(players,{seed:'m705-flip-control-'+first,first,classic:true});
 duel.core.turn=3;duel.core.phase='main';duel.core.resume='main';
 duel.core.pending={kind:'none'};duel.core.chain=[];duel.core.priority=first%2;
 duel.core.passes=0;duel.core.damageStep=false;duel.core.turnEnding=false;
 duel.core.pendingNegated=false;duel.core.handFlow=undefined;duel.core.choice=undefined;
 assertFlipControlRules(duel);
 return duel;
}
function privateZone(duel,seat,zone){
 const team=seat%2;
 return duel.active[team]===seat
  ?duel.core.players[team][zone]
  :duel.reserves[String(seat)][zone];
}
function partnerSeat(seat){return (seat+2)%4;}
function placeMonster(duel,ownerSeat,controllerTeam,id,faceUp=true){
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
function findMonster(duel,team,uid){
 return duel.core.players[team].monsters.find(monster=>monster.uid===uid);
}
function makeFlip({effect='jowls',first=0,sourceOwnerSeat,targetOwnerSeat,targetFaceUp=true,targetId=FIEND_TARGET_ID}={}){
 const duel=makeDuel(first),controllerTeam=duel.core.current,targetTeam=1-controllerTeam;
 const activeSeat=duel.active[controllerTeam];
 const sourceOwner=sourceOwnerSeat??activeSeat,targetOwner=targetOwnerSeat??duel.active[targetTeam];
 const sourceUid=placeMonster(duel,sourceOwner,controllerTeam,
  effect==='jowls'?SOURCE_JOWLS_FIXTURE:SOURCE_SHADOW_FIXTURE,false);
 const targetUid=placeMonster(duel,targetOwner,targetTeam,targetId,targetFaceUp);
 const source=findMonster(duel,controllerTeam,sourceUid);
 source.faceUp=true;source.position='atk';source.lastSummonedTurn=duel.core.turn;source.changed=duel.core.turn;
 duel.core.phase='response';
 duel.core.pending={kind:'flip',actor:controllerTeam,card:sourceUid,id:source.id,triggersQueued:true};
 duel.core.priority=controllerTeam;duel.core.passes=0;
 return {duel,effect,controllerTeam,targetTeam,activeSeat,sourceOwnerSeat:sourceOwner,
  targetOwnerSeat:targetOwner,sourceUid,targetUid};
}
function prepare(f,id='m705-flip'){
 const session=adapter.createSession(f.duel);
 const plan=adapter.prepareFlipSummonEffect(session,f.activeSeat,f.sourceUid,id);
 return {session,plan};
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function hands(duel){
 const values=[];
 for(const p of duel.core.players)for(const c of p.hand)values.push(c.uid);
 for(const p of Object.values(duel.reserves))for(const c of p.hand)values.push(c.uid);
 return values.sort();
}
function graveHas(duel,team,uid){return duel.core.players[team].grave.some(card=>card.uid===uid);}
function moveMonsterToHand(duel,uid,ownerSeat){
 for(const team of [0,1]){
  const index=duel.core.players[team].monsters.findIndex(card=>card.uid===uid);
  if(index>=0){
   const [card]=duel.core.players[team].monsters.splice(index,1);
   privateZone(duel,ownerSeat,'hand').push(card);
   synchronizeCardLifetimes(duel.core);
   return card;
  }
 }
 throw new Error('monster not found');
}
function addMonster(duel,ownerSeat,team,id=OTHER_TARGET_FIXTURE){
 return placeMonster(duel,ownerSeat,team,id,true);
}
function flipTarget(duel,team,uid,faceUp){
 const monster=findMonster(duel,team,uid);
 assert.ok(monster);
 monster.faceUp=faceUp;monster.position=faceUp?'atk':'def';
 synchronizeCardLifetimes(duel.core);
}

test('Jowls and Shadow Tamer remain unadmitted; default lookup identifies only their source effects',()=>{
 assert.equal(getPlayableCard(JOWLS_OF_DARK_DEMISE_ID),undefined);
 assert.equal(getPlayableCard(SHADOW_TAMER_ID),undefined);
 assert.equal(getDuelCard(JOWLS_OF_DARK_DEMISE_ID),undefined);
 assert.equal(getDuelCard(SHADOW_TAMER_ID),undefined);
 assert.equal(defaultFlipControlLookup(JOWLS_OF_DARK_DEMISE_ID).effect,'jowls');
 assert.equal(defaultFlipControlLookup(SHADOW_TAMER_ID).effect,'shadow-tamer');
 assert.equal(getDuelCard(FIEND_TARGET_ID).race,'Fiend');
 assertPhysicalExtraDeckCounts([0,1,2,3],5);
 assert.throws(()=>assertPhysicalExtraDeckCounts([0,1,6,3],5),/cinco/);
});

test('Jowls can target any opposing monster, including face-down, but never a teammate monster',()=>{
 const f=makeFlip({effect:'jowls',targetFaceUp:false});
 const {session,plan}=prepare(f);
 assert.deepEqual(plan.targetOptions.map(x=>x.uid),[f.targetUid]);
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
 const teammateUid=placeMonster(session.duel,partnerSeat(f.activeSeat),f.controllerTeam,OTHER_TARGET_FIXTURE,true);
 assert.ok(!plan.targetOptions.some(x=>x.uid===teammateUid));
});

test('Shadow Tamer offers only face-up Fiend monsters controlled by the opposing team',()=>{
 const f=makeFlip({effect:'shadow-tamer',targetId:FIEND_TARGET_ID});
 const nonFiend=placeMonster(f.duel,f.duel.active[f.targetTeam],f.targetTeam,NONFIEND_TARGET_FIXTURE,true);
 const faceDownFiend=placeMonster(f.duel,partnerSeat(f.targetOwnerSeat),f.targetTeam,FIEND_TARGET_ID,false);
 const {plan}=prepare(f);
 assert.deepEqual(plan.targetOptions.map(x=>x.uid),[f.targetUid]);
 assert.ok(!plan.targetOptions.some(x=>x.uid===nonFiend||x.uid===faceDownFiend));
});

test('Shadow Tamer has no legal activation when the opposing field has no face-up Fiend',()=>{
 const f=makeFlip({effect:'shadow-tamer',targetId:NONFIEND_TARGET_FIXTURE});
 const session=adapter.createSession(f.duel);
 assert.throws(()=>adapter.prepareFlipSummonEffect(session,f.activeSeat,f.sourceUid,'m705-no-fiend'),/Não existe monstro adversário/);
});

test('a Flip trigger requires the active physical seat, the exact source and the queued response window',()=>{
 const f=makeFlip(),session=adapter.createSession(f.duel);
 assert.throws(()=>adapter.prepareFlipSummonEffect(session,partnerSeat(f.activeSeat),f.sourceUid,'m705-wrong-seat'),/participante ativo/);
 const wrongSource=placeMonster(session.duel,f.activeSeat,f.controllerTeam,OTHER_TARGET_FIXTURE,true);
 assert.throws(()=>adapter.prepareFlipSummonEffect(session,f.activeSeat,wrongSource,'m705-wrong-source'),/janela de gatilho/);
});

test('a Flip trigger rejects an unqueued, non-response, face-down or stale source',()=>{
 const f=makeFlip(),session=adapter.createSession(f.duel);
 session.duel.core.pending.triggersQueued=false;
 assert.throws(()=>adapter.prepareFlipSummonEffect(session,f.activeSeat,f.sourceUid,'m705-not-queued'),/janela de gatilho/);
 const g=makeFlip(),other=adapter.createSession(g.duel);
 other.duel.core.phase='main';
 assert.throws(()=>adapter.prepareFlipSummonEffect(other,g.activeSeat,g.sourceUid,'m705-wrong-phase'),/janela de gatilho/);
 const h=makeFlip(),stale=adapter.createSession(h.duel);
 const source=findMonster(stale.duel,h.controllerTeam,h.sourceUid);
 source.faceUp=false;
 assert.throws(()=>adapter.prepareFlipSummonEffect(stale,h.activeSeat,h.sourceUid,'m705-face-down'),/recém-Flip Summoned/);
});

test('a source with a duplicate activation ID cannot prepare the same trigger twice',()=>{
 const f=makeFlip(),session=adapter.createSession(f.duel);
 adapter.prepareFlipSummonEffect(session,f.activeSeat,f.sourceUid,'m705-duplicate');
 assert.throws(()=>adapter.prepareFlipSummonEffect(session,f.activeSeat,f.sourceUid,'m705-duplicate'),/duplicada/);
});

test('the adapter does not change control before Jowls resolves',()=>{
 const f=makeFlip({effect:'jowls'}),{session}=prepare(f);
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
 assert.ok(!findMonster(session.duel,f.controllerTeam,f.targetUid));
});

test('Jowls takes control on resolution, preserves owner/UID, and grants direct attack only to that target',()=>{
 const f=makeFlip({effect:'jowls'}),{session}=prepare(f),before=inventory(session.duel),beforeHands=hands(session.duel);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 const target=findMonster(session.duel,f.controllerTeam,f.targetUid);
 assert.equal(result.status,'controlled');
 assert.equal(result.directAttackGranted,true);
 assert.ok(target);
 assert.equal(target.owner,f.targetTeam);
 assert.deepEqual(inventory(session.duel),before);
 assert.deepEqual(hands(session.duel),beforeHands);
 assert.equal(adapter.jowlsDirectAttackAllowed(session,f.targetUid),true);
 assert.equal(adapter.jowlsDirectAttackAllowed(session,f.sourceUid),false);
 assert.equal(adapter.jowlsDirectAttackAllowed(session,f.targetUid,session.duel.core.turn+1),false);
});

test('Jowls can take a face-down monster but direct attack waits until it is face-up Attack Position',()=>{
 const f=makeFlip({effect:'jowls',targetFaceUp:false}),{session}=prepare(f);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.equal(result.status,'controlled');
 assert.equal(adapter.jowlsDirectAttackAllowed(session,f.targetUid),false);
 flipTarget(session.duel,f.controllerTeam,f.targetUid,true);
 assert.equal(adapter.jowlsDirectAttackAllowed(session,f.targetUid),true);
});

test('Shadow Tamer takes a face-up Fiend but grants no Jowls direct-attack permission',()=>{
 const f=makeFlip({effect:'shadow-tamer',targetId:FIEND_TARGET_ID}),{session}=prepare(f);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.equal(result.status,'controlled');
 assert.equal(result.directAttackGranted,false);
 assert.equal(adapter.jowlsDirectAttackAllowed(session,f.targetUid),false);
});

test('a negated FLIP effect leaves the target in place and grants no lease',()=>{
 const f=makeFlip(),{session}=prepare(f);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid,{effectNegated:true});
 assert.equal(result.status,'negated');
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
 assert.ok(!findMonster(session.duel,f.controllerTeam,f.targetUid));
 assert.equal(adapter.jowlsDirectAttackAllowed(session,f.targetUid),false);
});

test('resolution cannot retarget a monster that left and returned with the same UID',()=>{
 const f=makeFlip(),{session}=prepare(f);
 moveMonsterToHand(session.duel,f.targetUid,f.targetOwnerSeat);
 const hand=privateZone(session.duel,f.targetOwnerSeat,'hand');
 const index=hand.findIndex(card=>card.uid===f.targetUid);
 const [card]=hand.splice(index,1);
 session.duel.core.players[f.targetTeam].monsters.push({
  ...card,owner:f.targetOwnerSeat%2,position:'atk',faceUp:true,
  entered:session.duel.core.turn,changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0
 });
 synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.equal(result.status,'target-lost');
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
});

test('resolution never retargets a replacement copy with the same card ID',()=>{
 const f=makeFlip(),{session}=prepare(f);
 moveMonsterToHand(session.duel,f.targetUid,f.targetOwnerSeat);
 const replacement=addMonster(session.duel,f.targetOwnerSeat,f.targetTeam,FIEND_TARGET_ID);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.equal(result.status,'target-lost');
 assert.ok(findMonster(session.duel,f.targetTeam,replacement));
 assert.ok(!findMonster(session.duel,f.controllerTeam,replacement));
});

test('Shadow Tamer rechecks face-up Fiend eligibility at resolution',()=>{
 const f=makeFlip({effect:'shadow-tamer'}),{session}=prepare(f);
 flipTarget(session.duel,f.targetTeam,f.targetUid,false);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.equal(result.status,'target-lost');
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
});

test('a full controller Monster Zone prevents taking control without overflowing 3 zones',()=>{
 const f=makeFlip(),{session}=prepare(f);
 addMonster(session.duel,f.activeSeat,f.controllerTeam);
 addMonster(session.duel,f.activeSeat,f.controllerTeam);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.equal(result.status,'zone-full');
 assert.equal(session.duel.core.players[f.controllerTeam].monsters.length,3);
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
});

test('a successful control lease returns the monster to its original controller at End Phase',()=>{
 const f=makeFlip(),{session}=prepare(f);
 adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 const results=adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam);
 assert.deepEqual(results,[{activationId:'m705-flip',targetUid:f.targetUid,status:'returned'}]);
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
 assert.ok(!findMonster(session.duel,f.controllerTeam,f.targetUid));
 assert.equal(adapter.jowlsDirectAttackAllowed(session,f.targetUid),false);
});

test('End Phase release is idempotent and does not return a second time',()=>{
 const f=makeFlip(),{session}=prepare(f);
 adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam);
 assert.deepEqual(adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam),[]);
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
});

test('a full original Monster Zone sends the returning card to its physical owner Graveyard',()=>{
 const f=makeFlip(),{session}=prepare(f);
 adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 for(let i=0;i<3;i++)addMonster(session.duel,session.duel.active[f.targetTeam],f.targetTeam);
 const results=adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam);
 assert.equal(results[0].status,'sent-to-owner-grave');
 assert.ok(graveHas(session.duel,f.targetTeam,f.targetUid));
 assert.ok(!findMonster(session.duel,f.controllerTeam,f.targetUid));
});

test('End Phase does not return a monster that already left the field',()=>{
 const f=makeFlip(),{session}=prepare(f);
 adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 moveMonsterToHand(session.duel,f.targetUid,f.targetOwnerSeat);
 const results=adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam);
 assert.equal(results[0].status,'target-left');
 assert.ok(!findMonster(session.duel,f.targetTeam,f.targetUid));
 assert.equal(privateZone(session.duel,f.targetOwnerSeat,'hand').some(card=>card.uid===f.targetUid),true);
});

test('End Phase does not retarget a same-UID card that left and re-entered the field',()=>{
 const f=makeFlip(),{session}=prepare(f);
 adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 moveMonsterToHand(session.duel,f.targetUid,f.targetOwnerSeat);
 const hand=privateZone(session.duel,f.targetOwnerSeat,'hand');
 const index=hand.findIndex(card=>card.uid===f.targetUid);
 const [card]=hand.splice(index,1);
 session.duel.core.players[f.controllerTeam].monsters.push({
  ...card,owner:f.targetOwnerSeat%2,position:'atk',faceUp:true,
  entered:session.duel.core.turn,changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0
 });
 synchronizeCardLifetimes(session.duel.core);
 const results=adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam);
 assert.equal(results[0].status,'target-left');
 assert.ok(findMonster(session.duel,f.controllerTeam,f.targetUid));
});

test('End Phase does not move a monster that another effect already returned',()=>{
 const f=makeFlip(),{session}=prepare(f);
 adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 const [target]=session.duel.core.players[f.controllerTeam].monsters.splice(
  session.duel.core.players[f.controllerTeam].monsters.findIndex(m=>m.uid===f.targetUid),1
 );
 session.duel.core.players[f.targetTeam].monsters.push(target);
 synchronizeCardLifetimes(session.duel.core);
 const results=adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam);
 assert.equal(results[0].status,'already-returned');
 assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
});

test('End Phase rejects another team or turn and releases only matching leases',()=>{
 const f=makeFlip(),{session}=prepare(f);
 assert.throws(()=>adapter.releaseAtEndPhase(session,session.duel.core.turn,1-f.controllerTeam),/End Phase incompatível/);
 assert.throws(()=>adapter.releaseAtEndPhase(session,session.duel.core.turn+1,f.controllerTeam),/End Phase incompatível/);
 assert.equal(adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid).status,'controlled');
 assert.deepEqual(adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam).map(x=>x.status),['returned']);
});

test('a partner-owned source may trigger when the other teammate is the active physical seat',()=>{
 const active=0,partner=partnerSeat(active);
 const f=makeFlip({first:0,sourceOwnerSeat:partner});
 assert.notEqual(f.sourceOwnerSeat,f.activeSeat);
 const {session,plan}=prepare(f);
 assert.equal(plan.actorSeat,f.activeSeat);
 assert.equal(plan.sourceOwnerSeat,partner);
 const result=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.equal(result.status,'controlled');
 assert.equal(result.sourceOwnerSeat,partner);
});

test('all four opening-seat rotations preserve physical owner and control leases',()=>{
 for(const first of [0,1,2,3]){
  const f=makeFlip({first}),{session}=prepare(f,'m705-rotation-'+first);
  const result=adapter.resolveFlipSummonEffect(session,'m705-rotation-'+first,f.targetUid);
  assert.equal(result.status,'controlled');
  const target=findMonster(session.duel,f.controllerTeam,f.targetUid);
  assert.equal(target.owner,f.targetTeam);
  assert.deepEqual(adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam).map(x=>x.status),['returned']);
  assert.ok(findMonster(session.duel,f.targetTeam,f.targetUid));
 }
});

test('the adapter preserves hands above six until the actual End Phase hook',()=>{
 const f=makeFlip(),{session}=prepare(f);
 const hand=privateZone(session.duel,f.activeSeat,'hand'),deck=privateZone(session.duel,f.activeSeat,'deck');
 while(hand.length<7){const card=deck.shift();assert.ok(card);hand.push(card);}
 const before=hands(session.duel);
 adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.deepEqual(hands(session.duel),before);
});

test('the adapter preserves Deck 20–30, Extra 5 and 3+3 zones',()=>{
 const f=makeFlip(),{session}=prepare(f);
 const player=session.duel.core.players[f.controllerTeam];
 assert.ok(player.monsters.length<=3);
 assert.ok(player.backrow.length<=3);
 assertFlipControlRules(session.duel);
 assertPhysicalExtraDeckCounts([0,1,2,3],5);
 assert.throws(()=>assertPhysicalExtraDeckCounts([0,1,2,6],5),/cinco/);
});

test('Jowls resolution is idempotent for the same activation ID',()=>{
 const f=makeFlip(),{session}=prepare(f);
 const first=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 const second=adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 assert.deepEqual(second,first);
 assert.equal(session.duel.core.players[f.controllerTeam].monsters.filter(m=>m.uid===f.targetUid).length,1);
});

test('an unannounced target cannot be injected at resolution',()=>{
 const f=makeFlip(),{session}=prepare(f);
 const other=placeMonster(session.duel,session.duel.active[f.targetTeam],f.targetTeam,OTHER_TARGET_FIXTURE,true);
 assert.throws(()=>adapter.resolveFlipSummonEffect(session,'m705-flip',other),/alvo anunciado/);
});

test('the adapter conserves every physical card and never grants inventory',()=>{
 const f=makeFlip(),{session}=prepare(f),before=inventory(session.duel);
 adapter.resolveFlipSummonEffect(session,'m705-flip',f.targetUid);
 adapter.releaseAtEndPhase(session,session.duel.core.turn,f.controllerTeam);
 assert.deepEqual(inventory(session.duel),before);
 assertFlipControlRules(session.duel);
});
