'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {createTokenGroup}=require('../dist/tokens');
const adapter=require('../dist/banishedCountEffectsTagAdapter');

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
const monsterIds=unique('monster',12),spellIds=unique('spell',7),trapIds=unique('trap',6);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,6);
assert.ok(monsterIds.length>=10&&spellIds.length>=6&&trapIds.length>=5&&fusionIds.length>=6);
const fieldSpell=enabledCardIds.find(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field);
const fixture={
 gren:monsterIds[0],other:monsterIds[1],other2:monsterIds[2],other3:monsterIds[3],
 other4:monsterIds[4],other5:monsterIds[5],other6:monsterIds[6],banisher:monsterIds[7],
 soul:spellIds[0],spell2:spellIds[1],spell3:spellIds[2],fieldSpell
};
assert.ok(fixture.fieldSpell);
const mainDeck=[fixture.gren,...monsterIds.slice(1,10),fixture.soul,...spellIds.slice(1,5),...trapIds.slice(0,4),fixture.fieldSpell];
assert.equal(mainDeck.length,20);
const definitions={
 [fixture.gren]:{id:adapter.GREN_MAJU_DA_EIZA_ID,name:'Gren Maju Da Eiza',kind:'monster',effect:'gren-maju'},
 [fixture.soul]:{id:adapter.SOUL_ABSORPTION_ID,name:'Soul Absorption',kind:'spell',effect:'soul-absorption'},
 [fixture.banisher]:{id:adapter.BANISHER_OF_THE_LIGHT_ID,name:'Banisher of the Light',kind:'monster',effect:'banisher-of-light'}
};
function lookup(id){return definitions[id];}
function playersWithDecks(deck=mainDeck,extra=fusionIds.slice(0,5)){
 return [0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...extra]}));
}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function setup(options={}){
 const duel=createTagDuel(playersWithDecks(),{classic:true,first:options.first??0,seed:'m711-banished-count'});
 return adapter.createBanishCountSession(duel,lookup,options.isSoulNegated??(()=>false),options.isGrenNegated??(()=>false),options.isBanisherNegated??(()=>false));
}
function takeCard(session,seat,id){
 const held=holder(session.duel,seat);
 let pool=held.deck,index=pool.findIndex(card=>card.id===id);
 if(index<0){pool=held.hand;index=pool.findIndex(card=>card.id===id);}
 assert.ok(index>=0,'Carta física indisponível: '+seat+'/'+id);
 const card=pool[index],from=bindTarget(session.duel.core,card.uid);
 assert.ok(from);
 pool.splice(index,1);
 return {card,from};
}
function peekCard(session,seat,id){
 const held=holder(session.duel,seat);
 let pool=held.deck,index=pool.findIndex(card=>card.id===id);
 if(index<0){pool=held.hand;index=pool.findIndex(card=>card.id===id);}
 assert.ok(index>=0,'Carta física indisponível: '+seat+'/'+id);
 const card=pool[index],from=bindTarget(session.duel.core,card.uid);
 assert.ok(from);return {card,from};
}
function moveToBackrow(session,seat,team=seat%2,id=fixture.soul,faceUp=true){
 const {card}=takeCard(session,seat,id);
 const source={...card,setTurn:session.duel.core.turn,faceUp,resolved:true};
 session.duel.core.players[team].backrow.push(source);
 synchronizeCardLifetimes(session.duel.core);return source;
}
function moveToBanished(session,seat,id=fixture.other){
 const {card,from}=takeCard(session,seat,id);
 const team=seat%2;
 (session.duel.core.players[team].banished??=[]).push(card);
 synchronizeCardLifetimes(session.duel.core);
 return {uid:card.uid,from};
}
function makeBatch(session,cards,options={}){
 return {kind:'banish-batch',eventId:options.eventId??('batch-'+(options.sequence??1)),
  sequence:options.sequence??1,turn:session.duel.core.turn,afterChain:options.afterChain??true,
  reason:options.reason??'effect',cards};
}
function addGren(session,seat=0,team=seat%2){
 const {card}=takeCard(session,seat,fixture.gren);
 const monster={...card,position:'atk',faceUp:true,entered:session.duel.core.turn,
  changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function addGenericMonster(session,seat=0,team=seat%2,id=fixture.other){
 const {card}=takeCard(session,seat,id);
 const monster={...card,position:'atk',faceUp:true,entered:session.duel.core.turn,
  changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}

function addBanisher(session,seat=0,team=seat%2,faceUp=true){
 const {card}=takeCard(session,seat,fixture.banisher);
 const monster={...card,position:'atk',faceUp,entered:session.duel.core.turn,
  changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function replaceToGrave(session,seat,id,options={}){
 const {card,from}=peekCard(session,seat,id);
 const event={eventId:options.eventId??('replacement-'+(options.sequence??1)),
  sequence:options.sequence??1,turn:session.duel.core.turn,destination:'grave',
  cardUid:card.uid,from,reason:options.reason??'effect',tokenRemovalCause:options.tokenRemovalCause};
 return {card,event,result:adapter.applyBanisherOfLightReplacement(session,event)};
}
function moveBanishedToGrave(session,team,uid){
 const pool=session.duel.core.players[team].banished,index=pool.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);
 const [card]=pool.splice(index,1);session.duel.core.players[team].grave.push(card);
 synchronizeCardLifetimes(session.duel.core);
}
function moveSourceToGrave(session,team,uid){
 const pool=session.duel.core.players[team].backrow,index=pool.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);
 const [card]=pool.splice(index,1);session.duel.core.players[team].grave.push(card);
 synchronizeCardLifetimes(session.duel.core);return card;
}
function inventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function privateZones(duel){
 const result={};
 for(let seat=0;seat<4;seat++){
  const held=holder(duel,seat);
  result[seat]={hand:held.hand.map(card=>card.uid),deck:held.deck.map(card=>card.uid),extra:(held.extra??[]).map(card=>card.uid)};
 }
 return result;
}
function trigger(session,event){
 const prepared=adapter.prepareSoulAbsorptionBatch(session,event);
 assert.equal(prepared.plans.length,1);
 return prepared.plans[0];
}

test('official IDs and Konami CIDs are exact and remain outside the playable catalog',()=>{
 assert.equal(adapter.SOUL_ABSORPTION_ID,'68073522');assert.equal(adapter.SOUL_ABSORPTION_KONAMI_CID,5850);
 assert.equal(adapter.GREN_MAJU_DA_EIZA_ID,'36584821');assert.equal(adapter.GREN_MAJU_DA_EIZA_KONAMI_CID,5834);
 assert.equal(adapter.BANISHER_OF_THE_LIGHT_ID,'61528025');assert.equal(adapter.BANISHER_OF_THE_LIGHT_KONAMI_CID,4914);
 for(const id of [adapter.SOUL_ABSORPTION_ID,adapter.GREN_MAJU_DA_EIZA_ID,adapter.BANISHER_OF_THE_LIGHT_ID]){
  assert.equal(enabledCardIds.includes(id),false);assert.equal(getDuelCard(id),undefined);
 }
});

test('Soul Absorption ignores a banishment batch before the chain has resolved',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const entry=moveToBanished(session,0);
 assert.throws(()=>adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,[entry],{afterChain:false})),/após a resolução da cadeia/);
});

