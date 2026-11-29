const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createTagDuel,tagInventory,assertTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {rulesFor}=require('../dist/rulesProfile');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {
 createTributeTargetDestructionAdapter,assertTributeTargetDestructionRules
}=require('../dist/tributeTargetDestructionTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',1000).filter(id=>engineCard(id)?.monsterType==='normal').slice(0,8),trapIds=unique('trap',6),baseSpellIds=unique('spell',6);
const fieldSpellId=enabledCardIds.find(id=>engineCard(id)?.field);
const spellIds=fieldSpellId&&baseSpellIds.includes(fieldSpellId)
 ?baseSpellIds
 :fieldSpellId?[...baseSpellIds.slice(0,5),fieldSpellId]:baseSpellIds;
assert.equal(monsterIds.length,8);assert.ok(fieldSpellId);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixtures={exiled:monsterIds[0],zaborg:monsterIds[1],mobius:monsterIds[7]};
const effectById=new Map([[fixtures.exiled,'exiledForce'],[fixtures.zaborg,'zaborg'],[fixtures.mobius,'mobius']]);
function lookup(id){const effect=effectById.get(id);return effect?{kind:'monster',effect}:undefined;}
const adapter=createTributeTargetDestructionAdapter(lookup);
let scenarioCount=0,completed=0,inventoryChecks=0;
function scenario(name,fn){
 scenarioCount++;
 test(name,()=>{fn();completed++;});
}
function setup(seed='m721-tribute-target',first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck]}));
 const duel=createTagDuel(players,{classic:true,first,seed});
 return {session:adapter.createSession(duel),adapter};
}
function makeDuel(mainCount,extraCount){
 const normalPool=unique('monster',1000).filter(id=>engineCard(id)?.monsterType==='normal');
 const main=[...normalPool.slice(0,mainCount-12),...spellIds,...trapIds];
 const extra=enabledCardIds.filter(id=>engineCard(id)?.fusion).slice(0,extraCount);
 assert.equal(main.length,mainCount);assert.equal(extra.length,extraCount);
 const players=[0,1,2,3].map(i=>({id:'d'+i,name:'Deck'+i,cards:[...main],extra:[...extra]}));
 return createTagDuel(players,{classic:true,seed:'m721-deck-'+mainCount+'-'+extraCount});
}
function holder(session,seat){
 return session.duel.active[seat%2]===seat
  ?session.duel.core.players[seat%2]
  :session.duel.reserves[seat];
}
function take(session,seat,id){
 const source=holder(session,seat);
 for(const zone of ['hand','deck','extra']){
  const list=source[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+id+' seat '+seat);
}
function deploy(session,team,id,seat=team,options={}){
 const card=take(session,seat,id),turn=session.duel.core.turn;
 const monster={
  ...card,position:options.position??'atk',faceUp:options.faceUp??true,
  entered:turn-1,changed:turn-1,attacked:0,atkBoost:0,defBoost:0,
  owner:options.ownerTeam??(seat%2)
 };
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);
 return monster;
}
function setBackrow(session,team,id,seat=team,faceUp=false){
 const card=take(session,seat,id),placed={...card,setTurn:session.duel.core.turn,faceUp};
 session.duel.core.players[team].backrow.push(placed);synchronizeCardLifetimes(session.duel.core);return placed;
}
function setField(session,team,id,seat=team,faceUp=false){
 const card=take(session,seat,id),placed={...card,setTurn:session.duel.core.turn,faceUp};
 session.duel.core.players[team].field=placed;synchronizeCardLifetimes(session.duel.core);return placed;
}
function setMainPhase(session,actorSeat=session.duel.active[0]){
 const core=session.duel.core;
 core.current=0;core.priority=0;core.phase='main';core.pending={kind:'none'};
 core.chain=[];core.choice=undefined;core.turnEnding=false;core.damageStep=false;
 assertTagDuel(session.duel);
 return actorSeat;
}
function beginTributeSummon(session,source,actorSeat=session.duel.active[0],eventId='zaborg-tribute-1'){
 const core=session.duel.core,team=0;
 source.faceUp=true;source.position='atk';source.changed=core.turn;source.lastSummonedTurn=core.turn;
 core.current=team;core.priority=team;core.phase='response';core.resume='main';core.passes=0;
 core.pending={kind:'summon',actor:team,card:source.uid,id:source.id,triggersQueued:true};
 const sourceBinding=bindTarget(core,source.uid);
 assert.ok(sourceBinding);
 assertTagDuel(session.duel);
 return {eventId,sequence:1,turn:core.turn,actorSeat,sourceUid:source.uid,sourceBinding,phaseType:'tribute-summon',summonType:'tribute'};
}
function clearSummonWindow(session){
 const core=session.duel.core;
 core.pending={kind:'none'};core.phase='main';core.priority=core.current;
 core.chain=[];core.choice=undefined;core.passes=0;
 assertTagDuel(session.duel);
}
function moveMonsterToGrave(session,team,uid){
 const player=session.duel.core.players[team],index=player.monsters.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);
 const [card]=player.monsters.splice(index,1);player.grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(session.duel.core);return card;
}
function reenterMonster(session,team,uid){
 const card=moveMonsterToGrave(session,team,uid),player=session.duel.core.players[team],turn=session.duel.core.turn;
 player.grave=player.grave.filter(item=>item.uid!==uid);
 player.monsters.push({...card,position:'atk',faceUp:true,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0});
 synchronizeCardLifetimes(session.duel.core);
}
function moveBackrowToGrave(session,team,uid){
 const player=session.duel.core.players[team],index=player.backrow.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);
 const [card]=player.backrow.splice(index,1),ownerSeat=Number(/^m([0-3]):/.exec(card.uid)?.[1]);
 assert.ok(Number.isInteger(ownerSeat));session.duel.core.players[ownerSeat%2].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(session.duel.core);return card;
}
function reenterBackrow(session,team,uid){
 const card=moveBackrowToGrave(session,team,uid),ownerSeat=Number(/^m([0-3]):/.exec(uid)?.[1]);
 session.duel.core.players[ownerSeat%2].grave=session.duel.core.players[ownerSeat%2].grave.filter(item=>item.uid!==uid);
 session.duel.core.players[team].backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 synchronizeCardLifetimes(session.duel.core);
}
function inventory(duel){
 return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));
}
function hands(session){
 const result=[];
 for(const player of session.duel.core.players)for(const card of player.hand)result.push(card.uid);
 for(const held of Object.values(session.duel.reserves))for(const card of held.hand)result.push(card.uid);
 return result.sort();
}
function assertConserved(before,beforeHands,session){
 assert.deepEqual([...inventory(session.duel).entries()].sort(),[...before.entries()].sort());
 assert.deepEqual(hands(session),beforeHands);
 inventoryChecks++;
}
function exiledScenario(options={}){
 const {session}=setup(options.seed??'m721-exiled');
 const source=deploy(session,0,fixtures.exiled,options.sourceSeat??0,{ownerTeam:options.sourceOwnerTeam,faceUp:options.sourceFaceUp??true});
 const target=deploy(session,options.targetTeam??1,monsterIds[2],options.targetSeat??3,{ownerTeam:options.targetOwnerTeam,faceUp:options.targetFaceUp??true});
 const actor=setMainPhase(session,options.actorSeat??session.duel.active[0]);
 return {session,source,target,actor};
}
function zaborgScenario(options={}){
 const {session}=setup(options.seed??'m721-zaborg',options.first??0);
 const source=deploy(session,0,fixtures.zaborg,options.sourceSeat??session.duel.active[0],{ownerTeam:options.sourceOwnerTeam,faceUp:true});
 const target=deploy(session,options.targetTeam??1,monsterIds[2],options.targetSeat??3,{ownerTeam:options.targetOwnerTeam,faceUp:options.targetFaceUp??true});
 const actor=session.duel.active[0],event=beginTributeSummon(session,source,actor,options.eventId??'zaborg-tribute-1');
 return {session,source,target,actor,event};
}
function mobiusScenario(options={}){
 const {session}=setup(options.seed??'m721-mobius',options.first??0);
 const source=deploy(session,0,fixtures.mobius,options.sourceSeat??session.duel.active[0],{ownerTeam:options.sourceOwnerTeam,faceUp:true});
 const backrow1=setBackrow(session,0,trapIds[0],options.backrow1Seat??1,false);
 const backrow2=setBackrow(session,1,trapIds[1],options.backrow2Seat??3,false);
 const field=setField(session,0,fieldSpellId,options.fieldSeat??2,false);
 const actor=session.duel.active[0],event=beginTributeSummon(session,source,actor,options.eventId??'mobius-tribute-1');
 return {session,source,backrow1,backrow2,field,actor,event};
}

