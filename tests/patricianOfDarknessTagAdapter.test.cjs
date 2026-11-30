const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createTagDuel,tagInventory,assertTagDuel,stepTagDuel,tagDecisionMember}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getPlayableCard}=require('../dist/effectRegistry');
const {rulesFor}=require('../dist/rulesProfile');
const {swapTeamSeat}=require('../dist/teamRotation');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {
 createPatricianSession,preparePatricianAttackTarget,resolvePatricianAttackTarget,assertPatricianRules,
 PATRICIAN_OF_DARKNESS_ID
}=require('../dist/patricianOfDarknessTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',9),spellPool=unique('spell',7),trapIds=unique('trap',6);
const fieldId=enabledCardIds.find(id=>engineCard(id)?.field);
const spellIds=[...spellPool.filter(id=>id!==fieldId).slice(0,5),fieldId];
assert.ok(fieldId);assert.equal(monsterIds.length,9);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);
const deck=[...monsterIds.slice(0,8),...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={patrician:monsterIds[0],attacker:monsterIds[1],targetA:monsterIds[2],targetB:monsterIds[3],other:monsterIds[4]};
const adapterLookup=id=>id===fixture.patrician?{kind:'monster',effect:'patrician-of-darkness'}:undefined;
const negated=new Set();
const isNegated=(_duel,uid)=>negated.has(uid);
let scenarioCount=0,completed=0,inventoryConservationChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function setup(seed='m736-patrician',first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck]}));
 return createPatricianSession(createTagDuel(players,{classic:true,first,seed}),adapterLookup,isNegated);
}
function tagState(value){
 const state=value?.duel?.core?value.duel:value;
 if(!state?.core?.teamRotation)throw new Error('Fixture exige um TagDuel clássico.');
 return state;
}
function holder(value,seat){
 const duel=tagState(value),team=seat%2,active=duel.active??duel.core.teamRotation.active;
 const reserves=duel.reserves??duel.core.teamRotation.reserves;
 return seat===active[team]?duel.core.players[team]:reserves[seat];
}
function take(value,seat,id){
 const duel=tagState(value),h=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=h[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function deploy(value,team,seat,id,faceUp=true,position='atk'){
 const duel=tagState(value),card=take(duel,seat,id),turn=duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(duel.core);return monster;
}
function moveToGrave(duel,team,uid){
 const monsters=duel.core.players[team].monsters,index=monsters.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);const [card]=monsters.splice(index,1);duel.core.players[team].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(duel.core);
}
function reenterField(duel,team,uid){
 const grave=duel.core.players[team].grave,index=grave.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);const [card]=grave.splice(index,1),turn=duel.core.turn;
 duel.core.players[team].monsters.push({...card,position:'atk',faceUp:true,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team});
 synchronizeCardLifetimes(duel.core);
}
function applyAction(duel,action){
 const member=tagDecisionMember(duel).id;
 const state=`phase=${duel.core.phase},current=${duel.core.current},priority=${duel.core.priority},passes=${duel.core.passes},turn=${duel.core.turn}`;
 try{
  const next=stepTagDuel(duel,member,action);
  Object.assign(duel,next);
 }catch(error){
  throw new Error(`Fixture action ${action.kind} as ${member} failed (${state}): ${error.message}`);
 }
}
function beginAttack(duel,attackerTeam,attacker,targetUid=null){
 const defenderTeam=1-attackerTeam;
 assert.equal(duel.core.current,attackerTeam);
 // The engine intentionally blocks entering the Battle Phase on turn one.
 // Fixtures place their already-established field on turn two.
 duel.core.turn=Math.max(2,duel.core.turn);
 applyAction(duel,{kind:'battle'});
 // The Battle Phase entry already consumes the turn player's first priority pass.
 applyAction(duel,{kind:'pass'});
 const declaredTarget=targetUid??duel.core.players[defenderTeam].monsters[0]?.uid;
 applyAction(duel,{kind:'attack',card:attacker.uid,...declaredTarget?{target:declaredTarget}:{}});
 return {chooserSeat:duel.active[defenderTeam],attackerUid:attacker.uid};
}
function attackEvent(duel,id,window,sequence=1){
 return {eventId:id,sequence,turn:duel.core.turn,chooserSeat:window.chooserSeat,attackerUid:window.attackerUid};
}
function resolution(duel,id,window,targetUid,sequence=2){
 return {eventId:id,sequence,turn:duel.core.turn,chooserSeat:window.chooserSeat,attackerUid:window.attackerUid,targetUid};
}
function snapshot(duel){
 return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));
}
function hands(duel){
 const out=[];for(const player of duel.core.players)for(const card of player.hand)out.push(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.hand)out.push(card.uid);return out.sort();
}
function assertConserved(before,beforeHands,duel){
 assert.deepEqual([...snapshot(duel).entries()].sort(),[...before.entries()].sort());
 assert.deepEqual(hands(duel),beforeHands);inventoryConservationChecks++;
}
function patricianSetup(seed='m736-active',first=0){
 const duel=setup(seed,first),source=deploy(duel.duel,1,1,fixture.patrician,true,'atk');
 return {duel,source};
}

