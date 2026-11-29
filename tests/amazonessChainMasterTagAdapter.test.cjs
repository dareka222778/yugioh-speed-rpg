'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/amazonessChainMasterTagAdapter');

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
const monsterIds=unique('monster',8);
const spellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field!==true).slice(0,5);
const trapIds=unique('trap',6);
const fieldSpellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
const fusionIds6=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,6);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,5);assert.equal(trapIds.length,6);
assert.equal(fieldSpellIds.length,1);assert.equal(fusionIds.length,5);assert.equal(fusionIds6.length,6);
const deck=[...monsterIds,...spellIds,...fieldSpellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={chainMaster:monsterIds[0],monster:monsterIds[1],otherMonster:monsterIds[2],thirdMonster:monsterIds[3],
 spell:spellIds[0],spell2:spellIds[1],trap:trapIds[0],field:fieldSpellIds[0],fusion:fusionIds[0]};
const definitions={
 [fixture.chainMaster]:{id:adapter.AMAZONESS_CHAIN_MASTER_ID,name:'Amazoness Chain Master',kind:'monster',effect:'chain-master'}
};
function lookup(id){return definitions[id];}
function infoLookup(id){return getDuelCard(id);}
function setup(first=0,lp=4000,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m718-amazoness-chain-master'});
 duel.core.players[0].lp=lp;
 return adapter.createAmazonessChainMasterSession(duel,lookup,infoLookup,isNegated);
}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function putInHand(session,holderSeat,ownerSeat,id){
 const card=take(session.duel,ownerSeat,id);
 holder(session.duel,holderSeat).hand.push(card);
 synchronizeCardLifetimes(session.duel.core);
 return card;
}
function moveChainMasterToGrave(session,ownerSeat=0){
 const team=ownerSeat%2,card=take(session.duel,ownerSeat,fixture.chainMaster);
 const monster={...card,position:'atk',faceUp:true,entered:session.duel.core.turn,
  lastSummonedTurn:session.duel.core.turn,changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);
 const field=session.duel.core.players[team].monsters.findIndex(value=>value.uid===card.uid);
 const [destroyed]=session.duel.core.players[team].monsters.splice(field,1);
 session.duel.core.players[team].grave.push({uid:destroyed.uid,id:destroyed.id});
 synchronizeCardLifetimes(session.duel.core);
 return destroyed;
}
function eventFor(session,source,eventId='m718-chain-master-event'){
 const duel=session.duel,ownerSeat=Number(/^m([0-3]):/.exec(source.uid)[1]),controllerTeam=ownerSeat%2;
 const opponentTeam=1-controllerTeam;
 duel.core.phase='battle';
 return {eventId,turn:duel.core.turn,phase:'battle',turnSeat:duel.cursor,
  controllerTeam,controllerSeat:duel.active[controllerTeam],opponentSeat:duel.active[opponentTeam],
  sourceUid:source.uid,destroyedByBattle:true,sentToGY:true};
}
function prepare(session,ownerSeat=0,eventId='m718-chain-master-event'){
 const source=moveChainMasterToGrave(session,ownerSeat);
 const event=eventFor(session,source,eventId);
 const plan=adapter.prepareAmazonessChainMasterEffect(session,event,source.uid);
 return {source,event,plan};
}
function inventory(duel){return tagInventory(duel).map(card=>card.uid+':'+card.id).sort();}
function stateSnapshot(session){return JSON.stringify(session.duel);}

test('IDs oficiais, lookup e custo do Amazoness Chain Master',()=>{
 assert.equal(adapter.AMAZONESS_CHAIN_MASTER_ID,'29654737');
 assert.equal(adapter.AMAZONESS_CHAIN_MASTER_KONAMI_CID,5291);
 assert.equal(adapter.AMAZONESS_CHAIN_MASTER_LP_COST,1500);
 assert.equal(adapter.defaultAmazonessChainMasterLookup('29654737').effect,'chain-master');
 assert.equal(adapter.defaultAmazonessChainMasterLookup('00000000'),undefined);
});

test('o gatilho exige destruição em batalha e envio ao Cemitério',()=>{
 const session=setup(),source=moveChainMasterToGrave(session),event=eventFor(session,source);
 event.destroyedByBattle=false;
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/Evento de destruição/);
});

test('não dispara se a carta não foi enviada ao Cemitério',()=>{
 const session=setup(),source=moveChainMasterToGrave(session),event=eventFor(session,source);
 event.sentToGY=false;
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/Evento de destruição/);
});

