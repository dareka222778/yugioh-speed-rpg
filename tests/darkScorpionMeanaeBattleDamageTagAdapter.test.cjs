'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory,publicTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {rulesFor}=require('../dist/rulesProfile');
const adapter=require('../dist/darkScorpionMeanaeBattleDamageTagAdapter');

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
const monsterIds=unique('monster',8),spellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field!==true).slice(0,6),trapIds=unique('trap',6);
const fieldSpellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
const fusionIds6=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,6);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);assert.equal(fieldSpellIds.length,1);
assert.equal(fusionIds.length,5);assert.equal(fusionIds6.length,6);
const deck=[...monsterIds,...spellIds.slice(0,5),...fieldSpellIds,...trapIds];assert.equal(deck.length,20);
const fixture={meanae:monsterIds[0],archetype:monsterIds[1],enemy:monsterIds[2],other:monsterIds[3]};
const definitions={
 [fixture.meanae]:{id:adapter.DARK_SCORPION_MEANAE_ID,name:'Dark Scorpion - Meanae the Thorn',kind:'monster',effect:'meanae'}
};
function lookup(id){return definitions[id];}
function infoLookup(id){
 const info=getDuelCard(id);
 if(!info)return undefined;
 const name=id===fixture.archetype?'Dark Scorpion Test':'Fixture '+(info.englishName||info.name||'Card');
 return {...info,name,englishName:name};
}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m716-meanae-private-choices'});
 return adapter.createMeanaeSession(duel,lookup,infoLookup,isNegated);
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
function deploy(session,team,id,seat=session.duel.active[team]){
 const card=take(session.duel,seat,id),turn=session.duel.core.turn;
 const monster={...card,position:'atk',faceUp:true,entered:turn,lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(session.duel.core);return monster;
}
function eventFor(session,source,defender,eventId='m716-meanae-event'){
 session.duel.core.phase='battle';
 const team=source.owner,damageToTeam=1-team,damageToSeat=session.duel.active[damageToTeam];
 const opponentLpBefore=session.duel.core.players[damageToTeam].lp,amount=600;
 const opponentLpAfter=opponentLpBefore-amount;
 session.duel.core.players[damageToTeam].lp=opponentLpAfter;
 return {eventId,turn:session.duel.core.turn,activeSeat:session.duel.cursor,attackerUid:source.uid,
  ...(defender?{defenderUid:defender.uid}:{}),damageToTeam,damageToSeat,damageKind:'battle',amount,
  opponentLpBefore,opponentLpAfter,damageApplied:true,sourceWasFaceUp:source.faceUp===true};
}
function prepare(session,mode,eventId='m716-meanae-event'){
 const source=deploy(session,0,fixture.meanae),defender=deploy(session,1,fixture.enemy);
 const event=eventFor(session,source,defender,eventId);
 const plan=adapter.prepareMeanaeEffect(session,event,source.uid,mode);
 return {source,defender,event,plan};
}
function inventory(duel){
 return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));
}
function hands(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).hand.map(card=>card.uid);return result;
}
function decks(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).deck.map(card=>card.uid);return result;
}
function stateSnapshot(duel){
 return {
  public:publicTagDuel(duel),inventory:[...inventory(duel)].sort(),
  hands:hands(duel),decks:decks(duel),
  lp:duel.core.players.map(p=>p.lp),
  graves:duel.core.players.map(p=>p.grave.map(c=>c.uid)),
  backrow:duel.core.players.map(p=>p.backrow.map(c=>c.uid)),
  fields:duel.core.players.map(p=>p.field?.uid??null),
  monsters:duel.core.players.map(p=>p.monsters.map(c=>c.uid))
 };
}
function ensureInDeck(session,seat,id){
 const held=holder(session.duel,seat);
 if(held.deck.some(card=>card.id===id))return;
 const index=held.hand.findIndex(card=>card.id===id);
 if(index>=0){const [card]=held.hand.splice(index,1);held.deck.push(card);synchronizeCardLifetimes(session.duel.core);return;}
 throw new Error('Carta de fixture não está na mão nem no Deck: '+seat+'/'+id);
}
function moveDeckCardToGrave(session,seat,id){
 ensureInDeck(session,seat,id);
 const held=holder(session.duel,seat),index=held.deck.findIndex(card=>card.id===id);
 assert.notEqual(index,-1);
 const [card]=held.deck.splice(index,1);
 session.duel.core.players[seat%2].grave.push(card);synchronizeCardLifetimes(session.duel.core);return card;
}
function moveGraveOutAndBack(session,team,uid,ownerSeat){
 const player=session.duel.core.players[team],index=player.grave.findIndex(card=>card.uid===uid);
 assert.notEqual(index,-1);const [card]=player.grave.splice(index,1);holder(session.duel,ownerSeat).hand.push(card);
 synchronizeCardLifetimes(session.duel.core);const held=holder(session.duel,ownerSeat);
 held.hand.splice(held.hand.findIndex(c=>c.uid===uid),1);player.grave.push(card);
 synchronizeCardLifetimes(session.duel.core);
}
function moveDeckOutAndBack(session,seat,uid){
 const held=holder(session.duel,seat),index=held.deck.findIndex(card=>card.uid===uid);
 assert.notEqual(index,-1);const [card]=held.deck.splice(index,1);
 session.duel.core.players[seat%2].grave.push(card);synchronizeCardLifetimes(session.duel.core);
 const grave=session.duel.core.players[seat%2].grave;
 grave.splice(grave.findIndex(c=>c.uid===uid),1);held.deck.push(card);synchronizeCardLifetimes(session.duel.core);
}

