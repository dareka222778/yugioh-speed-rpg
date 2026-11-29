'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory,publicTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/paidSummonProcedureTagAdapter');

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
const monsterIds=unique('monster',12);
const spellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field!==true).slice(0,6);
const trapIds=unique('trap',6);
const fieldSpellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,12);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);
assert.equal(fieldSpellIds.length,1);assert.equal(fusionIds.length,5);
const deck=[...monsterIds.slice(0,8),...spellIds.slice(0,5),...fieldSpellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={tricky:monsterIds[0],stein:monsterIds[1],ally:monsterIds[2],enemy:monsterIds[3]};
const definitions={
 [fixture.tricky]:{kind:'monster',effect:'the-tricky'},
 [fixture.stein]:{kind:'monster',effect:'cyber-stein'}
};
function lookup(id){return definitions[id];}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m728-paid-summon'});
 return adapter.createPaidSummonSession(duel,lookup,isNegated);
}
function take(duel,seat,id,zones=['hand','deck','extra']){
 const held=holder(duel,seat);
 for(const zone of zones){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function deploy(session,ownerSeat,team,id,position='atk'){
 const card=take(session.duel,ownerSeat,id,['hand','deck']);
 const turn=session.duel.core.turn;
 const monster={...card,position,faceUp:true,entered:turn,lastSummonedTurn:turn,
  changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function readyTricky(session,seat=2){
 const held=holder(session.duel,seat),source=take(session.duel,seat,fixture.tricky,['hand','deck']);
 held.hand.push(source);
 let cost=held.hand.find(card=>card.uid!==source.uid);
 if(!cost){cost=take(session.duel,seat,fixture.ally,['deck']);held.hand.push(cost);}
 return {source,cost};
}
function eventBase(session,eventId,sequence=1,activeSeat=session.duel.cursor){
 return {eventId,sequence,turn:session.duel.core.turn,activeSeat};
}
function inventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}
function privateHands(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).hand.map(card=>card.uid).sort();return result;
}
function privateExtras(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=(holder(duel,seat).extra||[]).map(card=>card.uid).sort();return result;
}
function findMonster(duel,uid){
 return duel.core.players.flatMap(player=>player.monsters).find(card=>card.uid===uid);
}
function readyStein(session,ownerSeat=2,team=ownerSeat%2){
 return deploy(session,ownerSeat,team,fixture.stein,'atk');
}
function fusionFor(session,seat=session.duel.cursor,index=0){
 return holder(session.duel,seat).extra[index];
}
function executeTricky(session,source,cost,eventId='m728-tricky',sequence=1,overrides={}){
 return adapter.executeTheTricky(session,{
  ...eventBase(session,eventId,sequence),sourceUid:source.uid,discardUid:cost.uid,...overrides
 });
}
function executeStein(session,source,eventId='m728-stein',sequence=1,overrides={}){
 return adapter.executeCyberStein(session,{
  ...eventBase(session,eventId,sequence),sourceUid:source.uid,...overrides
 });
}

test('lookup default reconhece exatamente The Tricky e Cyber-Stein',()=>{
 assert.deepEqual(adapter.defaultPaidSummonLookup('14778250'),{kind:'monster',effect:'the-tricky'});
 assert.deepEqual(adapter.defaultPaidSummonLookup('69015963'),{kind:'monster',effect:'cyber-stein'});
 assert.equal(adapter.defaultPaidSummonLookup('99999999'),undefined);
});

test('regras do proprietário aceitam 20 cartas principais, Extra 5, zonas 3+3 e Field Zone separada',()=>{
 const session=setup();
 const player=session.duel.core.players[0],seat=2;
 for(let i=0;i<3;i++){
  const card=take(session.duel,seat,spellIds[i],['hand','deck']);
  player.backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 const field=take(session.duel,seat,fieldSpellIds[0],['hand','deck']);
 player.field={...field,setTurn:session.duel.core.turn,faceUp:true};
 assert.equal(player.backrow.length,3);assert.ok(player.field);
 assertPaidRules(session);
});

function assertPaidRules(session){adapter.assertPaidSummonRules(session.duel);}

test('mão com sete cartas na Main Phase não é descartada prematuramente',()=>{
 const session=setup(),held=holder(session.duel,2);
 for(let i=0;i<3;i++)held.hand.push(take(session.duel,2,monsterIds[i+4],['deck']));
 assert.equal(held.hand.length,7);
 assertPaidRules(session);
});

test('regra rejeita Deck Principal abaixo de 20',()=>{
 const session=setup();holder(session.duel,2).deck.pop();
 assert.throws(()=>assertPaidRules(session),/Deck Principal/);
});

test('regra rejeita quarta Monster Zone',()=>{
 const session=setup();
 for(let i=0;i<4;i++)deploy(session,2,0,monsterIds[i]);
 assert.throws(()=>assertPaidRules(session),/Monster Zones/);
});

test('regra rejeita quarta Spell/Trap Zone',()=>{
 const session=setup(),player=session.duel.core.players[0];
 for(let i=0;i<4;i++){
  const card=take(session.duel,2,spellIds[i],['hand','deck']);
  player.backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 assert.throws(()=>assertPaidRules(session),/Spell\/Trap Zones/);
});

test('regra rejeita sexto card físico no Extra Deck',()=>{
 const session=setup(),held=holder(session.duel,2),card=held.extra[0];
 held.extra.push({...card,uid:'m2:overflow-extra'});
 assert.throws(()=>assertPaidRules(session),/Extra Deck excedeu cinco/);
});

test('The Tricky descarta da mão do assento ativo e Invoca em Defesa',()=>{
 const session=setup(),{source,cost}=readyTricky(session,2),before=inventory(session.duel);
 const otherHands=privateHands(session.duel);
 const result=executeTricky(session,source,cost,'m728-tricky-def',1,{position:'def'});
 assert.equal(result.status,'summoned');assert.equal(result.position,'def');
 assert.equal(findMonster(session.duel,source.uid).position,'def');
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===cost.uid));
 assert.deepEqual(inventory(session.duel),before);
 const after=privateHands(session.duel);
 for(const seat of [0,1,3])assert.deepEqual(after[seat],otherHands[seat]);
});

test('The Tricky usa apenas a mão privada do assento ativo, nunca a do parceiro',()=>{
 const session=setup(),partner=holder(session.duel,0);
 const source=take(session.duel,0,fixture.tricky,['hand','deck']);partner.hand.push(source);
 const cost=holder(session.duel,0).hand.find(card=>card.uid!==source.uid);
 const before=inventory(session.duel);
 const result=executeTricky(session,source,cost,'m728-partner-hand');
 assert.equal(result.status,'source-lost');
 assert.deepEqual(inventory(session.duel),before);
});

test('The Tricky não aceita custo retirado da mão privada do parceiro',()=>{
 const session=setup(),{source}=readyTricky(session,2),partner=holder(session.duel,0);
 const partnerCost=take(session.duel,0,fixture.ally,['hand','deck']);partner.hand.push(partnerCost);
 const before=inventory(session.duel),hand=privateHands(session.duel);
 assert.throws(()=>executeTricky(session,source,partnerCost,'m728-partner-cost'),/mão privada/);
 assert.deepEqual(inventory(session.duel),before);assert.deepEqual(privateHands(session.duel),hand);
});

test('The Tricky não pode descartar a si próprio',()=>{
 const session=setup(),{source}=readyTricky(session,2);
 assert.throws(()=>adapter.executeTheTricky(session,{
  ...eventBase(session,'m728-self-discard'),sourceUid:source.uid,discardUid:source.uid
 }),/não pode descartar/);
});

test('The Tricky mantém custo pago e envia a própria carta ao Graveyard se a Invocação for negada',()=>{
 const session=setup(),{source,cost}=readyTricky(session,2),before=inventory(session.duel);
 const result=executeTricky(session,source,cost,'m728-negated-summon',1,{summonNegated:true});
 assert.equal(result.status,'summon-negated');
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===cost.uid));
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===source.uid));
 assert.equal(findMonster(session.duel,source.uid),undefined);
 assert.deepEqual(inventory(session.duel),before);
});

