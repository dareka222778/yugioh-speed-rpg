'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {getDuelCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {
 SOLAR_FLARE_DRAGON_ID,SOLAR_FLARE_DRAGON_KONAMI_CID,BOWGANIAN_ID,BOWGANIAN_KONAMI_CID,
 createBurnLedger,captureBurnPhaseEvent,resolveBurnPhaseTrigger,solarFlareCanBeAttacked
}=require('../dist/standbyEndPhaseBurnTagAdapter');

const enabled=getEnabledCardIds();
const monsters=enabled.filter(id=>getDuelCard(id)?.kind==='monster'&&!getDuelCard(id)?.fusion);
const pyroIds=monsters.filter(id=>getDuelCard(id)?.race==='Pyro');
const nonPyro=monsters.filter(id=>getDuelCard(id)?.race!=='Pyro');
const solarPlaceholder=nonPyro[0];
const bowganianPlaceholder=nonPyro.find(id=>id!==solarPlaceholder);
assert.ok(solarPlaceholder&&bowganianPlaceholder&&pyroIds.length>=2,'Fixtures precisam de dois monstros comuns e dois Pyro habilitados.');
const excluded=new Set([solarPlaceholder,bowganianPlaceholder,pyroIds[0],pyroIds[1]]);
const fillers=monsters.filter(id=>!excluded.has(id)).slice(0,16);
const deck=[solarPlaceholder,bowganianPlaceholder,pyroIds[0],pyroIds[1],...fillers];
assert.equal(deck.length,20);
assert.equal(new Set(deck).size,20);
for(const id of deck)assert.ok(enabled.includes(id));

function base(first=0,seed='m704-burn'){
 const players=[
  {id:'p0',name:'Azul A',cards:[...deck],extra:[]},
  {id:'p1',name:'Vermelho A',cards:[...deck],extra:[]},
  {id:'p2',name:'Azul B',cards:[...deck],extra:[]},
  {id:'p3',name:'Vermelho B',cards:[...deck],extra:[]}
 ];
 return createTagDuel(players,{seed,first,classic:true});
}
function holder(duel,seat){
 const team=seat%2;
 if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[seat];
 if(!held)throw new Error('Reserva física indisponível: '+seat);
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
function addMonster(duel,seat,team,id,{faceUp=true,position='atk'}={}){
 const card=take(duel,seat,id);
 const monster={...card,position,faceUp,entered:duel.core.turn,changed:duel.core.turn,
  attacked:0,atkBoost:0,defBoost:0,owner:seat%2};
 duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(duel.core);
 return monster;
}
function removeMonsterToGrave(duel,team,uid){
 const pool=duel.core.players[team].monsters,index=pool.findIndex(card=>card.uid===uid);
 assert.ok(index>=0);
 const [card]=pool.splice(index,1);
 duel.core.players[team].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(duel.core);
}
function moveToHand(duel,seat,id){
 const held=holder(duel,seat);
 if(held.hand.some(card=>card.id===id))return held.hand.find(card=>card.id===id);
 const index=held.deck.findIndex(card=>card.id===id);
 assert.ok(index>=0);
 const [card]=held.deck.splice(index,1);
 held.hand.push(card);
 return card;
}
function inventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function lookupsFor(negated=new Set()){
 return {
  isSolarFlareDragon:id=>id===solarPlaceholder,
  isBowganian:id=>id===bowganianPlaceholder,
  isPyro:id=>id===solarPlaceholder||pyroIds.includes(id),
  isEffectNegated:(_state,uid)=>negated.has(uid)
 };
}
function phaseEvent(duel,phase,eventId='m704-event',sequence=1,overrides={}){
 return {kind:'tag-burn-phase',eventId,sequence,turn:duel.core.turn,team:duel.core.current,seat:duel.cursor,phase,...overrides};
}
function resolve(duel,ledger,pending,effectNegated=false){
 return resolveBurnPhaseTrigger(duel,ledger,{
  kind:'tag-burn-resolution',eventId:pending.eventId,sourceUid:pending.sourceUid,
  turn:pending.turn,effectNegated
 });
}

test('official identities and historical source constants are fixed',()=>{
 assert.equal(SOLAR_FLARE_DRAGON_ID,'45985838');
 assert.equal(SOLAR_FLARE_DRAGON_KONAMI_CID,5974);
 assert.equal(BOWGANIAN_ID,'52090844');
 assert.equal(BOWGANIAN_KONAMI_CID,5687);
});

test('Solar Flare Dragon schedules 500 damage only in its controller End Phase',()=>{
 const duel=base(),solar=addMonster(duel,2,0,solarPlaceholder),before=inventory(duel);
 const lookups=lookupsFor();
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','solar-end'),lookups);
 assert.equal(captured.status,'scheduled');assert.equal(captured.scheduled,1);
 assert.equal(captured.ledger.pending[0].sourceUid,solar.uid);
 assert.equal(captured.ledger.pending[0].controllerTeam,0);
 assert.equal(captured.ledger.pending[0].targetTeam,1);
 const result=resolve(duel,captured.ledger,captured.ledger.pending[0]);
 assert.equal(result.status,'damage');
 assert.deepEqual(result.damage,{team:1,amount:500});
 assert.deepEqual(inventory(duel),before);
});

test('Bowganian schedules 600 damage only in its controller Standby Phase',()=>{
 const duel=base(),bow=addMonster(duel,0,0,bowganianPlaceholder);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'standby','bow-standby'),lookupsFor());
 assert.equal(captured.status,'scheduled');assert.equal(captured.scheduled,1);
 assert.equal(captured.ledger.pending[0].sourceUid,bow.uid);
 const result=resolve(duel,captured.ledger,captured.ledger.pending[0]);
 assert.deepEqual(result.damage,{team:1,amount:600});
});

