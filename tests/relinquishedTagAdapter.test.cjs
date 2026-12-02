'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/relinquishedTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',12);
const spellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field!==true).slice(0,6);
const trapIds=unique('trap',6);
const fieldSpellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,12);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);
assert.equal(fieldSpellIds.length,1);assert.equal(fusionIds.length,5);
const deck=[...monsterIds.slice(0,8),...spellIds.slice(0,5),...fieldSpellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={relinquished:monsterIds[0],thousand:monsterIds[1],ally:monsterIds[2],enemy:monsterIds[3]};
const definitions={
 [fixture.relinquished]:{kind:'monster',effect:'relinquished'},
 [fixture.thousand]:{kind:'monster',effect:'thousand-eyes-restrict'}
};
function lookup(id){return definitions[id];}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function take(duel,seat,id,zones=['hand','deck']){
 const held=holder(duel,seat);
 for(const zone of zones){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function setup(first=2,isNegated=()=>false,canAffect=()=>true){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m726-relinquished'});
 return adapter.createRelinquishedSession(duel,lookup,isNegated,canAffect);
}
function deploy(session,ownerSeat,team,id,faceUp=true,position='atk'){
 const card=take(session.duel,ownerSeat,id,['hand','deck']);
 const turn=session.duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);
 return monster;
}
function eventBase(session,eventId,sequence=1,activeSeat=session.duel.cursor){
 return {eventId,sequence,turn:session.duel.core.turn,activeSeat};
}
function declare(session,source,target,eventId='m726-absorb',sequence=1){
 return adapter.declareRelinquishedAbsorption(session,{
  ...eventBase(session,eventId,sequence),sourceUid:source.uid,targetUid:target.uid
 });
}
function resolve(session,eventId='m726-absorb',options={}){
 return adapter.resolveRelinquishedAbsorption(session,eventId,options);
}
function inventory(session){
 return [...tagInventory(session.duel),...session.equipped.map(entry=>entry.card)]
  .filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}
function privateState(duel){
 const result={};
 for(let seat=0;seat<4;seat++){
  const held=holder(duel,seat);
  result[seat]={deck:held.deck.map(c=>c.uid).sort(),hand:held.hand.map(c=>c.uid).sort(),extra:(held.extra||[]).map(c=>c.uid).sort()};
 }
 return result;
}
function fillBackrow(session,team=0,count=3){
 for(let i=0;i<count;i++){
  const seat=session.duel.active[team];
  const id=i%2===0?spellIds[i]:trapIds[i];
  const card=take(session.duel,seat,id,['hand','deck']);
  session.duel.core.players[team].backrow.push({...card,setTurn:session.duel.core.turn,faceUp:true});
 }
}
function setField(session,team=0){
 const seat=session.duel.active[team],card=take(session.duel,seat,fieldSpellIds[0],['hand','deck']);
 session.duel.core.players[team].field={...card,setTurn:session.duel.core.turn,faceUp:true};
}

test('lookup padrão reconhece exatamente Relinquished e Thousand-Eyes Restrict',()=>{
 assert.deepEqual(adapter.defaultRelinquishedLookup(adapter.RELINQUISHED_ID),{kind:'monster',effect:'relinquished'});
 assert.deepEqual(adapter.defaultRelinquishedLookup(adapter.THOUSAND_EYES_RESTRICT_ID),{kind:'monster',effect:'thousand-eyes-restrict'});
 assert.equal(adapter.defaultRelinquishedLookup('99999999'),undefined);
 assert.equal(adapter.RELINQUISHED_KONAMI_CID,4737);
 assert.equal(adapter.THOUSAND_EYES_RESTRICT_KONAMI_CID,4740);
});

test('regras aceitam Deck 20–30, Extra 5 e mão temporária acima de seis antes da End Phase',()=>{
 const session=setup();
 const held=holder(session.duel,0);
 while(held.hand.length<7)held.hand.push(held.deck.pop());
 assert.equal(held.hand.length,7);
 assert.doesNotThrow(()=>adapter.assertRelinquishedRules(session));
});

test('Relinquished absorve monstro do oponente, copia ATK/DEF e conserva UID/inventário',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy);
 const before=inventory(session),privateBefore=privateState(session.duel);
 const expectedAtk=engineCard(target.id).atk,expectedDef=engineCard(target.id).defense;
 assert.equal(declare(session,source,target).status,'pending');
 const result=resolve(session);
 assert.equal(result.status,'equipped');
 assert.equal(result.effect,'relinquished');
 assert.equal(result.targetId,target.id);
 assert.equal(result.targetRevealed,true);
 assert.equal(result.atkAfter,expectedAtk);
 assert.equal(result.defAfter,expectedDef);
 assert.equal(session.duel.core.players[1].monsters.some(m=>m.uid===target.uid),false);
 assert.equal(session.equipped.length,1);
 assert.equal(adapter.getRelinquishedEquip(session,source.uid).uid,target.uid);
 assert.equal(engineCard(source.id).atk+source.atkBoost,expectedAtk);
 assert.equal(engineCard(source.id).defense+source.defBoost,expectedDef);
 assert.deepEqual(inventory(session),before);
 assert.deepEqual(privateState(session.duel),privateBefore);
 assert.doesNotThrow(()=>adapter.assertRelinquishedRules(session));
});

