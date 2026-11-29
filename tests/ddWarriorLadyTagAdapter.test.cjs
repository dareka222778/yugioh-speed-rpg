'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createTagDuel,tagInventory,publicTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {rulesFor}=require('../dist/rulesProfile');
const adapter=require('../dist/ddWarriorLadyTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',10);
const spellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field!==true).slice(0,6);
const trapIds=unique('trap',6);
const fieldSpellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,10);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);
assert.equal(fieldSpellIds.length,1);assert.equal(fusionIds.length,5);
const deck=[...monsterIds.slice(0,8),...spellIds.slice(0,5),...fieldSpellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={source:monsterIds[0],enemy:monsterIds[1],other:monsterIds[2],extra:monsterIds[3]};
const definitions={
 [fixture.source]:{kind:'monster',effect:'dd-warrior-lady'}
};
function lookup(id){return definitions[id];}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m724-dd-warrior-lady'});
 return adapter.createDdWarriorLadySession(duel,lookup,isNegated);
}
function holder(duel,seat){
 const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function deployFromOwnerToTeam(session,ownerSeat,team,id){
 const card=take(session.duel,ownerSeat,id),turn=session.duel.core.turn;
 const monster={...card,position:'atk',faceUp:true,entered:turn,lastSummonedTurn:turn,
  changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function eventFor(session,attacker,defender,eventId='m724-battle-event',sequence=1){
 session.duel.core.phase='battle';
 return {eventId,sequence,turn:session.duel.core.turn,activeSeat:session.duel.cursor,
  attackerUid:attacker.uid,defenderUid:defender.uid,step:'after-damage-calculation',damageCalculated:true};
}
function scenario(role='attacker',eventId='m724-scenario'){
 const session=setup();
 const attacker=deployFromOwnerToTeam(session,2,0,role==='attacker'?fixture.source:fixture.enemy);
 const defender=deployFromOwnerToTeam(session,3,1,role==='defender'?fixture.source:fixture.enemy);
 const source=role==='attacker'?attacker:defender,event=eventFor(session,attacker,defender,eventId);
 const plan=adapter.prepareDdWarriorLady(session,event,source.uid);
 return {session,attacker,defender,source,event,plan};
}
function inventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}
function hands(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).hand.map(card=>card.uid).sort();return result;
}
function decks(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).deck.map(card=>card.uid).sort();return result;
}
function snapshot(duel){
 return {public:publicTagDuel(duel),inventory:inventory(duel),hands:hands(duel),decks:decks(duel),
  lp:duel.core.players.map(player=>player.lp),
  monsters:duel.core.players.map(player=>player.monsters.map(card=>card.uid).sort()),
  graves:duel.core.players.map(player=>player.grave.map(card=>card.uid).sort()),
  banished:duel.core.players.map(player=>(player.banished||[]).map(card=>card.uid).sort()),
  backrow:duel.core.players.map(player=>player.backrow.map(card=>card.uid).sort()),
  fields:duel.core.players.map(player=>player.field?.uid||null)};
}
function moveMonsterToGrave(duel,team,uid){
 const player=duel.core.players[team],index=player.monsters.findIndex(card=>card.uid===uid);
 assert.notEqual(index,-1);const [card]=player.monsters.splice(index,1);
 player.grave.push({uid:card.uid,id:card.id});synchronizeCardLifetimes(duel.core);
}
function reenterMonster(duel,fromTeam,toTeam,uid){
 const source=duel.core.players[fromTeam],index=source.grave.findIndex(card=>card.uid===uid);
 assert.notEqual(index,-1);const [card]=source.grave.splice(index,1);
 duel.core.players[toTeam].monsters.push({...card,position:'atk',faceUp:true,entered:duel.core.turn,
  lastSummonedTurn:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:fromTeam});
 synchronizeCardLifetimes(duel.core);
}
let scenarioCount=0,completed=0,inventoryChecks=0;
function check(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}