test('Standby and End Phase route only to their matching source families',()=>{
 const duel=base();
 addMonster(duel,0,0,bowganianPlaceholder);
 addMonster(duel,2,0,solarPlaceholder);
 const lookups=lookupsFor();
 const standby=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'standby','standby-only'),lookups);
 assert.equal(standby.scheduled,1);
 assert.equal(standby.ledger.pending[0].cardKind,'bowganian');
 const end=captureBurnPhaseEvent(duel,standby.ledger,phaseEvent(duel,'end','end-only',2),lookups);
 assert.equal(end.scheduled,1);
 assert.equal(end.ledger.pending[1].cardKind,'solar-flare-dragon');
});

test('a team partner-owned Solar Flare Dragon is controlled by the shared team field',()=>{
 const duel=base(),solar=addMonster(duel,2,0,solarPlaceholder);
 assert.match(solar.uid,/^m2:/);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','partner-owned'),lookupsFor());
 assert.equal(captured.ledger.pending[0].controllerTeam,0);
 assert.equal(captured.ledger.pending[0].targetTeam,1);
});

test('each face-up copy schedules its own damage instruction',()=>{
 const duel=base();
 addMonster(duel,0,0,solarPlaceholder);
 addMonster(duel,2,0,solarPlaceholder);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','two-copies'),lookupsFor());
 assert.equal(captured.scheduled,2);
 assert.equal(captured.ledger.pending.length,2);
 const results=captured.ledger.pending.map(item=>resolve(duel,captured.ledger,item));
 assert.deepEqual(results.map(item=>item.damage),[{team:1,amount:500},{team:1,amount:500}]);
});

test('a source negated before the phase event does not schedule a trigger',()=>{
 const duel=base(),solar=addMonster(duel,0,0,solarPlaceholder);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','negated-before'),lookupsFor(new Set([solar.uid])));
 assert.equal(captured.status,'no-trigger');
 assert.equal(captured.scheduled,0);
 assert.equal(captured.ledger.processed[0].status,'no-trigger');
});

test('a trigger negated at resolution produces no damage and is consumed once',()=>{
 const duel=base(),solar=addMonster(duel,0,0,solarPlaceholder);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','negated-at-resolution'),lookupsFor());
 const pending=captured.ledger.pending[0];
 const result=resolve(duel,captured.ledger,pending,true);
 assert.equal(result.status,'effect-negated');
 assert.equal(result.damage,null);
 const replay=resolve(duel,result.ledger,pending);
 assert.equal(replay.status,'duplicate');
 assert.equal(solar.uid,pending.sourceUid);
});

test('a source that leaves the Monster Zone before resolution cannot burn',()=>{
 const duel=base(),solar=addMonster(duel,0,0,solarPlaceholder);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','source-left'),lookupsFor());
 removeMonsterToGrave(duel,0,solar.uid);
 const result=resolve(duel,captured.ledger,captured.ledger.pending[0]);
 assert.equal(result.status,'source-moved');
 assert.equal(result.damage,null);
});

test('the same event is idempotent and a conflicting replay is rejected',()=>{
 const duel=base();addMonster(duel,0,0,solarPlaceholder);
 const event=phaseEvent(duel,'end','event-replay');
 const first=captureBurnPhaseEvent(duel,createBurnLedger(),event,lookupsFor());
 const replay=captureBurnPhaseEvent(duel,first.ledger,event,lookupsFor());
 assert.equal(replay.status,'duplicate');
 assert.equal(replay.ledger.pending.length,1);
 assert.throws(()=>captureBurnPhaseEvent(duel,first.ledger,{...event,phase:'standby'},lookupsFor()),/Replay divergente/i);
});

