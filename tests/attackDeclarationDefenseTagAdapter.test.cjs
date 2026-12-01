const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,assertTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {cardCertifications}=require('../dist/cardCertifications');
const {releasedCardIds}=require('../dist/releasedCardIds');
const {
 THREATENING_ROAR_ID,SCRAP_IRON_SCARECROW_ID,
 assertAttackDeclarationDefenseRules,threateningRoarAttackDecision,scrapIronScarecrowDecision
}=require('../dist/attackDeclarationDefenseTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const FIELD_SPELL='22702055';
const traps=unique('trap',3),threatFixture=traps[0],scarecrowFixture=traps[1],fillerTrap=traps[2];
const monsterIds=unique('monster',14),fusionIds=enabledCardIds.filter(id=>engineCard(id)?.fusion).slice(0,5);
assert.ok(threatFixture&&scarecrowFixture&&fillerTrap&&new Set(traps).size===3);
assert.equal(monsterIds.length,14);assert.equal(fusionIds.length,5);
const deck=[threatFixture,threatFixture,scarecrowFixture,scarecrowFixture,fillerTrap,FIELD_SPELL,...monsterIds];
assert.equal(deck.length,20);

function setup(first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m760-attack-defense-'+first});
 assertAttackDeclarationDefenseRules(duel);return duel;
}
function holder(duel,seat){
 const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[seat];
}
function take(duel,seat,id){
 const source=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=source[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+id+' for seat '+seat);
}
function placeSetTrap(duel,team=0,setTurn=1,id=scarecrowFixture){
 const seat=duel.active[team],card=take(duel,seat,id),source={...card,setTurn,faceUp:false};
 duel.core.players[team].backrow.push(source);return source;
}
function placeMonster(duel,team=1,position='atk',faceUp=true,id=monsterIds[0]){
 const seat=duel.active[team],card=take(duel,seat,id);
 const monster={...card,position,faceUp,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 duel.core.players[team].monsters.push(monster);return monster;
}
function resolveThreateningRoar(duel,controllerTeam=0){
 const card=take(duel,duel.active[controllerTeam],threatFixture);
 duel.core.players[controllerTeam].grave.push(card);
 return {sourceUid:card.uid,cardId:threatFixture,controllerTeam,activatedTurn:duel.core.turn,resolved:true};
}
function advanceTurn(duel){
 const nextCursor=(duel.cursor+1)%4,team=nextCursor%2;
 if(duel.active[team]!==nextCursor){
  const outgoing=duel.active[team],player=duel.core.players[team];
  duel.reserves[outgoing]={deck:player.deck,hand:player.hand,extra:player.extra??[]};
  const incoming=duel.reserves[nextCursor];player.deck=incoming.deck;player.hand=incoming.hand;player.extra=incoming.extra;
  delete duel.reserves[nextCursor];duel.active[team]=nextCursor;
 }
 duel.cursor=nextCursor;duel.core.turn++;duel.core.current=team;duel.core.priority=team;
 duel.core.phase='main';duel.core.resume='main';duel.core.pending={kind:'none'};duel.core.chain=[];duel.core.passes=0;
 duel.core.damageStep=false;duel.core.turnEnding=false;
 duel.core.teamRotation.cursor=duel.cursor;duel.core.teamRotation.active=duel.active;duel.core.teamRotation.reserves=duel.reserves;
 assertTagDuel(duel);
}
function attackEvent(duel,team,monster){return {turn:duel.core.turn,attackingTeam:team,attackerUid:monster.uid};}
function snapshot(duel){return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));}