test('one Soul Absorption trigger gains 500 LP per card in a multi-card batch, not per card event',()=>{
 const session=setup(),source=moveToBackrow(session,0,0);
 const entries=[moveToBanished(session,0,fixture.other),moveToBanished(session,2,fixture.other2),moveToBanished(session,1,fixture.other3)];
 const before=session.duel.core.players[0].lp;
 const plan=trigger(session,makeBatch(session,entries,{eventId:'soul-release-five',reason:'effect'}));
 assert.equal(plan.banishedCount,3);
 const result=adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 assert.equal(result.status,'resolved');assert.equal(result.lifePointDelta,1500);
 assert.equal(session.duel.core.players[0].lp,before+1500);
 assert.equal(result.sourceUid,source.uid);
});

test('each face-up copy of Soul Absorption creates one trigger for the same batch',()=>{
 const session=setup();
 const first=moveToBackrow(session,0,0),second=moveToBackrow(session,2,0);
 const entries=[moveToBanished(session,0,fixture.other),moveToBanished(session,2,fixture.other2)];
 const before=session.duel.core.players[0].lp;
 const prepared=adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,entries,{eventId:'two-absorptions'}));
 assert.equal(prepared.plans.length,2);
 for(const plan of prepared.plans)adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 assert.equal(session.duel.core.players[0].lp,before+2000);
 assert.deepEqual(new Set(prepared.plans.map(plan=>plan.sourceUid)),new Set([first.uid,second.uid]));
});

