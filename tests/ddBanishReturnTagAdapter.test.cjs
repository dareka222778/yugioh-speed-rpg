'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createTagDuel,tagInventory,publicTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/ddBanishReturnTagAdapter');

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
const monsterIds=unique('monster',10),spellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field!==true).slice(0,6);
const trapIds=unique('trap',6),fieldSpellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,10);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);
assert.equal(fieldSpellIds.length,1);assert.equal(fusionIds.length,5);
const deck=[...monsterIds.slice(0,8),...spellIds.slice(0,5),...fieldSpellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={survivor:monsterIds[0],scout:monsterIds[1],enemy:monsterIds[2],other:monsterIds[3]};
const definitions={
 [fixture.survivor]:{kind:'monster',effect:'survivor'},
 [fixture.scout]:{kind:'monster',effect:'scout-plane'}
};
function lookup(id){return definitions[id];}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 return adapter.createDdBanishReturnSession(createTagDuel(players,{classic:true,first,seed:'m725-dd-banish-return'}),lookup,isNegated);
}
function holder(duel,seat){const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function takeFromZone(duel,seat,id,zone){
 const held=holder(duel,seat);
 if(zone==='hand'){
  let index=held.hand.findIndex(card=>card.id===id);
  if(index<0){
   const deckIndex=held.deck.findIndex(card=>card.id===id);
   if(deckIndex<0)throw new Error('Fixture card not found for hand: '+id);
   held.hand.push(held.deck.splice(deckIndex,1)[0]);index=held.hand.length-1;
  }
  return held.hand.splice(index,1)[0];
 }
 if(zone==='deck'){
  let index=held.deck.findIndex(card=>card.id===id);
  if(index<0){
   const handIndex=held.hand.findIndex(card=>card.id===id);
   if(handIndex<0)throw new Error('Fixture card not found for deck: '+id);
   held.deck.push(held.hand.splice(handIndex,1)[0]);index=held.deck.length-1;
  }
  return held.deck.splice(index,1)[0];
 }
 throw new Error('Unsupported fixture origin: '+zone);
}
function moveToBanish(session,ownerSeat,cardId,fromZone='hand',wasFaceUpOnField=false,eventId='m725-banish',sequence=1){
 const ownerTeam=ownerSeat%2;
 let card;
 if(fromZone==='monsters'){
  const taken=takeFromZone(session.duel,ownerSeat,cardId,'hand'),turn=session.duel.core.turn;
  const monster={...taken,position:'atk',faceUp:wasFaceUpOnField,entered:turn,lastSummonedTurn:turn,
   changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerTeam};
  session.duel.core.players[ownerTeam].monsters.push(monster);synchronizeCardLifetimes(session.duel.core);
  const index=session.duel.core.players[ownerTeam].monsters.findIndex(item=>item.uid===monster.uid);
  const [removed]=session.duel.core.players[ownerTeam].monsters.splice(index,1);
  card={uid:removed.uid,id:removed.id};
 }else if(fromZone==='grave'){
  const taken=takeFromZone(session.duel,ownerSeat,cardId,'deck');
  session.duel.core.players[ownerTeam].grave.push(taken);synchronizeCardLifetimes(session.duel.core);
  const index=session.duel.core.players[ownerTeam].grave.findIndex(item=>item.uid===taken.uid);
  card=session.duel.core.players[ownerTeam].grave.splice(index,1)[0];
 }else{
  card=takeFromZone(session.duel,ownerSeat,cardId,fromZone);
 }
 session.duel.core.players[ownerTeam].banished.push(card);
 synchronizeCardLifetimes(session.duel.core);
 const binding=bindTarget(session.duel.core,card.uid);
 const event={eventId,sequence,turn:session.duel.core.turn,cardUid:card.uid,cardId:card.id,
  fromZone,wasFaceUpOnField,binding};
 const recorded=adapter.recordDdBanishedCard(session,event);
 return {card,event,recorded,ownerTeam,ownerSeat};
}
function endPhase(session,eventId='m725-end',sequence=1){
 session.duel.core.phase='main';session.duel.core.turnEnding=true;
 return {eventId,sequence,turn:session.duel.core.turn,activeSeat:session.duel.cursor,window:'end-phase-trigger'};
}
function inventory(duel){return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();}
function hands(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).hand.map(card=>card.uid).sort();return result;
}
function snapshot(duel){
 return {public:publicTagDuel(duel),inventory:inventory(duel),hands:hands(duel),
  monsters:duel.core.players.map(player=>player.monsters.map(card=>card.uid).sort()),
  graves:duel.core.players.map(player=>player.grave.map(card=>card.uid).sort()),
  banished:duel.core.players.map(player=>(player.banished||[]).map(card=>card.uid).sort()),
  backrow:duel.core.players.map(player=>player.backrow.map(card=>card.uid).sort()),
  fields:duel.core.players.map(player=>player.field?.uid||null)};
}
function moveBanishedToGrave(session,team,uid){
 const pile=session.duel.core.players[team].banished,index=pile.findIndex(card=>card.uid===uid);
 assert.notEqual(index,-1);const [card]=pile.splice(index,1);
 session.duel.core.players[team].grave.push(card);synchronizeCardLifetimes(session.duel.core);
}
function reenterBanished(session,team,uid){
 const grave=session.duel.core.players[team].grave,index=grave.findIndex(card=>card.uid===uid);
 assert.notEqual(index,-1);const [card]=grave.splice(index,1);
 session.duel.core.players[team].banished.push(card);synchronizeCardLifetimes(session.duel.core);
}
function fillMonsterZones(session,team,ownerSeat=team){
 for(let i=0;i<3;i++){
  const card=take(session.duel,ownerSeat,monsterIds[i+4]),turn=session.duel.core.turn;
  session.duel.core.players[team].monsters.push({...card,position:'atk',faceUp:true,entered:turn,
   lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2});
 }
 synchronizeCardLifetimes(session.duel.core);
}
let scenarioCount=0,completed=0,inventoryChecks=0;
function check(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}

