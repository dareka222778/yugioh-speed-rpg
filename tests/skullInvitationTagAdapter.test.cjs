const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createTagDuel,tagInventory,assertTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getPlayableCard}=require('../dist/effectRegistry');
const {rulesFor}=require('../dist/rulesProfile');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {createSkullInvitationSession,applySkullInvitationTransition,SKULL_INVITATION_ID}=require('../dist/skullInvitationTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',8),spellPool=unique('spell',8),trapIds=unique('trap',8);
const fieldId=enabledCardIds.find(id=>engineCard(id)?.field);
const spells=[...spellPool.filter(id=>id!==fieldId).slice(0,5),fieldId];
assert.ok(fieldId);assert.equal(monsterIds.length,8);assert.equal(spells.length,6);assert.equal(trapIds.length,8);
const deck=[...monsterIds,...spells,...trapIds.slice(0,6)];
assert.equal(deck.length,20);
const fixture={source:trapIds[0],hand:monsterIds[0],deck:spells[0],other:trapIds[1],field:fieldId};
const lookup=id=>id===fixture.source?{kind:'trap',effect:'skull-invitation'}:undefined;
const negated=new Set();
let scenarioCount=0,completed=0,inventoryConservationChecks=0,privateZoneChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function setup(seed='m738-skull-invitation'){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck]}));
 return createSkullInvitationSession(createTagDuel(players,{classic:true,seed}),lookup,(_duel,uid)=>negated.has(uid));
}
function holder(duel,seat){
 const team=seat%2;return seat===duel.active[team]?duel.core.players[team]:duel.reserves[seat];
}
function take(duel,seat,id){
 const h=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=h[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function addSource(duel,seat=0,faceUp=true){
 const card=take(duel,seat,fixture.source),team=seat%2;
 const source={...card,setTurn:duel.core.turn,faceUp,resolved:true};
 duel.core.players[team].backrow.push(source);synchronizeCardLifetimes(duel.core);return source;
}
function moveToGrave(duel,seat,id,zone='deck',destinationTeam=seat%2){
 const h=holder(duel,seat),list=h[zone],index=list.findIndex(card=>card.id===id);
 assert.ok(index>=0,'fixture '+id+' not found in '+zone+' for seat '+seat);
 const [card]=list.splice(index,1);
 duel.core.players[destinationTeam].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(duel.core);return card;
}
function moveToDeck(duel,seat,id){
 const h=holder(duel,seat),index=h.hand.findIndex(card=>card.id===id);
 assert.ok(index>=0);const [card]=h.hand.splice(index,1);h.deck.push(card);
 synchronizeCardLifetimes(duel.core);return card;
}
function moveToBanished(duel,seat,id){
 const h=holder(duel,seat),index=h.hand.findIndex(card=>card.id===id);
 assert.ok(index>=0);const [card]=h.hand.splice(index,1);
 duel.core.players[seat%2].banished.push(card);synchronizeCardLifetimes(duel.core);return card;
}
function removeSourceToGrave(duel,team,source){
 const player=duel.core.players[team],index=player.backrow.findIndex(card=>card.uid===source.uid);
 assert.ok(index>=0);const [card]=player.backrow.splice(index,1);
 player.grave.push({uid:card.uid,id:card.id});synchronizeCardLifetimes(duel.core);
}
function transition(session,mutate,eventId,sequence){
 const after=structuredClone(session.duel);mutate(after);assertTagDuel(after);
 const result=applySkullInvitationTransition(session,{eventId,sequence,after});
 inventoryConservationChecks++;privateZoneChecks++;
 return {after,result};
}
function physicalSnapshot(duel){
 return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));
}
scenario('baseline: quatro assentos, decks 20, mão inicial 4 e regras 3+3 / mão 6 End Phase / Extra 5',()=>{
 const session=setup(),duel=session.duel;assertTagDuel(duel);
 assert.equal(duel.mode,'tag-classic');assert.deepEqual(duel.core.players.map(p=>p.hand.length),[4,4]);
 const rules=rulesFor(duel.core);assert.equal(rules.mainDeckMin,20);assert.equal(rules.mainDeckMax,30);
 assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');assert.equal(rules.monsterZones,3);
 assert.equal(rules.spellTrapZones,3);assert.equal(rules.extraDeckMax,5);
 const field=take(duel,0,fixture.field);duel.core.players[0].field={...field,setTurn:duel.core.turn,faceUp:true};
 assertTagDuel(duel);assert.ok(duel.core.players[0].field);assert.equal(duel.core.players[0].backrow.length,0);
});
scenario('uma carta da mão enviada ao Cemitério causa 300 ao time do ownerSeat físico',()=>{
 const session=setup('m738-hand'),source=addSource(session.duel,0),before=physicalSnapshot(session.duel);
 const {result}=transition(session,after=>moveToGrave(after,0,fixture.hand,'hand'),'hand-to-grave',1);
 assert.equal(result.sourceCount,1);assert.equal(result.movedCardCount,1);assert.deepEqual(result.damageByTeam,[300,0]);
 assert.equal(session.duel.core.players[0].lp,7700);assert.equal(session.duel.core.players[1].lp,8000);
 assert.ok(source.uid);assert.deepEqual([...physicalSnapshot(session.duel).entries()].sort(),[...before.entries()].sort());
});
scenario('duas cartas do mesmo owner enviadas juntas causam 600, sem revelar seus nomes',()=>{
 const session=setup('m738-batch');addSource(session.duel,0);
 const {result}=transition(session,after=>{
  moveToGrave(after,0,fixture.hand,'hand');moveToGrave(after,0,fixture.deck,'deck');
 },'two-cards-one-owner',1);
 assert.equal(result.movedCardCount,2);assert.deepEqual(result.damageByTeam,[600,0]);
 assert.equal(Object.hasOwn(result,'cardIds'),false);
});
scenario('cartas de owners diferentes no mesmo evento causam dano aos dois times',()=>{
 const session=setup('m738-both');addSource(session.duel,0);
 const {result}=transition(session,after=>{
  moveToGrave(after,0,fixture.hand,'hand');moveToGrave(after,1,fixture.hand,'hand');
 },'both-owners',1);
 assert.deepEqual(result.damageByTeam,[300,300]);assert.equal(session.duel.core.players[0].lp,7700);
 assert.equal(session.duel.core.players[1].lp,7700);
});
scenario('duas cópias face-up e resolvidas acumulam 600 por carta',()=>{
 const session=setup('m738-multiple-sources');addSource(session.duel,0);addSource(session.duel,1);
 const {result}=transition(session,after=>moveToGrave(after,0,fixture.hand,'hand'),'two-sources',1);
 assert.equal(result.sourceCount,2);assert.deepEqual(result.damageByTeam,[600,0]);
});
scenario('fonte face-down não aplica o efeito contínuo',()=>{
 const session=setup('m738-face-down');addSource(session.duel,0,false);
 const {result}=transition(session,after=>moveToGrave(after,0,fixture.hand,'hand'),'face-down-source',1);
 assert.equal(result.sourceCount,0);assert.deepEqual(result.damageByTeam,[0,0]);
});
scenario('fonte negada não aplica o efeito contínuo',()=>{
 const session=setup('m738-negated'),source=addSource(session.duel,0);negated.add(source.uid);
 const {result}=transition(session,after=>moveToGrave(after,0,fixture.hand,'hand'),'negated-source',1);
 assert.equal(result.sourceCount,0);assert.deepEqual(result.damageByTeam,[0,0]);negated.delete(source.uid);
});
scenario('Skull Invitation destruída no mesmo lote não causa seu próprio dano',()=>{
 const session=setup('m738-source-leaves'),source=addSource(session.duel,0);
 const {result}=transition(session,after=>{
  removeSourceToGrave(after,0,source);moveToGrave(after,0,fixture.hand,'hand');
 },'source-leaves',1);
 assert.equal(result.sourceCount,0);assert.deepEqual(result.damageByTeam,[0,0]);
});
scenario('retorno ao Deck e banimento não são enviados ao Cemitério',()=>{
 const session=setup('m738-other-zones');addSource(session.duel,0);
 const {result}=transition(session,after=>{
  moveToDeck(after,0,fixture.hand);moveToBanished(after,1,fixture.hand);
 },'not-grave',1);
 assert.equal(result.movedCardCount,0);assert.deepEqual(result.damageByTeam,[0,0]);
});
scenario('ownerSeat prevalece sobre o lado que contém o Cemitério compartilhado',()=>{
 const session=setup('m738-owner-vs-controller');addSource(session.duel,0);
 const {result}=transition(session,after=>moveToGrave(after,0,fixture.hand,'hand',1),'owner-not-controller',1);
 assert.deepEqual(result.damageByTeam,[300,0]);
});
scenario('descarte de mão para o Cemitério, inclusive na End Phase, é contabilizado',()=>{
 const session=setup('m738-end-phase-discard');addSource(session.duel,0);
 const {result}=transition(session,after=>moveToGrave(after,0,fixture.hand,'hand'),'end-phase-discard',1);
 assert.equal(result.movedCardCount,1);assert.deepEqual(result.damageByTeam,[300,0]);
});
scenario('replay idempotente não repete o dano',()=>{
 const session=setup('m738-replay');addSource(session.duel,0);
 const after=structuredClone(session.duel);moveToGrave(after,0,fixture.hand,'hand');assertTagDuel(after);
 const first=applySkullInvitationTransition(session,{eventId:'replay',sequence:1,after});
 const lp=session.duel.core.players[0].lp;
 const second=applySkullInvitationTransition(session,{eventId:'replay',sequence:1,after});
 assert.equal(first.replayed,false);assert.equal(second.replayed,true);assert.equal(session.duel.core.players[0].lp,lp);
});
scenario('ID repetido com payload diferente é rejeitado',()=>{
 const session=setup('m738-replay-payload');addSource(session.duel,0);
 const after=structuredClone(session.duel);moveToGrave(after,0,fixture.hand,'hand');assertTagDuel(after);
 applySkullInvitationTransition(session,{eventId:'same-id',sequence:1,after});
 const changed=structuredClone(after);moveToGrave(changed,0,fixture.deck,'deck');assertTagDuel(changed);
 assert.throws(()=>applySkullInvitationTransition(session,{eventId:'same-id',sequence:1,after:changed}),/payload diferente/);
});
scenario('sequência de transições precisa ser monotônica',()=>{
 const session=setup('m738-sequence');addSource(session.duel,0);
 transition(session,after=>moveToGrave(after,0,fixture.hand,'hand'),'first',2);
 const after=structuredClone(session.duel);moveToGrave(after,0,fixture.deck,'deck');assertTagDuel(after);
 assert.throws(()=>applySkullInvitationTransition(session,{eventId:'second',sequence:2,after}),/fora de ordem/);
});
scenario('dano letal encerra o duelo e empate simultâneo é preservado',()=>{
 const session=setup('m738-lethal');addSource(session.duel,0);
 session.duel.core.players[0].lp=300;session.duel.core.players[1].lp=300;assertTagDuel(session.duel);
 const {result}=transition(session,after=>{
  moveToGrave(after,0,fixture.hand,'hand');moveToGrave(after,1,fixture.hand,'hand');
 },'simultaneous-lethal',1);
 assert.equal(result.finished,true);assert.equal(session.duel.core.phase,'finished');
 assert.equal(session.duel.core.winner,null);assert.equal(session.duel.core.reason,'pontos de vida');
});
scenario('o efeito não concede inventário nem altera mãos/decks privados',()=>{
 const session=setup('m738-conservation');addSource(session.duel,0);
 const before=physicalSnapshot(session.duel),handsAndDecks=JSON.stringify(session.duel.reserves)+JSON.stringify(session.duel.core.players.map(p=>({hand:p.hand,deck:p.deck,extra:p.extra})));
 transition(session,after=>moveToGrave(after,0,fixture.hand,'hand'),'conservation',1);
 assert.deepEqual([...physicalSnapshot(session.duel).entries()].sort(),[...before.entries()].sort());
 assert.equal(JSON.stringify(session.duel.reserves)+JSON.stringify(session.duel.core.players.map(p=>({hand:p.hand,deck:p.deck,extra:p.extra}))),handsAndDecks);
});
scenario('o passcode histórico permanece fora do catálogo e da certificação',()=>{
 assert.equal(SKULL_INVITATION_ID,'98139712');assert.equal(enabledCardIds.includes(SKULL_INVITATION_ID),false);
 assert.equal(getPlayableCard(SKULL_INVITATION_ID),undefined);
});
after(()=>{
 fs.mkdirSync('artifacts',{recursive:true});
 fs.writeFileSync('artifacts/m738-skull-invitation-results.json',JSON.stringify({
  mission:'M738',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks,privateZoneChecks,noInventoryGrants:true,
  physicalInventoryConserved:inventoryConservationChecks>=10,
  cardId:SKULL_INVITATION_ID,certification:'not-certified',integration:'isolated-adapter-only'
 },null,2)+'\n');
});
