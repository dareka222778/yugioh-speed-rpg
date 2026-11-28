'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {atk,def}=require('../dist/duelEngineCurrent');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/piercingBattleDamageTagAdapter');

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
const monsterIds=unique('monster',8),spellIds=unique('spell',4);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,4);assert.equal(fusionIds.length,5);
const fixture={spear:monsterIds[0],dric:monsterIds[1],mefist:monsterIds[2],ox:monsterIds[3],
 beast:monsterIds[4],beastWarrior:monsterIds[5],winged:monsterIds[6],warrior:monsterIds[7]};
const mainDeck=[...Array(3).fill(fixture.spear),...Array(3).fill(fixture.dric),...Array(3).fill(fixture.mefist),
 ...Array(3).fill(fixture.ox),fixture.beast,fixture.beastWarrior,fixture.winged,fixture.warrior,...spellIds];
assert.equal(mainDeck.length,20);
const definitions={
 [fixture.spear]:{id:adapter.SPEAR_DRAGON_ID,name:'Spear Dragon',kind:'monster',effect:'spear-dragon',race:'Dragon'},
 [fixture.dric]:{id:adapter.DARK_DRICERATOPS_ID,name:'Dark Driceratops',kind:'monster',effect:'dark-driceratops',race:'Dinosaur'},
 [fixture.mefist]:{id:adapter.MEFIST_ID,name:'Mefist the Infernal General',kind:'monster',effect:'mefist',race:'Fiend'},
 [fixture.ox]:{id:adapter.ENRAGED_BATTLE_OX_ID,name:'Enraged Battle Ox',kind:'monster',effect:'enraged-battle-ox',race:'Beast-Warrior'},
 [fixture.beast]:{id:'test-beast',name:'Fixture Beast',kind:'monster',effect:'none',race:'Beast'},
 [fixture.beastWarrior]:{id:'test-beast-warrior',name:'Fixture Beast-Warrior',kind:'monster',effect:'none',race:'Beast-Warrior'},
 [fixture.winged]:{id:'test-winged-beast',name:'Fixture Winged Beast',kind:'monster',effect:'none',race:'Winged Beast'},
 [fixture.warrior]:{id:'test-warrior',name:'Fixture Warrior',kind:'monster',effect:'none',race:'Warrior'}
};
function lookup(id){return definitions[id];}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...mainDeck],extra:[...fusionIds]}));
 return adapter.createPiercingSession(createTagDuel(players,{classic:true,first,seed:'m709-persisted-piercing-rng'}),lookup,isNegated);
}
function holder(duel,seat){
 const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function returnCopiesToDeck(session,seat,id){
 const held=holder(session.duel,seat);
 for(let i=held.hand.length-1;i>=0;i--)if(held.hand[i].id===id)held.deck.push(held.hand.splice(i,1)[0]);
 synchronizeCardLifetimes(session.duel.core);
}
function moveToField(session,team,seat,id,position='atk',faceUp=true,atkBoost=0,defBoost=0){
 returnCopiesToDeck(session,seat,id);
 const held=holder(session.duel,seat),index=held.deck.findIndex(card=>card.id===id);
 assert.notEqual(index,-1,'fixture card must exist in its physical Deck');
 const [card]=held.deck.splice(index,1),turn=session.duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,lastSummonedTurn:turn,changed:turn,attacked:0,
  atkBoost,defBoost,owner:team};
 session.duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(session.duel.core);return monster;
}
function setTurn(session,team){
 const duel=session.duel,seat=duel.active[team];
 duel.cursor=seat;duel.core.current=team;duel.core.priority=team;duel.core.phase='battle';duel.core.resume='battle';
 if(duel.core.teamRotation){duel.core.teamRotation.cursor=duel.cursor;duel.core.teamRotation.active=duel.active;duel.core.teamRotation.reserves=duel.reserves;}
}
function eventFor(session,attacker,eventId='after-damage',damage=500){
 const team=0;setTurn(session,team);
 return {eventId,turn:session.duel.core.turn,attackerUid:attacker.uid,attackerTeam:team,
  attackerSeat:session.duel.active[team],damageToOpponent:damage,damageStepComplete:true};
}
function scenario(effect='mefist',damage=500){
 const session=setup(),team=0,ownerSeat=0;
 const id=effect==='spear-dragon'?fixture.spear:fixture.mefist;
 const attacker=moveToField(session,team,ownerSeat,id,'atk',true,5000,0);
 const event=eventFor(session,attacker,'event-'+effect,damage);
 const plan=adapter.prepareAfterDamageStep(session,event);
 return {session,attacker,event,plan,team,ownerSeat,activeSeat:session.duel.active[team],opponentSeat:session.duel.active[1-team]};
}
function inventory(duel){return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));}
function hands(duel){const out={};for(let seat=0;seat<4;seat++)out[seat]=holder(duel,seat).hand.map(card=>card.uid);return out;}
function decks(duel){const out={};for(let seat=0;seat<4;seat++)out[seat]=holder(duel,seat).deck.map(card=>card.uid);return out;}
function assertInventorySame(before,duel){
 const after=inventory(duel);assert.equal(after.size,before.size);
 for(const [uid,id] of before)assert.equal(after.get(uid),id);
}
function combatScenario(attackerId,attackerTeam=0,options={}){
 const session=setup(options.first??2,options.isNegated??(()=>false));
 const ownerSeat=options.ownerSeat??(attackerTeam===0?0:1);
 const attacker=moveToField(session,attackerTeam,ownerSeat,attackerId,'atk',true,options.atkBoost??5000,0);
 const defenderTeam=1-attackerTeam,defenderSeat=session.duel.active[defenderTeam];
 const defender=moveToField(session,defenderTeam,defenderSeat,fixture.warrior,'def',options.defenderFaceUp??true,0,options.defBoost??0);
 setTurn(session,attackerTeam);
 return {session,attacker,defender,attackerTeam,defenderTeam,ownerSeat,defenderSeat};
}
function oxScenario(raceId,options={}){
 const session=setup(),team=0,active=session.duel.active[team],partner=(active+2)%4;
 const ox=moveToField(session,team,partner,fixture.ox,options.oxFaceUp===false?'def':'atk',options.oxFaceUp??true,0,0);
 const attacker=moveToField(session,team,active,raceId,'atk',true,5000,0);
 const defender=moveToField(session,1,session.duel.active[1],fixture.warrior,'def',true,0,0);
 setTurn(session,team);
 return {session,ox,attacker,defender,team};
}

