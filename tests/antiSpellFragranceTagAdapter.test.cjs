const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,assertTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard,isQuickPlaySpell}=require('../dist/effectRegistry');
const {cardCertifications}=require('../dist/cardCertifications');
const {releasedCardIds}=require('../dist/releasedCardIds');
const {
 ANTI_SPELL_FRAGRANCE_ID,assertAntiSpellFragranceRules,
 canActivateAntiSpellFragrance,antiSpellFragranceDecision
}=require('../dist/antiSpellFragranceTagAdapter');

const ROYAL_DECREE='51482758';
const JINZO='77585513';
const FIELD_SPELL='22702055';
function unique(kind,count,exclude=[]){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||exclude.includes(id))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);
  return true;
 }).slice(0,count);
}
const antiSpellFixture=unique('trap',1,[ROYAL_DECREE])[0];
const spellFixture=enabledCardIds.find(id=>engineCard(id)?.kind==='spell'&&!isQuickPlaySpell(id)&&id!==FIELD_SPELL);
const quickPlayFixture=enabledCardIds.find(id=>engineCard(id)?.kind==='spell'&&isQuickPlaySpell(id)&&id!==FIELD_SPELL);
const monsterIds=unique('monster',13,[JINZO]);
const fusionIds=enabledCardIds.filter(id=>engineCard(id)?.fusion).slice(0,5);
assert.ok(antiSpellFixture);assert.ok(spellFixture);assert.ok(quickPlayFixture);
assert.ok(enabledCardIds.includes(ROYAL_DECREE));assert.ok(enabledCardIds.includes(JINZO));
assert.ok(enabledCardIds.includes(FIELD_SPELL));assert.equal(monsterIds.length,13);assert.equal(fusionIds.length,5);
const deck=[antiSpellFixture,antiSpellFixture,spellFixture,quickPlayFixture,FIELD_SPELL,ROYAL_DECREE,JINZO,...monsterIds];
assert.equal(deck.length,20);
const fixtureCardId=antiSpellFixture;

function setup(first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m757-anti-spell-'+first});
 assertAntiSpellFragranceRules(duel,fixtureCardId);
 return duel;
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
function setTrap(duel,ownerSeat=0,setTurn=duel.core.turn,faceUp=false,resolved=false){
 const card=take(duel,ownerSeat,fixtureCardId);
 const placed={...card,setTurn,faceUp,resolved};
 duel.core.players[ownerSeat%2].backrow.push(placed);
 return placed;
}
function activateSource(duel,ownerSeat=0){
 const source=setTrap(duel,ownerSeat,duel.core.turn,false,false);
 source.faceUp=true;source.resolved=true;
 return source;
}
function setSpell(duel,ownerSeat=0,setTurn=duel.core.turn,controllerTeam=ownerSeat%2,zone='backrow',id=spellFixture){
 const card=take(duel,ownerSeat,id);
 const placed={...card,setTurn,faceUp:false,resolved:false};
 if(zone==='field')duel.core.players[controllerTeam].field=placed;
 else duel.core.players[controllerTeam].backrow.push(placed);
 return placed;
}
function putSpellInHand(duel,seat=0,id=spellFixture){
 const card=take(duel,seat,id);
 holder(duel,seat).hand.push(card);
 return card;
}
function placeJinzo(duel,team=1,seat=team){
 const card=take(duel,seat,JINZO);
 const monster={...card,position:'atk',faceUp:true,entered:duel.core.turn-1,changed:duel.core.turn-1,attacked:0,atkBoost:0,defBoost:0,owner:team};
 duel.core.players[team].monsters.push(monster);
 return monster;
}
function placeRoyalDecree(duel,team=1,seat=team){
 const card=take(duel,seat,ROYAL_DECREE);
 const trap={...card,setTurn:duel.core.turn-1,faceUp:true,resolved:true};
 duel.core.players[team].backrow.push(trap);
 return trap;
}
function advanceTurn(duel){
 const nextCursor=(duel.cursor+1)%4;
 const team=(nextCursor%2) as 0|1;
 if(duel.active[team]!==nextCursor){
  const outgoing=duel.active[team],player=duel.core.players[team];
  duel.reserves[outgoing]={deck:player.deck,hand:player.hand,extra:player.extra??[]};
  const incoming=duel.reserves[nextCursor];
  player.deck=incoming.deck;player.hand=incoming.hand;player.extra=incoming.extra;
  delete duel.reserves[nextCursor];
  duel.active[team]=nextCursor;
 }
 duel.cursor=nextCursor;
 duel.core.turn++;
 duel.core.current=team;
 duel.core.priority=team;
 duel.core.phase='main';
 duel.core.resume='main';
 duel.core.pending={kind:'none'};
 duel.core.chain=[];
 duel.core.passes=0;
 duel.core.damageStep=false;
 duel.core.turnEnding=false;
 duel.core.teamRotation.cursor=duel.cursor;
 duel.core.teamRotation.active=duel.active;
 duel.core.teamRotation.reserves=duel.reserves;
 assertTagDuel(duel);
}
function decision(duel,actorSeat,spell,options={}){
 return antiSpellFragranceDecision(duel,actorSeat,spell.uid,{cardId:fixtureCardId,...options});
}
function snapshotInventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}

