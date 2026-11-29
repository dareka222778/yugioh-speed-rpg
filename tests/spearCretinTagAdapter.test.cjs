'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/spearCretinTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||(kind==='spell'&&card.field))return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',11),spellIds=unique('spell',4),trapIds=unique('trap',4);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
const fieldSpell=enabledCardIds.find(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field);
assert.equal(monsterIds.length,11);assert.equal(spellIds.length,4);assert.equal(trapIds.length,4);
assert.equal(fusionIds.length,5);assert.ok(fieldSpell);
const fixture={source:monsterIds[0],target0:monsterIds[1],target1:monsterIds[2],target2:monsterIds[3],
 target3:monsterIds[4],target4:monsterIds[5],target5:monsterIds[6],target6:monsterIds[7],
 target7:monsterIds[8],target8:monsterIds[9],target9:monsterIds[10],
 spell1:spellIds[0],spell2:spellIds[1],trap1:trapIds[0],trap2:trapIds[1],
 trap3:trapIds[2],trap4:trapIds[3],fieldSpell};
const mainDeck=[...monsterIds,...spellIds,...trapIds,fieldSpell];
assert.equal(mainDeck.length,20);
const definitions={
 [fixture.source]:{id:adapter.SPEAR_CRETIN_ID,name:'Spear Cretin',kind:'monster',effect:'spear-cretin'}
};
function lookup(id){return definitions[id];}
function playersWithDecks(cards=mainDeck,extra=fusionIds){
 return [0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...cards],extra:[...extra]}));
}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function takeCard(session,seat,id,zone='main'){
 const held=holder(session.duel,seat);
 const pool=zone==='extra'?(held.extra??[]):held.deck;
 let index=pool.findIndex(card=>card.id===id);
 if(index<0&&zone==='main'){const handIndex=held.hand.findIndex(card=>card.id===id);if(handIndex>=0)return held.hand.splice(handIndex,1)[0];}
 assert.ok(index>=0,'Carta física indisponível: '+seat+'/'+id+'/'+zone);
 return pool.splice(index,1)[0];
}
function addMonster(session,seat,team,id,options={}){
 const card=takeCard(session,seat,id),turn=session.duel.core.turn;
 const monster={...card,position:options.position??'atk',faceUp:options.faceUp??true,
  entered:turn,lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:seat%2};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function addToGrave(session,seat,team,id){
 const card=takeCard(session,seat,id);session.duel.core.players[team].grave.push(card);
 synchronizeCardLifetimes(session.duel.core);return card;
}
function addFusionToGrave(session,seat,properlySummoned){
 const card=takeCard(session,seat,fusionIds[0],'extra');
 session.duel.core.players[seat%2].grave.push({...card,...properlySummoned?{properlySummoned:true}:{}});
 synchronizeCardLifetimes(session.duel.core);return session.duel.core.players[seat%2].grave.at(-1);
}
function addBackrow(session,seat,team,id){
 const card=takeCard(session,seat,id);
 session.duel.core.players[team].backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 synchronizeCardLifetimes(session.duel.core);
}
function addField(session,seat,team){
 const card=takeCard(session,seat,fieldSpell);
 session.duel.core.players[team].field={...card,setTurn:session.duel.core.turn,faceUp:true,resolved:true};
 synchronizeCardLifetimes(session.duel.core);
}
function setup(options={}){
 const duel=createTagDuel(playersWithDecks(),{classic:true,first:options.first??0,seed:'m713-spear-cretin'});
 return adapter.createSpearCretinSession(duel,options.lookup??lookup);
}
function sendSourceToGrave(session,source,ownerSeat,options={}){
 const controllerTeam=session.duel.core.players.findIndex(player=>player.monsters.some(card=>card.uid===source.uid));
 assert.ok(controllerTeam>=0);
 const from=bindTarget(session.duel.core,source.uid);
 const player=session.duel.core.players[controllerTeam],index=player.monsters.findIndex(card=>card.uid===source.uid);
 const [card]=player.monsters.splice(index,1);
 session.duel.core.players[ownerSeat%2].grave.push(card);
 synchronizeCardLifetimes(session.duel.core);
 const to=bindTarget(session.duel.core,source.uid);
 assert.ok(from&&to);
 return {sourceBinding:from,graveBinding:to,wasFlippedFaceUp:options.wasFlippedFaceUp??true,
  reason:options.reason??'effect'};
}
function eventFor(session,source,ownerSeat,options={}){
 const movement=sendSourceToGrave(session,source,ownerSeat,options);
 return {eventId:options.eventId??'spear-cretin-send-1',sequence:options.sequence??1,
  turn:session.duel.core.turn,sourceUid:source.uid,...movement};
}
function scenario(options={}){
 const session=setup(options);
 const source=addMonster(session,options.sourceSeat??0,options.controllerTeam??0,fixture.source,{faceUp:true,position:'def'});
 const event=eventFor(session,source,options.ownerSeat??(options.sourceSeat??0),options);
 return {session,source,event};
}
function inventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}
function moveGraveCardToHand(session,team,uid,seat){
 const player=session.duel.core.players[team],index=player.grave.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);const [card]=player.grave.splice(index,1);
 holder(session.duel,seat).hand.push(card);synchronizeCardLifetimes(session.duel.core);return card;
}

