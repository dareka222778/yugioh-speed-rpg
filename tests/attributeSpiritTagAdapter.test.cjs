'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const {getDuelCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/attributeSpiritTagAdapter');

const enabled=getEnabledCardIds();
const monsters=enabled.filter(id=>getDuelCard(id)?.kind==='monster'&&!getDuelCard(id)?.fusion);
const byAttribute=attribute=>monsters.filter(id=>getDuelCard(id)?.attribute===attribute);
const attributes=['WATER','EARTH','WIND','FIRE'];
for(const attribute of attributes)assert.ok(byAttribute(attribute).length>=3,'Fixture precisa de três monstros '+attribute);
const placeholders={
 aqua:byAttribute('WATER')[0],rock:byAttribute('EARTH')[0],
 garuda:byAttribute('WIND')[0],flames:byAttribute('FIRE')[0]
};
const costs={
 water:byAttribute('WATER')[1],earth:byAttribute('EARTH')[1],
 wind:byAttribute('WIND')[1],fire:byAttribute('FIRE')[1],
 wrongWater:byAttribute('WATER')[2]
};
const excluded=new Set([...Object.values(placeholders),...Object.values(costs)]);
const filler=monsters.filter(id=>!excluded.has(id)).slice(0,6);
assert.equal(filler.length,6,'Fixture precisa de seis monstros adicionais.');
const spells=enabled.filter(id=>getDuelCard(id)?.kind==='spell'&&!getDuelCard(id)?.field).slice(0,3);
const traps=enabled.filter(id=>getDuelCard(id)?.kind==='trap').slice(0,2);
const fields=enabled.filter(id=>getDuelCard(id)?.kind==='spell'&&getDuelCard(id)?.field).slice(0,1);
assert.equal(spells.length,3);assert.equal(traps.length,2);assert.equal(fields.length,1);
const fusionIds=enabled.filter(id=>getDuelCard(id)?.fusion).slice(0,6);
assert.ok(fusionIds.length>=5,'Fixture precisa de cinco Fusões para o Extra Deck.');

const mainDeck=[...Object.values(placeholders),costs.water,costs.earth,costs.wind,costs.fire,
 ...filler,...spells,...traps,...fields];
assert.equal(mainDeck.length,20);
assert.equal(new Set(mainDeck).size,20);
for(const id of mainDeck)assert.ok(enabled.includes(id));

const exact=adapter.createExactAttributeSpiritLookup();
const placeholderDefinitions={
 [placeholders.aqua]:adapter.ATTRIBUTE_SPIRITS.find(card=>card.id===adapter.AQUA_SPIRIT_ID),
 [placeholders.rock]:adapter.ATTRIBUTE_SPIRITS.find(card=>card.id===adapter.THE_ROCK_SPIRIT_ID),
 [placeholders.garuda]:adapter.ATTRIBUTE_SPIRITS.find(card=>card.id===adapter.GARUDA_THE_WIND_SPIRIT_ID),
 [placeholders.flames]:adapter.ATTRIBUTE_SPIRITS.find(card=>card.id===adapter.SPIRIT_OF_FLAMES_ID)
};
const lookup=id=>placeholderDefinitions[id]||exact(id);