test('The Tricky não paga descarte quando as três Monster Zones estão ocupadas',()=>{
 const session=setup();
 for(let i=2;i<5;i++)deploy(session,2,0,monsterIds[i]);
 const {source,cost}=readyTricky(session,2),before=inventory(session.duel),hand=privateHands(session.duel);
 const result=executeTricky(session,source,cost,'m728-tricky-full');
 assert.equal(result.status,'zone-full');
 assert.deepEqual(inventory(session.duel),before);assert.deepEqual(privateHands(session.duel),hand);
});

test('The Tricky replay é idempotente e não descarta duas vezes',()=>{
 const session=setup(),{source,cost}=readyTricky(session,2),before=inventory(session.duel);
 const event={...eventBase(session,'m728-tricky-replay'),sourceUid:source.uid,discardUid:cost.uid};
 const first=adapter.executeTheTricky(session,event),afterFirst=inventory(session.duel);
 const replay=adapter.executeTheTricky(session,event);
 assert.equal(first.status,'summoned');assert.equal(replay.replayed,true);
 assert.deepEqual(afterFirst,before);assert.deepEqual(inventory(session.duel),before);
});

test('The Tricky rejeita reutilização do eventId com conteúdo diferente',()=>{
 const session=setup(),{source,cost}=readyTricky(session,2);
 const event={...eventBase(session,'m728-tricky-collision'),sourceUid:source.uid,discardUid:cost.uid};
 adapter.executeTheTricky(session,event);
 assert.throws(()=>adapter.executeTheTricky(session,{...event,position:'def'}),/reutilizado/);
});

