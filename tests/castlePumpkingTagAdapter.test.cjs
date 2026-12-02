const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const mod=require('../dist/castlePumpkingTagAdapter');

const normalIds=tag.tagNormalCardIds.slice(0,10);
const MAIN=normalIds.flatMap(id=>[id,id]);
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0&&registry.getPlayableCard(c.id)).map(c=>c.id);
const SPELL_TRAPS=registry.engineCatalog.filter(c=>(c.kind==='spell'||c.kind==='trap')&&!c.field&&registry.getPlayableCard(c.id)).slice(0,4).map(c=>c.id);
const MIXED=[...SPELL_TRAPS,...MAIN.slice(0,16)];
const FIELD_ID=registry.engineCatalog.find(c=>c.kind==='spell'&&c.field&&registry.getPlayableCard(c.id))?.id;
if(normalIds.length!==10||MAIN.length!==20||THIRTY.length!==30||FUSIONS.length<6||SPELL_TRAPS.length!==4||MIXED.length!==20||!FIELD_ID){
 throw new Error('Fixtures incompletas para M774.');
}

const infos={
 [normalIds[0]]:{kind:'monster',realCardId:mod.CASTLE_OF_DARK_ILLUSIONS_ID,effect:'castleOfDarkIllusions',atk:920,def:1930,race:'Fiend',monsterType:'effect'},
 [normalIds[1]]:{kind:'monster',realCardId:mod.PUMPKING_THE_KING_OF_GHOSTS_ID,effect:'pumpkingTheKingOfGhosts',atk:1800,def:2000,race:'Zombie',monsterType:'effect'},
 [normalIds[2]]:{kind:'monster',realCardId:'m774-zombie-proxy',atk:500,def:400,race:'Zombie',monsterType:'normal'},
 [normalIds[3]]:{kind:'monster',realCardId:'m774-fiend-proxy',atk:700,def:600,race:'Fiend',monsterType:'normal'}
};
function lookup(id){
 if(infos[id])return {...infos[id]};
 const raw=registry.engineCard(id);
 if(raw?.kind!=='monster')return undefined;
 return {kind:'monster',realCardId:id,atk:raw.atk,def:raw.defense,race:raw.race,monsterType:raw.monsterType};
}
function game({first=0,cards=MAIN,extra0=[],extra2=[],classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'m774-'+i,name:'M774 '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m774-castle-pumpking',first,classic});
 s.core.phase='main';s.core.resume='main';s.core.priority=s.core.current;return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function takeFromSeat(s,seat,id){
 const h=holder(s,seat);
 for(const zone of [h.hand,h.deck]){const i=zone.findIndex(c=>c.id===id);if(i>=0)return zone.splice(i,1)[0];}
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function putMonster(s,seat,id,faceUp=true){
 const card=takeFromSeat(s,seat,id),monster={...card,owner:seat%2,faceUp,position:faceUp?'atk':'def',
  entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[seat%2].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function putBackrow(s,seat,id){
 const card=takeFromSeat(s,seat,id);s.core.players[seat%2].backrow.push({...card,faceUp:false,setTurn:s.core.turn});
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function putField(s,seat,id){
 const card=takeFromSeat(s,seat,id);s.core.players[seat%2].field={...card,faceUp:false,setTurn:s.core.turn,resolved:false};
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function setup({castle=true,pumpking=true,zombie=true,fiend=false,first=0,cards=MAIN,extra0=[],extra2=[]}={}){
 const raw=game({first,cards,extra0,extra2});
 const castleCard=castle?putMonster(raw,0,normalIds[0],true):undefined;
 const pumpkingCard=pumpking?putMonster(raw,0,normalIds[1],true):undefined;
 const zombieCard=zombie?putMonster(raw,0,normalIds[2],true):undefined;
 const fiendCard=fiend?putMonster(raw,1,normalIds[3],true):undefined;
 const adapter=mod.createCastlePumpkingTagAdapter(lookup),session=adapter.createSession(raw);
 return {duel:session.duel,adapter,session,castle:castleCard,pumpking:pumpkingCard,zombie:zombieCard,fiend:fiendCard};
}
function setActive(s,team,turn){
 const seat=s.active[team];s.cursor=seat;s.core.current=team;s.core.priority=team;s.core.turn=turn;
 s.core.teamRotation.cursor=seat;s.core.teamRotation.active=s.active;s.core.teamRotation.reserves=s.reserves;
}
function findTeam(s,uid){return s.core.players.findIndex(p=>p.monsters.some(m=>m.uid===uid));}
function moveToGrave(s,uid){
 const team=findTeam(s,uid);assert.ok(team===0||team===1);
 const p=s.core.players[team],index=p.monsters.findIndex(m=>m.uid===uid);
 const [card]=p.monsters.splice(index,1);p.grave.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function returnToField(s,uid,team=0){
 const p=s.core.players[team],index=p.grave.findIndex(c=>c.uid===uid);assert.notEqual(index,-1);
 const [card]=p.grave.splice(index,1);
 p.monsters.push({...card,faceUp:true,position:'atk',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0});
 lifetime.synchronizeCardLifetimes(s.core);return p.monsters[p.monsters.length-1];
}
function changeControl(s,uid,toTeam){
 const fromTeam=findTeam(s,uid);assert.ok(fromTeam===0||fromTeam===1);
 const from=s.core.players[fromTeam],index=from.monsters.findIndex(m=>m.uid===uid);
 const [card]=from.monsters.splice(index,1);s.core.players[toTeam].monsters.push(card);
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function faceDown(s,uid){
 const team=findTeam(s,uid),card=s.core.players[team].monsters.find(m=>m.uid===uid);
 assert.ok(card);card.faceUp=false;card.position='def';lifetime.synchronizeCardLifetimes(s.core);
}
function faceUp(s,uid){
 const team=findTeam(s,uid),card=s.core.players[team].monsters.find(m=>m.uid===uid);
 assert.ok(card);card.faceUp=true;card.position='atk';lifetime.synchronizeCardLifetimes(s.core);
}
function standby(x,team,turn,eventId='standby-'+team+'-'+turn,negatedUids=[]){
 setActive(x.duel,team,turn);
 return x.adapter.onStandbyPhase(x.session,eventId,turn,team,{phase:'standby',effectNegatedUids:negatedUids});
}
function flip(x,eventId='flip-1',sourceUid=x.castle?.uid,options={}){
 return x.adapter.onCastleFlipResolved(x.session,eventId,sourceUid,options);
}
function stats(x,uid,options){return x.adapter.effectiveStats(x.session,uid,options);}
function inventory(s){return tag.tagInventory(s).filter(c=>c.entityKind!=='token').map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]));}

const scenarios=[
 ['accepts twenty Main Deck cards and five Fusion cards',()=>{
  const s=game({extra0:FUSIONS.slice(0,5),extra2:FUSIONS.slice(0,5)});
  assert.doesNotThrow(()=>mod.assertCastlePumpkingTagRules(s));
 }],
 ['accepts thirty Main Deck cards',()=>{
  assert.doesNotThrow(()=>mod.assertCastlePumpkingTagRules(game({cards:THIRTY})));
 }],
 ['preserves a six-card hand before End Phase',()=>{
  const s=game({cards:THIRTY}),p=s.core.players[0];
  p.hand.push(p.deck.shift(),p.deck.shift());
  assert.equal(p.hand.length,6);assert.doesNotThrow(()=>mod.assertCastlePumpkingTagRules(s));assert.equal(p.hand.length,6);
 }],
 ['keeps the Field Zone separate from three Spell/Trap Zones',()=>{
  const s=game({cards:[...MAIN,FIELD_ID]});putField(s,0,FIELD_ID);
  assert.doesNotThrow(()=>mod.assertCastlePumpkingTagRules(s));
 }],
 ['rejects a nineteen-card physical Main Deck',()=>{
  const s=game();s.core.players[0].deck.pop();
  assert.throws(()=>mod.assertCastlePumpkingTagRules(s),/Deck Principal/);
 }],
 ['rejects a thirty-one-card physical Main Deck',()=>{
  const s=game();
  const overflowCards=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType!=='fusion'&&!MAIN.includes(c.id)&&registry.getPlayableCard(c.id)).slice(0,11);
  assert.equal(overflowCards.length,11);
  for(const [i,card] of overflowCards.entries())s.core.players[0].deck.push({...card,uid:'m0:extra-'+(21+i)});
  assert.throws(()=>mod.assertCastlePumpkingTagRules(s));
 }],
 ['rejects a sixth Fusion in one physical Extra Deck',()=>{
  const s=game({extra0:FUSIONS.slice(0,5)}),p=s.core.players[0],card=registry.getPlayableCard(FUSIONS[5]);
  p.extra.push({...card,uid:'m0:extra-six'});
  assert.throws(()=>mod.assertCastlePumpkingTagRules(s));
 }],
 ['rejects a fourth shared Monster Zone',()=>{
  const s=game();for(let i=0;i<4;i++)putMonster(s,0,normalIds[i%normalIds.length],true);
  assert.throws(()=>mod.assertCastlePumpkingTagRules(s));
 }],
 ['rejects a fourth shared Spell/Trap Zone',()=>{
  const s=game({cards:MIXED});for(const id of SPELL_TRAPS)putBackrow(s,0,id);
  assert.throws(()=>mod.assertCastlePumpkingTagRules(s));
 }],
 ['FLIP grants +200 ATK and DEF to face-up Zombies on both teams',()=>{
  const x=setup({fiend:true});const other=putMonster(x.duel,1,normalIds[2],true);
  const receipt=flip(x);assert.deepEqual(receipt.targetUids.sort(),[x.pumpking.uid,x.zombie.uid,other.uid].sort());
  assert.equal(stats(x,x.zombie.uid).atk,700);assert.equal(stats(x,x.zombie.uid).def,600);
  assert.equal(stats(x,other.uid).atk,700);
 }],
 ['FLIP includes Pumpking because it is a Zombie',()=>{
  const x=setup();flip(x);
  assert.equal(stats(x,x.pumpking.uid).atk,2100);assert.equal(stats(x,x.pumpking.uid).def,2300);
 }],
 ['FLIP excludes face-up non-Zombie monsters',()=>{
  const x=setup({fiend:true});const before=stats(x,x.fiend.uid).atk;
  flip(x);assert.equal(stats(x,x.fiend.uid).atk,before);
 }],
 ['FLIP does not expose or modify a face-down Zombie',()=>{
  const x=setup({zombie:false});const hidden=putMonster(x.duel,0,normalIds[2],false);
  const receipt=flip(x);assert.equal(receipt.targetUids.includes(hidden.uid),false);
  faceUp(x.duel,hidden.uid);assert.equal(stats(x,hidden.uid).atk,500);
 }],
 ['negated FLIP grants no initial buff or future schedule',()=>{
  const x=setup();const receipt=flip(x,'flip-negated',x.castle.uid,{effectNegated:true});
  assert.equal(receipt.status,'effect-negated');assert.equal(stats(x,x.zombie.uid).atk,500);
  const next=standby(x,0,3);assert.equal(next.castleBoosts.length,0);
 }],
 ['FLIP requires Castle face-up in a Monster Zone',()=>{
  const x=setup();faceDown(x.duel,x.castle.uid);
  assert.throws(()=>flip(x));
 }],
 ['rejects a non-Castle source for the FLIP event',()=>{
  const x=setup();assert.throws(()=>flip(x,'wrong-source',x.zombie.uid));
 }],
 ['FLIP receipt is idempotent for the same event and facts',()=>{
  const x=setup(),first=flip(x,'same-flip'),second=flip(x,'same-flip');
  assert.equal(first.targetUids.length,2);assert.equal(second.replayed,true);
  assert.equal(stats(x,x.zombie.uid).atk,700);
 }],
 ['FLIP event ID cannot be reused for another physical source',()=>{
  const x=setup(),secondCastle=putMonster(x.duel,1,normalIds[0],true);
  flip(x,'fixed-id');assert.throws(()=>flip(x,'fixed-id',secondCastle.uid));
 }],
 ['two Castle copies stack independent FLIP bonuses',()=>{
  const x=setup(),second=putMonster(x.duel,1,normalIds[0],true);
  flip(x,'castle-a',x.castle.uid);flip(x,'castle-b',second.uid);
  assert.equal(stats(x,x.zombie.uid).atk,900);
 }],
 ['already-resolved Castle FLIP bonus remains after Castle leaves',()=>{
  const x=setup();flip(x);moveToGrave(x.duel,x.castle.uid);
  assert.equal(stats(x,x.zombie.uid).atk,700);
 }],
 ['a target loses its old bonus after leaving and re-entering the field',()=>{
  const x=setup();flip(x);moveToGrave(x.duel,x.zombie.uid);returnToField(x.duel,x.zombie.uid,0);
  assert.equal(stats(x,x.zombie.uid).atk,500);
 }],
 ['a target keeps its bonus when control changes without changing its zone epoch',()=>{
  const x=setup();flip(x);changeControl(x.duel,x.zombie.uid,1);
  assert.equal(stats(x,x.zombie.uid).team,1);assert.equal(stats(x,x.zombie.uid).atk,700);
 }],
 ['Castle first Standby boost applies to current face-up Zombies',()=>{
  const x=setup();flip(x);const receipt=standby(x,0,3);
  assert.equal(receipt.castleBoosts[0].standbyCount,1);
  assert.equal(stats(x,x.zombie.uid).atk,900);
 }],
 ['Castle does not gain on the opposing team Standby',()=>{
  const x=setup();flip(x);const receipt=standby(x,1,2);
  assert.equal(receipt.castleBoosts.length,0);assert.equal(stats(x,x.zombie.uid).atk,700);
 }],
 ['Castle does not count the activation turn as a later Standby',()=>{
  const x=setup();flip(x);const receipt=standby(x,0,1);
  assert.equal(receipt.castleBoosts.length,0);
 }],
 ['Castle accumulates exactly four own Standby increments',()=>{
  const x=setup();flip(x);
  for(const turn of [3,5,7,9])standby(x,0,turn);
  assert.equal(stats(x,x.zombie.uid).atk,1500);
  const fifth=standby(x,0,11);assert.equal(fifth.castleBoosts.length,0);
 }],
 ['Castle schedule stops when its source leaves the field',()=>{
  const x=setup();flip(x);moveToGrave(x.duel,x.castle.uid);
  const receipt=standby(x,0,3);assert.equal(receipt.castleBoosts.length,0);
  assert.equal(stats(x,x.zombie.uid).atk,700);
 }],
 ['Castle schedule stops when its source turns face-down',()=>{
  const x=setup();flip(x);faceDown(x.duel,x.castle.uid);
  const receipt=standby(x,0,3);assert.equal(receipt.castleBoosts.length,0);
 }],
 ['Castle Standby schedule follows its current controller after control change',()=>{
  const x=setup();flip(x);changeControl(x.duel,x.castle.uid,1);
  const receipt=standby(x,1,2);assert.equal(receipt.castleBoosts.length,1);
  assert.equal(stats(x,x.zombie.uid).atk,900);
 }],
 ['negated Castle skips one Standby but remains scheduled',()=>{
  const x=setup();flip(x);
  const skipped=standby(x,0,3,'castle-negated',[x.castle.uid]);assert.equal(skipped.castleBoosts.length,0);
  const applied=standby(x,0,5);assert.equal(applied.castleBoosts[0].standbyCount,1);
 }],
 ['Castle Standby snapshots Zombies present at that Standby',()=>{
  const x=setup();flip(x);const later=putMonster(x.duel,1,normalIds[2],true);
  const receipt=standby(x,0,3);assert.ok(receipt.castleBoosts[0].targetUids.includes(later.uid));
  assert.equal(stats(x,later.uid).atk,700);
 }],
 ['a Zombie summoned after FLIP receives only later Standby increments',()=>{
  const x=setup({zombie:false});flip(x);const later=putMonster(x.duel,0,normalIds[2],true);
  standby(x,0,3);assert.equal(stats(x,later.uid).atk,700);
 }],
 ['Castle Standby receipt is idempotent',()=>{
  const x=setup();flip(x);const first=standby(x,0,3,'standby-idem');
  const replay=x.adapter.onStandbyPhase(x.session,'standby-idem',3,0,{phase:'standby'});
  assert.equal(first.castleBoosts.length,1);assert.equal(replay.replayed,true);
  assert.equal(stats(x,x.zombie.uid).atk,900);
 }],
 ['one team cannot process the same Standby window twice under different IDs',()=>{
  const x=setup();flip(x);standby(x,0,3,'first-window');
  assert.throws(()=>x.adapter.onStandbyPhase(x.session,'second-window',3,0,{phase:'standby'}));
 }],
 ['Standby requires an explicit trusted Standby phase marker',()=>{
  const x=setup();setActive(x.duel,0,3);
  assert.throws(()=>x.adapter.onStandbyPhase(x.session,'not-standby',3,0,{phase:'main'}));
 }],
 ['Standby must match the current team and turn',()=>{
  const x=setup();assert.throws(()=>x.adapter.onStandbyPhase(x.session,'wrong-team',3,1,{phase:'standby'}));
 }],
 ['Pumpking gains its static +100 while Castle is face-up on its team',()=>{
  const x=setup();assert.equal(stats(x,x.pumpking.uid).atk,1900);assert.equal(stats(x,x.pumpking.uid).def,2100);
 }],
 ['Pumpking recognizes Castle on the opposing team as on the field',()=>{
  const x=setup({pumpking:false});const p=putMonster(x.duel,1,normalIds[1],true);
  assert.equal(stats(x,p.uid).atk,1900);
 }],
 ['Pumpking static bonus disappears immediately when Castle leaves',()=>{
  const x=setup();moveToGrave(x.duel,x.castle.uid);
  assert.equal(stats(x,x.pumpking.uid).atk,1800);
 }],
 ['Pumpking static bonus requires Castle face-up',()=>{
  const x=setup();faceDown(x.duel,x.castle.uid);
  assert.equal(stats(x,x.pumpking.uid).atk,1800);
 }],
 ['Pumpking own effects can be suppressed by host negation',()=>{
  const x=setup();assert.equal(stats(x,x.pumpking.uid,{effectNegated:true}).atk,1800);
 }],
 ['Pumpking gains +100 on its first own Standby Phase',()=>{
  const x=setup();const receipt=standby(x,0,3);
  assert.equal(receipt.pumpkingBoosts[0].standbyCount,1);
  assert.equal(stats(x,x.pumpking.uid).atk,2000);
 }],
 ['Pumpking gains +100 on each of four own Standby Phases',()=>{
  const x=setup();for(const turn of [3,5,7,9])standby(x,0,turn);
  assert.equal(stats(x,x.pumpking.uid).atk,2300);
  const fifth=standby(x,0,11);assert.equal(fifth.pumpkingBoosts.length,0);
 }],
 ['Pumpking does not trigger on the opposing team Standby',()=>{
  const x=setup();const receipt=standby(x,1,2);
  assert.equal(receipt.pumpkingBoosts.length,0);assert.equal(stats(x,x.pumpking.uid).atk,1900);
 }],
 ['Pumpking does not trigger when Castle is absent',()=>{
  const x=setup({castle:false});const receipt=standby(x,0,3);
  assert.equal(receipt.pumpkingBoosts.length,0);assert.equal(stats(x,x.pumpking.uid).atk,1800);
 }],
 ['Pumpking accumulated gain resets when Castle leaves the field',()=>{
  const x=setup();standby(x,0,3);assert.equal(stats(x,x.pumpking.uid).atk,2000);
  moveToGrave(x.duel,x.castle.uid);x.adapter.synchronizeField(x.session);
  assert.equal(stats(x,x.pumpking.uid).atk,1800);
 }],
 ['Pumpking restarts its four-Standby sequence when Castle returns',()=>{
  const x=setup();standby(x,0,3);moveToGrave(x.duel,x.castle.uid);x.adapter.synchronizeField(x.session);
  returnToField(x.duel,x.castle.uid,0);standby(x,0,5);
  assert.equal(stats(x,x.pumpking.uid).atk,2000);
 }],
 ['Pumpking effect negation skips the current Standby trigger',()=>{
  const x=setup();const skipped=standby(x,0,3,'pumpking-negated',[x.pumpking.uid]);
  assert.equal(skipped.pumpkingBoosts.length,0);assert.equal(stats(x,x.pumpking.uid,{effectNegated:true}).atk,1800);
  const next=standby(x,0,5);assert.equal(next.pumpkingBoosts[0].standbyCount,1);
 }],
 ['Pumpking Standby trigger follows its current controller',()=>{
  const x=setup();changeControl(x.duel,x.pumpking.uid,1);
  const receipt=standby(x,1,2);assert.equal(receipt.pumpkingBoosts[0].team,1);
  assert.equal(stats(x,x.pumpking.uid).team,1);
 }],
 ['Pumpking state resets after the physical card leaves and returns',()=>{
  const x=setup();standby(x,0,3);moveToGrave(x.duel,x.pumpking.uid);returnToField(x.duel,x.pumpking.uid,0);
  standby(x,0,5);assert.equal(stats(x,x.pumpking.uid).atk,2000);
 }],
 ['Pumpking static and accumulated bonuses stop after the fourth Standby',()=>{
  const x=setup();for(const turn of [3,5,7,9])standby(x,0,turn);
  const before=stats(x,x.pumpking.uid).atk;standby(x,0,11);
  assert.equal(stats(x,x.pumpking.uid).atk,before);
 }],
 ['Pumpking stacks its own bonuses with Castle Zombie boosts',()=>{
  const x=setup();flip(x);standby(x,0,3);
  assert.equal(stats(x,x.pumpking.uid).atk,2400);
 }],
 ['effective stats include existing monster ATK/DEF boosts',()=>{
  const x=setup();flip(x);x.duel.core.players[0].monsters.find(m=>m.uid===x.zombie.uid).atkBoost=50;
  x.duel.core.players[0].monsters.find(m=>m.uid===x.zombie.uid).defBoost=25;
  assert.equal(stats(x,x.zombie.uid).atk,750);assert.equal(stats(x,x.zombie.uid).def,625);
 }],
 ['effective stats clamp negative ATK at zero',()=>{
  const x=setup();const m=x.duel.core.players[0].monsters.find(c=>c.uid===x.zombie.uid);m.atkBoost=-1000;
  assert.equal(stats(x,x.zombie.uid).atk,0);
 }],
 ['face-down monsters do not expose computed stats',()=>{
  const x=setup();faceDown(x.duel,x.zombie.uid);assert.equal(stats(x,x.zombie.uid),undefined);
 }],
 ['unknown base stats fail closed',()=>{
  const x=setup(),id=normalIds[4],unknown=putMonster(x.duel,1,id,true);
  const adapter=mod.createCastlePumpkingTagAdapter(cardId=>cardId===id?{kind:'monster',realCardId:id,race:'Zombie'}:lookup(cardId));
  const session=adapter.createSession(x.duel);
  assert.equal(adapter.effectiveStats(session,unknown.uid),undefined);
 }],
 ['field synchronization reports Pumpking reset exactly once',()=>{
  const x=setup();standby(x,0,3);moveToGrave(x.duel,x.castle.uid);
  const first=x.adapter.synchronizeField(x.session),second=x.adapter.synchronizeField(x.session);
  assert.deepEqual(first.resetPumpkingUids,[x.pumpking.uid]);assert.deepEqual(second.resetPumpkingUids,[]);
 }],
 ['Castle FLIP bonus does not make Castle itself a Zombie',()=>{
  const x=setup();flip(x);assert.equal(stats(x,x.castle.uid).atk,920);
 }],
 ['Castle schedule is invalidated by source zone epoch change',()=>{
  const x=setup();flip(x);moveToGrave(x.duel,x.castle.uid);returnToField(x.duel,x.castle.uid,0);
  const receipt=standby(x,0,3);assert.equal(receipt.castleBoosts.length,0);
 }],
 ['FLIP bonuses remain tied to the physical target epoch, not card ID',()=>{
  const x=setup();flip(x);const oldUid=x.zombie.uid;moveToGrave(x.duel,oldUid);
  const replacement=putMonster(x.duel,2,normalIds[2],true);
  assert.notEqual(replacement.uid,oldUid);assert.equal(stats(x,replacement.uid).atk,500);
 }],
 ['an event cannot be replayed with a changed negation fact',()=>{
  const x=setup();flip(x,'flip-facts');assert.throws(()=>flip(x,'flip-facts',x.castle.uid,{effectNegated:true}));
 }],
 ['invalid FLIP event IDs are rejected',()=>{
  const x=setup();assert.throws(()=>flip(x,''));
 }],
 ['invalid Standby event IDs are rejected',()=>{
  const x=setup();setActive(x.duel,0,3);
  assert.throws(()=>x.adapter.onStandbyPhase(x.session,'',3,0,{phase:'standby'}));
 }],
 ['invalid effect-negation option is rejected',()=>{
  const x=setup();assert.throws(()=>flip(x,'bad-negation',x.castle.uid,{effectNegated:'yes'}));
 }],
 ['duplicate negated UIDs in a Standby event are rejected',()=>{
  const x=setup();assert.throws(()=>standby(x,0,3,'bad-list',[x.castle.uid,x.castle.uid]));
 }],
 ['adapter calls conserve all physical UIDs and card IDs',()=>{
  const x=setup(),before=inventory(x.duel);flip(x);standby(x,0,3);
  assert.deepEqual(inventory(x.duel),before);
 }],
 ['adapter accepts a valid non-classic session only by rejecting it',()=>{
  const s=game({classic:false});
  assert.throws(()=>mod.createCastlePumpkingTagAdapter(lookup).createSession(s));
 }],
 ['a seventh card is preserved until the owner End Phase flow handles it',()=>{
  const x=setup(),p=x.duel.core.players[0];p.hand.push(p.deck.shift(),p.deck.shift());
  const before=p.hand.length;assert.equal(before,6);
  mod.assertCastlePumpkingTagRules(x.duel);assert.equal(p.hand.length,6);
 }],
 ['multiple Castle schedules stack on the same Standby Phase',()=>{
  const x=setup({pumpking:false}),second=putMonster(x.duel,2,normalIds[0],true);
  flip(x,'multi-a',x.castle.uid);flip(x,'multi-b',second.uid);
  const receipt=standby(x,0,3);assert.equal(receipt.castleBoosts.length,2);
  assert.equal(stats(x,x.zombie.uid).atk,1300);
 }],
 ['Pumpking trigger is not counted twice in one team turn',()=>{
  const x=setup();standby(x,0,3);
  assert.equal(x.session.pumpkingStates[x.pumpking.uid].standbyCount,1);
  assert.throws(()=>x.adapter.onStandbyPhase(x.session,'second-standby',3,0,{phase:'standby'}));
 }],
 ['a Castle Standby boost does not retroactively buff a Zombie that left before resolution',()=>{
  const x=setup();flip(x);moveToGrave(x.duel,x.zombie.uid);
  const receipt=standby(x,0,3);assert.equal(receipt.castleBoosts[0].targetUids.includes(x.zombie.uid),false);
 }],
 ['Pumpking static bonus is recalculated without changing its inventory record',()=>{
  const x=setup(),before=inventory(x.duel);stats(x,x.pumpking.uid);
  assert.deepEqual(inventory(x.duel),before);
 }],
 ['a Castle with no remaining Zombie targets still records its four-turn schedule',()=>{
  const x=setup({zombie:false,pumpking:false});flip(x);
  const receipt=standby(x,0,3);assert.equal(receipt.castleBoosts.length,1);
  assert.deepEqual(receipt.castleBoosts[0].targetUids,[]);
 }],
 ['Pumpking keeps accumulated gain while Castle remains face-up through another seat rotation',()=>{
  const x=setup();standby(x,0,3);standby(x,1,4);standby(x,0,5);
  assert.equal(stats(x,x.pumpking.uid).atk,2100);
 }],
 ['Castle effect uses the current controller team rather than the physical owner',()=>{
  const x=setup();flip(x);changeControl(x.duel,x.castle.uid,1);
  const receipt=standby(x,1,2);assert.equal(receipt.castleBoosts.length,1);
 }],
 ['Pumpking accumulated bonus is hidden while Castle is absent and restored only after a new trigger',()=>{
  const x=setup();standby(x,0,3);moveToGrave(x.duel,x.castle.uid);
  assert.equal(stats(x,x.pumpking.uid).atk,1800);returnToField(x.duel,x.castle.uid,0);
  assert.equal(stats(x,x.pumpking.uid).atk,1900);
 }],
 ['a face-down Pumpking does not trigger its Standby effect',()=>{
  const x=setup();faceDown(x.duel,x.pumpking.uid);const receipt=standby(x,0,3);
  assert.equal(receipt.pumpkingBoosts.length,0);
 }],
 ['Castle Standby effect ignores a Zombie that is face-down at the event',()=>{
  const x=setup();flip(x);faceDown(x.duel,x.zombie.uid);
  const receipt=standby(x,0,3);assert.equal(receipt.castleBoosts[0].targetUids.includes(x.zombie.uid),false);
 }],
 ['Pumpking bonus does not reset merely because Pumpking is temporarily face-down',()=>{
  const x=setup();standby(x,0,3);faceDown(x.duel,x.pumpking.uid);
  x.adapter.synchronizeField(x.session);faceUp(x.duel,x.pumpking.uid);
  assert.equal(stats(x,x.pumpking.uid).atk,2000);
 }],
 ['Castle FLIP event records the physical source team',()=>{
  const x=setup();const receipt=flip(x);assert.equal(receipt.sourceTeam,0);
 }],
 ['Castle Standby event is bound to a monotonically later global team turn',()=>{
  const x=setup();flip(x);setActive(x.duel,0,0);
  assert.throws(()=>x.adapter.onStandbyPhase(x.session,'invalid-turn',0,0,{phase:'standby'}));
 }],
 ['Pumpking bonus resets when the source is removed and its UID returns with a new epoch',()=>{
  const x=setup();standby(x,0,3);moveToGrave(x.duel,x.pumpking.uid);returnToField(x.duel,x.pumpking.uid,0);
  assert.equal(stats(x,x.pumpking.uid).atk,1900);
 }],
 ['the adapter does not modify LP, phase, hand, Deck or Extra Deck',()=>{
  const x=setup(),before={lp:x.duel.core.players.map(p=>p.lp),phase:x.duel.core.phase,
   hands:x.duel.core.players.map(p=>p.hand.length),decks:x.duel.core.players.map(p=>p.deck.length),
   extras:x.duel.core.players.map(p=>p.extra.length)};
  flip(x);standby(x,0,3);
  assert.deepEqual({lp:x.duel.core.players.map(p=>p.lp),phase:x.duel.core.phase,
   hands:x.duel.core.players.map(p=>p.hand.length),decks:x.duel.core.players.map(p=>p.deck.length),
   extras:x.duel.core.players.map(p=>p.extra.length)},before);
 }]
 ['FLIP replay remains idempotent after Castle leaves the field',()=>{
  const x=setup();flip(x,'flip-replay-after-leave');moveToGrave(x.duel,x.castle.uid);
  const replay=flip(x,'flip-replay-after-leave');assert.equal(replay.replayed,true);
 }],
 ['Standby replay remains idempotent after the active team and turn advance',()=>{
  const x=setup();standby(x,0,3,'standby-replay-after-turn');standby(x,1,4,'other-team-turn');
  const replay=x.adapter.onStandbyPhase(x.session,'standby-replay-after-turn',3,0,{phase:'standby'});
  assert.equal(replay.replayed,true);
 }],
 ['field synchronization permanently stops a Castle schedule when it turns face-down',()=>{
  const x=setup();flip(x);faceDown(x.duel,x.castle.uid);x.adapter.synchronizeField(x.session);
  faceUp(x.duel,x.castle.uid);const receipt=standby(x,0,3);
  assert.equal(receipt.castleBoosts.length,0);
 }]
];\nfor(const [name,run] of scenarios)test(name,run);
