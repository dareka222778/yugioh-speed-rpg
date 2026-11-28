'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getPlayableCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {
  COBRAMAN_SAKUZY_ID,planCobramanSakuzyFlipFaceUp,resolveCobramanSakuzyFlipFaceUp,
  planCobramanSakuzySelfSet,resolveCobramanSakuzySelfSet
}=require('../dist/cobramanSakuzyTagAdapter');

function unique(kind,count){
  const seen=new Set();
  return enabledCardIds.filter(id=>{
    const card=engineCard(id);
    if(!card||card.kind!==kind||card.fusion)return false;
    if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
    const name=card.englishName||card.name;
    if(seen.has(name))return false;
    seen.add(name);return true;
  }).slice(0,count);
}
const monsterIds=unique('monster',8),spellIds=unique('spell',6),trapIds=unique('trap',6);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);assert.equal(fusionIds.length,5);
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const lookup=id=>id===COBRAMAN_SAKUZY_ID?{kind:'monster',monsterType:'effect'}:undefined;

function setup(first=0){
  const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
  return createTagDuel(players,{classic:true,first,seed:'m710-cobraman-private-reveal'});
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
function putMonster(duel,controllerTeam=0,ownerSeat=duel.active[controllerTeam],physicalCardId=monsterIds[0]){
  const card=take(duel,ownerSeat,physicalCardId);
  const monster={...card,id:COBRAMAN_SAKUZY_ID,position:'atk',faceUp:true,
    entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:controllerTeam};
  duel.core.players[controllerTeam].monsters.push(monster);
  synchronizeCardLifetimes(duel.core);
  return monster;
}
function putBackrow(duel,controllerTeam,ownerSeat,id,faceUp=false){
  const card=take(duel,ownerSeat,id);
  const backrow={...card,setTurn:duel.core.turn,faceUp};
  duel.core.players[controllerTeam].backrow.push(backrow);
  return backrow;
}
function putField(duel,controllerTeam,ownerSeat,id,faceUp=false){
  const card=take(duel,ownerSeat,id);
  const field={...card,setTurn:duel.core.turn,faceUp,resolved:false};
  duel.core.players[controllerTeam].field=field;
  return field;
}
function event(duel,source,cause='flip-summon',overrides={}){
  return {kind:'flip-face-up',sourceUid:source.uid,turn:duel.core.turn,
    previousFaceUp:false,faceUp:true,cause,...overrides};
}
function inventory(duel){
  const cards=tagInventory(duel);
  return cards.map(card=>card.uid+'='+card.id).sort();
}
function hands(duel){
  const out={};
  for(let seat=0;seat<4;seat++)out[seat]=holder(duel,seat).hand.map(card=>card.uid);
  return out;
}
function decks(duel){
  const out={};
  for(let seat=0;seat<4;seat++)out[seat]=holder(duel,seat).deck.map(card=>card.uid);
  return out;
}

test('Cobraman Sakuzy identity is source-backed but remains unadmitted and uncertified',()=>{
  assert.equal(COBRAMAN_SAKUZY_ID,'75109441');
  assert.equal(enabledCardIds.includes(COBRAMAN_SAKUZY_ID),false);
  assert.equal(getPlayableCard(COBRAMAN_SAKUZY_ID),undefined);
});
test('face-up trigger accepts Flip Summon, battle flip and effect flip',()=>{
  for(const cause of ['flip-summon','battle','effect']){
    const duel=setup(),source=putMonster(duel);
    const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source,cause),source.uid,lookup);
    assert.equal(plan.cause,cause);
    assert.equal(plan.targeting,false);
  }
});
test('face-up trigger requires a genuine down-to-up transition in the current turn',()=>{
  const duel=setup(),source=putMonster(duel);
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source,'flip-summon',{previousFaceUp:true}),source.uid,lookup),/transição real/);
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source,'flip-summon',{faceUp:false}),source.uid,lookup),/transição real/);
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source,'normal-summon'),source.uid,lookup),/transição real/);
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source,'effect',{turn:duel.core.turn+1}),source.uid,lookup),/transição real/);
});
test('the plan contains no targets and the reveal is limited to the opposing team',()=>{
  const duel=setup(),source=putMonster(duel);
  const ownSet=putBackrow(duel,0,0,spellIds[2],false);
  const enemySet=putBackrow(duel,1,1,spellIds[0],false);
  const enemyTrap=putBackrow(duel,1,1,trapIds[0],false);
  const enemyFaceUp=putBackrow(duel,1,1,spellIds[1],true);
  const enemyField=putField(duel,1,1,spellIds[3],false);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  assert.equal(Object.hasOwn(plan,'targets'),false);
  assert.equal(Object.hasOwn(plan,'cards'),false);
  const before=JSON.stringify(duel),beforeInventory=inventory(duel);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.equal(result.status,'resolved');
  assert.equal(result.privateReveal.visibility,'private-controller-seat');
  assert.equal(result.privateReveal.recipientSeat,duel.active[0]);
  assert.equal(result.privateReveal.controllerTeam,0);
  assert.deepEqual(result.privateReveal.cards.map(card=>card.uid).sort(),[enemySet.uid,enemyTrap.uid,enemyField.uid].sort());
  assert.equal(result.privateReveal.cards.some(card=>card.uid===ownSet.uid),false);
  assert.equal(result.privateReveal.cards.some(card=>card.uid===enemyFaceUp.uid),false);
  assert.deepEqual(JSON.stringify(result.state),before);
  assert.deepEqual(inventory(result.state),beforeInventory);
});
test('the effect reads current Set cards at resolution instead of storing an activation-time target list',()=>{
  const duel=setup(),source=putMonster(duel);
  const first=putBackrow(duel,1,1,spellIds[0],false);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  const later=putBackrow(duel,1,1,trapIds[0],false);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.deepEqual(result.privateReveal.cards.map(card=>card.uid).sort(),[first.uid,later.uid].sort());
});
test('a triggered reveal resolves even if Cobraman Sakuzy leaves the field',()=>{
  const duel=setup(),source=putMonster(duel);
  const set=putBackrow(duel,1,1,trapIds[0],false);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  duel.core.players[0].monsters=duel.core.players[0].monsters.filter(monster=>monster.uid!==source.uid);
  synchronizeCardLifetimes(duel.core);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.deepEqual(result.privateReveal.cards.map(card=>card.uid),[set.uid]);
});
test('effect negation prevents the private reveal without changing state',()=>{
  const duel=setup(),source=putMonster(duel);
  putBackrow(duel,1,1,spellIds[0],false);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  const before=JSON.stringify(duel),beforeInventory=inventory(duel);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan,true);
  assert.equal(result.status,'negated');
  assert.deepEqual(result.privateReveal.cards,[]);
  assert.equal(result.privateReveal.recipientSeat,duel.active[0]);
  assert.deepEqual(JSON.stringify(result.state),before);
  assert.deepEqual(inventory(result.state),beforeInventory);
});
test('the trigger can resolve on the opponent turn and is delivered to the controller team active seat',()=>{
  const duel=setup(1),source=putMonster(duel,0,0);
  const set=putBackrow(duel,1,1,trapIds[0],false);
  assert.equal(duel.core.current,1);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source,'battle'),source.uid,lookup);
  assert.equal(plan.controllerTeam,0);
  assert.equal(plan.activeSeat,duel.active[0]);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.equal(result.privateReveal.recipientSeat,duel.active[0]);
  assert.deepEqual(result.privateReveal.cards.map(card=>card.uid),[set.uid]);
});
test('a stolen Cobraman follows its current controller, not its physical owner, for reveal privacy',()=>{
  const duel=setup(0),source=putMonster(duel,1,0);
  const set=putBackrow(duel,0,0,spellIds[0],false);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source,'effect'),source.uid,lookup);
  assert.equal(plan.sourceOwnerSeat,0);
  assert.equal(plan.controllerTeam,1);
  assert.equal(plan.activeSeat,duel.active[1]);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.equal(result.privateReveal.recipientSeat,duel.active[1]);
  assert.deepEqual(result.privateReveal.cards.map(card=>card.uid),[set.uid]);
});
test('no opposing Set cards resolves to an empty private result',()=>{
  const duel=setup(),source=putMonster(duel);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.deepEqual(result.privateReveal.cards,[]);
});
test('face-up backrow and the opponent hand or Deck are never returned as reveal data',()=>{
  const duel=setup(),source=putMonster(duel);
  const faceUp=putBackrow(duel,1,1,spellIds[0],true);
  const ownHidden=putBackrow(duel,0,0,trapIds[0],false);
  const beforeHands=hands(duel),beforeDecks=decks(duel);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.equal(result.privateReveal.cards.some(card=>card.uid===faceUp.uid),false);
  assert.equal(result.privateReveal.cards.some(card=>card.uid===ownHidden.uid),false);
  assert.deepEqual(hands(result.state),beforeHands);
  assert.deepEqual(decks(result.state),beforeDecks);
});
test('duplicate physical UIDs fail closed before revealing',()=>{
  const duel=setup(),source=putMonster(duel);
  const set=putBackrow(duel,1,1,spellIds[0],false);
  duel.core.players[1].backrow.push({...set});
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup),/Inventário físico/);
});
test('malformed physical owner on an opposing Set card fails closed',()=>{
  const duel=setup(),source=putMonster(duel);
  const set=putBackrow(duel,1,1,spellIds[0],false);
  set.uid='unknown-owner:1';
  assert.throws(()=>resolveCobramanSakuzyFlipFaceUp(duel,planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup)),/UID sem proprietário/);
});
test('a fourth Spell/Trap Zone is rejected and Field Zone remains separate',()=>{
  const duel=setup(),source=putMonster(duel);
  for(let i=0;i<4;i++)duel.core.players[1].backrow.push({uid:'m1:overflow-'+i,id:spellIds[i],setTurn:1,faceUp:false});
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup),/zonas inválido/);
});
test('a fourth Monster Zone is rejected',()=>{
  const duel=setup(),source=putMonster(duel);
  for(let i=0;i<4;i++)duel.core.players[0].monsters.push({uid:'m0:overflow-'+i,id:monsterIds[i],position:'atk',faceUp:true,entered:1,changed:1,attacked:0,atkBoost:0,defBoost:0});
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup),/zonas inválido/);
});
test('a source with the wrong identity or a non-unique source UID is rejected',()=>{
  const duel=setup(),source=putMonster(duel);
  const wrong=structuredClone(duel);
  wrong.core.players[0].monsters[0].id=monsterIds[1];
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(wrong,event(wrong,wrong.core.players[0].monsters[0]),source.uid,lookup),/não é Cobraman/);
  duel.core.players[1].monsters.push({...source});
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup),/única Zona/);
});
test('the source must be face-up and have a valid physical owner UID',()=>{
  const duel=setup(),source=putMonster(duel);
  source.faceUp=false;
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup),/face-up/);
  source.faceUp=true;source.uid='invalid-source';
  assert.throws(()=>planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup),/UID sem proprietário/);
});
test('self-set uses the reusable Main Phase once-per-turn marker and survives JSON persistence',()=>{
  const duel=setup(),source=putMonster(duel);
  const plan=planCobramanSakuzySelfSet(duel,source.uid,lookup);
  const result=resolveCobramanSakuzySelfSet(duel,plan);
  assert.equal(result.status,'set-face-down');
  assert.equal(result.state.core.players[0].monsters[0].faceUp,false);
  const restored=JSON.parse(JSON.stringify(result.state));
  assert.throws(()=>planCobramanSakuzySelfSet(restored,source.uid,lookup),/já consumiu|já usou/);
  restored.core.turn++;
  restored.core.players[0].monsters[0].faceUp=true;
  restored.core.players[0].monsters[0].position='atk';
  assert.doesNotThrow(()=>planCobramanSakuzySelfSet(restored,source.uid,lookup));
});
test('a negated self-set still consumes the once-per-turn activation',()=>{
  const duel=setup(),source=putMonster(duel);
  const plan=planCobramanSakuzySelfSet(duel,source.uid,lookup);
  const result=resolveCobramanSakuzySelfSet(duel,plan,true);
  assert.equal(result.status,'negated');
  assert.equal(result.state.core.players[0].monsters[0].faceUp,true);
  assert.throws(()=>planCobramanSakuzySelfSet(result.state,source.uid,lookup),/já consumiu|já usou/);
});
test('two Cobraman copies have independent UID/epoch self-set markers',()=>{
  const duel=setup(),first=putMonster(duel,0,0,monsterIds[0]),second=putMonster(duel,0,0,monsterIds[1]);
  const firstPlan=planCobramanSakuzySelfSet(duel,first.uid,lookup);
  const afterFirst=resolveCobramanSakuzySelfSet(duel,firstPlan);
  assert.doesNotThrow(()=>planCobramanSakuzySelfSet(afterFirst.state,second.uid,lookup));
});
test('self-set is rejected outside the controller Main Phase and for a face-down source',()=>{
  const duel=setup(),source=putMonster(duel);
  duel.core.phase='battle';
  assert.throws(()=>planCobramanSakuzySelfSet(duel,source.uid,lookup),/Fase Principal/);
  duel.core.phase='main';source.faceUp=false;
  assert.throws(()=>planCobramanSakuzySelfSet(duel,source.uid,lookup),/face para cima/);
  const opponentTurn=setup(1),opponentSource=putMonster(opponentTurn,0,0);
  assert.throws(()=>planCobramanSakuzySelfSet(opponentTurn,opponentSource.uid,lookup),/Fase Principal/);
});
test('a seven-card hand is not trimmed by the reveal; End Phase owns the hand-limit check',()=>{
  const duel=setup(),source=putMonster(duel);
  const held=holder(duel,0);
  held.hand.push(held.deck.shift());
  held.hand.push(held.deck.shift());
  held.hand.push(held.deck.shift());
  assert.equal(held.hand.length,7);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.equal(holder(result.state,0).hand.length,7);
});
test('reveal preserves the 20-30 Deck, Extra Deck 5, 3+3 zones and separate Field Zone',()=>{
  const duel=setup(),source=putMonster(duel);
  putBackrow(duel,1,1,spellIds[0],false);
  putField(duel,1,1,spellIds[1],false);
  const before=inventory(duel);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.deepEqual(inventory(result.state),before);
  for(const player of result.state.core.players){
    assert.ok(player.monsters.length<=3);
    assert.ok(player.backrow.length<=3);
    assert.ok((player.extra||[]).length<=5);
    assert.ok((player.deck.length+player.hand.length+player.monsters.length+player.backrow.length+player.grave.length+(player.extra||[]).length)<=30);
  }
  assert.ok(result.state.core.players[1].field);
  assert.equal(result.state.core.players[1].backrow.length,1);
});
test('reveal never grants inventory or changes private hands, Decks or Extra Decks',()=>{
  const duel=setup(),source=putMonster(duel);
  putBackrow(duel,1,1,trapIds[0],false);
  const beforeInventory=inventory(duel),beforeHands=hands(duel),beforeDecks=decks(duel);
  const beforeExtra=duel.core.players.map(player=>player.extra.map(card=>card.uid));
  const result=resolveCobramanSakuzyFlipFaceUp(duel,planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup));
  assert.deepEqual(inventory(result.state),beforeInventory);
  assert.deepEqual(hands(result.state),beforeHands);
  assert.deepEqual(decks(result.state),beforeDecks);
  assert.deepEqual(result.state.core.players.map(player=>player.extra.map(card=>card.uid)),beforeExtra);
});