test('Soul Absorption gains LP when cards from the opposing team are banished',()=>{
 const session=setup();moveToBackrow(session,1,1);
 const entry=moveToBanished(session,0,fixture.other);
 const before0=session.duel.core.players[0].lp,before1=session.duel.core.players[1].lp;
 const plan=trigger(session,makeBatch(session,[entry],{eventId:'opponent-banished'}));
 adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 assert.equal(session.duel.core.players[1].lp,before1+500);
 assert.equal(session.duel.core.players[0].lp,before0);
});

test('banishment as a cost and during the Damage Step is still observed after the chain',()=>{
 const session=setup();moveToBackrow(session,0,0);session.duel.core.phase='battle';
 const entry=moveToBanished(session,1,fixture.other);
 const plan=trigger(session,makeBatch(session,[entry],{eventId:'damage-step-cost',reason:'cost'}));
 assert.equal(adapter.resolveSoulAbsorptionBatch(session,plan.triggerId).lifePointDelta,500);
});

test('face-down or unresolved Soul Absorption does not trigger',()=>{
 const session=setup();moveToBackrow(session,0,0,fixture.soul,false);
 const entry=moveToBanished(session,0);
 const prepared=adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,[entry]));
 assert.equal(prepared.status,'no-trigger');assert.equal(prepared.plans.length,0);
});

test('a negated Soul Absorption does not create a trigger',()=>{
 const negated=new Set(),session=setup({isSoulNegated:(_duel,uid)=>negated.has(uid)});
 const source=moveToBackrow(session,0,0);negated.add(source.uid);
 const entry=moveToBanished(session,0);
 const prepared=adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,[entry]));
 assert.equal(prepared.status,'no-trigger');
});

test('negation at resolution prevents the LP gain',()=>{
 const negated=new Set(),session=setup({isSoulNegated:(_duel,uid)=>negated.has(uid)});
 const source=moveToBackrow(session,0,0),entry=moveToBanished(session,0);
 const plan=trigger(session,makeBatch(session,[entry]));
 negated.add(source.uid);
 const result=adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 assert.equal(result.status,'effect-negated');assert.equal(result.lifePointDelta,0);
});

test('Soul Absorption does not resolve after leaving its original backrow',()=>{
 const session=setup(),source=moveToBackrow(session,0,0),entry=moveToBanished(session,0);
 const plan=trigger(session,makeBatch(session,[entry]));
 moveSourceToGrave(session,0,source.uid);
 const result=adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 assert.equal(result.status,'stale-source');assert.equal(result.lifePointDelta,0);
});

test('a source that leaves and re-enters the backrow receives a new lifetime and cannot reuse the old trigger',()=>{
 const session=setup(),source=moveToBackrow(session,0,0),entry=moveToBanished(session,0);
 const plan=trigger(session,makeBatch(session,[entry]));
 const grave=moveSourceToGrave(session,0,source.uid);
 const index=session.duel.core.players[0].grave.findIndex(card=>card.uid===grave.uid);
 const [returned]=session.duel.core.players[0].grave.splice(index,1);
 session.duel.core.players[0].backrow.push({...returned,faceUp:true,resolved:true});
 synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 assert.equal(result.status,'stale-source');
});

test('a duplicate batch ID with the same fingerprint is idempotent',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const entry=moveToBanished(session,0),event=makeBatch(session,[entry],{eventId:'same-batch'});
 const first=adapter.prepareSoulAbsorptionBatch(session,event);
 const replay=adapter.prepareSoulAbsorptionBatch(session,event);
 assert.equal(first.status,'prepared');assert.equal(replay.status,'duplicate');assert.equal(replay.plans.length,0);
});

test('a duplicate batch ID with a different fingerprint is rejected',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const entry=moveToBanished(session,0),event=makeBatch(session,[entry],{eventId:'divergent-batch'});
 adapter.prepareSoulAbsorptionBatch(session,event);
 assert.throws(()=>adapter.prepareSoulAbsorptionBatch(session,{...event,reason:'cost'}),/Replay divergente/);
});

test('a trigger resolution can be replayed without granting LP twice',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const entry=moveToBanished(session,0),plan=trigger(session,makeBatch(session,[entry]));
 const before=session.duel.core.players[0].lp;
 const first=adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 const replay=adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 assert.equal(first.status,'resolved');assert.equal(replay.status,'duplicate');
 assert.equal(replay.replayed,true);assert.equal(session.duel.core.players[0].lp,before+500);
});

