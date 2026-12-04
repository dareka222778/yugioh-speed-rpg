const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const tokens=require('../dist/tokens');
const adapter=require('../dist/slateWarriorTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const MAIN=normalIds.flatMap(id=>[id,id]);
const MAIN21=[...MAIN,MAIN[0]];
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const ST_IDS=registry.engineCatalog.filter(c=>(c.kind==='spell'||c.kind==='trap')&&!c.field&&registry.getPlayableCard(c.id)).slice(0,4).map(c=>c.id);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0&&registry.getPlayableCard(c.id)).map(c=>c.id);
if(MAIN.length!==20)throw new Error('Fixtures exigem vinte cartas Main Deck certificadas.');
if(THIRTY.length!==30)throw new Error('Fixtures exigem trinta cartas Main Deck distintas.');
if(ST_IDS.length!==4)throw new Error('Fixtures exigem quatro Magias/Armadilhas certificadas.');
if(FUSIONS.length<5)throw new Error('Fixtures exigem cinco Fusion Monsters certificados.');

function game({first=0,extra0=[],extra2=[],cards=MAIN,classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'member-'+i,name:'Membro '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m766-slate-warrior',first,classic});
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
 assert.ok(card,'fixture monster available');
 const m={...card,owner:seat%2,faceUp,position,entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(m);lifetime.synchronizeCardLifetimes(s.core);return m;
}
function summonFusionFromExtra(s,seat=0){
 const h=holder(s,seat),card=h.extra?.shift();assert.ok(card,'fixture Fusion available');
 const monster={...card,owner:seat%2,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function putBackrow(s,seat=0,id=ST_IDS[0]){
 const card=takeCard(s,seat,id);s.core.players[seat%2].backrow.push({...card,owner:seat%2,faceUp:false,setTurn:s.core.turn});
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function putField(s,seat=0,id){
 const card=takeCard(s,seat,id);s.core.players[seat%2].field={...card,owner:seat%2,faceUp:true,setTurn:s.core.turn};
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function bind(s,uid){const b=lifetime.bindTarget(s.core,uid);assert.ok(b);return b;}
function inventory(s){return tag.tagInventory(s).map(c=>[c.uid,c.id,c.entityKind??'card']).sort((a,b)=>a[0].localeCompare(b[0]));}
function sendToDestination(s,seat,uid,destination){
 const team=seat%2,field=s.core.players[team].monsters,i=field.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const card=field.splice(i,1)[0];
 if(destination==='grave')s.core.players[team].grave.push(card);
 else if(destination==='banished')(s.core.players[team].banished??=[]).push(card);
 else if(destination==='deck')holder(s,seat).deck.push(card);
 else if(destination==='hand')holder(s,seat).hand.push(card);
 else throw new Error('Destino inválido para fixture.');
 lifetime.synchronizeCardLifetimes(s.core);
}
function roundTripMonster(s,seat,uid){
 const team=seat%2,field=s.core.players[team].monsters,i=field.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const card=field.splice(i,1)[0];s.core.players[team].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);
 const gi=s.core.players[team].grave.findIndex(c=>c.uid===uid);const returned=s.core.players[team].grave.splice(gi,1)[0];
 field.push(returned);lifetime.synchronizeCardLifetimes(s.core);
}
function flipFixture({sourceSeat=0,faceUp=true,position='atk',cause='flip-summon'}={}){
 const s=game(),source=putMonster(s,sourceSeat,{faceUp,position});
 const event={window:'flip',turn:s.core.turn,controllerTeam:sourceSeat%2,flipEventId:'m766-flip-'+source.uid,sourceUid:source.uid,sourceBinding:bind(s,source.uid),cause};
 return {s,source,event,options:{slateWarriorCardId:source.id}};
}
function battleFixture({sourceSeat=0,destroyerSeat=1,sourceFaceUp=true,cards=MAIN,destination='grave'}={}){
 const s=game({cards}),source=putMonster(s,sourceSeat,{faceUp:sourceFaceUp,position:sourceFaceUp?'atk':'def'});
 const destroyer=putMonster(s,destroyerSeat,{faceUp:true,position:'atk'});
 sendToDestination(s,sourceSeat,source.uid,destination);
 const event={window:'battle-destroyed',turn:s.core.turn,battleEventId:'m766-battle-'+source.uid,cause:'battle',destroyedUid:source.uid,destroyedCardId:source.id,destroyerUid:destroyer.uid,destroyerBinding:bind(s,destroyer.uid),destination};
 return {s,source,destroyer,event,options:{slateWarriorCardId:source.id}};
}

test('classic 2v2 accepts twenty Main Deck cards and an Extra Deck of five',()=>{
 const s=game({extra0:FUSIONS.slice(0,5)});assert.doesNotThrow(()=>adapter.assertSlateWarriorRules(s));
});
test('classic 2v2 accepts thirty Main Deck cards',()=>{
 const s=game({cards:THIRTY});assert.doesNotThrow(()=>adapter.assertSlateWarriorRules(s));
});
test('a seventh card remains in hand until End Phase',()=>{
 const s=game({cards:THIRTY}),p=s.core.players[0];while(p.hand.length<7)p.hand.push(p.deck.shift());
 assert.equal(p.hand.length,7);assert.doesNotThrow(()=>adapter.assertSlateWarriorRules(s));assert.equal(p.hand.length,7);
});
test('Field Zone is independent from three Spell/Trap Zones',()=>{
 const fieldId=registry.engineCatalog.find(c=>c.kind==='spell'&&c.field&&registry.getPlayableCard(c.id))?.id;assert.ok(fieldId);
 const s=game({cards:[...MAIN,fieldId,...ST_IDS.slice(0,3)]});putField(s,0,fieldId);for(const id of ST_IDS.slice(0,3))putBackrow(s,0,id);
 assert.equal(s.core.players[0].backrow.length,3);assert.ok(s.core.players[0].field);assert.doesNotThrow(()=>adapter.assertSlateWarriorRules(s));
});
test('normal-lab mode is rejected',()=>assert.throws(()=>adapter.assertSlateWarriorRules(game({classic:false})),/TagDuel clássico/));
test('a physical Main Deck below twenty is rejected',()=>{
 const s=game();s.reserves[2].deck.pop();assert.throws(()=>adapter.assertSlateWarriorRules(s),/fora de 20–30/);
});
test('a physical Main Deck above thirty is rejected',()=>assert.throws(()=>adapter.assertSlateWarriorRules(game({cards:[...MAIN,...MAIN.slice(0,11)]}))));
test('a sixth Fusion in one physical Extra Deck is rejected',()=>{
 assert.throws(()=>game({extra0:[...FUSIONS.slice(0,5),FUSIONS[0]]}),/máximo de 5/);
});
test('a summoned Fusion remains counted against its physical Extra Deck',()=>{
 const s=game({extra0:FUSIONS.slice(0,5)});const summoned=summonFusionFromExtra(s,0);
 assert.equal(summoned.id,FUSIONS[0]);assert.doesNotThrow(()=>adapter.assertSlateWarriorRules(s));
});
test('a sixth original Fusion is rejected even after another leaves the Extra Deck',()=>{
 const s=game({extra0:FUSIONS.slice(0,5)});summonFusionFromExtra(s,0);
 const h=holder(s,0);h.extra.push({...h.extra[0],uid:'m0:extra-overflow'});
 assert.throws(()=>adapter.assertSlateWarriorRules(s),/Extra Deck físico excedeu cinco/);
});
test('a non-Fusion card cannot occupy the Extra Deck',()=>assert.throws(()=>game({extra0:[MAIN[0]]}),/Fusão não implementada/));
test('the adapter rejects a fourth monster in the shared three Monster Zones',()=>{
 const s=game();for(let i=0;i<4;i++)putMonster(s,0);
 assert.throws(()=>adapter.assertSlateWarriorRules(s),/limite de zonas/);
});
test('the adapter rejects a fourth Spell/Trap card in the shared three zones',()=>{
 const s=game({cards:[...MAIN,...ST_IDS]});for(const id of ST_IDS)putBackrow(s,0,id);
 assert.throws(()=>adapter.assertSlateWarriorRules(s),/limite de zonas/);
});
test('a valid Flip Summon grants 500 ATK and DEF',()=>{
 const x=flipFixture();const d=adapter.slateWarriorFlipDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.reason,'ready');assert.equal(d.atkDelta,500);assert.equal(d.defDelta,500);
});
test('the FLIP effect also accepts a battle flip',()=>{
 const x=flipFixture({cause:'battle'});assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).canResolve,true);
});
test('the FLIP effect also accepts an effect-caused flip',()=>{
 const x=flipFixture({cause:'effect'});assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).canResolve,true);
});
test('a face-up Defense Position Slate Warrior can resolve its FLIP effect',()=>{
 const x=flipFixture({position:'def'});assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).canResolve,true);
});
test('a source that is still face-down cannot resolve the FLIP effect',()=>{
 const x=flipFixture({faceUp:false});const d=adapter.slateWarriorFlipDecision(x.s,x.event,x.options);
 assert.equal(d.reason,'source-not-face-up');assert.equal(d.canResolve,false);
});
test('a different monster cannot impersonate Slate Warrior',()=>{
 const x=flipFixture();const d=adapter.slateWarriorFlipDecision(x.s,x.event,{slateWarriorCardId:'00000001'});
 assert.equal(d.reason,'source-not-slate-warrior');
});
test('a source that left the field is not found',()=>{
 const x=flipFixture();sendToDestination(x.s,0,x.source.uid,'grave');
 assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).reason,'source-not-found');
});
test('a stale turn cannot resolve a FLIP event',()=>{
 const x=flipFixture();x.event.turn++;
 assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).reason,'stale-turn');
});
test('a consumed FLIP event cannot resolve twice',()=>{
 const x=flipFixture();assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,{...x.options,consumedFlipEventIds:[x.event.flipEventId]}).reason,'duplicate-flip-event');
});
test('a negated Slate Warrior source cannot resolve its FLIP effect',()=>{
 const x=flipFixture();assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,{...x.options,negatedSourceUids:[x.source.uid]}).reason,'source-negated');
});
test('the event controller must match the team currently controlling Slate Warrior',()=>{
 const x=flipFixture();x.event.controllerTeam=1;
 assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).reason,'source-not-found');
});
test('an unrelated event window is ignored',()=>{
 const x=flipFixture();x.event.window='battle' ;
 assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).reason,'wrong-window');
});
test('an invalid source binding is rejected before resolution',()=>{
 const x=flipFixture();x.event.sourceBinding={...x.event.sourceBinding,zone:'grave'};
 assert.throws(()=>adapter.slateWarriorFlipDecision(x.s,x.event,x.options),/Binding UID\/epoch inválido/);
});
test('a source binding is stale after the card leaves and returns to the field',()=>{
 const x=flipFixture();roundTripMonster(x.s,0,x.source.uid);
 assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).reason,'stale-source-binding');
});
test('a missing Flip Event ID is rejected',()=>{
 const x=flipFixture();x.event.flipEventId=' ';assert.throws(()=>adapter.slateWarriorFlipDecision(x.s,x.event,x.options),/Flip Event ID obrigatório/);
});
test('an invalid Slate Warrior passcode is rejected',()=>{
 const x=flipFixture();assert.throws(()=>adapter.slateWarriorFlipDecision(x.s,x.event,{slateWarriorCardId:'bad'}),/Passcode inválido/);
});
test('an invalid team is rejected',()=>{
 const x=flipFixture();x.event.controllerTeam=2;assert.throws(()=>adapter.slateWarriorFlipDecision(x.s,x.event,x.options),/Equipe inválida/);
});
test('different Flip Event IDs may resolve in the same turn',()=>{
 const x=flipFixture();const first=adapter.slateWarriorFlipDecision(x.s,x.event,x.options);
 const second=adapter.slateWarriorFlipDecision(x.s,{...x.event,flipEventId:'m766-flip-second'},x.options);
 assert.equal(first.canResolve,true);assert.equal(second.canResolve,true);
});
test('an inactive physical partner may control Slate Warrior for the active team',()=>{
 const x=flipFixture({sourceSeat:2});const d=adapter.slateWarriorFlipDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.team,0);
});
test('the opposing team may control Slate Warrior normally',()=>{
 const x=flipFixture({sourceSeat:1});assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event,x.options).canResolve,true);
});
test('FLIP evaluation does not mutate physical inventory',()=>{
 const x=flipFixture(),before=inventory(x.s);adapter.slateWarriorFlipDecision(x.s,x.event,x.options);
 assert.deepEqual(inventory(x.s),before);
});
test('FLIP evaluation does not apply the stat increase automatically',()=>{
 const x=flipFixture();assert.equal(x.source.atkBoost,0);assert.equal(x.source.defBoost,0);
 adapter.slateWarriorFlipDecision(x.s,x.event,x.options);
 assert.equal(x.source.atkBoost,0);assert.equal(x.source.defBoost,0);
});
test('FLIP decisions do not expose Deck or hand contents',()=>{
 const x=flipFixture(),d=adapter.slateWarriorFlipDecision(x.s,x.event,x.options),json=JSON.stringify(d);
 assert.equal(json.includes('"deck"'),false);assert.equal(json.includes('"hand"'),false);
});
test('an invalid FLIP cause is rejected',()=>{
 const x=flipFixture();x.event.cause='summon';assert.throws(()=>adapter.slateWarriorFlipDecision(x.s,x.event,x.options),/Causa FLIP inválida/);
});
test('the default real passcode is not confused with a fixture card',()=>{
 const x=flipFixture();assert.equal(adapter.slateWarriorFlipDecision(x.s,x.event).reason,'source-not-slate-warrior');
});
test('a valid battle-destruction event reduces the destroyer by 500 ATK and DEF',()=>{
 const x=battleFixture();const d=adapter.slateWarriorBattleDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.reason,'ready');assert.equal(d.atkDelta,-500);assert.equal(d.defDelta,-500);
});
test('the battle trigger still applies when Slate Warrior was face-down before destruction',()=>{
 const x=battleFixture({sourceFaceUp:false});assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).canResolve,true);
});
test('the battle trigger is not restricted to a Graveyard destination',()=>{
 for(const destination of ['banished','deck','hand']){
  const x=battleFixture({destination});assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).canResolve,true);
 }
});
test('the battle trigger requires Slate Warrior in the event destination',()=>{
 const x=battleFixture({destination:'hand'});x.event.destination='grave';
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'destroyed-card-not-in-destination');
});
test('the battle trigger follows the physical inactive partner hand',()=>{
 const x=battleFixture({sourceSeat:2,destroyerSeat:1,destination:'hand'});
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).canResolve,true);
});
test('the battle trigger checks the physical card identity at its destination',()=>{
 const x=battleFixture();const held=x.s.core.players[0].grave.find(c=>c.uid===x.source.uid);assert.ok(held);
 held.id=MAIN.find(id=>id!==x.source.id);
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'destroyed-card-not-in-destination');
});
test('unsupported battle destinations are rejected',()=>{
 const x=battleFixture();x.event.destination='extra';
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'invalid-destination');
});
test('effect destruction does not trigger the battle effect',()=>{
 const x=battleFixture();x.event.cause='effect';
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'not-destroyed-by-battle');
});
test('a different destroyed card cannot trigger Slate Warrior',()=>{
 const x=battleFixture();x.event.destroyedCardId='00000001';
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'source-not-slate-warrior');
});
test('a stale turn cannot resolve the battle trigger',()=>{
 const x=battleFixture();x.event.turn++;
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'stale-turn');
});
test('a consumed battle event cannot resolve twice',()=>{
 const x=battleFixture();assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,{...x.options,consumedBattleEventIds:[x.event.battleEventId]}).reason,'duplicate-battle-event');
});
test('a negated battle trigger does not resolve',()=>{
 const x=battleFixture();assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,{...x.options,negatedBattleEventIds:[x.event.battleEventId]}).reason,'battle-event-negated');
});
test('a destroyer that left the field is not affected',()=>{
 const x=battleFixture();sendToDestination(x.s,1,x.destroyer.uid,'grave');
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'destroyer-not-found');
});
test('a destroyer that left and returned has a stale binding',()=>{
 const x=battleFixture();roundTripMonster(x.s,1,x.destroyer.uid);
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'stale-destroyer-binding');
});
test('an invalid destroyer binding is rejected',()=>{
 const x=battleFixture();x.event.destroyerBinding={...x.event.destroyerBinding,zone:'grave'};
 assert.throws(()=>adapter.slateWarriorBattleDecision(x.s,x.event,x.options),/Binding UID\/epoch inválido/);
});
test('a destroyed UID without a physical owner is rejected',()=>{
 const x=battleFixture();x.event.destroyedUid='unknown-uid';
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'source-owner-unknown');
});
test('the destroyed card cannot also be its own destroyer',()=>{
 const x=battleFixture();x.event.destroyerUid=x.event.destroyedUid;
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'source-and-destroyer-same');
});
test('a missing Battle Event ID is rejected',()=>{
 const x=battleFixture();x.event.battleEventId=' ';
 assert.throws(()=>adapter.slateWarriorBattleDecision(x.s,x.event,x.options),/Battle Event ID obrigatório/);
});
test('an unrelated battle window is ignored',()=>{
 const x=battleFixture();x.event.window='flip';
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).reason,'wrong-window');
});
test('an invalid battle passcode is rejected',()=>{
 const x=battleFixture();assert.throws(()=>adapter.slateWarriorBattleDecision(x.s,x.event,{slateWarriorCardId:'bad'}),/Passcode inválido/);
});
test('a token may be the monster that destroyed Slate Warrior',()=>{
 const x=battleFixture();const token=tokens.createTokenGroup(x.s.core,1,1,'atk')[0];
 x.event.destroyerUid=token.uid;x.event.destroyerBinding=bind(x.s,token.uid);
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).canResolve,true);
});
test('an inactive physical partner may own the destroyed Slate Warrior',()=>{
 const x=battleFixture({sourceSeat:2,destroyerSeat:1});
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).canResolve,true);
});
test('an inactive physical partner may be the destroyer',()=>{
 const x=battleFixture({sourceSeat:0,destroyerSeat:3});
 assert.equal(adapter.slateWarriorBattleDecision(x.s,x.event,x.options).canResolve,true);
});
test('battle evaluation does not move or grant any card',()=>{
 const x=battleFixture(),before=inventory(x.s);adapter.slateWarriorBattleDecision(x.s,x.event,x.options);
 assert.deepEqual(inventory(x.s),before);
});
test('battle evaluation does not apply the stat reduction automatically',()=>{
 const x=battleFixture();assert.equal(x.destroyer.atkBoost,0);assert.equal(x.destroyer.defBoost,0);
 adapter.slateWarriorBattleDecision(x.s,x.event,x.options);
 assert.equal(x.destroyer.atkBoost,0);assert.equal(x.destroyer.defBoost,0);
});
test('battle decisions do not expose Deck or hand contents',()=>{
 const x=battleFixture(),d=adapter.slateWarriorBattleDecision(x.s,x.event,x.options),json=JSON.stringify(d);
 assert.equal(json.includes('"deck"'),false);assert.equal(json.includes('"hand"'),false);
});
test('the battle trigger identifies only the monster that destroyed Slate Warrior',()=>{
 const x=battleFixture(),d=adapter.slateWarriorBattleDecision(x.s,x.event,x.options);
 assert.equal(d.destroyerUid,x.destroyer.uid);assert.equal(d.destroyerBinding.zone,'monsters');
 assert.equal(Object.hasOwn(d,'targets'),false);
});
test('a destroyer on the opposing team is affected without team-side rewriting',()=>{
 const x=battleFixture({sourceSeat:0,destroyerSeat:1}),d=adapter.slateWarriorBattleDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);assert.equal(d.destroyerUid,x.destroyer.uid);
});
test('two physical copies can produce independent battle events',()=>{
 const s=game(),sourceA=putMonster(s,0),sourceB=putMonster(s,0),destroyerA=putMonster(s,1),destroyerB=putMonster(s,1);
 sendToDestination(s,0,sourceA.uid,'grave');sendToDestination(s,0,sourceB.uid,'grave');
 const eventA={window:'battle-destroyed',turn:s.core.turn,battleEventId:'m766-a',cause:'battle',destroyedUid:sourceA.uid,destroyedCardId:sourceA.id,destroyerUid:destroyerA.uid,destroyerBinding:bind(s,destroyerA.uid),destination:'grave'};
 const eventB={window:'battle-destroyed',turn:s.core.turn,battleEventId:'m766-b',cause:'battle',destroyedUid:sourceB.uid,destroyedCardId:sourceB.id,destroyerUid:destroyerB.uid,destroyerBinding:bind(s,destroyerB.uid),destination:'grave'};
 assert.equal(adapter.slateWarriorBattleDecision(s,eventA,{slateWarriorCardId:sourceA.id}).canResolve,true);
 assert.equal(adapter.slateWarriorBattleDecision(s,eventB,{slateWarriorCardId:sourceB.id}).canResolve,true);
});
test('the battle effect does not require the destroyer to be a Fiend',()=>{
 const x=battleFixture(),d=adapter.slateWarriorBattleDecision(x.s,x.event,x.options);
 assert.equal(d.canResolve,true);
});
test('the adapter leaves consumption of event IDs to the host',()=>{
 const x=battleFixture(),ids=[x.event.battleEventId],before=ids.slice();
 adapter.slateWarriorBattleDecision(x.s,x.event,{...x.options,consumedBattleEventIds:[]});
 assert.deepEqual(ids,before);
});
test('the adapter is read-only for both FLIP and battle decisions',()=>{
 const f=flipFixture(),b=battleFixture(),beforeF=inventory(f.s),beforeB=inventory(b.s);
 adapter.slateWarriorFlipDecision(f.s,f.event,f.options);adapter.slateWarriorBattleDecision(b.s,b.event,b.options);
 assert.deepEqual(inventory(f.s),beforeF);assert.deepEqual(inventory(b.s),beforeB);
});