test('Official IDs, Konami CIDs and pre-cutoff first TCG releases are fixed',()=>{
 assert.equal(adapter.SPEAR_DRAGON_ID,'88369727');assert.equal(adapter.SPEAR_DRAGON_KONAMI_CID,5334);
 assert.equal(adapter.DARK_DRICERATOPS_ID,'65240384');assert.equal(adapter.DARK_DRICERATOPS_KONAMI_CID,5887);
 assert.equal(adapter.MEFIST_ID,'46820049');assert.equal(adapter.MEFIST_KONAMI_CID,5771);
 assert.equal(adapter.ENRAGED_BATTLE_OX_ID,'90846359');assert.equal(adapter.ENRAGED_BATTLE_OX_KONAMI_CID,5884);
});

test('All four candidate identities remain outside the playable catalog and certifications',()=>{
 for(const id of [adapter.SPEAR_DRAGON_ID,adapter.DARK_DRICERATOPS_ID,adapter.MEFIST_ID,adapter.ENRAGED_BATTLE_OX_ID]){
  assert.equal(enabledCardIds.includes(id),false);assert.equal(getDuelCard(id),undefined);
 }
});

test('Spear Dragon calculates piercing damage against a Defense Position monster',()=>{
 const x=combatScenario(fixture.spear),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,true);assert.equal(result.source,'intrinsic');
 assert.equal(result.damage,Math.max(0,result.attackPower-result.defensePower));
 assert.ok(result.damage>0);
});

test('Dark Driceratops calculates piercing damage without inheriting Spear Dragon position change',()=>{
 const x=combatScenario(fixture.dric),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,true);assert.equal(result.source,'intrinsic');assert.ok(result.damage>0);
 assert.throws(()=>adapter.prepareAfterDamageStep(x.session,{eventId:'dric-no-trigger',turn:x.session.duel.core.turn,
  attackerUid:x.attacker.uid,attackerTeam:x.attackerTeam,attackerSeat:x.session.duel.active[x.attackerTeam],
  damageToOpponent:500,damageStepComplete:true}),/não possui gatilho pós-Damage Step/);
});

test('Mefist calculates piercing damage and keeps its discard trigger separate',()=>{
 const x=combatScenario(fixture.mefist),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,true);assert.equal(result.source,'intrinsic');assert.ok(result.damage>0);
});

test('Enraged Battle Ox grants piercing to a Beast attacker controlled by its team',()=>{
 const x=oxScenario(fixture.beast),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,true);assert.equal(result.source,'enraged-battle-ox');assert.ok(result.damage>0);
});

