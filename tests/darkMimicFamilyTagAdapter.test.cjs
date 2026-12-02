'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {sendMonsterToGrave}=require('../dist/monsterExit');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/darkMimicFamilyTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||card.field===true)return false;
  const name=card.englishName||card.name;if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const monsters=unique('monster',10),spells=unique('spell',6),traps=unique('trap',6);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.equal(monsters.length,10);assert.equal(spells.length,6);assert.equal(traps.length,6);assert.equal(fusionIds.length,5);
const deck=[...monsters.slice(0,8),...spells,...traps];assert.equal(deck.length,20);
const fixture={lv1:monsters[0],lv3:monsters[1],other:monsters[2],blockers:monsters.slice(3,6)};
const defs={
 [fixture.lv1]:{kind:'monster',effect:'dark-mimic-lv1'},
 [fixture.lv3]:{kind:'monster',effect:'dark-mimic-lv3'}
};
const lookup=id=>defs[id];
let scenarios=0,completed=0,inventoryChecks=0,privateChecks=0;
function check(name,fn){scenarios++;test(name,()=>{fn();completed++;});}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'m'+i,name:'M'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m735-dark-mimic-family'});
 return adapter.createDarkMimicSession(duel,lookup,isNegated);
}
function holder(duel,seat){const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];}
function take(duel,seat,id,zones=['hand','deck','extra']){
 const h=holder(duel,seat);for(const zone of zones){const list=h[zone]||[],i=list.findIndex(c=>c.id===id);if(i>=0)return list.splice(i,1)[0];}
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function placeInZone(duel,seat,id,zone){
 const h=holder(duel,seat),other=zone==='deck'?'hand':'deck';
 let index=(h[zone]||[]).findIndex(c=>c.id===id);
 if(index>=0)return h[zone][index];
 index=(h[other]||[]).findIndex(c=>c.id===id);
 if(index<0)throw new Error('Fixture card not found in private zones: '+seat+'/'+id);
 const [card]=h[other].splice(index,1);h[zone].push(card);return card;
}
function deploy(session,ownerSeat,team,id,faceUp=true,position='atk'){
 const card=take(session.duel,ownerSeat,id),turn=session.duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,lastSummonedTurn:turn,changed:turn,attacked:0,
  atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[team].monsters.push(monster);synchronizeCardLifetimes(session.duel.core);return monster;
}
function snapshot(duel){
 const result={};for(let seat=0;seat<4;seat++){const h=holder(duel,seat);
  result[seat]={deck:h.deck.map(c=>c.uid),hand:h.hand.map(c=>c.uid)};}return result;
}
function inventory(duel){return new Map(tagInventory(duel).filter(c=>c.entityKind!=='token').map(c=>[c.uid,c.id]));}
function assertInventory(before,duel){
 const after=inventory(duel);assert.equal(after.size,before.size);for(const [uid,id] of before)assert.equal(after.get(uid),id);inventoryChecks++;
}
function assertNoPrivate(before,duel){assert.deepEqual(snapshot(duel),before);privateChecks++;}
function assertDraw(before,duel,seat,count){
 const after=snapshot(duel);
 for(let i=0;i<4;i++){const old=before[i],now=after[i];if(i!==seat){assert.deepEqual(now,old);continue;}
  assert.equal(now.hand.length,old.hand.length+count);assert.equal(now.deck.length,old.deck.length-count);
  assert.deepEqual(now.hand.slice(0,old.hand.length),old.hand);
  assert.deepEqual(now.hand.slice(old.hand.length),old.deck.slice(0,count));assert.deepEqual(now.deck,old.deck.slice(count));}
 privateChecks++;
}
function flipEvent(session,id,source,sequence=1){
 return {eventId:id,sequence,turn:session.duel.core.turn,sourceUid:source.uid};
}
function flipResolution(event,activeSeat,effectNegated=false){
 return {eventId:event.eventId+'-resolve',activationEventId:event.eventId,sequence:event.sequence+1,
  turn:event.turn,activeSeat,effectNegated};
}
function standbyEvent(session,id,source,sequence=1){
 session.duel.core.phase='main';
 return {eventId:id,sequence,turn:session.duel.core.turn,activeSeat:session.duel.cursor,
  phase:'standby',sourceUid:source.uid};
}
function standbyResolution(event,activeSeat,overrides={}){
 return {eventId:event.eventId+'-resolve',activationEventId:event.eventId,sequence:event.sequence+1,
  turn:event.turn,activeSeat,...overrides};
}
function battleEvent(session,id,source,sequence=session.lastSequence+1){
 return {eventId:id,sequence,turn:session.duel.core.turn,sourceUid:source.uid,battleDestroyed:true,sentToGrave:true};
}
function battleResolution(event,activeSeat,overrides={}){
 return {eventId:event.eventId+'-resolve',activationEventId:event.eventId,sequence:event.sequence+1,
  turn:event.turn,activeSeat,...overrides};
}
function summonByLv1(session,id='summon-origin'){
 const source=deploy(session,0,0,fixture.lv1),event=standbyEvent(session,id,source);
 adapter.prepareDarkMimicStandby(session,event);
 const target=placeInZone(session.duel,2,fixture.lv3,'deck');
 const resolution=standbyResolution(event,2,{targetUid:target.uid,sourceZone:'deck'});
 const result=adapter.resolveDarkMimicStandby(session,resolution);
 assert.equal(result.status,'summoned');
 const monster=session.duel.core.players[0].monsters.find(m=>m.uid===target.uid);
 assert.ok(monster);return {source,target,monster,event,resolution};
}
function battleDraw(session,id,monster){
 const event=battleEvent(session,id,monster);
 adapter.prepareDarkMimicBattleDestroyed(session,event);
 assert.equal(sendMonsterToGrave(session.duel.core,monster.uid,true,'destroy'),true);
 synchronizeCardLifetimes(session.duel.core);
 return {event,resultEvent:battleResolution(event,session.duel.active[0])};
}

check('Identidades/CIDs são exatos e as duas cartas continuam fora do catálogo/certificação',()=>{
 assert.equal(adapter.DARK_MIMIC_LV1_ID,'74713516');assert.equal(adapter.DARK_MIMIC_LV3_ID,'01102515');
 assert.equal(adapter.DARK_MIMIC_LV1_CID,6101);assert.equal(adapter.DARK_MIMIC_LV3_CID,6102);
 for(const id of [adapter.DARK_MIMIC_LV1_ID,adapter.DARK_MIMIC_LV3_ID]){
  assert.equal(enabledCardIds.includes(id),false);assert.equal(getDuelCard(id),undefined);}
});
check('FLIP do LV1 compra uma carta para o assento ativo da equipe controladora, não para o dono físico inativo',()=>{
 const session=setup(),source=deploy(session,0,0,fixture.lv1,false,'def');source.faceUp=true;
 const event=flipEvent(session,'flip-draw',source),plan=adapter.prepareDarkMimicFlip(session,event);
 assert.ok(plan);assert.equal(plan.activeSeat,2);
 const before=snapshot(session.duel),inv=inventory(session.duel);
 const result=adapter.resolveDarkMimicFlip(session,flipResolution(event,2));
 assert.equal(result.status,'drawn-1');assertDraw(before,session.duel,2,1);assertInventory(inv,session.duel);
});
check('LV1 face-down não ativa FLIP antes de ser virado',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1,false,'def');
 assert.equal(adapter.prepareDarkMimicFlip(session,flipEvent(session,'not-flipped',source)),undefined);
});
check('FLIP negado não compra e não altera mãos privadas',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1),event=flipEvent(session,'flip-negated',source);
 adapter.prepareDarkMimicFlip(session,event);const before=snapshot(session.duel);
 const result=adapter.resolveDarkMimicFlip(session,flipResolution(event,2,true));
 assert.equal(result.status,'effect-negated');assertNoPrivate(before,session.duel);
});
check('Standby envia LV1 como custo ao Cemitério do proprietário físico antes de resolver',()=>{
 const session=setup(),source=deploy(session,0,0,fixture.lv1),before=inventory(session.duel),priv=snapshot(session.duel);
 const event=standbyEvent(session,'standby-cost',source),plan=adapter.prepareDarkMimicStandby(session,event);
 assert.ok(plan);assert.equal(session.duel.core.players[0].monsters.some(m=>m.uid===source.uid),false);
 assert.ok(session.duel.core.players[0].grave.some(c=>c.uid===source.uid));
 assertInventory(before,session.duel);assertNoPrivate(priv,session.duel);
});
check('LV1 pode invocar LV3 do Deck privado do assento ativo e marca a origem persistente',()=>{
 const session=setup(),source=deploy(session,0,0,fixture.lv1),event=standbyEvent(session,'standby-deck',source);
 adapter.prepareDarkMimicStandby(session,event);
 const target=placeInZone(session.duel,2,fixture.lv3,'deck');const before=snapshot(session.duel),inv=inventory(session.duel);
 const result=adapter.resolveDarkMimicStandby(session,standbyResolution(event,2,{targetUid:target.uid,sourceZone:'deck'}));
 assert.equal(result.status,'summoned');assertInventory(inv,session.duel);
 assert.equal(session.duel.core.players[0].monsters.some(m=>m.uid===target.uid),true);
 assert.equal(session.summonedByLv1[target.uid].sourceUid,source.uid);
 assertPrivateMoveCheck(before,session.duel,2,'deck',target.uid);
});
function assertPrivateMoveCheck(before,duel,seat,zone,uid){
 const after=snapshot(duel);
 for(let i=0;i<4;i++){if(i!==seat){assert.deepEqual(after[i],before[i]);continue;}
  const expected={deck:before[i].deck.filter(x=>zone!=='deck'||x!==uid),hand:before[i].hand.filter(x=>zone!=='hand'||x!==uid)};
  assert.deepEqual(after[i],expected);}
 privateChecks++;
}
check('LV1 também invoca LV3 da mão privada ativa',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1),event=standbyEvent(session,'standby-hand',source);
 adapter.prepareDarkMimicStandby(session,event);const target=placeInZone(session.duel,2,fixture.lv3,'hand');
 const before=snapshot(session.duel);
 assert.equal(adapter.resolveDarkMimicStandby(session,standbyResolution(event,2,{targetUid:target.uid,sourceZone:'hand'})).status,'summoned');
 assertPrivateMoveCheck(before,session.duel,2,'hand',target.uid);
});
check('A mão/deck do parceiro inativo nunca é pesquisada pelo efeito de Standby',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1),event=standbyEvent(session,'partner-private',source);
 adapter.prepareDarkMimicStandby(session,event);const partner=placeInZone(session.duel,0,fixture.lv3,'deck');
 const before=snapshot(session.duel),result=adapter.resolveDarkMimicStandby(session,standbyResolution(event,2,{targetUid:partner.uid,sourceZone:'deck'}));
 assert.equal(result.status,'no-target');assertNoPrivate(before,session.duel);
});
check('Sem LV3 disponível o custo já pago permanece e nenhum monstro é concedido',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1),event=standbyEvent(session,'no-lv3',source);
 adapter.prepareDarkMimicStandby(session,event);const held=holder(session.duel,2),missing=placeInZone(session.duel,2,fixture.lv3,'deck');
 held.deck.splice(held.deck.findIndex(c=>c.uid===missing.uid),1);session.duel.core.players[0].grave.push(missing);synchronizeCardLifetimes(session.duel.core);
 const before=inventory(session.duel);const result=adapter.resolveDarkMimicStandby(session,standbyResolution(event,2));
 assert.equal(result.status,'no-target');assertInventory(before,session.duel);
 assert.ok(session.duel.core.players[0].grave.some(c=>c.uid===source.uid));
});
check('Standby é uma vez por turno por instância mesmo se a fonte retornar ao campo',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1),event=standbyEvent(session,'once-per-turn',source);
 adapter.prepareDarkMimicStandby(session,event);
 const grave=session.duel.core.players[0].grave,index=grave.findIndex(c=>c.uid===source.uid),[ref]=grave.splice(index,1);
 session.duel.core.players[0].monsters.push({...ref,position:'atk',faceUp:true,entered:session.duel.core.turn,
  lastSummonedTurn:session.duel.core.turn,changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:0});
 synchronizeCardLifetimes(session.duel.core);
 assert.throws(()=>adapter.prepareDarkMimicStandby(session,{...event,eventId:'once-per-turn-again',sequence:2}),/já usado neste turno/);
});
check('LV1 negado antes da ativação não paga o custo',()=>{
 const session=setup(2,()=>true),source=deploy(session,2,0,fixture.lv1);
 assert.throws(()=>adapter.prepareDarkMimicStandby(session,standbyEvent(session,'standby-negated',source)),/não está face-up e ativo/);
 assert.ok(session.duel.core.players[0].monsters.some(m=>m.uid===source.uid));
});
check('Standby fora do assento ativo/turno correto é rejeitado',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1),event=standbyEvent(session,'wrong-active-seat',source);
 assert.throws(()=>adapter.prepareDarkMimicStandby(session,{...event,activeSeat:0}),/fora do assento/);
 assert.ok(session.duel.core.players[0].monsters.some(m=>m.uid===source.uid));
});
check('Negação após pagar o custo impede a Invocação, mas não devolve LV1',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1),event=standbyEvent(session,'standby-chain-negated',source);
 adapter.prepareDarkMimicStandby(session,event);const target=placeInZone(session.duel,2,fixture.lv3,'deck');
 const result=adapter.resolveDarkMimicStandby(session,standbyResolution(event,2,{targetUid:target.uid,sourceZone:'deck',effectNegated:true}));
 assert.equal(result.status,'effect-negated');assert.ok(session.duel.core.players[0].grave.some(c=>c.uid===source.uid));
 assert.ok(holder(session.duel,2).deck.some(c=>c.uid===target.uid));
});
check('Zona de Monstro cheia na resolução impede a Invocação sem consumir o LV3',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.lv1),event=standbyEvent(session,'no-monster-zone',source);
 adapter.prepareDarkMimicStandby(session,event);
 deploy(session,2,0,fixture.blockers[0]);deploy(session,0,0,fixture.blockers[1]);deploy(session,2,0,fixture.blockers[2]);
 const target=placeInZone(session.duel,2,fixture.lv3,'deck');const before=snapshot(session.duel);
 assert.equal(adapter.resolveDarkMimicStandby(session,standbyResolution(event,2,{targetUid:target.uid,sourceZone:'deck'})).status,'no-zone');
 assert.deepEqual(snapshot(session.duel),before);
});
check('LV3 invocado por LV1 compra duas cartas quando destruído em batalha',()=>{
 const session=setup(),{target,monster}=summonByLv1(session),before=snapshot(session.duel);
 const {event,resultEvent}=battleDraw(session,'lv3-draw-two',monster);
 const result=adapter.resolveDarkMimicBattleDestroyed(session,resultEvent);
 assert.equal(result.status,'drawn-2');assert.equal(result.drawCount,2);assertDraw(before,session.duel,2,2);
});
check('LV3 invocado por outro método compra apenas uma carta',()=>{
 const session=setup(),monster=deploy(session,0,0,fixture.lv3),before=snapshot(session.duel);
 const {event,resultEvent}=battleDraw(session,'lv3-draw-one',monster);
 assert.equal(adapter.resolveDarkMimicBattleDestroyed(session,resultEvent).status,'drawn-1');
 assertDraw(before,session.duel,2,1);
});
check('A origem LV1 persiste por JSON e restaura a quantidade de compra 2',()=>{
 const session=setup(),{monster}=summonByLv1(session,'persist-origin');
 const metadata=JSON.parse(JSON.stringify(adapter.snapshotDarkMimicMetadata(session)));
 const restored=adapter.createDarkMimicSession(session.duel,lookup,undefined,metadata);
 assert.equal(restored.summonedByLv1[monster.uid].sourceUid,session.summonedByLv1[monster.uid].sourceUid);
 assert.equal(restored.summonedByLv1[monster.uid].binding.epoch,session.summonedByLv1[monster.uid].binding.epoch);
});
check('Sair e retornar ao campo invalida a origem LV1 e reduz o draw a uma carta',()=>{
 const session=setup(),{monster}=summonByLv1(session,'origin-reentry');
 const player=session.duel.core.players[0],index=player.monsters.findIndex(m=>m.uid===monster.uid),[card]=player.monsters.splice(index,1);
 player.grave.push({uid:card.uid,id:card.id});synchronizeCardLifetimes(session.duel.core);
 const gi=player.grave.findIndex(c=>c.uid===monster.uid),[ref]=player.grave.splice(gi,1);
 player.monsters.push({...ref,position:'atk',faceUp:true,entered:session.duel.core.turn,lastSummonedTurn:session.duel.core.turn,
  changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:0});synchronizeCardLifetimes(session.duel.core);
 const monsterAgain=player.monsters.find(m=>m.uid===monster.uid),before=snapshot(session.duel);
 const {resultEvent}=battleDraw(session,'origin-reentry-battle',monsterAgain);
 assert.equal(adapter.resolveDarkMimicBattleDestroyed(session,resultEvent).status,'drawn-1');
 assertDraw(before,session.duel,2,1);
});
check('LV3 face-down também compra quando destruído por batalha e enviado ao Cemitério',()=>{
 const session=setup(),monster=deploy(session,0,0,fixture.lv3,false,'def'),before=snapshot(session.duel);
 const {resultEvent}=battleDraw(session,'face-down-lv3',monster);
 assert.equal(adapter.resolveDarkMimicBattleDestroyed(session,resultEvent).status,'drawn-1');
 assertDraw(before,session.duel,2,1);
});
check('Efeito destruído por Spell não recebe o gatilho exclusivo de batalha',()=>{
 const session=setup(),monster=deploy(session,2,0,fixture.lv3);
 assert.throws(()=>adapter.prepareDarkMimicBattleDestroyed(session,{...battleEvent(session,'effect-destroy',monster),battleDestroyed:false}),/destruído em batalha/);
});
check('Carta não enviada ao Cemitério não recebe o gatilho de LV3',()=>{
 const session=setup(),monster=deploy(session,2,0,fixture.lv3);
 assert.throws(()=>adapter.prepareDarkMimicBattleDestroyed(session,{...battleEvent(session,'not-grave',monster),sentToGrave:false}),/enviado ao Cemitério/);
});
check('Negação do gatilho de batalha impede a compra',()=>{
 const session=setup(),monster=deploy(session,2,0,fixture.lv3),{event,resultEvent}=battleDraw(session,'battle-negated',monster);
 const before=snapshot(session.duel),result=adapter.resolveDarkMimicBattleDestroyed(session,{...resultEvent,effectNegated:true});
 assert.equal(result.status,'effect-negated');assertNoPrivate(before,session.duel);
});
check('Deck com menos de duas cartas causa derrota sem compra parcial',()=>{
 const session=setup(),{monster}=summonByLv1(session,'deckout-origin'),held=holder(session.duel,2);
 const spent=held.deck.splice(1);session.duel.core.players[0].grave.push(...spent);synchronizeCardLifetimes(session.duel.core);const before=snapshot(session.duel);
 const {resultEvent}=battleDraw(session,'deckout-battle',monster);
 const result=adapter.resolveDarkMimicBattleDestroyed(session,resultEvent);
 assert.equal(result.status,'deck-out');assert.equal(session.duel.core.phase,'finished');
 assert.equal(session.duel.core.winner,session.duel.core.players[1].id);assertNoPrivate(before,session.duel);
});
check('A regra de mão 6 só é verificada na End Phase, não durante a compra de LV3',()=>{
 const session=setup(),{monster}=summonByLv1(session,'hand-limit-origin'),held=holder(session.duel,2);
 while(held.hand.length<6){const c=held.deck.shift();assert.ok(c);held.hand.push(c);}
 synchronizeCardLifetimes(session.duel.core);const before=held.hand.length;
 const {resultEvent}=battleDraw(session,'hand-limit-draw',monster);
 assert.equal(adapter.resolveDarkMimicBattleDestroyed(session,resultEvent).status,'drawn-2');
 assert.equal(held.hand.length,before+2);
});
check('Replay do gatilho de batalha não compra novamente',()=>{
 const session=setup(),monster=deploy(session,2,0,fixture.lv3),{event,resultEvent}=battleDraw(session,'battle-replay',monster);
 const first=adapter.resolveDarkMimicBattleDestroyed(session,resultEvent),count=holder(session.duel,2).hand.length;
 const replay=adapter.resolveDarkMimicBattleDestroyed(session,resultEvent);
 assert.equal(first.status,'drawn-1');assert.equal(replay.status,'duplicate');assert.equal(holder(session.duel,2).hand.length,count);
});
check('Quatro rotações 2v2 preservam mãos privadas, inventário e regras do proprietário',()=>{
 for(const first of [0,1,2,3]){
  const session=setup(first),team=first%2,source=deploy(session,first,team,fixture.lv1);
  const event=flipEvent(session,'rotation-flip-'+first,source),plan=adapter.prepareDarkMimicFlip(session,event);
  assert.equal(plan.activeSeat,session.duel.active[team]);
  const before=snapshot(session.duel),inv=inventory(session.duel);
  adapter.resolveDarkMimicFlip(session,flipResolution(event,plan.activeSeat));
  assertDraw(before,session.duel,plan.activeSeat,1);assertInventory(inv,session.duel);
  for(const p of session.duel.core.players){assert.ok(p.monsters.length<=3);assert.ok(p.backrow.length<=3);}
  for(const h of Object.values(session.duel.reserves))assert.ok(h.extra.length<=5);
 }
});
after(()=>{
 const root=path.resolve(__dirname,'..'),manifest=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9/manifest.json'),'utf8'));
 const rev=manifest.revisions.find(x=>x.id===manifest.current),catalog=JSON.parse(fs.readFileSync(path.join(root,'catalog/engine-v9',rev.file),'utf8'));
 const evidence={mission:'M735',passed:completed===scenarios,scenarioCount:scenarios,completed,
  cards:[{id:adapter.DARK_MIMIC_LV1_ID,name:'Dark Mimic LV1'},{id:adapter.DARK_MIMIC_LV3_ID,name:'Dark Mimic LV3'}],
  verifiedCards:2,catalogRevision:manifest.current,certifiedCardsBefore:catalog.cards.length,certifiedCardsAfter:catalog.cards.length,
  newCertifications:0,cardsAbsentFromEngineCatalog:!catalog.cards.some(c=>[adapter.DARK_MIMIC_LV1_ID,adapter.DARK_MIMIC_LV3_ID].includes(String(c.id))),
  inventoryChecks,privateChecks,inventoryGrants:0,integratedIntoCentralResolver:false,discordLiveValidated:false,productionChanged:false};
 fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
 fs.writeFileSync(path.join(root,'artifacts/m735-dark-mimic-family-results.json'),JSON.stringify(evidence,null,2)+'\n');
});
