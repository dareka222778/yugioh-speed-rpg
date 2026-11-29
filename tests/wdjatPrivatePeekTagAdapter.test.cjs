'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createTagDuel,tagInventory,publicTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/wdjatPrivatePeekTagAdapter');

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
const fixture={source:monsterIds[0],setMonster:monsterIds[1],otherMonster:monsterIds[2],
 monster3:monsterIds[3],monster4:monsterIds[4],monster5:monsterIds[5],monster6:monsterIds[6],
 monster7:monsterIds[7],monster8:monsterIds[8],monster9:monsterIds[9],monster10:monsterIds[10],
 spell1:spellIds[0],spell2:spellIds[1],trap1:trapIds[0],trap2:trapIds[1],trap3:trapIds[2],trap4:trapIds[3],fieldSpell};
const mainDeck=[...monsterIds,...spellIds,...trapIds,fieldSpell];
assert.equal(mainDeck.length,20);
const definitions={
 [fixture.source]:{id:adapter.WDJAT_ID,name:'A Man with Wdjat',kind:'monster',effect:'wdjat-private-peek'}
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
 const held=holder(session.duel,seat),pool=zone==='extra'?(held.extra??[]):held.deck;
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
function addSetMonster(session,seat,team,id){
 return addMonster(session,seat,team,id,{position:'def',faceUp:false});
}
function addSetTrap(session,seat,team,id){
 const card=takeCard(session,seat,id),backrow={...card,setTurn:session.duel.core.turn,faceUp:false,resolved:false};
 session.duel.core.players[team].backrow.push(backrow);synchronizeCardLifetimes(session.duel.core);return backrow;
}
function addSetField(session,seat,team){
 const card=takeCard(session,seat,fieldSpell),field={...card,setTurn:session.duel.core.turn,faceUp:false,resolved:false};
 session.duel.core.players[team].field=field;synchronizeCardLifetimes(session.duel.core);return field;
}
function setup(options={}){
 const duel=createTagDuel(playersWithDecks(),{classic:true,first:options.first??0,seed:'m714-wdjat'});
 return adapter.createWdjatSession(duel,options.lookup??lookup,options.isNegated??(()=>false));
}
function eventFor(session,source,options={}){
 const sourceBinding=bindTarget(session.duel.core,source.uid);assert.ok(sourceBinding);
 const phaseType=options.phaseType??'normal-summon';
 return {eventId:options.eventId??'wdjat-normal-summon-1',sequence:options.sequence??1,
  turn:session.duel.core.turn,phaseType,summonType:phaseType==='normal-summon'?'normal':'none',
  sourceUid:source.uid,sourceBinding,viewerSeat:options.viewerSeat??session.duel.active[0]};
}
function scenario(options={}){
 const session=setup(options),source=addMonster(session,options.sourceSeat??0,options.sourceTeam??0,fixture.source);
 const target=options.targetType==='monster'
  ?addSetMonster(session,1,1,fixture.setMonster)
  :options.targetType==='field'?addSetField(session,1,1):addSetTrap(session,1,1,fixture.trap1);
 const event=eventFor(session,source,options);
 return {session,source,target,event};
}
function inventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}
function moveToGrave(session,team,collection,card){
 const pool=session.duel.core.players[team][collection],index=pool.findIndex(item=>item.uid===card.uid);
 assert.ok(index>=0);const [moved]=pool.splice(index,1);session.duel.core.players[team].grave.push(moved);
 synchronizeCardLifetimes(session.duel.core);return moved;
}

test('Normal Summon peeks a Set Trap privately and restores the original face-down state',()=>{
 const {session,source,target,event}=scenario(),publicBefore=JSON.stringify(publicTagDuel(session.duel)),before=inventory(session.duel);
 const prepared=adapter.prepareWdjatPeek(session,event);
 assert.equal(prepared.status,'prepared');
 const options=adapter.listWdjatSetOptions(session,prepared.plan.triggerId);
 assert.ok(options.some(option=>option.uid===target.uid));
 assert.equal(Object.hasOwn(options[0],'cardId'),false);assert.equal(Object.hasOwn(options[0],'id'),false);
 const result=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 assert.equal(result.status,'resolved');assert.equal(result.privateReveal.viewerSeat,0);
 assert.equal(result.privateReveal.targetUid,target.uid);assert.equal(result.privateReveal.cardId,fixture.trap1);
 assert.equal(result.privateReveal.faceUp,false);assert.equal(result.privateReveal.publiclyVisible,false);
 assert.equal(result.privateReveal.restoreToOriginalPosition,true);
 assert.equal(target.faceUp,false);assert.equal(target.setTurn,session.duel.core.turn);
 assert.equal(JSON.stringify(publicTagDuel(session.duel)),publicBefore);
 assert.deepEqual(inventory(session.duel),before);
});

