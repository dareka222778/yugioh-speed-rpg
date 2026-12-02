const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const mod=require('../dist/karateAileAtkTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const MAIN=normalIds.flatMap(id=>[id,id]);
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0&&registry.getPlayableCard(c.id)).map(c=>c.id);
const EXTRA_SIX=[...FUSIONS.slice(0,5),FUSIONS[0]];
const SPELL_TRAPS=registry.engineCatalog.filter(c=>(c.kind==='spell'||c.kind==='trap')&&!c.field&&registry.getPlayableCard(c.id)).slice(0,4).map(c=>c.id);
const MIXED=[...SPELL_TRAPS,...MAIN.slice(0,16)];
if(MAIN.length!==20||THIRTY.length!==30||FUSIONS.length<5||SPELL_TRAPS.length!==4||MIXED.length!==20)throw new Error('Fixtures incompletas para M769.');

function game({first=0,extra0=[],extra2=[],cards=MAIN,classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'member-'+i,name:'Membro '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m769-karate-aile',first,classic});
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
function putBackrow(s,seat,id){
 const card=takeCard(s,seat,id);s.core.players[seat%2].backrow.push({...card,faceUp:false,setTurn:s.core.turn});
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function fixture({effect='karateMan',sourceSeat=0,tributeSeat=2,first=0,sourceFaceUp=true,tributeFaceUp=true,extra0=[],cards=MAIN,addTribute=true}={}){
 const s=game({first,extra0,cards}),sourceId=normalIds[0];
 const source=putMonster(s,sourceSeat,{id:sourceId,faceUp:sourceFaceUp});
 const tribute=addTribute?putMonster(s,tributeSeat,{id:normalIds[1],faceUp:tributeFaceUp,position:tributeFaceUp?'atk':'def'}):undefined;
 const originalAtk=effect==='karateMan'?1000:800;
 const lookup=id=>id===sourceId?{kind:'monster',effect,originalAtk}:undefined;
 const adapter=mod.createKarateAileAtkAdapter(lookup),session=adapter.createSession(s);
 return {s,source,tribute,sourceId,lookup,adapter,session,activeSeat:s.cursor};
}
function activateKarate(x,id='karate-'+x.source.uid,seat=x.activeSeat){
 return x.adapter.activateKarateMan(x.session,id,x.source.uid,seat);
}
function activateAile(x,id='aile-'+x.source.uid,tributeUid=x.tribute?.uid,seat=x.activeSeat){
 return x.adapter.activateLittleSwordsman(x.session,id,x.source.uid,seat,tributeUid);
}
function teamOf(s,uid){return s.core.players.findIndex(p=>p.monsters.some(c=>c.uid===uid));}
function moveMonsterToGrave(s,uid,team=teamOf(s,uid)){
 assert.ok(team===0||team===1);const p=s.core.players[team],i=p.monsters.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 p.grave.push(p.monsters.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function moveMonsterToOtherTeam(s,uid,fromTeam=0,toTeam=1){
 const from=s.core.players[fromTeam],i=from.monsters.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 toTeam>=0&&toTeam<2||assert.fail('equipe inválida');s.core.players[toTeam].monsters.push(from.monsters.splice(i,1)[0]);lifetime.synchronizeCardLifetimes(s.core);
}
function returnMonsterToField(s,uid,team=0){
 const p=s.core.players[team],i=p.grave.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 p.monsters.push({...p.grave.splice(i,1)[0],faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0});
 lifetime.synchronizeCardLifetimes(s.core);
}
function faceDown(s,uid,team=teamOf(s,uid)){
 const card=s.core.players[team].monsters.find(c=>c.uid===uid);assert.ok(card);card.faceUp=false;card.position='def';
 lifetime.synchronizeCardLifetimes(s.core);
}
function inventory(s){return tag.tagInventory(s).filter(c=>c.entityKind!=='token').map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]));}
function payTribute(x,uid=x.tribute.uid){moveMonsterToGrave(x.session.duel,uid,teamOf(x.session.duel,uid));}
function addToken(s,team=0){
 const p=s.core.players[team],base=p.monsters[0];assert.ok(base);
 const token={...base,uid:'m'+team+':token-m769-1',entityKind:'token'};p.monsters.push(token);
 lifetime.synchronizeCardLifetimes(s.core);return token;
}
function moveExtraFusionToMonster(s,seat=0){
 const team=seat%2,p=s.core.players[team],extra=p.extra??[];assert.ok(extra.length);
 const [card]=extra.splice(0,1);p.monsters.push({...card,owner:team,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0});
 lifetime.synchronizeCardLifetimes(s.core);return card;
}

const scenarios=[
 ['owner rules accept twenty Main Deck cards and five Fusion cards',()=>{
  assert.doesNotThrow(()=>mod.assertKarateAileTagRules(game({extra0:FUSIONS.slice(0,5)})));
 }],
 ['owner rules accept thirty Main Deck cards',()=>{
  assert.doesNotThrow(()=>mod.assertKarateAileTagRules(game({cards:THIRTY})));
 }],
 ['a six-card hand is preserved before End Phase',()=>{
  const s=game({cards:THIRTY}),p=s.core.players[0];p.hand.push(p.deck.shift(),p.deck.shift());
  assert.equal(p.hand.length,6);assert.doesNotThrow(()=>mod.assertKarateAileTagRules(s));assert.equal(p.hand.length,6);
 }],
 ['Field Zone remains separate from the three Spell/Trap zones',()=>{
  const fieldId=registry.engineCatalog.find(c=>c.kind==='spell'&&c.field&&registry.getPlayableCard(c.id))?.id;assert.ok(fieldId);
  const s=game({cards:[...MAIN,fieldId]});const fieldCard=takeCard(s,0,fieldId);s.core.players[0].field={...fieldCard,faceUp:false,setTurn:s.core.turn,resolved:false};
  assert.doesNotThrow(()=>mod.assertKarateAileTagRules(s));assert.equal(s.core.players[0].backrow.length,0);
 }],
 ['a fourth Monster Zone is rejected',()=>{
  const s=game();for(let i=0;i<4;i++)putMonster(s,0,{id:normalIds[i]});
  assert.throws(()=>mod.assertKarateAileTagRules(s),/limite de zonas/);
 }],
 ['a fourth Spell/Trap Zone is rejected',()=>{
  const s=game({cards:MIXED});for(const id of SPELL_TRAPS)putBackrow(s,0,id);
  assert.throws(()=>mod.assertKarateAileTagRules(s),/Spell\/Trap Zones/);
 }],
 ['nineteen Main Deck cards are rejected',()=>{
  assert.throws(()=>mod.assertKarateAileTagRules(game({cards:MAIN.slice(0,19)})));
 }],
 ['thirty-one Main Deck cards are rejected',()=>{
  assert.throws(()=>mod.assertKarateAileTagRules(game({cards:[...THIRTY,THIRTY[0]]})));
 }],
 ['six physical Extra Deck cards are rejected',()=>{
  assert.throws(()=>mod.assertKarateAileTagRules(game({extra0:EXTRA_SIX})),/máximo de 5 cartas/);
 }],
 ['a Fusion Monster remains counted toward its owner Extra Deck after leaving that zone',()=>{
  const s=game({extra0:FUSIONS.slice(0,5)});moveExtraFusionToMonster(s,0);
  assert.doesNotThrow(()=>mod.assertKarateAileTagRules(s));
 }],
 ['normal-lab sessions are rejected by the classic adapter',()=>{
  assert.throws(()=>mod.assertKarateAileTagRules(game({classic:false})),/TagDuel clássico/);
 }],
 ['duplicate physical UIDs are rejected',()=>{
  const s=game(),m=putMonster(s,0);s.core.players[1].monsters.push({...m});
  assert.throws(()=>mod.assertKarateAileTagRules(s));
 }],
 ['default lookup identifies Karate Man with its original ATK',()=>{
  assert.deepEqual(mod.defaultKarateAileLookup(mod.KARATE_MAN_ID),{kind:'monster',effect:'karateMan',originalAtk:1000});
 }],
 ['default lookup identifies The Little Swordsman of Aile',()=>{
  assert.deepEqual(mod.defaultKarateAileLookup(mod.LITTLE_SWORDSMAN_OF_AILE_ID),{kind:'monster',effect:'littleSwordsmanOfAile',originalAtk:800});
 }],
 ['the adapter clones the caller duel and does not mutate its inventory',()=>{
  const x=fixture(),before=inventory(x.s);x.adapter.activateKarateMan(x.session,'clone-check',x.source.uid,x.activeSeat);
  assert.deepEqual(inventory(x.s),before);assert.notEqual(x.session.duel,x.s);
 }],
 ['Karate Man accepts a face-up source in the active team',()=>{
  const x=fixture();assert.equal(activateKarate(x).effect,'karateMan');
 }],
 ['Karate Man can be activated from the partner-owned physical copy',()=>{
  const x=fixture({sourceSeat:2});assert.equal(activateKarate(x).sourceUid,x.source.uid);
 }],
 ['Karate Man rejects a face-down source',()=>{
  const x=fixture({sourceFaceUp:false});assert.throws(()=>activateKarate(x),/face-up/);
 }],
 ['Karate Man rejects a source controlled by the opposing team',()=>{
  const x=fixture({sourceSeat:1});assert.throws(()=>activateKarate(x),/Main Phase/);
 }],
 ['Karate Man rejects a non-active seat',()=>{
  const x=fixture();assert.throws(()=>activateKarate(x,'wrong-seat',2),/assento ativo/);
 }],
 ['Karate Man rejects activation outside the Main Phase',()=>{
  const x=fixture();x.session.duel.core.phase='battle';assert.throws(()=>activateKarate(x),/Main Phase/);
 }],
 ['Karate Man rejects an open chain',()=>{
  const x=fixture();x.session.duel.core.chain.push({});assert.throws(()=>activateKarate(x),/elo de corrente/);
 }],
 ['Karate Man rejects priority held by the other team',()=>{
  const x=fixture();x.session.duel.core.priority=1;assert.throws(()=>activateKarate(x),/Main Phase/);
 }],
 ['Karate Man activation ID cannot be blank',()=>{
  const x=fixture();assert.throws(()=>activateKarate(x,' '),/ID de ativação/);
 }],
 ['Karate Man rejects a missing physical source UID',()=>{
  const x=fixture();assert.throws(()=>x.adapter.activateKarateMan(x.session,'missing','m0:missing',x.activeSeat));
 }],
 ['Karate Man can be activated only once per physical instance and turn',()=>{
  const x=fixture();activateKarate(x,'first');assert.throws(()=>activateKarate(x,'second'),/já usou/);
 }],
 ['a second Karate Man copy has an independent once-per-turn limit',()=>{
  const x=fixture(),copy=putMonster(x.session.duel,0,{id:x.source.id});
  activateKarate(x,'first');assert.equal(x.adapter.activateKarateMan(x.session,'second',copy.uid,x.activeSeat).sourceUid,copy.uid);
 }],
 ['Karate Man activation replay is idempotent',()=>{
  const x=fixture(),a=activateKarate(x,'same'),b=activateKarate(x,'same');
  assert.equal(a.replayed,false);assert.equal(b.replayed,true);
 }],
 ['Karate Man activation ID cannot be reused for another source',()=>{
  const x=fixture(),copy=putMonster(x.session.duel,0,{id:x.source.id});activateKarate(x,'same');
  assert.throws(()=>x.adapter.activateKarateMan(x.session,'same',copy.uid,x.activeSeat),/fatos diferentes/);
 }],
 ['Karate Man doubles original ATK, not an already modified current ATK',()=>{
  const x=fixture();const m=x.session.duel.core.players[0].monsters.find(c=>c.uid===x.source.uid);m.atkBoost=300;
  activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),2300);
 }],
 ['Karate Man grants exactly its original ATK as the temporary delta',()=>{
  const x=fixture();activateKarate(x);const r=x.adapter.resolve(x.session,'karate-'+x.source.uid);
  assert.equal(r.atkDelta,1000);assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),2000);
 }],
 ['a negated Karate Man activation grants no ATK',()=>{
  const x=fixture();activateKarate(x);const r=x.adapter.resolve(x.session,'karate-'+x.source.uid,{negatedActivation:true});
  assert.equal(r.status,'activation-negated');assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),1000);
 }],
 ['a negated Karate Man effect grants no ATK',()=>{
  const x=fixture();activateKarate(x);const r=x.adapter.resolve(x.session,'karate-'+x.source.uid,{negatedEffect:true});
  assert.equal(r.status,'effect-negated');assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),1000);
 }],
 ['Karate Man cannot resolve its boost after leaving the field',()=>{
  const x=fixture();activateKarate(x);moveMonsterToGrave(x.session.duel,x.source.uid,0);
  assert.equal(x.adapter.resolve(x.session,'karate-'+x.source.uid).status,'source-left-field');
 }],
 ['Karate Man cannot resolve its boost after being turned face-down',()=>{
  const x=fixture();activateKarate(x);faceDown(x.session.duel,x.source.uid,0);
  assert.equal(x.adapter.resolve(x.session,'karate-'+x.source.uid).status,'source-left-field');
 }],
 ['Karate Man boost follows its physical UID after control changes',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  moveMonsterToOtherTeam(x.session.duel,x.source.uid,0,1);
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),2000);
 }],
 ['Karate Man self-destruction is scheduled only after successful resolution',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid,{negatedEffect:true});
  const r=x.adapter.endPhase(x.session,'ep-negated',x.session.duel.core.turn,0);assert.equal(r.destroy.length,0);
 }],
 ['Karate Man is marked for destruction in the End Phase of the activation turn',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  const r=x.adapter.endPhase(x.session,'ep-destroy',x.session.duel.core.turn,0);
  assert.equal(r.destroy.length,1);assert.equal(r.destroy[0].status,'destroy');assert.equal(r.destroy[0].sourceUid,x.source.uid);
 }],
 ['Karate Man self-destruction still identifies the same face-down physical card',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);faceDown(x.session.duel,x.source.uid,0);
  const r=x.adapter.endPhase(x.session,'ep-facedown',x.session.duel.core.turn,0);
  assert.equal(r.destroy[0].status,'destroy');
 }],
 ['Karate Man self-destruction follows the card after control changes',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  moveMonsterToOtherTeam(x.session.duel,x.source.uid,0,1);
  const r=x.adapter.endPhase(x.session,'ep-control',x.session.duel.core.turn,0);
  assert.equal(r.destroy[0].currentControllerTeam,1);
 }],
 ['Karate Man does not self-destruct during the wrong team End Phase',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  assert.equal(x.adapter.endPhase(x.session,'ep-wrong-team',x.session.duel.core.turn,1).destroy.length,0);
  assert.equal(x.adapter.endPhase(x.session,'ep-right-team',x.session.duel.core.turn,0).destroy.length,1);
 }],
 ['Karate Man does not self-destruct in a different turn',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  assert.equal(x.adapter.endPhase(x.session,'ep-wrong-turn',x.session.duel.core.turn+1,0).destroy.length,0);
  assert.equal(x.adapter.endPhase(x.session,'ep-original-turn',x.session.duel.core.turn,0).destroy.length,1);
 }],
 ['Karate Man does not destroy a source that left the field',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  moveMonsterToGrave(x.session.duel,x.source.uid,0);
  assert.equal(x.adapter.endPhase(x.session,'ep-left',x.session.duel.core.turn,0).destroy[0].status,'source-left-field');
 }],
 ['Karate Man does not destroy a new instance after the original leaves and returns',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  moveMonsterToGrave(x.session.duel,x.source.uid,0);returnMonsterToField(x.session.duel,x.source.uid,0);
  assert.equal(x.adapter.endPhase(x.session,'ep-new-instance',x.session.duel.core.turn,0).destroy[0].status,'source-left-field');
 }],
 ['Karate Man End Phase receipt is idempotent',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  const a=x.adapter.endPhase(x.session,'ep-idempotent',x.session.duel.core.turn,0);
  const b=x.adapter.endPhase(x.session,'ep-idempotent',x.session.duel.core.turn,0);
  assert.equal(a.destroy.length,1);assert.equal(b.destroy.length,1);assert.equal(b.replayed,true);
 }],
 ['Karate Man End Phase ID cannot be reused for different facts',()=>{
  const x=fixture();assert.throws(()=>x.adapter.endPhase(x.session,'ep-reuse',x.session.duel.core.turn,0) &&
   x.adapter.endPhase(x.session,'ep-reuse',x.session.duel.core.turn,1),/fatos diferentes/);
 }],
 ['Karate Man resolution replay cannot apply the ATK delta twice',()=>{
  const x=fixture();activateKarate(x);const a=x.adapter.resolve(x.session,'karate-'+x.source.uid),b=x.adapter.resolve(x.session,'karate-'+x.source.uid);
  assert.equal(a.applied,true);assert.equal(b.replayed,true);assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),2000);
 }],
 ['Karate Man may be used again after the same card leaves and returns as a new instance',()=>{
  const x=fixture();activateKarate(x,'first');moveMonsterToGrave(x.session.duel,x.source.uid,0);returnMonsterToField(x.session.duel,x.source.uid,0);
  assert.equal(x.adapter.activateKarateMan(x.session,'second',x.source.uid,x.activeSeat).activationId,'second');
 }],
 ['The Little Swordsman of Aile accepts a teammate-owned monster as Tribute',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),r=activateAile(x);
  assert.equal(r.tributeUid,x.tribute.uid);assert.equal(r.tributeSeat,2);
 }],
 ['The Little Swordsman of Aile accepts a face-down monster as Tribute',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile',tributeFaceUp:false});assert.equal(activateAile(x).tributeUid,x.tribute.uid);
 }],
 ['The Little Swordsman of Aile rejects its own source as Tribute',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});assert.throws(()=>activateAile(x,'self',x.source.uid),/outro monstro/);
 }],
 ['The Little Swordsman of Aile rejects an opposing monster not on its side',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),enemy=putMonster(x.session.duel,1,{id:normalIds[2]});
  assert.throws(()=>activateAile(x,'enemy',enemy.uid),/equipe controladora/);
 }],
 ['The Little Swordsman of Aile accepts an opponent-owned monster after control is changed',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),enemy=putMonster(x.session.duel,1,{id:normalIds[2]});
  moveMonsterToOtherTeam(x.session.duel,enemy.uid,1,0);
  const r=activateAile(x,'stolen',enemy.uid);assert.equal(r.tributeSeat,1);
 }],
 ['The Little Swordsman of Aile rejects a missing Tribute UID',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});assert.throws(()=>activateAile(x,'missing','m2:missing'),/Tributo/);
 }],
 ['The Little Swordsman of Aile rejects a token until token ownership is modeled',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),token=addToken(x.session.duel,0);
  assert.throws(()=>activateAile(x,'token',token.uid),/monstro físico/);
 }],
 ['The Little Swordsman of Aile requires a face-up source',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile',sourceFaceUp:false});assert.throws(()=>activateAile(x),/face-up/);
 }],
 ['The Little Swordsman of Aile rejects an opposing-team source',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile',sourceSeat:1});assert.throws(()=>activateAile(x),/Main Phase/);
 }],
 ['The Little Swordsman of Aile rejects a non-active seat',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});assert.throws(()=>activateAile(x,'wrong-seat',x.tribute.uid,2),/assento ativo/);
 }],
 ['The Little Swordsman of Aile rejects activation outside Main Phase',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});x.session.duel.core.phase='battle';
  assert.throws(()=>activateAile(x),/Main Phase/);
 }],
 ['The Little Swordsman of Aile rejects an open chain',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});x.session.duel.core.chain.push({});
  assert.throws(()=>activateAile(x),/elo de corrente/);
 }],
 ['The Little Swordsman of Aile rejects mismatched priority',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});x.session.duel.core.priority=1;
  assert.throws(()=>activateAile(x),/Main Phase/);
 }],
 ['The Little Swordsman of Aile activation ID cannot be blank',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});assert.throws(()=>activateAile(x,' '),/ID de ativação/);
 }],
 ['The Little Swordsman of Aile does not move the Tribute during planning',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),before=inventory(x.session.duel);
  activateAile(x);assert.deepEqual(inventory(x.session.duel),before);
  assert.ok(x.session.duel.core.players[0].monsters.some(c=>c.uid===x.tribute.uid));
 }],
 ['The Little Swordsman of Aile applies +700 ATK only after cost confirmation',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);
  const r=x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  assert.equal(r.status,'boosted');assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),1500);
 }],
 ['The Little Swordsman of Aile does not boost when the Tribute cost is unconfirmed',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);
  const r=x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:false});
  assert.equal(r.status,'cost-unpaid');assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),800);
 }],
 ['The Little Swordsman of Aile cost remains paid when activation is negated',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);
  const r=x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true,negatedActivation:true});
  assert.equal(r.status,'activation-negated');assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),800);
  assert.ok(x.session.duel.core.players[0].grave.some(c=>c.uid===x.tribute.uid));
 }],
 ['The Little Swordsman of Aile cost remains paid when effect is negated',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);
  const r=x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true,negatedEffect:true});
  assert.equal(r.status,'effect-negated');assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),800);
 }],
 ['The Little Swordsman of Aile cannot resolve after the source leaves the field',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);
  moveMonsterToGrave(x.session.duel,x.source.uid,0);
  assert.equal(x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true}).status,'source-left-field');
 }],
 ['The Little Swordsman of Aile cannot resolve after the source is turned face-down',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);faceDown(x.session.duel,x.source.uid,0);
  assert.equal(x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true}).status,'source-left-field');
 }],
 ['The Little Swordsman of Aile permits multiple activations in one turn',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),second=putMonster(x.session.duel,2,{id:normalIds[2]});
  activateAile(x,'first',x.tribute.uid);activateAile(x,'second',second.uid);
  payTribute(x,x.tribute.uid);payTribute(x,second.uid);
  x.adapter.resolve(x.session,'first',{costPaid:true});x.adapter.resolve(x.session,'second',{costPaid:true});
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),2200);
 }],
 ['The Little Swordsman of Aile bonuses stack additively with existing ATK boosts',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});x.session.duel.core.players[0].monsters.find(c=>c.uid===x.source.uid).atkBoost=250;
  activateAile(x);payTribute(x);x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),1750);
 }],
 ['The Little Swordsman of Aile boost follows the source after control changes',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);
  x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});moveMonsterToOtherTeam(x.session.duel,x.source.uid,0,1);
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),1500);
 }],
 ['The Little Swordsman of Aile bonus expires at its controller End Phase',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  x.adapter.endPhase(x.session,'aile-ep',x.session.duel.core.turn,0);
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),800);
 }],
 ['The Little Swordsman of Aile bonus does not expire at the wrong team End Phase',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  x.adapter.endPhase(x.session,'aile-wrong-ep',x.session.duel.core.turn,1);
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),1500);
 }],
 ['The Little Swordsman of Aile bonus expires when the turn number advances',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  x.session.duel.core.turn++;assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),800);
 }],
 ['The Little Swordsman of Aile bonus disappears when its source leaves the field',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  moveMonsterToGrave(x.session.duel,x.source.uid,0);assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),undefined);
 }],
 ['The Little Swordsman of Aile bonus does not attach to a new instance after return',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  moveMonsterToGrave(x.session.duel,x.source.uid,0);returnMonsterToField(x.session.duel,x.source.uid,0);
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),800);
 }],
 ['The Little Swordsman of Aile resolution replay does not stack twice',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);
  const a=x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true}),b=x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  assert.equal(a.applied,true);assert.equal(b.replayed,true);assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),1500);
 }],
 ['The Little Swordsman of Aile activation replay does not pay a second Tribute',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),a=activateAile(x,'same'),b=activateAile(x,'same');
  assert.equal(a.replayed,false);assert.equal(b.replayed,true);assert.equal(inventory(x.session.duel).length,inventory(x.s).length);
 }],
 ['The Little Swordsman of Aile activation ID cannot be reused with another Tribute',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),second=putMonster(x.session.duel,2,{id:normalIds[2]});activateAile(x,'same',x.tribute.uid);
  assert.throws(()=>activateAile(x,'same',second.uid),/fatos diferentes/);
 }],
 ['the adapter does not grant cards when planning or resolving either effect',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),before=inventory(x.session.duel);
  activateAile(x);payTribute(x);x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});
  assert.deepEqual(inventory(x.session.duel),before);
 }],
 ['the Karate Man receipt exposes no private hand or Deck contents',()=>{
  const x=fixture(),r=activateKarate(x);assert.deepEqual(Object.keys(r).sort(),['activationId','atkDelta','effect','replayed','sourceUid','turn'].sort());
 }],
 ['the Aile receipt exposes the paid Tribute UID but no private hand or Deck contents',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'}),r=activateAile(x);
  assert.equal(r.tributeUid,x.tribute.uid);assert.equal(Object.hasOwn(r,'hand'),false);assert.equal(Object.hasOwn(r,'deck'),false);
 }],
 ['Karate Man and Aile share the same 2v2 physical-owner identity contract',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile',sourceSeat:2,tributeSeat:0}),r=activateAile(x);
  assert.equal(r.sourceUid,x.source.uid);assert.equal(r.tributeSeat,0);
 }],
 ['an invalid session is rejected before resolution',()=>{
  const x=fixture();assert.throws(()=>x.adapter.resolve(null,'x'));
 }],
 ['a non-function lookup is rejected',()=>{
  assert.throws(()=>mod.createKarateAileAtkAdapter(null),/Consulta/);
 }],
 ['a source ID mapped to the wrong effect is rejected',()=>{
  const x=fixture({effect:'karateMan'}),wrong=mod.createKarateAileAtkAdapter(id=>id===x.sourceId?{kind:'monster',effect:'littleSwordsmanOfAile',originalAtk:800}:undefined);
  const s=wrong.createSession(x.s);assert.throws(()=>wrong.activateKarateMan(s,'wrong',x.source.uid,x.activeSeat),/identidade/);
 }],
 ['End Phase rejects a non-positive turn number',()=>{
  const x=fixture();assert.throws(()=>x.adapter.endPhase(x.session,'bad-turn',0,0),/End Phase/);
 }],
 ['End Phase rejects an invalid team',()=>{
  const x=fixture();assert.throws(()=>x.adapter.endPhase(x.session,'bad-team',x.session.duel.core.turn,2),/End Phase/);
 }],
 ['a new turn naturally clears Karate Man temporary ATK before End Phase replay',()=>{
  const x=fixture();activateKarate(x);x.adapter.resolve(x.session,'karate-'+x.source.uid);
  x.session.duel.core.turn++;assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),1000);
 }],
 ['a new turn naturally clears Aile temporary ATK before End Phase replay',()=>{
  const x=fixture({effect:'littleSwordsmanOfAile'});activateAile(x);payTribute(x);
  x.adapter.resolve(x.session,'aile-'+x.source.uid,{costPaid:true});x.session.duel.core.turn++;
  assert.equal(x.adapter.effectiveAtk(x.session,x.source.uid),800);
 }]
];
for(const [name,fn] of scenarios)test(name,fn);