scenario('baseline: Deck 20–30, mão 6 apenas na End Phase, zonas 3+3, Field Zone separada e Extra 5',()=>{
 const {session}=setup();
 assertTributeTargetDestructionRules(session.duel);assertTagDuel(session.duel);
 const rules=rulesFor(session.duel.core);
 assert.equal(rules.mainDeckMin,20);assert.equal(rules.mainDeckMax,30);
 assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');
 assert.equal(rules.monsterZones,3);assert.equal(rules.spellTrapZones,3);assert.equal(rules.extraDeckMax,5);
});

scenario('Deck principal com 30 cartas e Extra Deck com 5 são aceitos',()=>{
 const duel=makeDuel(30,5),session=adapter.createSession(duel);
 assertTributeTargetDestructionRules(session.duel);
 for(const seat of [0,1,2,3]){
  const held=seat<2?session.duel.core.players[seat]:session.duel.reserves[seat];
  assert.equal(held.extra.length,5);
 }
});
scenario('Deck principal com 31 cartas é rejeitado',()=>{
 assert.throws(()=>makeDuel(31,0));
});
scenario('Extra Deck com 6 cartas é rejeitado',()=>{
 assert.throws(()=>makeDuel(20,6));
});
scenario('Exiled Force paga o Tributo próprio como custo e oferece alvos dos dois campos',()=>{
 const {session,source,target,actor}=exiledScenario(),before=inventory(session.duel),beforeHands=hands(session);
 const plan=adapter.prepareExiledForce(session,actor,source.uid,'exiled-cost-1');
 assert.equal(plan.costPaid,true);assert.equal(plan.sourceOwnerSeat,0);assert.equal(plan.targetOptions.some(x=>x.uid===source.uid),false);
 assert.ok(plan.targetOptions.some(x=>x.uid===target.uid));
 assert.equal(session.duel.core.players[0].monsters.some(x=>x.uid===source.uid),false);
 assert.ok(session.duel.core.players[0].grave.some(x=>x.uid===source.uid));
 assertConserved(before,beforeHands,{...session,duel:session.duel});
});