test('absorção é limitada a um monstro e uma ativação por turno por fonte',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const first=deploy(session,1,1,fixture.enemy);
 const second=deploy(session,3,1,monsterIds[4]);
 assert.equal(declare(session,source,first).status,'pending');
 assert.equal(resolve(session).status,'equipped');
 const repeated=declare(session,source,second,'m726-second',2);
 assert.equal(repeated.status,'once-per-turn');
 assert.equal(session.equipped.length,1);
 assert.equal(session.duel.core.players[1].monsters.some(m=>m.uid===second.uid),true);
});

test('Thousand-Eyes Restrict bloqueia ataque e mudança de posição dos outros monstros, não os próprios',()=>{
 let negatedUid;
 const session=setup(2,(duel,uid)=>uid===negatedUid);
 const restrict=deploy(session,0,0,fixture.thousand);
 const ally=deploy(session,2,0,fixture.ally);
 const enemy=deploy(session,1,1,fixture.enemy);
 negatedUid='';
 assert.equal(adapter.canDeclareRelinquishedAttack(session,restrict.uid),true);
 assert.equal(adapter.canChangeRelinquishedBattlePosition(session,restrict.uid),true);
 assert.equal(adapter.canDeclareRelinquishedAttack(session,ally.uid),false);
 assert.equal(adapter.canChangeRelinquishedBattlePosition(session,ally.uid),false);
 assert.equal(adapter.canDeclareRelinquishedAttack(session,enemy.uid),false);
 assert.equal(adapter.canChangeRelinquishedBattlePosition(session,enemy.uid),false);
 negatedUid=restrict.uid;
 assert.equal(adapter.canDeclareRelinquishedAttack(session,ally.uid),true);
 assert.equal(adapter.canChangeRelinquishedBattlePosition(session,enemy.uid),true);
});

test('Relinquished substitui a própria destruição em batalha e reflete dano recebido ao oponente',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy);
 const before=inventory(session);
 assert.equal(declare(session,source,target).status,'pending');
 assert.equal(resolve(session).status,'equipped');
 const opponentBefore=session.duel.core.players[1].lp;
 const battle=adapter.resolveRelinquishedBattle(session,{
  ...eventBase(session,'m726-battle',2),sourceUid:source.uid,
  damageToController:400,sourceWouldBeDestroyed:true
 });
 assert.equal(battle.status,'battle-resolved');
 assert.equal(battle.reflectedDamage,400);
 assert.equal(battle.sourceSurvived,true);
 assert.equal(session.duel.core.players[1].lp,opponentBefore-400);
 assert.equal(session.duel.core.players[1].grave.some(c=>c.uid===target.uid),true);
 assert.equal(session.duel.core.players[0].monsters.some(m=>m.uid===source.uid),true);
 assert.equal(source.atkBoost,0);
 assert.equal(session.equipped.length,0);
 assert.deepEqual(inventory(session),before);
});

