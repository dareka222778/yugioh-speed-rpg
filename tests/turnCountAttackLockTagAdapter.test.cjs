const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,assertTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {cardCertifications}=require('../dist/cardCertifications');
const {releasedCardIds}=require('../dist/releasedCardIds');
const {
 SWORDS_OF_REVEALING_LIGHT_ID,NIGHTMARES_STEELCAGE_ID,
 assertTurnCountAttackLockRules,turnCountAttackLockDecision,swordsRevealTargets
}=require('../dist/turnCountAttackLockTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const FIELD_SPELL='22702055';
const spellFixtures=unique('spell',3).filter(id=>id!==FIELD_SPELL).slice(0,2);
const swordsFixture=spellFixtures[0],steelFixture=spellFixtures[1];
const monsterIds=unique('monster',15);
const fusionIds=enabledCardIds.filter(id=>engineCard(id)?.fusion).slice(0,5);
assert.ok(swordsFixture&&steelFixture&&swordsFixture!==steelFixture);
assert.equal(monsterIds.length,15);assert.equal(fusionIds.length,5);
const deck=[swordsFixture,swordsFixture,steelFixture,steelFixture,FIELD_SPELL,...monsterIds];
assert.equal(deck.length,20);

function setup(first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m759-attack-lock-'+first});
 assertTurnCountAttackLockRules(duel);return duel;
}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[seat];
}
function take(duel,seat,id){
 const source=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=source[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+id+' for seat '+seat);
}
function placeSource(duel,team=0,id=swordsFixture,activationTurn=duel.core.turn,faceUp=true,resolved=true){
 const seat=duel.active[team],card=take(duel,seat,id);
 const source={...card,setTurn:activationTurn,faceUp,resolved};
 duel.core.players[team].backrow.push(source);return source;
}
function placeMonster(duel,team=1,faceUp=true,id=monsterIds[0]){
 const seat=duel.active[team],card=take(duel,seat,id);
 const monster={...card,position:faceUp?'atk':'def',faceUp,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 duel.core.players[team].monsters.push(monster);return monster;
}
function removeSource(duel,team,source){
 const player=duel.core.players[team],index=player.backrow.findIndex(card=>card.uid===source.uid);
 if(index<0)throw new Error('Source not found for removal: '+source.uid);
 const [removed]=player.backrow.splice(index,1);player.grave.push(removed);
}
function advanceTurn(duel){
 const nextCursor=(duel.cursor+1)%4,team=nextCursor%2;
 if(duel.active[team]!==nextCursor){
  const outgoing=duel.active[team],player=duel.core.players[team];
  duel.reserves[outgoing]={deck:player.deck,hand:player.hand,extra:player.extra??[]};
  const incoming=duel.reserves[nextCursor];
  player.deck=incoming.deck;player.hand=incoming.hand;player.extra=incoming.extra;
  delete duel.reserves[nextCursor];duel.active[team]=nextCursor;
 }
 duel.cursor=nextCursor;duel.core.turn++;duel.core.current=team;duel.core.priority=team;
 duel.core.phase='main';duel.core.resume='main';duel.core.pending={kind:'none'};
 duel.core.chain=[];duel.core.passes=0;duel.core.damageStep=false;duel.core.turnEnding=false;
 duel.core.teamRotation.cursor=duel.cursor;duel.core.teamRotation.active=duel.active;duel.core.teamRotation.reserves=duel.reserves;
 assertTagDuel(duel);
}
function optionsFor(duel,_sources,extra={}){
 const allSources=duel.core.players.flatMap((player,team)=>player.backrow.filter(card=>card.id===swordsFixture||card.id===steelFixture).map(card=>({card,team})));
 const activationTurns=Object.fromEntries(allSources.map(({card})=>[card.uid,card.setTurn]));
 const activationTeams=Object.fromEntries(allSources.map(({card,team})=>[card.uid,team]));
 return {swordsCardId:swordsFixture,steelcageCardId:steelFixture,activationTurns,activationTeams,...extra};
}
function decide(duel,attackerTeam,sources,extra={}){
 return turnCountAttackLockDecision(duel,attackerTeam,optionsFor(duel,sources,extra));
}
function snapshotInventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}