check('D.D. Warrior Lady tem identidade oficial e continua fora do catálogo engine-v9',()=>{
 assert.equal(adapter.DD_WARRIOR_LADY_ID,'07572887');
 assert.equal(getDuelCard(adapter.DD_WARRIOR_LADY_ID),undefined);
 assert.equal(enabledCardIds.includes(adapter.DD_WARRIOR_LADY_ID),false);
 assert.ok(enabledCardIds.includes('37043180')); // D.D. Warrior já certificado.
 assert.ok(enabledCardIds.includes('70074904')); // D.D. Assailant já certificado.
});

check('somente o evento posterior ao cálculo de dano pode preparar o efeito',()=>{
 const session=setup(),source=deployFromOwnerToTeam(session,2,0,fixture.source);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.enemy);
 const event=eventFor(session,source,defender,'invalid-damage-step');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,{...event,step:'damage'},source.uid),/após o cálculo de dano/);
 assert.throws(()=>adapter.prepareDdWarriorLady(session,{...event,damageCalculated:false},source.uid),/após o cálculo de dano/);
});

check('a fonte pode ser o atacante',()=>{
 const {plan}=scenario('attacker','attacker-source');
 assert.equal(plan.sourceUid,plan.sourceBinding.uid);
 assert.equal(plan.opponentUid,plan.opponentBinding.uid);
 assert.equal(plan.sourceTeam,0);assert.equal(plan.opponentTeam,1);
});

check('a fonte também pode ser o defensor que foi atacado',()=>{
 const {plan}=scenario('defender','defender-source');
 assert.equal(plan.sourceTeam,1);assert.equal(plan.opponentTeam,0);
});

check('o assento ativo precisa corresponder à Battle Phase',()=>{
 const session=setup(),source=deployFromOwnerToTeam(session,2,0,fixture.source);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.enemy);
 const event=eventFor(session,source,defender,'wrong-active-seat');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,{...event,activeSeat:0},source.uid),/assento ativo/);
});

check('o turno do evento precisa ser o turno atual',()=>{
 const session=setup(),source=deployFromOwnerToTeam(session,2,0,fixture.source);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.enemy);
 const event=eventFor(session,source,defender,'wrong-turn');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,{...event,turn:event.turn+1},source.uid),/após o cálculo de dano/);
});

check('a fonte precisa ser uma das duas instâncias que batalharam',()=>{
 const session=setup(),attacker=deployFromOwnerToTeam(session,2,0,fixture.source);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.enemy);
 const unrelated=deployFromOwnerToTeam(session,2,0,fixture.other);
 const event=eventFor(session,attacker,defender,'unrelated-source');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,event,unrelated.uid),/participou da batalha/);
});

check('atacante e defensor precisam pertencer a equipes adversárias',()=>{
 const session=setup(),attacker=deployFromOwnerToTeam(session,2,0,fixture.source);
 const ally=deployFromOwnerToTeam(session,0,0,fixture.enemy);
 const event=eventFor(session,attacker,ally,'same-team');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,event,attacker.uid),/monstros adversários/);
});

check('o atacante precisa pertencer à equipe cujo turno está ativo',()=>{
 const session=setup(),attacker=deployFromOwnerToTeam(session,3,1,fixture.enemy);
 const defender=deployFromOwnerToTeam(session,2,0,fixture.source);
 const event=eventFor(session,attacker,defender,'wrong-active-team');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,event,defender.uid),/monstros adversários/);
});

check('a fonte precisa estar face-up e não pode ser ficha',()=>{
 const session=setup(),source=deployFromOwnerToTeam(session,2,0,fixture.source);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.enemy);
 source.faceUp=false;
 const event=eventFor(session,source,defender,'face-down-source');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,event,source.uid),/participantes precisam estar revelados/);
});