test('a identidade oficial de Meanae permanece fora do catálogo e das certificações',()=>{
 assert.equal(adapter.DARK_SCORPION_MEANAE_ID,'74153887');
 assert.equal(adapter.DARK_SCORPION_MEANAE_CID,5766);
 assert.equal(getDuelCard(adapter.DARK_SCORPION_MEANAE_ID),undefined);
 assert.equal(enabledCardIds.includes(adapter.DARK_SCORPION_MEANAE_ID),false);
});

test('somente dano de batalha positivo no assento físico ativo pode disparar Meanae',()=>{
 const session=setup(),source=deploy(session,0,fixture.meanae),defender=deploy(session,1,fixture.enemy);
 const event=eventFor(session,source,defender,'invalid-event');
 assert.throws(()=>adapter.prepareMeanaeEffect(session,{...event,damageKind:'effect'},source.uid,'search-deck'),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareMeanaeEffect(session,{...event,amount:0},source.uid,'search-deck'),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareMeanaeEffect(session,{...event,damageToTeam:0,damageToSeat:2},source.uid,'search-deck'),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareMeanaeEffect(session,{...event,damageToSeat:1},source.uid,'search-deck'),/assento físico|dano de batalha positivo/);
});

test('o evento precisa comprovar delta real de LP e dano efetivamente aplicado',()=>{
 const session=setup(),source=deploy(session,0,fixture.meanae),event=eventFor(session,source,undefined,'lp-delta');
 assert.throws(()=>adapter.prepareMeanaeEffect(session,{...event,opponentLpAfter:event.opponentLpAfter+1},source.uid,'search-deck'),/dano de batalha positivo/);
 assert.throws(()=>adapter.prepareMeanaeEffect(session,{...event,damageApplied:false},source.uid,'search-deck'),/dano de batalha positivo/);
});

test('dano direto sem UID de defensor é válido',()=>{
 const session=setup(),source=deploy(session,0,fixture.meanae),event=eventFor(session,source,undefined,'direct-damage');
 const plan=adapter.prepareMeanaeEffect(session,event,source.uid,'search-deck');
 assert.equal(plan.damageToSeat,3);assert.equal(plan.mode,'search-deck');
});

test('o defensor informado precisa pertencer à equipe que recebeu o dano',()=>{
 const session=setup(),source=deploy(session,0,fixture.meanae),wrong=deploy(session,0,fixture.other);
 assert.throws(()=>adapter.prepareMeanaeEffect(session,eventFor(session,source,wrong,'wrong-defender'),source.uid,'search-deck'),/Defensor não pertence/);
});

