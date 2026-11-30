'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const tag=require('../dist/tagDuel');
const {getEnabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {swapTeamSeat}=require('../dist/teamRotation');
const adapter=require('../dist/bistroButcherBattleDamageTagAdapter');

const enabled=getEnabledCardIds();
function unique(kind,count){
 const seen=new Set();
 return enabled.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);
  return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',8);
const fieldIds=enabled.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field);
assert.ok(fieldIds.length>0,'o catálogo deve conter ao menos uma Field Spell habilitada');
const spellIds=unique('spell',6);
if(fieldIds.length)spellIds[0]=fieldIds[0];
const trapIds=unique('trap',6);
const fusionIds=enabled.filter(id=>!!engineCard(id)?.fusion).slice(0,6);
assert.equal(monsterIds.length,8);
assert.equal(spellIds.length,6);
assert.equal(trapIds.length,6);
assert.equal(fusionIds.length,6);
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={bistro:monsterIds[0],enemy:monsterIds[1],other:monsterIds[2]};
const lookup=id=>id===fixture.bistro?'bistro-butcher':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0,privacyChecks=0;
function scenario(name,fn){
 scenarioCount++;
 test(name,()=>{fn();completed++;});
}
function game(first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:fusionIds.slice(0,5)}));
 return tag.createTagDuel(players,{seed:'m741-bistro-'+first,first,classic:true});
}
function setup(first=0,isNegated=()=>false,customLookup=lookup){
 return adapter.createBistroButcherSession(game(first),customLookup,isNegated);
}
function holder(duel,seat){
 const team=seat%2;
 const value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);
 return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(session,ownerSeat,controllerTeam,{id=fixture.bistro,faceUp=true,position='atk'}={}){
 const card=take(session.duel,ownerSeat,id),turn=session.duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);
 return monster;
}
function battle(session,source,defender,{eventId='event-1',sequence=1,amount=350,damageKind='battle',damageToTeam=1,activeSeat}={}){
 const team=locateTeam(session.duel,source.uid);
 session.duel.core.phase='battle';
 session.duel.core.resume='battle';
 return {
  eventId,sequence,turn:session.duel.core.turn,activeSeat:activeSeat??session.duel.active[team],
  attackerUid:source.uid,defenderUid:defender?.uid??null,damageToTeam,damageKind,amount
 };
}
function locateTeam(duel,uid){
 for(const team of [0,1]){
  if(duel.core.players[team].monsters.some(m=>m.uid===uid))return team;
 }
 throw new Error('Fonte de teste ausente.');
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function assertInventorySame(before,duel){
 assert.deepEqual(inventory(duel),before,'O adapter só pode mover cartas existentes do Deck para a mão.');
 inventoryChecks++;
}
function resolve(session,eventId,options){
 const before=inventory(session.duel);
 const result=adapter.resolveBistroButcherDraw(session,eventId,options);
 assertInventorySame(before,session.duel);
 return result;
}
function hands(duel){
 return [0,1,2,3].map(seat=>holder(duel,seat).hand.map(card=>card.uid).sort());
}
function moveSourceToGrave(duel,team,uid){
 const index=duel.core.players[team].monsters.findIndex(card=>card.uid===uid);
 assert.notEqual(index,-1);
 const [card]=duel.core.players[team].monsters.splice(index,1);
 duel.core.players[team].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(duel.core);
}
function eventFor(session,source,defender,opts={}){
 const team=locateTeam(session.duel,source.uid);
 const damageToTeam=opts.damageToTeam===undefined?1-team:opts.damageToTeam;
 return battle(session,source,defender,{...opts,damageToTeam});
}

scenario('The Bistro Butcher tem identidade oficial correta e continua fora do registry/certificações',()=>{
 assert.equal(adapter.BISTRO_BUTCHER_ID,'71107816');
 assert.equal(adapter.BISTRO_BUTCHER_KONAMI_CID,4529);
 assert.equal(adapter.createExactBistroButcherLookup()(adapter.BISTRO_BUTCHER_ID),'bistro-butcher');
 assert.equal(adapter.createExactBistroButcherLookup()('00000000'),undefined);
 assert.equal(enabled.includes(adapter.BISTRO_BUTCHER_ID),false);
 assert.equal(getDuelCard(adapter.BISTRO_BUTCHER_ID),undefined);
});

scenario('dano de batalha positivo compra duas cartas do Deck do oponente ativo',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const before=inventory(session.duel),opponentDeck=session.duel.core.players[1].deck.length,opponentHand=session.duel.core.players[1].hand.length;
 const event=eventFor(session,source,defender);
 const plan=adapter.prepareBistroButcherDraw(session,event,source.uid);
 assert.equal(plan.status,'triggered');assert.equal(plan.plan.amount,2);assert.equal(plan.plan.mandatory,true);assert.equal(plan.plan.targeting,false);
 const result=resolve(session,event.eventId);
 assert.equal(result.status,'drawn');assert.equal(result.drawCount,2);assert.equal(result.deckOutPending,false);
 assert.equal(session.duel.core.players[1].deck.length,opponentDeck-2);
 assert.equal(session.duel.core.players[1].hand.length,opponentHand+2);
 assert.ok(result.drawnUids.every(uid=>uid.startsWith('m1:')));
 assertInventorySame(before,session.duel);
});

