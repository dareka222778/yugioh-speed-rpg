'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/darkJeroidTagAdapter');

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
const fixture={dark:monsterIds[0],target:monsterIds[1],target2:monsterIds[2],target3:monsterIds[3],
 target4:monsterIds[4],target5:monsterIds[5],target6:monsterIds[6],target7:monsterIds[7],
 spell1:spellIds[0],spell2:spellIds[1],spell3:spellIds[2],spell4:spellIds[3],
 trap1:trapIds[0],trap2:trapIds[1],trap3:trapIds[2],trap4:trapIds[3],fieldSpell};
const mainDeck=[...monsterIds,...spellIds,...trapIds,fieldSpell];
assert.equal(mainDeck.length,20);
const definitions={
 [fixture.dark]:{id:adapter.DARK_JEROID_ID,name:'Dark Jeroid',kind:'monster',effect:'dark-jeroid'}
};
function lookup(id){return definitions[id];}
function playersWithDecks(cards=mainDeck,extra=fusionIds){
 return [0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...cards],extra:[...extra]}));
}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function takeCard(session,seat,id){
 const held=holder(session.duel,seat);
 let pool=held.deck,index=pool.findIndex(card=>card.id===id);
 if(index<0){pool=held.hand;index=pool.findIndex(card=>card.id===id);}
 assert.ok(index>=0,'Carta física indisponível: '+seat+'/'+id);
 const [card]=pool.splice(index,1);return card;
}
function addMonster(session,seat,team,id,options={}){
 const card=takeCard(session,seat,id),turn=session.duel.core.turn;
 const monster={...card,position:options.position??'atk',faceUp:options.faceUp??true,
  entered:turn,lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function addBackrow(session,seat,team,id,faceUp=false){
 const card=takeCard(session,seat,id);
 const backrow={...card,setTurn:session.duel.core.turn,faceUp,resolved:faceUp};
 session.duel.core.players[team].backrow.push(backrow);
 synchronizeCardLifetimes(session.duel.core);return backrow;
}
function addField(session,seat,team){
 const card=takeCard(session,seat,fixture.fieldSpell);
 session.duel.core.players[team].field={...card,setTurn:session.duel.core.turn,faceUp:true,resolved:true};
 synchronizeCardLifetimes(session.duel.core);return session.duel.core.players[team].field;
}
function setup(options={}){
 const duel=createTagDuel(playersWithDecks(),{classic:true,first:options.first??0,seed:'m712-dark-jeroid'});
 return adapter.createDarkJeroidSession(duel,options.lookup??lookup,options.isNegated??(()=>false),options.canAffect??(()=>true));
}
function eventFor(session,source,target,options={}){
 const sourceBinding=bindTarget(session.duel.core,source.uid),targetBinding=bindTarget(session.duel.core,target.uid);
 assert.ok(sourceBinding&&targetBinding);
 return {eventId:options.eventId??'summon-dark-jeroid-1',sequence:options.sequence??1,
  turn:session.duel.core.turn,summonType:options.summonType??'normal',
  sourceUid:source.uid,sourceBinding,targetUid:target.uid,targetBinding};
}
function scenario(options={}){
 const session=setup(options);
 const source=addMonster(session,options.sourceSeat??0,0,fixture.dark);
 const target=addMonster(session,options.targetSeat??1,options.targetTeam??1,options.targetId??fixture.target);
 const event=eventFor(session,source,target,options);
 return {session,source,target,event};
}
function moveMonsterToGrave(session,team,monster){
 const player=session.duel.core.players[team],index=player.monsters.findIndex(card=>card.uid===monster.uid);
 assert.ok(index>=0);const [card]=player.monsters.splice(index,1);player.grave.push(card);
 synchronizeCardLifetimes(session.duel.core);return card;
}
function returnMonsterToField(session,team,card){
 const player=session.duel.core.players[team],index=player.grave.findIndex(item=>item.uid===card.uid);
 assert.ok(index>=0);const [returned]=player.grave.splice(index,1);
 player.monsters.push(returned);synchronizeCardLifetimes(session.duel.core);return returned;
}
function inventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}

test('Dark Jeroid targets an opposing face-up monster and returns a while-face-up -800 ATK plan',()=>{
 const {session,source,target,event}=scenario(),before=inventory(session.duel);
 const prepared=adapter.prepareDarkJeroidSummon(session,event);
 assert.equal(prepared.status,'prepared');assert.equal(prepared.plan.sourceTeam,0);assert.equal(prepared.plan.targetTeam,1);
 assert.equal(prepared.plan.targetUid,target.uid);assert.equal(prepared.plan.atkDelta,-800);
 assert.equal(prepared.plan.duration,'while-face-up');
 const result=adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId);
 assert.equal(result.status,'resolved');assert.equal(result.modifier.atkDelta,-800);
 assert.equal(result.modifier.duration,'while-face-up');assert.equal(target.atkBoost,0);
 assert.deepEqual(inventory(session.duel),before);
});

