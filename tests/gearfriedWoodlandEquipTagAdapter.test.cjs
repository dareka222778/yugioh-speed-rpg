const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const mod=require('../dist/gearfriedWoodlandEquipTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const EQUIP_ID='97687912'; // Fairy Meteor Crush: certified Equip Spell in the shared catalog.
const EQUIP_IDS=[EQUIP_ID,EQUIP_ID,EQUIP_ID];
const BACKROW_IDS=['77414722','03819470','44095762','53582587']; // Magic Jammer, Seven Tools, Mirror Force, Torrential Tribute.
const FIELD_ID='86318356'; // Sogen: certified Field Spell.
const MAIN=[...normalIds.slice(0,5).flatMap(id=>[id,id]),normalIds[5],normalIds[6],...EQUIP_IDS,...BACKROW_IDS,FIELD_ID];
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0&&registry.getPlayableCard(c.id)).map(c=>c.id);
const EXTRA_SIX=[...FUSIONS.slice(0,5),FUSIONS[0]];
const GEAR_SOURCE=normalIds[0];
const WOODLAND_SOURCE=normalIds[1];
if(normalIds.length!==10||MAIN.length!==20||THIRTY.length!==30||FUSIONS.length<5||EQUIP_IDS.length!==3||BACKROW_IDS.length!==4)throw new Error('Fixtures incompletas para M770.');

