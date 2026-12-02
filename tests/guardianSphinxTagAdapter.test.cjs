const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const adapter=require('../dist/guardianSphinxTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const MAIN=normalIds.flatMap(id=>[id,id]);
const ST_IDS=registry.engineCatalog.filter(c=>(c.kind==='spell'||c.kind==='trap')&&!c.field&&registry.getPlayableCard(c.id)).slice(0,4).map(c=>c.id);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0).map(c=>c.id);
if(MAIN.length!==20)throw new Error('Fixtures exigem vinte cartas Main Deck certificadas.');
if(ST_IDS.length!==4)throw new Error('Fixtures exigem quatro Magias/Armadilhas certificadas.');
if(FUSIONS.length<5)throw new Error('Fixtures exigem cinco Fusion Monsters certificados.');

function game({first=0,extra0=[],extra2=[],cards=MAIN,classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'member-'+i,name:'Membro '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m764-guardian-sphinx',first,classic});
 s.core.phase='main';s.core.priority=s.core.current;return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function putMonster(s,seat=0,{faceUp=true,position='atk'}={}){
 const h=holder(s,seat),card=h.hand.shift()??h.deck.shift();assert.ok(card,'fixture monster available');
 const m={...card,owner:seat%2,faceUp,position,entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(m);lifetime.synchronizeCardLifetimes(s.core);return m;
}
function takeCard(s,seat,id){
 const h=holder(s,seat);
 for(const zone of [h.hand,h.deck]){const i=zone.findIndex(c=>c.id===id);if(i>=0)return zone.splice(i,1)[0];}
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function putBackrow(s,seat=0,id=ST_IDS[0]){
 const card=takeCard(s,seat,id);s.core.players[seat%2].backrow.push({...card,owner:seat%2,faceUp:false,setTurn:s.core.turn});
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function bind(s,uid){const b=lifetime.bindTarget(s.core,uid);assert.ok(b);return b;}
function inventory(s){return tag.tagInventory(s).map(c=>[c.uid,c.id,c.entityKind??'card']).sort((a,b)=>a[0].localeCompare(b[0]));}
function roundTripTeam(s,team,uid){
 const field=s.core.players[team].monsters,i=field.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const card=field.splice(i,1)[0];s.core.players[team].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);
 const gi=s.core.players[team].grave.findIndex(c=>c.uid===uid);const returned=s.core.players[team].grave.splice(gi,1)[0];
 field.push(returned);lifetime.synchronizeCardLifetimes(s.core);
}
function sendToGraveTeam(s,team,uid){
 const field=s.core.players[team].monsters,i=field.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 s.core.players[team].grave.push(field.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function flipFixture({first=0,sourceSeat=first,targetSeats=[1],cards=MAIN}={}){
 const s=game({first,cards}),source=putMonster(s,sourceSeat),targets=targetSeats.map((seat,i)=>putMonster(s,seat,{faceUp:i%2!==0,position:'def'}));
 const event={window:'flip-summon',turn:s.core.turn,controllerTeam:sourceSeat%2,flipEventId:'m764-flip-'+source.uid,sourceUid:source.uid,sourceBinding:bind(s,source.uid)};
 return {s,source,targets,event,options:{guardianSphinxCardId:source.id}};
}
function setFixture({first=0,sourceSeat=first,faceUp=true,position='atk'}={}){
 const s=game({first}),source=putMonster(s,sourceSeat,{faceUp,position:!faceUp&&position==='atk'?'def':position});
 const event={window:'main-phase',turn:s.core.turn,controllerTeam:sourceSeat%2,activationId:'m764-set-'+source.uid,sourceUid:source.uid,sourceBinding:bind(s,source.uid)};
 return {s,source,event,options:{guardianSphinxCardId:source.id}};
}

test('classic 2v2 accepts twenty Main Deck cards and an Extra Deck of five',()=>{
 const s=game({extra0:FUSIONS.slice(0,5)});assert.doesNotThrow(()=>adapter.assertGuardianSphinxRules(s));
});
test('a seventh card remains in hand until End Phase',()=>{
 const s=game({cards:[...MAIN,...MAIN.slice(0,10)]}),p=s.core.players[0];while(p.hand.length<7)p.hand.push(p.deck.shift());assert.equal(p.hand.length,7);
 assert.doesNotThrow(()=>adapter.assertGuardianSphinxRules(s));assert.equal(p.hand.length,7);
});
test('Field Zone is independent from the three Spell/Trap Zones',()=>{
 const fieldId=registry.engineCatalog.find(c=>c.kind==='spell'&&c.field&&registry.getPlayableCard(c.id))?.id;assert.ok(fieldId);
 const s=game({cards:[...MAIN,fieldId,...ST_IDS.slice(0,3)]}),p=s.core.players[0],field=takeCard(s,0,fieldId);
 p.field={...field,owner:0,faceUp:true,setTurn:s.core.turn};for(const id of ST_IDS.slice(0,3))putBackrow(s,0,id);
 assert.equal(p.backrow.length,3);assert.ok(p.field);assert.doesNotThrow(()=>adapter.assertGuardianSphinxRules(s));
});
test('normal-lab mode is rejected',()=>assert.throws(()=>adapter.assertGuardianSphinxRules(game({classic:false})),/TagDuel clássico/));
test('a physical Main Deck below twenty is rejected',()=>{
 const s=game();s.reserves[2].deck.pop();assert.throws(()=>adapter.assertGuardianSphinxRules(s),/fora de 20–30/);
});
test('a physical Main Deck above thirty is rejected',()=>assert.throws(()=>adapter.assertGuardianSphinxRules(game({cards:[...MAIN,...MAIN.slice(0,11)]}))));
test('a sixth Fusion in one physical Extra Deck is rejected',()=>{
 assert.throws(()=>game({extra0:[...FUSIONS.slice(0,5),FUSIONS[0]]}),/Deck Adicional: máximo de 5 cartas/);
});
test('a non-Fusion card cannot occupy the Extra Deck',()=>assert.throws(()=>adapter.assertGuardianSphinxRules(game({extra0:[MAIN[0]]}))));
test('four monsters exceed the shared three Monster Zones',()=>{
 const s=game();for(let i=0;i<4;i++)putMonster(s,0);assert.throws(()=>adapter.assertGuardianSphinxRules(s),/limite de zonas/);
});
test('four Spell/Trap cards exceed the shared three Spell/Trap Zones',()=>{
 const s=game({cards:[...MAIN,...ST_IDS]});for(const id of ST_IDS)putBackrow(s,0,id);
 assert.throws(()=>adapter.assertGuardianSphinxRules(s),/Spell\/Trap Zones/);
});
test('valid Flip Summon resolves and returns the opponent team field',()=>{
 const x=flipFixture({targetSeats:[1]});const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.equal(p.canResolve,true);assert.equal(p.reason,'ready');assert.equal(p.returns.length,1);
});
test('the non-targeting effect returns every opposing monster, not a chosen subset',()=>{
 const x=flipFixture({targetSeats:[1,3]});const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.equal(p.returns.length,2);assert.deepEqual(p.returns.map(r=>r.uid).sort(),x.targets.map(t=>t.uid).sort());
});
test('the effect includes an inactive physical teammate controlled by the opponent team',()=>{
 const x=flipFixture({first:0,targetSeats:[3]});const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.equal(p.returns[0].ownerSeat,3);assert.equal(p.returns[0].destination,'owner-hand');
});
test('the return instruction preserves physical owner rather than current controller',()=>{
 const x=flipFixture({targetSeats:[]}),stolen=putMonster(x.s,0);
 x.s.core.players[0].monsters=x.s.core.players[0].monsters.filter(c=>c.uid!==stolen.uid);
 stolen.owner=1;x.s.core.players[1].monsters.push(stolen);lifetime.synchronizeCardLifetimes(x.s.core);
 const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.equal(p.returns.length,1);assert.equal(p.returns[0].uid,stolen.uid);assert.equal(p.returns[0].ownerSeat,0);
});
test('face-down opponent monsters are returned without exposing their card ID',()=>{
 const x=flipFixture({targetSeats:[1]});assert.equal(x.targets[0].faceUp,false);
 const r=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).returns[0];
 assert.equal(r.faceUp,false);assert.equal(Object.hasOwn(r,'cardId'),false);
});
test('face-up opponent monsters include their public card ID',()=>{
 const x=flipFixture({targetSeats:[1]});x.targets[0].faceUp=true;
 const r=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).returns[0];
 assert.equal(r.faceUp,true);assert.equal(r.cardId,x.targets[0].id);
});
test('tokens leave the field instead of being returned to a hand',()=>{
 const x=flipFixture({targetSeats:[]}),token={id:MAIN[0],uid:'m1:token-m764-one',entityKind:'token',owner:1,faceUp:true,position:'atk',entered:x.s.core.turn,changed:x.s.core.turn};
 x.s.core.players[1].monsters.push(token);lifetime.synchronizeCardLifetimes(x.s.core);
 const r=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).returns[0];
 assert.equal(r.destination,'remove-token');assert.equal(Object.hasOwn(r,'ownerSeat'),false);
});
test('mixed monster and token fields produce distinct return destinations',()=>{
 const x=flipFixture({targetSeats:[1]});const token={id:MAIN[0],uid:'m1:token-m764-two',entityKind:'token',owner:1,faceUp:true,position:'atk',entered:x.s.core.turn,changed:x.s.core.turn};
 x.s.core.players[1].monsters.push(token);lifetime.synchronizeCardLifetimes(x.s.core);
 const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.deepEqual(p.returns.map(r=>r.destination).sort(),['owner-hand','remove-token']);
});
test('no opposing monsters still produces a successful non-targeting resolution',()=>{
 const x=flipFixture({targetSeats:[]});const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.equal(p.canResolve,true);assert.deepEqual(p.returns,[]);
});
test('resolution reads monsters that arrive after the Flip Summon event was created',()=>{
 const x=flipFixture({targetSeats:[]});const late=putMonster(x.s,1);
 const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.deepEqual(p.returns.map(r=>r.uid),[late.uid]);
});
test('resolution excludes monsters that left before the effect resolves',()=>{
 const x=flipFixture({targetSeats:[1]}),target=x.targets[0];
 sendToGraveTeam(x.s,1,target.uid);
 const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.deepEqual(p.returns,[]);
});
test('the source Guardian Sphinx is never included among opposing returns',()=>{
 const x=flipFixture({targetSeats:[1]});const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.equal(p.returns.some(r=>r.uid===x.source.uid),false);
});
test('a return binding is valid before movement',()=>{
 const x=flipFixture({targetSeats:[1]}),r=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).returns[0];
 assert.equal(adapter.guardianSphinxReturnBindingValid(x.s,r),true);
});
test('a return binding becomes stale after the exact UID leaves and re-enters the Monster Zone',()=>{
 const x=flipFixture({targetSeats:[1]}),r=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).returns[0];
 roundTripTeam(x.s,1,r.uid);assert.equal(adapter.guardianSphinxReturnBindingValid(x.s,r),false);
});
test('a stale source UID/epoch cannot resolve the Flip Summon effect',()=>{
 const x=flipFixture({targetSeats:[1]});roundTripTeam(x.s,0,x.source.uid);
 assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).reason,'stale-source-binding');
});
test('a wrong event window is ignored',()=>{
 const x=flipFixture();x.event.window='flip-trigger';
 assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).reason,'wrong-window');
});
test('a stale turn is ignored',()=>{
 const x=flipFixture();x.event.turn--;
 assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).reason,'stale-turn');
});
test('Flip Summon resolution outside Main Phase is rejected',()=>{
 const x=flipFixture();x.s.core.phase='battle';
 assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).reason,'wrong-phase');
});
test('Flip Summon resolution without team priority is rejected',()=>{
 const x=flipFixture();x.s.core.priority=1;
 assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).reason,'wrong-turn-or-priority');
});
test('a consumed Flip Event cannot resolve twice',()=>{
 const x=flipFixture();assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,{...x.options,consumedFlipEventIds:[x.event.flipEventId]}).reason,'duplicate-flip-event');
});
test('a negated Guardian Sphinx source does not resolve',()=>{
 const x=flipFixture();assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,{...x.options,negatedSourceUids:[x.source.uid]}).reason,'source-negated');
});
test('a missing source UID does not resolve',()=>{
 const x=flipFixture();x.event.sourceUid='m0:missing';
 assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).reason,'source-not-found');
});
test('a different monster identity cannot impersonate Guardian Sphinx',()=>{
 const x=flipFixture();assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,{guardianSphinxCardId:'00000001'}).reason,'source-not-guardian-sphinx');
});
test('a face-down source cannot resolve its Flip Summon trigger',()=>{
 const x=flipFixture();x.source.faceUp=false;x.source.position='def';
 assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).reason,'source-not-face-up');
});
test('a face-up Defense source is not a successful Flip Summon event',()=>{
 const x=flipFixture();x.source.position='def';
 assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).reason,'source-not-face-up-attack');
});
test('a forged source binding zone is rejected',()=>{
 const x=flipFixture();x.event.sourceBinding={...x.event.sourceBinding,zone:'grave'};
 assert.throws(()=>adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options),/Binding UID\/epoch inválido/);
});
test('a forged source binding UID is rejected',()=>{
 const x=flipFixture();x.event.sourceBinding={...x.event.sourceBinding,uid:'m0:forged'};
 assert.throws(()=>adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options),/Binding UID\/epoch inválido/);
});
test('a missing Flip Event ID is rejected as malformed input',()=>{
 const x=flipFixture();x.event.flipEventId='';
 assert.throws(()=>adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options),/Flip Event ID obrigatório/);
});
test('the Flip Summon decision is read-only and conserves every physical UID',()=>{
 const x=flipFixture({targetSeats:[1,3]}),before=inventory(x.s);
 adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);assert.deepEqual(inventory(x.s),before);
});
test('the effect resolves for the second active physical teammate in 2v2',()=>{
 const x=flipFixture({first:2,sourceSeat:2,targetSeats:[3]});
 const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 assert.equal(p.canResolve,true);assert.equal(p.team,0);assert.equal(p.returns[0].ownerSeat,3);
});
test('a seventh card in the physical owner hand is not discarded before End Phase',()=>{
 const x=flipFixture({targetSeats:[1],cards:[...MAIN,...MAIN.slice(0,10)]});const owner=holder(x.s,1);while(owner.hand.length<7)owner.hand.push(owner.deck.shift());
 assert.equal(owner.hand.length,7);assert.equal(adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options).canResolve,true);
});
test('the once-per-turn position effect changes only the requested action plan',()=>{
 const x=setFixture(),before=inventory(x.s),p=adapter.guardianSphinxSetDecision(x.s,x.event,x.options);
 assert.equal(p.action,'set-face-down-defense');assert.equal(p.reason,'ready');assert.equal(p.binding.uid,x.source.uid);
 assert.deepEqual(inventory(x.s),before);assert.equal(x.source.faceUp,true);
});
test('the position effect is once per physical copy and turn',()=>{
 const x=setFixture(),key=x.source.uid+':'+x.s.core.turn;
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,{...x.options,usedSetTurnKeys:[key]}).reason,'already-set-this-turn');
});
test('the position effect is available again on a later turn',()=>{
 const x=setFixture(),old=x.s.core.turn;x.s.core.turn++;x.event.turn++;
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,{...x.options,usedSetTurnKeys:[x.source.uid+':'+old]}).reason,'ready');
});
test('a second physical copy has its own once-per-turn allowance',()=>{
 const x=setFixture(),second=putMonster(x.s,0),event={...x.event,activationId:'second-copy',sourceUid:second.uid,sourceBinding:bind(x.s,second.uid)};
 const p=adapter.guardianSphinxSetDecision(x.s,event,{guardianSphinxCardId:second.id,usedSetTurnKeys:[x.source.uid+':'+x.s.core.turn]});
 assert.equal(p.reason,'ready');
});
test('the position effect ignores the wrong event window',()=>{
 const x=setFixture();x.event.window='flip-summon';
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'wrong-window');
});
test('the position effect ignores a stale turn',()=>{
 const x=setFixture();x.event.turn--;
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'stale-turn');
});
test('the position effect cannot activate outside Main Phase',()=>{
 const x=setFixture();x.s.core.phase='battle';
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'wrong-phase');
});
test('the position effect requires team priority',()=>{
 const x=setFixture();x.s.core.priority=1;
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'wrong-turn-or-priority');
});
test('the position effect rejects a repeated activation ID',()=>{
 const x=setFixture();assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,{...x.options,usedActivationIds:[x.event.activationId]}).reason,'duplicate-activation');
});
test('the position effect rejects a negated source',()=>{
 const x=setFixture();assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,{...x.options,negatedSourceUids:[x.source.uid]}).reason,'source-negated');
});
test('the position effect rejects a missing source',()=>{
 const x=setFixture();x.event.sourceUid='m0:missing';
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'source-not-found');
});
test('the position effect rejects a different monster identity',()=>{
 const x=setFixture();assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,{guardianSphinxCardId:'00000001'}).reason,'source-not-guardian-sphinx');
});
test('the position effect requires a face-up Guardian Sphinx',()=>{
 const x=setFixture({faceUp:false});
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'source-not-face-up');
});
test('the position effect rejects a stale source binding',()=>{
 const x=setFixture();roundTripTeam(x.s,0,x.source.uid);
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'stale-source-binding');
});
test('the position effect accepts a face-up Defense Position source',()=>{
 const x=setFixture({position:'def'});
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'ready');
});
test('the position effect rejects malformed activation IDs',()=>{
 const x=setFixture();x.event.activationId='';
 assert.throws(()=>adapter.guardianSphinxSetDecision(x.s,x.event,x.options),/Activation ID obrigatório/);
});
test('the position effect rejects a forged binding zone',()=>{
 const x=setFixture();x.event.sourceBinding={...x.event.sourceBinding,zone:'grave'};
 assert.throws(()=>adapter.guardianSphinxSetDecision(x.s,x.event,x.options),/Binding UID\/epoch inválido/);
});
test('the position effect is read-only and does not flip the source itself',()=>{
 const x=setFixture(),before=inventory(x.s),faceUp=x.source.faceUp,position=x.source.position;
 adapter.guardianSphinxSetDecision(x.s,x.event,x.options);
 assert.deepEqual(inventory(x.s),before);assert.equal(x.source.faceUp,faceUp);assert.equal(x.source.position,position);
});
test('the position effect resolves for the second active physical teammate',()=>{
 const x=setFixture({first:2,sourceSeat:2});
 assert.equal(adapter.guardianSphinxSetDecision(x.s,x.event,x.options).reason,'ready');
});
test('the position effect is per-copy rather than a team-wide once-per-turn lock',()=>{
 const x=setFixture(),second=putMonster(x.s,0),key=x.source.uid+':'+x.s.core.turn;
 const event={...x.event,activationId:'copy-two',sourceUid:second.uid,sourceBinding:bind(x.s,second.uid)};
 assert.equal(adapter.guardianSphinxSetDecision(x.s,event,{guardianSphinxCardId:second.id,usedSetTurnKeys:[key]}).reason,'ready');
});
test('all returned non-token cards resolve to an existing physical owner hand',()=>{
 const x=flipFixture({targetSeats:[1,3]});
 const p=adapter.guardianSphinxFlipSummonDecision(x.s,x.event,x.options);
 for(const r of p.returns){assert.ok(Array.isArray(holder(x.s,r.ownerSeat).hand));}
});