test('não dispara se a fonte não está no Cemitério compartilhado da equipe proprietária',()=>{
 const session=setup(),source=moveChainMasterToGrave(session);
 const grave=session.duel.core.players[0].grave,index=grave.findIndex(card=>card.uid===source.uid);
 grave.splice(index,1);session.duel.core.players[0].banished.push({uid:source.uid,id:source.id});
 synchronizeCardLifetimes(session.duel.core);
 const event=eventFor(session,source);
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/precisa ter sido destruída/);
});

test('o lookup deve reconhecer Amazoness Chain Master',()=>{
 const session=setup(),source=moveChainMasterToGrave(session);
 session.lookup=()=>undefined;
 const event=eventFor(session,source);
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/precisa ter sido destruída/);
});

test('o evento exige a fase de batalha e o turno atual',()=>{
 const session=setup(),source=moveChainMasterToGrave(session),event=eventFor(session,source);
 event.phase='main';
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/Evento de destruição/);
 const second=eventFor(session,source,'m718-wrong-turn');
 second.turn++;
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,second,source.uid),/Evento de destruição/);
});

test('o assento adversário deve ser o representante ativo da equipe oposta',()=>{
 const session=setup(),source=moveChainMasterToGrave(session),event=eventFor(session,source);
 event.opponentSeat=3;
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/Rotação\/assentos/);
});

test('o assento controlador deve ser o representante ativo de sua equipe',()=>{
 const session=setup(),source=moveChainMasterToGrave(session),event=eventFor(session,source);
 event.controllerSeat=2;
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/Rotação\/assentos/);
});

test('a equipe controladora deve corresponder à equipe proprietária da fonte no Cemitério',()=>{
 const session=setup(),source=moveChainMasterToGrave(session),event=eventFor(session,source);
 event.controllerTeam=1;event.controllerSeat=1;event.opponentSeat=0;event.turnSeat=0;
 session.duel.cursor=0;session.duel.core.current=0;
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/UID físico|proprietária/);
});

test('o gatilho também funciona quando a destruição ocorre no turno da própria equipe controladora',()=>{
 const session=setup(0),{plan}=prepare(session);
 assert.equal(plan.turnSeat,0);assert.equal(plan.controllerSeat,0);assert.equal(plan.opponentSeat,1);
});

test('somente o assento controlador pode receber o resultado privado da resolução',()=>{
 const session=setup(),{plan}=prepare(session);
 putInHand(session,1,1,fixture.monster);
 adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 assert.throws(()=>adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,2,fixture.monster),/Somente o assento controlador/);
});

test('o custo usa LP compartilhado e exige pelo menos 1500',()=>{
 const session=setup(1,1499),source=moveChainMasterToGrave(session),event=eventFor(session,source);
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,event,source.uid),/LP compartilhado insuficiente/);
});

test('1500 LP exatos podem ser apresentados como custo de ativação',()=>{
 const session=setup(1,1500),{plan}=prepare(session);
 assert.equal(plan.lpCost,1500);assert.equal(plan.lpTeam,0);assert.equal(plan.lpBefore,1500);
});

test('a preparação não paga LP nem altera inventário',()=>{
 const session=setup(),before=inventory(session.duel),lp=session.duel.core.players[0].lp;
 const {plan}=prepare(session);
 assert.equal(plan.lpCost,1500);assert.equal(plan.lpTeam,0);
 assert.equal(session.duel.core.players[0].lp,lp);
 assert.deepEqual(inventory(session.duel),before);
});

test('o gatilho não exige dano de batalha positivo',()=>{
 const session=setup(),{source,plan}=prepare(session);
 assert.ok(source.uid);assert.equal(plan.sourceUid,source.uid);
 assert.equal('amount' in plan,false);
});

test('somente o assento controlador ativo pode inspecionar a mão adversária',()=>{
 const session=setup(),{plan}=prepare(session);
 assert.throws(()=>adapter.getAmazonessChainMasterPrivateHandView(session,plan.eventId,plan.sourceUid,2),/Somente o assento físico controlador/);
});

test('a inspeção privada inclui a mão inteira somente no payload privado',()=>{
 const session=setup(),{plan}=prepare(session);
 putInHand(session,1,1,fixture.spell);
 putInHand(session,1,1,fixture.monster);
 const before=stateSnapshot(session);
 const view=adapter.getAmazonessChainMasterPrivateHandView(session,plan.eventId,plan.sourceUid,0);
 assert.ok(view.some(card=>card.kind==='spell'));
 assert.ok(view.some(card=>card.kind==='monster'));
 assert.ok(view.every(card=>card.holderSeat===1));
 assert.equal(stateSnapshot(session),before);
});

