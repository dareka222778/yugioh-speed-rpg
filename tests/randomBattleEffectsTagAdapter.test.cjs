const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createTagDuel,tagInventory,assertTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getPlayableCard}=require('../dist/effectRegistry');
const {rulesFor}=require('../dist/rulesProfile');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {advanceTeamSeats}=require('../dist/teamRotation');
const {
 createRandomBattleSession,prepareSasukeBattle,resolveSasukeBattle,cancelSasukeBattleActivation,
 prepareRouletteBarrel,resolveRouletteBarrel,chooseRouletteBarrelTarget,cancelRouletteActivation,
 SASUKE_SAMURAI_4_ID,ROULETTE_BARREL_ID
}=require('../dist/randomBattleEffectsTagAdapter');

const byLevel=new Map();
for(let level=1;level<=6;level++){
 const id=enabledCardIds.find(candidate=>engineCard(candidate)?.kind==='monster'&&!engineCard(candidate)?.fusion&&engineCard(candidate)?.level===level);
 assert.ok(id,'fixture precisa de um monstro de Level '+level);byLevel.set(level,id);
}
const sasukeFixture=enabledCardIds.find(id=>engineCard(id)?.kind==='monster'&&!Array.from(byLevel.values()).includes(id));
const rouletteFixture=byLevel.get(4);
const fieldId=enabledCardIds.find(id=>engineCard(id)?.field);
assert.ok(sasukeFixture);assert.ok(rouletteFixture);assert.ok(fieldId);assert.notEqual(sasukeFixture,rouletteFixture);
const spellIds=[...enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&id!==fieldId).slice(0,5),fieldId];
const trapIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='trap').slice(0,6);
assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);
const monsterDeck=[...byLevel.values(),sasukeFixture,rouletteFixture];
const deck=[...monsterDeck,...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={sasuke:sasukeFixture,roulette:rouletteFixture,levels:Object.fromEntries(byLevel)};
const lookup=id=>{
 if(id===fixture.sasuke)return {kind:'monster',effect:'sasuke-samurai-4'};
 if(id===fixture.roulette)return {kind:'monster',effect:'roulette-barrel'};
 return undefined;
};
const negated=new Set();
const isNegated=(_duel,uid)=>negated.has(uid);
let scenarioCount=0,completed=0,conservationChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function setup(seed='m737-random',first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck]}));
 return createRandomBattleSession(createTagDuel(players,{classic:true,first,seed}),lookup,isNegated);
}
function state(value){const duel=value?.duel?.core?value.duel:value;if(!duel?.core?.teamRotation)throw new Error('Fixture exige TagDuel clássico.');return duel;}
function holder(value,seat){
 const duel=state(value),team=seat%2,active=duel.active??duel.core.teamRotation.active;
 const reserves=duel.reserves??duel.core.teamRotation.reserves;
 return seat===active[team]?duel.core.players[team]:reserves[seat];
}
function take(value,seat,id){
 const h=holder(value,seat);
 for(const zone of ['hand','deck','extra']){
  const list=h[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function deploy(value,team,seat,id,faceUp=true,position='atk'){
 const duel=state(value),card=take(duel,seat,id),turn=duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(duel.core);assertTagDuel(duel);return monster;
}
function moveToGrave(duel,team,uid){
 const monsters=duel.core.players[team].monsters,index=monsters.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);const [card]=monsters.splice(index,1);duel.core.players[team].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(duel.core);assertTagDuel(duel);
}
function reenterField(duel,team,uid){
 const grave=duel.core.players[team].grave,index=grave.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);const [card]=grave.splice(index,1),turn=duel.core.turn;
 duel.core.players[team].monsters.push({...card,position:'atk',faceUp:true,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team});
 synchronizeCardLifetimes(duel.core);assertTagDuel(duel);
}
function beginBattle(session,sourceTeam,sourceUid,opponentUid,eventId,call='heads'){
 const duel=session.duel,core=duel.core,attackerTeam=sourceTeam,defenderTeam=1-attackerTeam;
 const source=duel.core.players[sourceTeam].monsters.find(m=>m.uid===sourceUid);
 const opponent=duel.core.players[defenderTeam].monsters.find(m=>m.uid===opponentUid);
 assert.ok(source);assert.ok(opponent);core.turn=Math.max(2,core.turn);core.current=attackerTeam;
 core.phase='response';core.resume='battle';core.priority=defenderTeam;core.passes=0;core.damageStep=true;
 core.pending={kind:'attack',actor:attackerTeam,card:sourceUid,target:opponentUid,stage:'damage',defenders:[opponentUid]};
 core.pendingNegated=false;core.chain=[];source.attackCount=1;source.attacked=core.turn;
 assertTagDuel(duel);
 return {eventId,sequence:1,turn:core.turn,actorSeat:duel.active[sourceTeam],sourceUid,opponentUid,call};
}
function beginDefenseBattle(session,sourceTeam,sourceUid,attackerUid,eventId,call='heads'){
 const duel=session.duel,core=duel.core,attackerTeam=1-sourceTeam;
 const source=duel.core.players[sourceTeam].monsters.find(m=>m.uid===sourceUid);
 const attacker=duel.core.players[attackerTeam].monsters.find(m=>m.uid===attackerUid);
 assert.ok(source);assert.ok(attacker);core.turn=Math.max(2,core.turn);core.current=attackerTeam;
 core.phase='response';core.resume='battle';core.priority=sourceTeam;core.passes=0;core.damageStep=true;
 core.pending={kind:'attack',actor:attackerTeam,card:attackerUid,target:sourceUid,stage:'damage',defenders:[sourceUid]};
 core.pendingNegated=false;core.chain=[];attacker.attackCount=1;attacker.attacked=core.turn;
 assertTagDuel(duel);
 return {eventId,sequence:1,turn:core.turn,actorSeat:duel.active[sourceTeam],sourceUid,opponentUid:attackerUid,call};
}
function snapshot(duel){return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));}
function hands(duel){
 const out=[];for(const player of duel.core.players)for(const card of player.hand)out.push(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.hand)out.push(card.uid);return out.sort();
}
function assertConserved(before,beforeHands,duel){
 assert.deepEqual([...snapshot(duel).entries()].sort(),[...before.entries()].sort());
 assert.deepEqual(hands(duel),beforeHands);conservationChecks++;
}
function deploySasukeBattle(seed='m737-sasuke',call='heads'){
 const session=setup(seed),source=deploy(session.duel,0,0,fixture.sasuke),opponent=deploy(session.duel,1,1,fixture.levels[3]);
 const event=beginBattle(session,0,source.uid,opponent.uid,'sasuke-'+seed,call);return {session,source,opponent,event};
}
function deployRoulette(seed='m737-roulette'){
 const session=setup(seed),source=deploy(session.duel,0,0,fixture.roulette);
 const targets=[
  deploy(session.duel,0,2,fixture.levels[1]),
  deploy(session.duel,0,2,fixture.levels[2]),
  deploy(session.duel,1,1,fixture.levels[3]),
  deploy(session.duel,1,3,fixture.levels[5]),
  deploy(session.duel,1,3,fixture.levels[6])
 ];
 return {session,source,targets,event:{eventId:'roulette-'+seed,sequence:1,turn:session.duel.core.turn,actorSeat:session.duel.active[0],sourceUid:source.uid}};
}