test('a fonte precisa ser o atacante face-up em posição de Ataque',()=>{
 const session=setup(),source=deploy(session,0,fixture.meanae);
 source.position='def';
 assert.throws(()=>adapter.prepareMeanaeEffect(session,eventFor(session,source,undefined,'wrong-position'),source.uid,'search-deck'),/dano de batalha válido/);
 const hidden=setup(),hiddenSource=deploy(hidden,0,fixture.meanae);hiddenSource.faceUp=false;
 assert.throws(()=>adapter.prepareMeanaeEffect(hidden,eventFor(hidden,hiddenSource,undefined,'hidden-source'),hiddenSource.uid,'search-deck'),/dano de batalha positivo/);
});

test('a fonte precisa ser a instância atacante que causou o dano',()=>{
 const session=setup(),source=deploy(session,0,fixture.meanae),other=deploy(session,0,fixture.other);
 assert.throws(()=>adapter.prepareMeanaeEffect(session,eventFor(session,other,undefined,'wrong-source'),source.uid,'search-deck'),/não causou dano/);
});

test('uma fonte negada não arma o efeito',()=>{
 const session=setup(2,()=>true),source=deploy(session,0,fixture.meanae);
 assert.throws(()=>adapter.prepareMeanaeEffect(session,eventFor(session,source,undefined,'negated-source'),source.uid,'search-deck'),/efeito ativo/);
});

test('Meanae aceita somente os dois modos oficiais',()=>{
 const session=setup(),source=deploy(session,0,fixture.meanae),event=eventFor(session,source,undefined,'invalid-mode');
 assert.throws(()=>adapter.prepareMeanaeEffect(session,event,source.uid,'search' ),/Modo Meanae inválido/);
});

test('a pesquisa consulta somente o Deck privado do assento ativo',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','search-private');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.ok(options.length>0);assert.ok(options.every(option=>option.ownerSeat===plan.activeSeat));
 assert.ok(options.every(option=>/dark scorpion/i.test(option.name)));
 assert.throws(()=>adapter.getMeanaeChoiceOptions(session,plan.eventId,(plan.activeSeat+2)%4),/somente ao assento físico ativo/);
});

test('Meanae não expõe o Deck privado do parceiro inativo',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','search-partner-private');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);ensureInDeck(session,0,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.ok(options.length>0);assert.ok(options.every(option=>option.ownerSeat===plan.activeSeat));
 assert.ok(options.every(option=>!option.uid.startsWith('m0:')));
});

test('a pesquisa não retorna cartas fora do arquétipo Dark Scorpion',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','search-filter');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.ok(options.every(option=>/dark scorpion/i.test(option.name)));
 assert.ok(options.every(option=>option.id!==fixture.enemy));
});

test('a pesquisa sem Dark Scorpion no Deck resolve sem alvo legal',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','search-empty');
 const candidate=moveDeckCardToGrave(session,plan.activeSeat,fixture.archetype);
 assert.ok(candidate.uid);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.equal(options.length,0);
 const result=adapter.resolveMeanaeEffect(session,plan.eventId);
 assert.equal(result.status,'no-legal-target');assert.equal(result.operation,undefined);
});

test('a escolha do Deck gera instrução de adicionar à mão do assento ativo',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','search-resolve');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat),before=stateSnapshot(session.duel);
 const selected=options[0],result=adapter.resolveMeanaeEffect(session,plan.eventId,selected.uid);
 assert.equal(result.status,'resolved');assert.equal(result.operation,'add-deck-card-to-hand');
 assert.equal(result.destinationSeat,plan.activeSeat);assert.equal(result.selectedOwnerSeat,plan.activeSeat);
 assert.deepEqual(stateSnapshot(session.duel),before);
});

test('a escolha de Deck não aceita UID fora das opções autorizadas',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','search-invalid-choice');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.throws(()=>adapter.resolveMeanaeEffect(session,plan.eventId,'forged-uid'),/opções autorizadas/);
});

test('a escolha de Deck fica obsoleta quando a carta sai e retorna ao Deck',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','search-stale');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat),selected=options[0];
 moveDeckOutAndBack(session,plan.activeSeat,selected.uid);
 assert.equal(adapter.resolveMeanaeEffect(session,plan.eventId,selected.uid).status,'stale-choice');
});