test('A Man with Wdjat can inspect a face-down monster Set on the opponent field',()=>{
 const {session,source,target,event}=scenario({targetType:'monster'});
 const prepared=adapter.prepareWdjatPeek(session,event);
 const result=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 assert.equal(result.privateReveal.zone,'monsters');assert.equal(result.privateReveal.originalPosition,'def');
 assert.equal(result.privateReveal.cardId,fixture.setMonster);assert.equal(target.faceUp,false);
});

test('A Man with Wdjat can inspect a face-down Field Spell in the separate Field Zone',()=>{
 const {session,source,target,event}=scenario({targetType:'field'});
 const prepared=adapter.prepareWdjatPeek(session,event);
 const result=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 assert.equal(result.privateReveal.zone,'field');assert.equal(result.privateReveal.originalPosition,'field');
 assert.equal(result.privateReveal.cardId,fieldSpell);assert.equal(target.faceUp,false);
});

test('the Set-card list contains only opaque UIDs and zones, never hidden identities',()=>{
 const {session,source,target,event}=scenario();
 const prepared=adapter.prepareWdjatPeek(session,event);
 const options=adapter.listWdjatSetOptions(session,prepared.plan.triggerId);
 assert.ok(options.length>0);
 for(const option of options){
  assert.equal(Object.hasOwn(option,'cardId'),false);assert.equal(Object.hasOwn(option,'name'),false);
  assert.ok(['monsters','backrow','field'].includes(option.zone));
 }
});

test('a Set card on the source team field is not a valid opponent-side choice',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.source),own=addSetTrap(session,0,0,fixture.trap1);
 const event=eventFor(session,source),prepared=adapter.prepareWdjatPeek(session,event);
 assert.equal(adapter.listWdjatSetOptions(session,prepared.plan.triggerId).some(x=>x.uid===own.uid),false);
});

test('the private reveal is addressed only to the active physical viewer seat',()=>{
 const {session,source,target,event}=scenario();
 const prepared=adapter.prepareWdjatPeek(session,event);
 const result=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 assert.equal(result.privateReveal.viewerSeat,session.duel.active[0]);
 assert.equal(result.privateReveal.viewerSeat,0);
 assert.equal(Object.hasOwn(result.privateReveal,'visibleToAll'),false);
 assert.equal(Object.hasOwn(result.privateReveal,'public'),false);
});

test('a teammate who is not the active physical seat cannot receive the peek payload',()=>{
 const {session,source,target,event}=scenario();
 const prepared=adapter.prepareWdjatPeek(session,{...event,viewerSeat:2});
 assert.equal(prepared.status,'no-trigger');
});

test('the opponent physical seat cannot be the viewer of this team effect',()=>{
 const {session,source,target,event}=scenario();
 const prepared=adapter.prepareWdjatPeek(session,{...event,viewerSeat:1});
 assert.equal(prepared.status,'no-trigger');
});

test('a source negated before the trigger does not reveal hidden information',()=>{
 const {session,source,target,event}=scenario({isNegated:()=>true});
 assert.equal(adapter.prepareWdjatPeek(session,event).status,'no-trigger');
 assert.equal(Object.keys(session.pending).length,0);
});

test('a source negated after preparation produces no private reveal',()=>{
 let negated=false;
 const {session,source,target,event}=scenario({isNegated:()=>negated});
 const prepared=adapter.prepareWdjatPeek(session,event);negated=true;
 const result=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 assert.equal(result.status,'effect-negated');assert.equal(result.privateReveal,undefined);
});

test('an explicitly negated resolution produces no private reveal',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareWdjatPeek(session,event);
 const result=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid,true);
 assert.equal(result.status,'effect-negated');assert.equal(result.privateReveal,undefined);
});

test('a face-down source cannot activate the peek effect',()=>{
 const {session,source,target,event}=scenario();source.faceUp=false;
 assert.throws(()=>adapter.prepareWdjatPeek(session,event),/face-up/);
});

test('a source with an obsolete field epoch cannot prepare the effect',()=>{
 const {session,source,target,event}=scenario();
 moveToGrave(session,0,'monsters',source);
 assert.throws(()=>adapter.prepareWdjatPeek(session,event),/binding atual/);
});