check('D.D. Survivor e D.D. Scout Plane têm identidades oficiais fora do catálogo',()=>{
 assert.equal(adapter.DD_SURVIVOR_ID,'48092532');assert.equal(adapter.DD_SCOUT_PLANE_ID,'03773196');
 assert.equal(getDuelCard(adapter.DD_SURVIVOR_ID),undefined);
 assert.equal(getDuelCard(adapter.DD_SCOUT_PLANE_ID),undefined);
 assert.equal(enabledCardIds.includes(adapter.DD_SURVIVOR_ID),false);
 assert.equal(enabledCardIds.includes(adapter.DD_SCOUT_PLANE_ID),false);
});

check('D.D. Survivor só registra banimento face-up vindo da Monster Zone',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.survivor,'monsters',true,'survivor-faceup');
 assert.equal(record.recorded.status,'recorded');assert.equal(record.recorded.eligible,true);
});

check('D.D. Survivor não retorna se foi banido face-down no campo',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.survivor,'monsters',false,'survivor-facedown');
 assert.equal(record.recorded.eligible,false);
 assert.equal(adapter.prepareDdEndPhaseReturns(session,endPhase(session,'survivor-facedown-end')).length,0);
});

check('D.D. Survivor não retorna se foi banido da mão',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.survivor,'hand',false,'survivor-hand');
 assert.equal(record.recorded.eligible,false);
 assert.equal(adapter.prepareDdEndPhaseReturns(session,endPhase(session,'survivor-hand-end')).length,0);
});

check('D.D. Scout Plane pode retornar se foi banido da mão',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-hand');
 assert.equal(record.recorded.eligible,true);
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-hand-end'));
 assert.equal(plans.length,1);assert.equal(plans[0].effect,'scout-plane');
});

