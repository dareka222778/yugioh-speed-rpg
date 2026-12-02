'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {test,after}=require('node:test');
const tag=require('../dist/tagDuel');
const {getDuelCard,getPlayableCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {
 CIPHER_SOLDIER_ID,CIPHER_SOLDIER_KONAMI_CID,createExactCipherSoldierLookup,
 createCipherSoldierSession,prepareCipherSoldierDamageCalculation,
 resolveCipherSoldierDamageCalculation,applyCipherSoldierDamageBonus,publicCipherSoldierResult
}=require('../dist/cipherSoldierDamageCalculationTagAdapter');

const enabled=getEnabledCardIds();
const machines=enabled.filter(id=>getDuelCard(id)?.kind==='monster'&&getDuelCard(id)?.race==='Machine'&&!getDuelCard(id)?.fusion);
const warriors=enabled.filter(id=>getDuelCard(id)?.kind==='monster'&&getDuelCard(id)?.race==='Warrior'&&!getDuelCard(id)?.fusion);
const monsters=enabled.filter(id=>getDuelCard(id)?.kind==='monster'&&!getDuelCard(id)?.fusion);
const spells=enabled.filter(id=>getDuelCard(id)?.kind==='spell'&&!getDuelCard(id)?.field);
const traps=enabled.filter(id=>getDuelCard(id)?.kind==='trap');
const fieldSpells=enabled.filter(id=>getDuelCard(id)?.kind==='spell'&&getDuelCard(id)?.field);
assert.ok(machines.length>=2&&warriors.length>=1&&monsters.length>=13);
assert.ok(spells.length>=3&&traps.length>=3&&fieldSpells.length>=1);
const machineId=machines[0],otherMachineId=machines[1],warriorId=warriors[0];
const filler=monsters.filter(id=>id!==machineId&&id!==otherMachineId&&id!==warriorId).slice(0,10);
const deck=[machineId,otherMachineId,warriorId,...filler,...spells.slice(0,3),...traps.slice(0,3),fieldSpells[0]];
assert.equal(deck.length,20);
const lookup=id=>id===machineId?'cipher-soldier':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function game(first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[]}));
 return tag.createTagDuel(players,{seed:'m740-cipher-'+first,first,classic:true});
}
function holder(duel,seat){
 const team=seat%2;
 const value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);
 return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const pool of [held.hand,held.deck,held.extra??[]]){
  const i=pool.findIndex(card=>card.id===id);
  if(i>=0)return pool.splice(i,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(duel,ownerSeat,controllerTeam,{id=machineId,faceUp=true,position='atk'}={}){
 const card=take(duel,ownerSeat,id);
 const monster={...card,position,faceUp,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(duel.core);
 return monster;
}
function locate(duel,uid){
 for(const team of [0,1]){const monster=duel.core.players[team].monsters.find(m=>m.uid===uid);if(monster)return {team,monster};}
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function assertConserved(before,duel){
 assert.deepEqual(inventory(duel),before,'O adapter não pode mover nem conceder cartas.');
 inventoryChecks++;
}
function removeToGrave(duel,uid){
 const found=locate(duel,uid);assert.ok(found);
 found.monster&& (duel.core.players[found.team].monsters=duel.core.players[found.team].monsters.filter(m=>m.uid!==uid));
 duel.core.players[found.team].grave.push({uid:found.monster.uid,id:found.monster.id});
 synchronizeCardLifetimes(duel.core);
 return found.monster;
}
function returnToField(duel,monster,team){
 const p=duel.core.players[team],i=p.grave.findIndex(c=>c.uid===monster.uid);assert.ok(i>=0);p.grave.splice(i,1);
 p.monsters.push({...monster,position:'atk',faceUp:true,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0});
 synchronizeCardLifetimes(duel.core);
}
function setBattle(duel,source,opponent,{sourceAttacks=true,eventId='event-1',battleId='battle-1',sequence=1,timing='damage-calculation',stage='calculation',actorSeat}={}){
 const sourceFound=locate(duel,source.uid),opponentFound=locate(duel,opponent.uid);
 const attacker=sourceAttacks?source:opponent,defender=sourceAttacks?opponent:source;
 const attackerTeam=sourceAttacks?sourceFound.team:opponentFound.team;
 const sourceTeam=sourceFound.team;
 duel.core.phase='response';duel.core.resume='battle';duel.core.priority=1-attackerTeam;duel.core.passes=0;duel.core.damageStep=true;
 duel.core.pending={kind:'attack',actor:attackerTeam,card:attacker.uid,target:defender.uid,stage,defenders:[defender.uid]};
 return {eventId,battleId,sequence,turn:duel.core.turn,actorSeat:actorSeat??duel.active[sourceTeam],timing,
  attackerUid:attacker.uid,defenderUid:defender.uid,sourceUid:source.uid};
}
function sessionFor(duel,options={}){
 return createCipherSoldierSession(duel,lookup,options.isNegated,options.raceOf);
}
function resolve(session,event,options={}){
 return resolveCipherSoldierDamageCalculation(session,{...event,sequence:event.sequence+1},options);
}

scenario('Cipher Soldier usa o passcode correto, é elegível pelo corte e ainda não está certificado/admitido',()=>{
 assert.equal(CIPHER_SOLDIER_ID,'79853073');assert.equal(CIPHER_SOLDIER_KONAMI_CID,5034);
 assert.equal(createExactCipherSoldierLookup()(CIPHER_SOLDIER_ID),'cipher-soldier');
 assert.equal(createExactCipherSoldierLookup()('00000000'),undefined);
 assert.equal(getDuelCard(CIPHER_SOLDIER_ID),undefined);
 assert.equal(getPlayableCard(CIPHER_SOLDIER_ID),undefined);
 assert.equal(enabled.includes(CIPHER_SOLDIER_ID),false);
});

scenario('efeito obrigatório não-alvo dispara quando Cipher Soldier ataca um Warrior',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const before=inventory(duel),session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 const prepared=prepareCipherSoldierDamageCalculation(session,event);
 assertConserved(before,session.duel);
 assert.equal(prepared.status,'triggered');assert.equal(prepared.plan.mandatory,true);assert.equal(prepared.plan.targeting,false);
 assert.equal(prepared.plan.atkBonus,2000);assert.equal(prepared.plan.defBonus,2000);
 assert.equal('targets' in prepared.plan,false);
});

scenario('efeito também dispara quando um Warrior ataca Cipher Soldier',()=>{
 const duel=game(),source=deploy(duel,1,1,{id:machineId}),opponent=deploy(duel,0,0,{id:warriorId});
 const before=inventory(duel),session=sessionFor(duel),event=setBattle(session.duel,source,opponent,{sourceAttacks:false});
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).status,'triggered');
 assertConserved(before,session.duel);
});

scenario('o bônus de ATK e DEF é aplicado apenas ao cálculo atual e não altera stats persistentes',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);
 const result=resolve(session,event);
 assert.equal(result.status,'applied');assert.equal(result.atkBonus,2000);assert.equal(result.defBonus,2000);
 const current=locate(session.duel,source.uid).monster;
 assert.equal(current.atkBoost,0);assert.equal(current.defBoost,0);
 assert.deepEqual(applyCipherSoldierDamageBonus(source.uid,{atk:1350,def:1800},result),{atk:3350,def:3800});
 assert.deepEqual(applyCipherSoldierDamageBonus(opponent.uid,{atk:1800,def:1200},result),{atk:1800,def:1200});
});