check('uma fonte que não é D.D. Warrior Lady não arma o efeito',()=>{
 const session=setup(),attacker=deployFromOwnerToTeam(session,2,0,fixture.enemy);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.other);
 const event=eventFor(session,attacker,defender,'wrong-card-source');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,event,attacker.uid),/instância D.D. Warrior Lady/);
});

check('uma fonte negada não arma o efeito',()=>{
 const session=setup(2,()=>true);
 const source=deployFromOwnerToTeam(session,2,0,fixture.source);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.enemy);
 const event=eventFor(session,source,defender,'negated-at-prepare');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,event,source.uid),/efeito de D.D. Warrior Lady está negado/);
});

check('preparar o efeito não altera cartas, mãos, Decks, PV ou layout público',()=>{
 const {session,source,event}=scenario(),before=snapshot(session.duel);
 adapter.prepareDdWarriorLady(session,event,source.uid);
 assert.deepEqual(snapshot(session.duel),before);
});

check('a resolução produz a instrução banish-both e roteia pelos proprietários físicos',()=>{
 const session=setup();
 const attacker=deployFromOwnerToTeam(session,2,0,fixture.enemy);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.source);
 const event=eventFor(session,attacker,defender,'owner-routing');
 const plan=adapter.prepareDdWarriorLady(session,event,defender.uid);
 const before=snapshot(session.duel),result=adapter.resolveDdWarriorLady(session,event.eventId,true,false);
 assert.equal(result.status,'resolved');assert.equal(result.operation,'banish-both');
 assert.equal(result.sourceOwnerSeat,3);assert.equal(result.opponentOwnerSeat,2);
 assert.equal(result.sourceTeam,1);assert.equal(result.opponentTeam,0);
 assert.deepEqual(snapshot(session.duel),before);inventoryChecks++;
 assert.equal(plan.sourceOwnerSeat,3);
});

check('a decisão opcional pode ser recusada sem banir nenhum participante',()=>{
 const {session,source,event}=scenario('attacker','optional-decline'),before=snapshot(session.duel);
 const result=adapter.resolveDdWarriorLady(session,event.eventId,false,false);
 assert.equal(result.status,'declined');assert.equal(result.operation,undefined);
 assert.deepEqual(snapshot(session.duel),before);inventoryChecks++;
});

check('a negação na resolução cancela a instrução de banimento',()=>{
 let negated=false;const session=setup(2,()=>negated);
 const source=deployFromOwnerToTeam(session,2,0,fixture.source);
 const defender=deployFromOwnerToTeam(session,3,1,fixture.enemy);
 const event=eventFor(session,source,defender,'negated-at-resolution');
 adapter.prepareDdWarriorLady(session,event,source.uid);negated=true;
 const before=snapshot(session.duel),result=adapter.resolveDdWarriorLady(session,event.eventId,true,false);
 assert.equal(result.status,'effect-negated');assert.equal(result.operation,undefined);
 assert.deepEqual(snapshot(session.duel),before);inventoryChecks++;
});

check('a fonte que deixa o campo não é substituída',()=>{
 const {session,source,event}=scenario('attacker','source-lost');
 moveMonsterToGrave(session.duel,0,source.uid);
 const result=adapter.resolveDdWarriorLady(session,event.eventId);
 assert.equal(result.status,'source-lost');assert.equal(result.operation,undefined);
});

check('o alvo que deixa o campo não é redirecionado a outro monstro',()=>{
 const {session,source,defender,event}=scenario('attacker','target-lost');
 moveMonsterToGrave(session.duel,1,defender.uid);
 const replacement=deployFromOwnerToTeam(session,3,1,fixture.other);
 const result=adapter.resolveDdWarriorLady(session,event.eventId);
 assert.equal(result.status,'target-lost');assert.equal(result.opponentUid,defender.uid);
 assert.notEqual(result.opponentUid,replacement.uid);
});