check('D.D. Scout Plane pode retornar se foi banido do Deck',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'deck',false,'scout-deck');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-deck-end'));
 assert.equal(plans.length,1);assert.equal(plans[0].cardUid,record.card.uid);
});

check('D.D. Scout Plane não exige que estivesse face-up no campo ao ser banido',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'monsters',false,'scout-facedown');
 assert.equal(record.recorded.eligible,true);
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-facedown-end'));
 assert.equal(plans.length,1);
});

check('D.D. Scout Plane pode retornar se foi banido do Cemitério',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'grave',false,'scout-grave');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-grave-end'));
 assert.equal(plans.length,1);assert.equal(plans[0].cardUid,record.card.uid);
});

check('ambas as cartas exigem que continuem na Zona Banida na End Phase',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.survivor,'monsters',true,'survivor-stale');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'survivor-stale-end'));
 assert.equal(plans.length,1);moveBanishedToGrave(session,0,record.card.uid);
 assert.equal(adapter.resolveDdEndPhaseReturn(session,plans[0].planId).status,'stale-target');
});

check('uma carta banida no turno anterior não retorna neste turno',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-old-turn');
 session.banishedRecords[record.card.uid].turn=1;
 session.duel.core.turn=2;
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'old-turn-end'));
 assert.equal(plans.length,0);
});

check('o retorno só pode ser preparado na janela explícita da End Phase',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-window');
 const event=endPhase(session,'wrong-window');
 assert.throws(()=>adapter.prepareDdEndPhaseReturns(session,{...event,window:'main-phase'}),/End Phase inválida/);
});

check('a End Phase precisa corresponder ao turno atual e ao assento ativo',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-seat');
 const event=endPhase(session,'wrong-seat');
 assert.throws(()=>adapter.prepareDdEndPhaseReturns(session,{...event,activeSeat:0}),/assento ativo/);
 assert.throws(()=>adapter.prepareDdEndPhaseReturns(session,{...event,eventId:'wrong-turn',turn:event.turn+1}),/End Phase inválida/);
});

check('a resolução instrui Special Summon em Ataque na equipe do proprietário físico',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.survivor,'monsters',true,'survivor-owner');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'survivor-owner-end'));
 const before=snapshot(session.duel),result=adapter.resolveDdEndPhaseReturn(session,plans[0].planId);
 assert.equal(result.status,'resolved');assert.equal(result.operation,'special-summon');
 assert.equal(result.destinationTeam,0);assert.equal(result.ownerSeat,2);assert.equal(result.position,'atk');
 assert.deepEqual(snapshot(session.duel),before);inventoryChecks++;
});

check('uma carta fisicamente pertencente ao parceiro retorna para a equipe correta',()=>{
 const session=setup(),record=moveToBanish(session,0,fixture.scout,'hand',false,'scout-partner-owner');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-partner-end'));
 const result=adapter.resolveDdEndPhaseReturn(session,plans[0].planId);
 assert.equal(result.ownerSeat,0);assert.equal(result.destinationTeam,0);
});

check('o alvo que sai e retorna com o mesmo UID fica obsoleto',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-epoch');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-epoch-end'));
 moveBanishedToGrave(session,0,record.card.uid);reenterBanished(session,0,record.card.uid);
 assert.equal(adapter.resolveDdEndPhaseReturn(session,plans[0].planId).status,'stale-target');
});

check('a negação impede a instrução de Special Summon',()=>{
 let negated=false;const session=setup(2,()=>negated);
 const record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-negated');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-negated-end'));
 negated=true;
 const before=snapshot(session.duel),result=adapter.resolveDdEndPhaseReturn(session,plans[0].planId);
 assert.equal(result.status,'effect-negated');assert.equal(result.operation,undefined);
 assert.deepEqual(snapshot(session.duel),before);inventoryChecks++;
});