function game({first=0,cards=MAIN,extra0=[],extra2=[],classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'m770-'+i,name:'M770 '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m770-gearfried-woodland',first,classic});
 if(classic){s.core.phase='main';s.core.resume='main';s.core.priority=s.core.current;}
 return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function takeCard(s,seat,id){
 const h=holder(s,seat);
 for(const zone of [h.hand,h.deck]){const i=zone.findIndex(c=>c.id===id);if(i>=0)return zone.splice(i,1)[0];}
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function putMonster(s,seat,id=normalIds[0],faceUp=true){
 const card=takeCard(s,seat,id);
 const monster={...card,owner:seat%2,faceUp,position:faceUp?'atk':'def',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function putBackrow(s,ownerSeat,controllerTeam,id,targetUid){
 const card=takeCard(s,ownerSeat,id);
 const backrow={...card,setTurn:s.core.turn-1,faceUp:true,...(targetUid?{equippedTo:targetUid}:{})};
 s.core.players[controllerTeam].backrow.push(backrow);lifetime.synchronizeCardLifetimes(s.core);return backrow;
}
function putEquip(s,ownerSeat,controllerTeam,targetUid,id=EQUIP_IDS[0],faceUp=true){
 const card=takeCard(s,ownerSeat,id);
 const backrow={...card,setTurn:s.core.turn-1,faceUp,...(targetUid?{equippedTo:targetUid}:{})};
 s.core.players[controllerTeam].backrow.push(backrow);lifetime.synchronizeCardLifetimes(s.core);return backrow;
}
function lookupFor(gearId=GEAR_SOURCE,woodlandId=WOODLAND_SOURCE,equipIds=EQUIP_IDS){
 return id=>id===gearId?{kind:'monster',effect:'gearfried'}:
  id===woodlandId?{kind:'monster',effect:'woodlandSprite'}:
  equipIds.includes(id)?{kind:'equip'}:undefined;
}
function gearFixture({sourceSeat=0,first=0,equipOwnerSeats=[0],equipControllerTeams=[],sourceFaceUp=true,equipFaceUp=true}={}){
 const s=game({first});
 const source=putMonster(s,sourceSeat,GEAR_SOURCE,sourceFaceUp);
 const equips=equipOwnerSeats.map((ownerSeat,i)=>putEquip(s,ownerSeat,equipControllerTeams[i]??ownerSeat%2,source.uid,EQUIP_IDS[i%EQUIP_IDS.length],equipFaceUp));
 const lookup=lookupFor(),adapter=mod.createGearfriedWoodlandEquipAdapter(lookup),session=adapter.createSession(s);
 return {s,source,equips,lookup,adapter,session,activeSeat:s.cursor};
}
function woodlandFixture({sourceSeat=0,first=sourceSeat,equipOwnerSeat=sourceSeat,equipControllerTeam=sourceSeat%2,sourceFaceUp=true,equipFaceUp=true,equipId=EQUIP_IDS[0]}={}){
 const s=game({first});
 const source=putMonster(s,sourceSeat,WOODLAND_SOURCE,sourceFaceUp);
 const equip=putEquip(s,equipOwnerSeat,equipControllerTeam,source.uid,equipId,equipFaceUp);
 const lookup=lookupFor(),adapter=mod.createGearfriedWoodlandEquipAdapter(lookup),session=adapter.createSession(s);
 return {s,source,equip,lookup,adapter,session,activeSeat:s.cursor};
}
function teamOfMonster(s,uid){return s.core.players.findIndex(p=>p.monsters.some(c=>c.uid===uid));}
function backrowTeam(s,uid){return s.core.players.findIndex(p=>p.backrow.some(c=>c.uid===uid));}
function payEquipCost(s,equip,wrongTeam){
 const controller=backrowTeam(s,equip.uid);assert.ok(controller===0||controller===1);
 const p=s.core.players[controller],i=p.backrow.findIndex(c=>c.uid===equip.uid);assert.notEqual(i,-1);
 const [card]=p.backrow.splice(i,1);
 const ownerTeam=Number(/^m([0-3]):/.exec(card.uid)[1])%2;
 const destination=wrongTeam===undefined?ownerTeam:wrongTeam;
 s.core.players[destination].grave.push({uid:card.uid,id:card.id});lifetime.synchronizeCardLifetimes(s.core);
 return {ownerTeam,destination};
}
function moveEquipToGrave(s,equip,wrongTeam){return payEquipCost(s,equip,wrongTeam);}
function moveMonsterToGrave(s,uid){
 const team=teamOfMonster(s,uid);assert.ok(team===0||team===1);
 const p=s.core.players[team],i=p.monsters.findIndex(c=>c.uid===uid);const [card]=p.monsters.splice(i,1);
 const ownerTeam=Number(/^m([0-3]):/.exec(uid)[1])%2;
 s.core.players[ownerTeam].grave.push({uid:card.uid,id:card.id});lifetime.synchronizeCardLifetimes(s.core);
}
function moveMonsterToOtherTeam(s,uid,toTeam){
 const from=teamOfMonster(s,uid);assert.ok(from===0||from===1);
 const p=s.core.players[from],i=p.monsters.findIndex(c=>c.uid===uid),[card]=p.monsters.splice(i,1);
 s.core.players[toTeam].monsters.push(card);lifetime.synchronizeCardLifetimes(s.core);
}
function turnMonsterFaceDown(s,uid){
 const team=teamOfMonster(s,uid),card=s.core.players[team].monsters.find(c=>c.uid===uid);assert.ok(card);
 card.faceUp=false;card.position='def';lifetime.synchronizeCardLifetimes(s.core);
}
function moveGraveToBanished(s,team,uid){
 const p=s.core.players[team],i=p.grave.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const [card]=p.grave.splice(i,1);(p.banished??=[]).push(card);lifetime.synchronizeCardLifetimes(s.core);
}
function inventory(s){return tag.tagInventory(s).filter(c=>c.entityKind!=='token').map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]));}
function activateWoodland(x,id='woodland-'+x.source.uid,equip=x.equip,seat=x.activeSeat){
 return x.adapter.activateWoodlandSprite(x.session,id,x.source.uid,seat,equip.uid);
}
function payAndRecordWoodland(x,id='woodland-'+x.source.uid,equip=x.equip,wrongTeam){
 payEquipCost(x.session.duel,equip,wrongTeam);
 return x.adapter.recordWoodlandCostPayment(x.session,id);
}
const scenarios=[];
function scenario(name,fn){scenarios.push({name,fn});}

scenario('owner rules accept twenty Main Deck cards',()=>{
 assert.doesNotThrow(()=>mod.assertGearfriedWoodlandTagRules(game()));
});
scenario('owner rules accept thirty Main Deck cards',()=>{
 assert.doesNotThrow(()=>mod.assertGearfriedWoodlandTagRules(game({cards:THIRTY})));
});
scenario('owner rules accept five Fusion cards per physical owner',()=>{
 assert.doesNotThrow(()=>mod.assertGearfriedWoodlandTagRules(game({extra0:FUSIONS.slice(0,5)})));
});
scenario('owner rules reject six Fusion cards',()=>{
 assert.throws(()=>mod.assertGearfriedWoodlandTagRules(game({extra0:EXTRA_SIX})));
});
scenario('owner rules reject nineteen Main Deck cards',()=>{
 const s=game();s.core.players[0].deck.pop();
 assert.throws(()=>mod.assertGearfriedWoodlandTagRules(s));
});
scenario('owner rules reject thirty-one Main Deck cards',()=>{
 const s=game({cards:THIRTY});s.core.players[0].deck.push({uid:'m0:m770-extra-31',id:normalIds[0]});
 assert.throws(()=>mod.assertGearfriedWoodlandTagRules(s));
});
scenario('owner rules reject a fourth Monster Zone',()=>{
 const s=game();for(const id of normalIds.slice(0,4))putMonster(s,0,id);
 assert.throws(()=>mod.assertGearfriedWoodlandTagRules(s));
});
scenario('owner rules reject a fourth Spell/Trap Zone',()=>{
 const s=game();for(const id of BACKROW_IDS)putBackrow(s,0,0,id);
 assert.throws(()=>mod.assertGearfriedWoodlandTagRules(s));
});
scenario('Field Zone remains separate from three Spell/Trap Zones',()=>{
 const s=game();for(const id of BACKROW_IDS.slice(0,3))putBackrow(s,0,0,id);
 const card=takeCard(s,0,FIELD_ID);s.core.players[0].field={...card,setTurn:s.core.turn-1,faceUp:true};
 lifetime.synchronizeCardLifetimes(s.core);
 assert.doesNotThrow(()=>mod.assertGearfriedWoodlandTagRules(s));
});
scenario('seven-card hand is preserved before End Phase',()=>{
 const s=game();const p=s.core.players[0];p.hand.push(...p.deck.splice(0,3));
 assert.equal(p.hand.length,7);assert.doesNotThrow(()=>mod.assertGearfriedWoodlandTagRules(s));
});
scenario('adapter session is isolated and grants no inventory',()=>{
 const s=game(),before=inventory(s),x=gearFixture();
 const session=x.adapter.createSession(s);
 assert.notEqual(session.duel,s);assert.deepEqual(inventory(session.duel),before);assert.deepEqual(inventory(s),before);
});
scenario('normal-lab mode is rejected by the classic adapter',()=>{
 assert.throws(()=>mod.assertGearfriedWoodlandTagRules(game({classic:false})));
});

for(const sourceSeat of [0,1,2,3]){
 scenario('Gearfried triggers for physical source seat '+sourceSeat,()=>{
  const ownerSeat=(sourceSeat+1)%4,controllerTeam=sourceSeat%2;
  const x=gearFixture({sourceSeat,first:ownerSeat,equipOwnerSeats:[ownerSeat],equipControllerTeams:[controllerTeam]});
  const a=x.adapter.planGearfriedEquipTrigger(x.session,'g-'+sourceSeat,x.source.uid,[x.equips[0].uid]);
  assert.equal(a.sourceUid,x.source.uid);
  const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId);
  assert.equal(r.status,'destroy-decisions');assert.equal(r.destroy[0].ownerSeat,ownerSeat);
 });
}
for(const equipOwnerSeat of [0,1,2,3]){
 scenario('Gearfried tracks equip physical owner seat '+equipOwnerSeat,()=>{
  const x=gearFixture({sourceSeat:0,first:3,equipOwnerSeats:[equipOwnerSeat],equipControllerTeams:[1]});
  const a=x.adapter.planGearfriedEquipTrigger(x.session,'owner-'+equipOwnerSeat,x.source.uid,[x.equips[0].uid]);
  const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId);
  assert.equal(r.destroy[0].ownerSeat,equipOwnerSeat);
  assert.equal(r.destroy[0].ownerTeam,equipOwnerSeat%2);
  assert.equal(r.destroy[0].controllerTeam,1);
 });
}
for(const count of [1,2,3]){
 scenario('Gearfried returns all '+count+' Equip Cards from one equip event',()=>{
  const owners=Array.from({length:count},(_,i)=>i);
  const x=gearFixture({sourceSeat:0,first:1,equipOwnerSeats:owners,equipControllerTeams:owners.map(()=>0)});
  const a=x.adapter.planGearfriedEquipTrigger(x.session,'multi-'+count,x.source.uid,x.equips.map(e=>e.uid));
  const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId);
  assert.equal(r.destroy.length,count);assert.deepEqual(r.destroy.map(e=>e.uid).sort(),x.equips.map(e=>e.uid).sort());
 });
}
scenario('Gearfried rejects a face-down source',()=>{
 const x=gearFixture({sourceFaceUp:false});
 assert.throws(()=>x.adapter.planGearfriedEquipTrigger(x.session,'face-down',x.source.uid,[x.equips[0].uid]));
});
scenario('Gearfried rejects a source with the wrong identity',()=>{
 const s=game(),source=putMonster(s,0,normalIds[6]),equip=putEquip(s,0,0,source.uid,EQUIP_IDS[0]);
 const adapter=mod.createGearfriedWoodlandEquipAdapter(lookupFor()),session=adapter.createSession(s);
 assert.throws(()=>adapter.planGearfriedEquipTrigger(session,'wrong-source',source.uid,[equip.uid]));
});
scenario('Gearfried rejects an empty equip event',()=>{
 const x=gearFixture();assert.throws(()=>x.adapter.planGearfriedEquipTrigger(x.session,'empty',x.source.uid,[]));
});
scenario('Gearfried rejects duplicate Equip Card UIDs',()=>{
 const x=gearFixture();assert.throws(()=>x.adapter.planGearfriedEquipTrigger(x.session,'duplicate',x.source.uid,[x.equips[0].uid,x.equips[0].uid]));
});
scenario('Gearfried rejects a non-Equip Card attached to it',()=>{
 const s=game(),source=putMonster(s,0,GEAR_SOURCE),other=putEquip(s,0,0,source.uid,BACKROW_IDS[0]);
 const adapter=mod.createGearfriedWoodlandEquipAdapter(lookupFor()),session=adapter.createSession(s);
 assert.throws(()=>adapter.planGearfriedEquipTrigger(session,'not-equip',source.uid,[other.uid]));
});
scenario('Gearfried rejects an Equip Card not attached to its source',()=>{
 const s=game(),source=putMonster(s,0,GEAR_SOURCE),other=putEquip(s,0,0,undefined,EQUIP_IDS[0]);
 const adapter=mod.createGearfriedWoodlandEquipAdapter(lookupFor()),session=adapter.createSession(s);
 assert.throws(()=>adapter.planGearfriedEquipTrigger(session,'not-attached',source.uid,[other.uid]));
});
scenario('Gearfried rejects a face-down Equip Card',()=>{
 const s=game(),source=putMonster(s,0,GEAR_SOURCE),equip=putEquip(s,0,0,source.uid,EQUIP_IDS[0],false);
 const adapter=mod.createGearfriedWoodlandEquipAdapter(lookupFor()),session=adapter.createSession(s);
 assert.throws(()=>adapter.planGearfriedEquipTrigger(session,'equip-down',source.uid,[equip.uid]));
});
scenario('Gearfried event replay is idempotent',()=>{
 const x=gearFixture(),a=x.adapter.planGearfriedEquipTrigger(x.session,'replay',x.source.uid,[x.equips[0].uid]);
 const again=x.adapter.planGearfriedEquipTrigger(x.session,'replay',x.source.uid,[x.equips[0].uid]);
 assert.equal(again.replayed,true);assert.equal(again.eventId,a.eventId);
});
scenario('Gearfried rejects event ID reuse with different facts',()=>{
 const x=gearFixture({equipOwnerSeats:[0,2]});
 x.adapter.planGearfriedEquipTrigger(x.session,'reuse',x.source.uid,[x.equips[0].uid]);
 assert.throws(()=>x.adapter.planGearfriedEquipTrigger(x.session,'reuse',x.source.uid,[x.equips[1].uid]));
});
scenario('Gearfried activation negation prevents destruction decisions',()=>{
 const x=gearFixture(),a=x.adapter.planGearfriedEquipTrigger(x.session,'neg-act',x.source.uid,[x.equips[0].uid]);
 const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId,{activationNegated:true});
 assert.equal(r.status,'activation-negated');assert.equal(r.destroy.length,0);
});
scenario('Gearfried effect negation prevents destruction decisions',()=>{
 const x=gearFixture(),a=x.adapter.planGearfriedEquipTrigger(x.session,'neg-eff',x.source.uid,[x.equips[0].uid]);
 const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId,{effectNegated:true});
 assert.equal(r.status,'effect-negated');assert.equal(r.destroy.length,0);
});
scenario('Gearfried ignores an Equip Card that left before resolution',()=>{
 const x=gearFixture(),a=x.adapter.planGearfriedEquipTrigger(x.session,'left-equip',x.source.uid,[x.equips[0].uid]);
 moveEquipToGrave(x.session.duel,x.equips[0]);
 const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId);
 assert.equal(r.status,'no-valid-equips');assert.equal(r.destroy.length,0);
});
scenario('Gearfried ignores an Equip Card rebound to another monster',()=>{
 const x=gearFixture(),other=putMonster(x.session.duel,2,normalIds[6]);
 const a=x.adapter.planGearfriedEquipTrigger(x.session,'rebound',x.source.uid,[x.equips[0].uid]);
 const card=x.session.duel.core.players[0].backrow.find(c=>c.uid===x.equips[0].uid);card.equippedTo=other.uid;
 lifetime.synchronizeCardLifetimes(x.session.duel.core);
 const r=x.adapter.resolveGearfriedEquipTrigger(x.session,'rebound');
 assert.equal(r.status,'no-valid-equips');
});
scenario('Gearfried stops if its source leaves the field before resolution',()=>{
 const x=gearFixture(),a=x.adapter.planGearfriedEquipTrigger(x.session,'source-left',x.source.uid,[x.equips[0].uid]);
 moveMonsterToGrave(x.session.duel,x.source.uid);
 const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId);
 assert.equal(r.status,'source-left-field');
});
scenario('Gearfried stops if its source is face-down at resolution',()=>{
 const x=gearFixture(),a=x.adapter.planGearfriedEquipTrigger(x.session,'source-down',x.source.uid,[x.equips[0].uid]);
 turnMonsterFaceDown(x.session.duel,x.source.uid);
 const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId);
 assert.equal(r.status,'source-left-field');
});
scenario('Gearfried resolves only the Equip Cards still attached from a multi-card event',()=>{
 const x=gearFixture({equipOwnerSeats:[0,2]});
 const a=x.adapter.planGearfriedEquipTrigger(x.session,'partial',x.source.uid,x.equips.map(e=>e.uid));
 moveEquipToGrave(x.session.duel,x.equips[0]);
 const r=x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId);
 assert.deepEqual(r.destroy.map(e=>e.uid),[x.equips[1].uid]);
});
scenario('Gearfried returns decisions without moving any card',()=>{
 const x=gearFixture(),before=inventory(x.session.duel);
 const a=x.adapter.planGearfriedEquipTrigger(x.session,'read-only',x.source.uid,[x.equips[0].uid]);
 x.adapter.resolveGearfriedEquipTrigger(x.session,a.eventId);
 assert.deepEqual(inventory(x.session.duel),before);
});