test('Spear Cretin offers one revival choice to each shared team graveyard',()=>{
 const {session,source,event}=scenario();
 const own=addToGrave(session,2,0,fixture.target0),opponent=addToGrave(session,1,1,fixture.target1);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 assert.equal(prepared.status,'prepared');assert.equal(prepared.plan.sourceOwnerSeat,0);
 assert.equal(prepared.plan.sourceTeam,0);
 const options=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 assert.deepEqual(options.map(x=>x.team),[0,1]);
 assert.ok(options[0].targets.some(x=>x.uid===own.uid));
 assert.ok(options[1].targets.some(x=>x.uid===opponent.uid));
});

test('each team can choose one monster and select face-up ATK or face-down DEF',()=>{
 const {session,event}=scenario();
 const own=addToGrave(session,2,0,fixture.target0),opponent=addToGrave(session,1,1,fixture.target1);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const result=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:own.uid,position:'atk'},{team:1,uid:opponent.uid,position:'def'}
 ]);
 assert.equal(result.status,'resolved');assert.equal(result.summons.length,2);
 assert.equal(result.summons[0].faceUp,true);assert.equal(result.summons[0].position,'atk');
 assert.equal(result.summons[1].faceUp,false);assert.equal(result.summons[1].position,'def');
});

test('the source itself is eligible in its owner team graveyard',()=>{
 const {session,event,source}=scenario();
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const options=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 assert.ok(options[0].targets.some(x=>x.uid===source.uid));
 const result=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:source.uid,position:'def'}
 ]);
 assert.equal(result.summons[0].uid,source.uid);assert.equal(result.summons[0].ownerSeat,0);
});

test('a team with no eligible Graveyard monster does not need to choose',()=>{
 const {session,event}=scenario();
 const own=addToGrave(session,2,0,fixture.target0);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const options=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 assert.ok(options[0].targets.length>0);assert.equal(options[1].targets.length,0);
 const result=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:own.uid,position:'atk'}
 ]);
 assert.equal(result.summons.length,1);assert.equal(result.summons[0].team,0);
});

test('choice options are calculated at resolution time, not frozen at activation',()=>{
 const {session,event}=scenario(),prepared=adapter.prepareSpearCretinTrigger(session,event);
 assert.equal(adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId)[1].targets.length,0);
 const late=addToGrave(session,1,1,fixture.target1);
 const options=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 assert.ok(options[1].targets.some(x=>x.uid===late.uid));
 const result=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:session.duel.core.players[0].grave[0].uid,position:'def'},
  {team:1,uid:late.uid,position:'atk'}
 ]);
 assert.equal(result.status,'resolved');
});

test('a full team field cannot select a monster from its Graveyard',()=>{
 const {session,event}=scenario();
 const team1=[fixture.target1,fixture.target2,fixture.target3];
 for(const id of team1)addMonster(session,1,1,id);
 const target=addToGrave(session,1,1,fixture.target4);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const options=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 assert.equal(options[1].monsterZonesAvailable,0);assert.equal(options[1].targets.length,0);
 const own=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId)[0].targets[0];
 const result=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:own.uid,position:'atk'}
 ]);
 assert.equal(result.summons.length,1);assert.equal(result.summons[0].team,0);
 assert.ok(session.duel.core.players[1].grave.some(card=>card.uid===target.uid));
});

test('when both teams have no free Monster Zone, the trigger resolves without summons',()=>{
 const {session,event}=scenario();
 for(const id of [fixture.target1,fixture.target2,fixture.target3])addMonster(session,1,1,id);
 for(const id of [fixture.target4,fixture.target5,fixture.target6])addMonster(session,0,0,id);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const result=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[]);
 assert.equal(result.status,'no-summons');assert.equal(result.summons.length,0);
});

