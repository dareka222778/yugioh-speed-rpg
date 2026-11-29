import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {CardRef,DuelState,Monster} from './duelEngine';

export const THE_TRICKY_ID='14778250';
export const CYBER_STEIN_ID='69015963';
export type PaidSummonTeam=0|1;
export type PaidSummonSeat=0|1|2|3;
export type PaidSummonEffect='the-tricky'|'cyber-stein';
export type PaidSummonDefinition={kind:'monster';effect:PaidSummonEffect};
export type PaidSummonLookup=(id:string)=>PaidSummonDefinition|undefined;
export type PaidSummonNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type PaidSummonEventBase={
 eventId:string;sequence:number;turn:number;activeSeat:PaidSummonSeat
};
export type TheTrickyEvent=PaidSummonEventBase&{
 sourceUid:string;discardUid:string;summonNegated?:boolean;position?:'atk'|'def'
};
export type CyberSteinEvent=PaidSummonEventBase&{
 sourceUid:string;fusionUid?:string;effectNegated?:boolean
};
export type PaidSummonResult={
 eventId:string;sourceUid:string;status:
  'summoned'|'summon-negated'|'effect-negated'|'paid-and-lost'|
  'insufficient-lp'|'source-lost'|'fusion-lost'|'zone-full';
 team:PaidSummonTeam;activeSeat:PaidSummonSeat;sourceOwnerSeat?:PaidSummonSeat;
 operation?:'discard-and-summon'|'pay-5000-and-summon-fusion';
 costUid?:string;fusionUid?:string;position?:'atk'|'def';
 lpBefore?:number;lpAfter?:number;lpPaid?:number;replayed:boolean
};
type Receipt={fingerprint:string;result:PaidSummonResult};
type Held={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type PrivateSnapshot=Record<string,{deck:string[];hand:string[];extra:string[]}>;
type LocatedMonster={team:PaidSummonTeam;monster:Monster};
export type PaidSummonSession={
 duel:TagDuel;lookup:PaidSummonLookup;isNegated:PaidSummonNegationCheck;
 lastSequence:number;receipts:Record<string,Receipt>
};
export const defaultPaidSummonLookup:PaidSummonLookup=(id)=>{
 if(id===THE_TRICKY_ID)return {kind:'monster',effect:'the-tricky'};
 if(id===CYBER_STEIN_ID)return {kind:'monster',effect:'cyber-stein'};
 return undefined;
};
const validTeam=(value:unknown):value is PaidSummonTeam=>value===0||value===1;
const validSeat=(value:unknown):value is PaidSummonSeat=>value===0||value===1||value===2||value===3;
function validId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||
  !/^[-a-zA-Z0-9:_]+$/.test(value)||['__proto__','constructor','prototype'].includes(value)){
  throw new Error(label+' inválido.');
 }
}
function physicalSeat(uid:string):PaidSummonSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as PaidSummonSeat;
}
function fingerprint(value:unknown):string{
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||!Array.isArray(duel.core.players)||
  duel.core.players.length!==2||!Array.isArray(duel.active)||duel.active.length!==2||
  !Array.isArray(duel.members)||duel.members.length!==4||!duel.reserves||
  !duel.core.teamRotation||!Array.isArray(duel.core.chain)){
  throw new Error('O adapter exige um TagDuel clássico 2v2 válido.');
 }
}
function heldForSeat(duel:TagDuel,seat:PaidSummonSeat):Held{
 const team=seat%2;
 if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Zona privada do assento físico indisponível.');
 return held;
}
/** The Field Zone is independent. Hand size is intentionally not checked during Main Phase;
 * the owner's six-card limit is applied by the host at the End Phase. */