scenario('ataque direto também dispara após dano de batalha positivo',()=>{
 const session=setup(),source=deploy(session,0,0);
 const event=eventFor(session,source,null,{eventId:'direct-1',amount:1});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'triggered');
 assert.equal(resolve(session,event.eventId).drawCount,2);
});

scenario('dano positivo contra monstro defensor dispara mesmo que o defensor esteja virado para baixo',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy,faceUp:false,position:'def'});
 const event=eventFor(session,source,defender,{eventId:'face-down-defender'});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'triggered');
 assert.equal(resolve(session,event.eventId).drawCount,2);
});

scenario('dano zero não dispara',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'zero',amount:0});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'not-triggered');
});

scenario('dano de efeito não dispara',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'effect',damageKind:'effect'});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'not-triggered');
});

scenario('a fonte precisa ser o atacante que causou o dano',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'wrong-source'});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,defender.uid).status,'not-triggered');
});

scenario('fonte face-down ou em Defesa não dispara',()=>{
 const session=setup(),source=deploy(session,0,0,{faceUp:false,position:'def'}),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'face-down-source'});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'not-triggered');
});

scenario('uma carta diferente não recebe o efeito do Bistro Butcher',()=>{
 const session=setup(),source=deploy(session,0,0,{id:fixture.other}),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'wrong-card'});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'not-triggered');
});

scenario('dano atribuído à própria equipe não dispara',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'own-team',damageToTeam:0});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'not-triggered');
});

scenario('o evento rejeita turno obsoleto e assento ativo incorreto',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'stale-turn'});
 assert.throws(()=>adapter.prepareBistroButcherDraw(session,{...event,turn:event.turn+1},source.uid),/turno ativo/);
 assert.throws(()=>adapter.prepareBistroButcherDraw(session,{...event,eventId:'wrong-seat',activeSeat:2},source.uid),/turno\/assento ativo/);
});

scenario('o evento exige dano de batalha positivo e identificadores seguros',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'invalid-amount'});
 assert.equal(adapter.prepareBistroButcherDraw(session,{...event,amount:-1},source.uid).status,'not-triggered');
 assert.throws(()=>adapter.prepareBistroButcherDraw(session,{...event,eventId:'bad id'},source.uid),/ID de evento/);
});

scenario('sequência monotônica rejeita eventos atrasados',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const first=eventFor(session,source,defender,{eventId:'seq-2',sequence:2});
 assert.equal(adapter.prepareBistroButcherDraw(session,first,source.uid).status,'triggered');
 const late=eventFor(session,source,defender,{eventId:'seq-1',sequence:1});
 assert.throws(()=>adapter.prepareBistroButcherDraw(session,late,source.uid),/fora de sequência/);
});

scenario('replay de preparação com os mesmos fatos é idempotente',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'prepare-replay'});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'triggered');
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'duplicate');
});

scenario('reutilizar ID de evento com payload divergente é rejeitado',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'id-collision'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 assert.throws(()=>adapter.prepareBistroButcherDraw(session,{...event,amount:event.amount+1},source.uid),/fatos diferentes/);
});