test('o Cemitério compartilhado permite recuperar carta Dark Scorpion do parceiro',()=>{
 const session=setup(),{plan}=prepare(session,'recover-grave','grave-partner');
 const candidate=moveDeckCardToGrave(session,0,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 const selected=options.find(option=>option.uid===candidate.uid);
 assert.ok(selected);assert.equal(selected.ownerSeat,0);
 const before=stateSnapshot(session.duel),result=adapter.resolveMeanaeEffect(session,plan.eventId,selected.uid);
 assert.equal(result.status,'resolved');assert.equal(result.operation,'add-grave-card-to-hand');
 assert.equal(result.destinationSeat,plan.activeSeat);assert.equal(result.selectedOwnerSeat,0);
 assert.deepEqual(stateSnapshot(session.duel),before);
});

test('Meanae não consulta o Cemitério da equipe adversária',()=>{
 const session=setup(),{plan}=prepare(session,'recover-grave','grave-opponent');
 moveDeckCardToGrave(session,1,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.equal(options.length,0);
});

test('uma carta do Cemitério que saiu e voltou perde seu binding antigo',()=>{
 const session=setup(),{plan}=prepare(session,'recover-grave','grave-stale');
 const candidate=moveDeckCardToGrave(session,0,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 moveGraveOutAndBack(session,0,candidate.uid,0);
 assert.ok(options.some(option=>option.uid===candidate.uid));
 assert.equal(adapter.resolveMeanaeEffect(session,plan.eventId,candidate.uid).status,'stale-choice');
});

test('a recuperação sem Dark Scorpion no Cemitério resolve sem alvo legal',()=>{
 const session=setup(),{plan}=prepare(session,'recover-grave','grave-empty');
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.equal(options.length,0);
 assert.equal(adapter.resolveMeanaeEffect(session,plan.eventId).status,'no-legal-target');
});

test('Meanae exige seleção quando existem opções legais',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','search-required');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.throws(()=>adapter.resolveMeanaeEffect(session,plan.eventId),/Seleção Dark Scorpion obrigatória/);
});

test('o mesmo evento não pode ser reutilizado com modo diferente',()=>{
 const session=setup(),{source,event}=prepare(session,'search-deck','duplicate-event');
 assert.throws(()=>adapter.prepareMeanaeEffect(session,event,source.uid,'recover-grave'),/reutilizado com payload diferente/);
});

test('replay de resolução é idempotente e não permite trocar a carta escolhida',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','replay-choice');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat),selected=options[0];
 assert.equal(adapter.resolveMeanaeEffect(session,plan.eventId,selected.uid).status,'resolved');
 const replay=adapter.resolveMeanaeEffect(session,plan.eventId,selected.uid);
 assert.equal(replay.status,'duplicate');assert.equal(replay.replayed,true);
 if(options.length>1)assert.throws(()=>adapter.resolveMeanaeEffect(session,plan.eventId,options[1].uid),/alterar a escolha original/);
});

test('a fonte pode sair do campo após o gatilho sem cancelar a instrução',()=>{
 const session=setup(),{source,plan}=prepare(session,'search-deck','source-left');
 const player=session.duel.core.players[0],index=player.monsters.findIndex(card=>card.uid===source.uid);
 const [card]=player.monsters.splice(index,1);player.grave.push(card);synchronizeCardLifetimes(session.duel.core);
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 assert.equal(adapter.resolveMeanaeEffect(session,plan.eventId,options[0].uid).status,'resolved');
});

test('a mudança de fase antes da resolução invalida o evento',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','phase-changed');
 session.duel.core.phase='main';
 assert.equal(adapter.resolveMeanaeEffect(session,plan.eventId).status,'active-seat-changed');
});

test('negação na resolução impede a operação',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','resolve-negated');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat),before=stateSnapshot(session.duel);
 const result=adapter.resolveMeanaeEffect(session,plan.eventId,options[0].uid,true);
 assert.equal(result.status,'effect-negated');assert.equal(result.operation,undefined);
 assert.deepEqual(stateSnapshot(session.duel),before);
});

test('todos os planos preservam mãos, Decks, LP, zonas, Field Zone, estado público e inventário',()=>{
 const session=setup(),{plan}=prepare(session,'search-deck','no-mutation');
 ensureInDeck(session,plan.activeSeat,fixture.archetype);
 const before=stateSnapshot(session.duel);
 const options=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat);
 adapter.resolveMeanaeEffect(session,plan.eventId,options[0].uid);
 assert.deepEqual(stateSnapshot(session.duel),before);
});