test('The Tricky rejeita turno e assento físico divergentes',()=>{
 const session=setup(),{source,cost}=readyTricky(session,2);
 assert.throws(()=>adapter.executeTheTricky(session,{
  ...eventBase(session,'m728-wrong-turn'),turn:session.duel.core.turn+1,
  sourceUid:source.uid,discardUid:cost.uid
 }),/Main Phase/);
 assert.throws(()=>adapter.executeTheTricky(session,{
  ...eventBase(session,'m728-wrong-seat',2,0),sourceUid:source.uid,discardUid:cost.uid
 }),/Main Phase/);
});

test('The Tricky não expõe a mão privada no estado público',()=>{
 const session=setup(),{source,cost}=readyTricky(session,2);
 const privateUid=holder(session.duel,0).hand[0].uid;
 const publicState=JSON.stringify(publicTagDuel(session.duel));
 assert.equal(publicState.includes(privateUid),false);
 const result=executeTricky(session,source,cost,'m728-public-hand');
 assert.equal(result.status,'summoned');
 assert.equal(JSON.stringify(publicTagDuel(session.duel)).includes(privateUid),false);
});

test('Cyber-Stein paga 5000 LP e usa o Extra Deck privado do assento ativo',()=>{
 const session=setup(),source=readyStein(session,0,0),fusion=fusionFor(session,2,0);
 session.duel.core.players[0].lp=8000;
 const before=inventory(session.duel),otherExtras=privateExtras(session.duel);
 const result=executeStein(session,source,'m728-stein-success',1,{fusionUid:fusion.uid});
 assert.equal(result.status,'summoned');assert.equal(result.lpBefore,8000);assert.equal(result.lpAfter,3000);
 const summoned=findMonster(session.duel,fusion.uid);
 assert.ok(summoned);assert.equal(summoned.position,'atk');assert.equal(summoned.faceUp,true);
 assert.equal(result.sourceOwnerSeat,0);assert.equal(fusion.uid.startsWith('m2:'),true);
 assert.deepEqual(inventory(session.duel),before);
 const after=privateExtras(session.duel);
 for(const seat of [0,1,3])assert.deepEqual(after[seat],otherExtras[seat]);
});