test('baseline classic 2v2 preserves Deck 20–30, Extra 5, zones 3+3 and hand six at End Phase',()=>{
 const duel=setup();assertAttackDeclarationDefenseRules(duel);
 for(const seat of [0,1,2,3])assert.equal(holder(duel,seat).extra.length,5);
});
test('both real passcodes remain outside metadata, certification and release allowlist',()=>{
 for(const id of [THREATENING_ROAR_ID,SCRAP_IRON_SCARECROW_ID]){
  assert.equal(getDuelCard(id),undefined);assert.equal(enabledCardIds.includes(id),false);
  assert.equal(Object.hasOwn(cardCertifications,id),false);assert.equal(releasedCardIds.has(id),false);
 }
});
test('Threatening Roar blocks the opponent team for the current global turn',()=>{
 const duel=setup();advanceTurn(duel); // team 1 turn 2
 const event=resolveThreateningRoar(duel,0);
 const result=threateningRoarAttackDecision(duel,1,[event],{threateningRoarCardId:threatFixture});
 assert.equal(result.allowed,false);assert.equal(result.reason,'threatening-roar');
 assert.deepEqual(result.blockedBy,[event.sourceUid]);assert.equal(result.expiresAfterTurn,2);
});
test('Threatening Roar does not block its controller team',()=>{
 const duel=setup();advanceTurn(duel);
 const event=resolveThreateningRoar(duel,0);
 const result=threateningRoarAttackDecision(duel,0,[event],{threateningRoarCardId:threatFixture});
 assert.equal(result.allowed,true);assert.deepEqual(result.blockedBy,[]);
});
test('Threatening Roar activated during its controller turn does not carry into the opponent turn',()=>{
 const duel=setup(),event=resolveThreateningRoar(duel,0);
 assert.equal(threateningRoarAttackDecision(duel,1,[event],{threateningRoarCardId:threatFixture}).allowed,true);
 advanceTurn(duel);
 assert.equal(threateningRoarAttackDecision(duel,1,[event],{threateningRoarCardId:threatFixture}).allowed,true);
});
test('Threatening Roar events from a previous turn have expired',()=>{
 const duel=setup();advanceTurn(duel);const event=resolveThreateningRoar(duel,0);
 advanceTurn(duel);
 const result=threateningRoarAttackDecision(duel,1,[event],{threateningRoarCardId:threatFixture});
 assert.equal(result.allowed,true);assert.deepEqual(result.blockedBy,[]);
});
test('unresolved, negated or explicitly negated Threatening Roar events do not lock attacks',()=>{
 const duel=setup();advanceTurn(duel);const event=resolveThreateningRoar(duel,0);
 const unresolved={...event,resolved:false},negated={...event,negated:true};
 assert.equal(threateningRoarAttackDecision(duel,1,[unresolved],{threateningRoarCardId:threatFixture}).allowed,true);
 assert.equal(threateningRoarAttackDecision(duel,1,[negated],{threateningRoarCardId:threatFixture}).allowed,true);
 assert.equal(threateningRoarAttackDecision(duel,1,[event],{threateningRoarCardId:threatFixture,negatedSourceUids:[event.sourceUid]}).allowed,true);
});
test('multiple resolved Threatening Roar events are tracked independently',()=>{
 const duel=setup();advanceTurn(duel);
 const first=resolveThreateningRoar(duel,0),second=resolveThreateningRoar(duel,0);
 const result=threateningRoarAttackDecision(duel,1,[first,second],{threateningRoarCardId:threatFixture});
 assert.deepEqual(new Set(result.blockedBy),new Set([first.sourceUid,second.sourceUid]));
});
test('Scrap-Iron Scarecrow negates one opponent attack and returns re-set instructions',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),attacker=placeMonster(duel,1);
 advanceTurn(duel); // team 1 turn 2
 const result=scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture});
 assert.equal(result.canActivate,true);assert.equal(result.negateAttack,true);assert.equal(result.targetUid,attacker.uid);
 assert.equal(result.setFaceUpOnActivation,true);assert.equal(result.setFaceDownAfterResolution,true);assert.equal(result.setTurnAfterResolution,2);
});
test('Scrap-Iron Scarecrow cannot respond to its controller team attack',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),attacker=placeMonster(duel,0);
 const result=scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,0,attacker),{scrapIronCardId:scarecrowFixture});
 assert.equal(result.canActivate,false);assert.equal(result.reason,'not-opponent-attack');
});
test('Scrap-Iron Scarecrow requires an attack declaration in the current active turn',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),attacker=placeMonster(duel,1);
 const event=attackEvent(duel,1,attacker);
 assert.equal(scrapIronScarecrowDecision(duel,0,source.uid,event,{scrapIronCardId:scarecrowFixture}).reason,'not-current-turn');
 advanceTurn(duel);
 assert.equal(scrapIronScarecrowDecision(duel,0,source.uid,{...event,turn:1},{scrapIronCardId:scarecrowFixture}).reason,'not-current-turn');
});
test('Scrap-Iron Scarecrow source must be face-down and set before the current turn',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),attacker=placeMonster(duel,1);
 advanceTurn(duel);
 source.faceUp=true;
 assert.equal(scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture}).reason,'source-not-set');
 source.faceUp=false;source.setTurn=duel.core.turn;
 assert.equal(scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture}).reason,'set-this-turn');
});
test('Scrap-Iron Scarecrow cannot target a missing, face-down or Defense Position attacker',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),down=placeMonster(duel,1,'def',false);
 advanceTurn(duel);
 assert.equal(scrapIronScarecrowDecision(duel,0,source.uid,{...attackEvent(duel,1,down),attackerUid:'missing'},{scrapIronCardId:scarecrowFixture}).reason,'attacker-not-found');
 assert.equal(scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,down),{scrapIronCardId:scarecrowFixture}).reason,'attacker-not-face-up-attack');
});
test('Scrap-Iron Scarecrow rearms only after a later turn when host stamps setTurn',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),attacker=placeMonster(duel,1);
 advanceTurn(duel);
 const first=scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture});
 assert.equal(first.canActivate,true);
 source.faceUp=false;source.setTurn=first.setTurnAfterResolution;
 assert.equal(scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture}).reason,'set-this-turn');
 advanceTurn(duel);advanceTurn(duel);
 const second=scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture});
 assert.equal(second.canActivate,true);
});
test('two Scrap-Iron Scarecrow copies can independently negate separate attacks',()=>{
 const duel=setup(),first=placeSetTrap(duel,0,1),second=placeSetTrap(duel,0,1);
 const attacker1=placeMonster(duel,1,'atk',true,monsterIds[0]),attacker2=placeMonster(duel,1,'atk',true,monsterIds[1]);
 advanceTurn(duel);
 const a=scrapIronScarecrowDecision(duel,0,first.uid,attackEvent(duel,1,attacker1),{scrapIronCardId:scarecrowFixture});
 first.faceUp=false;first.setTurn=a.setTurnAfterResolution;
 const b=scrapIronScarecrowDecision(duel,0,second.uid,attackEvent(duel,1,attacker2),{scrapIronCardId:scarecrowFixture});
 assert.equal(a.canActivate,true);assert.equal(b.canActivate,true);
});
test('removed Scrap-Iron Scarecrow source cannot respond',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),attacker=placeMonster(duel,1);
 advanceTurn(duel);
 duel.core.players[0].backrow=duel.core.players[0].backrow.filter(card=>card.uid!==source.uid);
 duel.core.players[0].grave.push(source);
 const result=scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture});
 assert.equal(result.canActivate,false);assert.equal(result.reason,'source-not-found');
});
test('explicit Trap negation suppresses only the selected Scrap-Iron source',()=>{
 const duel=setup(),first=placeSetTrap(duel,0,1),second=placeSetTrap(duel,0,1),attacker=placeMonster(duel,1);
 advanceTurn(duel);
 assert.equal(scrapIronScarecrowDecision(duel,0,first.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture,negatedSourceUids:[first.uid]}).reason,'source-negated');
 assert.equal(scrapIronScarecrowDecision(duel,0,second.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture}).canActivate,true);
});
test('the adapters are read-only and expose no private hands or decks',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),attacker=placeMonster(duel,1);
 const before=JSON.stringify(duel),inventory=snapshot(duel);
 const result=scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture});
 assert.equal(JSON.stringify(duel),before);assert.deepEqual(snapshot(duel),inventory);
 assert.equal(Object.hasOwn(result,'hand'),false);assert.equal(Object.hasOwn(result,'deck'),false);
});
test('a hand above six is preserved mid-turn and no inventory is granted',()=>{
 const duel=setup(),source=placeSetTrap(duel,0,1),attacker=placeMonster(duel,1),player=duel.core.players[0];
 while(player.hand.length<7)player.hand.push(player.deck.pop());
 const before=player.hand.length;scrapIronScarecrowDecision(duel,0,source.uid,attackEvent(duel,1,attacker),{scrapIronCardId:scarecrowFixture});
 assert.equal(player.hand.length,before);assert.equal(player.hand.length,7);
});
test('Deck 20–30, Extra 5 and 3+3 zones are enforced; Field Zone stays separate',()=>{
 const short=setup(),seat=holder(short,0);seat.deck.pop();assert.throws(()=>assertAttackDeclarationDefenseRules(short));
 const duel=setup(),player=duel.core.players[0],seat0=duel.active[0];
 for(let i=0;i<3;i++){
  const card=take(duel,seat0,monsterIds[i]);
  player.monsters.push({...card,position:'atk',faceUp:true,entered:1,changed:0,attacked:0,atkBoost:0,defBoost:0,owner:0});
 }
 for(let i=0;i<3;i++){
  const card=take(duel,seat0,i%2===0?threatFixture:scarecrowFixture);
  player.backrow.push({...card,setTurn:1,faceUp:false});
 }
 player.field={...take(duel,seat0,FIELD_SPELL),setTurn:1,faceUp:false};
 assertAttackDeclarationDefenseRules(duel);
 const extra=duel.core.players[0].extra[0];
 duel.core.players[0].extra.push({...extra,uid:'m0:manual-extra-overflow'});
 assert.throws(()=>assertAttackDeclarationDefenseRules(duel));
});