test('Dark Jeroid may target a face-up monster controlled by its own team',()=>{
 const {session,source}=scenario({targetTeam:0,targetSeat:2,targetId:fixture.target});
 const target=addMonster(session,2,0,fixture.target2);
 const event=eventFor(session,source,target,{eventId:'ally-target'});
 const prepared=adapter.prepareDarkJeroidSummon(session,event);
 assert.equal(prepared.plan.targetTeam,0);
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'resolved');
});

test('Dark Jeroid may target itself because the text does not say another monster',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.dark);
 const event=eventFor(session,source,source,{eventId:'self-target'});
 const prepared=adapter.prepareDarkJeroidSummon(session,event);
 assert.equal(prepared.plan.targetUid,source.uid);
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'resolved');
});

test('Normal, Flip and Special Summon events are accepted',()=>{
 for(const summonType of ['normal','flip','special']){
  const {session,source,target}=scenario({first:0});
  const event=eventFor(session,source,target,{eventId:'summon-'+summonType,summonType});
  assert.equal(adapter.prepareDarkJeroidSummon(session,event).status,'prepared');
 }
});

test('a negated Dark Jeroid does not create a trigger at activation',()=>{
 const {session,source,target,event}=scenario({isNegated:()=>true});
 assert.equal(adapter.prepareDarkJeroidSummon(session,event).status,'no-trigger');
 assert.equal(Object.keys(session.pending).length,0);
});

test('a source that is not Dark Jeroid cannot create this trigger',()=>{
 const {session,source,target,event}=scenario({lookup:()=>undefined});
 assert.equal(adapter.prepareDarkJeroidSummon(session,event).status,'no-trigger');
});

test('a face-down target is rejected before trigger preparation',()=>{
 const {session,source,target,event}=scenario();
 target.faceUp=false;
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,event),/face-up/);
});

test('a face-down source is rejected before trigger preparation',()=>{
 const {session,source,target,event}=scenario();
 source.faceUp=false;
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,event),/face-up/);
});

test('a source with an obsolete zone epoch is rejected',()=>{
 const {session,source,target,event}=scenario();
 const moved=moveMonsterToGrave(session,0,source);returnMonsterToField(session,0,moved);
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,event),/binding atual/);
});

test('a target with an obsolete zone epoch is rejected',()=>{
 const {session,source,target,event}=scenario();
 const moved=moveMonsterToGrave(session,1,target);returnMonsterToField(session,1,moved);
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,event),/Alvo Dark Jeroid/);
});

test('removing the source before resolution makes the prepared trigger stale',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareDarkJeroidSummon(session,event);
 moveMonsterToGrave(session,0,source);
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'stale-source');
});

test('removing the target before resolution does not retarget another monster',()=>{
 const {session,source,target,event}=scenario();
 const other=addMonster(session,2,1,fixture.target2);
 const prepared=adapter.prepareDarkJeroidSummon(session,event);
 moveMonsterToGrave(session,1,target);
 const result=adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId);
 assert.equal(result.status,'stale-target');assert.equal(result.modifier,undefined);assert.notEqual(other.uid,target.uid);
});

test('a target that turns face-down before resolution is no longer eligible',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareDarkJeroidSummon(session,event);
 target.faceUp=false;
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'stale-target');
});

test('a target that leaves and returns to the field has a new lifetime and is stale',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareDarkJeroidSummon(session,event);
 const moved=moveMonsterToGrave(session,1,target);returnMonsterToField(session,1,moved);
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'stale-target');
});

test('a source that turns face-down before resolution is stale',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareDarkJeroidSummon(session,event);
 source.faceUp=false;
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'stale-source');
});

test('a source effect negated after trigger preparation does not apply',()=>{
 let negated=false;
 const {session,source,target,event}=scenario({isNegated:()=>negated});
 const prepared=adapter.prepareDarkJeroidSummon(session,event);negated=true;
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'effect-negated');
});

test('an explicitly negated resolution returns no modifier',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareDarkJeroidSummon(session,event);
 const result=adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId,true);
 assert.equal(result.status,'effect-negated');assert.equal(result.modifier,undefined);
});

test('a target unaffected by monster effects receives no modifier',()=>{
 const {session,source,target,event}=scenario({canAffect:()=>false});
 const prepared=adapter.prepareDarkJeroidSummon(session,event);
 const result=adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId);
 assert.equal(result.status,'target-unaffected');assert.equal(result.modifier,undefined);
});

test('a turn change makes the prepared trigger stale',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareDarkJeroidSummon(session,event);
 session.duel.core.turn++;
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'stale-turn');
});

test('replaying the same event is idempotent and creates no second plan',()=>{
 const {session,source,target,event}=scenario();
 assert.equal(adapter.prepareDarkJeroidSummon(session,event).status,'prepared');
 assert.equal(adapter.prepareDarkJeroidSummon(session,event).status,'duplicate');
 assert.equal(Object.keys(session.pending).length,1);
});