test('a second phase event cannot activate the same copy twice in one turn',()=>{
 const duel=base();addMonster(duel,0,0,solarPlaceholder);
 const first=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','first-end',1),lookupsFor());
 const second=captureBurnPhaseEvent(duel,first.ledger,phaseEvent(duel,'end','second-end',2),lookupsFor());
 assert.equal(second.status,'no-trigger');
 assert.equal(second.scheduled,0);
 assert.equal(second.ledger.pending.length,1);
 assert.equal(second.ledger.processed.at(-1).status,'already-used');
});

test('out-of-order phase sequence is rejected',()=>{
 const duel=base();addMonster(duel,0,0,solarPlaceholder);
 const first=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','sequence-two',2),lookupsFor());
 assert.throws(()=>captureBurnPhaseEvent(duel,first.ledger,phaseEvent(duel,'end','sequence-one',1),lookupsFor()),/fora de ordem/i);
});

test('an event from the non-current team or physical seat is rejected',()=>{
 const duel=base();
 assert.throws(()=>captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','wrong-team',1,{team:1}),lookupsFor()),/assento físico|equipe/i);
 assert.throws(()=>captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','wrong-seat',1,{seat:2}),lookupsFor()),/assento físico|equipe/i);
});

test('no source records a bounded no-trigger event without mutating inventory',()=>{
 const duel=base(),before=inventory(duel);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'standby','empty-field'),lookupsFor());
 assert.equal(captured.status,'no-trigger');
 assert.equal(captured.ledger.processed.length,1);
 assert.deepEqual(inventory(duel),before);
});

test('Solar Flare Dragon is protected by another face-up Pyro on its shared field',()=>{
 const duel=base(),solar=addMonster(duel,0,0,solarPlaceholder);
 addMonster(duel,2,0,pyroIds[0]);
 assert.equal(solarFlareCanBeAttacked(duel,solar.uid,lookupsFor()),false);
});

test('another team Pyro does not protect Solar Flare Dragon',()=>{
 const duel=base(),solar=addMonster(duel,0,0,solarPlaceholder);
 addMonster(duel,1,1,pyroIds[0]);
 assert.equal(solarFlareCanBeAttacked(duel,solar.uid,lookupsFor()),true);
});

test('a face-down Pyro does not protect Solar Flare Dragon',()=>{
 const duel=base(),solar=addMonster(duel,0,0,solarPlaceholder);
 addMonster(duel,2,0,pyroIds[0],{faceUp:false,position:'def'});
 assert.equal(solarFlareCanBeAttacked(duel,solar.uid,lookupsFor()),true);
});

test('two Solar Flare Dragons protect each other but not themselves',()=>{
 const duel=base(),first=addMonster(duel,0,0,solarPlaceholder),second=addMonster(duel,2,0,solarPlaceholder);
 const lookups=lookupsFor();
 assert.equal(solarFlareCanBeAttacked(duel,first.uid,lookups),false);
 assert.equal(solarFlareCanBeAttacked(duel,second.uid,lookups),false);
});

test('a negated Solar Flare Dragon can be attacked despite another Pyro',()=>{
 const duel=base(),solar=addMonster(duel,0,0,solarPlaceholder);
 addMonster(duel,2,0,pyroIds[0]);
 assert.equal(solarFlareCanBeAttacked(duel,solar.uid,lookupsFor(new Set([solar.uid]))),true);
});

test('the adapter does not enforce the six-card hand limit before End Phase',()=>{
 const duel=base(),solar=addMonster(duel,0,0,solarPlaceholder);
 const held=holder(duel,0);
 while(held.hand.length<7){const card=held.deck.shift();assert.ok(card,'Deck físico deve ter carta para o teste de mão 7.');held.hand.push(card);}
 assert.equal(held.hand.length,7);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','overflow-before-end'),lookupsFor());
 assert.equal(captured.scheduled,1);
});

test('capture and resolution preserve every physical UID and never grant inventory',()=>{
 const duel=base(),before=inventory(duel);
 const solar=addMonster(duel,2,0,solarPlaceholder);
 const afterMove=inventory(duel);
 const captured=captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','conservation'),lookupsFor());
 const resolved=resolve(duel,captured.ledger,captured.ledger.pending[0]);
 assert.deepEqual(inventory(duel),afterMove);
 assert.equal(new Set(inventory(duel)).size,before.length);
 assert.ok(inventory(duel).some(value=>value.startsWith(solar.uid+'|')));
});

test('the shared 3-monster-zone cap is enforced without counting Field Zone',()=>{
 const duel=base();
 addMonster(duel,0,0,solarPlaceholder);
 addMonster(duel,0,0,bowganianPlaceholder);
 addMonster(duel,0,0,pyroIds[0]);
 addMonster(duel,0,0,pyroIds[1]);
 assert.throws(()=>captureBurnPhaseEvent(duel,createBurnLedger(),phaseEvent(duel,'end','overfull-field'),lookupsFor()));
});
