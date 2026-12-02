const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const adapter=require('../dist/lpGainTriggersTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const MAIN=normalIds.flatMap(id=>[id,id]);
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const ST_IDS=registry.engineCatalog.filter(c=>(c.kind==='spell'||c.kind==='trap')&&!c.field&&registry.getPlayableCard(c.id)).slice(0,4).map(c=>c.id);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0&&registry.getPlayableCard(c.id)).map(c=>c.id);
if(MAIN.length!==20||THIRTY.length!==30||ST_IDS.length!==4||FUSIONS.length<5)throw new Error('Fixtures incompletas para M767.');

function game({first=0,extra0=[],extra2=[],cards=MAIN,classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'member-'+i,name:'Membro '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m767-lp-gains',first,classic});
 s.core.phase='main';s.core.priority=s.core.current;return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function takeCard(s,seat,id){
 const h=holder(s,seat);
 for(const zone of [h.hand,h.deck]){const i=zone.findIndex(c=>c.id===id);if(i>=0)return zone.splice(i,1)[0];}
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function putMonster(s,seat=0,{faceUp=true,position='atk',id}={}){
 const h=holder(s,seat),card=id?takeCard(s,seat,id):(h.hand.shift()??h.deck.shift());
 assert.ok(card);const m={...card,owner:seat%2,faceUp,position,entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(m);lifetime.synchronizeCardLifetimes(s.core);return m;
}
function summonFusionFromExtra(s,seat=0){
 const h=holder(s,seat),card=h.extra?.shift();assert.ok(card,'fixture Fusion available');
 const monster={...card,owner:seat%2,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function bind(s,uid){const b=lifetime.bindTarget(s.core,uid);assert.ok(b);return b;}
function inventory(s){return tag.tagInventory(s).map(c=>[c.uid,c.id,c.entityKind??'card']).sort((a,b)=>a[0].localeCompare(b[0]));}
function sendToGrave(s,seat,uid){
 const team=seat%2,field=s.core.players[team].monsters,i=field.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 s.core.players[team].grave.push(field.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function roundTrip(s,seat,uid){
 const team=seat%2,field=s.core.players[team].monsters,i=field.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const card=field.splice(i,1)[0];s.core.players[team].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);
 const gi=s.core.players[team].grave.findIndex(c=>c.uid===uid),returned=s.core.players[team].grave.splice(gi,1)[0];
 field.push(returned);lifetime.synchronizeCardLifetimes(s.core);
}
function standbyFixture({seat=0,first=0,faceUp=true,position='atk'}={}){
 const s=game({first}),source=putMonster(s,seat,{faceUp,position});
 const event={window:'standby',turn:s.core.turn,controllerTeam:seat%2,standbyEventId:'m767-standby-'+source.uid+'-'+s.core.turn,sourceUid:source.uid,sourceBinding:bind(s,source.uid)};
 return {s,source,event,options:{cureMermaidCardId:source.id}};
}
function graveFixture({ownerSeat=0,fromZone='hand',toTeam=ownerSeat%2}={}){
 const s=game(),card=takeCard(s,ownerSeat,normalIds[0]);
 s.core.players[ownerSeat%2].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);
 const event={window:'sent-to-grave',turn:s.core.turn,graveEventId:'m767-grave-'+card.uid+'-'+fromZone,sourceUid:card.uid,sourceCardId:card.id,ownerSeat,fromZone,toZone:'grave',toTeam};
 return {s,card,event,options:{skullMarkLadybugCardId:card.id}};
}

test('TagDuel accepts twenty Main Deck cards and five Extra cards',()=>assert.doesNotThrow(()=>adapter.assertLpGainTagRules(game({extra0:FUSIONS.slice(0,5)}))));
test('TagDuel accepts thirty Main Deck cards',()=>assert.doesNotThrow(()=>adapter.assertLpGainTagRules(game({cards:THIRTY}))));
test('seven cards may remain in hand until End Phase',()=>{
 const s=game({cards:THIRTY}),p=s.core.players[0];while(p.hand.length<7)p.hand.push(p.deck.shift());
 assert.equal(p.hand.length,7);assert.doesNotThrow(()=>adapter.assertLpGainTagRules(s));assert.equal(p.hand.length,7);
});
test('Field Zone remains separate from the three backrow zones',()=>{
 const fieldId=registry.engineCatalog.find(c=>c.kind==='spell'&&c.field&&registry.getPlayableCard(c.id))?.id;assert.ok(fieldId);
 const s=game({cards:[...MAIN,fieldId,...ST_IDS.slice(0,3)]});
 const card=takeCard(s,0,fieldId);s.core.players[0].field={...card,owner:0,faceUp:true,setTurn:s.core.turn};
 for(const id of ST_IDS.slice(0,3)){const c=takeCard(s,0,id);s.core.players[0].backrow.push({...c,owner:0,faceUp:false,setTurn:s.core.turn});}
 lifetime.synchronizeCardLifetimes(s.core);assert.equal(s.core.players[0].backrow.length,3);assert.ok(s.core.players[0].field);
 assert.doesNotThrow(()=>adapter.assertLpGainTagRules(s));
});
test('normal-lab mode is rejected',()=>assert.throws(()=>adapter.assertLpGainTagRules(game({classic:false})),/TagDuel clássico/));
test('a Main Deck below twenty is rejected',()=>{const s=game();s.reserves[2].deck.pop();assert.throws(()=>adapter.assertLpGainTagRules(s),/fora de 20–30/);});
test('a Main Deck above thirty is rejected',()=>assert.throws(()=>game({cards:[...MAIN,...MAIN.slice(0,11)]})));
test('a sixth Fusion in one physical Extra Deck is rejected',()=>assert.throws(()=>game({extra0:[...FUSIONS.slice(0,5),FUSIONS[0]]})));
test('a summoned Fusion remains counted against its physical Extra Deck',()=>{
 const s=game({extra0:FUSIONS.slice(0,5)});const summoned=summonFusionFromExtra(s,0);
 assert.equal(summoned.id,FUSIONS[0]);assert.doesNotThrow(()=>adapter.assertLpGainTagRules(s));
});
test('a sixth original Fusion is rejected after another leaves the Extra Deck',()=>{
 const s=game({extra0:FUSIONS.slice(0,5)});summonFusionFromExtra(s,0);
 const h=holder(s,0);h.extra.push({...h.extra[0],uid:'m0:extra-overflow'});
 assert.throws(()=>adapter.assertLpGainTagRules(s),/Extra Deck físico excedeu cinco/);
});
test('a non-Fusion card cannot occupy the Extra Deck',()=>assert.throws(()=>game({extra0:[MAIN[0]]}),/Fusão não implementada/));
test('the adapter rejects a fourth monster in the shared three Monster Zones',()=>{const s=game();for(let i=0;i<4;i++)putMonster(s,0);assert.throws(()=>adapter.assertLpGainTagRules(s),/limite de zonas/);});
test('the adapter rejects a fourth Spell/Trap in the shared three zones',()=>{
 const s=game({cards:[...MAIN,...ST_IDS]});for(const id of ST_IDS){const c=takeCard(s,0,id);s.core.players[0].backrow.push({...c,owner:0,faceUp:false,setTurn:s.core.turn});lifetime.synchronizeCardLifetimes(s.core);}
 assert.throws(()=>adapter.assertLpGainTagRules(s),/limite de zonas/);
});
test('Cure Mermaid grants 800 LP during its controller team Standby',()=>{
 const x=standbyFixture(),d=adapter.cureMermaidStandbyDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.reason,'ready');assert.equal(d.lpDelta,800);assert.equal(d.team,0);
});
test('Cure Mermaid works in face-up Defense Position',()=>{
 const x=standbyFixture({position:'def'});assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).canResolve,true);
});
test('Cure Mermaid does not grant LP while face-down',()=>{
 const x=standbyFixture({faceUp:false});assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).reason,'source-not-face-up');
});
test('another monster cannot impersonate Cure Mermaid',()=>{
 const x=standbyFixture();assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,{cureMermaidCardId:'00000001'}).reason,'source-not-cure-mermaid');
});
test('Cure Mermaid must remain on the field',()=>{
 const x=standbyFixture();sendToGrave(x.s,0,x.source.uid);
 assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).reason,'source-not-found');
});
test('Cure Mermaid cannot pay the opposing team during the current Standby',()=>{
 const x=standbyFixture({seat:1,first:0});assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).reason,'wrong-team');
});
test('a stale turn cannot resolve Cure Mermaid',()=>{
 const x=standbyFixture();x.event.turn++;assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).reason,'stale-turn');
});
test('a consumed Standby event cannot resolve twice',()=>{
 const x=standbyFixture();assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,{...x.options,consumedStandbyEventIds:[x.event.standbyEventId]}).reason,'duplicate-standby-event');
});
test('a consumed card-turn key prevents a second gain in the same Standby',()=>{
 const x=standbyFixture(),key=x.event.turn+':'+x.event.controllerTeam+':'+x.source.uid;
 assert.equal(adapter.cureMermaidStandbyDecision(x.s,{...x.event,standbyEventId:'different-id'},{...x.options,consumedStandbyKeys:[key]}).reason,'duplicate-standby-key');
});
test('a negated Cure Mermaid source cannot gain LP',()=>{
 const x=standbyFixture();assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,{...x.options,negatedSourceUids:[x.source.uid]}).reason,'source-negated');
});
test('an unrelated window is ignored for Cure Mermaid',()=>{
 const x=standbyFixture();x.event.window='main';assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).reason,'wrong-window');
});
test('an invalid Cure Mermaid binding is rejected',()=>{
 const x=standbyFixture();x.event.sourceBinding={...x.event.sourceBinding,zone:'grave'};
 assert.throws(()=>adapter.cureMermaidStandbyDecision(x.s,x.event,x.options),/Binding UID\/epoch inválido/);
});
test('a stale Cure Mermaid binding is rejected after leaving and returning',()=>{
 const x=standbyFixture();roundTrip(x.s,0,x.source.uid);
 assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).reason,'stale-source-binding');
});
test('a missing Standby Event ID is rejected',()=>{
 const x=standbyFixture();x.event.standbyEventId=' ';assert.throws(()=>adapter.cureMermaidStandbyDecision(x.s,x.event,x.options),/Standby Event ID obrigatório/);
});
test('an invalid Cure Mermaid team is rejected',()=>{
 const x=standbyFixture();x.event.controllerTeam=2;assert.throws(()=>adapter.cureMermaidStandbyDecision(x.s,x.event,x.options),/Equipe inválida/);
});
test('an invalid Cure Mermaid passcode is rejected',()=>{
 const x=standbyFixture();assert.throws(()=>adapter.cureMermaidStandbyDecision(x.s,x.event,{cureMermaidCardId:'bad'}),/Passcode inválido/);
});
test('a face-up Cure Mermaid owned by inactive seat two still benefits team zero',()=>{
 const x=standbyFixture({seat:2});const d=adapter.cureMermaidStandbyDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.team,0);
});
test('Cure Mermaid benefits team one during team one Standby',()=>{
 const x=standbyFixture({seat:1,first:1});const d=adapter.cureMermaidStandbyDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.team,1);
});
test('a new turn receives a new Cure Mermaid Standby key',()=>{
 const x=standbyFixture();x.s.core.turn++;x.event.turn=x.s.core.turn;x.event.standbyEventId='m767-next-turn';
 const d=adapter.cureMermaidStandbyDecision(x.s,x.event,x.options);assert.equal(d.canResolve,true);
 assert.notEqual(d.standbyKey,'1:0:'+x.source.uid);
});
test('Cure Mermaid evaluation does not mutate shared team LP',()=>{
 const x=standbyFixture(),before=x.s.core.players[0].lp;adapter.cureMermaidStandbyDecision(x.s,x.event,x.options);
 assert.equal(x.s.core.players[0].lp,before);
});
test('Cure Mermaid evaluation does not mutate physical inventory',()=>{
 const x=standbyFixture(),before=inventory(x.s);adapter.cureMermaidStandbyDecision(x.s,x.event,x.options);
 assert.deepEqual(inventory(x.s),before);
});
test('Cure Mermaid decisions do not expose hand or Deck contents',()=>{
 const x=standbyFixture(),json=JSON.stringify(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options));
 assert.equal(json.includes('"hand"'),false);assert.equal(json.includes('"deck"'),false);
});
test('Cure Mermaid is disabled after the duel has finished',()=>{
 const x=standbyFixture();x.s.core.phase='finished';x.s.core.winner=x.s.core.players[0].id;
 assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).reason,'duel-finished');
});
test('Cure Mermaid event team must be the active team',()=>{
 const x=standbyFixture();x.event.controllerTeam=1;
 assert.equal(adapter.cureMermaidStandbyDecision(x.s,x.event,x.options).reason,'wrong-team');
});
test('different Standby turns can each grant the 800 LP gain',()=>{
 const x=standbyFixture();const first=adapter.cureMermaidStandbyDecision(x.s,x.event,x.options);
 x.s.core.turn++;x.event.turn=x.s.core.turn;x.event.standbyEventId='m767-second-standby';
 const second=adapter.cureMermaidStandbyDecision(x.s,x.event,x.options);
 assert.equal(first.canResolve,true);assert.equal(second.canResolve,true);
});
test('Skull-Mark Ladybug gains 1000 LP when sent from a monster zone to GY',()=>{
 const x=graveFixture({fromZone:'monsters'}),d=adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.lpDelta,1000);assert.equal(d.team,0);
});
test('Skull-Mark Ladybug gains 1000 LP when sent from hand to GY',()=>{
 const x=graveFixture({fromZone:'hand'});assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).canResolve,true);
});
test('Skull-Mark Ladybug gains 1000 LP when sent from Deck to GY',()=>{
 const x=graveFixture({fromZone:'deck'});assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).canResolve,true);
});
test('Skull-Mark Ladybug gains 1000 LP when sent from backrow to GY',()=>{
 const x=graveFixture({fromZone:'backrow'});assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).canResolve,true);
});
test('Skull-Mark Ladybug gains 1000 LP when sent from Extra to GY',()=>{
 const x=graveFixture({fromZone:'extra'});assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).canResolve,true);
});
test('Skull-Mark Ladybug gains 1000 LP when sent from banished to GY',()=>{
 const x=graveFixture({fromZone:'banished'});assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).canResolve,true);
});
test('a card already in the Graveyard does not create a new send trigger',()=>{
 const x=graveFixture({fromZone:'grave'});assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'invalid-origin-zone');
});
test('Skull-Mark Ladybug does not trigger when destination is not the Graveyard',()=>{
 const x=graveFixture();x.event.toZone='banished';
 assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'not-sent-to-grave');
});
test('a different monster cannot impersonate Skull-Mark Ladybug',()=>{
 const x=graveFixture();assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,{skullMarkLadybugCardId:'00000001'}).reason,'source-not-skull-mark-ladybug');
});
test('a source UID without a physical owner cannot gain LP',()=>{
 const x=graveFixture();x.event.sourceUid='unknown';assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'source-owner-unknown');
});
test('the event owner seat must match the physical UID owner',()=>{
 const x=graveFixture({ownerSeat:0});x.event.ownerSeat=1;
 assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'owner-seat-mismatch');
});
test('LP is credited to the physical owner team, not the previous controller team',()=>{
 const x=graveFixture({ownerSeat:2,toTeam:0});const d=adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.ownerSeat,2);assert.equal(d.team,0);
});
test('a card cannot be sent to the other physical team Graveyard',()=>{
 const x=graveFixture({ownerSeat:0,toTeam:1});assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'wrong-owner-grave');
});
test('a stale turn cannot resolve the Graveyard LP trigger',()=>{
 const x=graveFixture();x.event.turn++;assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'stale-turn');
});
test('a consumed Graveyard event cannot resolve twice',()=>{
 const x=graveFixture();assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,{...x.options,consumedGraveEventIds:[x.event.graveEventId]}).reason,'duplicate-grave-event');
});
test('a negated Graveyard event does not grant LP',()=>{
 const x=graveFixture();assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,{...x.options,negatedGraveEventIds:[x.event.graveEventId]}).reason,'grave-event-negated');
});
test('a missing Graveyard Event ID is rejected',()=>{
 const x=graveFixture();x.event.graveEventId=' ';assert.throws(()=>adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options),/Grave Event ID obrigatório/);
});
test('an unrelated event window is ignored for Skull-Mark Ladybug',()=>{
 const x=graveFixture();x.event.window='standby';assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'wrong-window');
});
test('an unsupported origin zone is rejected',()=>{
 const x=graveFixture();x.event.fromZone='grave';assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'invalid-origin-zone');
});
test('an invalid Skull-Mark Ladybug passcode is rejected',()=>{
 const x=graveFixture();assert.throws(()=>adapter.skullMarkLadybugGraveDecision(x.s,x.event,{skullMarkLadybugCardId:'bad'}),/Passcode inválido/);
});
test('an inactive seat three owner receives the gain on team one',()=>{
 const x=graveFixture({ownerSeat:3,toTeam:1}),d=adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.team,1);
});
test('a Skull-Mark Ladybug controlled by the opposing team still credits its owner team',()=>{
 const x=graveFixture({ownerSeat:0,toTeam:0});x.event.fromZone='monsters';x.event.controllerTeamAtMove=1;
 const d=adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.team,0);
});
test('Skull-Mark Ladybug event does not require the card to remain in GY at resolution',()=>{
 const x=graveFixture();const i=x.s.core.players[0].grave.findIndex(c=>c.uid===x.card.uid);const card=x.s.core.players[0].grave.splice(i,1)[0];x.s.core.players[0].hand.push(card);lifetime.synchronizeCardLifetimes(x.s.core);
 assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).canResolve,true);
});
test('Skull-Mark Ladybug evaluation does not mutate shared team LP',()=>{
 const x=graveFixture(),before=x.s.core.players[0].lp;adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options);
 assert.equal(x.s.core.players[0].lp,before);
});
test('Skull-Mark Ladybug evaluation does not mutate physical inventory',()=>{
 const x=graveFixture(),before=inventory(x.s);adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options);
 assert.deepEqual(inventory(x.s),before);
});
test('Skull-Mark Ladybug decisions do not expose hand or Deck contents',()=>{
 const x=graveFixture(),json=JSON.stringify(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options));
 assert.equal(json.includes('"hand"'),false);assert.equal(json.includes('"deck"'),false);
});
test('Skull-Mark Ladybug has no once-per-turn restriction across distinct send events',()=>{
 const x=graveFixture(),first=adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options);
 const i=x.s.core.players[0].grave.findIndex(c=>c.uid===x.card.uid),card=x.s.core.players[0].grave.splice(i,1)[0];
 x.s.core.players[0].hand.push(card);lifetime.synchronizeCardLifetimes(x.s.core);
 const hi=x.s.core.players[0].hand.findIndex(c=>c.uid===x.card.uid),again=x.s.core.players[0].hand.splice(hi,1)[0];
 x.s.core.players[0].grave.push(again);lifetime.synchronizeCardLifetimes(x.s.core);
 const second=adapter.skullMarkLadybugGraveDecision(x.s,{...x.event,fromZone:'hand',graveEventId:'m767-second-send'},x.options);
 assert.equal(first.canResolve,true);assert.equal(second.canResolve,true);
});
test('Skull-Mark Ladybug is disabled after the duel has finished',()=>{
 const x=graveFixture();x.s.core.phase='finished';x.s.core.winner=x.s.core.players[0].id;
 assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'duel-finished');
});
test('the adapter returns team-scoped LP deltas rather than changing LP itself',()=>{
 const c=standbyFixture(),g=graveFixture();
 const cd=adapter.cureMermaidStandbyDecision(c.s,c.event,c.options);
 const gd=adapter.skullMarkLadybugGraveDecision(g.s,g.event,g.options);
 assert.equal(cd.lpDelta,800);assert.equal(gd.lpDelta,1000);assert.equal(c.s.core.players[0].lp,4000);assert.equal(g.s.core.players[0].lp,4000);
});
test('both LP triggers are read-only and leave all physical cards unchanged',()=>{
 const c=standbyFixture(),g=graveFixture(),ci=inventory(c.s),gi=inventory(g.s);
 adapter.cureMermaidStandbyDecision(c.s,c.event,c.options);adapter.skullMarkLadybugGraveDecision(g.s,g.event,g.options);
 assert.deepEqual(inventory(c.s),ci);assert.deepEqual(inventory(g.s),gi);
});
test('a malformed team value in a Graveyard event cannot be credited to an unknown team',()=>{
 const x=graveFixture();x.event.toTeam=2;
 assert.equal(adapter.skullMarkLadybugGraveDecision(x.s,x.event,x.options).reason,'wrong-owner-grave');
});
