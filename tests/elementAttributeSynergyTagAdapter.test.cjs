const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const mod=require('../dist/elementAttributeSynergyTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.engineCard(id)?.level??0)<=4);
const pickNormal=attribute=>normalIds.find(id=>registry.engineCard(id)?.attribute?.toUpperCase()===attribute);
const FIRE=pickNormal('FIRE');
const WIND=pickNormal('WIND');
const EARTH=pickNormal('EARTH');
const EFFECT=registry.engineCatalog.find(card=>card.kind==='monster'&&card.monsterType==='effect'&&registry.getPlayableCard(card.id))?.id;
const FIELD=registry.engineCatalog.find(card=>card.kind==='spell'&&card.field&&registry.getPlayableCard(card.id))?.id;
const SPELL_TRAPS=registry.engineCatalog.filter(card=>(card.kind==='spell'||card.kind==='trap')&&!card.field&&registry.getPlayableCard(card.id)).slice(0,4).map(card=>card.id);
const FUSIONS=registry.engineCatalog.filter(card=>card.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0&&registry.getPlayableCard(card.id)).map(card=>card.id);
const proxies=normalIds.filter(id=>id!==FIRE&&id!==WIND&&id!==EARTH).slice(0,2);
const DRAGON_PROXY=proxies[0];
const SAURUS_PROXY=proxies[1];
const fillers=normalIds.filter(id=>![FIRE,WIND,EARTH,DRAGON_PROXY,SAURUS_PROXY].includes(id)).slice(0,6);
const NORMAL_TARGET=fillers[0];
const MAIN=[DRAGON_PROXY,SAURUS_PROXY,FIRE,FIRE,FIRE,WIND,WIND,WIND,EARTH,EARTH,EARTH,EFFECT,EFFECT,EFFECT,...fillers];
const THIRTY=normalIds.slice(0,30);
const MIXED=[...SPELL_TRAPS,...MAIN.slice(0,16)];
if(normalIds.length<30||!FIRE||!WIND||!EARTH||!EFFECT||!FIELD||SPELL_TRAPS.length!==4||FUSIONS.length<6||
 !DRAGON_PROXY||!SAURUS_PROXY||!NORMAL_TARGET||MAIN.length!==20||THIRTY.length!==30||MIXED.length!==20){
 throw new Error('Fixtures incompletas para M772.');
}

function game({first=0,cards=MAIN,extra0=[],extra2=[],classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'m772-'+i,name:'M772 '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m772-element-attribute',first,classic});
 if(classic){s.core.phase='main';s.core.resume='main';s.core.priority=s.core.current;}
 return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function takeFromSeat(s,seat,id){
 const h=holder(s,seat);
 for(const zone of [h.hand,h.deck]){const i=zone.findIndex(card=>card.id===id);if(i>=0)return zone.splice(i,1)[0];}
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function putMonster(s,seat,id,faceUp=true){
 const card=takeFromSeat(s,seat,id);
 const monster={...card,owner:seat%2,faceUp,position:faceUp?'atk':'def',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function putBackrow(s,seat,id){
 const card=takeFromSeat(s,seat,id);s.core.players[seat%2].backrow.push({...card,faceUp:false,setTurn:s.core.turn});
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function moveToGrave(s,uid,team){
 const p=s.core.players[team],i=p.monsters.findIndex(card=>card.uid===uid);assert.notEqual(i,-1);
 p.grave.push(p.monsters.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function moveToBanished(s,uid,team){
 const p=s.core.players[team],i=p.monsters.findIndex(card=>card.uid===uid);
 if(i>=0)p.banished.push(p.monsters.splice(i,1)[0]);
 else{
  const g=p.grave.findIndex(card=>card.uid===uid);assert.notEqual(g,-1);p.banished.push(p.grave.splice(g,1)[0]);
 }
 lifetime.synchronizeCardLifetimes(s.core);
}
function returnToField(s,uid,team){
 const p=s.core.players[team],i=p.grave.findIndex(card=>card.uid===uid);assert.notEqual(i,-1);
 const card=p.grave.splice(i,1)[0];p.monsters.push({...card,owner:team,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0});
 lifetime.synchronizeCardLifetimes(s.core);
}
function faceDown(s,uid,team){
 const card=s.core.players[team].monsters.find(item=>item.uid===uid);assert.ok(card);
 card.faceUp=false;card.position='def';lifetime.synchronizeCardLifetimes(s.core);
}
function moveControl(s,uid,fromTeam,toTeam){
 const from=s.core.players[fromTeam],i=from.monsters.findIndex(card=>card.uid===uid);assert.notEqual(i,-1);
 s.core.players[toTeam].monsters.push(from.monsters.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function inventory(s){
 return tag.tagInventory(s).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function lookup(id){
 if(id===DRAGON_PROXY)return {kind:'elementDragon',attribute:'LIGHT',monsterType:'effect',baseAtk:1500};
 if(id===SAURUS_PROXY)return {kind:'elementSaurus',attribute:'DARK',monsterType:'effect',baseAtk:1500};
 return mod.defaultElementAttributeLookup(id);
}
function adapter(){return mod.createElementAttributeAdapter(lookup);}
function atkFixture(kind,{sourceSeat=0,sourceFaceUp=true,fire=true,fireSeat=2,fireFaceUp=true}={}){
 const s=game({first:sourceSeat}),source=putMonster(s,sourceSeat,kind==='elementDragon'?DRAGON_PROXY:SAURUS_PROXY,sourceFaceUp);
 const fireMonster=fire?putMonster(s,fireSeat,FIRE,fireFaceUp):undefined;
 const a=adapter(),session=a.createSession(s);return {s,a,session,source,fireMonster};
}
function battleFixture(kind,{sourceSeat=0,opponentSeat=1,sourceFaceUp=true,condition=true,conditionFaceUp=true,
 conditionSeat,attackerIsSource=true,destroyedByBattle=true,moveTarget=true,targetId=EFFECT,
 eventId='event-'+kind,battleId='battle-'+kind,turn,opponentTeamOverride}={}){
 const s=game({first:sourceSeat}),source=putMonster(s,sourceSeat,kind==='elementDragon'?DRAGON_PROXY:SAURUS_PROXY,sourceFaceUp);
 const conditionId=kind==='elementDragon'?WIND:EARTH;
 const conditionMonster=condition?putMonster(s,conditionSeat??((sourceSeat+2)%4),conditionId,conditionFaceUp):undefined;
 const target=putMonster(s,opponentSeat,targetId,true);
 if(moveTarget)moveToGrave(s,target.uid,opponentSeat%2);
 s.core.phase='battle';
 const a=adapter(),session=a.createSession(s);
 const event={eventId,battleId,turn:turn??s.core.turn,sourceUid:source.uid,sourceTeam:sourceSeat%2,
  opponentUid:target.uid,opponentTeam:opponentTeamOverride??opponentSeat%2,
  attackerUid:attackerIsSource?source.uid:target.uid,destroyedByBattle};
 return {s,a,session,source,target,conditionMonster,event,sourceSeat,opponentSeat};
}
const scenarios=[];
function scenario(name,fn){scenarios.push({name,fn});}

scenario('owner rules accept a 20-card Main Deck',()=>assert.doesNotThrow(()=>mod.assertElementAttributeTagRules(game())));
scenario('owner rules accept a 30-card Main Deck',()=>assert.doesNotThrow(()=>mod.assertElementAttributeTagRules(game({cards:THIRTY}))));
scenario('owner rules accept five Fusion cards per physical owner',()=>assert.doesNotThrow(()=>mod.assertElementAttributeTagRules(game({extra0:FUSIONS.slice(0,5)}))));
scenario('owner rules reject six Fusion cards',()=>assert.throws(()=>game({extra0:FUSIONS.slice(0,6)})));
scenario('owner rules reject nineteen Main Deck cards',()=>assert.throws(()=>game({cards:MAIN.slice(0,19)})));
scenario('owner rules reject thirty-one Main Deck cards',()=>assert.throws(()=>game({cards:[...THIRTY,THIRTY[0]]})));
scenario('owner rules reject a fourth Monster Zone',()=>{const s=game();for(let i=0;i<4;i++)putMonster(s,0,normalIds[i]);assert.throws(()=>mod.assertElementAttributeTagRules(s));});
scenario('owner rules reject a fourth Spell Trap Zone',()=>{const s=game({cards:MIXED});for(const id of SPELL_TRAPS)putBackrow(s,0,id);assert.throws(()=>mod.assertElementAttributeTagRules(s));});
scenario('a six-card hand remains legal before End Phase',()=>{const s=game(),p=holder(s,0);p.hand.push(...p.deck.splice(0,2));assert.equal(p.hand.length,6);assert.doesNotThrow(()=>mod.assertElementAttributeTagRules(s));assert.equal(p.hand.length,6);});
scenario('Field Zone remains independent of the three Spell Trap Zones',()=>{const s=game({cards:[...MAIN,FIELD]});const card=takeFromSeat(s,0,FIELD);s.core.players[0].field={...card,faceUp:false,setTurn:s.core.turn};lifetime.synchronizeCardLifetimes(s.core);assert.doesNotThrow(()=>mod.assertElementAttributeTagRules(s));assert.equal(s.core.players[0].backrow.length,0);});
scenario('normal laboratory is rejected by the classic adapter',()=>assert.throws(()=>mod.assertElementAttributeTagRules(game({classic:false})),/TagDuel clássico/));
scenario('duplicate physical UIDs are rejected',()=>{const s=game(),m=putMonster(s,0,NORMAL_TARGET);s.core.players[1].monsters.push({...m});assert.throws(()=>mod.assertElementAttributeTagRules(s));});
scenario('default lookup identifies Element Dragon',()=>assert.deepEqual(mod.defaultElementAttributeLookup(mod.ELEMENT_DRAGON_ID),{kind:'elementDragon',attribute:'LIGHT',monsterType:'effect',baseAtk:1500}));
scenario('default lookup identifies Element Saurus',()=>assert.deepEqual(mod.defaultElementAttributeLookup(mod.ELEMENT_SAURUS_ID),{kind:'elementSaurus',attribute:'DARK',monsterType:'effect',baseAtk:1500}));
scenario('default lookup reads ordinary monster attributes from metadata',()=>assert.equal(mod.defaultElementAttributeLookup(FIRE).attribute,'FIRE'));
scenario('unknown card IDs do not become attribute monsters',()=>assert.equal(mod.defaultElementAttributeLookup('99999999'),undefined));
scenario('session clones the caller duel and preserves physical inventory',()=>{const s=game(),before=inventory(s),a=adapter(),session=a.createSession(s);assert.notEqual(session.duel,s);assert.deepEqual(inventory(session.duel),before);assert.deepEqual(inventory(s),before);});
scenario('Element Dragon has no conditional ATK bonus without FIRE',()=>{const x=atkFixture('elementDragon',{fire:false}),r=x.a.evaluateAtk(x.session,x.source.uid);assert.equal(r.status,'active');assert.equal(r.atkDelta,0);});
scenario('Element Dragon gains 500 ATK from a FIRE monster on its team',()=>{const x=atkFixture('elementDragon',{fireSeat:0}),r=x.a.evaluateAtk(x.session,x.source.uid);assert.equal(r.atkDelta,500);});
scenario('Element Dragon gains 500 ATK from its partner field',()=>{const x=atkFixture('elementDragon',{fireSeat:2}),r=x.a.evaluateAtk(x.session,x.source.uid);assert.equal(r.atkDelta,500);});
scenario('Element Dragon gains 500 ATK from the opposing field',()=>{const x=atkFixture('elementDragon',{fireSeat:1}),r=x.a.evaluateAtk(x.session,x.source.uid);assert.equal(r.atkDelta,500);});
scenario('face-down FIRE does not grant Element Dragon ATK',()=>{const x=atkFixture('elementDragon',{fireFaceUp:false}),r=x.a.evaluateAtk(x.session,x.source.uid);assert.equal(r.atkDelta,0);});
scenario('FIRE in the Graveyard does not grant Element Dragon ATK',()=>{const x=atkFixture('elementDragon',{fire:false});const fire=putMonster(x.session.duel,2,FIRE);moveToGrave(x.session.duel,fire.uid,0);assert.equal(x.a.evaluateAtk(x.session,x.source.uid).atkDelta,0);});
scenario('FIRE in a private hand or Deck does not grant Element Dragon ATK',()=>{const x=atkFixture('elementDragon',{fire:false});assert.equal(x.a.evaluateAtk(x.session,x.source.uid).atkDelta,0);});
scenario('multiple FIRE monsters do not stack the Element Dragon bonus',()=>{const x=atkFixture('elementDragon',{fire:false});putMonster(x.session.duel,2,FIRE);putMonster(x.session.duel,0,FIRE);assert.equal(x.a.evaluateAtk(x.session,x.source.uid).atkDelta,500);});
scenario('Element Saurus gains the same 500 ATK FIRE bonus',()=>{const x=atkFixture('elementSaurus',{fireSeat:1}),r=x.a.evaluateAtk(x.session,x.source.uid);assert.equal(r.atkDelta,500);});
scenario('face-down FIRE does not grant Element Saurus ATK',()=>{const x=atkFixture('elementSaurus',{fireFaceUp:false}),r=x.a.evaluateAtk(x.session,x.source.uid);assert.equal(r.atkDelta,0);});
scenario('ATK preview includes existing boosts without mutating them',()=>{const x=atkFixture('elementDragon'),m=x.session.duel.core.players[0].monsters.find(card=>card.uid===x.source.uid);m.atkBoost=250;const r=x.a.evaluateAtk(x.session,x.source.uid);assert.equal(r.previewAtk,2250);assert.equal(m.atkBoost,250);});
scenario('FIRE bonus is recalculated when the source leaves the field',()=>{const x=atkFixture('elementDragon');assert.equal(x.a.evaluateAtk(x.session,x.source.uid).atkDelta,500);moveToGrave(x.session.duel,x.fireMonster.uid,0);assert.equal(x.a.evaluateAtk(x.session,x.source.uid).atkDelta,0);});
scenario('face-down Element Dragon is inactive',()=>{const x=atkFixture('elementDragon',{sourceFaceUp:false});assert.equal(x.a.evaluateAtk(x.session,x.source.uid).status,'inactive');});
scenario('a removed Element Saurus is inactive',()=>{const x=atkFixture('elementSaurus',{fire:false});moveToGrave(x.session.duel,x.source.uid,0);assert.equal(x.a.evaluateAtk(x.session,x.source.uid).status,'inactive');});
scenario('ordinary monsters do not receive Element attribute evaluations',()=>{const s=game(),m=putMonster(s,0,NORMAL_TARGET),a=adapter(),session=a.createSession(s);assert.equal(a.evaluateAtk(session,m.uid),undefined);});
scenario('a Field Spell is not treated as a FIRE monster',()=>{const s=game({cards:[...MAIN,FIELD]}),source=putMonster(s,0,DRAGON_PROXY),field=takeFromSeat(s,1,FIELD);s.core.players[1].field={...field,faceUp:true,setTurn:s.core.turn,resolved:true};lifetime.synchronizeCardLifetimes(s.core);const a=adapter(),session=a.createSession(s);assert.equal(a.evaluateAtk(session,source.uid).atkDelta,0);});
scenario('attribute lookup sees monsters on all four physical seats',()=>{for(const seat of [0,1,2,3]){const x=atkFixture('elementDragon',{fireSeat:seat});assert.equal(x.a.evaluateAtk(x.session,x.source.uid).atkDelta,500);}});
scenario('stat queries preserve inventory and source attack counters',()=>{const x=atkFixture('elementDragon'),before=inventory(x.session.duel),m=x.session.duel.core.players[0].monsters.find(card=>card.uid===x.source.uid),attacked=m.attacked;x.a.evaluateAtk(x.session,x.source.uid);assert.deepEqual(inventory(x.session.duel),before);assert.equal(m.attacked,attacked);});
scenario('Element Dragon grants one follow-up after destroying an opponent monster by battle with WIND',()=>{const x=battleFixture('elementDragon');const r=x.a.recordElementDragonAttack(x.session,x.event);assert.equal(r.status,'granted');assert.equal(r.grantsOneAdditionalAttack,true);});
scenario('Element Dragon does not grant a follow-up without WIND',()=>{const x=battleFixture('elementDragon',{condition:false});assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'condition-missing');});
scenario('face-down WIND does not grant Element Dragon follow-up',()=>{const x=battleFixture('elementDragon',{conditionFaceUp:false});assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'condition-missing');});
scenario('FIRE alone does not substitute for WIND in Element Dragon battle effect',()=>{const x=battleFixture('elementDragon',{condition:false});putMonster(x.session.duel,2,FIRE);assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'condition-missing');});
scenario('Element Dragon must be the attacker for its consecutive attack',()=>{const x=battleFixture('elementDragon',{attackerIsSource:false});assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'source-not-attacker');});
scenario('Element Dragon requires the opponent monster to have left the field',()=>{const x=battleFixture('elementDragon',{moveTarget:false});assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'target-not-destroyed');});
scenario('Element Dragon cannot use a same-team battle target',()=>{const x=battleFixture('elementDragon',{opponentTeamOverride:0});assert.throws(()=>x.a.recordElementDragonAttack(x.session,x.event),/Fatos do evento/);});
scenario('effect destruction does not grant Element Dragon follow-up',()=>{const x=battleFixture('elementDragon',{destroyedByBattle:false});assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'not-destroyed-by-battle');});
scenario('face-down Element Dragon cannot grant a follow-up attack',()=>{const x=battleFixture('elementDragon',{sourceFaceUp:false});assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'source-not-face-up');});
scenario('Element Dragon cannot grant a follow-up after leaving the field',()=>{const x=battleFixture('elementDragon');moveToGrave(x.session.duel,x.source.uid,0);assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'source-not-face-up');});
scenario('stale battle turns do not grant Element Dragon follow-up',()=>{const x=battleFixture('elementDragon',{turn:2});assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'wrong-turn');});
scenario('Element Dragon battle event replay is idempotent',()=>{const x=battleFixture('elementDragon'),a=x.a.recordElementDragonAttack(x.session,x.event),b=x.a.recordElementDragonAttack(x.session,x.event);assert.equal(a.allowed,true);assert.equal(b.replayed,true);});
scenario('Element Dragon event IDs cannot be reused with different facts',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);assert.throws(()=>x.a.recordElementDragonAttack(x.session,{...x.event,battleId:'other-battle'}),/fatos diferentes/);});
scenario('Element Dragon battle IDs cannot be reused for another target',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);const other=holder(x.session.duel,1).hand[0];assert.throws(()=>x.a.recordElementDragonAttack(x.session,{...x.event,eventId:'second-event',opponentUid:other.uid}),/fatos diferentes/);});
scenario('separate qualifying destructions can each grant a consecutive attack',()=>{const x=battleFixture('elementDragon');const first=x.a.recordElementDragonAttack(x.session,x.event);const secondTarget=putMonster(x.session.duel,1,EFFECT);moveToGrave(x.session.duel,secondTarget.uid,1);const second=x.a.recordElementDragonAttack(x.session,{...x.event,eventId:'second-event',battleId:'second-battle',opponentUid:secondTarget.uid});assert.equal(first.allowed,true);assert.equal(second.allowed,true);});
scenario('Element Dragon follow-up revalidation succeeds while WIND remains',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);assert.equal(x.a.revalidateElementDragonAttack(x.session,x.event.eventId).status,'ready');});
scenario('Element Dragon follow-up becomes stale when WIND leaves',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);moveToGrave(x.session.duel,x.conditionMonster.uid,0);assert.equal(x.a.revalidateElementDragonAttack(x.session,x.event.eventId).status,'stale');});
scenario('Element Dragon follow-up becomes stale when the source turns face-down',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);faceDown(x.session.duel,x.source.uid,0);assert.equal(x.a.revalidateElementDragonAttack(x.session,x.event.eventId).status,'stale');});
scenario('Element Dragon follow-up becomes stale after source leave and return',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);moveToGrave(x.session.duel,x.source.uid,0);returnToField(x.session.duel,x.source.uid,0);assert.equal(x.a.revalidateElementDragonAttack(x.session,x.event.eventId).status,'stale');});
scenario('Element Dragon follow-up expires when the turn changes',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);x.session.duel.core.turn++;assert.equal(x.a.revalidateElementDragonAttack(x.session,x.event.eventId).status,'stale');});
scenario('moving the destroyed target later does not erase an already granted Dragon attack',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);moveToBanished(x.session.duel,x.target.uid,1);assert.equal(x.a.revalidateElementDragonAttack(x.session,x.event.eventId).status,'ready');});
scenario('Dragon attack decision does not mutate the monster attack counter',()=>{const x=battleFixture('elementDragon');const m=x.session.duel.core.players[0].monsters.find(card=>card.uid===x.source.uid),before=m.attacked;x.a.recordElementDragonAttack(x.session,x.event);assert.equal(m.attacked,before);});
scenario('Element Saurus negates an Effect Monster destroyed by battle while EARTH is face-up',()=>{const x=battleFixture('elementSaurus');const r=x.a.recordElementSaurusNegation(x.session,x.event);assert.equal(r.status,'negate');assert.equal(r.negateEffects,true);assert.equal(r.targetCardId,EFFECT);});
scenario('Element Saurus recognizes EARTH on its partner field',()=>{const x=battleFixture('elementSaurus',{conditionSeat:2});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).negateEffects,true);});
scenario('Element Saurus recognizes EARTH on the opposing field',()=>{const x=battleFixture('elementSaurus',{conditionSeat:1});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).negateEffects,true);});
scenario('Element Saurus does not negate without EARTH',()=>{const x=battleFixture('elementSaurus',{condition:false});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).status,'condition-missing');});
scenario('face-down EARTH does not enable Element Saurus negation',()=>{const x=battleFixture('elementSaurus',{conditionFaceUp:false});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).status,'condition-missing');});
scenario('Element Saurus does not negate a Normal Monster',()=>{const x=battleFixture('elementSaurus',{targetId:NORMAL_TARGET});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).status,'not-effect-monster');});
scenario('Element Saurus effect applies when it was the attacker',()=>{const x=battleFixture('elementSaurus',{attackerIsSource:true});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).negateEffects,true);});
scenario('Element Saurus effect applies when it was the defender',()=>{const x=battleFixture('elementSaurus',{attackerIsSource:false});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).negateEffects,true);});
scenario('Element Saurus does not negate monsters destroyed by card effect',()=>{const x=battleFixture('elementSaurus',{destroyedByBattle:false});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).status,'not-destroyed-by-battle');});
scenario('Element Saurus requires the opponent monster to leave the field',()=>{const x=battleFixture('elementSaurus',{moveTarget:false});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).status,'target-not-destroyed');});
scenario('face-down Element Saurus cannot apply battle negation',()=>{const x=battleFixture('elementSaurus',{sourceFaceUp:false});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).status,'source-not-face-up');});
scenario('Element Saurus cannot negate after leaving the field',()=>{const x=battleFixture('elementSaurus');moveToGrave(x.session.duel,x.source.uid,0);assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).status,'source-not-face-up');});
scenario('stale battle turns do not grant Element Saurus negation',()=>{const x=battleFixture('elementSaurus',{turn:2});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).status,'wrong-turn');});
scenario('Element Saurus may bind an Effect Monster redirected to banishment',()=>{const x=battleFixture('elementSaurus',{moveTarget:false});moveToGrave(x.session.duel,x.target.uid,1);moveToBanished(x.session.duel,x.target.uid,1);const r=x.a.recordElementSaurusNegation(x.session,x.event);assert.equal(r.negateEffects,true);assert.equal(r.targetZone,'banished');});
scenario('Element Saurus negation revalidation succeeds while EARTH and target remain',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);assert.equal(x.a.revalidateElementSaurusNegation(x.session,x.event.eventId).status,'ready');});
scenario('Element Saurus negation becomes stale when EARTH leaves',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);moveToGrave(x.session.duel,x.conditionMonster.uid,0);assert.equal(x.a.revalidateElementSaurusNegation(x.session,x.event.eventId).status,'stale');});
scenario('Element Saurus negation becomes stale when its source leaves',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);moveToGrave(x.session.duel,x.source.uid,0);assert.equal(x.a.revalidateElementSaurusNegation(x.session,x.event.eventId).status,'stale');});
scenario('Element Saurus negation becomes stale when the destroyed target changes zone',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);moveToBanished(x.session.duel,x.target.uid,1);assert.equal(x.a.revalidateElementSaurusNegation(x.session,x.event.eventId).status,'stale');});
scenario('Element Saurus negation becomes stale after target leaves and returns',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);moveToBanished(x.session.duel,x.target.uid,1);const p=x.session.duel.core.players[1],i=p.banished.findIndex(card=>card.uid===x.target.uid);p.grave.push(p.banished.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(x.session.duel.core);assert.equal(x.a.revalidateElementSaurusNegation(x.session,x.event.eventId).status,'stale');});
scenario('Element Saurus battle event replay is idempotent',()=>{const x=battleFixture('elementSaurus'),a=x.a.recordElementSaurusNegation(x.session,x.event),b=x.a.recordElementSaurusNegation(x.session,x.event);assert.equal(a.negateEffects,true);assert.equal(b.replayed,true);});
scenario('Element Saurus event IDs cannot be reused with different facts',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);assert.throws(()=>x.a.recordElementSaurusNegation(x.session,{...x.event,battleId:'other-battle'}),/fatos diferentes/);});
scenario('Element Saurus battle IDs cannot be reused for another target',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);const other=holder(x.session.duel,1).hand[0];assert.throws(()=>x.a.recordElementSaurusNegation(x.session,{...x.event,eventId:'second-event',opponentUid:other.uid}),/fatos diferentes/);});
scenario('Element Saurus negation becomes stale when control changes',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);moveControl(x.session.duel,x.source.uid,0,1);assert.equal(x.a.revalidateElementSaurusNegation(x.session,x.event.eventId).status,'stale');});
scenario('Element Saurus decision preserves the destroyed physical card and inventory',()=>{const x=battleFixture('elementSaurus'),before=inventory(x.session.duel),r=x.a.recordElementSaurusNegation(x.session,x.event);assert.equal(r.targetSeat,1);assert.deepEqual(inventory(x.session.duel),before);assert.equal(x.session.duel.core.players[1].grave.some(card=>card.uid===x.target.uid),true);});
scenario('Element Saurus only marks Effect Monsters for negation',()=>{const x=battleFixture('elementSaurus',{targetId:NORMAL_TARGET});const r=x.a.recordElementSaurusNegation(x.session,x.event);assert.equal(r.negateEffects,false);});
scenario('Element Saurus does not mutate target card data while preparing negation',()=>{const x=battleFixture('elementSaurus'),target=x.session.duel.core.players[1].grave.find(card=>card.uid===x.target.uid),before=JSON.stringify(target);x.a.recordElementSaurusNegation(x.session,x.event);assert.equal(JSON.stringify(target),before);});
scenario('Element Saurus target seat follows physical UID rather than team field',()=>{const x=battleFixture('elementSaurus',{opponentSeat:3});const r=x.a.recordElementSaurusNegation(x.session,x.event);assert.equal(r.targetSeat,3);assert.equal(r.targetTeam,1);});
scenario('Element Saurus event replay cannot create a second negation plan',()=>{const x=battleFixture('elementSaurus'),a=x.a.recordElementSaurusNegation(x.session,x.event),b=x.a.recordElementSaurusNegation(x.session,{...x.event,eventId:'retry-event'});assert.equal(a.negateEffects,true);assert.equal(b.replayed,true);});
scenario('session integrity detects a physical card removed outside a duel transition',()=>{const x=atkFixture('elementDragon');x.session.duel.core.players[0].deck.pop();assert.throws(()=>x.a.evaluateAtk(x.session,x.source.uid));});
scenario('Element Dragon revalidation rejects an unknown event',()=>{const x=battleFixture('elementDragon');assert.throws(()=>x.a.revalidateElementDragonAttack(x.session,'missing-event'),/desconhecido/);});
scenario('Element Saurus revalidation rejects an unknown event',()=>{const x=battleFixture('elementSaurus');assert.throws(()=>x.a.revalidateElementSaurusNegation(x.session,'missing-event'),/desconhecido/);});
scenario('a granted Dragon attack does not change any card zone',()=>{const x=battleFixture('elementDragon'),before=inventory(x.session.duel);x.a.recordElementDragonAttack(x.session,x.event);assert.deepEqual(inventory(x.session.duel),before);});
scenario('a Saurus negation decision does not change any card zone',()=>{const x=battleFixture('elementSaurus'),before=inventory(x.session.duel);x.a.recordElementSaurusNegation(x.session,x.event);assert.deepEqual(inventory(x.session.duel),before);});
scenario('Element Dragon and Element Saurus retain separate battle receipts',()=>{const d=battleFixture('elementDragon'),s=battleFixture('elementSaurus');assert.equal(d.a.recordElementDragonAttack(d.session,d.event).allowed,true);assert.equal(s.a.recordElementSaurusNegation(s.session,s.event).negateEffects,true);});
scenario('Element Dragon follow-up is stale when source controller changes',()=>{const x=battleFixture('elementDragon');x.a.recordElementDragonAttack(x.session,x.event);moveControl(x.session.duel,x.source.uid,0,1);assert.equal(x.a.revalidateElementDragonAttack(x.session,x.event.eventId).status,'stale');});
scenario('Element Saurus negation rejects a same-team opponent declaration',()=>{const x=battleFixture('elementSaurus',{opponentTeamOverride:0});assert.throws(()=>x.a.recordElementSaurusNegation(x.session,x.event),/Fatos do evento/);});
scenario('source and target physical seats are parsed from their UIDs',()=>{const x=battleFixture('elementDragon',{sourceSeat:2,opponentSeat:3});const r=x.a.recordElementDragonAttack(x.session,x.event);assert.equal(r.sourceSeat,2);assert.equal(r.targetSeat,3);});
scenario('face-up WIND on any shared team field enables Element Dragon',()=>{const x=battleFixture('elementDragon',{conditionSeat:1});assert.equal(x.a.recordElementDragonAttack(x.session,x.event).allowed,true);});
scenario('face-up EARTH on any shared team field enables Element Saurus',()=>{const x=battleFixture('elementSaurus',{conditionSeat:1});assert.equal(x.a.recordElementSaurusNegation(x.session,x.event).negateEffects,true);});
scenario('Element Dragon effect requires a known monster as the destroyed target',()=>{const x=battleFixture('elementDragon');const target=x.session.duel.core.players[1].grave.find(card=>card.uid===x.target.uid);target.id='99999999';assert.equal(x.a.recordElementDragonAttack(x.session,x.event).status,'target-not-monster');});
scenario('Element Saurus negation is rechecked after a turn boundary',()=>{const x=battleFixture('elementSaurus');x.a.recordElementSaurusNegation(x.session,x.event);x.session.duel.core.turn++;assert.equal(x.a.revalidateElementSaurusNegation(x.session,x.event.eventId).status,'stale');});

if(scenarios.length<60)throw new Error('M772 exige pelo menos 60 cenários comportamentais.');
for(const item of scenarios)test(item.name,item.fn);