check('uma instância que sai e retorna com o mesmo UID fica obsoleta',()=>{
 const {session,source,defender,event}=scenario('attacker','target-epoch');
 moveMonsterToGrave(session.duel,1,defender.uid);
 reenterMonster(session.duel,1,1,defender.uid);
 const result=adapter.resolveDdWarriorLady(session,event.eventId);
 assert.equal(result.status,'target-lost');
});

check('uma mudança de controle/equipe invalida o binding sem retarget',()=>{
 const {session,source,defender,event}=scenario('attacker','target-control-change');
 const index=session.duel.core.players[1].monsters.findIndex(card=>card.uid===defender.uid);
 const [card]=session.duel.core.players[1].monsters.splice(index,1);
 session.duel.core.players[0].monsters.push(card);synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveDdWarriorLady(session,event.eventId);
 assert.equal(result.status,'target-lost');
});

check('a fonte que sai e retorna com o mesmo UID fica obsoleta',()=>{
 const {session,source,event}=scenario('attacker','source-epoch');
 moveMonsterToGrave(session.duel,0,source.uid);
 reenterMonster(session.duel,0,0,source.uid);
 const result=adapter.resolveDdWarriorLady(session,event.eventId);
 assert.equal(result.status,'source-lost');
});

check('a janela fica obsoleta se o turno ou a fase mudar antes da resolução',()=>{
 const {session,source,event}=scenario('attacker','stale-window');
 session.duel.core.phase='main';
 const result=adapter.resolveDdWarriorLady(session,event.eventId);
 assert.equal(result.status,'stale-window');
});

check('o mesmo evento não pode ser reutilizado com outra fonte',()=>{
 const {session,source,attacker,defender,event}=scenario('attacker','duplicate-event');
 assert.throws(()=>adapter.prepareDdWarriorLady(session,event,defender.uid),/payload diferente/);
});

check('a resolução é idempotente e não aceita replay com decisão divergente',()=>{
 const {session,event}=scenario('attacker','idempotent');
 const first=adapter.resolveDdWarriorLady(session,event.eventId,true,false);
 const replay=adapter.resolveDdWarriorLady(session,event.eventId,true,false);
 assert.equal(first.status,'resolved');assert.equal(replay.status,'duplicate');
 assert.throws(()=>adapter.resolveDdWarriorLady(session,event.eventId,false,false),/decisão original/);
});

check('a sessão JSON restaurada preserva o plano e a resolução idempotente',()=>{
 const {session,event}=scenario('attacker','json-restore');
 const restored=JSON.parse(JSON.stringify(session));
 restored.lookup=lookup;restored.isNegated=()=>false;
 const first=adapter.resolveDdWarriorLady(restored,event.eventId,true,false);
 const replay=adapter.resolveDdWarriorLady(restored,event.eventId,true,false);
 assert.equal(first.status,'resolved');assert.equal(replay.status,'duplicate');
});