check('uma Monster Zone ocupada depois da ativação impede a resolução',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-no-zone');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-no-zone-end'));
 fillMonsterZones(session,0,2);
 assert.equal(adapter.resolveDdEndPhaseReturn(session,plans[0].planId).status,'no-zone');
});

check('três monstros já no campo impedem a preparação do retorno',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-full-before');
 fillMonsterZones(session,0,2);
 assert.equal(adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-full-before-end')).length,0);
});

check('o mesmo cartão só pode preparar o retorno uma vez por turno',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-once');
 const first=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-once-end',1));
 const replay=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-once-end',1));
 assert.equal(first.length,1);assert.deepEqual(replay,first);
 const second=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-once-end-2',2));
 assert.equal(second.length,0);
});

check('o replay da resolução é idempotente e não aceita negação divergente',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.survivor,'monsters',true,'survivor-replay');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'survivor-replay-end'));
 const first=adapter.resolveDdEndPhaseReturn(session,plans[0].planId,true);
 const replay=adapter.resolveDdEndPhaseReturn(session,plans[0].planId,true);
 assert.equal(first.status,'effect-negated');assert.equal(replay.status,'duplicate');
 assert.throws(()=>adapter.resolveDdEndPhaseReturn(session,plans[0].planId,false),/negação original/);
});

check('um evento de banimento duplicado não pode alterar a origem ou o binding',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-duplicate');
 const duplicate=adapter.recordDdBanishedCard(session,record.event);
 assert.equal(duplicate.status,'duplicate');
 assert.throws(()=>adapter.recordDdBanishedCard(session,{...record.event,fromZone:'deck'}),/Replay divergente/);
});

check('uma carta fora da Zona Banida não pode ser registrada',()=>{
 const session=setup(),card=take(session.duel,2,fixture.scout);
 const event={eventId:'not-banished',sequence:1,turn:session.duel.core.turn,cardUid:card.uid,
  cardId:card.id,fromZone:'hand',wasFaceUpOnField:false,binding:bindTarget(session.duel.core,card.uid)};
 assert.throws(()=>adapter.recordDdBanishedCard(session,event),/binding físico|Zona da equipe proprietária/);
});

check('o evento precisa identificar o ID físico correto',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-wrong-id');
 assert.throws(()=>adapter.recordDdBanishedCard(session,{...record.event,eventId:'scout-wrong-id-2',sequence:2,cardId:fixture.other}),/Zona da equipe proprietária/);
});

check('a carta de outro assento é roteada pelo UID físico e não pelo controlador',()=>{
 const session=setup(),record=moveToBanish(session,0,fixture.scout,'hand',false,'scout-physical-owner');
 assert.equal(record.ownerSeat,0);assert.equal(record.ownerTeam,0);
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-physical-owner-end'));
 assert.equal(plans[0].ownerSeat,0);assert.equal(plans[0].ownerTeam,0);
});

check('o limite de mão 6 não é aplicado antes da End Phase nem alterado pelo adapter',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-hand-limit');
 const held=holder(session.duel,2);
 for(let i=0;i<2;i++)held.hand.push(held.deck.splice(0,1)[0]);
 synchronizeCardLifetimes(session.duel.core);
 const event=endPhase(session,'scout-hand-limit-end'),before=snapshot(session.duel);
 const plans=adapter.prepareDdEndPhaseReturns(session,event);
 assert.equal(plans.length,1);assert.equal(held.hand.length,7);
 assert.deepEqual(snapshot(session.duel),before);
});