scenario('Exiled Force pode escolher um monstro da própria equipe',()=>{
 const {session,source}=exiledScenario({targetTeam:0,targetSeat:2});
 const plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-own-team');
 assert.ok(plan.targetOptions.some(x=>x.team===0&&x.uid!==source.uid));
});

scenario('Exiled Force pode escolher um monstro face-down',()=>{
 const {session,source,target}=exiledScenario({targetFaceUp:false});
 const plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-facedown');
 assert.ok(plan.targetOptions.some(x=>x.uid===target.uid));
 const result=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid);
 assert.equal(result.status,'destroyed');
});

scenario('a negação da ativação não devolve o Tributo pago por Exiled Force',()=>{
 const {session,source,target}=exiledScenario(),plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-negated');
 const result=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid,true);
 assert.equal(result.status,'activation-negated');assert.equal(result.costPaid,true);
 assert.ok(session.duel.core.players[0].grave.some(x=>x.uid===source.uid));
 assert.ok(session.duel.core.players[1].monsters.some(x=>x.uid===target.uid));
});

scenario('Exiled Force controlado pela equipe adversária retorna ao Cemitério da equipe proprietária',()=>{
 const {session,source,target}=exiledScenario({sourceSeat:1,sourceOwnerTeam:1});
 const moved=session.duel.core.players[0].monsters.find(x=>x.uid===source.uid);
 assert.ok(moved);
 const plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-stolen');
 assert.equal(plan.sourceOwnerSeat,1);
 assert.ok(session.duel.core.players[1].grave.some(x=>x.uid===source.uid));
 assert.equal(session.duel.core.players[0].grave.some(x=>x.uid===source.uid),false);
});