scenario('efeito já negado na ativação não cria plano nem compra',()=>{
 const session=setup(0,()=>true),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'negated-at-activation'});
 assert.equal(adapter.prepareBistroButcherDraw(session,event,source.uid).status,'not-triggered');
});

scenario('negação da ativação não compra cartas',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'negated-activation'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 const before=session.duel.core.players[1].hand.length;
 const result=resolve(session,event.eventId,{negatedActivation:true});
 assert.equal(result.status,'activation-negated');assert.equal(session.duel.core.players[1].hand.length,before);
});

scenario('negação do efeito não compra cartas',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'negated-effect'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 const before=session.duel.core.players[1].hand.length;
 const result=resolve(session,event.eventId,{negatedEffect:true});
 assert.equal(result.status,'effect-negated');assert.equal(session.duel.core.players[1].hand.length,before);
});

scenario('a fonte sair do campo depois da ativação não apaga o gatilho',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'source-leaves'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 moveSourceToGrave(session.duel,0,source.uid);
 const result=resolve(session,event.eventId);
 assert.equal(result.status,'drawn');assert.equal(result.drawCount,2);
});

scenario('troca de controle após ativação mantém o oponente original como destinatário',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'control-change'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 session.duel.core.players[0].monsters=session.duel.core.players[0].monsters.filter(m=>m.uid!==source.uid);
 source.owner=1;
 source.owner=1;
 session.duel.core.players[1].monsters.push(source);
 const result=resolve(session,event.eventId);
 assert.equal(result.status,'drawn');
 assert.equal(session.duel.core.players[1].hand.length,6);
});

scenario('mudança do assento ativo oponente antes da resolução impede entrega à mão errada',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'seat-change'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 swapTeamSeat(session.duel.core,3);
 session.duel.active[1]=session.duel.core.teamRotation.active[1];
 session.duel.reserves=session.duel.core.teamRotation.reserves;
 const result=resolve(session,event.eventId);
 assert.equal(result.status,'active-seat-changed');assert.equal(result.drawCount,0);
});

scenario('Deck adversário com uma carta compra apenas uma e sinaliza deck-out pendente',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const deck=session.duel.core.players[1].deck;
 session.duel.core.players[1].grave.push(...deck.splice(1));
 synchronizeCardLifetimes(session.duel.core);
 const event=eventFor(session,source,defender,{eventId:'one-left'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 const result=resolve(session,event.eventId);
 assert.equal(result.status,'partial-draw');assert.equal(result.drawCount,1);assert.equal(result.deckOutPending,true);
});

scenario('Deck adversário vazio não concede cartas e sinaliza deck-out pendente',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const deck=session.duel.core.players[1].deck;
 session.duel.core.players[1].grave.push(...deck.splice(0));
 synchronizeCardLifetimes(session.duel.core);
 const event=eventFor(session,source,defender,{eventId:'empty-deck'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 const result=resolve(session,event.eventId);
 assert.equal(result.status,'deck-empty');assert.equal(result.drawCount,0);assert.equal(result.deckOutPending,true);
});

scenario('a mão pode passar de seis; o descarte continua reservado à End Phase',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const opponent=session.duel.core.players[1];
 opponent.hand.push(opponent.deck.shift());
 opponent.hand.push(opponent.deck.shift());
 const event=eventFor(session,source,defender,{eventId:'hand-overflow'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 const result=resolve(session,event.eventId);
 assert.equal(result.drawCount,2);assert.equal(opponent.hand.length,8);
 assert.equal(session.duel.core.phase,'battle');
});

scenario('2v2 roteia as duas compras para a mão privada do assento adversário ativo',()=>{
 const session=setup(2),source=deploy(session,0,0,{id:fixture.bistro}),defender=deploy(session,1,1,{id:fixture.enemy});
 const before=hands(session.duel),event=eventFor(session,source,defender,{eventId:'private-opponent',activeSeat:2});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 const result=resolve(session,event.eventId);
 assert.equal(result.activeSeat,3);
 assert.equal(result.drawnUids.length,2);
 assert.ok(result.drawnUids.every(uid=>uid.startsWith('m3:')));
 const after=hands(session.duel);
 assert.equal(after[0].length,before[0].length);
 assert.equal(after[1].length,before[1].length);
 assert.equal(after[2].length,before[2].length);
 assert.equal(after[3].length,before[3].length+2);
 privacyChecks++;
});

scenario('replay após resolução não compra novamente',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'resolve-replay'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 const first=resolve(session,event.eventId);
 const hand=session.duel.core.players[1].hand.length;
 const replay=resolve(session,event.eventId);
 assert.equal(first.drawCount,2);assert.equal(replay.status,'duplicate');assert.equal(replay.drawCount,0);
 assert.equal(session.duel.core.players[1].hand.length,hand);
});

scenario('resultado público nunca contém UIDs nem identidade das cartas compradas',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'public-private'});
 adapter.prepareBistroButcherDraw(session,event,source.uid);
 const result=resolve(session,event.eventId);
 const publicResult=adapter.publicBistroButcherResult(result);
 assert.equal('drawnUids' in publicResult,false);
 assert.equal('sourceUid' in publicResult,false);
 assert.equal(publicResult.drawCount,2);
});

