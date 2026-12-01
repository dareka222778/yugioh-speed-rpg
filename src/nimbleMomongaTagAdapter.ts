import type {CardRef,Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory,tagMemberHand} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {synchronizeCardLifetimes} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';

export const NIMBLE_MOMONGA_ID='22567609';
export const NIMBLE_MOMONGA_KONAMI_CID=4922;
export type NimbleMomongaTeam=0|1;
export type NimbleMomongaSeat=0|1|2|3;
export type NimbleMomongaLookup=(id:string)=>'nimble-momonga'|undefined;
export type NimbleMomongaNegationCheck=(duel:TagDuel['core'],uid:string)=>boolean;
type Team=NimbleMomongaTeam;
type Seat=NimbleMomongaSeat;

export type NimbleMomongaBattleEvent=Readonly<{
 eventId:string;
 battleId:string;
 sequence:number;
 turn:number;
 actorSeat:Seat;
 controllerTeam:Team;
 sourceUid:string;
 destroyedByBattle:boolean;
 sentToGy:boolean;
}>;

export type NimbleMomongaPlan=Readonly<{
 eventId:string;
 battleId:string;
 turn:number;
 actorSeat:Seat;
 controllerTeam:Team;
 sourceUid:string;
 sourceOwnerSeat:Seat;
 lpGain:1000;
 optionalSummon:true;
 faceDownDefense:true;
 targeting:false;
 mandatoryTrigger:true;
 fingerprint:string;
}>;

export type NimbleMomongaResult=Readonly<{
 eventId:string;
 battleId:string;
 sourceUid:string;
 controllerTeam:Team;
 status:'applied'|'activation-negated'|'effect-negated'|'context-invalid'|'duplicate';
 lpGained:number;
 summonedCount:number;
 replayed:boolean;
}>;

export type NimbleMomongaPrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:NimbleMomongaPlan}>
 |Readonly<{status:'not-triggered';reason:string}>;