scenario('um alvo que deixa o campo antes da resolução não é substituído',()=>{
 const {session,source,target}=exiledScenario(),plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-no-retarget');
 moveMonsterToGrave(session,1,target.uid);
 const other=deploy(session,1,monsterIds[3],3);
 const result=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid);
 assert.equal(result.status,'target-lost');assert.ok(session.duel.core.players[1].monsters.some(x=>x.uid===other.uid));
});

scenario('um alvo que sai e retorna com o mesmo UID fica obsoleto por epoch',()=>{
 const {session,source,target}=exiledScenario(),plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-epoch');
 reenterMonster(session,1,target.uid);
 const result=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid);
 assert.equal(result.status,'target-lost');
});

scenario('uma fonte Exiled Force negada não paga o custo',()=>{
 const {session,source}=exiledScenario();
 const negatedAdapter=createTributeTargetDestructionAdapter(lookup,(_duel,uid)=>uid===source.uid);
 assert.throws(()=>negatedAdapter.prepareExiledForce(session,0,source.uid,'exiled-negated-source'),/negado/);
 assert.ok(session.duel.core.players[0].monsters.some(x=>x.uid===source.uid));
 assert.equal(session.duel.core.players[0].grave.some(x=>x.uid===source.uid),false);
});

scenario('uma fonte Exiled Force face-down não pode ativar',()=>{
 const {session,source}=exiledScenario({sourceFaceUp:false});
 assert.throws(()=>adapter.prepareExiledForce(session,0,source.uid,'exiled-face-down'),/face-up/);
});

scenario('um participante que não está ativo não pode ativar Exiled Force',()=>{
 const {session,source}=exiledScenario();
 assert.throws(()=>adapter.prepareExiledForce(session,2,source.uid,'exiled-wrong-seat'),/Main Phase/);
});

scenario('sem outro monstro no campo, Exiled Force não paga o custo',()=>{
 const {session,source,target}=exiledScenario();
 moveMonsterToGrave(session,1,target.uid);
 assert.throws(()=>adapter.prepareExiledForce(session,0,source.uid,'exiled-no-target'),/sem outro monstro/);
 assert.ok(session.duel.core.players[0].monsters.some(x=>x.uid===source.uid));
});

scenario('uma ativação Exiled Force duplicada é rejeitada',()=>{
 const {session,source}=exiledScenario();
 adapter.prepareExiledForce(session,0,source.uid,'exiled-duplicate');
 assert.throws(()=>adapter.prepareExiledForce(session,0,source.uid,'exiled-duplicate'),/inválida ou duplicada/);
});

scenario('a resolução repetida devolve recibo duplicado sem destruir duas vezes',()=>{
 const {session,source,target}=exiledScenario(),plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-replay');
 const first=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid);
 const second=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid);
 assert.equal(first.status,'destroyed');assert.equal(second.status,'duplicate');
 assert.equal(second.originalStatus,'destroyed');assert.equal(second.replayed,true);
});