test('a inspeção não expõe a mão privada do parceiro inativo do oponente',()=>{
 const session=setup(),{plan}=prepare(session);
 const partnerCard=putInHand(session,3,3,fixture.otherMonster);
 const view=adapter.getAmazonessChainMasterPrivateHandView(session,plan.eventId,plan.sourceUid,0);
 assert.ok(!view.some(card=>card.uid===partnerCard.uid));
 assert.ok(view.every(card=>!card.uid.startsWith('m3:')));
});

test('a mão consultada preserva o proprietário físico e separa o destino da transferência',()=>{
 const session=setup(),{plan}=prepare(session);
 const card=putInHand(session,1,1,fixture.otherMonster);
 const view=adapter.getAmazonessChainMasterPrivateHandView(session,plan.eventId,plan.sourceUid,0);
 const selected=view.find(value=>value.uid===card.uid);
 assert.ok(selected);assert.equal(selected.ownerSeat,1);assert.equal(selected.holderSeat,1);
});

test('as opções de escolha incluem somente monstros da mão inspecionada',()=>{
 const session=setup(),{plan}=prepare(session);
 putInHand(session,1,1,fixture.spell);putInHand(session,1,1,fixture.monster);
 const options=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 assert.ok(options.length>0);assert.ok(options.every(card=>card.kind==='monster'));
 assert.ok(options.every(card=>card.holderSeat===1));
});

test('a mão do oponente não é copiada para o plano público',()=>{
 const session=setup(),{plan}=prepare(session);
 assert.equal('cards' in plan,false);assert.equal('hand' in plan,false);
 assert.equal('cardId' in plan,false);assert.equal('cardName' in plan,false);
});

test('a resolução emite transferência privada para a mão do assento controlador',()=>{
 const session=setup(),{plan}=prepare(session);
 const card=putInHand(session,1,1,fixture.otherMonster);
 const options=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 const selected=options.find(value=>value.uid===card.uid);assert.ok(selected);
 const before=stateSnapshot(session),result=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,selected.uid);
 assert.equal(result.public.status,'resolved');
 assert.equal(result.private.recipientSeat,0);assert.equal(result.private.sourceSeat,1);
 assert.equal(result.private.destinationSeat,0);assert.equal(result.private.ownerSeat,1);
 assert.equal(result.resolution.operation,'transfer-monster-to-hand');
 assert.equal(result.resolution.fromSeat,1);assert.equal(result.resolution.destinationSeat,0);
 assert.equal(result.resolution.ownerSeat,1);assert.equal(result.resolution.cardUid,card.uid);
 assert.equal(stateSnapshot(session),before);
});

test('o resultado público não revela UID, ID ou nome do monstro transferido',()=>{
 const session=setup(),{plan}=prepare(session);
 const card=putInHand(session,1,1,fixture.monster);
 const options=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 const selected=options.find(value=>value.uid===card.uid);assert.ok(selected);
 const result=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,selected.uid);
 assert.equal('cardUid' in result.public,false);assert.equal('cardId' in result.public,false);
 assert.equal('cardName' in result.public,false);assert.equal(result.private.cardUid,card.uid);
});

test('uma seleção forjada fora das opções privadas é rejeitada',()=>{
 const session=setup(),{plan}=prepare(session);
 putInHand(session,1,1,fixture.monster);
 adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 assert.throws(()=>adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,'forged-uid'),/opções privadas autorizadas/);
});

test('a resolução exige escolha quando há monstros elegíveis',()=>{
 const session=setup(),{plan}=prepare(session);
 putInHand(session,1,1,fixture.monster);
 adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 assert.throws(()=>adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0),/Escolha um monstro/);
});

test('sem monstros na mão, o efeito resolve sem transferência',()=>{
 const session=setup(),{plan}=prepare(session);
 const held=holder(session.duel,1);
 const nonMonsters=held.hand.filter(card=>getDuelCard(card.id)?.kind!=='monster');
 const monsters=held.hand.filter(card=>getDuelCard(card.id)?.kind==='monster');
 held.hand=nonMonsters;
 held.deck.push(...monsters);
 synchronizeCardLifetimes(session.duel.core);
 putInHand(session,1,1,fixture.spell);
 const before=stateSnapshot(session),result=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0);
 assert.equal(result.public.status,'no-legal-monster');assert.equal(result.resolution,undefined);
 assert.equal(stateSnapshot(session),before);
});