test('replaying an event id with a different target is rejected',()=>{
 const {session,source,target,event}=scenario();
 adapter.prepareDarkJeroidSummon(session,event);
 const other=addMonster(session,2,1,fixture.target2);
 const divergent=eventFor(session,source,other,{eventId:event.eventId});
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,divergent),/Replay divergente/);
});

test('replaying a resolved trigger returns the original receipt without a second modifier',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareDarkJeroidSummon(session,event);
 const first=adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId);
 const second=adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId);
 assert.equal(first.status,'resolved');assert.equal(second.status,'duplicate');
 assert.equal(second.originalStatus,'resolved');assert.equal(second.replayed,true);
});

test('event sequences must increase monotonically',()=>{
 const {session,source,target,event}=scenario({sequence:2});
 adapter.prepareDarkJeroidSummon(session,event);
 const other=addMonster(session,2,0,fixture.target2);
 const next=eventFor(session,source,other,{eventId:'older-sequence',sequence:1});
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,next),/Sequência/);
});

test('an unsupported summon type is rejected',()=>{
 const {session,source,target,event}=scenario();
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,{...event,summonType:'set'}),/Evento ou binding/);
});

test('a forged target binding is rejected',()=>{
 const {session,source,target,event}=scenario();
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,{...event,targetBinding:{...event.targetBinding,epoch:event.targetBinding.epoch+1}}),/Alvo Dark Jeroid/);
});

test('a seven-card hand is preserved until the End Phase check',()=>{
 const session=setup(),held=holder(session.duel,0);
 while(held.hand.length<7){
  const card=held.deck.shift();assert.ok(card);held.hand.push(card);synchronizeCardLifetimes(session.duel.core);
 }
 assert.equal(held.hand.length,7);
 const source=addMonster(session,2,0,fixture.dark),target=addMonster(session,1,1,fixture.target);
 const event=eventFor(session,source,target,{eventId:'seven-card-hand'});
 const prepared=adapter.prepareDarkJeroidSummon(session,event);
 assert.equal(adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId).status,'resolved');
 assert.equal(held.hand.length,7);
});

test('the Field Zone remains separate from three Spell/Trap Zones',()=>{
 const session=setup();
 addField(session,0,0);
 addBackrow(session,0,0,fixture.trap1);addBackrow(session,0,0,fixture.trap2);addBackrow(session,0,0,fixture.trap3);
 const source=addMonster(session,0,0,fixture.dark),target=addMonster(session,1,1,fixture.target);
 const event=eventFor(session,source,target,{eventId:'field-zone-separate'});
 assert.equal(adapter.prepareDarkJeroidSummon(session,event).status,'prepared');
});

test('four monsters in one shared team field violate the three-zone limit',()=>{
 const session=setup();
 addMonster(session,0,0,fixture.dark);addMonster(session,0,0,fixture.target);
 addMonster(session,0,0,fixture.target2);addMonster(session,0,0,fixture.target3);
 const target=addMonster(session,1,1,fixture.target4);
 const source=session.duel.core.players[0].monsters[0];
 const event=eventFor(session,source,target,{eventId:'four-monster-zones'});
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,event),/limite de zonas|zonas 3\+3/);
});

test('four backrow cards violate the three Spell/Trap Zone limit',()=>{
 const session=setup();
 addBackrow(session,0,0,fixture.trap1);addBackrow(session,0,0,fixture.trap2);
 addBackrow(session,0,0,fixture.trap3);addBackrow(session,0,0,fixture.trap4);
 const source=addMonster(session,0,0,fixture.dark),target=addMonster(session,1,1,fixture.target);
 const event=eventFor(session,source,target,{eventId:'four-backrow-zones'});
 assert.throws(()=>adapter.prepareDarkJeroidSummon(session,event),/limite de zonas|zonas 3\+3/);
});

test('the classic format rejects a nineteen-card Main Deck',()=>{
 const cards=mainDeck.slice(1);
 assert.equal(cards.length,19);
 assert.throws(()=>createTagDuel(playersWithDecks(cards),{classic:true,seed:'m712-short-deck'}),/20 a 30|20/);
});

test('the classic format rejects an Extra Deck larger than five',()=>{
 const six=[...fusionIds,fusionIds[0]];
 assert.throws(()=>createTagDuel(playersWithDecks(mainDeck,six),{classic:true,seed:'m712-extra-six'}),/máximo|cinco|5/);
});

test('resolution preserves every physical UID and card id',()=>{
 const {session,source,target,event}=scenario(),before=inventory(session.duel);
 const prepared=adapter.prepareDarkJeroidSummon(session,event);
 adapter.resolveDarkJeroidSummon(session,prepared.plan.triggerId);
 assert.deepEqual(inventory(session.duel),before);
});