test('Cyber-Stein paga o custo mesmo quando a ativação é negada em resposta',()=>{
 const session=setup(),source=readyStein(session,2,0);
 session.duel.core.players[0].lp=8000;
 const before=inventory(session.duel);
 const result=executeStein(session,source,'m728-stein-negated',1,{effectNegated:true});
 assert.equal(result.status,'effect-negated');assert.equal(result.lpPaid,5000);
 assert.equal(session.duel.core.players[0].lp,3000);
 assert.deepEqual(inventory(session.duel),before);
});

test('Cyber-Stein não ativa se já estiver negado antes da ativação',()=>{
 const session=setup(2,()=>true),source=readyStein(session,2,0);
 session.duel.core.players[0].lp=8000;
 assert.throws(()=>executeStein(session,source,'m728-stein-pre-negated',1,{fusionUid:fusionFor(session,2).uid}),/já está negado/);
 assert.equal(session.duel.core.players[0].lp,8000);
});

test('Cyber-Stein não paga se a equipe tiver menos de 5000 LP',()=>{
 const session=setup(),source=readyStein(session,2,0),fusion=fusionFor(session,2);
 session.duel.core.players[0].lp=4999;
 const result=executeStein(session,source,'m728-stein-low-lp',1,{fusionUid:fusion.uid});
 assert.equal(result.status,'insufficient-lp');assert.equal(result.lpPaid,0);
 assert.equal(session.duel.core.players[0].lp,4999);
});

test('Cyber-Stein com exatamente 5000 LP encerra o duelo sem Invocar',()=>{
 const session=setup(),source=readyStein(session,2,0),fusion=fusionFor(session,2);
 session.duel.core.players[0].lp=5000;
 const result=executeStein(session,source,'m728-stein-zero-lp',1,{fusionUid:fusion.uid});
 assert.equal(result.status,'paid-and-lost');assert.equal(result.lpAfter,0);
 assert.equal(session.duel.core.phase,'finished');assert.equal(findMonster(session.duel,fusion.uid),undefined);
});

test('Cyber-Stein não paga se não houver Monster Zone livre',()=>{
 const session=setup(),source=readyStein(session,2,0);
 deploy(session,2,0,monsterIds[2]);deploy(session,2,0,monsterIds[3]);
 session.duel.core.players[0].lp=8000;
 const result=executeStein(session,source,'m728-stein-full-zone',1,{fusionUid:fusionFor(session,2).uid});
 assert.equal(result.status,'zone-full');assert.equal(session.duel.core.players[0].lp,8000);
});

test('Cyber-Stein não usa o Extra Deck privado do parceiro',()=>{
 const session=setup(),source=readyStein(session,2,0),partnerFusion=fusionFor(session,0,0);
 session.duel.core.players[0].lp=8000;
 const result=executeStein(session,source,'m728-stein-partner-extra',1,{fusionUid:partnerFusion.uid});
 assert.equal(result.status,'fusion-lost');assert.equal(session.duel.core.players[0].lp,8000);
});

test('Cyber-Stein aceita fonte do parceiro no campo, mas mantém a propriedade física',()=>{
 const session=setup(3),source=readyStein(session,1,1),fusion=fusionFor(session,3,0);
 session.duel.core.players[1].lp=8000;
 const result=executeStein(session,source,'m728-stein-team-one',1,{fusionUid:fusion.uid});
 assert.equal(result.status,'summoned');assert.equal(result.activeSeat,3);
 assert.equal(result.sourceOwnerSeat,1);assert.equal(fusion.uid.startsWith('m3:'),true);
 assert.equal(session.duel.core.players[1].lp,3000);
});