scenario('o Tributo de Exiled Force preserva mão acima de seis até a End Phase',()=>{
 const {session,source,target}=exiledScenario();
 const held=session.duel.core.players[0];
 while(held.hand.length<7){const card=held.deck.shift();assert.ok(card);held.hand.push(card);synchronizeCardLifetimes(session.duel.core);}
 const plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-hand-limit');
 assert.equal(session.duel.core.players[0].hand.length,7);
 assert.equal(adapter.resolveTargetedDestruction(session,plan.activationId,target.uid).status,'destroyed');
 assert.equal(session.duel.core.players[0].hand.length,7);
});

scenario('Zaborg só aceita o evento vinculado de Tribute Summon',()=>{
 const {session,source,target,event}=zaborgScenario();
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-tribute-valid');
 assert.equal(plan.effect,'zaborg');assert.equal(plan.costPaid,false);
 assert.ok(plan.targetOptions.some(x=>x.uid===target.uid));
});

scenario('Zaborg rejeita Normal Summon e Special Summon',()=>{
 for(const summonType of ['normal','special']){
  const {session,source,event}=zaborgScenario({eventId:'zaborg-'+summonType});
  const invalid={...event,summonType};
  assert.throws(()=>adapter.prepareZaborgTributeSummon(session,invalid,'zaborg-invalid-'+summonType),/Tribute Summon/);
 }
});

scenario('Zaborg destrói o alvo e preserva a identidade no Cemitério do proprietário',()=>{
 const {session,source,target,event}=zaborgScenario({targetSeat:3,targetOwnerTeam:1});
 const before=inventory(session.duel),beforeHands=hands(session);
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-destroy');
 clearSummonWindow(session);
 const result=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid);
 assert.equal(result.status,'destroyed');assert.equal(result.targetOwnerSeat,3);
 assert.ok(session.duel.core.players[1].grave.some(x=>x.uid===target.uid&&x.id===target.id));
 assertConserved(before,beforeHands,session);
});

scenario('Zaborg pode destruir um monstro face-down',()=>{
 const {session,source,target,event}=zaborgScenario({targetFaceUp:false});
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-facedown');
 clearSummonWindow(session);
 assert.equal(adapter.resolveTargetedDestruction(session,plan.activationId,target.uid).status,'destroyed');
});

scenario('Zaborg pode escolher a si próprio como alvo',()=>{
 const {session,source,event}=zaborgScenario();
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-self-target');
 assert.ok(plan.targetOptions.some(x=>x.uid===source.uid));
 clearSummonWindow(session);
 assert.equal(adapter.resolveTargetedDestruction(session,plan.activationId,source.uid).status,'destroyed');
});

scenario('Zaborg continua resolvendo depois que a fonte deixa o campo',()=>{
 const {session,source,target,event}=zaborgScenario();
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-source-leaves');
 clearSummonWindow(session);
 moveMonsterToGrave(session,0,source.uid);
 const result=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid);
 assert.equal(result.status,'destroyed');
});

scenario('a negação da ativação de Zaborg preserva o alvo',()=>{
 const {session,source,target,event}=zaborgScenario();
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-negated');
 clearSummonWindow(session);
 const result=adapter.resolveTargetedDestruction(session,plan.activationId,target.uid,true);
 assert.equal(result.status,'activation-negated');
 assert.ok(session.duel.core.players[1].monsters.some(x=>x.uid===target.uid));
});

scenario('Zaborg não pode ativar se o efeito do monstro está negado',()=>{
 const {session,source,event}=zaborgScenario();
 const negatedAdapter=createTributeTargetDestructionAdapter(lookup,(_duel,uid)=>uid===source.uid);
 assert.throws(()=>negatedAdapter.prepareZaborgTributeSummon(session,event,'zaborg-negated-source'),/negado/);
});

