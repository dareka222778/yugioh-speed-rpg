'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/abyssSoldierTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||card.field)return false;
  const name=card.englishName||card.name||id;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const waterIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='monster'&&engineCard(id)?.attribute==='WATER'&&!engineCard(id)?.fusion);
const sourceId=waterIds[0],discardId=waterIds[1];
const otherMonsterIds=unique('monster',12).filter(id=>id!==sourceId&&id!==discardId);
const spellIds=unique('spell',5);
const trapIds=unique('trap',6);
const fieldId=enabledCardIds.find(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true);
const fusionIds=enabledCardIds.filter(id=>engineCard(id)?.fusion).slice(0,5);
assert.ok(sourceId&&discardId&&waterIds[2]&&sourceId!==discardId);
assert.equal(spellIds.length,5);assert.equal(trapIds.length,6);assert.ok(fieldId);assert.equal(fusionIds.length,5);
const deck=[sourceId,discardId,waterIds[2],...otherMonsterIds.slice(0,5),...spellIds,fieldId,...trapIds];
assert.equal(deck.length,20);
const lookup=id=>{
 if(id===sourceId)return {kind:'monster',attribute:'WATER',effect:'abyss-soldier'};
 const card=engineCard(id);
 return card?{kind:card.kind,attribute:card.attribute,fusion:!!card.fusion,field:!!card.field}:undefined;
};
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
function handCard(duel,seat,id){
 const held=holder(duel,seat);
 const existing=held.hand.find(card=>card.id===id);
 if(existing)return existing;
 const index=held.deck.findIndex(card=>card.id===id);
 if(index<0)throw new Error('WATER cost fixture missing from hand/deck: '+seat+'/'+id);
 const [card]=held.deck.splice(index,1);held.hand.push(card);return card;
}
function setup(first=0,isNegated=()=>false,seed='default'){
 const players=[0,1,2,3].map(i=>({id:'m733-seat-'+i,name:'M733 Seat '+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m733-'+seed});
 return adapter.createAbyssSoldierSession(duel,lookup,isNegated);
}
function deploy(session,ownerSeat,team,id,faceUp=true){
 const card=take(session.duel,ownerSeat,id);
 const monster={...card,faceUp,position:'atk',entered:1,changed:1,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);
 return monster;
}
function setField(session,ownerSeat,team=1){
 const card=take(session.duel,ownerSeat,fieldId);
 session.duel.core.players[team].field={...card,faceUp:true,setTurn:1};
 synchronizeCardLifetimes(session.duel.core);
 return card;
}
function inventory(duel){
 return new Map(tagInventory(duel).filter(c=>c.entityKind!=='token').map(c=>[c.uid,c.id]));
}
function hands(duel){
 return [0,1,2,3].map(seat=>holder(duel,seat).hand.map(c=>c.uid).sort());
}
function assertConserved(duel,before){
 const after=inventory(duel);assert.equal(after.size,before.size);
 for(const [uid,id] of before)assert.equal(after.get(uid),id);
}
function mainPhase(session,team=0){
 session.duel.core.current=team;session.duel.core.phase='main';
 session.duel.core.pending={kind:'none'};session.duel.core.chain=[];
 session.duel.core.damageStep=false;
}
function removeMonsterToOwnerHand(session,monster){
 const team=monster.owner??0;
 const list=session.duel.core.players[team].monsters,index=list.findIndex(c=>c.uid===monster.uid);
 assert.notEqual(index,-1);const [card]=list.splice(index,1);
 holder(session.duel,Number(card.uid[1])).hand.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(session.duel.core);
}

test('identidade, CID e texto Once Per Turn do Abyss Soldier',()=>{
 assert.equal(adapter.ABYSS_SOLDIER_ID,'18318842');
 assert.equal(adapter.ABYSS_SOLDIER_KONAMI_CID,5927);
 assert.equal(adapter.defaultAbyssSoldierLookup(adapter.ABYSS_SOLDIER_ID).effect,'abyss-soldier');
 assert.equal(adapter.defaultAbyssSoldierLookup('99999999'),undefined);
});

test('descarta exatamente um WATER da mão privada ativa como custo antes da resposta',()=>{
 const session=setup(),source=deploy(session,0,0,sourceId),target=deploy(session,3,1,otherMonsterIds[0]);
 const discard=handCard(session.duel,0,discardId),before=inventory(session.duel),beforeHands=hands(session.duel);
 const activated=adapter.activateAbyssSoldier(session,source.uid,discard.uid,target.uid,'m733-cost');
 assert.equal(activated.result.costPaid,true);
 assert.ok(activated.session.duel.core.players[0].grave.some(c=>c.uid===discard.uid));
 assert.equal(holder(activated.session.duel,0).hand.some(c=>c.uid===discard.uid),false);
 const expected=beforeHands.map(x=>[...x]);expected[0]=expected[0].filter(uid=>uid!==discard.uid);
 assert.deepEqual(hands(activated.session.duel),expected);
 assertConserved(activated.session.duel,before);
});

test('carta controlada pela equipe adversária retorna à mão privada do proprietário físico inativo',()=>{
 const session=setup(),source=deploy(session,0,0,sourceId),target=deploy(session,3,1,otherMonsterIds[0]);
 const discard=take(session.duel,0,discardId),before=inventory(session.duel);
 const activated=adapter.activateAbyssSoldier(session,source.uid,discard.uid,target.uid,'m733-owner');
 const resolved=adapter.resolveAbyssSoldier(activated.session,'m733-owner');
 assert.equal(resolved.result.effectApplied,true);assert.equal(resolved.result.recipientSeat,3);
 assert.ok(holder(resolved.session.duel,3).hand.some(c=>c.uid===target.uid));
 assert.ok(!holder(resolved.session.duel,1).hand.some(c=>c.uid===target.uid));
 assertConserved(resolved.session.duel,before);
});

test('Field Zone é alvo válido e retorna ao proprietário sem ocupar a backrow',()=>{
 const session=setup(),source=deploy(session,0,0,sourceId),field=setField(session,3,1);
 const discard=take(session.duel,0,discardId);
 const activated=adapter.activateAbyssSoldier(session,source.uid,discard.uid,field.uid,'m733-field');
 assert.equal(activated.result.targetZone,'field');
 const resolved=adapter.resolveAbyssSoldier(activated.session,'m733-field');
 assert.equal(resolved.result.effectApplied,true);
 assert.equal(resolved.session.duel.core.players[1].field,undefined);
 assert.ok(holder(resolved.session.duel,3).hand.some(c=>c.uid===field.uid));
 assert.equal(resolved.session.duel.core.players[1].backrow.length,0);
});

test('o efeito resolve se o Abyss Soldier deixa o campo após a ativação',()=>{
 const session=setup(),source=deploy(session,0,0,sourceId),target=deploy(session,3,1,otherMonsterIds[0]);
 const discard=take(session.duel,0,discardId);
 const activated=adapter.activateAbyssSoldier(session,source.uid,discard.uid,target.uid,'m733-source-leaves');
 removeMonsterToOwnerHand(activated.session,source);
 const resolved=adapter.resolveAbyssSoldier(activated.session,'m733-source-leaves');
 assert.equal(resolved.result.sourceStillOnFieldAtResolution,false);
 assert.equal(resolved.result.sourceActivationNegated,false);
 assert.equal(resolved.result.effectApplied,true);
 assert.ok(holder(resolved.session.duel,3).hand.some(c=>c.uid===target.uid));
});

test('negação da ativação preserva o custo e não devolve o alvo',()=>{
 let negated='';
 const session=setup(0,(_core,uid)=>uid===negated,'negated');
 const source=deploy(session,0,0,sourceId),target=deploy(session,3,1,otherMonsterIds[0]);
 const discard=take(session.duel,0,discardId);
 const activated=adapter.activateAbyssSoldier(session,source.uid,discard.uid,target.uid,'m733-negated');
 negated=source.uid;
 const resolved=adapter.resolveAbyssSoldier(activated.session,'m733-negated');
 assert.equal(resolved.result.status,'effect-negated');
 assert.equal(resolved.result.effectApplied,false);
 assert.ok(resolved.session.duel.core.players[0].grave.some(c=>c.uid===discard.uid));
 assert.ok(resolved.session.duel.core.players[1].monsters.some(c=>c.uid===target.uid));
});

test('alvo que muda de zona antes da resolução não é devolvido uma segunda vez',()=>{
 const session=setup(),source=deploy(session,0,0,sourceId),target=deploy(session,3,1,otherMonsterIds[0]);
 const discard=take(session.duel,0,discardId);
 const activated=adapter.activateAbyssSoldier(session,source.uid,discard.uid,target.uid,'m733-target-moved');
 const list=activated.session.duel.core.players[1].monsters,index=list.findIndex(c=>c.uid===target.uid);
 const [moved]=list.splice(index,1);holder(activated.session.duel,3).hand.push({uid:moved.uid,id:moved.id});
 synchronizeCardLifetimes(activated.session.duel.core);
 const resolved=adapter.resolveAbyssSoldier(activated.session,'m733-target-moved');
 assert.equal(resolved.result.status,'target-moved');
 assert.equal(resolved.result.effectApplied,false);
 assert.equal(holder(resolved.session.duel,3).hand.filter(c=>c.uid===target.uid).length,1);
});

test('Once Per Turn é por cópia física e continua consumido mesmo após resolução',()=>{
 const session=setup(),source=deploy(session,0,0,sourceId),target=deploy(session,3,1,otherMonsterIds[0]);
 const discard=take(session.duel,0,discardId);
 const activated=adapter.activateAbyssSoldier(session,source.uid,discard.uid,target.uid,'m733-once');
 const resolved=adapter.resolveAbyssSoldier(activated.session,'m733-once');
 assert.equal(resolved.result.effectApplied,true);
 const secondTarget=deploy(resolved.session,3,1,otherMonsterIds[1]);
 const secondDiscard=handCard(resolved.session.duel,0,waterIds[2]);
 assert.throws(()=>adapter.activateAbyssSoldier(resolved.session,source.uid,secondDiscard.uid,secondTarget.uid,'m733-once-2'),/Once Per Turn/);
});

test('mão pode passar de seis durante a resolução; descarte só ocorre na End Phase',()=>{
 const session=setup(),source=deploy(session,0,0,sourceId),target=deploy(session,3,1,otherMonsterIds[0]);
 const discard=take(session.duel,0,discardId);
 const extra=take(session.duel,3,otherMonsterIds[2],['deck']);
 holder(session.duel,3).hand.push(extra);
 assert.equal(holder(session.duel,3).hand.length,6);
 const activated=adapter.activateAbyssSoldier(session,source.uid,discard.uid,target.uid,'m733-hand-limit');
 const resolved=adapter.resolveAbyssSoldier(activated.session,'m733-hand-limit');
 assert.equal(holder(resolved.session.duel,3).hand.length,7);
 assert.ok(holder(resolved.session.duel,3).hand.some(c=>c.uid===target.uid));
});