type Receipt={fingerprint:string;result:NimbleMomongaResult};
export type NimbleMomongaSession={
 duel:TagDuel;
 lookup:NimbleMomongaLookup;
 isNegated:NimbleMomongaNegationCheck;
 lastSequence:number;
 seen:Record<string,string>;
 battleSources:Record<string,string>;
 plans:Record<string,NimbleMomongaPlan>;
 pending:Record<string,NimbleMomongaPlan>;
 receipts:Record<string,Receipt>;
};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)){
  throw new Error(label+' inválido.');
 }
}
function isTeam(value:unknown):value is Team{return value===0||value===1;}
function isSeat(value:unknown):value is Seat{return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function fingerprint(event:NimbleMomongaBattleEvent):string{
 return JSON.stringify([event.eventId,event.battleId,event.turn,event.actorSeat,event.controllerTeam,
  event.sourceUid,event.destroyedByBattle,event.sentToGy]);
}
function defaultLookup(id:string):'nimble-momonga'|undefined{
 return id===NIMBLE_MOMONGA_ID?'nimble-momonga':undefined;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation){
  throw new Error('Nimble Momonga exige TagDuel clássico 2v2.');
 }
 assertTagDuel(duel);
 const rotation=duel.core.teamRotation;
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  rotation.cursor!==duel.cursor||rotation.active[0]!==duel.active[0]||rotation.active[1]!==duel.active[1]){
  throw new Error('Rotação física 2v2 inconsistente.');
 }
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const extraUids=new Set<string>();
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const counts=Array.from({length:4},()=>({main:0,extra:0}));
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(seat===null||!duel.members[seat]||duel.members[seat].team!==seat%2){
   throw new Error('Proprietário físico não verificável: '+card.uid);
  }
  if(extraUids.has(card.uid)||getDuelCard(card.id)?.fusion)counts[seat].extra++;
  else counts[seat].main++;
 }
 for(let seat=0;seat<4;seat++){
  if(counts[seat].main<rules.mainDeckMin||counts[seat].main>rules.mainDeckMax){
   throw new Error('Deck Principal fora de 20–30 no assento '+seat+'.');
  }
  if(counts[seat].extra>rules.extraDeckMax)throw new Error('Deck Adicional excedeu cinco no assento '+seat+'.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Mais de três Monster Zones compartilhadas.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones compartilhadas.');
 }
 // A Field Zone é independente; mãos acima de seis só são tratadas na End Phase.
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const map=new Map<string,string>();
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  if(map.has(card.uid))throw new Error('UID físico duplicado.');
  map.set(card.uid,card.id);
 }
 return map;
}
function handSnapshot(duel:TagDuel):string{
 return JSON.stringify(duel.members.map(member=>tagMemberHand(duel,member.id)
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(before:Map<string,string>,hands:string,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O adapter alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O adapter alterou a identidade física: '+uid);
 if(handSnapshot(duel)!==hands)throw new Error('O adapter alterou uma mão privada.');
}
function assertActiveSeat(duel:TagDuel,team:Team,seat:Seat):void{
 if(duel.active[team]!==seat)throw new Error('O assento informado não é o participante ativo da equipe controladora.');
}
function validateSequence(session:NimbleMomongaSession,event:NimbleMomongaBattleEvent):void{
 if(!Number.isSafeInteger(event.sequence)||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn){
  throw new Error('Evento Nimble Momonga fora de sequência ou de turno.');
 }
}
function validateEvent(event:NimbleMomongaBattleEvent):void{
 if(!event||!isSeat(event.actorSeat)||!isTeam(event.controllerTeam))throw new Error('Evento de batalha Nimble Momonga inválido.');
 assertText(event.eventId,'ID de evento');
 assertText(event.battleId,'ID de batalha');
 assertText(event.sourceUid,'UID da fonte');
}
function assertSession(session:NimbleMomongaSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  !session.seen||!session.battleSources||!session.plans||!session.pending||!session.receipts){
  throw new Error('Sessão Nimble Momonga inválida.');
 }
 assertRules(session.duel);
}
function sourceInGrave(duel:TagDuel,team:Team,uid:string):CardRef|undefined{
 return duel.core.players[team].grave.find(card=>card.uid===uid);
}
function deckForSeat(duel:TagDuel,seat:Seat):CardRef[]{
 const team=(seat%2) as Team;
 return duel.active[team]===seat?duel.core.players[team].deck:duel.reserves[String(seat)].deck;
}

export function createExactNimbleMomongaLookup():NimbleMomongaLookup{return id=>defaultLookup(id);}

export function createNimbleMomongaSession(input:TagDuel,lookup:NimbleMomongaLookup=defaultLookup,
 isNegated:NimbleMomongaNegationCheck=monsterEffectsNegated):NimbleMomongaSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consultas Nimble Momonga inválidas.');
 assertRules(input);
 const duel=structuredClone(input);
 const rotation=duel.core.teamRotation;
 if(!rotation)throw new Error('Rotação física 2v2 ausente.');
 duel.active=rotation.active;duel.cursor=rotation.cursor;duel.reserves=rotation.reserves;
 const session:NimbleMomongaSession={duel,lookup,isNegated,lastSequence:0,seen:Object.create(null),
  battleSources:Object.create(null),plans:Object.create(null),pending:Object.create(null),receipts:Object.create(null)};
 assertSession(session);
 return session;
}

/** Call after battle destruction has moved the physical card into the controller team's shared GY. */
export function prepareNimbleMomongaBattleTrigger(session:NimbleMomongaSession,
 event:NimbleMomongaBattleEvent):NimbleMomongaPrepareResult{
 assertSession(session);validateEvent(event);
 if(!event.destroyedByBattle)return {status:'not-triggered',reason:'not-destroyed-by-battle'};
 if(!event.sentToGy)return {status:'not-triggered',reason:'not-sent-to-graveyard'};
 const duel=session.duel,team=event.controllerTeam;
 const source=sourceInGrave(duel,team,event.sourceUid);
 if(!source)return {status:'not-triggered',reason:'source-not-in-controller-graveyard'};
 if(session.lookup(source.id)!=='nimble-momonga')return {status:'not-triggered',reason:'source-is-not-nimble-momonga'};
 const ownerSeat=physicalSeat(source.uid);
 if(ownerSeat===null||!duel.members[ownerSeat])throw new Error('Proprietário físico da fonte não verificável.');
 assertActiveSeat(duel,team,event.actorSeat);
 if(session.isNegated(duel.core,source.uid))return {status:'not-triggered',reason:'source-effect-negated'};
 const fp=fingerprint(event),existing=session.plans[event.eventId];
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de evento Nimble Momonga reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seen[event.eventId]&&session.seen[event.eventId]!==fp){
  throw new Error('ID de evento Nimble Momonga reutilizado com payload diferente.');
 }
 const key=event.battleId+':'+event.sourceUid;
 if(session.battleSources[key]&&session.battleSources[key]!==event.eventId){
  throw new Error('Nimble Momonga já disparou para esta instância nesta batalha.');
 }
 validateSequence(session,event);
 const before=inventorySnapshot(duel),hands=handSnapshot(duel);
 const plan:NimbleMomongaPlan=Object.freeze({eventId:event.eventId,battleId:event.battleId,
  turn:event.turn,actorSeat:event.actorSeat,controllerTeam:team,sourceUid:event.sourceUid,
  sourceOwnerSeat:ownerSeat,lpGain:1000,optionalSummon:true,faceDownDefense:true,
  targeting:false,mandatoryTrigger:true,fingerprint:fp});
 session.plans[event.eventId]=plan;session.pending[event.eventId]=plan;
 session.seen[event.eventId]=fp;session.battleSources[key]=event.eventId;session.lastSequence=event.sequence;
 assertConserved(before,hands,duel);assertSession(session);
 return {status:'triggered',plan};
}