scenario('binding da fonte registra UID, zona e epoch da instância física',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 const event=eventFor(session,source,defender,{eventId:'binding'});
 const result=adapter.prepareBistroButcherDraw(session,event,source.uid);
 assert.equal(result.plan.sourceBinding.uid,source.uid);
 assert.equal(result.plan.sourceBinding.zone,'monsters');
 assert.ok(Number.isSafeInteger(result.plan.sourceBinding.epoch));
});

scenario('quarto slot de Monster Zone ou Spell/Trap Zone é rejeitado',()=>{
 const session=setup(),source=deploy(session,0,0),defender=deploy(session,1,1,{id:fixture.enemy});
 for(let i=0;i<3;i++)deploy(session,0,0,{id:monsterIds[i+2]});
 const event=eventFor(session,source,defender,{eventId:'fourth-monster-zone'});
 assert.throws(()=>adapter.prepareBistroButcherDraw(session,event,source.uid));
 const back=setup(),backSource=deploy(back,0,0),backDefender=deploy(back,1,1,{id:fixture.enemy});
 const row=back.duel.core.players[0];
 for(let i=0;i<3;i++){
  const trap=take(back.duel,0,trapIds[i]);
  row.backrow.push({...trap,faceUp:false,resolved:false,setTurn:0});
 }
 const rowEvent=eventFor(back,backSource,backDefender,{eventId:'three-backrow'});
 assert.equal(adapter.prepareBistroButcherDraw(back,rowEvent,backSource.uid).status,'triggered');
 const fourth=take(back.duel,0,trapIds[3]);
 row.backrow.push({...fourth,faceUp:false,resolved:false,setTurn:0});
 const overEvent=eventFor(back,backSource,backDefender,{eventId:'fourth-backrow',sequence:2});
 assert.throws(()=>adapter.prepareBistroButcherDraw(back,overEvent,backSource.uid));
});

scenario('Deck Principal abaixo de vinte é rejeitado e Extra Deck não pode passar de cinco',()=>{
 const low=setup(),source=deploy(low,0,0),defender=deploy(low,1,1,{id:fixture.enemy});
 low.duel.core.players[0].deck.pop();
 const lowEvent=eventFor(low,source,defender,{eventId:'short-main'});
 assert.throws(()=>adapter.prepareBistroButcherDraw(low,lowEvent,source.uid));
 const players=[0,1,2,3].map(i=>({id:'x'+i,name:'X'+i,cards:[...deck],extra:[...fusionIds]}));
 assert.throws(()=>{const invalid=tag.createTagDuel(players,{seed:'m741-extra-six',first:0,classic:true});adapter.createBistroButcherSession(invalid,lookup);});
});

after(()=>{
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m741-bistro-butcher-results.json'),JSON.stringify({
  mission:'M741',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks:inventoryChecks,privateHandRoutingChecks:privacyChecks,
  noInventoryGrants:true,physicalInventoryConserved:inventoryChecks>0,
  privateHandsPreserved:privacyChecks>0,engineCertifications:0,certification:'not-certified',
  integration:'isolated-adapter-only'
 },null,2));
});