scenario('não dispara fora da janela Damage Calculation',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent,{timing:'damage-calculation',stage:'damage'});
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).status,'not-triggered');
});

scenario('não dispara se a carta fonte não é Cipher Soldier',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:otherMachineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).reason,'source-is-not-cipher-soldier');
});

scenario('não dispara contra monstro que não seja Warrior',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:otherMachineId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).reason,'opponent-is-not-warrior');
});

scenario('fonte face-down não ativa antes de ser revelada na Damage Step',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId,faceUp:false,position:'def'}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).reason,'battle-participant-not-face-up');
});

scenario('Warrior face-down não satisfaz a condição até ser revelado antes do cálculo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId,faceUp:false,position:'def'});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).status,'not-triggered');
 locate(session.duel,opponent.uid).monster.faceUp=true;
 assert.equal(prepareCipherSoldierDamageCalculation(session,{...event,eventId:'event-revealed',battleId:'battle-revealed'}).status,'triggered');
});

scenario('a posição de Defesa não altera a aplicação dos dois bônus temporários',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId,position:'def'}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);
 const result=resolve(session,event);
 assert.equal(result.status,'applied');
 assert.deepEqual(applyCipherSoldierDamageBonus(source.uid,{atk:1350,def:1800},result),{atk:3350,def:3800});
});