test('Cyber-Stein pode ser ativado mais de uma vez no turno enquanto puder pagar',()=>{
 const session=setup(),source=readyStein(session,2,0);
 session.duel.core.players[0].lp=12000;
 const first=fusionFor(session,2,0),second=fusionFor(session,2,1);
 const one=executeStein(session,source,'m728-stein-twice-1',1,{fusionUid:first.uid});
 const two=executeStein(session,source,'m728-stein-twice-2',2,{fusionUid:second.uid});
 assert.equal(one.status,'summoned');assert.equal(two.status,'summoned');
 assert.equal(session.duel.core.players[0].lp,2000);
});

test('Cyber-Stein replay é idempotente e não paga LP duas vezes',()=>{
 const session=setup(),source=readyStein(session,2,0),fusion=fusionFor(session,2);
 session.duel.core.players[0].lp=8000;
 const event={...eventBase(session,'m728-stein-replay'),sourceUid:source.uid,fusionUid:fusion.uid};
 const first=adapter.executeCyberStein(session,event),lp=session.duel.core.players[0].lp;
 const replay=adapter.executeCyberStein(session,event);
 assert.equal(first.status,'summoned');assert.equal(replay.replayed,true);
 assert.equal(session.duel.core.players[0].lp,lp);
});

test('Cyber-Stein rejeita fonte virada para baixo sem pagar',()=>{
 const session=setup(),source=readyStein(session,2,0);
 source.faceUp=false;session.duel.core.players[0].lp=8000;
 const result=executeStein(session,source,'m728-stein-facedown',1,{fusionUid:fusionFor(session,2).uid});
 assert.equal(result.status,'source-lost');assert.equal(session.duel.core.players[0].lp,8000);
});

test('Cyber-Stein rejeita reutilização de eventId com Fusion diferente',()=>{
 const session=setup(),source=readyStein(session,2,0);
 session.duel.core.players[0].lp=12000;
 const first=fusionFor(session,2,0),second=fusionFor(session,2,1);
 const event={...eventBase(session,'m728-stein-collision'),sourceUid:source.uid,fusionUid:first.uid};
 adapter.executeCyberStein(session,event);
 assert.throws(()=>adapter.executeCyberStein(session,{...event,fusionUid:second.uid}),/reutilizado/);
});

test('Cyber-Stein preserva mãos privadas, Decks e inventário de todos os assentos',()=>{
 const session=setup(),source=readyStein(session,2,0),fusion=fusionFor(session,2);
 session.duel.core.players[0].lp=8000;
 const beforeInventory=inventory(session.duel),beforeHands=privateHands(session.duel);
 const beforeDecks={};for(let seat=0;seat<4;seat++)beforeDecks[seat]=holder(session.duel,seat).deck.map(c=>c.uid).sort();
 executeStein(session,source,'m728-stein-private-zones',1,{fusionUid:fusion.uid});
 assert.deepEqual(inventory(session.duel),beforeInventory);
 assert.deepEqual(privateHands(session.duel),beforeHands);
 for(let seat=0;seat<4;seat++)assert.deepEqual(holder(session.duel,seat).deck.map(c=>c.uid).sort(),beforeDecks[seat]);
});


test('regras aceitam Deck Principal com 30 cartas',()=>{
 const deck30=unique('monster',30);
 assert.equal(deck30.length,30);
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck30],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first:2,seed:'m728-deck-30'});
 const session=adapter.createPaidSummonSession(duel,lookup);
 assertPaidRules(session);
});

test('regra rejeita Deck Principal acima de 30 cartas',()=>{
 const session=setup(),held=holder(session.duel,2),card=held.deck[0];
 held.deck.push({...card,uid:'m2:overflow-main-deck'});
 assert.throws(()=>assertPaidRules(session),/Deck Principal/);
});