test('baseline 2v2 preserves Deck 20–30, Extra Deck 5, zones 3+3 and End Phase hand limit',()=>{
 const duel=setup();
 assertAntiSpellFragranceRules(duel,fixtureCardId);
 assert.equal(duel.mode,'tag-classic');
 for(const seat of [0,1,2,3])assert.equal(holder(duel,seat).extra.length,5);
});
test('Anti-Spell Fragrance remains unadmitted and grants no inventory or certificate',()=>{
 assert.equal(getDuelCard(ANTI_SPELL_FRAGRANCE_ID),undefined);
 assert.equal(enabledCardIds.includes(ANTI_SPELL_FRAGRANCE_ID),false);
 assert.equal(Object.hasOwn(cardCertifications,ANTI_SPELL_FRAGRANCE_ID),false);
 assert.equal(releasedCardIds.has(ANTI_SPELL_FRAGRANCE_ID),false);
 const duel=setup(),before=snapshotInventory(duel);
 assert.equal(before.length,100);
 assert.deepEqual(snapshotInventory(duel),before);
});
test('a partner-set Continuous Trap can be activated by the active teammate after the set turn',()=>{
 const duel=setup(),source=setTrap(duel,0,1,false,false);
 assert.equal(canActivateAntiSpellFragrance(duel,0,source.uid,fixtureCardId).reason,'same-turn-set');
 advanceTurn(duel);advanceTurn(duel);
 const result=canActivateAntiSpellFragrance(duel,2,source.uid,fixtureCardId);
 assert.deepEqual({allowed:result.allowed,reason:result.reason,sourceOwnerSeat:result.sourceOwnerSeat,controllerTeam:result.controllerTeam},{allowed:true,reason:'ready',sourceOwnerSeat:0,controllerTeam:0});
});
test('Jinzo blocks Trap activation while Royal Decree permits activation but negates the effect',()=>{
 const withJinzo=setup(),sourceA=setTrap(withJinzo,0,1,false,false);placeJinzo(withJinzo,1,1);
 advanceTurn(withJinzo);advanceTurn(withJinzo);
 assert.equal(canActivateAntiSpellFragrance(withJinzo,2,sourceA.uid,fixtureCardId).reason,'jinzo');
 const withDecree=setup(),sourceB=setTrap(withDecree,0,1,false,false);placeRoyalDecree(withDecree,1,1);
 advanceTurn(withDecree);advanceTurn(withDecree);
 assert.equal(canActivateAntiSpellFragrance(withDecree,2,sourceB.uid,fixtureCardId).allowed,true);
 sourceB.faceUp=true;sourceB.resolved=true;
 const spell=putSpellInHand(withDecree,2);
 assert.deepEqual(decision(withDecree,2,spell),{allowed:true,reason:'no-active-source',sourceUids:[]});
});
test('a face-down or unresolved source does not impose the Spell gate',()=>{
 const duel=setup(),source=setTrap(duel,0,1,false,false),spell=putSpellInHand(duel,0);
 assert.deepEqual(decision(duel,0,spell),{allowed:true,reason:'no-active-source',sourceUids:[]});
 source.faceUp=true;source.resolved=false;
 assert.deepEqual(decision(duel,0,spell),{allowed:true,reason:'no-active-source',sourceUids:[]});
 source.resolved=true;
 assert.equal(decision(duel,0,spell).reason,'must-set-first');
});
test('both normal and Quick-Play Spells must be Set while Anti-Spell Fragrance is active',()=>{
 const duel=setup(),source=activateSource(duel),normal=putSpellInHand(duel,0,spellFixture),quick=putSpellInHand(duel,0,quickPlayFixture);
 assert.equal(decision(duel,0,normal).reason,'must-set-first');
 assert.equal(decision(duel,0,quick).reason,'must-set-first');
 assert.ok(source.faceUp&&source.resolved);
});
test('a Spell Set this turn cannot be activated before the next own turn',()=>{
 const duel=setup();activateSource(duel);
 const spell=setSpell(duel,0,1,0,'backrow',spellFixture);
 const result=decision(duel,0,spell);
 assert.deepEqual({allowed:result.allowed,reason:result.reason,earliestTurn:result.earliestTurn},{allowed:false,reason:'waiting-for-next-own-turn',earliestTurn:3});
});
test('a Spell Set on the team own turn becomes eligible at that team next turn',()=>{
 const duel=setup();activateSource(duel);
 const spell=setSpell(duel,0,1,0,'backrow',spellFixture);
 advanceTurn(duel);advanceTurn(duel);
 const result=decision(duel,2,spell);
 assert.equal(result.allowed,true);assert.equal(result.reason,'eligible');assert.equal(result.earliestTurn,3);
});
test('a Spell Set on the opponent turn by its controller effect becomes eligible on the controller next turn',()=>{
 const duel=setup();activateSource(duel);
 advanceTurn(duel);
 const spell=setSpell(duel,0,2,0,'backrow',spellFixture);
 advanceTurn(duel);
 const result=decision(duel,2,spell,{setTeamAtSet:0});
 assert.equal(result.allowed,true);assert.equal(result.reason,'eligible');assert.equal(result.earliestTurn,3);
});
test('a Spell Set on the opponent field by the opponent waits for that setter next turn',()=>{
 const duel=setup();activateSource(duel);
 advanceTurn(duel);
 const spell=setSpell(duel,0,2,0,'backrow',spellFixture);
 advanceTurn(duel);
 const first=decision(duel,2,spell,{setTeamAtSet:1});
 assert.equal(first.allowed,false);assert.equal(first.earliestTurn,4);
 advanceTurn(duel);advanceTurn(duel);
 const next=decision(duel,0,spell,{setTeamAtSet:1});
 assert.equal(next.allowed,true);assert.equal(next.reason,'eligible');
});
test('Field Zone Spells obey the same set-before-activation delay',()=>{
 const duel=setup();activateSource(duel);
 const spell=setSpell(duel,0,1,0,'field',FIELD_SPELL);
 assert.equal(decision(duel,0,spell).allowed,false);
 advanceTurn(duel);advanceTurn(duel);
 assert.equal(decision(duel,2,spell).allowed,true);
});
test('a Spell Set before Anti-Spell Fragrance still uses its actual set turn',()=>{
 const duel=setup();
 const spell=setSpell(duel,0,1,0,'backrow',spellFixture);
 activateSource(duel);
 assert.equal(decision(duel,0,spell).allowed,false);
 advanceTurn(duel);advanceTurn(duel);
 assert.equal(decision(duel,2,spell).allowed,true);
});
test('removing the last source releases the gate; a second active copy keeps it applied',()=>{
 const duel=setup(),first=activateSource(duel,0),second=activateSource(duel,0);
 const spell=putSpellInHand(duel,0);
 assert.equal(decision(duel,0,spell).allowed,false);
 duel.core.players[0].backrow=duel.core.players[0].backrow.filter(card=>card.uid!==first.uid);
 assert.equal(decision(duel,0,spell).allowed,false);
 duel.core.players[0].backrow=duel.core.players[0].backrow.filter(card=>card.uid!==second.uid);
 assert.deepEqual(decision(duel,0,spell),{allowed:true,reason:'no-active-source',sourceUids:[]});
});
test('Royal Decree suppresses every active Anti-Spell source without blocking its activation',()=>{
 const duel=setup(),source=activateSource(duel,0);
 placeRoyalDecree(duel,1,1);
 const spell=putSpellInHand(duel,0);
 assert.equal(canActivateAntiSpellFragrance(duel,0,source.uid,fixtureCardId).allowed,false); // source is already face-up
 assert.deepEqual(decision(duel,0,spell),{allowed:true,reason:'no-active-source',sourceUids:[]});
});
test('a partner cannot activate or inspect a Spell in the inactive physical hand',()=>{
 const duel=setup(),spell=putSpellInHand(duel,2);
 assert.throws(()=>decision(duel,0,spell),/mão pertence ao participante físico/);
});
test('the decision is read-only and preserves every physical UID and card ID',()=>{
 const duel=setup();activateSource(duel);
 const spell=putSpellInHand(duel,0),before=JSON.stringify(duel),inventory=snapshotInventory(duel);
 decision(duel,0,spell);
 assert.equal(JSON.stringify(duel),before);
 assert.deepEqual(snapshotInventory(duel),inventory);
});
test('the adapter never discards a hand above six before the End Phase',()=>{
 const duel=setup();activateSource(duel);
 const player=duel.core.players[0];
 while(player.hand.length<7)player.hand.push(player.deck.pop());
 const before=player.hand.length,spell=player.hand.find(card=>card.id===spellFixture);
 assert.ok(spell);decision(duel,0,spell);
 assert.equal(duel.core.players[0].hand.length,before);
 assertAntiSpellFragranceRules(duel,fixtureCardId);
});
test('three Spell/Trap Zones and the independent Field Zone are preserved',()=>{
 const duel=setup(),player=duel.core.players[0];
 player.field={...take(duel,0,FIELD_SPELL),setTurn:1,faceUp:false,resolved:false};
 for(const id of [antiSpellFixture,antiSpellFixture,ROYAL_DECREE])player.backrow.push({...take(duel,0,id),setTurn:1,faceUp:false,resolved:false});
 assertAntiSpellFragranceRules(duel,fixtureCardId);
 assert.equal(player.backrow.length,3);assert.ok(player.field);
 player.backrow.push({...take(duel,0,spellFixture),setTurn:1,faceUp:false,resolved:false});
 assert.throws(()=>assertAntiSpellFragranceRules(duel,fixtureCardId));
});
test('the owner rule rejects fewer than twenty main-deck cards and more than five Extra Deck cards per seat',()=>{
 const short=setup(),seat0=holder(short,0);seat0.deck.pop();
 assert.throws(()=>assertAntiSpellFragranceRules(short,fixtureCardId),/Deck Principal físico/);
 const overflow=setup(),held=overflow.reserves[2],extra=held.extra[0];
 held.extra.push({...extra,uid:'m2:manual-extra-overflow'});
 assert.throws(()=>assertAntiSpellFragranceRules(overflow,fixtureCardId),/Deck Adicional físico/);
});
test('three monster zones are accepted and a fourth is rejected',()=>{
 const duel=setup(),player=duel.core.players[0];
 for(let i=0;i<3;i++){
  const card=take(duel,0,monsterIds[i]);
  player.monsters.push({...card,position:'atk',faceUp:true,entered:1,changed:0,attacked:0,atkBoost:0,defBoost:0,owner:0});
 }
 assertAntiSpellFragranceRules(duel,fixtureCardId);
 const fourth=take(duel,0,monsterIds[3]);
 player.monsters.push({...fourth,position:'atk',faceUp:true,entered:1,changed:0,attacked:0,atkBoost:0,defBoost:0,owner:0});
 assert.throws(()=>assertAntiSpellFragranceRules(duel,fixtureCardId));
});
test('activation is blocked in the Damage Step and when the source was Set this turn',()=>{
 const duel=setup(),source=setTrap(duel,0,1,false,false);
 duel.core.damageStep=true;
 assert.equal(canActivateAntiSpellFragrance(duel,0,source.uid,fixtureCardId).reason,'same-turn-set');
 advanceTurn(duel);advanceTurn(duel);
 duel.core.damageStep=true;
 assert.equal(canActivateAntiSpellFragrance(duel,2,source.uid,fixtureCardId).reason,'damage-step');
});