test('a source controlled by the opposing team returns to its physical owner team grave',()=>{
 const {session,source,event}=scenario({sourceSeat:0,controllerTeam:1,ownerSeat:0});
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 assert.equal(prepared.plan.sourceOwnerSeat,0);assert.equal(prepared.plan.sourceTeam,0);
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===source.uid));
 assert.equal(session.duel.core.players[1].grave.some(card=>card.uid===source.uid),false);
});

test('a card not flipped face-up before being sent to the Graveyard creates no trigger',()=>{
 const {session,event}=scenario({wasFlippedFaceUp:false});
 assert.equal(adapter.prepareSpearCretinTrigger(session,event).status,'no-trigger');
 assert.equal(Object.keys(session.pending).length,0);
});

test('a different card cannot create a Spear Cretin trigger',()=>{
 const {session,source,event}=scenario({lookup:()=>undefined});
 assert.equal(adapter.prepareSpearCretinTrigger(session,event).status,'no-trigger');
});

test('an invalid monsters-to-Graveyard lifetime transition is rejected',()=>{
 const {session,event}=scenario();
 assert.throws(()=>adapter.prepareSpearCretinTrigger(session,{...event,graveBinding:{...event.graveBinding,epoch:event.graveBinding.epoch+1}}),/transição física/);
});

test('a forged source UID binding is rejected',()=>{
 const {session,event}=scenario();
 assert.throws(()=>adapter.prepareSpearCretinTrigger(session,{...event,sourceBinding:{...event.sourceBinding,uid:'m1:forged'}}),/Evento ou transição/);
});

test('a non-monster card cannot be selected for revival',()=>{
 const {session,event}=scenario();
 const spell=addToGrave(session,2,0,fixture.spell1);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const options=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 assert.equal(options[0].targets.some(x=>x.uid===spell.uid),false);
});

test('an improperly summoned Fusion Monster is not eligible from the Graveyard',()=>{
 const {session,event}=scenario();
 const fusion=addFusionToGrave(session,0,false);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const options=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 assert.equal(options[0].targets.some(x=>x.uid===fusion.uid),false);
});

test('a properly summoned Fusion Monster remains eligible from the Graveyard',()=>{
 const {session,event}=scenario();
 const fusion=addFusionToGrave(session,0,true);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const options=adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 assert.equal(options[0].targets.some(x=>x.uid===fusion.uid),true);
});

test('a selected monster that leaves the Graveyard before resolution is rejected',()=>{
 const {session,event}=scenario(),target=addToGrave(session,2,0,fixture.target0);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 adapter.listSpearCretinChoiceOptions(session,prepared.plan.triggerId);
 moveGraveCardToHand(session,0,target.uid,2);
 assert.throws(()=>adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:target.uid,position:'atk'}
 ]),/não está mais no Cemitério/);
});

test('the source may leave the Graveyard after its trigger activates and the effect still resolves',()=>{
 const {session,event,source}=scenario(),target=addToGrave(session,1,1,fixture.target1);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 moveGraveCardToHand(session,0,source.uid,0);
 const result=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:1,uid:target.uid,position:'def'}
 ]);
 assert.equal(result.status,'resolved');assert.equal(result.summons.length,1);
});

test('effect negation prevents both teams from receiving a summon plan',()=>{
 const {session,event}=scenario(),target=addToGrave(session,1,1,fixture.target1);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 const result=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:session.duel.core.players[0].grave[0].uid,position:'atk'},
  {team:1,uid:target.uid,position:'atk'}
 ],true);
 assert.equal(result.status,'effect-negated');assert.equal(result.summons.length,0);
});

test('a turn change makes the prepared trigger stale',()=>{
 const {session,event}=scenario(),prepared=adapter.prepareSpearCretinTrigger(session,event);
 session.duel.core.turn++;
 assert.equal(adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[]).status,'stale-turn');
});

test('replaying the same send event is idempotent',()=>{
 const {session,event}=scenario();
 assert.equal(adapter.prepareSpearCretinTrigger(session,event).status,'prepared');
 assert.equal(adapter.prepareSpearCretinTrigger(session,event).status,'duplicate');
 assert.equal(Object.keys(session.pending).length,1);
});

test('replaying an event id with a different cause is rejected',()=>{
 const {session,event}=scenario();
 adapter.prepareSpearCretinTrigger(session,event);
 assert.throws(()=>adapter.prepareSpearCretinTrigger(session,{...event,reason:'battle'}),/Replay divergente/);
});

