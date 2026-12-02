const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const adapter=require('../dist/lpFusionSummonTagAdapter');
const F5='89112729',F6='86164529',F7='02504891',F9='27134689',F7B='41462083';
const FUSIONS=[F5,F6,F7,F9,F7B];
const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const MAIN=normalIds.flatMap(id=>[id,id]);
const ST_IDS=registry.engineCatalog.filter(c=>(c.kind==='spell'||c.kind==='trap')&&!c.field&&registry.getPlayableCard(c.id)).slice(0,4).map(c=>c.id);
if(MAIN.length!==20)throw new Error('Fixtures exigem vinte cartas principais certificadas.');
if(ST_IDS.length!==4)throw new Error('Fixtures exigem quatro Magias/Armadilhas certificadas.');
function game({first=0,extra0=FUSIONS,extra2=FUSIONS,cards=MAIN,classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'member-'+i,name:'Membro '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m762-lp-fusion-regression',first,classic});s.core.phase='main';s.core.priority=s.core.current;return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function putMonster(s,seat=0,{faceUp=true,position='atk'}={}){
 const team=seat%2,h=holder(s,seat),card=h.hand.shift();assert.ok(card);
 const m={...card,owner:team,faceUp,position,entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[team].monsters.push(m);lifetime.synchronizeCardLifetimes(s.core);return m;
}
function takeCard(s,seat,id){
 const h=holder(s,seat),zones=[h.hand,h.deck],zone=zones.find(a=>a.some(c=>c.id===id));assert.ok(zone);
 const i=zone.findIndex(c=>c.id===id);return zone.splice(i,1)[0];
}
function putBackrow(s,seat=0,id=ST_IDS[0]){
 const team=seat%2,card=takeCard(s,seat,id);
 s.core.players[team].backrow.push({...card,owner:team,faceUp:false,setTurn:s.core.turn});
 lifetime.synchronizeCardLifetimes(s.core);
}
function fusion(s,seat,id){const c=holder(s,seat).extra.find(c=>c.id===id);assert.ok(c);return c;}
function bind(s,uid){const b=lifetime.bindTarget(s.core,uid);assert.ok(b);return b;}
function inventory(s){return tag.tagInventory(s).map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]));}
function roundTrip(s,seat,zone,uid){
 const team=seat%2,h=holder(s,seat),from=zone==='extra'?h.extra:s.core.players[team].monsters,i=from.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const card=from.splice(i,1)[0];s.core.players[team].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);
 from.push(s.core.players[team].grave.pop());lifetime.synchronizeCardLifetimes(s.core);
}
function scientist({first=0,seat=first,fusionId=F5}={}){
 const s=game({first}),source=putMonster(s,seat),f=fusion(s,seat,fusionId);
 return {s,seat,source,f,event:{turn:s.core.turn,team:seat%2,activationId:'m762-act',sourceUid:source.uid,sourceBinding:bind(s,source.uid),fusionUid:f.uid,fusionBinding:bind(s,f.uid)},options:{magicalScientistCardId:source.id}};
}
function summoner({first=0,seat=first,tributeSeat=seat,fusionId=F9}={}){
 const s=game({first}),source=putMonster(s,seat),tribute=putMonster(s,tributeSeat),f=fusion(s,seat,fusionId);
 return {s,seat,source,tribute,f,event:{window:'flip-trigger',turn:s.core.turn,controllerTeam:seat%2,flipEventId:'m762-flip',sourceUid:source.uid,sourceBinding:bind(s,source.uid),tributeUid:tribute.uid,tributeBinding:bind(s,tribute.uid),fusionUid:f.uid,fusionBinding:bind(s,f.uid)},options:{summonerOfIllusionsCardId:source.id}};
}
function summonToField(s,seat,f){
 const team=seat%2,h=holder(s,seat),i=h.extra.findIndex(c=>c.uid===f.uid);assert.notEqual(i,-1);
 const card=h.extra.splice(i,1)[0],m={...card,owner:team,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[team].monsters.push(m);lifetime.synchronizeCardLifetimes(s.core);return m;
}
function record(kind='scientist'){
 const fx=kind==='scientist'?scientist():summoner();
 const plan=kind==='scientist'?adapter.magicalScientistSummonDecision(fx.s,fx.event,fx.options):adapter.summonerOfIllusionsDecision(fx.s,fx.event,fx.options);
 assert.equal(plan.canSummon,true);const m=summonToField(fx.s,fx.seat,fx.f),rec=adapter.createTemporaryFusionRecord(fx.s,plan,bind(fx.s,m.uid));
 return {...fx,plan,m,rec};
}

test('Fusion metadata is monsterType plus a material array, never boolean true',()=>{
 const c=registry.engineCard(F5);assert.equal(c.monsterType,'fusion');assert.ok(Array.isArray(c.fusion));assert.doesNotThrow(()=>adapter.assertLpFusionSummonRules(game()));
});
test('classic rules accept 20 Main Deck cards and five Fusion cards in Extra',()=>assert.doesNotThrow(()=>adapter.assertLpFusionSummonRules(game())));
test('a seventh card stays in hand until End Phase',()=>{
 const s=game(),p=s.core.players[0];p.hand.push(...p.deck.splice(0,3));assert.equal(p.hand.length,7);
 assert.doesNotThrow(()=>adapter.assertLpFusionSummonRules(s));assert.equal(p.hand.length,7);
});
test('Field Zone remains separate from three Spell/Trap Zones',()=>{
 const id=registry.engineCatalog.find(c=>c.kind==='spell'&&c.field&&registry.getPlayableCard(c.id))?.id;assert.ok(id);
 const s=game({cards:[...MAIN,id,...ST_IDS.slice(0,3)]}),p=s.core.players[0],card=takeCard(s,0,id);
 p.field={...card,owner:0,faceUp:true,setTurn:s.core.turn};
 for(const backrowId of ST_IDS.slice(0,3))putBackrow(s,0,backrowId);lifetime.synchronizeCardLifetimes(s.core);
 assert.equal(p.backrow.length,3);assert.ok(p.field);assert.doesNotThrow(()=>adapter.assertLpFusionSummonRules(s));
});
test('normal-lab mode is rejected',()=>assert.throws(()=>adapter.assertLpFusionSummonRules(game({classic:false,extra0:[],extra2:[]})),/TagDuel clássico/));
test('legacy before-draw/7-card profile is rejected',()=>{const s=game();s.core.rulesVersion='speed-rpg-v2';assert.throws(()=>adapter.assertLpFusionSummonRules(s),/Deck 20–30/);});
test('a physical Main Deck below twenty is rejected',()=>{const s=game();s.reserves[2].deck.pop();assert.throws(()=>adapter.assertLpFusionSummonRules(s),/fora de 20–30/);});
test('a physical Main Deck above thirty is rejected',()=>assert.throws(()=>adapter.assertLpFusionSummonRules(game({cards:[...MAIN,...MAIN.slice(0,11)]}))));
test('non-Fusion cards cannot occupy the Extra Deck',()=>assert.throws(()=>game({extra0:[MAIN[0]],extra2:[]})));
test('an Extra Deck above five is rejected',()=>assert.throws(()=>adapter.assertLpFusionSummonRules(game({extra0:[...FUSIONS,F5],extra2:[]}))));
test('Fusion Monsters cannot be stored in a hand',()=>{
 const s=game(),p=s.core.players[0];p.hand.push(p.extra.shift());lifetime.synchronizeCardLifetimes(s.core);
 assert.throws(()=>adapter.assertLpFusionSummonRules(s));
});
test('four monsters exceed the shared three Monster Zones',()=>{const s=game();for(let i=0;i<4;i++)putMonster(s);assert.throws(()=>adapter.assertLpFusionSummonRules(s));});
test('four valid Spell/Trap cards exceed the shared three Spell/Trap Zones',()=>{const s=game({cards:[...MAIN,...ST_IDS]});for(const id of ST_IDS)putBackrow(s,0,id);assert.throws(()=>adapter.assertLpFusionSummonRules(s));});

test('Magical Scientist pays 1000 LP at activation, selects Level 5 and forbids direct attacks',()=>{
 const x=scientist(),before=inventory(x.s),p=adapter.magicalScientistSummonDecision(x.s,x.event,x.options);
 assert.equal(p.canActivate,true);assert.equal(p.canSummon,true);assert.equal(p.reason,'ready');assert.equal(p.costLP,1000);
 assert.equal(p.costTiming,'activation');assert.equal(p.fusionLevel,5);assert.equal(p.cannotAttackDirectly,true);assert.equal(p.ownerSeat,0);
 assert.deepEqual(inventory(x.s),before);
});
test('Magical Scientist accepts Level 6 but rejects Level 7',()=>{
 const a=scientist({fusionId:F6}),b=scientist({fusionId:F7});
 assert.equal(adapter.magicalScientistSummonDecision(a.s,a.event,a.options).fusionLevel,6);
 assert.equal(adapter.magicalScientistSummonDecision(b.s,b.event,b.options).reason,'fusion-level-too-high');
});
test('Magical Scientist works for the active second physical teammate',()=>{
 const x=scientist({first:2,seat:2,fusionId:F6}),p=adapter.magicalScientistSummonDecision(x.s,x.event,x.options);
 assert.equal(p.canActivate,true);assert.equal(p.ownerSeat,2);
});
test('Magical Scientist decision is read-only and conserves physical inventory',()=>{
 const x=scientist(),before=inventory(x.s);adapter.magicalScientistSummonDecision(x.s,x.event,x.options);assert.deepEqual(inventory(x.s),before);
});
const scientistRejects=[
 ['insufficient LP',x=>x.s.core.players[x.seat%2].lp=999,'insufficient-lp'],
 ['no free Monster Zone',x=>{putMonster(x.s,x.seat);putMonster(x.s,x.seat);},'no-monster-zone'],
 ['wrong phase',x=>x.s.core.phase='battle','wrong-phase'],
 ['stale turn',x=>x.event.turn--,'wrong-turn-or-priority'],
 ['wrong active team',x=>x.event.team=1,'wrong-turn-or-priority'],
 ['duplicate activation',x=>x.options.usedActivationIds=[x.event.activationId],'duplicate-activation'],
 ['negated source',x=>x.options.negatedSourceUids=[x.source.uid],'source-negated'],
 ['missing source',x=>x.event.sourceUid='m0:missing','source-not-found'],
 ['wrong source identity',x=>x.options.magicalScientistCardId='00000001','source-not-magical-scientist'],
 ['face-down source',x=>x.source.faceUp=false,'source-not-face-up'],
 ['source zone reincarnation',x=>roundTrip(x.s,x.seat,'monsters',x.source.uid),'stale-source-binding'],
 ['inactive partner Extra Deck',x=>{const f=fusion(x.s,2,F5);x.event.fusionUid=f.uid;x.event.fusionBinding=bind(x.s,f.uid);},'fusion-not-in-active-extra'],
 ['Fusion zone reincarnation',x=>roundTrip(x.s,x.seat,'extra',x.f.uid),'stale-fusion-binding']
];
for(const [label,mutate,reason] of scientistRejects)test('Magical Scientist rejects '+label,()=>{
 const x=scientist();mutate(x);assert.equal(adapter.magicalScientistSummonDecision(x.s,x.event,x.options).reason,reason);
});

test('Summoner of Illusions resolves its FLIP trigger and defers tribute to resolution',()=>{
 const x=summoner(),before=inventory(x.s),p=adapter.summonerOfIllusionsDecision(x.s,x.event,x.options);
 assert.equal(p.canResolve,true);assert.equal(p.canSummon,true);assert.equal(p.reason,'ready');assert.equal(p.tributeUid,x.tribute.uid);
 assert.equal(p.tributeTiming,'resolution');assert.equal(p.costLP,0);assert.equal(p.cleanupKind,'destroy-to-grave');assert.equal(p.ownerSeat,0);
 assert.deepEqual(inventory(x.s),before);
});
test('Summoner of Illusions can tribute a physical monster owned by its partner',()=>{
 const x=summoner({tributeSeat:2}),p=adapter.summonerOfIllusionsDecision(x.s,x.event,x.options);
 assert.equal(p.canResolve,true);assert.match(p.tributeUid,/^m2:/);
});
test('Summoner of Illusions has no Fusion Level 6 restriction',()=>{
 const x=summoner({fusionId:F9}),p=adapter.summonerOfIllusionsDecision(x.s,x.event,x.options);
 assert.equal(p.canResolve,true);assert.equal(p.fusionCardId,F9);
});
test('Summoner of Illusions decision is read-only and conserves inventory',()=>{
 const x=summoner(),before=inventory(x.s);adapter.summonerOfIllusionsDecision(x.s,x.event,x.options);assert.deepEqual(inventory(x.s),before);
});
const summonerRejects=[
 ['wrong window',x=>x.event.window='main','wrong-window'],
 ['stale turn',x=>x.event.turn--,'stale-turn'],
 ['duplicate Flip Event',x=>x.options.consumedFlipEventIds=[x.event.flipEventId],'duplicate-flip-event'],
 ['negated source',x=>x.options.negatedSourceUids=[x.source.uid],'source-negated'],
 ['missing source',x=>x.event.sourceUid='m0:missing','source-not-found'],
 ['wrong source identity',x=>x.options.summonerOfIllusionsCardId='00000001','source-not-summoner'],
 ['face-down source',x=>x.source.faceUp=false,'source-not-face-up'],
 ['source zone reincarnation',x=>roundTrip(x.s,x.seat,'monsters',x.source.uid),'stale-source-binding'],
 ['missing tribute',x=>x.event.tributeUid='m0:missing','tribute-not-found'],
 ['self tribute',x=>{x.event.tributeUid=x.source.uid;x.event.tributeBinding=x.event.sourceBinding;},'cannot-tribute-source'],
 ['tribute zone reincarnation',x=>roundTrip(x.s,x.seat,'monsters',x.tribute.uid),'stale-tribute-binding'],
 ['inactive partner Extra Deck',x=>{const f=fusion(x.s,2,F9);x.event.fusionUid=f.uid;x.event.fusionBinding=bind(x.s,f.uid);},'fusion-not-in-active-extra'],
 ['Fusion zone reincarnation',x=>roundTrip(x.s,x.seat,'extra',x.f.uid),'stale-fusion-binding']
];
for(const [label,mutate,reason] of summonerRejects)test('Summoner of Illusions rejects '+label,()=>{
 const x=summoner();mutate(x);assert.equal(adapter.summonerOfIllusionsDecision(x.s,x.event,x.options).reason,reason);
});

test('Magical Scientist cleanup returns the exact UID to its physical owner Extra Deck',()=>{
 const x=record('scientist'),p=adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.s.core.turn});
 assert.equal(p.action,'return-to-extra');assert.equal(p.uid,x.m.uid);assert.equal(p.ownerSeat,0);
});
test('Summoner of Illusions cleanup destroys the exact Fusion UID to Graveyard',()=>{
 const x=record('summoner'),p=adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.s.core.turn});
 assert.equal(p.action,'destroy-to-grave');assert.equal(p.uid,x.m.uid);
});
test('temporary Fusion record rejects a non-summonable plan',()=>{
 const x=scientist(),p=adapter.magicalScientistSummonDecision(x.s,x.event,x.options),m=summonToField(x.s,x.seat,x.f);p.canSummon=false;
 assert.throws(()=>adapter.createTemporaryFusionRecord(x.s,p,bind(x.s,m.uid)),/Plano de Fusion Summon/);
});
test('temporary Fusion record rejects a stale turn plan',()=>{
 const x=scientist(),p=adapter.magicalScientistSummonDecision(x.s,x.event,x.options),m=summonToField(x.s,x.seat,x.f);p.turn--;
 assert.throws(()=>adapter.createTemporaryFusionRecord(x.s,p,bind(x.s,m.uid)),/outro turno/);
});
test('temporary Fusion record requires a Monster Zone binding',()=>{
 const x=scientist(),p=adapter.magicalScientistSummonDecision(x.s,x.event,x.options);
 assert.throws(()=>adapter.createTemporaryFusionRecord(x.s,p,x.event.fusionBinding),/Binding UID\/epoch inválido/);
});
test('temporary Fusion record rejects a summoned Fusion that left and returned',()=>{
 const x=scientist(),p=adapter.magicalScientistSummonDecision(x.s,x.event,x.options),m=summonToField(x.s,x.seat,x.f),b=bind(x.s,m.uid);
 roundTrip(x.s,x.seat,'monsters',m.uid);assert.throws(()=>adapter.createTemporaryFusionRecord(x.s,p,b),/obsoleto/);
});
test('temporary Fusion record rejects a changed card identity',()=>{
 const x=scientist(),p=adapter.magicalScientistSummonDecision(x.s,x.event,x.options),m=summonToField(x.s,x.seat,x.f);m.id=MAIN[0];
 assert.throws(()=>adapter.createTemporaryFusionRecord(x.s,p,bind(x.s,m.uid)),/não corresponde ao plano/);
});
test('temporary Fusion record rejects a forged physical owner',()=>{
 const x=scientist(),p=adapter.magicalScientistSummonDecision(x.s,x.event,x.options),m=summonToField(x.s,x.seat,x.f);p.ownerSeat=1;
 assert.throws(()=>adapter.createTemporaryFusionRecord(x.s,p,bind(x.s,m.uid)),/não corresponde ao plano/);
});
test('cleanup ignores a non-End-Phase window',()=>{
 const x=record();assert.equal(adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'standby',turn:x.rec.turn}).reason,'wrong-window');
});
test('cleanup ignores a stale turn',()=>{
 const x=record();assert.equal(adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.rec.turn-1}).reason,'stale-turn');
});
test('cleanup is idempotent after its record is consumed',()=>{
 const x=record();assert.equal(adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.rec.turn},[x.rec.recordId]).reason,'already-consumed');
});
test('cleanup rejects a Fusion that left and returned after record creation',()=>{
 const x=record();roundTrip(x.s,x.seat,'monsters',x.m.uid);
 assert.equal(adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.rec.turn}).reason,'stale-fusion-binding');
});
test('cleanup detects a changed Fusion identity',()=>{
 const x=record();x.m.id=MAIN[0];
 assert.equal(adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.rec.turn}).reason,'fusion-card-changed');
});
test('cleanup verifies the physical owner encoded in the UID',()=>{
 const x=record();x.rec.ownerSeat=1;
 assert.equal(adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.rec.turn}).reason,'owner-mismatch');
});
test('cleanup rejects an unknown cleanup policy',()=>{
 const x=record();x.rec.cleanupKind='unknown';
 assert.throws(()=>adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.rec.turn}));
});
test('cleanup is read-only; the host performs the physical movement',()=>{
 const x=record(),before=inventory(x.s);adapter.endPhaseFusionCleanupDecision(x.s,x.rec,{window:'end-phase',turn:x.rec.turn});assert.deepEqual(inventory(x.s),before);
});
test('both decision adapters preserve every physical UID and grant no inventory',()=>{
 const a=scientist(),ai=inventory(a.s);adapter.magicalScientistSummonDecision(a.s,a.event,a.options);assert.deepEqual(inventory(a.s),ai);
 const b=summoner(),bi=inventory(b.s);adapter.summonerOfIllusionsDecision(b.s,b.event,b.options);assert.deepEqual(inventory(b.s),bi);
});