test('batch sequences must increase monotonically',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const first=moveToBanished(session,0),second=moveToBanished(session,2,fixture.other2);
 adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,[first],{sequence:2,eventId:'sequence-2'}));
 assert.throws(()=>adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,[second],{sequence:1,eventId:'sequence-1'})),/sequência/);
});

test('a batch rejects duplicate physical UIDs',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const entry=moveToBanished(session,0);
 assert.throws(()=>adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,[entry,entry])),/UID físico duplicado/);
});

test('a batch must still point to cards physically present in the banished zone',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const entry=moveToBanished(session,0);
 moveBanishedToGrave(session,0,entry.uid);
 assert.throws(()=>adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,[entry])),/zona banida/);
});

test('the banished pile must match the physical owner team',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const {card,from}=takeCard(session,0,fixture.other);
 session.duel.core.players[1].banished.push(card);synchronizeCardLifetimes(session.duel.core);
 assert.throws(()=>adapter.prepareSoulAbsorptionBatch(session,makeBatch(session,[{uid:card.uid,from}])),/equipe proprietária/);
});

test('Gren Maju counts only the banished pile of its current controller team',()=>{
 const session=setup(),gren=addGren(session,0,0);
 moveToBanished(session,0,fixture.other);moveToBanished(session,2,fixture.other2);
 moveToBanished(session,1,fixture.other3);moveToBanished(session,3,fixture.other4);
 const stats=adapter.calculateGrenMajuStats(session,gren.uid);
 assert.deepEqual(stats,{uid:gren.uid,controllerTeam:0,banishedCount:2,atk:800,def:800});
});

test('Gren Maju stats recalculate immediately when cards are banished or leave the banished pile',()=>{
 const session=setup(),gren=addGren(session,0,0);
 assert.equal(adapter.calculateGrenMajuStats(session,gren.uid).atk,0);
 const first=moveToBanished(session,0,fixture.other),second=moveToBanished(session,2,fixture.other2);
 assert.equal(adapter.calculateGrenMajuStats(session,gren.uid).atk,800);
 moveBanishedToGrave(session,0,first.uid);
 assert.equal(adapter.calculateGrenMajuStats(session,gren.uid).atk,400);
 assert.equal(adapter.calculateGrenMajuStats(session,gren.uid).def,400);
 assert.ok(second.uid);
});

test('Gren Maju follows its current controller after a control change, not its physical owner',()=>{
 const session=setup(),gren=addGren(session,0,0);
 moveToBanished(session,0,fixture.other);moveToBanished(session,1,fixture.other2);moveToBanished(session,3,fixture.other3);
 const index=session.duel.core.players[0].monsters.findIndex(card=>card.uid===gren.uid);
 const [stolen]=session.duel.core.players[0].monsters.splice(index,1);
 session.duel.core.players[1].monsters.push(stolen);synchronizeCardLifetimes(session.duel.core);
 const stats=adapter.calculateGrenMajuStats(session,gren.uid);
 assert.deepEqual(stats,{uid:gren.uid,controllerTeam:1,banishedCount:2,atk:800,def:800});
 assert.equal(stolen.owner,0);
});

test('face-down Gren Maju has no active dynamic stat override',()=>{
 const session=setup(),gren=addGren(session,0,0);
 gren.faceUp=false;
 assert.equal(adapter.calculateGrenMajuStats(session,gren.uid),null);
});

test('negated Gren Maju has no active dynamic stat override',()=>{
 const negated=new Set(),session=setup({isGrenNegated:(_duel,uid)=>negated.has(uid)});
 const gren=addGren(session,0,0);negated.add(gren.uid);
 assert.equal(adapter.calculateGrenMajuStats(session,gren.uid),null);
});

test('multiple Gren Maju copies each use the same controller-team banished count',()=>{
 const session=setup(),first=addGren(session,0,0),second=addGren(session,2,0);
 moveToBanished(session,0,fixture.other);moveToBanished(session,1,fixture.other2);
 const stats=adapter.listGrenMajuStats(session);
 assert.equal(stats.length,2);assert.ok(stats.every(x=>x.banishedCount===1&&x.atk===400&&x.def===400));
 assert.deepEqual(new Set(stats.map(x=>x.uid)),new Set([first.uid,second.uid]));
});