test('the original controller keeps a pending trigger after control changes before resolution',()=>{
  const duel=setup(0),source=putMonster(duel,0,0);
  const set=putBackrow(duel,1,1,trapIds[0],false);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  duel.core.players[0].monsters=duel.core.players[0].monsters.filter(monster=>monster.uid!==source.uid);
  duel.core.players[1].monsters.push(source);
  synchronizeCardLifetimes(duel.core);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.equal(result.privateReveal.controllerTeam,0);
  assert.equal(result.privateReveal.recipientSeat,duel.active[0]);
  assert.deepEqual(result.privateReveal.cards.map(card=>card.uid),[set.uid]);
});
test('a reveal plan is rejected after its turn has advanced',()=>{
  const duel=setup(),source=putMonster(duel);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  duel.core.turn++;
  assert.throws(()=>resolveCobramanSakuzyFlipFaceUp(duel,plan),/obsoleto ou inválido/);
});
test('a face-up Field Spell is not included among Set cards',()=>{
  const duel=setup(),source=putMonster(duel);
  const field=putField(duel,1,1,spellIds[0],true);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,
    planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup));
  assert.equal(result.privateReveal.cards.some(card=>card.uid===field.uid),false);
});
test('a malformed physical owner in the Field Zone fails closed',()=>{
  const duel=setup(),source=putMonster(duel);
  const field=putField(duel,1,1,spellIds[0],false);
  field.uid='not-a-physical-owner';
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  assert.throws(()=>resolveCobramanSakuzyFlipFaceUp(duel,plan),/UID sem proprietário/);
});
test('the reveal is routed to the active physical teammate, not the inactive partner',()=>{
  const duel=setup(2),source=putMonster(duel,0,0);
  const set=putBackrow(duel,1,1,trapIds[0],false);
  assert.equal(duel.active[0],2);
  const plan=planCobramanSakuzyFlipFaceUp(duel,event(duel,source),source.uid,lookup);
  const result=resolveCobramanSakuzyFlipFaceUp(duel,plan);
  assert.equal(result.privateReveal.recipientSeat,2);
  assert.notEqual(result.privateReveal.recipientSeat,0);
  assert.deepEqual(result.privateReveal.cards.map(card=>card.uid),[set.uid]);
});