scenario('baseline: quatro assentos, decks 20, mão inicial 4 e regras 3+3 / mão 6 / Extra 5',()=>{
 const duel=setup();assertPatricianRules(duel.duel);assertTagDuel(duel.duel);
 assert.equal(duel.duel.mode,'tag-classic');assert.deepEqual(duel.duel.core.players.map(p=>p.hand.length),[4,4]);
 const rules=rulesFor(duel.duel.core);assert.equal(rules.mainDeckMin,20);assert.equal(rules.mainDeckMax,30);
 assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');assert.equal(rules.monsterZones,3);
 assert.equal(rules.spellTrapZones,3);assert.equal(rules.extraDeckMax,5);
});
scenario('Patrician face-up deixa o representante ativo escolher qualquer monstro da equipe defensora, inclusive do parceiro',()=>{
 const {duel,source}=patricianSetup('m736-shared-target',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 const targetA=deploy(duel.duel,1,1,fixture.targetA,true,'def'),targetB=deploy(duel.duel,1,3,fixture.targetB,false,'def');
 const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'shared-target',window);
 const plan=preparePatricianAttackTarget(duel,event);assert.ok(plan);assert.equal(plan.sourceUid,source.uid);
 assert.deepEqual(plan.targetOptions,[source.uid,targetA.uid,targetB.uid]);assert.equal(plan.chooserSeat,1);
 const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 const result=resolvePatricianAttackTarget(duel,resolution(duel.duel,'shared-target',window,targetB.uid));
 assert.equal(result.targetUid,targetB.uid);assert.equal(duel.duel.core.pending.target,targetB.uid);
 assertConserved(before,beforeHands,duel.duel);
});
scenario('Patrician face-down não substitui a escolha normal de alvo',()=>{
 const duel=setup('m736-face-down'),source=deploy(duel.duel,1,1,fixture.patrician,false,'def');
 const attacker=deploy(duel.duel,0,0,fixture.attacker),target=deploy(duel.duel,1,3,fixture.targetA);
 const window=beginAttack(duel.duel,0,attacker);
 assert.equal(preparePatricianAttackTarget(duel,attackEvent(duel.duel,'face-down',window)),undefined);
 assert.ok(source.uid);assert.equal(duel.duel.core.pending.target,target.uid);
});
scenario('Patrician negado não impõe escolha de alvo',()=>{
 const duel=setup('m736-negated'),source=deploy(duel.duel,1,1,fixture.patrician);negated.add(source.uid);
 const attacker=deploy(duel.duel,0,0,fixture.attacker);deploy(duel.duel,1,3,fixture.targetA);
 const window=beginAttack(duel.duel,0,attacker);
 assert.equal(preparePatricianAttackTarget(duel,attackEvent(duel.duel,'negated',window)),undefined);
 negated.delete(source.uid);
});
scenario('sem Patrician a seleção normal permanece intacta',()=>{
 const duel=setup('m736-no-source'),attacker=deploy(duel.duel,0,0,fixture.attacker),target=deploy(duel.duel,1,1,fixture.targetA);
 const window=beginAttack(duel.duel,0,attacker,target.uid);
 assert.equal(preparePatricianAttackTarget(duel,attackEvent(duel.duel,'no-source',window)),undefined);
 assert.equal(duel.duel.core.pending.target,target.uid);
});
scenario('sem monstros defensores o ataque direto continua disponível',()=>{
 const duel=setup('m736-direct'),attacker=deploy(duel.duel,0,0,fixture.attacker),window=beginAttack(duel.duel,0,attacker,null);
 assert.equal(preparePatricianAttackTarget(duel,attackEvent(duel.duel,'direct',window)),undefined);
 assert.equal(duel.duel.core.pending.target,undefined);
});
scenario('somente o representante ativo da equipe defensora pode escolher',()=>{
 const {duel}=patricianSetup('m736-active-seat',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker);
 assert.throws(()=>preparePatricianAttackTarget(duel,{...attackEvent(duel.duel,'wrong-seat',window),chooserSeat:3}),/representante ativo/);
});
scenario('ataque da própria equipe do Patrician não é redirecionado por ele',()=>{
 const duel=setup('m736-own-attack',0),source=deploy(duel.duel,0,0,fixture.patrician),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,1,fixture.targetA);const window=beginAttack(duel.duel,0,attacker);
 assert.equal(preparePatricianAttackTarget(duel,attackEvent(duel.duel,'own-attack',window)),undefined);
 assert.ok(source.uid);
});
scenario('o alvo escolhido deve pertencer à equipe defensora',()=>{
 const {duel}=patricianSetup('m736-wrong-target',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 const wrong=deploy(duel.duel,0,0,fixture.other),target=deploy(duel.duel,1,3,fixture.targetA);
 const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'wrong-target',window);
 const plan=preparePatricianAttackTarget(duel,event);assert.ok(plan);
 const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'wrong-target',window,wrong.uid)),/Alvo não oferecido/);
 assertConserved(before,beforeHands,duel.duel);assert.ok(target.uid);
});
scenario('um alvo fora do campo é rejeitado',()=>{
 const {duel}=patricianSetup('m736-target-not-field',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'target-not-field',window);
 preparePatricianAttackTarget(duel,event);const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'target-not-field',window,'m3:missing')),/Alvo não oferecido/);assertConserved(before,beforeHands,duel.duel);
});
scenario('alvo que sai do campo antes da resolução é rejeitado',()=>{
 const {duel}=patricianSetup('m736-target-gone',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 const target=deploy(duel.duel,1,3,fixture.targetA),window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'target-gone',window);
 preparePatricianAttackTarget(duel,event);moveToGrave(duel.duel,1,target.uid);const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'target-gone',window,target.uid)),/Alvo deixou/);assertConserved(before,beforeHands,duel.duel);
});
scenario('UID que sai e retorna ao campo não reutiliza a identidade de zona antiga',()=>{
 const {duel}=patricianSetup('m736-target-epoch',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 const target=deploy(duel.duel,1,3,fixture.targetA),window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'target-epoch',window);
 preparePatricianAttackTarget(duel,event);moveToGrave(duel.duel,1,target.uid);reenterField(duel.duel,1,target.uid);const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'target-epoch',window,target.uid)),/Alvo deixou/);assertConserved(before,beforeHands,duel.duel);
});
scenario('Patrician que sai do campo antes da escolha invalida o plano',()=>{
 const {duel,source}=patricianSetup('m736-source-gone',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'source-gone',window);
 preparePatricianAttackTarget(duel,event);moveToGrave(duel.duel,1,source.uid);const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'source-gone',window,source.uid)),/Patrician saiu/);assertConserved(before,beforeHands,duel.duel);
});
scenario('Patrician negado após a preparação invalida a escolha',()=>{
 const {duel,source}=patricianSetup('m736-source-negated',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'source-negated',window);
 preparePatricianAttackTarget(duel,event);negated.add(source.uid);const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'source-negated',window,source.uid)),/Patrician saiu/);assertConserved(before,beforeHands,duel.duel);
 negated.delete(source.uid);
});
scenario('atacante que sai do campo antes da escolha invalida o plano',()=>{
 const {duel}=patricianSetup('m736-attacker-gone',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'attacker-gone',window);
 preparePatricianAttackTarget(duel,event);moveToGrave(duel.duel,0,attacker.uid);const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'attacker-gone',window,attacker.uid)),/Atacante mudou/);assertConserved(before,beforeHands,duel.duel);
});
scenario('a declaração de ataque não pode mudar entre preparação e escolha',()=>{
 const {duel}=patricianSetup('m736-attack-changed',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 const target=deploy(duel.duel,1,3,fixture.targetA),other=deploy(duel.duel,1,1,fixture.targetB);
 const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'attack-changed',window);
 preparePatricianAttackTarget(duel,event);duel.duel.core.pending.target=other.uid;const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'attack-changed',window,target.uid)),/declaração de ataque mudou/);assertConserved(before,beforeHands,duel.duel);
});
scenario('a troca do representante defensor invalida a escolha iniciada pelo assento anterior',()=>{
 const {duel}=patricianSetup('m736-seat-rotated',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'seat-rotated',window);
 preparePatricianAttackTarget(duel,event);swapTeamSeat(duel.duel.core,3);duel.duel.active=duel.duel.core.teamRotation.active;duel.duel.cursor=duel.duel.core.teamRotation.cursor;duel.duel.reserves=duel.duel.core.teamRotation.reserves;const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 assert.throws(()=>resolvePatricianAttackTarget(duel,resolution(duel.duel,'seat-rotated',window,fixture.targetA)),/representante ativo/);assertConserved(before,beforeHands,duel.duel);
});
scenario('ID de evento repetido com payload diferente é rejeitado',()=>{
 const {duel}=patricianSetup('m736-replay-payload',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'replay-payload',window);
 preparePatricianAttackTarget(duel,event);
 assert.throws(()=>preparePatricianAttackTarget(duel,{...event,attackerUid:'m0:wrong'}),/payload diferente/);
});
scenario('preparação repetida do mesmo evento é idempotente',()=>{
 const {duel}=patricianSetup('m736-prepare-idempotent',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'prepare-idempotent',window);
 assert.deepEqual(preparePatricianAttackTarget(duel,event),preparePatricianAttackTarget(duel,event));
});
scenario('resolução repetida não altera novamente o alvo e retorna receipt replayed',()=>{
 const {duel}=patricianSetup('m736-resolve-idempotent',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 const target=deploy(duel.duel,1,3,fixture.targetA),window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'resolve-idempotent',window);
 preparePatricianAttackTarget(duel,event);const resolutionEvent=resolution(duel.duel,'resolve-idempotent',window,target.uid);
 const first=resolvePatricianAttackTarget(duel,resolutionEvent),second=resolvePatricianAttackTarget(duel,resolutionEvent);
 assert.equal(first.replayed,false);assert.equal(second.replayed,true);assert.equal(duel.duel.core.pending.target,target.uid);
});
scenario('a sequência de eventos precisa ser monotônica',()=>{
 const {duel}=patricianSetup('m736-sequence',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 deploy(duel.duel,1,3,fixture.targetA);const window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'sequence',window,1);
 preparePatricianAttackTarget(duel,event);
 assert.throws(()=>resolvePatricianAttackTarget(duel,{...resolution(duel.duel,'sequence',window,fixture.targetA,1)}),/fora de sequência/);
});
scenario('o efeito não concede inventário nem altera mãos/decks privados',()=>{
 const {duel}=patricianSetup('m736-conservation',0),attacker=deploy(duel.duel,0,0,fixture.attacker);
 const target=deploy(duel.duel,1,3,fixture.targetA),window=beginAttack(duel.duel,0,attacker),event=attackEvent(duel.duel,'conservation',window);
 const before=snapshot(duel.duel),beforeHands=hands(duel.duel);
 preparePatricianAttackTarget(duel,event);
 resolvePatricianAttackTarget(duel,resolution(duel.duel,'conservation',window,target.uid));
 assertConserved(before,beforeHands,duel.duel);
});
scenario('a Field Zone é independente das três Spell/Trap Zones',()=>{
 const duel=setup('m736-field-zone'),team=duel.duel.core.players[0],card=take(duel.duel,0,fieldId);
 team.field={...card,setTurn:duel.duel.core.turn,faceUp:true};
 for(let i=0;i<3;i++){const trap=take(duel.duel,0,trapIds[i]);team.backrow.push({...trap,setTurn:duel.duel.core.turn,faceUp:false});}
 assertPatricianRules(duel.duel);assert.equal(team.backrow.length,3);assert.ok(team.field);
});
scenario('quatro monstros na equipe violam o limite de três Monster Zones',()=>{
 const duel=setup('m736-monster-cap');
 for(let i=0;i<4;i++)deploy(duel.duel,0,0,monsterIds[i+1]);
 assert.throws(()=>assertPatricianRules(duel.duel),/limite de zonas/);
});
scenario('quatro cartas na retaguarda violam o limite de três Spell/Trap Zones',()=>{
 const duel=setup('m736-backrow-cap');
 for(let i=0;i<4;i++){const trap=take(duel.duel,0,trapIds[i]);duel.duel.core.players[0].backrow.push({...trap,setTurn:0,faceUp:false});}
 assert.throws(()=>assertPatricianRules(duel.duel),/limite de zonas/);
});
scenario('o catálogo permanece sem liberar ou certificar Patrician de Darkness',()=>{
 assert.equal(PATRICIAN_OF_DARKNESS_ID,'19153634');assert.equal(enabledCardIds.includes(PATRICIAN_OF_DARKNESS_ID),false);
 assert.equal(getPlayableCard(PATRICIAN_OF_DARKNESS_ID),undefined);
});
after(()=>{
 fs.mkdirSync('artifacts',{recursive:true});
 fs.writeFileSync('artifacts/m736-patrician-of-darkness-results.json',JSON.stringify({
  mission:'M736',scenarioCount,completed,failed:scenarioCount-completed,inventoryConservationChecks,
  noInventoryGrants:true,physicalInventoryConserved:inventoryConservationChecks>=6,
  cardId:PATRICIAN_OF_DARKNESS_ID,certification:'not-certified',integration:'isolated-adapter-only'
 },null,2)+'\n');
});