for(const sourceSeat of [0,1,2,3]){
 scenario('Woodland Sprite resolves for physical source seat '+sourceSeat,()=>{
  const x=woodlandFixture({sourceSeat,first:sourceSeat,equipOwnerSeat:sourceSeat});
  const a=activateWoodland(x,'sprite-seat-'+sourceSeat);
  assert.equal(a.sourceTeam,sourceSeat%2);payAndRecordWoodland(x,'sprite-seat-'+sourceSeat);
  const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId);
  assert.equal(r.status,'damage');assert.equal(r.damage,500);assert.equal(r.damageTeam,1-(sourceSeat%2));
 });
}
for(const equipOwnerSeat of [0,1,2,3]){
 scenario('Woodland Sprite routes cost to physical owner team '+equipOwnerSeat,()=>{
  const x=woodlandFixture({sourceSeat:0,first:2,equipOwnerSeat,equipControllerTeam:0});
  const a=activateWoodland(x,'sprite-owner-'+equipOwnerSeat);
  assert.equal(a.costOwnerSeat,equipOwnerSeat);
  const payment=payAndRecordWoodland(x,a.activationId,x.equip);
  assert.equal(payment.ownerTeam,equipOwnerSeat%2);
  const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId);
  assert.equal(r.damageTeam,1);
 });
}
scenario('Woodland Sprite allows the active teammate to activate a partner-owned copy',()=>{
 const x=woodlandFixture({sourceSeat:2,first:0,equipOwnerSeat:2,equipControllerTeam:0});
 const a=activateWoodland(x,'partner-active',x.equip,0);
 assert.equal(a.activeSeat,0);assert.equal(a.sourceTeam,0);
});
scenario('Woodland Sprite captures the opponent team at activation despite later control change',()=>{
 const x=woodlandFixture({sourceSeat:0,first:0,equipOwnerSeat:0,equipControllerTeam:0});
 const a=activateWoodland(x,'control-change');payAndRecordWoodland(x,a.activationId);
 moveMonsterToOtherTeam(x.session.duel,x.source.uid,1);
 const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.equal(r.damageTeam,1);assert.equal(r.status,'damage');
});
scenario('Woodland Sprite resolves after its source leaves the field once activated',()=>{
 const x=woodlandFixture(),a=activateWoodland(x,'source-leaves');
 payAndRecordWoodland(x,a.activationId);moveMonsterToGrave(x.session.duel,x.source.uid);
 const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.equal(r.status,'damage');assert.equal(r.damage,500);
});
scenario('Woodland Sprite deals 500 damage and identifies a lethal result',()=>{
 const x=woodlandFixture();x.session.duel.core.players[1].lp=500;
 const a=activateWoodland(x,'lethal');payAndRecordWoodland(x,a.activationId);
 const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.equal(r.damage,500);assert.equal(r.winner,0);
});
scenario('Woodland Sprite does not mutate LP directly',()=>{
 const x=woodlandFixture(),before=x.session.duel.core.players.map(p=>p.lp);
 const a=activateWoodland(x,'no-lp-mutation');payAndRecordWoodland(x,a.activationId);
 x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.deepEqual(x.session.duel.core.players.map(p=>p.lp),before);
});
scenario('Woodland Sprite requires the cost to be recorded before resolution',()=>{
 const x=woodlandFixture(),a=activateWoodland(x,'unpaid');
 const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.equal(r.status,'cost-unpaid');assert.equal(r.damage,0);
});
scenario('Woodland Sprite refuses to record a cost while the Equip remains on the field',()=>{
 const x=woodlandFixture();activateWoodland(x,'still-field');
 assert.throws(()=>x.adapter.recordWoodlandCostPayment(x.session,'still-field'));
});
scenario('Woodland Sprite refuses a cost routed to the controller team instead of physical owner',()=>{
 const x=woodlandFixture({sourceSeat:0,first:0,equipOwnerSeat:1,equipControllerTeam:0});
 activateWoodland(x,'wrong-grave');
 payEquipCost(x.session.duel,x.equip,0);
 assert.throws(()=>x.adapter.recordWoodlandCostPayment(x.session,'wrong-grave'));
});
scenario('Woodland Sprite preserves paid cost if the card leaves the GY before resolution',()=>{
 const x=woodlandFixture({sourceSeat:0,equipOwnerSeat:1,equipControllerTeam:0}),a=activateWoodland(x,'cost-moved');
 payAndRecordWoodland(x,a.activationId);moveGraveToBanished(x.session.duel,1,x.equip.uid);
 const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.equal(r.status,'damage');assert.equal(r.damage,500);
});
scenario('Woodland Sprite activation negation does not refund its cost',()=>{
 const x=woodlandFixture(),a=activateWoodland(x,'negated-activation');payAndRecordWoodland(x,a.activationId);
 const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId,{activationNegated:true});
 assert.equal(r.status,'activation-negated');assert.equal(r.damage,0);
});
scenario('Woodland Sprite effect negation does not refund its cost',()=>{
 const x=woodlandFixture(),a=activateWoodland(x,'negated-effect');payAndRecordWoodland(x,a.activationId);
 const r=x.adapter.resolveWoodlandSprite(x.session,a.activationId,{effectNegated:true});
 assert.equal(r.status,'effect-negated');assert.equal(r.damage,0);
});
scenario('Woodland Sprite has no once-per-turn restriction when distinct Equip costs remain',()=>{
 const x=woodlandFixture({equipOwnerSeat:0});
 const second=putEquip(x.session.duel,2,0,x.source.uid,EQUIP_IDS[1]);
 const a=activateWoodland(x,'repeat-a',x.equip);payAndRecordWoodland(x,a.activationId,x.equip);
 assert.equal(x.adapter.resolveWoodlandSprite(x.session,a.activationId).damage,500);
 const b=activateWoodland(x,'repeat-b',second);payAndRecordWoodland(x,b.activationId,second);
 assert.equal(x.adapter.resolveWoodlandSprite(x.session,b.activationId).damage,500);
});
scenario('Woodland Sprite only sends the selected Equip Card as cost',()=>{
 const x=woodlandFixture({equipOwnerSeat:0});
 const second=putEquip(x.session.duel,2,0,x.source.uid,EQUIP_IDS[1]);
 const a=activateWoodland(x,'selected-cost',x.equip);payAndRecordWoodland(x,a.activationId,x.equip);
 x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.ok(x.session.duel.core.players[0].backrow.some(c=>c.uid===second.uid));
 assert.ok(x.session.duel.core.players[0].grave.some(c=>c.uid===x.equip.uid));
});
scenario('Woodland Sprite activation replay is idempotent',()=>{
 const x=woodlandFixture(),a=activateWoodland(x,'replay');
 const again=activateWoodland(x,'replay');
 assert.equal(again.replayed,true);assert.equal(again.activationId,a.activationId);
});
scenario('Woodland Sprite rejects activation ID reuse with a different Equip Card',()=>{
 const x=woodlandFixture(),second=putEquip(x.session.duel,2,0,x.source.uid,EQUIP_IDS[1]);
 activateWoodland(x,'reuse',x.equip);
 assert.throws(()=>activateWoodland(x,'reuse',second));
});
scenario('Woodland Sprite cost receipt replay is idempotent',()=>{
 const x=woodlandFixture(),a=activateWoodland(x,'cost-replay');
 const first=payAndRecordWoodland(x,a.activationId),again=x.adapter.recordWoodlandCostPayment(x.session,a.activationId);
 assert.equal(first.replayed,false);assert.equal(again.replayed,true);
});
scenario('Woodland Sprite resolution replay is idempotent',()=>{
 const x=woodlandFixture(),a=activateWoodland(x,'resolve-replay');payAndRecordWoodland(x,a.activationId);
 const first=x.adapter.resolveWoodlandSprite(x.session,a.activationId),again=x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.equal(first.damage,500);assert.equal(again.replayed,true);
});
scenario('Woodland Sprite rejects an inactive seat',()=>{
 const x=woodlandFixture({first:0,sourceSeat:0});
 assert.throws(()=>activateWoodland(x,'wrong-seat',x.equip,2));
});
scenario('Woodland Sprite rejects activation outside Main Phase',()=>{
 const x=woodlandFixture();x.session.duel.core.phase='battle';
 assert.throws(()=>activateWoodland(x,'wrong-phase'));
});
scenario('Woodland Sprite rejects a face-down source',()=>{
 const x=woodlandFixture({sourceFaceUp:false});
 assert.throws(()=>activateWoodland(x,'source-down'));
});
scenario('Woodland Sprite rejects a source with the wrong identity',()=>{
 const s=game(),source=putMonster(s,0,normalIds[6]),equip=putEquip(s,0,0,source.uid,EQUIP_IDS[0]);
 const adapter=mod.createGearfriedWoodlandEquipAdapter(lookupFor()),session=adapter.createSession(s);
 assert.throws(()=>adapter.activateWoodlandSprite(session,'wrong-source',source.uid,0,equip.uid));
});
scenario('Woodland Sprite rejects an Equip Card that left before activation',()=>{
 const x=woodlandFixture();moveEquipToGrave(x.session.duel,x.equip);
 assert.throws(()=>activateWoodland(x,'stale-equip'));
});
scenario('Woodland Sprite rejects a non-Equip Card',()=>{
 const s=game(),source=putMonster(s,0,WOODLAND_SOURCE),other=putEquip(s,0,0,source.uid,BACKROW_IDS[0]);
 const adapter=mod.createGearfriedWoodlandEquipAdapter(lookupFor()),session=adapter.createSession(s);
 assert.throws(()=>adapter.activateWoodlandSprite(session,'not-equip',source.uid,0,other.uid));
});
scenario('Woodland Sprite cost receipt cannot be created for an unknown activation',()=>{
 const x=woodlandFixture();assert.throws(()=>x.adapter.recordWoodlandCostPayment(x.session,'missing'));
});
scenario('Woodland Sprite sends a controlled Equip Card to its physical owner GY',()=>{
 const x=woodlandFixture({sourceSeat:0,first:0,equipOwnerSeat:3,equipControllerTeam:0});
 const a=activateWoodland(x,'physical-owner');const payment=payAndRecordWoodland(x,a.activationId);
 assert.equal(payment.ownerTeam,1);assert.ok(x.session.duel.core.players[1].grave.some(c=>c.uid===x.equip.uid));
});
scenario('Woodland Sprite does not grant or duplicate inventory',()=>{
 const x=woodlandFixture(),before=inventory(x.session.duel);
 const a=activateWoodland(x,'inventory');payAndRecordWoodland(x,a.activationId);
 x.adapter.resolveWoodlandSprite(x.session,a.activationId);
 assert.deepEqual(inventory(x.session.duel),before);
});

if(scenarios.length<60)throw new Error('M770 exige pelo menos 60 cenários; encontrados '+scenarios.length);
for(const item of scenarios)test(item.name,item.fn);
test('M770 exposes at least sixty independent behavioral scenarios',()=>{
 assert.ok(scenarios.length>=60);assert.equal(new Set(scenarios.map(x=>x.name)).size,scenarios.length);
});