check('a Field Zone é separada das três Spell/Trap Zones',()=>{
 const session=setup(),field=take(session.duel,3,fieldSpellIds[0]);
 session.duel.core.players[1].field={...field,setTurn:session.duel.core.turn,faceUp:false};
 for(const id of trapIds.slice(0,3)){
  const card=take(session.duel,3,id);session.duel.core.players[1].backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 synchronizeCardLifetimes(session.duel.core);
 assert.doesNotThrow(()=>adapter.createDdBanishReturnSession(session.duel,lookup));
});

check('quatro cartas na Backrow excedem as três Spell/Trap Zones',()=>{
 const session=setup();
 for(let i=0;i<4;i++){
  const card=take(session.duel,3,trapIds[i]);
  session.duel.core.players[1].backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 assert.throws(()=>adapter.createDdBanishReturnSession(session.duel,lookup),/limite de zonas/);
});

check('quatro monstros excedem as três Monster Zones',()=>{
 const session=setup();
 for(let i=0;i<4;i++){
  const card=take(session.duel,2,monsterIds[i]),turn=session.duel.core.turn;
  session.duel.core.players[0].monsters.push({...card,position:'atk',faceUp:true,entered:turn,
   lastSummonedTurn:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:0});
 }
 assert.throws(()=>adapter.createDdBanishReturnSession(session.duel,lookup),/limite de zonas/);
});

check('o Deck físico de 19 cartas é rejeitado',()=>{
 const session=setup();holder(session.duel,2).deck.pop();
 assert.throws(()=>adapter.createDdBanishReturnSession(session.duel,lookup),/Deck Principal físico fora de 20–30/);
});

check('a sequência de banimentos deve ser estritamente crescente',()=>{
 const session=setup();
 moveToBanish(session,2,fixture.scout,'hand',false,'scout-sequence',2);
 assert.throws(()=>moveToBanish(session,2,fixture.survivor,'hand',false,'survivor-sequence',1),/Evento físico de banimento inválido/);
});

check('a sessão JSON restaurada mantém planos e recibos idempotentes',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.scout,'hand',false,'scout-json');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'scout-json-end'));
 const restored=JSON.parse(JSON.stringify(session));restored.lookup=lookup;restored.isNegated=()=>false;
 const first=adapter.resolveDdEndPhaseReturn(restored,plans[0].planId);
 const replay=adapter.resolveDdEndPhaseReturn(restored,plans[0].planId);
 assert.equal(first.status,'resolved');assert.equal(replay.status,'duplicate');
});

check('a resolução preserva o inventário e as mãos dos quatro participantes',()=>{
 const session=setup(),record=moveToBanish(session,2,fixture.survivor,'monsters',true,'survivor-conservation');
 const plans=adapter.prepareDdEndPhaseReturns(session,endPhase(session,'survivor-conservation-end'));
 const before=snapshot(session.duel),result=adapter.resolveDdEndPhaseReturn(session,plans[0].planId);
 assert.equal(result.operation,'special-summon');assert.deepEqual(snapshot(session.duel),before);inventoryChecks++;
});

after(()=>{
 const root=path.resolve(__dirname,'..');
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9/manifest.json'),'utf8'));
 const revision=manifest.revisions.find(item=>item.id===manifest.current);
 if(!revision)throw new Error('Revisão atual do catálogo ausente.');
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9',revision.file),'utf8'));
 const ids=new Set(catalog.cards.map(card=>String(card.id)));
 const cardIds=[adapter.DD_SURVIVOR_ID,adapter.DD_SCOUT_PLANE_ID];
 const evidence={
  mission:'M725',passed:completed===scenarioCount,scenarioCount,completed,
  verifiedCards:completed===scenarioCount?2:0,cardIds,
  certifiedCardsBefore:catalog.cards.length,certifiedCardsAfter:catalog.cards.length,
  newCertifications:0,inventoryGrants:0,catalogRevision:manifest.current,
  cardsAbsentFromEngineCatalog:cardIds.every(id=>!ids.has(id)),
  inventoryConservedChecks:inventoryChecks,
  integratedIntoCentralResolver:false,discordLiveValidated:false,productionChanged:false
 };
 fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
 fs.writeFileSync(path.join(root,'artifacts','m725-dd-banish-return-results.json'),JSON.stringify(evidence,null,2)+'\n');
});