test('as regras do proprietário são mantidas e a Field Zone permanece separada',()=>{
 const session=setup(),rules=rulesFor(session.duel.core);
 assert.equal(rules.mainDeckMin,20);assert.equal(rules.mainDeckMax,30);
 assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');
 assert.equal(rules.monsterZones,3);assert.equal(rules.spellTrapZones,3);assert.equal(rules.extraDeckMax,5);
 const card=take(session.duel,session.duel.active[0],fieldSpellIds[0]);
 session.duel.core.players[0].field={...card,setTurn:0,faceUp:true};
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(session.duel.core.players[0].backrow.length,0);
 assert.equal(session.duel.core.players[0].field.uid,card.uid);
});

test('a mão pode exceder seis durante Battle Phase; o descarte é da End Phase',()=>{
 const session=setup(),held=holder(session.duel,session.duel.active[0]);
 const cards=held.deck.splice(0,3);held.hand.push(...cards);
 session.duel.core.phase='battle';
 const accepted=adapter.createMeanaeSession(session.duel,lookup,infoLookup);
 assert.equal(accepted.duel.core.players[0].hand.length,7);
});

test('um Deck Principal físico abaixo de vinte cartas é rejeitado',()=>{
 const session=setup(),invalid=structuredClone(session.duel),seat=invalid.active[0];
 holder(invalid,seat).deck.pop();
 assert.throws(()=>adapter.createMeanaeSession(invalid,lookup,infoLookup),/Deck Principal físico fora de 20–30/);
});

test('o quarto slot de Monstro e de Spell/Trap é rejeitado',()=>{
 const session=setup(),invalid=structuredClone(session.duel),seat=invalid.active[0];
 for(let i=0;i<4;i++){
  const card=take(invalid,seat,monsterIds[i]);
  invalid.core.players[0].monsters.push({...card,position:'atk',faceUp:true,entered:0,lastSummonedTurn:0,changed:0,attacked:0,atkBoost:0,defBoost:0,owner:0});
 }
 synchronizeCardLifetimes(invalid.core);
 assert.throws(()=>adapter.createMeanaeSession(invalid,lookup,infoLookup),/limite de zonas/i);
 const invalidBackrow=structuredClone(session.duel);
 for(let i=0;i<4;i++){
  const card=take(invalidBackrow,invalidBackrow.active[0],spellIds[i]);
  invalidBackrow.core.players[0].backrow.push({...card,setTurn:0,faceUp:false});
 }
 synchronizeCardLifetimes(invalidBackrow.core);
 assert.throws(()=>adapter.createMeanaeSession(invalidBackrow,lookup,infoLookup),/limite de zonas/i);
});

test('a sexta carta do Extra Deck físico é rejeitada',()=>{
 const session=setup(),invalid=structuredClone(session.duel);
 invalid.core.players[0].extra.push({uid:'m2:fixture-extra-overflow',id:fusionIds6[5]});
 assert.throws(()=>adapter.createMeanaeSession(invalid,lookup,infoLookup),/limite de zonas|Deck Adicional/i);
});

test('identidade física, dono e assento de destino são campos separados',()=>{
 const session=setup(),{plan}=prepare(session,'recover-grave','physical-owner');
 const card=moveDeckCardToGrave(session,0,fixture.archetype);
 const option=adapter.getMeanaeChoiceOptions(session,plan.eventId,plan.activeSeat).find(item=>item.uid===card.uid);
 assert.equal(option.ownerSeat,0);assert.equal(plan.activeSeat,2);
 const result=adapter.resolveMeanaeEffect(session,plan.eventId,card.uid);
 assert.equal(result.selectedOwnerSeat,0);assert.equal(result.destinationSeat,2);
});

test('o adapter não usa aleatoriedade, não concede inventário nem altera certificações',()=>{
 const source=require('node:fs').readFileSync('src/darkScorpionMeanaeBattleDamageTagAdapter.ts','utf8');
 assert.equal(source.includes('Math.random'),false);
 assert.equal(source.includes('cardCertifications'),false);
 assert.equal(source.includes('cardMetadata'),false);
 assert.equal(source.includes('inventoryGrant'),false);
});