test('a source that leaves the field before resolution becomes stale',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareWdjatPeek(session,event);
 moveToGrave(session,0,'monsters',source);
 assert.equal(adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid).status,'stale-source');
});

test('a source that turns face-down before resolution becomes stale',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareWdjatPeek(session,event);
 source.faceUp=false;
 assert.equal(adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid).status,'stale-source');
});

test('a target that turns face-up before resolution is no longer a Set card',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareWdjatPeek(session,event);
 adapter.listWdjatSetOptions(session,prepared.plan.triggerId);target.faceUp=true;
 assert.equal(adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid).status,'stale-target');
});

test('a target that leaves the field before resolution is stale and is not retargeted',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareWdjatPeek(session,event);
 adapter.listWdjatSetOptions(session,prepared.plan.triggerId);moveToGrave(session,1,'backrow',target);
 assert.equal(adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid).status,'stale-target');
});

test('a target that leaves and returns with the same UID has a new lifetime',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareWdjatPeek(session,event);
 adapter.listWdjatSetOptions(session,prepared.plan.triggerId);const moved=moveToGrave(session,1,'backrow',target);
 session.duel.core.players[1].backrow.push(moved);synchronizeCardLifetimes(session.duel.core);
 assert.equal(adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid).status,'stale-target');
});

test('a turn change makes the pending peek stale',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareWdjatPeek(session,event);
 session.duel.core.turn++;
 assert.equal(adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid).status,'stale-turn');
});

test('Standby Phase trigger is available while the source remains face-up',()=>{
 const {session,source,target}=scenario();
 session.duel.core.phase='standby';
 const event=eventFor(session,source,{phaseType:'standby',eventId:'wdjat-standby-1'});
 const prepared=adapter.prepareWdjatPeek(session,event);
 assert.equal(prepared.status,'prepared');assert.equal(prepared.plan.phaseType,'standby');
});

test('Standby Phase trigger is unavailable outside the Standby Phase',()=>{
 const {session,source,target}=scenario();
 session.duel.core.phase='main1';
 const event=eventFor(session,source,{phaseType:'standby',eventId:'wdjat-standby-invalid'});
 assert.equal(adapter.prepareWdjatPeek(session,event).status,'no-trigger');
});

test('Standby Phase trigger is available only on the source team turn',()=>{
 const {session,source,target}=scenario();
 session.duel.core.phase='standby';session.duel.core.current=1;
 const event=eventFor(session,source,{phaseType:'standby',eventId:'wdjat-wrong-team'});
 assert.equal(adapter.prepareWdjatPeek(session,event).status,'no-trigger');
});

test('a source can use its Standby Phase peek only once in the same turn',()=>{
 const {session,source,target}=scenario();
 session.duel.core.phase='standby';
 const first=eventFor(session,source,{phaseType:'standby',eventId:'wdjat-standby-first'});
 assert.equal(adapter.prepareWdjatPeek(session,first).status,'prepared');
 const second=eventFor(session,source,{phaseType:'standby',eventId:'wdjat-standby-second',sequence:2});
 assert.equal(adapter.prepareWdjatPeek(session,second).status,'no-trigger');
});

test('a new turn permits the next Standby Phase peek',()=>{
 const {session,source,target}=scenario();
 session.duel.core.phase='standby';
 const first=eventFor(session,source,{phaseType:'standby',eventId:'wdjat-standby-first'});
 adapter.prepareWdjatPeek(session,first);
 session.duel.core.turn++;session.duel.core.phase='standby';
 const second=eventFor(session,source,{phaseType:'standby',eventId:'wdjat-standby-next-turn',sequence:2});
 assert.equal(adapter.prepareWdjatPeek(session,second).status,'prepared');
});

test('Normal Summon trigger rejects a Special Summon event',()=>{
 const {session,source,target,event}=scenario();
 assert.throws(()=>adapter.prepareWdjatPeek(session,{...event,summonType:'special'}),/Evento ou binding/);
});

test('a Standby Phase event must not claim a Normal Summon',()=>{
 const {session,source,target}=scenario();
 session.duel.core.phase='standby';
 const event=eventFor(session,source,{phaseType:'standby',eventId:'wdjat-standby-bad-summon'});
 assert.throws(()=>adapter.prepareWdjatPeek(session,{...event,summonType:'normal'}),/Evento ou binding/);
});

test('if no Set card exists, resolution returns no-target without revealing anything',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.source);
 const event=eventFor(session,source),prepared=adapter.prepareWdjatPeek(session,event);
 adapter.listWdjatSetOptions(session,prepared.plan.triggerId);
 const result=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,'m1:missing');
 assert.equal(result.status,'no-target');assert.equal(result.privateReveal,undefined);
});