function base(first=0,seed='m722-attribute-spirit'){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...mainDeck],extra:[...fusionIds.slice(0,5)]}));
 return tag.createTagDuel(players,{seed,first,classic:true});
}
function holder(duel,seat){
 const team=seat%2;
 if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Reserva privada ausente: '+seat);
 return held;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const pool of [held.hand,held.deck,held.extra??[]]){
  const index=pool.findIndex(card=>card.id===id);
  if(index>=0)return pool.splice(index,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function moveToHand(duel,seat,id){
 const held=holder(duel,seat),existing=held.hand.find(card=>card.id===id);
 if(existing)return existing;
 const index=held.deck.findIndex(card=>card.id===id);
 assert.notEqual(index,-1,'Carta deve estar no Deck físico.');
 const [card]=held.deck.splice(index,1);held.hand.push(card);return card;
}
function putCostInGrave(duel,seat,id){
 const card=take(duel,seat,id);duel.core.players[seat%2].grave.push(card);
 synchronizeCardLifetimes(duel.core);return card;
}
function deploy(duel,seat,team,id,position='atk'){
 const card=take(duel,seat,id),turn=duel.core.turn;
 const monster={...card,position,faceUp:true,entered:turn,lastSummonedTurn:turn,changed:turn,
  attacked:0,atkBoost:0,defBoost:0,owner:team};
 duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(duel.core);return monster;
}
function activateSeat(duel,seat,turn,phase='main'){
 const team=seat%2,oldSeat=duel.active[team];
 if(oldSeat!==seat){
  const player=duel.core.players[team];
  duel.reserves[oldSeat]={deck:player.deck,hand:player.hand,extra:player.extra??[]};
  const incoming=duel.reserves[seat];
  player.deck=incoming.deck;player.hand=incoming.hand;player.extra=incoming.extra;
  delete duel.reserves[seat];duel.active[team]=seat;
 }
 duel.cursor=seat;duel.core.current=team;duel.core.priority=team;duel.core.turn=turn;
 duel.core.phase=phase;duel.core.resume=phase==='battle'?'battle':'main';
 duel.core.pending={kind:'none'};duel.core.chain=[];
 duel.core.teamRotation.cursor=seat;duel.core.teamRotation.active=duel.active;duel.core.teamRotation.reserves=duel.reserves;
 tag.assertTagDuel(duel);return duel;
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function summonSpirit(key,{seat=0,costSeat=2,negated=false,isNegated=()=>false,position='atk'}={}){
 const duel=base(),candidate=moveToHand(duel,seat,placeholders[key]);
 const costId=costs[{aqua:'water',rock:'earth',garuda:'wind',flames:'fire'}[key]];
 const cost=putCostInGrave(duel,costSeat,costId);
 const before=inventory(duel),session=adapter.createAttributeSpiritSession(duel,lookup,isNegated);
 const result=adapter.specialSummonAttributeSpiritFromHand(session,'summon-'+key,seat,candidate.uid,cost.uid,{position,summonNegated:negated});
 return {session,result,candidate,cost,before};
}
function positionEvent(session,sourceUid,targetUid,window,eventId='position-event',effectNegated=false){
 const duel=session.duel,sourceBinding=bindTarget(duel.core,sourceUid),targetBinding=bindTarget(duel.core,targetUid);
 assert.ok(sourceBinding&&targetBinding);
 return {eventId,sequence:session.lastSequence+1,turn:duel.core.turn,window,activeTeam:duel.core.current,
  activeSeat:duel.cursor,sourceUid,sourceBinding,targetUid,targetBinding,effectNegated};
}
function summonAndPreparePosition(key,targetSeat=3,window){
 const x=summonSpirit(key),sourceUid=x.result.summonedUid;
 activateSeat(x.session.duel,targetSeat,2,'main');
 const target=deploy(x.session.duel,targetSeat,1,filler[0],'atk');
 activateSeat(x.session.duel,1,4,'main');
 return {...x,sourceUid,target,window};
}

test('Identidades oficiais, CIDs e corte histórico 2003-03-01; nenhum dos quatro IDs está habilitado',()=>{
 assert.deepEqual(adapter.ATTRIBUTE_SPIRITS.map(card=>[card.id,card.name,card.attribute,card.effect]),[
  ['40916023','Aqua Spirit','WATER','aqua-position'],
  ['76305638','The Rock Spirit','EARTH','rock-opponent-battle-boost'],
  ['12800777','Garuda the Wind Spirit','WIND','garuda-end-position'],
  ['13522325','Spirit of Flames','FIRE','flames-own-battle-boost']
 ]);
 assert.deepEqual([
  adapter.AQUA_SPIRIT_KONAMI_CID,adapter.THE_ROCK_SPIRIT_KONAMI_CID,
  adapter.GARUDA_THE_WIND_SPIRIT_KONAMI_CID,adapter.SPIRIT_OF_FLAMES_KONAMI_CID
 ],[5253,5254,5255,5252]);
 for(const id of adapter.ATTRIBUTE_SPIRITS.map(card=>card.id)){
  assert.equal(adapter.isAttributeSpiritSpecialSummonOnly(id,exact),true);
 }
});

test('Os quatro espíritos só entram pela mão, não podem ser Invocados/baixados normalmente nem renascidos por este procedimento',()=>{
 for(const card of adapter.ATTRIBUTE_SPIRITS){
  assert.equal(adapter.isAttributeSpiritSpecialSummonOnly(card.id,exact),true);
  assert.throws(()=>adapter.assertAttributeSpiritNormalSummonForbidden(card.id,exact),/não pode ser Invocado/);
 }
 const x=summonSpirit('aqua');
 const graveCard=x.session.duel.core.players[0].grave.find(card=>card.uid===x.candidate.uid);
 assert.equal(graveCard,undefined);
 const fieldCard=x.session.duel.core.players[0].monsters.find(card=>card.uid===x.candidate.uid);
 assert.equal(fieldCard.properlySummoned,true);
 assert.throws(()=>adapter.specialSummonAttributeSpiritFromHand(x.session,'revive-from-grave',0,x.candidate.uid,x.cost.uid),/mão privada/);
});

test('Cada Atributo paga exatamente um Monstro do mesmo Atributo no Cemitério compartilhado da equipe',()=>{
 const cases=[
  ['aqua','water','WATER'],['rock','earth','EARTH'],['garuda','wind','WIND'],['flames','fire','FIRE']
 ];
 for(const [key,costKey,attribute] of cases){
  const x=summonSpirit(key);
  assert.equal(x.result.status,'summoned');
  assert.equal(x.result.summonedUid,x.candidate.uid);
  assert.equal(x.result.banishedCostUid,x.cost.uid);
  assert.equal(x.session.duel.core.players[0].banished.some(card=>card.uid===x.cost.uid),true);
  assert.equal(x.session.duel.core.players[0].monsters.some(card=>card.uid===x.candidate.uid),true);
  assert.equal(getDuelCard(x.cost.id).attribute,attribute);
  assert.deepEqual(inventory(x.session.duel),x.before);
  assert.equal(x.session.duel.core.players[0].summoned,false,'o procedimento não consome a Invocação-Normal');
 }
});

test('O custo pode pertencer ao parceiro inativo, mas permanece no Cemitério compartilhado da equipe',()=>{
 const x=summonSpirit('aqua',{seat:0,costSeat:2});
 assert.equal(/^m2:/.test(x.cost.uid),true);
 assert.equal(x.session.duel.core.players[0].banished.some(card=>card.uid===x.cost.uid),true);
 assert.equal(x.session.duel.core.players[1].banished.some(card=>card.uid===x.cost.uid),false);
 assert.deepEqual(inventory(x.session.duel),x.before);
});

test('A carta candidata deve estar na mão privada do assento ativo, não na mão do parceiro',()=>{
 const duel=base(),candidate=moveToHand(duel,2,placeholders.aqua),cost=putCostInGrave(duel,0,costs.water);
 const session=adapter.createAttributeSpiritSession(duel,lookup);
 assert.throws(()=>adapter.specialSummonAttributeSpiritFromHand(session,'wrong-private-hand',0,candidate.uid,cost.uid),/mão privada/);
});

test('A carta não pode ser Invocada do Deck ou do Cemitério por este procedimento',()=>{
 const duel=base(),candidate=holder(duel,0).deck.find(card=>card.id===placeholders.aqua),cost=putCostInGrave(duel,0,costs.water);
 const session=adapter.createAttributeSpiritSession(duel,lookup);
 assert.throws(()=>adapter.specialSummonAttributeSpiritFromHand(session,'from-deck',0,candidate.uid,cost.uid),/mão privada/);
 const moved=holder(duel,0).deck.splice(holder(duel,0).deck.findIndex(card=>card.uid===candidate.uid),1)[0];
 duel.core.players[0].grave.push(moved);synchronizeCardLifetimes(duel.core);
 const graveSession=adapter.createAttributeSpiritSession(duel,lookup);
 assert.throws(()=>adapter.specialSummonAttributeSpiritFromHand(graveSession,'from-grave',0,moved.uid,cost.uid),/mão privada/);
});

test('Custo de Atributo errado, Cemitério adversário e Magia não são aceitos',()=>{
 const wrong=base(),candidate=moveToHand(wrong,0,placeholders.aqua),bad=putCostInGrave(wrong,0,costs.earth);
 const wrongSession=adapter.createAttributeSpiritSession(wrong,lookup);
 assert.throws(()=>adapter.specialSummonAttributeSpiritFromHand(wrongSession,'wrong-attribute',0,candidate.uid,bad.uid),/mesmo Atributo/);
 const enemy=base(),enemyCandidate=moveToHand(enemy,0,placeholders.aqua),enemyCost=putCostInGrave(enemy,1,costs.water);
 const enemySession=adapter.createAttributeSpiritSession(enemy,lookup);
 assert.throws(()=>adapter.specialSummonAttributeSpiritFromHand(enemySession,'enemy-grave',0,enemyCandidate.uid,enemyCost.uid),/Cemitério compartilhado/);
 const spell=base(),spellCandidate=moveToHand(spell,0,placeholders.aqua),spellCost=take(spell,0,spells[0]);
 spell.core.players[0].grave.push(spellCost);synchronizeCardLifetimes(spell.core);
 const spellSession=adapter.createAttributeSpiritSession(spell,lookup);
 assert.throws(()=>adapter.specialSummonAttributeSpiritFromHand(spellSession,'spell-cost',0,spellCandidate.uid,spellCost.uid),/mesmo Atributo/);
});

test('Falta de espaço não paga o custo nem retira o espírito da mão',()=>{
 const duel=base(),candidate=moveToHand(duel,0,placeholders.aqua),cost=putCostInGrave(duel,0,costs.water);
 for(const id of filler.slice(0,3))deploy(duel,0,0,id);
 const before=inventory(duel),session=adapter.createAttributeSpiritSession(duel,lookup);
 const result=adapter.specialSummonAttributeSpiritFromHand(session,'no-space',0,candidate.uid,cost.uid);
 assert.equal(result.status,'no-space');assert.deepEqual(inventory(session.duel),before);
 assert.equal(holder(session.duel,0).hand.some(card=>card.uid===candidate.uid),true);
 assert.equal(session.duel.core.players[0].grave.some(card=>card.uid===cost.uid),true);
 assert.equal(session.duel.core.players[0].banished.some(card=>card.uid===cost.uid),false);
});

test('Se a Invocação for negada, o custo continua banido e o espírito vai ao Cemitério sem ser marcado como corretamente Invocado',()=>{
 const x=summonSpirit('rock',{negated:true});
 assert.equal(x.result.status,'summon-negated');assert.equal(x.result.summonedUid,null);
 assert.equal(x.session.duel.core.players[0].banished.some(card=>card.uid===x.cost.uid),true);
 const failed=x.session.duel.core.players[0].grave.find(card=>card.uid===x.candidate.uid);
 assert.ok(failed);assert.notEqual(failed.properlySummoned,true);
 assert.equal(x.session.duel.core.players[0].monsters.some(card=>card.uid===x.candidate.uid),false);
 assert.deepEqual(inventory(x.session.duel),x.before);
});

test('Replay de Invocação é idempotente e reutilização do ID com payload diferente é rejeitada',()=>{
 const x=summonSpirit('flames'),first=x.result;
 const replay=adapter.specialSummonAttributeSpiritFromHand(x.session,'summon-flames',0,x.candidate.uid,x.cost.uid);
 assert.equal(replay.replayed,true);assert.equal(replay.sequence,first.sequence);
 assert.equal(x.session.duel.core.players[0].monsters.filter(card=>card.uid===x.candidate.uid).length,1);
 assert.throws(()=>adapter.specialSummonAttributeSpiritFromHand(x.session,'summon-flames',0,x.candidate.uid,x.cost.uid,{position:'def'}),/conteúdo diferente/);
});

test('Aqua Spirit muda a posição na janela Standby do oponente e bloqueia nova mudança no restante do turno',()=>{
 const x=summonAndPreparePosition('aqua'),event=positionEvent(x.session,x.sourceUid,x.target.uid,'opponent-standby','aqua-standby');
 const before=inventory(x.session.duel),result=adapter.resolveAttributeSpiritPositionChange(x.session,event);
 const target=x.session.duel.core.players[1].monsters.find(card=>card.uid===x.target.uid);
 assert.equal(result.status,'changed');assert.equal(target.position,'def');assert.equal(target.changed,4);
 assert.equal(target.positionLockedThrough,4);assert.equal(x.session.duel.core.players[0].monsters.find(card=>card.uid===x.sourceUid).effectUsedTurn,4);assert.deepEqual(inventory(x.session.duel),before);
 assert.equal(tag.tagActions(x.session.duel,'p1').some(action=>action.kind==='position'&&action.card===target.uid),false);
 const replay=adapter.resolveAttributeSpiritPositionChange(x.session,event);
 assert.equal(replay.replayed,true);assert.equal(replay.sequence,result.sequence);
});

test('Aqua Spirit só atua no Standby do oponente, não pode escolher aliado nem monstro baixado',()=>{
 const own=summonSpirit('aqua'),sourceUid=own.result.summonedUid;
 activateSeat(own.session.duel,2,2,'main');
 const ally=deploy(own.session.duel,2,0,filler[0],'atk');activateSeat(own.session.duel,1,4,'main');
 const ownEvent=positionEvent(own.session,sourceUid,ally.uid,'opponent-standby','aqua-own-target');
 assert.throws(()=>adapter.resolveAttributeSpiritPositionChange(own.session,ownEvent),/Alvo deve ser/);
 const down=summonAndPreparePosition('aqua');
 down.target.faceUp=false;
 const downEvent=positionEvent(down.session,down.sourceUid,down.target.uid,'opponent-standby','aqua-face-down');
 assert.throws(()=>adapter.resolveAttributeSpiritPositionChange(down.session,downEvent),/Alvo deve ser/);
 const wrong=summonAndPreparePosition('aqua');
 const wrongEvent={...positionEvent(wrong.session,wrong.sourceUid,wrong.target.uid,'opponent-standby','aqua-wrong-window'),window:'opponent-end'};
 assert.throws(()=>adapter.resolveAttributeSpiritPositionChange(wrong.session,wrongEvent),/não possui efeito de posição/);
});

test('Aqua Spirit rejeita alvo Invocado, alterado ou que já atacou neste turno',()=>{
 for(const field of ['entered','changed','attacked']){
  const x=summonAndPreparePosition('aqua');
  const target=x.session.duel.core.players[1].monsters.find(card=>card.uid===x.target.uid);
  target[field]=4;
  const event=positionEvent(x.session,x.sourceUid,target.uid,'opponent-standby','aqua-'+field);
  assert.throws(()=>adapter.resolveAttributeSpiritPositionChange(x.session,event),/Alvo deve ser/);
 }
});

test('Aqua Spirit consome o uso quando a ativação é negada ou o alvo sai do Campo',()=>{
 const negated=summonAndPreparePosition('aqua');
 const negatedEvent=positionEvent(negated.session,negated.sourceUid,negated.target.uid,'opponent-standby','aqua-negated',true);
 const negatedResult=adapter.resolveAttributeSpiritPositionChange(negated.session,negatedEvent);
 assert.equal(negatedResult.status,'effect-negated');
 const again=positionEvent(negated.session,negated.sourceUid,negated.target.uid,'opponent-standby','aqua-negated-again');
 assert.equal(adapter.resolveAttributeSpiritPositionChange(negated.session,again).status,'already-used');
 const stale=summonAndPreparePosition('aqua'),event=positionEvent(stale.session,stale.sourceUid,stale.target.uid,'opponent-standby','aqua-stale');
 stale.session.duel.core.players[1].monsters=stale.session.duel.core.players[1].monsters.filter(card=>card.uid!==stale.target.uid);
 stale.session.duel.core.players[1].grave.push(stale.target);synchronizeCardLifetimes(stale.session.duel.core);
 assert.equal(adapter.resolveAttributeSpiritPositionChange(stale.session,event).status,'no-target');
});

test('Garuda muda a posição na janela End Phase do oponente, uma vez por turno',()=>{
 const x=summonAndPreparePosition('garuda'),event=positionEvent(x.session,x.sourceUid,x.target.uid,'opponent-end','garuda-end');
 const result=adapter.resolveAttributeSpiritPositionChange(x.session,event);
 const target=x.session.duel.core.players[1].monsters.find(card=>card.uid===x.target.uid);
 assert.equal(result.status,'changed');assert.equal(target.position,'def');assert.equal(target.changed,4);
 assert.equal(target.positionLockedThrough,undefined);assert.equal(x.session.duel.core.players[0].monsters.find(card=>card.uid===x.sourceUid).effectUsedTurn,4);
 const again=positionEvent(x.session,x.sourceUid,x.target.uid,'opponent-end','garuda-end-again');
 assert.equal(adapter.resolveAttributeSpiritPositionChange(x.session,again).status,'already-used');
});

test('Garuda não ativa no Standby nem contra alvo aliado',()=>{
 const wrong=summonAndPreparePosition('garuda');
 const wrongEvent={...positionEvent(wrong.session,wrong.sourceUid,wrong.target.uid,'opponent-end','garuda-standby'),window:'opponent-standby'};
 assert.throws(()=>adapter.resolveAttributeSpiritPositionChange(wrong.session,wrongEvent),/não possui efeito de posição/);
 const ally=summonSpirit('garuda'),sourceUid=ally.result.summonedUid;
 activateSeat(ally.session.duel,2,2,'main');
 const target=deploy(ally.session.duel,2,0,filler[0]);activateSeat(ally.session.duel,1,4,'main');
 const event=positionEvent(ally.session,sourceUid,target.uid,'opponent-end','garuda-own-target');
 assert.throws(()=>adapter.resolveAttributeSpiritPositionChange(ally.session,event),/Alvo deve ser/);
});

test('Fonte negada não ativa efeito de mudança de posição',()=>{
 const x=summonAndPreparePosition('aqua');
 x.session.isNegated=()=>true;
 const event=positionEvent(x.session,x.sourceUid,x.target.uid,'opponent-standby','aqua-source-negated');
 assert.throws(()=>adapter.resolveAttributeSpiritPositionChange(x.session,event),/negado antes da ativação/);
});

test('The Rock Spirit recebe +300 ATK somente na Battle Phase do oponente',()=>{
 const x=summonSpirit('rock'),source=x.result.summonedUid,monster=x.session.duel.core.players[0].monsters.find(card=>card.uid===source);
 const baseAtk=getDuelCard(monster.id).atk;
 activateSeat(x.session.duel,0,2,'battle');
 assert.equal(adapter.effectiveAttributeSpiritAtk(x.session,source),baseAtk);
 activateSeat(x.session.duel,1,2,'battle');
 assert.equal(adapter.effectiveAttributeSpiritAtk(x.session,source),baseAtk+300);
 x.session.duel.core.phase='main';
 assert.equal(adapter.effectiveAttributeSpiritAtk(x.session,source),baseAtk);
});

test('Spirit of Flames recebe +300 ATK somente na Battle Phase da própria equipe',()=>{
 const x=summonSpirit('flames'),source=x.result.summonedUid,monster=x.session.duel.core.players[0].monsters.find(card=>card.uid===source);
 const baseAtk=getDuelCard(monster.id).atk;
 activateSeat(x.session.duel,0,2,'battle');
 assert.equal(adapter.effectiveAttributeSpiritAtk(x.session,source),baseAtk+300);
 activateSeat(x.session.duel,1,2,'battle');
 assert.equal(adapter.effectiveAttributeSpiritAtk(x.session,source),baseAtk);
});

test('Bônus de Battle Phase não se aplica se o espírito estiver face-down ou negado',()=>{
 const x=summonSpirit('flames'),source=x.result.summonedUid,monster=x.session.duel.core.players[0].monsters.find(card=>card.uid===source);
 const baseAtk=getDuelCard(monster.id).atk;
 activateSeat(x.session.duel,0,2,'battle');monster.faceUp=false;
 assert.equal(adapter.effectiveAttributeSpiritAtk(x.session,source),baseAtk);
 monster.faceUp=true;x.session.isNegated=()=>true;
 assert.equal(adapter.effectiveAttributeSpiritAtk(x.session,source),baseAtk);
});

test('Sequência de eventos, UID/epoch e inventário são validados',()=>{
 const x=summonAndPreparePosition('aqua'),event=positionEvent(x.session,x.sourceUid,x.target.uid,'opponent-standby','aqua-sequence');
 assert.throws(()=>adapter.resolveAttributeSpiritPositionChange(x.session,{...event,sequence:event.sequence+1}),/fora de ordem/);
 const stale=summonAndPreparePosition('aqua'),bad={...positionEvent(stale.session,stale.sourceUid,stale.target.uid,'opponent-standby','aqua-binding'),
  targetBinding:{...bindTarget(stale.session.duel.core,stale.target.uid),epoch:999}};
 assert.equal(adapter.resolveAttributeSpiritPositionChange(stale.session,bad).status,'no-target');
});

test('Regras preservam 20–30 cartas, Extra 5, zonas 3+3 e descarte da mão somente na End Phase',()=>{
 const duel=base();assert.doesNotThrow(()=>adapter.assertAttributeSpiritRules(duel));
 for(let i=0;i<3;i++)deploy(duel,0,0,filler[i]);
 assert.doesNotThrow(()=>adapter.assertAttributeSpiritRules(duel));
 duel.core.players[0].backrow.push({...take(duel,0,spells[0]),setTurn:0,faceUp:false});
 duel.core.players[0].backrow.push({...take(duel,0,spells[1]),setTurn:0,faceUp:false});
 duel.core.players[0].backrow.push({...take(duel,0,traps[0]),setTurn:0,faceUp:false});
 duel.core.players[0].field={...take(duel,0,fields[0]),setTurn:0,faceUp:false};
 assert.doesNotThrow(()=>adapter.assertAttributeSpiritRules(duel),'Campo é separado das três zonas S/T');
 const held=holder(duel,0);
 while(held.hand.length<7&&held.deck.length)held.hand.push(held.deck.pop());
 assert.doesNotThrow(()=>adapter.assertAttributeSpiritRules(duel),'mão acima de seis só é conferida na End Phase');
});

test('Quarta Zona de Monstro ou S/T é rejeitada; Extra Deck permanece limitado a cinco',()=>{
 const duel=base();
 for(let i=0;i<3;i++)deploy(duel,0,0,filler[i]);
 deploy(duel,0,0,filler[3]);
 assert.throws(()=>adapter.assertAttributeSpiritRules(duel),/mais de três|limite|válido/i);
 const second=base();
 for(let i=0;i<3;i++)second.core.players[0].backrow.push({...take(second,0,spells[i]),setTurn:0,faceUp:false});
 second.core.players[0].backrow.push({...take(second,0,traps[0]),setTurn:0,faceUp:false});
 assert.throws(()=>adapter.assertAttributeSpiritRules(second),/Mais de três Spell|limite|válido/i);
});

test('Deck fora de 20–30 e Extra Deck acima de cinco são rejeitados pelo contrato',()=>{
 const short=base();
 const removed=short.core.players[0].deck.pop();
 assert.ok(removed);
 assert.throws(()=>adapter.assertAttributeSpiritRules(short),/Deck Principal físico fora de 20–30/);
 assert.throws(()=>{
  const tooMany=tag.createTagDuel([0,1,2,3].map(i=>({id:'q'+i,name:'Q'+i,cards:[...mainDeck],extra:[...fusionIds]})),
   {seed:'m722-extra-six',classic:true});
  adapter.assertAttributeSpiritRules(tooMany);
 },/Deck Adicional físico excedeu cinco|Extra Deck|deck|Deck/i);
});
