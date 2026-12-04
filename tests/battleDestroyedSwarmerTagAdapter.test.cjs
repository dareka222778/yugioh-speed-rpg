const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const adapter=require('../dist/battleDestroyedSwarmerTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const FIXTURE_ID=normalIds[0];
const SWARMER_DECK=[FIXTURE_ID,FIXTURE_ID,FIXTURE_ID,...normalIds.slice(1,10).flatMap(id=>[id,id])].slice(0,20);
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const ST_IDS=registry.engineCatalog.filter(c=>(c.kind==='spell'||c.kind==='trap')&&!c.field&&registry.getPlayableCard(c.id)).slice(0,4).map(c=>c.id);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0).map(c=>c.id);
if(normalIds.length<10||SWARMER_DECK.length!==20)throw new Error('Fixtures exigem dez monstros normais e vinte cartas.');
if(THIRTY.length!==30)throw new Error('Fixtures exigem trinta cartas Main Deck distintas.');
if(ST_IDS.length!==4||FUSIONS.length<5)throw new Error('Fixtures exigem quatro Magias/Armadilhas e cinco Fusions.');

function game({first=0,cards=SWARMER_DECK,extra0=[],extra2=[],classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'member-'+i,name:'Membro '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m765-battle-destroyed-swarmers',first,classic});return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function takeCard(s,seat,id){
 const h=holder(s,seat);
 for(const zone of [h.hand,h.deck]){const i=zone.findIndex(c=>c.id===id);if(i>=0)return zone.splice(i,1)[0];}
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function putMonster(s,seat,id=FIXTURE_ID){
 const card=takeCard(s,seat,id),team=seat%2;
 const monster={...card,owner:team,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[team].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function moveToGrave(s,team,card){
 const field=s.core.players[team].monsters,i=field.findIndex(c=>c.uid===card.uid);assert.notEqual(i,-1);
 s.core.players[team].grave.push(field.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function bind(s,uid){const b=lifetime.bindTarget(s.core,uid);assert.ok(b);return b;}
function inventory(s){return tag.tagInventory(s).map(c=>[c.uid,c.id,c.entityKind??'card']).sort((a,b)=>a[0].localeCompare(b[0]));}
function fixture(cardId=adapter.GIANT_GERM_ID,{first=0,sourceSeat=first,team=sourceSeat%2}={}){
 const s=game({first});s.core.phase='battle';s.core.current=team;s.core.priority=team;s.core.damageStep=true;
 const source=putMonster(s,sourceSeat);moveToGrave(s,team,source);
 const controllerSeat=s.active[team];
 const event={window:'battle-destroyed-to-grave',turn:s.core.turn,controllerTeam:team,controllerSeat,eventId:'m765:'+source.uid,sourceUid:source.uid,sourceBinding:bind(s,source.uid),destroyedByBattle:true,destination:'grave'};
 const options={cardIdOverrides:{[cardId]:FIXTURE_ID}};
 return {s,source,event,options,cardId};
}
function roundTripSource(s,team,seat,uid){
 const grave=s.core.players[team].grave,i=grave.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const card=grave.splice(i,1)[0];holder(s,seat).hand.push(card);lifetime.synchronizeCardLifetimes(s.core);
 const h=holder(s,seat),hi=h.hand.findIndex(c=>c.uid===uid);h.deck.push(h.hand.splice(hi,1)[0]);
 const deckIndex=h.deck.findIndex(c=>c.uid===uid);s.core.players[team].grave.push(h.deck.splice(deckIndex,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function sendToHand(s,seat,uid){
 const h=holder(s,seat),i=h.deck.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 h.hand.push(h.deck.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function addBackrow(s,seat,id){
 const card=takeCard(s,seat,id);s.core.players[seat%2].backrow.push({...card,owner:seat%2,faceUp:false,setTurn:s.core.turn});
 lifetime.synchronizeCardLifetimes(s.core);
}

test('both swarmer cards are represented by one reusable behavior family',()=>{
 const g=fixture(adapter.GIANT_GERM_ID),n=fixture(adapter.NIMBLE_MOMONGA_ID);
 assert.equal(adapter.battleDestroyedSwarmerDecision(g.s,g.event,g.options).cardId,adapter.GIANT_GERM_ID);
 assert.equal(adapter.battleDestroyedSwarmerDecision(n.s,n.event,n.options).cardId,adapter.NIMBLE_MOMONGA_ID);
});
test('Giant Germ applies 500 damage to the opposing shared team',()=>{
 const x=fixture(adapter.GIANT_GERM_ID),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.deepEqual(p.lpChanges,[{team:1,delta:-500}]);
});
test('Nimble Momonga gains 1000 LP for its controlling shared team',()=>{
 const x=fixture(adapter.NIMBLE_MOMONGA_ID),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.deepEqual(p.lpChanges,[{team:0,delta:1000}]);
});
test('the mandatory LP change precedes optional Deck summons',()=>{
 const x=fixture(),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.deepEqual(p.resolutionOrder,['mandatory-lp-change','optional-summon-selection']);assert.equal(p.stopIfDuelEndsAfterLp,true);
});
test('Giant Germ searches only same-name copies from the active physical player Deck',()=>{
 const x=fixture(adapter.GIANT_GERM_ID),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.deepEqual(p.eligibleUids.sort(),x.s.core.players[0].deck.filter(c=>c.id===FIXTURE_ID).map(c=>c.uid).sort());
});
test('an inactive partner source still searches the active teammate Deck',()=>{
 const x=fixture(adapter.GIANT_GERM_ID,{first:0,sourceSeat:2,team:0}),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(p.controllerSeat,0);assert.deepEqual(p.eligibleUids.sort(),x.s.core.players[0].deck.filter(c=>c.id===FIXTURE_ID).map(c=>c.uid).sort());
 assert.notDeepEqual(p.eligibleUids.sort(),x.s.reserves[2].deck.filter(c=>c.id===FIXTURE_ID).map(c=>c.uid).sort());
});
test('the active physical seat is the private Deck-search recipient',()=>{
 const x=fixture(adapter.NIMBLE_MOMONGA_ID,{first:2,sourceSeat:2,team:0}),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(p.privateToSeat,2);assert.equal(p.controllerSeat,2);
});
test('eligible Deck UIDs are private to the active physical seat',()=>{
 const x=fixture(),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(p.privateToSeat,p.controllerSeat);assert.ok(p.eligibleUids.length>0);
});
test('Giant Germ summons are face-up Attack Position',()=>{
 const x=fixture(adapter.GIANT_GERM_ID),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(p.faceUp,true);assert.equal(p.position,'atk');
});
test('Nimble Momonga summons are face-down Defense Position',()=>{
 const x=fixture(adapter.NIMBLE_MOMONGA_ID),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(p.faceUp,false);assert.equal(p.position,'def');
});
test('Nimble Momonga summon instructions do not reveal face-down card identity',()=>{
 const x=fixture(adapter.NIMBLE_MOMONGA_ID),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 const selected=adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,p.eligibleUids.slice(0,1),x.options);
 assert.equal(Object.hasOwn(selected.summons[0]??{},'cardId'),false);
});
test('Giant Germ summon instructions retain the public face-up card identity',()=>{
 const x=fixture(adapter.GIANT_GERM_ID),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 const selected=adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,p.eligibleUids.slice(0,1),x.options);
 assert.equal(selected.summons[0].cardId,FIXTURE_ID);
});
test('the optional effect permits choosing zero copies',()=>{
 const x=fixture(),p=adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,[],x.options);
 assert.equal(p.canSummon,true);assert.deepEqual(p.summons,[]);
});
test('the optional effect permits choosing one matching copy',()=>{
 const x=fixture(),d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 const p=adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,d.eligibleUids.slice(0,1),x.options);
 assert.equal(p.canSummon,true);assert.equal(p.summons.length,1);
});
test('the optional effect permits any number up to deck copies and free zones',()=>{
 const x=fixture(adapter.GIANT_GERM_ID,{first:0,sourceSeat:2,team:0}),d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 const p=adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,d.eligibleUids.slice(0,2),x.options);
 assert.equal(p.summons.length,2);
});
test('three Monster Zones cap the maximum number of summoned copies',()=>{
 const x=fixture(),seat=x.s.active[0];
 putMonster(x.s,seat,normalIds[1]);putMonster(x.s,seat,normalIds[2]);
 const d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(d.maxSummons,1);
});
test('a full three-monster field leaves the LP effect intact but blocks summons',()=>{
 const x=fixture(),seat=x.s.active[0];
 putMonster(x.s,seat,normalIds[1]);putMonster(x.s,seat,normalIds[2]);putMonster(x.s,seat,normalIds[3]);
 const d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.maxSummons,0);assert.equal(d.lpChanges[0].delta,-500);
});
test('the LP effect resolves even when no matching copy remains in Deck',()=>{
 const x=fixture(),deck=x.s.core.players[0].deck;
 for(const card of deck.filter(c=>c.id===FIXTURE_ID).slice())sendToHand(x.s,0,card.uid);
 const d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.eligibleUids.length,0);assert.equal(d.maxSummons,0);assert.equal(d.lpChanges[0].delta,-500);
});
test('the effect is read-only and does not grant or move inventory',()=>{
 const x=fixture(),before=inventory(x.s),state=JSON.stringify(x.s.core);
 adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.deepEqual(inventory(x.s),before);assert.equal(JSON.stringify(x.s.core),state);
});
test('selection is read-only until the host applies summon instructions',()=>{
 const x=fixture(),d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options),before=inventory(x.s);
 adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,d.eligibleUids.slice(0,1),x.options);
 assert.deepEqual(inventory(x.s),before);
});
test('a selected Deck binding is valid before movement',()=>{
 const x=fixture(),d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 const p=adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,d.eligibleUids.slice(0,1),x.options);
 assert.equal(adapter.battleDestroyedSwarmerSummonBindingValid(x.s,p.summons[0]),true);
});
test('a selected Deck binding becomes stale after the UID leaves the Deck',()=>{
 const x=fixture(),d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options),uid=d.eligibleUids[0];
 const p=adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,[uid],x.options);
 sendToHand(x.s,0,uid);assert.equal(adapter.battleDestroyedSwarmerSummonBindingValid(x.s,p.summons[0]),false);
});
test('duplicate selected UIDs are rejected',()=>{
 const x=fixture(),d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options),uid=d.eligibleUids[0];
 assert.equal(adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,[uid,uid],x.options).reason,'duplicate-selection');
});
test('selection above the free-zone maximum is rejected',()=>{
 const x=fixture(),seat=x.s.active[0];putMonster(x.s,seat,normalIds[1]);putMonster(x.s,seat,normalIds[2]);
 const d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,d.eligibleUids.slice(0,2),x.options).reason,'too-many');
});
test('a Deck card that moved after the decision cannot be selected',()=>{
 const x=fixture(),d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options),uid=d.eligibleUids[0];
 sendToHand(x.s,0,uid);
 assert.equal(adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,[uid],x.options).reason,'stale-selection');
});
test('the trigger requires the battle-destroyed-to-grave window',()=>{
 const x=fixture();x.event.window='destroyed-by-effect';
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'wrong-window');
});
test('the trigger requires a current turn',()=>{
 const x=fixture();x.event.turn--;
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'stale-turn');
});
test('the trigger is rejected outside the Battle Phase',()=>{
 const x=fixture();x.s.core.phase='main';
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'wrong-phase');
});
test('the trigger requires team priority',()=>{
 const x=fixture();x.s.core.priority=1;
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'wrong-turn-or-priority');
});
test('the trigger requires the current active physical seat',()=>{
 const x=fixture();x.event.controllerSeat=2;
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'active-seat-mismatch');
});
test('a battle-destroyed event consumed earlier cannot resolve twice',()=>{
 const x=fixture();assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,{...x.options,consumedEventIds:[x.event.eventId]}).reason,'duplicate-event');
});
test('a negated source produces no LP change or summons',()=>{
 const x=fixture();const p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,{...x.options,negatedSourceUids:[x.source.uid]});
 assert.equal(p.reason,'source-negated');assert.deepEqual(p.lpChanges,[]);assert.equal(p.eligibleUids.length,0);
});
test('a source not destroyed by battle cannot trigger',()=>{
 const x=fixture();x.event.destroyedByBattle=false;
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'not-destroyed-by-battle');
});
test('a source not sent to the Graveyard cannot trigger',()=>{
 const x=fixture();x.event.destination='banished';
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'not-sent-to-grave');
});
test('a source absent from the team Graveyard cannot trigger',()=>{
 const x=fixture();x.event.sourceUid='m0:missing';
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'source-not-found');
});
test('a different card identity cannot impersonate a swarmer',()=>{
 const x=fixture();assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event).reason,'source-not-swarmer');
});
test('a source physically owned by the other team fails closed',()=>{
 const s=game();s.core.phase='battle';s.core.current=0;s.core.priority=0;s.core.damageStep=true;
 const source=putMonster(s,1);s.core.players[1].monsters=s.core.players[1].monsters.filter(c=>c.uid!==source.uid);
 source.owner=0;s.core.players[0].grave.push(source);lifetime.synchronizeCardLifetimes(s.core);
 const event={window:'battle-destroyed-to-grave',turn:s.core.turn,controllerTeam:0,controllerSeat:s.active[0],eventId:'stolen-source',sourceUid:source.uid,sourceBinding:bind(s,source.uid),destroyedByBattle:true,destination:'grave'};
 assert.equal(adapter.battleDestroyedSwarmerDecision(s,event,{cardIdOverrides:{[adapter.GIANT_GERM_ID]:FIXTURE_ID}}).reason,'source-owner-team-mismatch');
});
test('a stale source Graveyard epoch cannot resolve',()=>{
 const x=fixture();roundTripSource(x.s,0,0,x.source.uid);
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).reason,'stale-source-binding');
});
test('a forged source binding zone is rejected',()=>{
 const x=fixture();x.event.sourceBinding={...x.event.sourceBinding,zone:'deck'};
 assert.throws(()=>adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options),/Binding UID\\/epoch inválido/);
});
test('a malformed battle event ID is rejected',()=>{
 const x=fixture();x.event.eventId='';
 assert.throws(()=>adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options),/Battle Event ID obrigatório/);
});
test('the active partner source does not redirect the Deck search to the inactive partner',()=>{
 const x=fixture(adapter.NIMBLE_MOMONGA_ID,{first:0,sourceSeat:2,team:0}),p=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 assert.equal(p.privateToSeat,0);assert.ok(p.eligibleUids.every(uid=>uid.startsWith('m0:')));
});
test('the source can belong to the inactive partner on the same team',()=>{
 const x=fixture(adapter.GIANT_GERM_ID,{first:0,sourceSeat:2,team:0});
 assert.equal(adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options).canResolve,true);
});
test('the source card is bound in the Graveyard, not the field',()=>{
 const x=fixture();assert.equal(x.event.sourceBinding.zone,'grave');
});
test('a seven-card hand is retained until End Phase',()=>{
 const s=game({cards:THIRTY}),p=s.core.players[0];while(p.hand.length<7)p.hand.push(p.deck.shift());
 assert.equal(p.hand.length,7);assert.doesNotThrow(()=>adapter.assertSwarmerRules(s));
});
test('a Main Deck below twenty is rejected',()=>assert.throws(()=>game({cards:SWARMER_DECK.slice(0,19)})));
test('a Main Deck above thirty is rejected',()=>assert.throws(()=>game({cards:[...THIRTY,THIRTY[0]]})));
test('a sixth Extra Deck card is rejected',()=>assert.throws(()=>game({extra0:[...FUSIONS.slice(0,5),FUSIONS[0]]})));
test('a non-Fusion Extra Deck card is rejected',()=>assert.throws(()=>game({extra0:[FIXTURE_ID]})));
test('four monsters exceed the shared three Monster Zones',()=>{
 const s=game();for(let i=0;i<4;i++)putMonster(s,0,normalIds[i]);assert.throws(()=>adapter.assertSwarmerRules(s),/limite de zonas/);
});
test('four Spell/Trap cards exceed the shared three Spell/Trap Zones',()=>{
 const s=game({cards:[...SWARMER_DECK,...ST_IDS]});for(const id of ST_IDS)addBackrow(s,0,id);
 assert.throws(()=>adapter.assertSwarmerRules(s),/limite de zonas/);
});
test('the Field Zone is separate from the three Spell/Trap Zones',()=>{
 const fieldId=registry.engineCatalog.find(c=>c.kind==='spell'&&c.field&&registry.getPlayableCard(c.id))?.id;assert.ok(fieldId);
 const s=game({cards:[...SWARMER_DECK,fieldId,...ST_IDS.slice(0,3)]}),card=takeCard(s,0,fieldId);
 s.core.players[0].field={...card,owner:0,faceUp:true,setTurn:s.core.turn};for(const id of ST_IDS.slice(0,3))addBackrow(s,0,id);
 assert.equal(s.core.players[0].backrow.length,3);assert.doesNotThrow(()=>adapter.assertSwarmerRules(s));
});
test('normal-lab mode is rejected',()=>assert.throws(()=>adapter.assertSwarmerRules(game({classic:false})),/TagDuel clássico/));
test('the adapter leaves the physical inventory unchanged through both stages',()=>{
 const x=fixture(adapter.NIMBLE_MOMONGA_ID),before=inventory(x.s);
 const d=adapter.battleDestroyedSwarmerDecision(x.s,x.event,x.options);
 adapter.battleDestroyedSwarmerSelectionDecision(x.s,x.event,d.eligibleUids.slice(0,1),x.options);
 assert.deepEqual(inventory(x.s),before);
});