test('Thousand-Eyes Restrict também substitui destruição em batalha, mas não reflete dano',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.thousand);
 const target=deploy(session,1,1,fixture.enemy);
 assert.equal(declare(session,source,target).status,'pending');
 assert.equal(resolve(session).status,'equipped');
 const opponentBefore=session.duel.core.players[1].lp;
 const battle=adapter.resolveRelinquishedBattle(session,{
  ...eventBase(session,'m726-ter-battle',2),sourceUid:source.uid,
  damageToController:300,sourceWouldBeDestroyed:true
 });
 assert.equal(battle.status,'battle-resolved');
 assert.equal(battle.reflectedDamage,0);
 assert.equal(battle.sourceSurvived,true);
 assert.equal(session.duel.core.players[1].lp,opponentBefore);
 assert.equal(session.duel.core.players[1].grave.some(c=>c.uid===target.uid),true);
});

test('alvo face-down é revelado como Equip e contribui 0/0',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy,false,'def');
 assert.equal(declare(session,source,target).status,'pending');
 const result=resolve(session);
 assert.equal(result.status,'equipped');
 assert.equal(result.targetRevealed,true);
 assert.equal(result.atkAfter,0);
 assert.equal(result.defAfter,0);
 assert.equal(target.faceUp,false,'o alvo equipado permanece face-down');
 assert.equal(session.equipped[0].faceDownAtActivation,true);
});

test('negação na resolução não equipa o alvo e não altera as zonas privadas',()=>{
 let negated=false,sourceUid;
 const session=setup(2,(duel,uid)=>negated&&uid===sourceUid);
 const source=deploy(session,0,0,fixture.relinquished);
 sourceUid=source.uid;
 const target=deploy(session,1,1,fixture.enemy);
 const privateBefore=privateState(session.duel);
 assert.equal(declare(session,source,target).status,'pending');
 negated=true;
 const result=resolve(session);
 assert.equal(result.status,'effect-negated');
 assert.equal(session.equipped.length,0);
 assert.equal(session.duel.core.players[1].monsters.some(m=>m.uid===target.uid),true);
 assert.equal(source.effectUsedTurn,session.duel.core.turn);
 assert.deepEqual(privateState(session.duel),privateBefore);
});

test('target UID/epoch obsoleto entre ativação e resolução não é equipado',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy);
 assert.equal(declare(session,source,target).status,'pending');
 session.duel.core.players[1].monsters.splice(
  session.duel.core.players[1].monsters.findIndex(m=>m.uid===target.uid),1
 );
 session.duel.core.players[1].grave.push({uid:target.uid,id:target.id});
 synchronizeCardLifetimes(session.duel.core);
 const result=resolve(session);
 assert.equal(result.status,'target-lost');
 assert.equal(session.equipped.length,0);
 assert.equal(session.duel.core.players[1].grave.some(c=>c.uid===target.uid),true);
});

test('alvo da própria equipe é rejeitado',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const ally=deploy(session,2,0,fixture.ally);
 assert.equal(declare(session,source,ally).status,'invalid-target');
 assert.equal(session.equipped.length,0);
});

test('equip consome S/T Zone; Field Zone continua separada',()=>{
 const session=setup();
 fillBackrow(session,0,3);
 setField(session,0);
 assert.doesNotThrow(()=>adapter.assertRelinquishedRules(session));
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy);
 assert.equal(declare(session,source,target).status,'zone-full');
 assert.equal(session.equipped.length,0);
});