test('uma carta que saiu e voltou à mão perde o binding antigo',()=>{
 const session=setup(),{plan}=prepare(session);
 const card=putInHand(session,1,1,fixture.monster);
 const options=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 assert.ok(options.some(value=>value.uid===card.uid));
 const held=holder(session.duel,1),index=held.hand.findIndex(value=>value.uid===card.uid);
 const [moved]=held.hand.splice(index,1);held.deck.push(moved);synchronizeCardLifetimes(session.duel.core);
 const deckIndex=held.deck.findIndex(value=>value.uid===card.uid),[returned]=held.deck.splice(deckIndex,1);
 held.hand.push(returned);synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,card.uid);
 assert.equal(result.public.status,'stale-choice');
});

test('uma carta transferida para outra mão não pode ser escolhida pela opção antiga',()=>{
 const session=setup(),{plan}=prepare(session);
 const card=putInHand(session,1,1,fixture.monster);
 adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 const opponent=holder(session.duel,1),index=opponent.hand.findIndex(value=>value.uid===card.uid);
 const [moved]=opponent.hand.splice(index,1);holder(session.duel,3).hand.push(moved);
 synchronizeCardLifetimes(session.duel.core);
 const result=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,card.uid);
 assert.equal(result.public.status,'stale-choice');
});

test('o adapter não inspeciona a mão se a fonte estiver negada',()=>{
 const session=setup(1,4000,()=>true),{plan}=prepare(session);
 assert.throws(()=>adapter.getAmazonessChainMasterPrivateHandView(session,plan.eventId,plan.sourceUid,plan.controllerSeat),/Efeito negado/);
});

test('negação na resolução não produz transferência e mantém o custo como instrução de ativação',()=>{
 const session=setup(),{plan}=prepare(session);
 putInHand(session,1,1,fixture.monster);
 const before=stateSnapshot(session),result=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,undefined,true);
 assert.equal(result.public.status,'effect-negated');assert.equal(result.public.lpCost,1500);
 assert.equal(result.public.costTiming,'activation');assert.equal(result.private,undefined);
 assert.equal(stateSnapshot(session),before);
});

test('a fonte pode sair do Cemitério depois da ativação sem cancelar o efeito já preparado',()=>{
 const session=setup(),{source,plan}=prepare(session);
 const grave=session.duel.core.players[0].grave,index=grave.findIndex(card=>card.uid===source.uid);
 const [moved]=grave.splice(index,1);session.duel.core.players[0].banished.push(moved);
 synchronizeCardLifetimes(session.duel.core);
 const card=putInHand(session,1,1,fixture.monster);
 const options=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 const selected=options.find(value=>value.uid===card.uid);assert.ok(selected);
 const result=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,selected.uid);
 assert.equal(result.public.status,'resolved');assert.equal(result.private.cardUid,card.uid);
});

test('mudança de assento/turno antes da resolução invalida a ativação',()=>{
 const session=setup(),{plan}=prepare(session);
 putInHand(session,1,1,fixture.monster);
 session.duel.core.turn++;
 const result=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0);
 assert.equal(result.public.status,'seat-changed');
});

test('replay da mesma resolução é idempotente e preserva a escolha original',()=>{
 const session=setup(),{plan}=prepare(session);
 putInHand(session,1,1,fixture.monster);putInHand(session,1,1,fixture.otherMonster);
 const options=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 const first=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,options[0].uid);
 const replay=adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,options[0].uid);
 assert.equal(first.public.status,'resolved');assert.equal(replay.public.status,'duplicate');
 assert.equal(replay.originalStatus,'resolved');assert.equal(replay.private.cardUid,first.private.cardUid);
});

test('a mesma instância não pode preparar dois gatilhos no mesmo turno',()=>{
 const session=setup(),source=moveChainMasterToGrave(session),first=eventFor(session,source,'m718-first');
 adapter.prepareAmazonessChainMasterEffect(session,first,source.uid);
 const second=eventFor(session,source,'m718-second');
 assert.throws(()=>adapter.prepareAmazonessChainMasterEffect(session,second,source.uid),/já foi preparado/);
});

test('a identidade física e o proprietário do Chain Master sobrevivem ao envio ao Cemitério',()=>{
 const session=setup(),{source,plan}=prepare(session,2);
 assert.ok(source.uid.startsWith('m2:'));assert.equal(plan.sourceOwnerSeat,2);
 assert.equal(plan.controllerTeam,0);assert.equal(plan.controllerSeat,0);
});