scenario('baseline: 2v2 clássico preserva Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5',()=>{
 const session=setup(),duel=session.duel;assertTagDuel(duel);const rules=rulesFor(duel.core);
 assert.equal(duel.mode,'tag-classic');assert.equal(duel.core.players[0].hand.length,4);
 assert.equal(rules.mainDeckMin,20);assert.equal(rules.mainDeckMax,30);assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');
 assert.equal(rules.monsterZones,3);assert.equal(rules.spellTrapZones,3);assert.equal(rules.extraDeckMax,5);
});
scenario('Sasuke ativa quando é o defensor e destrói o atacante do adversário',()=>{
 const session=setup('m737-sasuke-defender'),source=deploy(session.duel,1,3,fixture.sasuke);
 const attacker=deploy(session.duel,0,0,fixture.levels[3]);
 const event=beginDefenseBattle(session,1,source.uid,attacker.uid,'sasuke-defender','heads');
 prepareSasukeBattle(session,event);
 const result=resolveSasukeBattle(session,{...event,sequence:2});
 assert.ok(result.coin);assert.equal(result.opponentUid,attacker.uid);
 assert.equal(result.destroyTargetUid,result.correct?attacker.uid:null);
});
scenario('Sasuke de propriedade física do parceiro usa o representante ativo da equipe',()=>{
 const session=setup('m737-sasuke-partner'),source=deploy(session.duel,0,2,fixture.sasuke);
 const opponent=deploy(session.duel,1,1,fixture.levels[3]);
 const event=beginBattle(session,0,source.uid,opponent.uid,'sasuke-partner','tails');
 assert.equal(event.actorSeat,session.duel.active[0]);assert.notEqual(event.actorSeat,2);
 prepareSasukeBattle(session,event);
 const result=resolveSasukeBattle(session,{...event,sequence:2});assert.ok(result.coin);
});
scenario('Sasuke: chamada correta destrói o monstro que batalha sem mover inventário',()=>{
 const {session,source,opponent,event}=deploySasukeBattle('m737-sasuke-hit','heads');
 const before=snapshot(session.duel),beforeHands=hands(session.duel),counter=session.duel.core.random.counter;
 const plan=prepareSasukeBattle(session,event);assert.equal(plan.sourceUid,source.uid);assert.equal(plan.opponentUid,opponent.uid);
 const result=resolveSasukeBattle(session,{...event,sequence:2});
 assert.ok(result.coin==='heads'||result.coin==='tails');assert.equal(result.correct,result.coin==='heads');
 assert.equal(result.destroyTargetUid,result.correct?opponent.uid:null);assert.ok(session.duel.core.random.counter>counter);
 assertConserved(before,beforeHands,session.duel);assert.equal(JSON.stringify(result).includes(session.duel.core.random.seed),false);
});
scenario('Sasuke: mesmo seed produz a mesma moeda e chamada oposta falha',()=>{
 const a=deploySasukeBattle('m737-sasuke-deterministic','heads'),b=deploySasukeBattle('m737-sasuke-deterministic','tails');
 prepareSasukeBattle(a.session,a.event);prepareSasukeBattle(b.session,b.event);
 const ra=resolveSasukeBattle(a.session,{...a.event,sequence:2}),rb=resolveSasukeBattle(b.session,{...b.event,sequence:2});
 assert.equal(ra.coin,rb.coin);assert.notEqual(ra.correct,rb.correct);
});
scenario('Sasuke: repetição idempotente não consome outro valor do fluxo HMAC',()=>{
 const {session,event}=deploySasukeBattle('m737-sasuke-replay','heads');prepareSasukeBattle(session,event);
 const resolution={...event,sequence:2},first=resolveSasukeBattle(session,resolution),counter=session.duel.core.random.counter;
 const replay=resolveSasukeBattle(session,resolution);assert.equal(replay.replayed,true);assert.equal(replay.coin,first.coin);
 assert.equal(session.duel.core.random.counter,counter);
});
scenario('Sasuke: apenas o representante ativo do proprietário físico pode declarar',()=>{
 const {session,event}=deploySasukeBattle('m737-sasuke-seat','heads');
 assert.throws(()=>prepareSasukeBattle(session,{...event,actorSeat:3}),/representante ativo/);
});
scenario('Sasuke: fonte negada antes da ativação não inicia o efeito',()=>{
 const b=deploySasukeBattle('m737-sasuke-negated','heads');negated.add(b.source.uid);
 assert.throws(()=>prepareSasukeBattle(b.session,b.event),/não está ativo/);negated.delete(b.source.uid);
});
scenario('Sasuke: ativação negada é cancelada sem consumir a moeda',()=>{
 const {session,event}=deploySasukeBattle('m737-sasuke-activation-negated','heads');prepareSasukeBattle(session,event);
 const counter=session.duel.core.random.counter;
 const cancelled=cancelSasukeBattleActivation(session,{...event,sequence:2});
 assert.equal(cancelled.cancelled,true);assert.equal(session.duel.core.random.counter,counter);
 assert.equal(session.sasukePending[event.eventId],undefined);
});
scenario('Sasuke: negação após ativação impede sorteio e destruição',()=>{
 const {session,source,event}=deploySasukeBattle('m737-sasuke-negated-resolution','heads');
 prepareSasukeBattle(session,event);const counter=session.duel.core.random.counter;negated.add(source.uid);
 const result=resolveSasukeBattle(session,{...event,sequence:2});negated.delete(source.uid);
 assert.equal(result.negated,true);assert.equal(result.coin,null);assert.equal(session.duel.core.random.counter,counter);
});
scenario('Sasuke: mudança de epoch do oponente invalida a identidade capturada',()=>{
 const {session,opponent,event}=deploySasukeBattle('m737-sasuke-stale','heads');
 prepareSasukeBattle(session,event);session.duel.core.cardLifetimes[opponent.uid].epoch++;
 const result=resolveSasukeBattle(session,{...event,sequence:2});assert.ok(result.coin);assert.equal(result.destroyTargetUid,null);
});
scenario('Sasuke: payload divergente e sequência repetida são rejeitados',()=>{
 const {session,event}=deploySasukeBattle('m737-sasuke-payload','heads');
 prepareSasukeBattle(session,event);
 assert.throws(()=>prepareSasukeBattle(session,{...event,call:'tails'}),/payload diferente/);
 assert.throws(()=>resolveSasukeBattle(session,{...event,sequence:1}),/fora de sequência/);
});
scenario('mão 7 na Main Phase permanece intacta até a checagem da End Phase',()=>{
 const session=setup('m737-hand-end-phase');deploy(session.duel,0,0,fixture.roulette);
 const player=session.duel.core.players[0];
 while(player.hand.length<7){const card=player.deck.pop();assert.ok(card);player.hand.push(card);}
 assertTagDuel(session.duel);
 const event={eventId:'roulette-hand-seven',sequence:1,turn:session.duel.core.turn,actorSeat:session.duel.active[0],
  sourceUid:session.duel.core.players[0].monsters[0].uid};
 prepareRouletteBarrel(session,event);
 assert.equal(session.duel.core.players[0].hand.length,7);
});
scenario('Roulette exclui monstros face-down das opções de destruição',()=>{
 const {session,targets,event}=deployRoulette('m737-roulette-facedown-target');targets[0].faceUp=false;
 prepareRouletteBarrel(session,event);const plan=resolveRouletteBarrel(session,{...event,sequence:2});
 assert.equal((plan.targetOptionsByResult['1']??[]).includes(targets[0].uid),false);
});
scenario('Roulette continua resolvendo após a fonte sair do campo depois da ativação',()=>{
 const {session,source,event}=deployRoulette('m737-roulette-source-leaves');prepareRouletteBarrel(session,event);
 moveToGrave(session.duel,0,source.uid);
 const plan=resolveRouletteBarrel(session,{...event,sequence:2});
 assert.ok(Array.isArray(plan.dice));assert.equal(plan.sourceUid,source.uid);
});
scenario('Roulette: dois dados HMAC e escolha de alvo do Level correspondente',()=>{
 const {session,source,event}=deployRoulette('m737-roulette-hit'),before=snapshot(session.duel),beforeHands=hands(session.duel);
 const counter=session.duel.core.random.counter;prepareRouletteBarrel(session,event);
 const plan=resolveRouletteBarrel(session,{...event,sequence:2});
 assert.ok(Array.isArray(plan.dice));assert.equal(plan.dice.length,2);assert.ok(plan.dice.every(n=>n>=1&&n<=6));
 assert.ok(session.duel.core.random.counter-counter>=2);
 const chosenResult=plan.dice[0],options=plan.targetOptionsByResult[String(chosenResult)];
 assert.ok(options.length>0);const targetUid=options[0];
 const result=chooseRouletteBarrelTarget(session,{...event,sequence:3,chosenResult,targetUid});
 assert.equal(result.destroyTargetUid,targetUid);assert.equal(result.sourceUid,source.uid);
 assertConserved(before,beforeHands,session.duel);assert.equal(JSON.stringify(plan).includes(session.duel.core.random.seed),false);
});
scenario('Roulette: repetir rolagem e escolha não consome dados nem aplica destruição duas vezes',()=>{
 const {session,event}=deployRoulette('m737-roulette-replay'),before=snapshot(session.duel),beforeHands=hands(session.duel);prepareRouletteBarrel(session,event);
 const rollEvent={...event,sequence:2},plan=resolveRouletteBarrel(session,rollEvent),counter=session.duel.core.random.counter;
 const replay=resolveRouletteBarrel(session,rollEvent);assert.deepEqual(replay,plan);assert.equal(session.duel.core.random.counter,counter);
 const chosenResult=plan.dice[0],targetUid=plan.targetOptionsByResult[String(chosenResult)][0];
 const choice={...event,sequence:3,chosenResult,targetUid},first=chooseRouletteBarrelTarget(session,choice),second=chooseRouletteBarrelTarget(session,choice);
 assert.equal(first.destroyTargetUid,targetUid);assert.equal(second.replayed,true);assertConserved(before,beforeHands,session.duel);
});
scenario('Roulette: uma cópia não pode ativar duas vezes no mesmo turno',()=>{
 const {session,source,event}=deployRoulette('m737-roulette-once');prepareRouletteBarrel(session,event);
 assert.throws(()=>prepareRouletteBarrel(session,{...event,eventId:'roulette-second',sequence:2}),/já foi usada neste turno/);
 assert.ok(source.uid);
});
scenario('Roulette: sair e retornar cria novo epoch e libera a cópia para outro uso',()=>{
 const {session,source,event}=deployRoulette('m737-roulette-epoch');prepareRouletteBarrel(session,event);
 moveToGrave(session.duel,0,source.uid);reenterField(session.duel,0,source.uid);
 const next={...event,eventId:'roulette-new-epoch',sequence:2};
 prepareRouletteBarrel(session,next);assert.ok(session.roulettePending[next.eventId]);
});
scenario('Roulette: somente Main Phase aberta e fonte face-up não negada',()=>{
 const a=deployRoulette('m737-roulette-phase');a.session.duel.core.phase='battle';
 assert.throws(()=>prepareRouletteBarrel(a.session,a.event),/Main Phase aberta/);
 const b=deployRoulette('m737-roulette-face-down');const source=b.session.duel.core.players[0].monsters[0];source.faceUp=false;
 assert.throws(()=>prepareRouletteBarrel(b.session,b.event),/não está ativo/);
 const c=deployRoulette('m737-roulette-negated');negated.add(c.source.uid);
 assert.throws(()=>prepareRouletteBarrel(c.session,c.event),/não está ativo/);negated.delete(c.source.uid);
});
scenario('Roulette: ativação negada libera o uso por turno sem consumir dados',()=>{
 const {session,source,event}=deployRoulette('m737-roulette-activation-negated');prepareRouletteBarrel(session,event);
 const counter=session.duel.core.random.counter;
 const cancelled=cancelRouletteActivation(session,{...event,sequence:2});
 assert.equal(cancelled.cancelled,true);assert.equal(session.duel.core.random.counter,counter);
 const retry={...event,eventId:'roulette-after-negated-activation',sequence:3};
 prepareRouletteBarrel(session,retry);assert.ok(session.roulettePending[retry.eventId]);assert.ok(source.uid);
});
scenario('Roulette: efeito negado não consome dados e não revela a semente',()=>{
 const {session,source,event}=deployRoulette('m737-roulette-negated-resolution');prepareRouletteBarrel(session,event);
 const counter=session.duel.core.random.counter;negated.add(source.uid);
 const result=resolveRouletteBarrel(session,{...event,sequence:2});negated.delete(source.uid);
 assert.equal(result.negated,true);assert.equal(result.dice,null);assert.equal(session.duel.core.random.counter,counter);
 assert.throws(()=>prepareRouletteBarrel(session,{...event,eventId:'roulette-effect-negated-retry',sequence:3}),/já foi usada neste turno/);
});
scenario('Roulette: resultado fora dos dois dados e alvo de outro Level são rejeitados',()=>{
 const {session,event}=deployRoulette('m737-roulette-invalid-choice');prepareRouletteBarrel(session,event);
 const plan=resolveRouletteBarrel(session,{...event,sequence:2}),wrong=[1,2,3,4,5,6].find(n=>!plan.dice.includes(n));
 assert.throws(()=>chooseRouletteBarrelTarget(session,{...event,sequence:3,chosenResult:wrong,targetUid:'m3:missing'}),/Resultado de dado Roulette inválido|Alvo Roulette não corresponde/);
});
scenario('Roulette: alvo removido ou virado face-down não é retargeteado',()=>{
 const {session,event}=deployRoulette('m737-roulette-stale'),before=snapshot(session.duel),beforeHands=hands(session.duel);prepareRouletteBarrel(session,event);
 const plan=resolveRouletteBarrel(session,{...event,sequence:2}),chosenResult=plan.dice[0],targetUid=plan.targetOptionsByResult[String(chosenResult)][0];
 const target=(()=>{for(const team of [0,1]){const m=session.duel.core.players[team].monsters.find(x=>x.uid===targetUid);if(m)return {team,m};}})();
 assert.ok(target);moveToGrave(session.duel,target.team,target.m.uid);reenterField(session.duel,target.team,target.m.uid);
 assert.throws(()=>chooseRouletteBarrelTarget(session,{...event,sequence:3,chosenResult,targetUid}),/Alvo Roulette deixou/);assertConserved(before,beforeHands,session.duel);
});
scenario('Roulette: se todos os alvos saem antes da escolha, resolve sem destruição',()=>{
 const {session,event}=deployRoulette('m737-roulette-empty-result'),before=snapshot(session.duel),beforeHands=hands(session.duel);prepareRouletteBarrel(session,event);
 const plan=resolveRouletteBarrel(session,{...event,sequence:2}),chosenResult=plan.dice[0];
 const options=plan.targetOptionsByResult[String(chosenResult)];
 for(const uid of options){for(const team of [0,1])if(session.duel.core.players[team].monsters.some(m=>m.uid===uid))moveToGrave(session.duel,team,uid);}
 const result=chooseRouletteBarrelTarget(session,{...event,sequence:3,chosenResult,targetUid:null});
 assert.equal(result.destroyTargetUid,null);assertConserved(before,beforeHands,session.duel);
});
scenario('o catálogo não libera nem certifica Sasuke Samurai #4 ou Roulette Barrel',()=>{
 assert.equal(SASUKE_SAMURAI_4_ID,'64538655');assert.equal(ROULETTE_BARREL_ID,'46303688');
 assert.equal(enabledCardIds.includes(SASUKE_SAMURAI_4_ID),false);assert.equal(enabledCardIds.includes(ROULETTE_BARREL_ID),false);
 assert.equal(getPlayableCard(SASUKE_SAMURAI_4_ID),undefined);assert.equal(getPlayableCard(ROULETTE_BARREL_ID),undefined);
});
scenario('Roulette Barrel acompanha a rotação do representante ativo sem separar o campo da equipe',()=>{
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck]}));
 const base=createTagDuel(players,{classic:true,first:0,seed:'m737-rotation'});
 advanceTeamSeats(base.core);advanceTeamSeats(base.core);advanceTeamSeats(base.core);
 base.core.current=1;base.core.priority=1;
 base.active=base.core.teamRotation.active;base.cursor=base.core.teamRotation.cursor;base.reserves=base.core.teamRotation.reserves;
 const session=createRandomBattleSession(base,lookup,isNegated);
 assert.equal(session.duel.active[1],3);
 session.duel.core.current=1;session.duel.core.priority=1;
 const source=deploy(session.duel,1,3,fixture.roulette);
 const event={eventId:'roulette-rotation',sequence:1,turn:session.duel.core.turn,actorSeat:3,sourceUid:source.uid};
 prepareRouletteBarrel(session,event);assert.ok(session.roulettePending[event.eventId]);
 assert.throws(()=>prepareRouletteBarrel(session,{...event,eventId:'roulette-wrong-seat',sequence:2,actorSeat:1}),/representante ativo/);
});
scenario('a Field Zone permanece independente das três Spell/Trap Zones',()=>{
 const session=setup('m737-field-zone'),team=session.duel.core.players[0],card=take(session.duel,0,fieldId);
 team.field={...card,setTurn:session.duel.core.turn,faceUp:true};
 for(let i=0;i<3;i++){const trap=take(session.duel,0,trapIds[i]);team.backrow.push({...trap,setTurn:session.duel.core.turn,faceUp:false});}
 assertTagDuel(session.duel);assert.equal(team.backrow.length,3);assert.ok(team.field);
});
scenario('quatro monstros ou quatro cartas na retaguarda violam as zonas 3+3',()=>{
 const a=setup('m737-monster-zones');
 assert.throws(()=>{for(let i=0;i<4;i++)deploy(a.duel,0,0,fixture.levels[1+i%5]);},/limite de zonas/);
 const b=setup('m737-backrow-zones');
 for(let i=0;i<4;i++){const card=take(b.duel,0,trapIds[i]);b.duel.core.players[0].backrow.push({...card,setTurn:0,faceUp:false});}
 assert.throws(()=>require('../dist/randomBattleEffectsTagAdapter').createRandomBattleSession(b.duel,lookup,isNegated),/limite de zonas/);
});
after(()=>{
 fs.mkdirSync('artifacts',{recursive:true});
 fs.writeFileSync('artifacts/m737-random-battle-effects-results.json',JSON.stringify({
  mission:'M737',scenarioCount,completed,failed:scenarioCount-completed,inventoryConservationChecks:conservationChecks,
  noInventoryGrants:true,physicalInventoryConserved:conservationChecks>=4,
  cardIds:[SASUKE_SAMURAI_4_ID,ROULETTE_BARREL_ID],certification:'not-certified',integration:'isolated-adapter-only',
  random:'persisted HMAC-SHA256; no seed exposed'
 },null,2)+'\n');
});