check('a Field Zone é independente das três Spell/Trap Zones',()=>{
 const session=setup(),field=take(session.duel,3,fieldSpellIds[0]);
 session.duel.core.players[1].field={...field,setTurn:session.duel.core.turn,faceUp:false};
 for(const id of trapIds.slice(0,3)){
  const card=take(session.duel,3,id);
  session.duel.core.players[1].backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 assert.doesNotThrow(()=>adapter.createDdWarriorLadySession(session.duel,lookup));
});

check('quatro monstros excedem as três Monster Zones da equipe',()=>{
 const session=setup();
 for(let i=0;i<4;i++){
  const card=take(session.duel,2,monsterIds[i]),turn=session.duel.core.turn;
  session.duel.core.players[0].monsters.push({...card,position:'atk',faceUp:true,entered:turn,
   lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:0});
 }
 assert.throws(()=>adapter.createDdWarriorLadySession(session.duel,lookup),/limite de zonas/);
});

check('quatro cartas na Backrow excedem as três Spell/Trap Zones da equipe',()=>{
 const session=setup();
 for(let i=0;i<4;i++){
  const card=take(session.duel,3,trapIds[i]);
  session.duel.core.players[1].backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 assert.throws(()=>adapter.createDdWarriorLadySession(session.duel,lookup),/limite de zonas/);
});

check('sete cartas na mão durante a Battle Phase são permitidas até a End Phase',()=>{
 const session=setup();
 for(const id of monsterIds.slice(4,6)){
  const card=take(session.duel,2,id);session.duel.core.players[0].hand.push(card);
 }
 synchronizeCardLifetimes(session.duel.core);
 assert.doesNotThrow(()=>adapter.createDdWarriorLadySession(session.duel,lookup));
});

check('o Deck físico de 19 cartas é rejeitado',()=>{
 const session=setup();const held=holder(session.duel,2);
 held.deck.pop();
 assert.throws(()=>adapter.createDdWarriorLadySession(session.duel,lookup),/Deck Principal físico fora de 20–30/);
});

check('o Deck físico de 31 cartas é rejeitado',()=>{
 const session=setup(),held=holder(session.duel,2);
 const additions=enabledCardIds.filter(id=>!deck.includes(id)&&!engineCard(id)?.fusion).slice(0,11);
 assert.equal(additions.length,11);
 additions.forEach((id,index)=>held.deck.push({uid:'m2:extra-deck-card-'+index,id}));
 assert.throws(()=>adapter.createDdWarriorLadySession(session.duel,lookup),/Deck Principal físico fora de 20–30|limite de zonas/);
});

check('seis cartas no Extra Deck são rejeitadas',()=>{
 const session=setup(),held=holder(session.duel,2),sample=held.extra[0];
 held.extra.push({...sample,uid:'m2:extra-deck-card-6'});
 assert.throws(()=>adapter.createDdWarriorLadySession(session.duel,lookup),/limite de zonas|Deck Adicional físico excedeu cinco/);
});

check('a sequência dos eventos deve ser estritamente crescente',()=>{
 const {session,source,event}=scenario('attacker','sequence-first');
 adapter.prepareDdWarriorLady(session,event,source.uid);
 const next={...event,eventId:'sequence-second',sequence:1};
 assert.throws(()=>adapter.prepareDdWarriorLady(session,next,source.uid),/após o cálculo de dano/);
});

check('a resolução conserva o inventário físico e as quatro mãos privadas',()=>{
 const {session,source,event}=scenario('attacker','conservation'),before=snapshot(session.duel);
 const result=adapter.resolveDdWarriorLady(session,event.eventId,true,false);
 assert.equal(result.operation,'banish-both');
 assert.deepEqual(snapshot(session.duel),before);inventoryChecks++;
});

after(()=>{
 const root=path.resolve(__dirname,'..');
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9/manifest.json'),'utf8'));
 const revision=manifest.revisions.find(item=>item.id===manifest.current);
 if(!revision)throw new Error('Revisão atual do catálogo ausente.');
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9',revision.file),'utf8'));
 const ids=new Set(catalog.cards.map(card=>String(card.id)));
 const evidence={
  mission:'M724',passed:completed===scenarioCount,scenarioCount,completed,
  verifiedCards:completed===scenarioCount?1:0,cardIds:[adapter.DD_WARRIOR_LADY_ID],
  certifiedCardsBefore:catalog.cards.length,certifiedCardsAfter:catalog.cards.length,
  newCertifications:0,inventoryGrants:0,catalogRevision:manifest.current,
  cardsAbsentFromEngineCatalog:!ids.has(adapter.DD_WARRIOR_LADY_ID),
  inventoryConservedChecks:inventoryChecks,
  integratedIntoCentralResolver:false,discordLiveValidated:false,productionChanged:false
 };
 fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
 fs.writeFileSync(path.join(root,'artifacts','m724-dd-warrior-lady-results.json'),JSON.stringify(evidence,null,2)+'\n');
});