/** LP is gained first; any selected copies are then moved from the active controller's private Deck. */
export function resolveNimbleMomongaBattleTrigger(session:NimbleMomongaSession,
 event:NimbleMomongaBattleEvent,options:{negatedActivation?:boolean;negatedEffect?:boolean;summonUids?:string[]}={}):NimbleMomongaResult{
 assertSession(session);validateEvent(event);
 if(!options||options.negatedActivation!==undefined&&typeof options.negatedActivation!=='boolean'||
  options.negatedEffect!==undefined&&typeof options.negatedEffect!=='boolean'||
  options.summonUids!==undefined&&(!Array.isArray(options.summonUids)||options.summonUids.length>3)){
  throw new Error('Opções de resolução Nimble Momonga inválidas.');
 }
 const plan=session.plans[event.eventId];
 if(!plan)throw new Error('Trigger Nimble Momonga não foi preparado.');
 if(plan.fingerprint!==fingerprint(event))throw new Error('Payload de resolução Nimble Momonga diverge da ativação.');
 const cached=session.receipts[event.eventId];
 if(cached){
  if(cached.fingerprint!==plan.fingerprint)throw new Error('Replay Nimble Momonga divergente.');
  return {...cached.result,status:'duplicate',replayed:true};
 }
 if(!session.pending[event.eventId])throw new Error('Trigger Nimble Momonga não aguarda resolução.');
 validateSequence(session,event);
 const duel=session.duel,team=plan.controllerTeam;
 if(duel.core.turn!==plan.turn||duel.active[team]!==plan.actorSeat){
  throw new Error('O contexto de turno/equipe mudou antes da resolução.');
 }
 const before=inventorySnapshot(duel),hands=handSnapshot(duel);
 let status:NimbleMomongaResult['status']='context-invalid';
 let lpGained=0,summonedCount=0;
 if(options.negatedActivation===true)status='activation-negated';
 else if(options.negatedEffect===true||session.isNegated(duel.core,plan.sourceUid))status='effect-negated';
 else{
  const chosen=options.summonUids??[];
  if(new Set(chosen).size!==chosen.length)throw new Error('UID de Invocação-Especial duplicado.');
  const deck=deckForSeat(duel,plan.actorSeat);
  const freeZones=RULES_PROFILE.monsterZones-duel.core.players[team].monsters.length;
  if(chosen.length>freeZones)throw new Error('Não há Monster Zones suficientes para todas as escolhas.');
  const cards=chosen.map(uid=>{
   assertText(uid,'UID escolhido');
   const owner=physicalSeat(uid);
   if(owner!==plan.actorSeat)throw new Error('A escolha deve vir do Deck privado do participante ativo.');
   const card=deck.find(item=>item.uid===uid);
   if(!card||session.lookup(card.id)!=='nimble-momonga')throw new Error('A escolha não é uma cópia de Nimble Momonga no Deck ativo.');
   return card;
  });
  status='applied';
  duel.core.players[team].lp+=plan.lpGain;lpGained=plan.lpGain;
  for(const card of cards){
   const index=deck.findIndex(item=>item.uid===card.uid);
   if(index<0)throw new Error('A carta escolhida deixou o Deck antes da resolução.');
   deck.splice(index,1);
   const monster:Monster={...card,position:'def',faceUp:false,entered:duel.core.turn,
    changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
   duel.core.players[team].monsters.push(monster);
   summonedCount++;
  }
  if(summonedCount)synchronizeCardLifetimes(duel.core);
 }
 session.lastSequence=event.sequence;delete session.pending[event.eventId];
 const result:NimbleMomongaResult={eventId:event.eventId,battleId:event.battleId,sourceUid:plan.sourceUid,
  controllerTeam:team,status,lpGained,summonedCount,replayed:false};
 session.receipts[event.eventId]={fingerprint:plan.fingerprint,result:structuredClone(result)};
 assertConserved(before,hands,duel);assertSession(session);
 return result;
}

export function publicNimbleMomongaResult(result:NimbleMomongaResult):{
 status:NimbleMomongaResult['status'];lpGained:number;summonedCount:number;
}{
 return {status:result.status,lpGained:result.lpGained,summonedCount:result.summonedCount};
}