scenario('o alvo de Zaborg que deixa o campo não é substituído',()=>{
 const {session,source,target,event}=zaborgScenario();
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-no-retarget');
 clearSummonWindow(session);
 moveMonsterToGrave(session,1,target.uid);
 const other=deploy(session,1,monsterIds[3],3);
 assert.equal(adapter.resolveTargetedDestruction(session,plan.activationId,target.uid).status,'target-lost');
 assert.ok(session.duel.core.players[1].monsters.some(x=>x.uid===other.uid));
});

scenario('um alvo de Zaborg que sai e retorna com o mesmo UID fica obsoleto',()=>{
 const {session,source,target,event}=zaborgScenario();
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-target-epoch');
 clearSummonWindow(session);
 reenterMonster(session,1,target.uid);
 assert.equal(adapter.resolveTargetedDestruction(session,plan.activationId,target.uid).status,'target-lost');
});

scenario('o evento de Zaborg não pode ser reutilizado com outro ID de ativação',()=>{
 const {session,source,event}=zaborgScenario();
 adapter.prepareZaborgTributeSummon(session,event,'zaborg-event-first');
 assert.throws(()=>adapter.prepareZaborgTributeSummon(session,event,'zaborg-event-second'),/duplicado/);
});

scenario('o assento 2 pode ativar Zaborg após rotação física do TagDuel',()=>{
 const {session,source,target}=zaborgScenario({first:2,sourceSeat:2,eventId:'zaborg-rotated'});
 const event=beginTributeSummon(session,source,2,'zaborg-rotated');
 const plan=adapter.prepareZaborgTributeSummon(session,event,'zaborg-rotated-activation');
 assert.equal(plan.actorSeat,2);assert.equal(plan.sourceOwnerSeat,2);
});

scenario('a Field Zone é separada das três Spell/Trap Zones',()=>{
 const {session,source,target}=exiledScenario();
 const field=take(session,1,fieldSpellId);
 session.duel.core.players[1].field={...field,setTurn:session.duel.core.turn,faceUp:false};
 for(const id of trapIds.slice(0,3)){
  const trap=take(session,1,id);
  session.duel.core.players[1].backrow.push({...trap,setTurn:session.duel.core.turn,faceUp:false});
 }
 assertTributeTargetDestructionRules(session.duel);
});

scenario('quatro monstros em uma equipe excedem as três Monster Zones',()=>{
 const {session}=setup('m721-four-monsters');
 for(let i=0;i<4;i++)deploy(session,0,monsterIds[i],0);
 assert.throws(()=>adapter.createSession(session.duel),/limite de zonas/);
});