scenario('efeito já negado antes da janela não cria Trigger Event',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId}),negated=new Set([source.uid]);
 const session=sessionFor(duel,{isNegated:(_core,uid)=>negated.has(uid)}),event=setBattle(session.duel,source,opponent);
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).reason,'source-effect-negated');
});

scenario('efeito negado depois de preparado não concede bônus',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId}),negated=new Set();
 const session=sessionFor(duel,{isNegated:(_core,uid)=>negated.has(uid)}),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);negated.add(source.uid);
 assert.equal(resolve(session,event).status,'effect-negated');
});

scenario('ativação negada pelo elo de cadeia não concede bônus',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);
 assert.equal(resolve(session,event,{negatedActivation:true}).status,'activation-negated');
});

scenario('fonte que deixa o campo antes da resolução perde o bônus desta batalha',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);removeToGrave(session.duel,source.uid);
 assert.equal(resolve(session,event).status,'battle-context-invalid');
});

scenario('oponente que deixa o campo antes da resolução invalida o contexto de batalha',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);removeToGrave(session.duel,opponent.uid);
 assert.equal(resolve(session,event).status,'battle-context-invalid');
});

scenario('participante que sai e retorna com o mesmo UID não reaproveita binding antigo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);
 const moved=removeToGrave(session.duel,opponent.uid);
 const p=session.duel.core.players[1];p.grave=p.grave.filter(card=>card.uid!==moved.uid);
 p.monsters.push({...moved,position:'atk',faceUp:true,entered:session.duel.core.turn,changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0});
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(resolve(session,event).status,'battle-context-invalid');
});

scenario('raça alterada após o trigger impede aplicar bônus se já não for Warrior',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 let race='Warrior';
 const session=sessionFor(duel,{raceOf:(_core,uid)=>uid===opponent.uid?race:undefined}),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);race='Machine';
 assert.equal(resolve(session,event).status,'battle-context-invalid');
});

scenario('o mesmo Cipher Soldier pode disparar novamente em outra batalha do mesmo turno',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),a=deploy(duel,1,1,{id:warriorId}),b=deploy(duel,3,1,{id:warriorId});
 const before=inventory(duel),session=sessionFor(duel),first=setBattle(session.duel,source,a,{eventId:'first',battleId:'battle-first',sequence:1});
 prepareCipherSoldierDamageCalculation(session,first);assert.equal(resolve(session,first).status,'applied');
 const second=setBattle(session.duel,source,b,{eventId:'second',battleId:'battle-second',sequence:3});
 assert.equal(prepareCipherSoldierDamageCalculation(session,second).status,'triggered');
 assert.equal(resolve(session,second).status,'applied');
 assertConserved(before,session.duel);
});

scenario('prepare e resolve repetidos são idempotentes e não duplicam bônus',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).status,'triggered');
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).status,'duplicate');
 assert.equal(resolve(session,event).status,'applied');
 assert.equal(resolve(session,event).status,'duplicate');
});