test('liberar o Equip envia a instância ao Cemitério do dono físico e restaura ATK/DEF',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy);
 assert.equal(declare(session,source,target).status,'pending');
 assert.equal(resolve(session).status,'equipped');
 const released=adapter.releaseRelinquishedEquip(session,{
  ...eventBase(session,'m726-release',2),sourceUid:source.uid,destination:'grave',cause:'source-left'
 });
 assert.equal(released.status,'released');
 assert.equal(session.duel.core.players[1].grave.some(c=>c.uid===target.uid),true);
 assert.equal(source.atkBoost,0);
 assert.equal(session.equipped.length,0);
});

test('replay de resolução e batalha é idempotente',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy);
 assert.equal(declare(session,source,target).status,'pending');
 assert.equal(resolve(session).status,'equipped');
 assert.equal(resolve(session).replayed,true);
 const event={...eventBase(session,'m726-replay-battle',2),sourceUid:source.uid,damageToController:100,sourceWouldBeDestroyed:false};
 assert.equal(adapter.resolveRelinquishedBattle(session,event).status,'battle-resolved');
 assert.equal(adapter.resolveRelinquishedBattle(session,event).replayed,true);
});

test('Deck Principal fora de 20–30 e Extra acima de cinco são rejeitados',()=>{
 const session=setup();
 session.duel.core.players[0].deck.pop();
 assert.throws(()=>adapter.assertRelinquishedRules(session),/Deck Principal físico/);
 const extra=setup();
 const card=extra.duel.core.players[0].extra[0];
 extra.duel.core.players[0].extra.push({...card,uid:card.uid+':overflow'});
 assert.throws(()=>adapter.assertRelinquishedRules(extra),/Deck Adicional físico|limite de zonas/);
});


test('negação da ativação libera a tentativa uma vez por turno',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const firstTarget=deploy(session,1,1,fixture.enemy);
 const secondTarget=deploy(session,3,1,monsterIds[4]);
 assert.equal(declare(session,source,firstTarget,'m726-activation-negated',1).status,'pending');
 assert.equal(resolve(session,'m726-activation-negated',{activationNegated:true}).status,'activation-negated');
 assert.equal(source.effectUsedTurn,undefined);
 assert.equal(declare(session,source,secondTarget,'m726-activation-retry',2).status,'pending');
});

test('fonte removida antes da resolução envia o alvo ao Cemitério do dono físico',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy);
 const before=inventory(session);
 assert.equal(declare(session,source,target,'m726-source-left',1).status,'pending');
 const sourceIndex=session.duel.core.players[0].monsters.findIndex(m=>m.uid===source.uid);
 session.duel.core.players[0].monsters.splice(sourceIndex,1);
 session.duel.core.players[0].grave.push({uid:source.uid,id:source.id});
 synchronizeCardLifetimes(session.duel.core);
 const result=resolve(session,'m726-source-left');
 assert.equal(result.status,'source-lost');
 assert.equal(session.duel.core.players[1].monsters.some(m=>m.uid===target.uid),false);
 assert.equal(session.duel.core.players[1].grave.some(c=>c.uid===target.uid),true);
 assert.equal(result.ownerSeat,1);
 assert.equal(result.ownerTeam,1);
 assert.deepEqual(inventory(session),before);
});

test('fonte virada face-down antes da resolução não recebe Equip e envia o alvo ao Cemitério',()=>{
 const session=setup();
 const source=deploy(session,0,0,fixture.relinquished);
 const target=deploy(session,1,1,fixture.enemy);
 assert.equal(declare(session,source,target,'m726-source-facedown',1).status,'pending');
 source.faceUp=false;
 synchronizeCardLifetimes(session.duel.core);
 const result=resolve(session,'m726-source-facedown');
 assert.equal(result.status,'source-lost');
 assert.equal(source.faceUp,false);
 assert.equal(session.duel.core.players[1].monsters.some(m=>m.uid===target.uid),false);
 assert.equal(session.duel.core.players[1].grave.some(c=>c.uid===target.uid),true);
});