test('duplicate resolution returns the original receipt',()=>{
 const {session,event}=scenario(),prepared=adapter.prepareSpearCretinTrigger(session,event);
 const own=session.duel.core.players[0].grave[0];
 const first=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:own.uid,position:'def'}
 ]);
 const second=adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:own.uid,position:'def'}
 ]);
 assert.equal(first.status,'resolved');assert.equal(second.status,'duplicate');
 assert.equal(second.originalStatus,'resolved');assert.equal(second.replayed,true);
});

test('event sequences must increase monotonically',()=>{
 const {session,source,event}=scenario({sequence:2});
 adapter.prepareSpearCretinTrigger(session,event);
 const nextSource=addMonster(session,2,0,fixture.target2);
 const nextEvent=eventFor(session,nextSource,2,{eventId:'older-spear-event',sequence:1});
 assert.throws(()=>adapter.prepareSpearCretinTrigger(session,nextEvent),/Sequência/);
});

test('a team cannot select two monsters for one shared field',()=>{
 const {session,event}=scenario(),prepared=adapter.prepareSpearCretinTrigger(session,event);
 const own=session.duel.core.players[0].grave[0];
 const second=addToGrave(session,2,0,fixture.target0);
 assert.throws(()=>adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:own.uid,position:'atk'},{team:0,uid:second.uid,position:'def'}
 ]),/duplicidade/);
});

test('an invalid position is rejected',()=>{
 const {session,event}=scenario(),prepared=adapter.prepareSpearCretinTrigger(session,event);
 const own=session.duel.core.players[0].grave[0];
 assert.throws(()=>adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[
  {team:0,uid:own.uid,position:'set'}
 ]),/posição/);
});

test('the Field Zone is separate from the three Spell/Trap Zones',()=>{
 const {session,event}=scenario();
 addField(session,0,0);
 addBackrow(session,0,0,fixture.trap1);addBackrow(session,0,0,fixture.trap2);addBackrow(session,0,0,fixture.trap3);
 assert.equal(adapter.prepareSpearCretinTrigger(session,event).status,'prepared');
});

test('four monsters in one team field violate the three-zone limit',()=>{
 const {session,event}=scenario();
 for(const id of [fixture.target0,fixture.target1,fixture.target2,fixture.target3])addMonster(session,0,0,id);
 assert.throws(()=>adapter.prepareSpearCretinTrigger(session,event),/limite de zonas|zonas 3\+3/);
});

test('four backrow cards violate the three Spell/Trap Zone limit',()=>{
 const {session,event}=scenario();
 for(const id of [fixture.trap1,fixture.trap2,fixture.trap3,fixture.trap4])addBackrow(session,0,0,id);
 assert.throws(()=>adapter.prepareSpearCretinTrigger(session,event),/limite de zonas|zonas 3\+3/);
});

test('a seven-card hand is preserved until the End Phase check',()=>{
 const session=setup(),held=holder(session.duel,0);
 while(held.hand.length<7){
  const card=held.deck.shift();assert.ok(card);held.hand.push(card);synchronizeCardLifetimes(session.duel.core);
 }
 assert.equal(held.hand.length,7);
 const source=addMonster(session,2,0,fixture.source),event=eventFor(session,source,2);
 const prepared=adapter.prepareSpearCretinTrigger(session,event);
 assert.equal(prepared.status,'prepared');assert.equal(held.hand.length,7);
});

test('the classic format rejects a nineteen-card Main Deck',()=>{
 assert.throws(()=>createTagDuel(playersWithDecks(mainDeck.slice(1)),{classic:true,seed:'m713-short-deck'}),/20 a 30|20/);
});

test('the classic format rejects an Extra Deck larger than five',()=>{
 assert.throws(()=>createTagDuel(playersWithDecks(mainDeck,[...fusionIds,fusionIds[0]]),{classic:true,seed:'m713-extra-six'}),/máximo|cinco|5/);
});

test('resolving the adapter never moves or grants physical inventory',()=>{
 const {session,event}=scenario(),before=inventory(session.duel),prepared=adapter.prepareSpearCretinTrigger(session,event);
 const own=session.duel.core.players[0].grave[0];
 adapter.resolveSpearCretinTrigger(session,prepared.plan.triggerId,[{team:0,uid:own.uid,position:'atk'}]);
 assert.deepEqual(inventory(session.duel),before);
});