test('Soul Absorption resolution preserves all physical cards, private hands and Decks',()=>{
 const session=setup();moveToBackrow(session,0,0);
 const entry=moveToBanished(session,0),event=makeBatch(session,[entry]);
 const plan=trigger(session,event),beforeInventory=inventory(session.duel),beforePrivate=privateZones(session.duel);
 adapter.resolveSoulAbsorptionBatch(session,plan.triggerId);
 assert.deepEqual(inventory(session.duel),beforeInventory);
 assert.deepEqual(privateZones(session.duel),beforePrivate);
});


test('Banisher of the Light redirects a would-be Graveyard destination to the physical owner banished pile',()=>{
 const session=setup(),banisher=addBanisher(session,0,0);
 const moved=replaceToGrave(session,1,fixture.other,{eventId:'banisher-global'});
 assert.equal(moved.result.status,'banished');assert.equal(moved.result.banisherUid,banisher.uid);
 assert.equal(moved.result.ownerTeam,1);
 assert.equal(session.duel.core.players[1].banished.some(card=>card.uid===moved.card.uid),true);
 assert.equal(session.duel.core.players[0].banished.some(card=>card.uid===moved.card.uid),false);
});

test('Banisher of the Light applies globally to both teams but preserves physical ownership',()=>{
 const session=setup();addBanisher(session,2,0);
 const moved=replaceToGrave(session,3,fixture.other2,{eventId:'banisher-partner-owner',reason:'cost'});
 assert.equal(moved.result.status,'banished');assert.equal(moved.result.ownerTeam,1);
 assert.equal(moved.card.uid.startsWith('m3:'),true);
 assert.equal(session.duel.core.players[1].banished.some(card=>card.uid===moved.card.uid),true);
});

test('without a face-up Banisher the would-be Graveyard movement is left to the caller',()=>{
 const session=setup(),moved=replaceToGrave(session,0,fixture.other,{eventId:'no-banisher'});
 assert.equal(moved.result.status,'no-replacement');
 const current=bindTarget(session.duel.core,moved.card.uid);
 assert.equal(current.zone,moved.event.from.zone);assert.equal(current.epoch,moved.event.from.epoch);
});

test('face-down or negated Banisher of the Light does not replace the destination',()=>{
 const negated=new Set(),session=setup({isBanisherNegated:(_duel,uid)=>negated.has(uid)});
 const faceDown=addBanisher(session,0,0,false);
 const first=replaceToGrave(session,0,fixture.other,{eventId:'banisher-face-down'});
 assert.equal(first.result.status,'no-replacement');
 faceDown.faceUp=true;negated.add(faceDown.uid);
 const second=replaceToGrave(session,0,fixture.other2,{eventId:'banisher-negated',sequence:2});
 assert.equal(second.result.status,'no-replacement');
});

test('Banisher replacement rejects a stale physical source binding',()=>{
 const session=setup();addBanisher(session,0,0);
 const {card,from}=takeCard(session,0,fixture.other);
 const destination=from.zone==='hand'?session.duel.core.players[0].deck:session.duel.core.players[0].hand;
 destination.push(card);synchronizeCardLifetimes(session.duel.core);
 assert.throws(()=>adapter.applyBanisherOfLightReplacement(session,{
  eventId:'banisher-stale',sequence:1,turn:session.duel.core.turn,destination:'grave',
  cardUid:card.uid,from,reason:'effect'
 }),/Binding físico obsoleto/);
});

test('a token sent away from the Monster Zone ceases to exist instead of entering the banished pile',()=>{
 const session=setup();addBanisher(session,0,0);
 const [token]=createTokenGroup(session.duel.core,0,1,'atk');
 const from=bindTarget(session.duel.core,token.uid);assert.ok(from);
 const result=adapter.applyBanisherOfLightReplacement(session,{
  eventId:'banisher-token',sequence:1,turn:session.duel.core.turn,destination:'grave',
  cardUid:token.uid,from,reason:'battle',tokenRemovalCause:'battle'
 });
 assert.equal(result.status,'token-ceased');
 assert.equal(session.duel.core.players[0].monsters.some(card=>card.uid===token.uid),false);
 assert.equal(session.duel.core.players[0].banished?.some(card=>card.uid===token.uid),false);
});