test('the same event replay is idempotent',()=>{
 const {session,source,target,event}=scenario();
 assert.equal(adapter.prepareWdjatPeek(session,event).status,'prepared');
 assert.equal(adapter.prepareWdjatPeek(session,event).status,'duplicate');
 assert.equal(Object.keys(session.pending).length,1);
});

test('replaying an event id with a different viewer is rejected',()=>{
 const {session,source,target,event}=scenario();
 adapter.prepareWdjatPeek(session,event);
 assert.throws(()=>adapter.prepareWdjatPeek(session,{...event,viewerSeat:2}),/Replay divergente/);
});

test('replaying a resolved peek returns a duplicate receipt without revealing twice',()=>{
 const {session,source,target,event}=scenario(),prepared=adapter.prepareWdjatPeek(session,event);
 const first=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 const second=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 assert.equal(first.status,'resolved');assert.equal(second.status,'duplicate');
 assert.equal(second.originalStatus,'resolved');assert.equal(second.replayed,true);
});

test('event sequences must increase monotonically',()=>{
 const {session,source,target,event}=scenario({sequence:2});
 adapter.prepareWdjatPeek(session,event);
 const other=addMonster(session,2,0,fixture.otherMonster);
 const next=eventFor(session,other,{eventId:'wdjat-older-sequence',sequence:1});
 assert.throws(()=>adapter.prepareWdjatPeek(session,next),/Sequência/);
});

test('a seven-card hand remains intact until the End Phase check',()=>{
 const session=setup(),held=holder(session.duel,0);
 while(held.hand.length<7){const card=held.deck.shift();assert.ok(card);held.hand.push(card);synchronizeCardLifetimes(session.duel.core);}
 const source=addMonster(session,2,0,fixture.source),target=addSetTrap(session,1,1,fixture.trap1);
 const event=eventFor(session,source),prepared=adapter.prepareWdjatPeek(session,event);
 const result=adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 assert.equal(result.status,'resolved');assert.equal(held.hand.length,7);
});

test('the Field Zone remains separate from three Spell/Trap Zones',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.source);
 addSetField(session,1,1);addSetTrap(session,1,1,fixture.trap1);addSetTrap(session,1,1,fixture.trap2);addSetTrap(session,1,1,fixture.trap3);
 const event=eventFor(session,source),prepared=adapter.prepareWdjatPeek(session,event);
 assert.equal(adapter.resolveWdjatPeek(session,prepared.plan.triggerId,session.duel.core.players[1].field.uid).status,'resolved');
});

test('four monsters in one shared team field violate the three-zone limit',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.source);
 for(const id of [fixture.setMonster,fixture.otherMonster,fixture.monster3,fixture.monster4])addMonster(session,1,1,id);
 const event=eventFor(session,source);
 assert.throws(()=>adapter.prepareWdjatPeek(session,event),/Limite de zonas 3\+3|Estado 2v2 inválido/);
});

test('four backrow cards violate the three Spell/Trap Zone limit',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.source);
 for(const id of [fixture.trap1,fixture.trap2,fixture.trap3,fixture.trap4])addSetTrap(session,1,1,id);
 const event=eventFor(session,source);
 assert.throws(()=>adapter.prepareWdjatPeek(session,event),/Limite de zonas 3\+3|Estado 2v2 inválido/);
});

test('the classic format rejects a nineteen-card Main Deck',()=>{
 assert.throws(()=>createTagDuel(playersWithDecks(mainDeck.slice(1)),{classic:true,seed:'m714-short-deck'}),/20 a 30|20/);
});

test('the classic format rejects an Extra Deck larger than five',()=>{
 assert.throws(()=>createTagDuel(playersWithDecks(mainDeck,[...fusionIds,fusionIds[0]]),{classic:true,seed:'m714-extra-six'}),/máximo|cinco|5/);
});

test('the peek does not mutate any physical card or public state',()=>{
 const {session,source,target,event}=scenario(),before=inventory(session.duel),publicBefore=JSON.stringify(publicTagDuel(session.duel));
 const prepared=adapter.prepareWdjatPeek(session,event);
 adapter.listWdjatSetOptions(session,prepared.plan.triggerId);
 adapter.resolveWdjatPeek(session,prepared.plan.triggerId,target.uid);
 assert.deepEqual(inventory(session.duel),before);
 assert.equal(JSON.stringify(publicTagDuel(session.duel)),publicBefore);
 assert.equal(target.faceUp,false);
});