test('o custo e a transferência não alteram LP nem concedem inventário',()=>{
 const session=setup(),{plan}=prepare(session);
 const card=putInHand(session,1,1,fixture.monster),before=inventory(session.duel),lp=session.duel.core.players[0].lp;
 const options=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 adapter.resolveAmazonessChainMasterEffect(session,plan.eventId,plan.sourceUid,0,options[0].uid);
 assert.equal(session.duel.core.players[0].lp,lp);assert.deepEqual(inventory(session.duel),before);
 assert.ok(card.uid);
});

test('as regras do proprietário preservam Deck 20–30, Extra 5, zonas 3+3 e Field Zone separada',()=>{
 const session=setup(),rules=adapter.assertAmazonessChainMasterRules(session.duel);
 assert.equal(rules,undefined);
 const card=take(session.duel,0,fixture.field);
 session.duel.core.players[0].field={...card,setTurn:0,faceUp:true};
 synchronizeCardLifetimes(session.duel.core);
 assert.doesNotThrow(()=>adapter.assertAmazonessChainMasterRules(session.duel));
 assert.equal(session.duel.core.players[0].backrow.length,0);
 assert.equal(session.duel.core.players[0].field.uid,card.uid);
});

test('a mão pode exceder seis durante a batalha; o limite só é conferido na End Phase',()=>{
 const session=setup(),held=holder(session.duel,0);
 const extra=held.deck.splice(0,3);held.hand.push(...extra);
 synchronizeCardLifetimes(session.duel.core);
 assert.doesNotThrow(()=>adapter.assertAmazonessChainMasterRules(session.duel));
 assert.equal(held.hand.length,7);
});

test('um Deck Principal físico com 19 cartas é rejeitado',()=>{
 const session=setup(),invalid=structuredClone(session.duel),held=holder(invalid,0);
 held.deck.pop();
 assert.throws(()=>adapter.assertAmazonessChainMasterRules(invalid),/20–30/);
});

test('o quarto slot de Monstro e de Spell/Trap é rejeitado',()=>{
 const session=setup(),invalid=structuredClone(session.duel);
 for(let i=0;i<4;i++){
  const card=take(invalid,0,monsterIds[i]);
  invalid.core.players[0].monsters.push({...card,position:'atk',faceUp:true,entered:1,lastSummonedTurn:1,changed:1,attacked:0,atkBoost:0,defBoost:0,owner:0});
 }
 synchronizeCardLifetimes(invalid.core);
 assert.throws(()=>adapter.assertAmazonessChainMasterRules(invalid),/limite|zona|Zone|duelo inválido/i);
 const invalidBackrow=structuredClone(session.duel);
 for(let i=0;i<4;i++){
  const card=take(invalidBackrow,0,spellIds[i]);
  invalidBackrow.core.players[0].backrow.push({...card,setTurn:0,faceUp:false});
 }
 synchronizeCardLifetimes(invalidBackrow.core);
 assert.throws(()=>adapter.assertAmazonessChainMasterRules(invalidBackrow),/limite|zona|Zone|duelo inválido/i);
});

test('a sexta carta do Extra Deck físico é rejeitada',()=>{
 const session=setup(),invalid=structuredClone(session.duel);
 invalid.core.players[0].extra.push({uid:'m0:fixture-extra-overflow',id:fusionIds6[5]});
 assert.throws(()=>adapter.assertAmazonessChainMasterRules(invalid),/Deck Adicional|limite de zonas/i);
});

test('a inspeção e a escolha preservam UID e não alteram o estado do duelo',()=>{
 const session=setup(),{plan}=prepare(session);
 const card=putInHand(session,1,1,fixture.monster),before=stateSnapshot(session);
 const view=adapter.getAmazonessChainMasterPrivateHandView(session,plan.eventId,plan.sourceUid,0);
 const options=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 assert.ok(view.some(value=>value.uid===card.uid));assert.ok(options.some(value=>value.uid===card.uid));
 assert.equal(stateSnapshot(session),before);
});

test('uma nova carta comprada após a inspeção não entra no snapshot autorizado',()=>{
 const session=setup(),{plan}=prepare(session);
 const first=putInHand(session,1,1,fixture.monster);
 const initial=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 const existingIds=new Set(holder(session.duel,1).hand.map(card=>card.id));
 const lateId=monsterIds.find(id=>!existingIds.has(id));assert.ok(lateId);
 const late=putInHand(session,1,1,lateId);
 const refreshed=adapter.getAmazonessChainMasterChoiceOptions(session,plan.eventId,plan.sourceUid,0);
 assert.deepEqual(refreshed.map(value=>value.uid),initial.map(value=>value.uid));
 assert.ok(!refreshed.some(value=>value.uid===late.uid));
 assert.ok(refreshed.some(value=>value.uid===first.uid));
});