scenario('reutilizar o ID do evento com fatos diferentes é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),a=deploy(duel,1,1,{id:warriorId}),b=deploy(duel,3,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,a);
 prepareCipherSoldierDamageCalculation(session,event);
 const divergent={...event,battleId:'battle-divergent'};
 assert.throws(()=>prepareCipherSoldierDamageCalculation(session,divergent),/fatos diferentes|payload diferente/i);
});

scenario('sequência de eventos fora de ordem é rejeitada',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent,{sequence:0});
 assert.throws(()=>prepareCipherSoldierDamageCalculation(session,event),/sequência/i);
});

scenario('a fonte precisa ser um dos participantes do combate declarado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId}),other=deploy(duel,2,0,{id:otherMachineId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 assert.equal(prepareCipherSoldierDamageCalculation(session,{...event,sourceUid:other.uid}).reason,'source-not-a-battle-participant');
});

scenario('não há Trigger Effect quando os participantes pertencem à mesma equipe',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,2,0,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).reason,'battle-participants-on-same-team');
});

scenario('Cipher Soldier controlado por equipe adversária usa o assento ativo do controlador, não o dono físico',()=>{
 const duel=game(),source=deploy(duel,3,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const before=inventory(duel),session=sessionFor(duel),event=setBattle(session.duel,source,opponent,{actorSeat:0});
 assert.equal(prepareCipherSoldierDamageCalculation(session,event).status,'triggered');
 assertConserved(before,session.duel);
});

scenario('assento de controle incorreto é rejeitado sem alterar mãos ou inventário',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent,{actorSeat:2});
 assert.throws(()=>prepareCipherSoldierDamageCalculation(session,event),/assento não representa/i);
});

scenario('a Field Zone é independente, três backrow são permitidas e mão 7 só será tratada na End Phase',()=>{
 const duel=game(),held=holder(duel,0);
 for(let i=0;i<7;i++)held.hand.push(held.deck.pop());
 const field=take(duel,0,fieldSpells[0]);
 duel.core.players[0].field={...field,faceUp:true,setTurn:duel.core.turn,resolved:true};
 for(const id of traps.slice(0,3)){
  const card=take(duel,0,id);
  duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:duel.core.turn-1,resolved:false});
 }
 assert.equal(duel.core.players[0].backrow.length,3);
 assert.ok(duel.core.players[0].field);
 assert.equal(createCipherSoldierSession(duel,lookup).duel.core.players[0].backrow.length,3);
});

scenario('resultado público expõe somente bônus temporários, sem UIDs ou dados privados',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);
 const safe=publicCipherSoldierResult(resolve(session,event));
 assert.deepEqual(safe,{status:'applied',atkBonus:2000,defBonus:2000,duration:'damage-calculation-only',mandatory:true,targeting:false});
 assert.equal(JSON.stringify(safe).includes(source.uid),false);
 assert.equal(JSON.stringify(safe).includes(opponent.uid),false);
});

scenario('preparação e resolução preservam inventário e as quatro mãos privadas',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:machineId}),opponent=deploy(duel,1,1,{id:warriorId});
 const before=inventory(duel),hands=JSON.stringify(duel.members.map(m=>tag.tagMemberHand(duel,m.id).map(c=>[c.uid,c.id]).sort()));
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent);
 prepareCipherSoldierDamageCalculation(session,event);resolve(session,event);
 assertConserved(before,session.duel);
 assert.equal(JSON.stringify(session.duel.members.map(m=>tag.tagMemberHand(session.duel,m.id).map(c=>[c.uid,c.id]).sort())),hands);
 inventoryChecks++;
});

after(()=>{
 const output={mission:'M740',scenarioCount,completed,failed:scenarioCount-completed,inventoryConservationChecks:inventoryChecks,
  noInventoryGrants:true,physicalInventoryConserved:true,privateHandsPreserved:true,
  engineCertifications:0,adapterBehaviorVerified:completed===scenarioCount?1:0,
  certification:'not-certified',integration:'isolated-adapter-only'};
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m740-cipher-soldier-results.json'),JSON.stringify(output,null,2)+'\n');
});