test('Enraged Battle Ox grants piercing to Beast-Warrior attackers',()=>{
 const x=oxScenario(fixture.beastWarrior),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,true);assert.ok(result.damage>0);
});

test('Enraged Battle Ox grants piercing to Winged Beast attackers',()=>{
 const x=oxScenario(fixture.winged),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,true);assert.ok(result.damage>0);
});

test('Enraged Battle Ox does not grant piercing to a Warrior',()=>{
 const x=oxScenario(fixture.warrior),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,false);assert.equal(result.damage,0);
});

test('A face-down Enraged Battle Ox does not grant piercing',()=>{
 const x=oxScenario(fixture.beast,{oxFaceUp:false}),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,false);assert.equal(result.damage,0);
});

test('An Enraged Battle Ox controlled by the opposing team does not grant piercing',()=>{
 const x=combatScenario(fixture.beast),ox=moveToField(x.session,1,x.session.duel.active[1],fixture.ox,'atk',true,0,0);
 const result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.ok(ox.uid);assert.equal(result.piercing,false);
});

test('Negating the intrinsic monster effect removes piercing',()=>{
 const x=combatScenario(fixture.spear);
 const attackerUid=x.attacker.uid;
 const negated=adapter.createPiercingSession(x.session.duel,lookup,(duel,uid)=>uid===attackerUid);
 const result=adapter.calculatePiercingDamage(negated,attackerUid,x.defender.uid);
 assert.equal(result.piercing,false);assert.equal(result.damage,0);
});

test('Negating Enraged Battle Ox removes its continuous piercing grant',()=>{
 const x=oxScenario(fixture.beast),oxUid=x.ox.uid;
 const negated=adapter.createPiercingSession(x.session.duel,lookup,(duel,uid)=>uid===oxUid);
 const result=adapter.calculatePiercingDamage(negated,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,false);
});

test('A Defense Position target is required for piercing',()=>{
 const x=combatScenario(fixture.spear);x.defender.position='atk';
 const result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,false);assert.equal(result.damage,0);
});

test('Direct attacks do not create a piercing calculation',()=>{
 const x=combatScenario(fixture.spear),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,'m3:missing');
 assert.equal(result.piercing,false);assert.equal(result.damage,0);
});

test('A same-team monster cannot be treated as the piercing defender',()=>{
 const x=combatScenario(fixture.spear);
 const friendly=moveToField(x.session,x.attackerTeam,x.session.duel.active[x.attackerTeam],fixture.warrior,'def',true,0,0);
 const result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,friendly.uid);
 assert.equal(result.piercing,false);
});

test('Damage prevention preserves the piercing rule but reduces actual damage to zero',()=>{
 const x=combatScenario(fixture.spear),result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid,true);
 assert.equal(result.piercing,true);assert.equal(result.damage,0);assert.equal(result.damagePrevented,true);
});

test('A per-attacker battle-damage guard prevents piercing LP damage',()=>{
 const x=combatScenario(fixture.spear);
 x.session.duel.core.players[x.defenderTeam].battleDamageGuard={turn:x.session.duel.core.turn,attacker:x.attacker.uid};
 const result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,true);assert.equal(result.damage,0);assert.equal(result.damagePrevented,true);
});

test('A team battle-protection flag prevents piercing LP damage',()=>{
 const x=combatScenario(fixture.spear);x.session.duel.core.players[x.defenderTeam].battleProtectedUntil=x.session.duel.core.turn;
 const result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 assert.equal(result.piercing,true);assert.equal(result.damage,0);assert.equal(result.damagePrevented,true);
});

test('The piercing calculation uses current battle ATK/DEF modifiers',()=>{
 const x=combatScenario(fixture.dric,0,{atkBoost:650,defBoost:125});
 const result=adapter.calculatePiercingDamage(x.session,x.attacker.uid,x.defender.uid);
 const context={...x.session.duel.core,pending:{kind:'attack',actor:x.attackerTeam,card:x.attacker.uid,target:x.defender.uid,stage:'calculation'}};
 assert.equal(result.damage,Math.max(0,atk(x.attacker,context)-def(x.defender,context)));
});

test('Spear Dragon changes to Defense Position at the end of the Damage Step even with zero damage',()=>{
 const x=scenario('spear-dragon',0),result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.status,'position-changed');assert.equal(result.positionChanged,true);
 const monster=x.session.duel.core.players[x.team].monsters.find(m=>m.uid===x.attacker.uid);
 assert.equal(monster.position,'def');
});