scenario('quatro cartas na Backrow excedem as três Spell/Trap Zones',()=>{
 const {session}=setup('m721-four-backrow');
 for(let i=0;i<4;i++){
  const card=take(session,1,trapIds[i]);
  session.duel.core.players[1].backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 assert.throws(()=>adapter.createSession(session.duel),/limite de zonas/);
});

scenario('a sessão restaurada por JSON preserva a ativação e seu recibo idempotente',()=>{
 const {session,source,target}=exiledScenario();
 const plan=adapter.prepareExiledForce(session,0,source.uid,'exiled-json-restore');
 const restored=JSON.parse(JSON.stringify(session));
 const result=adapter.resolveTargetedDestruction(restored,plan.activationId,target.uid);
 assert.equal(result.status,'destroyed');
 const replay=adapter.resolveTargetedDestruction(restored,plan.activationId,target.uid);
 assert.equal(replay.status,'duplicate');
});


scenario('Mobius seleciona até duas Spell/Trap de ambas as equipes e da Field Zone',()=>{
 const {session,source,backrow1,backrow2,field,event}=mobiusScenario();
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-two',[backrow1.uid,field.uid]);
 assert.equal(plan.effect,'mobius');assert.deepEqual(plan.selectedTargets,[backrow1.uid,field.uid]);
 assert.ok(plan.targetOptions.some(x=>x.uid===backrow2.uid&&x.zone==='backrow'));
 assert.ok(plan.targetOptions.some(x=>x.uid===field.uid&&x.zone==='field'));
});
scenario('Mobius destrói dois alvos e envia cada carta ao Cemitério da equipe proprietária',()=>{
 const {session,source,backrow1,field,event}=mobiusScenario(),before=inventory(session.duel),beforeHands=hands(session);
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-destroy-two',[backrow1.uid,field.uid]);
 clearSummonWindow(session);
 const result=adapter.resolveMobius(session,plan.activationId);
 assert.equal(result.status,'destroyed');assert.equal(result.destroyedUids.length,2);
 assert.ok(session.duel.core.players[1].grave.some(x=>x.uid===backrow1.uid));
 assert.ok(session.duel.core.players[0].grave.some(x=>x.uid===field.uid));
 assertConserved(before,beforeHands,session);
});
scenario('Mobius pode selecionar uma única Armadilha baixada',()=>{
 const {session,source,backrow1,event}=mobiusScenario();
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-one',[backrow1.uid]);
 clearSummonWindow(session);
 assert.equal(adapter.resolveMobius(session,plan.activationId).status,'destroyed');
 assert.ok(session.duel.core.players[1].grave.some(x=>x.uid===backrow1.uid));
});
scenario('Mobius rejeita zero, três alvos e monstros como alvo',()=>{
 const {session,source,backrow1,backrow2,field,event}=mobiusScenario();
 const monster=deploy(session,1,monsterIds[3],3);
 assert.throws(()=>adapter.prepareMobiusTributeSummon(session,event,'mobius-zero',[]),/seleção de alvos inválida/);
 assert.throws(()=>adapter.prepareMobiusTributeSummon(session,event,'mobius-three',[backrow1.uid,backrow2.uid,field.uid]),/seleção de alvos inválida/);
 assert.throws(()=>adapter.prepareMobiusTributeSummon(session,event,'mobius-monster',[monster.uid]),/Spell\/Trap/);
});
scenario('Mobius resolve um alvo sobrevivente quando o outro sai do campo',()=>{
 const {session,source,backrow1,backrow2,event}=mobiusScenario();
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-partial',[backrow1.uid,backrow2.uid]);
 clearSummonWindow(session);moveBackrowToGrave(session,0,backrow1.uid);
 const result=adapter.resolveMobius(session,plan.activationId);
 assert.equal(result.status,'partial');assert.deepEqual(result.lostUids,[backrow1.uid]);
 assert.deepEqual(result.destroyedUids,[backrow2.uid]);
});
scenario('Mobius não redireciona um alvo que sai e retorna com o mesmo UID',()=>{
 const {session,source,backrow1,event}=mobiusScenario();
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-epoch',[backrow1.uid]);
 clearSummonWindow(session);reenterBackrow(session,0,backrow1.uid);
 assert.equal(adapter.resolveMobius(session,plan.activationId).status,'target-lost');
 assert.ok(session.duel.core.players[0].backrow.some(x=>x.uid===backrow1.uid));
});
scenario('Mobius preserva a propriedade física de uma Backrow controlada pela equipe adversária',()=>{
 const {session,source,backrow1,event}=mobiusScenario();
 assert.equal(backrow1.uid.slice(0,3),'m1:');
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-stolen',[backrow1.uid]);
 clearSummonWindow(session);
 adapter.resolveMobius(session,plan.activationId);
 assert.ok(session.duel.core.players[1].grave.some(x=>x.uid===backrow1.uid));
 assert.equal(session.duel.core.players[0].grave.some(x=>x.uid===backrow1.uid),false);
});
scenario('Mobius continua resolvendo depois que a fonte deixa o campo',()=>{
 const {session,source,backrow2,event}=mobiusScenario();
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-source-leaves',[backrow2.uid]);
 clearSummonWindow(session);moveMonsterToGrave(session,0,source.uid);
 assert.equal(adapter.resolveMobius(session,plan.activationId).status,'destroyed');
});
scenario('a negação da ativação de Mobius preserva todos os alvos',()=>{
 const {session,source,backrow1,field,event}=mobiusScenario();
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-negated',[backrow1.uid,field.uid]);
 clearSummonWindow(session);
 const result=adapter.resolveMobius(session,plan.activationId,true);
 assert.equal(result.status,'activation-negated');
 assert.ok(session.duel.core.players[0].backrow.some(x=>x.uid===backrow1.uid));
 assert.equal(session.duel.core.players[0].field.uid,field.uid);
});
scenario('Mobius exige um evento de Tribute Summon e não aceita Normal Summon',()=>{
 const {session,source,backrow1,event}=mobiusScenario();
 assert.throws(()=>adapter.prepareMobiusTributeSummon(session,{...event,summonType:'normal'},'mobius-normal',[backrow1.uid]),/Tribute Summon/);
});
scenario('Mobius não ativa quando o efeito da fonte está negado',()=>{
 const {session,source,backrow1,event}=mobiusScenario();
 const negatedAdapter=createTributeTargetDestructionAdapter(lookup,(_duel,uid)=>uid===source.uid);
 assert.throws(()=>negatedAdapter.prepareMobiusTributeSummon(session,event,'mobius-negated-source',[backrow1.uid]),/negado/);
});
scenario('o evento de Mobius não pode ser reutilizado com outro ID de ativação',()=>{
 const {session,source,backrow1,event}=mobiusScenario();
 adapter.prepareMobiusTributeSummon(session,event,'mobius-event-first',[backrow1.uid]);
 assert.throws(()=>adapter.prepareMobiusTributeSummon(session,event,'mobius-event-second',[backrow1.uid]),/duplicado/);
});
scenario('um alvo de Mobius que muda de equipe fica inválido sem retarget',()=>{
 const {session,source,backrow1,event}=mobiusScenario();
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-team-change',[backrow1.uid]);
 clearSummonWindow(session);
 const teamBackrow=session.duel.core.players[0].backrow,index=teamBackrow.findIndex(card=>card.uid===backrow1.uid);
 const [card]=teamBackrow.splice(index,1);
 session.duel.core.players[1].backrow.push(card);
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(adapter.resolveMobius(session,plan.activationId).status,'target-lost');
});
scenario('Mobius mantém sessão e recibos idempotentes após serialização JSON',()=>{
 const {session,source,backrow1,event}=mobiusScenario();
 const plan=adapter.prepareMobiusTributeSummon(session,event,'mobius-json',[backrow1.uid]);
 clearSummonWindow(session);
 const restored=JSON.parse(JSON.stringify(session));
 assert.equal(adapter.resolveMobius(restored,plan.activationId).status,'destroyed');
 assert.equal(adapter.resolveMobius(restored,plan.activationId).status,'duplicate');
});

after(()=>{
 const root=path.resolve(__dirname,'..');
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9/manifest.json'),'utf8'));
 const revision=manifest.revisions.find(item=>item.id===manifest.current);
 if(!revision)throw new Error('Revisão atual do catálogo ausente.');
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9',revision.file),'utf8'));
 const ids=new Set(catalog.cards.map(card=>card.id));
 const evidence={
  mission:'M721',passed:completed===scenarioCount,scenarioCount,completed,
  verifiedCards:completed===scenarioCount?3:0,
  cardIds:['74131780','51945556','04929256'],
  certifiedCardsBefore:catalog.cards.length,certifiedCardsAfter:catalog.cards.length,
  newCertifications:0,inventoryGrants:0,catalogRevision:manifest.current,
  integratedIntoCentralResolver:false,discordLiveValidated:false,productionChanged:false,
  inventoryConservedChecks:inventoryChecks,
  cardsAbsentFromEngineCatalog:['74131780','51945556','04929256'].every(id=>!ids.has(id))
 };
 fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
 fs.writeFileSync(path.join(root,'artifacts','m721-tribute-target-destruction-results.json'),JSON.stringify(evidence,null,2)+'\n');
});