export function assertPaidSummonRules(duel:TagDuel):void{
 assertClassicShape(duel);assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.extraDeckMax!==5||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5 são obrigatórios.');
 }
 const extraUids=new Set<string>(),main=[0,0,0,0],extra=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>3)throw new Error('Mais de três Monster Zones na equipe.');
  if(player.backrow.length>3)throw new Error('Mais de três Spell/Trap Zones na equipe.');
  if(player.field&&getDuelCard(player.field.id)?.kind!=='spell')throw new Error('A Field Zone aceita somente Magias.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(duel.members[seat]?.team!==seat%2)throw new Error('UID físico não corresponde ao assento proprietário.');
  const info=getDuelCard(card.id);
  if(!info)throw new Error('Carta física fora do catálogo habilitado: '+card.id);
  if(extraUids.has(card.uid)||!!info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)
   throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
}
function assertSession(session:PaidSummonSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||!session.receipts||typeof session.receipts!=='object'||
  Array.isArray(session.receipts)||!Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  Object.keys(session.receipts).length>4096){
  throw new Error('Sessão M728 inválida.');
 }
 assertPaidSummonRules(session.duel);
}
function inventorySnapshot(duel:TagDuel):string[]{
 return tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function assertInventoryUnchanged(before:string[],duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(inventorySnapshot(duel)))
  throw new Error('O adapter concedeu, removeu ou alterou uma carta física.');
}
function privateSnapshot(duel:TagDuel):PrivateSnapshot{
 const result:PrivateSnapshot={};
 for(let seat=0;seat<4;seat++){
  const held=heldForSeat(duel,seat as PaidSummonSeat);
  result[String(seat)]={
   deck:held.deck.map(card=>card.uid).sort(),
   hand:held.hand.map(card=>card.uid).sort(),
   extra:(held.extra??[]).map(card=>card.uid).sort()
  };
 }
 return result;
}
function assertPrivateExcept(
 before:PrivateSnapshot,duel:TagDuel,allowedSeat:PaidSummonSeat,allowedZone:'hand'|'extra'
):void{
 const after=privateSnapshot(duel);
 for(let seat=0;seat<4;seat++)for(const zone of ['deck','hand','extra'] as const){
  if(seat===allowedSeat&&zone===allowedZone)continue;
  if(JSON.stringify(before[String(seat)][zone])!==JSON.stringify(after[String(seat)][zone]))
   throw new Error('O adapter alterou zona privada de outro assento: '+seat+'/'+zone+'.');
 }
}
function assertEventBase(session:PaidSummonSession,event:PaidSummonEventBase):void{
 const duel=session.duel,core=duel.core;
 validId(event?.eventId,'Evento');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==core.turn||!validSeat(event.activeSeat)||
  event.activeSeat!==duel.cursor||!validTeam(core.current)||core.current!==event.activeSeat%2||
  duel.active[core.current]!==event.activeSeat||core.phase!=='main'||core.pending.kind!=='none'||
  core.chain.length!==0||core.turnEnding){
  throw new Error('O procedimento exige a Main Phase e o assento físico ativo do turno atual.');
 }
}
function replay(session:PaidSummonSession,event:{eventId:string}):PaidSummonResult|undefined{
 const previous=session.receipts[event.eventId];
 if(!previous)return;
 if(previous.fingerprint!==fingerprint(event))throw new Error('ID de evento M728 reutilizado com dados diferentes.');
 return {...structuredClone(previous.result),replayed:true};
}
function record(
 session:PaidSummonSession,event:PaidSummonEventBase,result:PaidSummonResult
):PaidSummonResult{
 session.lastSequence=event.sequence;
 session.receipts[event.eventId]={fingerprint:fingerprint(event),result:structuredClone(result)};
 assertSession(session);
 return structuredClone(result);
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 let found:LocatedMonster|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster){
   if(found)throw new Error('UID duplicado no campo.');
   found={team,monster};
  }
 }
 return found;
}
function asMonster(card:CardRef,ownerSeat:PaidSummonSeat,turn:number,position:'atk'|'def'):Monster{
 return {...card,position,faceUp:true,entered:turn,lastSummonedTurn:turn,changed:turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
}
function finishByLP(duel:TagDuel,team:PaidSummonTeam):void{
 const core=duel.core;
 core.phase='finished';core.winner=core.players[1-team].id;core.reason='pontos de vida';
 core.pending={kind:'none'};core.chain=[];core.choice=undefined;core.handFlow=undefined;
 delete core.standby;core.turnEnding=undefined;
}
export function createPaidSummonSession(
 duel:TagDuel,lookup:PaidSummonLookup=defaultPaidSummonLookup,
 isNegated:PaidSummonNegationCheck=monsterEffectsNegated
):PaidSummonSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consulta de cartas/negação inválida.');
 assertPaidSummonRules(duel);
 return {duel:structuredClone(duel),lookup,isNegated,lastSequence:0,receipts:{}};
}
/** The Tricky pays its discard from the active physical player's hand.
 * If the Special Summon is negated, both the discard and The Tricky remain in the team Graveyard. */