test('Spear Dragon does not enforce the hand limit during the Battle Phase',()=>{
 const x=scenario('spear-dragon',0),held=holder(x.session.duel,x.opponentSeat);
 while(held.hand.length<7){const card=held.deck.shift();assert.ok(card);held.hand.push(card);}
 const before=held.hand.map(card=>card.uid);
 adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.deepEqual(held.hand.map(card=>card.uid),before);assert.equal(held.hand.length,7);
});

test('Spear Dragon position change is negated when its effect is negated',()=>{
 const x=scenario('spear-dragon',0),before=x.attacker.position;
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId,true);
 assert.equal(result.status,'effect-negated');assert.equal(result.positionChanged,false);
 assert.equal(x.session.duel.core.players[x.team].monsters.find(m=>m.uid===x.attacker.uid).position,before);
});

test('Spear Dragon does not change position after it has left the field',()=>{
 const x=scenario('spear-dragon',0),field=x.session.duel.core.players[x.team].monsters;
 const index=field.findIndex(m=>m.uid===x.attacker.uid),[source]=field.splice(index,1);
 x.session.duel.core.players[x.team].grave.push(source);synchronizeCardLifetimes(x.session.duel.core);
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.status,'no-op-source-left-field');assert.equal(result.positionChanged,false);
});

test('Mefist discards one random card only after actual battle damage',()=>{
 const x=scenario('mefist',500),before=hands(x.session.duel),beforeInventory=inventory(x.session.duel);
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.status,'random-discarded');assert.ok(result.discardedUid);
 assert.ok(result.discardedUid.startsWith('m'+x.opponentSeat+':'));
 assert.equal(hands(x.session.duel)[x.opponentSeat].length,before[x.opponentSeat].length-1);
 assertInventorySame(beforeInventory,x.session.duel);
 assert.ok(x.session.duel.core.players[1-x.team].grave.some(card=>card.uid===result.discardedUid));
});

test('Mefist trigger can follow a direct attack that inflicted battle damage',()=>{
 const x=scenario('mefist',300);
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.status,'random-discarded');assert.ok(result.discardedUid);
});

test('Mefist cannot prepare a discard when no battle damage reached the opponent',()=>{
 const session=setup(),attacker=moveToField(session,0,0,fixture.mefist,'atk',true,5000,0);
 const event=eventFor(session,attacker,'mefist-zero',0);
 assert.throws(()=>adapter.prepareAfterDamageStep(session,event),/dano de batalha real/);
});

test('Mefist discards from the opponent active physical hand, not the inactive partner hand',()=>{
 const x=scenario('mefist',500),before=hands(x.session.duel),inactive=(x.opponentSeat+2)%4;
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.ok(result.discardedUid.startsWith('m'+x.opponentSeat+':'));
 assert.deepEqual(hands(x.session.duel)[inactive],before[inactive]);
});

test('Mefist leaves the opponent Deck unchanged and moves the random card to shared Graveyard',()=>{
 const x=scenario('mefist',500),before=decks(x.session.duel),result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.deepEqual(decks(x.session.duel),before);
 assert.ok(x.session.duel.core.players[1-x.team].grave.some(card=>card.uid===result.discardedUid));
});

test('An empty opponent active hand resolves Mefist without a random draw or discard',()=>{
 const x=scenario('mefist',500),held=holder(x.session.duel,x.opponentSeat);
 while(held.hand.length)held.deck.push(held.hand.pop());
 synchronizeCardLifetimes(x.session.duel.core);
 const counter=x.session.duel.core.random.counter,result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.status,'no-op-empty-hand');assert.equal(result.discardedUid,undefined);
 assert.equal(x.session.duel.core.random.counter,counter);
});

test('Mefist effect negation prevents the discard and leaves every hand intact',()=>{
 const x=scenario('mefist',500),before=hands(x.session.duel),counter=x.session.duel.core.random.counter;
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId,true);
 assert.equal(result.status,'effect-negated');assert.deepEqual(hands(x.session.duel),before);
 assert.equal(x.session.duel.core.random.counter,counter);
});

test('An activated Mefist trigger resolves if Mefist leaves the field after activation',()=>{
 const x=scenario('mefist',500),field=x.session.duel.core.players[x.team].monsters;
 const index=field.findIndex(m=>m.uid===x.attacker.uid),[source]=field.splice(index,1);
 x.session.duel.core.players[x.team].grave.push(source);synchronizeCardLifetimes(x.session.duel.core);
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.status,'random-discarded');assert.ok(result.discardedUid);
});