test('baseline classic 2v2 keeps Deck 20–30, Extra 5, zones 3+3 and End Phase hand limit',()=>{
 const duel=setup();assertTurnCountAttackLockRules(duel);
 for(const seat of [0,1,2,3])assert.equal(holder(duel,seat).extra.length,5);
 assert.equal(duel.mode,'tag-classic');
});
test('both real passcodes remain unadmitted and grant no inventory or certificate',()=>{
 assert.equal(getDuelCard(SWORDS_OF_REVEALING_LIGHT_ID),undefined);
 assert.equal(getDuelCard(NIGHTMARES_STEELCAGE_ID),undefined);
 for(const id of [SWORDS_OF_REVEALING_LIGHT_ID,NIGHTMARES_STEELCAGE_ID]){
  assert.equal(enabledCardIds.includes(id),false);
  assert.equal(Object.hasOwn(cardCertifications,id),false);
  assert.equal(releasedCardIds.has(id),false);
 }
 const duel=setup(),before=snapshotInventory(duel);
 assert.equal(before.length,100);assert.deepEqual(snapshotInventory(duel),before);
});
test('Swords of Revealing Light blocks only the opponent team',()=>{
 const duel=setup(),source=placeSource(duel,0,swordsFixture,1);
 assert.equal(decide(duel,0,[source]).allowed,true);
 const opponent=decide(duel,1,[source]);
 assert.equal(opponent.allowed,false);assert.equal(opponent.reason,'swords-of-revealing-light');
});
test('Nightmare’s Steelcage blocks attacks by both teams',()=>{
 const duel=setup(),source=placeSource(duel,0,steelFixture,1);
 for(const team of [0,1]){
  const result=decide(duel,team,[source]);
  assert.equal(result.allowed,false);assert.equal(result.reason,'nightmares-steelcage');
 }
});
test('Swords flips every opponent monster when at least one is face-down',()=>{
 const duel=setup(),down=placeMonster(duel,1,false,monsterIds[0]),up=placeMonster(duel,1,true,monsterIds[1]);
 const targets=swordsRevealTargets(duel,0);
 assert.deepEqual(new Set(targets),new Set([down.uid,up.uid]));
 assert.ok(targets.every(uid=>typeof uid==='string'));
});
test('Swords does not request a reveal when all opponent monsters are already face-up',()=>{
 const duel=setup();placeMonster(duel,1,true,monsterIds[0]);placeMonster(duel,1,true,monsterIds[1]);
 assert.deepEqual(swordsRevealTargets(duel,0),[]);
});
test('Swords counts three opponent team turns, not three global or partner turns',()=>{
 const duel=setup(),source=placeSource(duel,0,swordsFixture,1);
 advanceTurn(duel); // opponent team, turn 2
 let result=decide(duel,1,[source]);assert.equal(result.allowed,false);
 assert.equal(result.sourceStates[0].opponentTurnsElapsed,1);assert.equal(result.sourceStates[0].remainingOpponentTurns,2);
 advanceTurn(duel); // same team as activator, partner seat, turn 3
 result=decide(duel,1,[source]);assert.equal(result.allowed,false);
 assert.equal(result.sourceStates[0].opponentTurnsElapsed,1);
 advanceTurn(duel); // opponent team, turn 4
 result=decide(duel,1,[source]);assert.equal(result.sourceStates[0].opponentTurnsElapsed,2);
 advanceTurn(duel); // activator team partner, turn 5
 result=decide(duel,1,[source]);assert.equal(result.sourceStates[0].opponentTurnsElapsed,2);
 advanceTurn(duel); // opponent third turn, turn 6
 result=decide(duel,1,[source]);assert.equal(result.allowed,false);
 assert.equal(result.sourceStates[0].expiresAtCurrentEndPhase,true);
 const end=decide(duel,1,[source],{atEndPhase:true});
 assert.equal(end.allowed,true);assert.deepEqual(end.expiredSourceUids,[source.uid]);
 advanceTurn(duel);
 const after=decide(duel,1,[source]);assert.equal(after.allowed,true);
 assert.deepEqual(after.expiredSourceUids,[source.uid]);
});
test('Nightmare’s Steelcage counts two opponent team turns and expires on the second End Phase',()=>{
 const duel=setup(),source=placeSource(duel,0,steelFixture,1);
 advanceTurn(duel); // opponent first turn
 assert.equal(decide(duel,0,[source]).allowed,false);
 advanceTurn(duel); // activator partner turn; does not consume opponent duration
 assert.equal(decide(duel,0,[source]).sourceStates[0].opponentTurnsElapsed,1);
 advanceTurn(duel); // opponent second turn
 const beforeEnd=decide(duel,1,[source]);assert.equal(beforeEnd.allowed,false);
 assert.equal(beforeEnd.sourceStates[0].expiresAtCurrentEndPhase,true);
 const end=decide(duel,1,[source],{atEndPhase:true});
 assert.equal(end.allowed,true);assert.deepEqual(end.expiredSourceUids,[source.uid]);
 advanceTurn(duel);assert.equal(decide(duel,0,[source]).allowed,true);
});
test('face-down or unresolved sources do not apply the lock',()=>{
 const duel=setup(),source=placeSource(duel,0,swordsFixture,1,false,false);
 assert.equal(decide(duel,1,[source]).allowed,true);
 source.faceUp=true;source.resolved=false;
 assert.equal(decide(duel,1,[source]).allowed,true);
});
test('removing the last active source releases its attack restriction',()=>{
 const duel=setup(),source=placeSource(duel,0,swordsFixture,1);
 assert.equal(decide(duel,1,[source]).allowed,false);
 removeSource(duel,0,source);
 assert.equal(decide(duel,1,[]).allowed,true);
});
test('two Swords copies remain effective after one source is removed',()=>{
 const duel=setup(),first=placeSource(duel,0,swordsFixture,1),second=placeSource(duel,0,swordsFixture,1);
 assert.equal(decide(duel,1,[first,second]).sourceUids.length,2);
 removeSource(duel,0,first);
 const result=decide(duel,1,[second]);assert.equal(result.allowed,false);assert.deepEqual(result.sourceUids,[second.uid]);
});
test('two Steelcage copies remain effective until both are gone',()=>{
 const duel=setup(),first=placeSource(duel,0,steelFixture,1),second=placeSource(duel,0,steelFixture,1);
 removeSource(duel,0,first);
 assert.equal(decide(duel,0,[second]).allowed,false);
 removeSource(duel,0,second);
 assert.equal(decide(duel,0,[]).allowed,true);
});
test('explicit host negation suppresses only the named source',()=>{
 const duel=setup(),first=placeSource(duel,0,swordsFixture,1),second=placeSource(duel,0,steelFixture,1);
 const result=decide(duel,1,[first,second],{negatedSourceUids:[second.uid]});
 assert.equal(result.allowed,false);assert.deepEqual(result.sourceUids,[first.uid]);
 const onlyNegated=decide(duel,1,[first,second],{negatedSourceUids:[first.uid,second.uid]});
 assert.equal(onlyNegated.allowed,true);
});
test('missing, invalid or future activation turns are rejected',()=>{
 const duel=setup(),source=placeSource(duel,0,swordsFixture,1);
 assert.throws(()=>turnCountAttackLockDecision(duel,1,{swordsCardId:swordsFixture,steelcageCardId:steelFixture}),/Turno de ativação/);
 assert.throws(()=>decide(duel,1,[source],{activationTurns:{[source.uid]:0}}),/Turno de ativação/);
 assert.throws(()=>decide(duel,1,[source],{activationTurns:{[source.uid]:2}}),/Turno de ativação/);
});
test('activation team must match the recorded global turn',()=>{
 const duel=setup(),source=placeSource(duel,0,swordsFixture,1);
 assert.throws(()=>decide(duel,1,[source],{activationTeams:{[source.uid]:1}}),/Equipe de ativação/);
});
test('the decision is read-only and exposes no private hand or deck contents',()=>{
 const duel=setup(),source=placeSource(duel,0,swordsFixture,1);
 const before=JSON.stringify(duel),inventory=snapshotInventory(duel);
 const result=decide(duel,1,[source]);
 assert.equal(JSON.stringify(duel),before);assert.deepEqual(snapshotInventory(duel),inventory);
 assert.equal(Object.hasOwn(result,'hand'),false);assert.equal(Object.hasOwn(result,'deck'),false);
 assert.equal(Object.hasOwn(result,'privateCards'),false);
});
test('a hand above six is preserved until the End Phase and never auto-discarded',()=>{
 const duel=setup(),source=placeSource(duel,0,swordsFixture,1),player=duel.core.players[0];
 while(player.hand.length<7)player.hand.push(player.deck.pop());
 const before=player.hand.length;decide(duel,1,[source]);
 assert.equal(player.hand.length,before);assert.equal(player.hand.length,7);
});
test('Deck Principal 20–30 and Extra Deck maximum five are enforced',()=>{
 const short=setup(),seat0=holder(short,0);seat0.deck.pop();
 assert.throws(()=>assertTurnCountAttackLockRules(short));
 const overflow=setup(),extra=overflow.core.players[0].extra[0];
 overflow.core.players[0].extra.push({...extra,uid:'m0:manual-extra-overflow'});
 assert.throws(()=>assertTurnCountAttackLockRules(overflow));
});
test('three Monster Zones and three Spell/Trap Zones are enforced with an independent Field Zone',()=>{
 const duel=setup(),player=duel.core.players[0],seat=duel.active[0];
 for(let i=0;i<3;i++){
  const card=take(duel,seat,monsterIds[i]);
  player.monsters.push({...card,position:'atk',faceUp:true,entered:1,changed:0,attacked:0,atkBoost:0,defBoost:0,owner:0});
 }
 for(let i=0;i<3;i++){
  const card=take(duel,seat,i%2===0?swordsFixture:steelFixture);
  player.backrow.push({...card,setTurn:1,faceUp:false,resolved:false});
 }
 const field=take(duel,seat,FIELD_SPELL);
 player.field={...field,setTurn:1,faceUp:false,resolved:false};
 assertTurnCountAttackLockRules(duel);
 const fourthMonster=take(duel,seat,monsterIds[3]);
 player.monsters.push({...fourthMonster,position:'atk',faceUp:true,entered:1,changed:0,attacked:0,atkBoost:0,defBoost:0,owner:0});
 assert.throws(()=>assertTurnCountAttackLockRules(duel));
});

test('a fourth Spell/Trap Zone is rejected while the Field Zone remains separate',()=>{
 const duel=setup(),player=duel.core.players[0],seat=duel.active[0];
 for(let i=0;i<3;i++){
  const card=take(duel,seat,i%2===0?swordsFixture:steelFixture);
  player.backrow.push({...card,setTurn:1,faceUp:false,resolved:false});
 }
 player.field={...take(duel,seat,FIELD_SPELL),setTurn:1,faceUp:false,resolved:false};
 assertTurnCountAttackLockRules(duel);
 const fourth=take(duel,seat,steelFixture);
 player.backrow.push({...fourth,setTurn:1,faceUp:false,resolved:false});
 assert.throws(()=>assertTurnCountAttackLockRules(duel));
});