export function executeTheTricky(
 session:PaidSummonSession,event:TheTrickyEvent
):PaidSummonResult{
 assertSession(session);
 const previous=replay(session,event);if(previous)return previous;
 assertEventBase(session,event);
 validId(event.sourceUid,'Fonte');validId(event.discardUid,'Descarte');
 if(event.sourceUid===event.discardUid)throw new Error('The Tricky não pode descartar a si próprio.');
 if(event.position!==undefined&&event.position!=='atk'&&event.position!=='def')
  throw new Error('Posição de Invocação inválida.');
 const duel=session.duel,team=event.activeSeat%2,held=heldForSeat(duel,event.activeSeat);
 const sourceIndex=held.hand.findIndex(card=>card.uid===event.sourceUid);
 if(sourceIndex<0||session.lookup(held.hand[sourceIndex].id)?.effect!=='the-tricky'){
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'source-lost',
   team,activeSeat:event.activeSeat,replayed:false});
 }
 const discardIndex=held.hand.findIndex(card=>card.uid===event.discardUid);
 if(discardIndex<0)throw new Error('O custo deve sair da mão privada do assento ativo.');
 if(duel.core.players[team].monsters.length>=3){
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'zone-full',
   team,activeSeat:event.activeSeat,replayed:false});
 }
 const sourceBinding:TargetBinding|undefined=bindTarget(duel.core,event.sourceUid);
 const discardBinding:TargetBinding|undefined=bindTarget(duel.core,event.discardUid);
 if(!sourceBinding||!discardBinding||!targetBindingValid(duel.core,sourceBinding)||
  !targetBindingValid(duel.core,discardBinding)){
  throw new Error('A mão mudou antes do pagamento do procedimento.');
 }
 const beforeInventory=inventorySnapshot(duel),beforePrivate=privateSnapshot(duel);
 const [cost]=held.hand.splice(discardIndex,1);
 duel.core.players[team].grave.push(cost);
 const currentSourceIndex=held.hand.findIndex(card=>card.uid===event.sourceUid);
 if(currentSourceIndex<0)throw new Error('A fonte saiu da mão durante o pagamento.');
 const [source]=held.hand.splice(currentSourceIndex,1);
 const position=event.position??'atk';
 const status=event.summonNegated===true?'summon-negated':'summoned';
 if(status==='summon-negated')duel.core.players[team].grave.push(source);
 else duel.core.players[team].monsters.push(asMonster(source,event.activeSeat,event.turn,position));
 synchronizeCardLifetimes(duel.core);
 assertInventoryUnchanged(beforeInventory,duel);
 assertPrivateExcept(beforePrivate,duel,event.activeSeat,'hand');
 return record(session,event,{
  eventId:event.eventId,sourceUid:event.sourceUid,status,team,activeSeat:event.activeSeat,
  sourceOwnerSeat:event.activeSeat,operation:'discard-and-summon',costUid:event.discardUid,
  position:status==='summoned'?position:undefined,replayed:false
 });
}
/** Cyber-Stein's legacy printed procedure pays 5000 LP before resolution.
 * The Fusion is taken only from the active seat's private Extra Deck, never the partner's. */
export function executeCyberStein(
 session:PaidSummonSession,event:CyberSteinEvent
):PaidSummonResult{
 assertSession(session);
 const previous=replay(session,event);if(previous)return previous;
 assertEventBase(session,event);
 validId(event.sourceUid,'Fonte');
 if(event.fusionUid!==undefined)validId(event.fusionUid,'Fusão');
 const duel=session.duel,team=event.activeSeat%2,located=findMonster(duel,event.sourceUid);
 if(!located||located.team!==team||!located.monster.faceUp||
  session.lookup(located.monster.id)?.effect!=='cyber-stein'){
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'source-lost',
   team,activeSeat:event.activeSeat,replayed:false});
 }
 const sourceOwnerSeat=physicalSeat(event.sourceUid);
 if(duel.members[sourceOwnerSeat]?.team!==team)throw new Error('Proprietário físico da fonte incompatível.');
 if(session.isNegated(duel.core,event.sourceUid))throw new Error('Cyber-Stein já está negado antes da ativação.');
 if(duel.core.players[team].monsters.length>=3){
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'zone-full',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false});
 }
 const held=heldForSeat(duel,event.activeSeat);
 let fusion:CardRef|undefined;
 if(event.effectNegated!==true){
  if(!event.fusionUid)return record(session,event,{
   eventId:event.eventId,sourceUid:event.sourceUid,status:'fusion-lost',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false
  });
  fusion=held.extra?.find(card=>card.uid===event.fusionUid);
  if(!fusion)return record(session,event,{
   eventId:event.eventId,sourceUid:event.sourceUid,status:'fusion-lost',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false
  });
  const info=getDuelCard(fusion.id);
  if(!info?.fusion||info.fusion.length===0)throw new Error('Cyber-Stein só pode Invocar um Monstro de Fusão.');
 }
 const lpBefore=duel.core.players[team].lp;
 if(lpBefore<5000)return record(session,event,{
  eventId:event.eventId,sourceUid:event.sourceUid,status:'insufficient-lp',
  team,activeSeat:event.activeSeat,sourceOwnerSeat,lpBefore,lpAfter:lpBefore,lpPaid:0,replayed:false
 });
 const beforeInventory=inventorySnapshot(duel),beforePrivate=privateSnapshot(duel);
 duel.core.players[team].lp-=5000;
 const lpAfter=duel.core.players[team].lp;
 let status:PaidSummonResult['status'];
 if(lpAfter===0){
  finishByLP(duel,team);status='paid-and-lost';
 }else if(event.effectNegated===true)status='effect-negated';
 else{
  const extraIndex=(held.extra??[]).findIndex(card=>card.uid===event.fusionUid);
  if(extraIndex<0)status='fusion-lost';
  else{
   const [card]=held.extra!.splice(extraIndex,1);
   duel.core.players[team].monsters.push(asMonster(card,event.activeSeat,event.turn,'atk'));
   status='summoned';
  }
 }
 synchronizeCardLifetimes(duel.core);
 assertInventoryUnchanged(beforeInventory,duel);
 assertPrivateExcept(beforePrivate,duel,event.activeSeat,'extra');
 return record(session,event,{
  eventId:event.eventId,sourceUid:event.sourceUid,status,team,activeSeat:event.activeSeat,
  sourceOwnerSeat,operation:'pay-5000-and-summon-fusion',fusionUid:status==='summoned'?event.fusionUid:undefined,
  lpBefore,lpAfter,lpPaid:5000,replayed:false
 });
}