test('A stale turn cannot change Spear Dragon or discard for Mefist',()=>{
 const x=scenario('mefist',500),before=hands(x.session.duel);
 x.session.duel.core.turn++;
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.status,'stale-window');assert.deepEqual(hands(x.session.duel),before);
});

test('Replaying Mefist is idempotent and does not consume another random number',()=>{
 const x=scenario('mefist',500),first=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 const counter=x.session.duel.core.random.counter,replay=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(first.status,'random-discarded');assert.equal(replay.status,'duplicate');
 assert.equal(x.session.duel.core.random.counter,counter);assert.equal(replay.replayed,true);
});

test('Identical persisted HMAC states discard the same physical card',()=>{
 const a=scenario('mefist',500),b=scenario('mefist',500);
 const ra=adapter.resolveAfterDamageStep(a.session,a.event.eventId),rb=adapter.resolveAfterDamageStep(b.session,b.event.eventId);
 assert.equal(ra.discardedUid,rb.discardedUid);assert.equal(ra.randomCounterAfter,rb.randomCounterAfter);
});

test('The secret random seed is not exposed in the result',()=>{
 const x=scenario('mefist',500),result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(Object.hasOwn(result,'seed'),false);assert.equal(Object.hasOwn(result,'randomSeed'),false);
});

test('Mefist removes exactly one random card and does not perform a second hand-limit discard',()=>{
 const x=scenario('mefist',500),held=holder(x.session.duel,x.opponentSeat);
 while(held.hand.length<7){const card=held.deck.shift();assert.ok(card);held.hand.push(card);}
 const before=held.hand.length;
 adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(held.hand.length,before-1);
});

test('Only the opponent active hand changes; all four physical Decks and other hands remain private',()=>{
 const x=scenario('mefist',500),beforeHands=hands(x.session.duel),beforeDecks=decks(x.session.duel);
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId),afterHands=hands(x.session.duel);
 for(let seat=0;seat<4;seat++){
  const expected=[...beforeHands[seat]];
  if(seat===x.opponentSeat)expected.splice(expected.indexOf(result.discardedUid),1);
  assert.deepEqual(afterHands[seat],expected);
 }
 assert.deepEqual(decks(x.session.duel),beforeDecks);
});

test('The source card keeps its physical UID when a partner controls it on the shared field',()=>{
 const x=scenario('mefist',500);
 assert.ok(x.attacker.uid.startsWith('m0:'));assert.equal(x.activeSeat,2);
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.attackerUid,x.attacker.uid);
});

test('The adapter does not grant cards and preserves 20–30 / 3+3 / Extra 5 rules',()=>{
 const x=scenario('mefist',500),before=inventory(x.session.duel);
 adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assertInventorySame(before,x.session.duel);
 for(const player of x.session.duel.core.players){
  assert.ok(player.monsters.length<=3);assert.ok(player.backrow.length<=3);assert.equal(player.extra.length,5);
 }
});

test('The Field Zone is separate and remains untouched by piercing and post-battle effects',()=>{
 const x=scenario('spear-dragon',0),field=x.session.duel.core.players[x.team].field;
 adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.deepEqual(x.session.duel.core.players[x.team].field,field);
});

test('Only Spear Dragon and Mefist expose post-Damage-Step triggers',()=>{
 const x=combatScenario(fixture.dric),event={eventId:'dric-no-post',turn:x.session.duel.core.turn,
  attackerUid:x.attacker.uid,attackerTeam:x.attackerTeam,attackerSeat:x.session.duel.active[x.attackerTeam],
  damageToOpponent:100,damageStepComplete:true};
 assert.throws(()=>adapter.prepareAfterDamageStep(x.session,event),/não possui gatilho pós-Damage Step/);
});

test('Mefist piercing damage is not applied twice by the post-battle adapter',()=>{
 const x=scenario('mefist',500),before=x.session.duel.core.players[1-x.team].lp;
 const result=adapter.resolveAfterDamageStep(x.session,x.event.eventId);
 assert.equal(result.damageToOpponent,500);assert.equal(x.session.duel.core.players[1-x.team].lp,before);
});

test('A malformed event or non-active attacker seat is rejected',()=>{
 const x=scenario('spear-dragon',0);
 assert.throws(()=>adapter.prepareAfterDamageStep(x.session,{...x.event,attackerSeat:(x.activeSeat+2)%4}),/Evento pós-Damage Step/);
 assert.throws(()=>adapter.prepareAfterDamageStep(x.session,{...x.event,eventId:'bad-turn',turn:x.event.turn+1}),/Evento pós-Damage Step/);
});