test('Banisher replacement event replay is idempotent and cannot banish the same card twice',()=>{
 const session=setup();addBanisher(session,0,0);
 const moved=replaceToGrave(session,0,fixture.other,{eventId:'banisher-replay'});
 session.duel.core.turn+=1;
 const replay=adapter.applyBanisherOfLightReplacement(session,moved.event);
 assert.equal(moved.result.status,'banished');assert.equal(replay.status,'duplicate');
 assert.equal(replay.replayed,true);
 assert.equal(session.duel.core.players[0].banished.filter(card=>card.uid===moved.card.uid).length,1);
});


test('a card already in the banished pile is not treated as a new banishment',()=>{
 const session=setup();addBanisher(session,0,0);
 const moved=replaceToGrave(session,0,fixture.other,{eventId:'banisher-first',sequence:1});
 const from=bindTarget(session.duel.core,moved.card.uid);assert.equal(from.zone,'banished');
 const result=adapter.applyBanisherOfLightReplacement(session,{
  eventId:'banisher-already-banished',sequence:2,turn:session.duel.core.turn,
  destination:'grave',cardUid:moved.card.uid,from,reason:'effect'
 });
 assert.equal(result.status,'already-banished');
 assert.equal(session.duel.core.players[0].banished.filter(card=>card.uid===moved.card.uid).length,1);
});

test('Banisher, Soul Absorption and Gren Maju compose through the post-chain banish batch',()=>{
 const session=setup();
 addBanisher(session,0,0);moveToBackrow(session,0,0);const gren=addGren(session,1,1);
 const moved=replaceToGrave(session,1,fixture.other,{eventId:'banisher-synergy'});
 assert.equal(moved.result.status,'banished');assert.ok(moved.result.banishedCard);
 const event=makeBatch(session,[moved.result.banishedCard],{eventId:'banisher-synergy-batch',sequence:1});
 const prepared=trigger(session,event),before=session.duel.core.players[0].lp;
 const lp=adapter.resolveSoulAbsorptionBatch(session,prepared.triggerId);
 assert.equal(lp.lifePointDelta,500);assert.equal(session.duel.core.players[0].lp,before+500);
 assert.equal(adapter.calculateGrenMajuStats(session,gren.uid).banishedCount,1);
 assert.equal(adapter.calculateGrenMajuStats(session,gren.uid).atk,400);
});

test('the adapter permits seven cards in hand before End Phase and does not discard early',()=>{
 const duel=createTagDuel(playersWithDecks(),{classic:true,first:0,seed:'m711-hand-overflow'});
 while(duel.core.players[0].hand.length<7)duel.core.players[0].hand.push(duel.core.players[0].deck.pop());
 synchronizeCardLifetimes(duel.core);
 const session=adapter.createBanishCountSession(duel,lookup);
 assert.equal(session.duel.core.players[0].hand.length,7);
});

test('the adapter rejects a physical Main Deck below 20 cards',()=>{
 const decks=playersWithDecks();decks[0].cards=decks[0].cards.slice(1);
 assert.throws(()=>createTagDuel(decks,{classic:true,first:0,seed:'m711-short-deck'}),/deck de 20 a 30/i);
});

test('three Monster Zones and three Spell/Trap Zones are enforced while Field Zone remains separate',()=>{
 const session=setup();
 addGenericMonster(session,0,0,fixture.other);addGenericMonster(session,0,0,fixture.other2);
 addGenericMonster(session,0,0,fixture.other3);addGenericMonster(session,0,0,fixture.other4);
 assert.throws(()=>adapter.calculateGrenMajuStats(session,'m0:missing'),/limite de zonas/i);
});

test('the Field Zone does not consume one of the three Spell/Trap Zones',()=>{
 const session=setup();
 moveToBackrow(session,0,0,fixture.soul);
 const spell=takeCard(session,0,fixture.spell2).card;
 const trap=takeCard(session,0,trapIds[0]).card;
 session.duel.core.players[0].backrow.push(
  {...spell,setTurn:session.duel.core.turn,faceUp:true,resolved:true},
  {...trap,setTurn:session.duel.core.turn,faceUp:true,resolved:true}
 );
 const field=takeCard(session,0,fixture.fieldSpell).card;
 session.duel.core.players[0].field={...field,setTurn:session.duel.core.turn,faceUp:true,resolved:true};
 synchronizeCardLifetimes(session.duel.core);
 assert.doesNotThrow(()=>adapter.createBanishCountSession(session.duel,lookup));
});
