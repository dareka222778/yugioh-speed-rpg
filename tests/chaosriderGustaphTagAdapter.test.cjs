const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const adapterModule=require('../dist/chaosriderGustaphTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const MAIN=normalIds.flatMap(id=>[id,id]);
const SPELL_IDS=registry.engineCatalog.filter(c=>c.kind==='spell'&&!c.field&&registry.getPlayableCard(c.id)).slice(0,2).map(c=>c.id);
const SPELLS=[SPELL_IDS[0],SPELL_IDS[1],SPELL_IDS[0],SPELL_IDS[0],SPELL_IDS[1]];
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0&&registry.getPlayableCard(c.id)).map(c=>c.id);
if(MAIN.length!==20||SPELL_IDS.length<2||THIRTY.length!==30||FUSIONS.length<5)throw new Error('Fixtures incompletas para M768.');

function game({first=0,extra0=[],extra2=[],cards=[...MAIN,...SPELLS],classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'member-'+i,name:'Membro '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m768-chaosrider',first,classic});
 s.core.phase='main';s.core.resume='main';s.core.priority=s.core.current;return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function takeCard(s,seat,id){
 const h=holder(s,seat);
 for(const zone of [h.hand,h.deck]){const i=zone.findIndex(c=>c.id===id);if(i>=0)return zone.splice(i,1)[0];}
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function putMonster(s,seat=0,{id=normalIds[0],faceUp=true,position='atk'}={}){
 const card=takeCard(s,seat,id),monster={...card,owner:seat%2,faceUp,position,entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function putSpellInGrave(s,seat=0,id=SPELLS[0]){
 const card=takeCard(s,seat,id);s.core.players[seat%2].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function putMonsterInGrave(s,seat=0,id=normalIds[1]){
 const card=takeCard(s,seat,id);s.core.players[seat%2].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function inventory(s){return tag.tagInventory(s).map(c=>[c.uid,c.id,c.entityKind??'card']).sort((a,b)=>a[0].localeCompare(b[0]));}
function lookupFor(...ids){const accepted=new Set(ids);return id=>accepted.has(id)?{kind:'monster',effect:'chaosrider'}:undefined;}
function fixture({seat=0,first=0,sourceId=normalIds[0],spellSeats=[0],spellIds=[SPELLS[0]],extra0=[]}={}){
 const s=game({first,extra0}),source=putMonster(s,seat,{id:sourceId});
 const costs=spellIds.map((id,i)=>putSpellInGrave(s,spellSeats[i]??seat,id));
 const lookup=lookupFor(sourceId,normalIds[1],normalIds[2]);
 const adapter=adapterModule.createChaosriderGustaphAdapter(lookup),session=adapter.createSession(s);
 return {s,source,costs,lookup,adapter,session,activeSeat:s.cursor};
}
function activate(x,id='activation-'+x.source.uid,uids=x.costs.map(c=>c.uid),seat=x.activeSeat){
 return x.adapter.activate(x.session,id,x.source.uid,seat,uids);
}
function moveMonsterToGrave(s,uid,team=0){
 const p=s.core.players[team],i=p.monsters.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 p.grave.push(p.monsters.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function moveMonsterToOtherTeam(s,uid,fromTeam=0,toTeam=1){
 const from=s.core.players[fromTeam],i=from.monsters.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 s.core.players[toTeam].monsters.push(from.monsters.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function returnMonsterToField(s,uid,team=0){
 const p=s.core.players[team],i=p.grave.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 p.monsters.push({...p.grave.splice(i,1)[0],faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0});
 lifetime.synchronizeCardLifetimes(s.core);
}

test('TagDuel accepts 20 Main Deck cards and five physical Extra Deck cards',()=>assert.doesNotThrow(()=>adapterModule.assertChaosriderTagRules(game({extra0:FUSIONS.slice(0,5)}))));
test('TagDuel accepts thirty Main Deck cards',()=>assert.doesNotThrow(()=>adapterModule.assertChaosriderTagRules(game({cards:THIRTY}))));
test('a seven-card hand is preserved until End Phase',()=>{
 const s=game({cards:THIRTY}),p=s.core.players[0];while(p.hand.length<7)p.hand.push(p.deck.shift());
 assert.equal(p.hand.length,7);assert.doesNotThrow(()=>adapterModule.assertChaosriderTagRules(s));assert.equal(p.hand.length,7);
});
test('Field Zone remains separate from the three Spell/Trap zones',()=>{
 const fieldId=registry.engineCatalog.find(c=>c.kind==='spell'&&c.field&&registry.getPlayableCard(c.id))?.id;assert.ok(fieldId);
 const s=game({cards:[...MAIN,fieldId,...SPELLS]});const card=takeCard(s,0,fieldId);
 s.core.players[0].field={...card,owner:0,faceUp:true,setTurn:s.core.turn};
 for(const id of SPELLS.slice(0,2)){const c=takeCard(s,0,id);s.core.players[0].backrow.push({...c,owner:0,faceUp:false,setTurn:s.core.turn});}
 lifetime.synchronizeCardLifetimes(s.core);assert.doesNotThrow(()=>adapterModule.assertChaosriderTagRules(s));
});
test('normal-lab sessions are rejected',()=>assert.throws(()=>adapterModule.assertChaosriderTagRules(game({classic:false})),/TagDuel clássico/));
test('a physical Main Deck below twenty is rejected',()=>{const s=game();s.reserves[2].deck.pop();assert.throws(()=>adapterModule.assertChaosriderTagRules(s),/fora de 20–30/);});
test('a physical Main Deck above thirty is rejected at construction',()=>assert.throws(()=>game({cards:[...MAIN,...MAIN.slice(0,11)]})));
test('a sixth Fusion in one physical Extra Deck is rejected at construction',()=>assert.throws(()=>game({extra0:[...FUSIONS.slice(0,5),FUSIONS[0]]})));
test('a non-Fusion card cannot occupy the Extra Deck',()=>assert.throws(()=>game({extra0:[MAIN[0]]}),/Fusão não implementada/));
test('a summoned Fusion still counts against its original physical Extra Deck',()=>{
 const s=game({extra0:FUSIONS.slice(0,5)}),h=holder(s,0),card=h.extra.shift();
 s.core.players[0].monsters.push({...card,owner:0,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0});
 lifetime.synchronizeCardLifetimes(s.core);assert.doesNotThrow(()=>adapterModule.assertChaosriderTagRules(s));
});
test('a sixth original Fusion is rejected even after another leaves Extra',()=>{
 const s=game({extra0:FUSIONS.slice(0,5)}),h=holder(s,0),card=h.extra.shift();
 s.core.players[0].monsters.push({...card,owner:0,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0});
 h.extra.push({...h.extra[0],uid:'m0:extra-overflow'});lifetime.synchronizeCardLifetimes(s.core);
 assert.throws(()=>adapterModule.assertChaosriderTagRules(s),/Extra Deck físico excedeu cinco/);
});
test('a fourth Monster Zone is rejected',()=>{const s=game();for(let i=0;i<4;i++)putMonster(s,0,{id:normalIds[i]});assert.throws(()=>adapterModule.assertChaosriderTagRules(s),/Monster Zones/);});
test('a fourth Spell/Trap Zone is rejected',()=>{
 const s=game({cards:[...MAIN,...SPELLS]});
 for(const id of SPELLS.slice(0,4)){const c=takeCard(s,0,id);s.core.players[0].backrow.push({...c,owner:0,faceUp:false,setTurn:s.core.turn});}
 lifetime.synchronizeCardLifetimes(s.core);assert.throws(()=>adapterModule.assertChaosriderTagRules(s),/Spell\/Trap Zones/);
});
test('one Spell banished from the shared GY grants +300 ATK',()=>{
 const x=fixture(),before=inventory(x.session.duel),receipt=activate(x);
 assert.equal(receipt.atkGain,300);assert.equal(receipt.banishedUids.length,1);
 assert.equal(x.session.duel.core.players[0].banished.length,1);assert.deepEqual(inventory(x.session.duel).sort(),before.sort());
});
test('two Spells banished from the shared GY grant +600 ATK',()=>{
 const x=fixture({spellIds:SPELLS.slice(0,2)}),receipt=activate(x);
 assert.equal(receipt.atkGain,600);assert.equal(receipt.banishedUids.length,2);
});
test('Chaosrider can activate in face-up Defense Position',()=>{
 const x=fixture();x.source.position='def';assert.equal(activate(x).atkGain,300);
});
test('a Spell owned by the inactive teammate is available in the shared team GY',()=>{
 const x=fixture({spellSeats:[2]});assert.equal(activate(x).atkGain,300);
});
test('a source owned by the inactive partner can activate for the active team',()=>{
 const x=fixture({seat:2});assert.equal(activate(x).atkGain,300);
});
test('a stolen Chaosrider can activate for its current controller team',()=>{
 const s=game(),card=takeCard(s,1,normalIds[0]),source={...card,owner:1,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[0].monsters.push(source);const cost=putSpellInGrave(s,0,SPELLS[0]);lifetime.synchronizeCardLifetimes(s.core);
 const adapter=adapterModule.createChaosriderGustaphAdapter(lookupFor(source.id)),session=adapter.createSession(s);
 assert.equal(adapter.activate(session,'stolen',source.uid,0,[cost.uid]).atkGain,300);
});
test('the effect cannot activate without at least one Spell in the GY',()=>{
 const x=fixture({spellIds:[]});assert.throws(()=>activate(x),/uma a duas Magias/);
});
test('the effect cannot banish more than two Spells',()=>{
 const x=fixture({spellIds:SPELLS});assert.throws(()=>activate(x),/uma a duas Magias/);
});
test('duplicate cost UIDs are rejected',()=>{
 const x=fixture();assert.throws(()=>activate(x,'dup',[x.costs[0].uid,x.costs[0].uid]),/Magias distintas/);
});
test('a selected Spell must already be in the controller team GY',()=>{
 const x=fixture(),privateUid=holder(x.session.duel,0).hand[0].uid;
 assert.throws(()=>x.adapter.activate(x.session,'not-in-grave',x.source.uid,0,[privateUid]),/Custo inválido/);
});
test('a monster cannot be paid as a Spell cost',()=>{
 const x=fixture({spellIds:[]}),monster=putMonsterInGrave(x.s,0);
 const adapter=adapterModule.createChaosriderGustaphAdapter(x.lookup),session=adapter.createSession(x.s);
 assert.throws(()=>adapter.activate(session,'monster-cost',x.source.uid,0,[monster.uid]),/Custo inválido/);
});
test('the opponent team GY cannot pay the cost',()=>{
 const x=fixture({spellIds:[]}),opponent=putSpellInGrave(x.s,1,SPELLS[1]);
 const adapter=adapterModule.createChaosriderGustaphAdapter(x.lookup),session=adapter.createSession(x.s);
 assert.throws(()=>adapter.activate(session,'opponent-cost',x.source.uid,0,[opponent.uid]),/Custo inválido/);
});
test('an unrelated monster cannot impersonate Chaosrider Gustaph',()=>{
 const x=fixture({sourceId:normalIds[3]}),adapter=adapterModule.createChaosriderGustaphAdapter(id=>undefined),session=adapter.createSession(x.s);
 assert.throws(()=>adapter.activate(session,'wrong-card',x.source.uid,0,[x.costs[0].uid]),/Fonte Chaosrider/);
});
test('a face-down source cannot activate',()=>{
 const x=fixture();x.session.duel.core.players[0].monsters.find(c=>c.uid===x.source.uid).faceUp=false;
 assert.throws(()=>activate(x),/face-up/);
});
test('a source removed before activation cannot activate',()=>{
 const x=fixture();moveMonsterToGrave(x.session.duel,x.source.uid);
 assert.throws(()=>activate(x),/face-up no campo/);
});
test('the inactive physical seat cannot activate during its partner turn',()=>{
 const x=fixture({seat:2});assert.throws(()=>x.adapter.activate(x.session,'wrong-seat',x.source.uid,2,[x.costs[0].uid]),/Main Phase/);
});
test('activation outside Main Phase is rejected',()=>{
 const x=fixture();x.session.duel.core.phase='battle';assert.throws(()=>activate(x),/Main Phase/);
});
test('activation without team priority is rejected',()=>{
 const x=fixture();x.session.duel.core.priority=1;assert.throws(()=>activate(x),/Main Phase/);
});
test('an activation ID is required and validated',()=>{
 const x=fixture();assert.throws(()=>x.adapter.activate(x.session,' ',x.source.uid,0,[x.costs[0].uid]),/ID de ativação inválido/);
});
test('replaying the same activation ID and facts is idempotent',()=>{
 const x=fixture(),first=activate(x,'same'),again=activate(x,'same');
 assert.equal(first.replayed,false);assert.equal(again.replayed,true);assert.equal(x.session.duel.core.players[0].banished.length,1);
});
test('reusing an activation ID with different costs is rejected',()=>{
 const x=fixture({spellIds:SPELLS.slice(0,2)});activate(x,'same');
 assert.throws(()=>x.adapter.activate(x.session,'same',x.source.uid,0,[x.costs[1].uid]),/fatos diferentes/);
});
test('the same physical instance is once per turn, but another copy is independent',()=>{
 const x=fixture({spellIds:SPELLS.slice(0,2)});activate(x,'first');
 assert.throws(()=>x.adapter.activate(x.session,'second',x.source.uid,0,[x.costs[1].uid]),/já ativou neste turno/);
 const second=putMonster(x.session.duel,0,{id:normalIds[1]}),third=putSpellInGrave(x.session.duel,0,SPELLS[0]);
 assert.equal(x.adapter.activate(x.session,'other-copy',second.uid,0,[third.uid]).atkGain,300);
});
test('leaving and returning creates a new instance for the once-per-turn limit',()=>{
 const x=fixture({spellIds:SPELLS.slice(0,2)});activate(x,'first');moveMonsterToGrave(x.session.duel,x.source.uid);
 returnMonsterToField(x.session.duel,x.source.uid);const secondSpell=putSpellInGrave(x.session.duel,0,SPELLS[1]);
 assert.equal(x.adapter.activate(x.session,'new-instance',x.source.uid,0,[secondSpell.uid]).atkGain,300);
});
test('the activation cost remains banished when activation is negated',()=>{
 const x=fixture();activate(x);const r=x.adapter.resolve(x.session,'activation-'+x.source.uid,{negatedActivation:true});
 assert.equal(r.status,'activation-negated');assert.equal(x.session.duel.core.players[0].banished.length,1);assert.equal(x.adapter.bonus(x.session,x.source.uid),0);
});
test('the activation cost remains banished when the effect is negated',()=>{
 const x=fixture();activate(x);const r=x.adapter.resolve(x.session,'activation-'+x.source.uid,{negatedEffect:true});
 assert.equal(r.status,'effect-negated');assert.equal(x.session.duel.core.players[0].banished.length,1);
});
test('the bonus is not applied if the source leaves before resolution',()=>{
 const x=fixture();activate(x);moveMonsterToGrave(x.session.duel,x.source.uid);
 const r=x.adapter.resolve(x.session,'activation-'+x.source.uid);
 assert.equal(r.status,'source-left-field');assert.equal(x.session.duel.core.players[0].banished.length,1);
});
test('the bonus is not applied if the source is turned face-down before resolution',()=>{
 const x=fixture();activate(x);x.session.duel.core.players[0].monsters.find(c=>c.uid===x.source.uid).faceUp=false;
 assert.equal(x.adapter.resolve(x.session,'activation-'+x.source.uid).status,'source-left-field');
});
test('a source that changes control within the Monster Zone still receives its bonus',()=>{
 const x=fixture(),receipt=activate(x);moveMonsterToOtherTeam(x.session.duel,x.source.uid,0,1);
 const r=x.adapter.resolve(x.session,'activation-'+x.source.uid);
 assert.equal(r.status,'boosted');assert.equal(r.currentControllerTeam,1);
 assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),registry.getDuelCard(x.source.id).atk+receipt.atkGain);
});
test('a Spell returned from banishment before resolution does not undo the paid cost or the boost',()=>{
 const x=fixture();activate(x);const card=x.session.duel.core.players[0].banished.pop();
 x.session.duel.core.players[0].grave.push(card);lifetime.synchronizeCardLifetimes(x.session.duel.core);
 assert.equal(x.adapter.resolve(x.session,'activation-'+x.source.uid).status,'boosted');
});
test('a boosted Chaosrider gains the exact ATK delta',()=>{
 const x=fixture({spellIds:SPELLS.slice(0,2)}),receipt=activate(x);x.adapter.resolve(x.session,'activation-'+x.source.uid);
 assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),registry.getDuelCard(x.source.id).atk+600);
 assert.equal(receipt.atkGain,600);
});
test('the bonus survives the controller turn and expires at the end of the next opponent turn',()=>{
 const x=fixture(),receipt=activate(x);x.adapter.resolve(x.session,'activation-'+x.source.uid);
 assert.deepEqual(x.adapter.expireBonuses(x.session,receipt.expiresAfterTurn-1,0),[]);
 assert.equal(x.adapter.bonus(x.session,x.source.uid),300);
 assert.deepEqual(x.adapter.expireBonuses(x.session,receipt.expiresAfterTurn,receipt.expiresAfterTeam),[x.source.uid]);
 assert.equal(x.adapter.bonus(x.session,x.source.uid),0);
});
test('the bonus does not expire at the end of the controller turn or the wrong team turn',()=>{
 const x=fixture(),receipt=activate(x);x.adapter.resolve(x.session,'activation-'+x.source.uid);
 assert.deepEqual(x.adapter.expireBonuses(x.session,receipt.expiresAfterTurn,receipt.expiresAfterTeam===0?1:0),[]);
 assert.equal(x.adapter.bonus(x.session,x.source.uid),300);
});
test('resolution replay cannot apply the ATK gain twice',()=>{
 const x=fixture();activate(x);const first=x.adapter.resolve(x.session,'activation-'+x.source.uid),again=x.adapter.resolve(x.session,'activation-'+x.source.uid);
 assert.equal(first.status,'boosted');assert.equal(again.replayed,true);
 assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),registry.getDuelCard(x.source.id).atk+300);
});
test('the adapter leaves the caller duel and shared LP unchanged',()=>{
 const x=fixture(),before=inventory(x.s),lp=x.s.core.players.map(p=>p.lp);
 activate(x);assert.deepEqual(inventory(x.s),before);assert.deepEqual(x.s.core.players.map(p=>p.lp),lp);
});
test('activation receipts expose only public cost UIDs and no private hand or Deck contents',()=>{
 const x=fixture(),receipt=activate(x);
 assert.equal(Object.hasOwn(receipt,'hand'),false);assert.equal(Object.hasOwn(receipt,'deck'),false);
 assert.equal(Object.hasOwn(receipt,'privateCards'),false);
});
