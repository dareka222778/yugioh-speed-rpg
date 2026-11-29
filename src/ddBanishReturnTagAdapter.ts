import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState} from './duelEngine';

export const DD_SURVIVOR_ID='48092532';
export const DD_SCOUT_PLANE_ID='03773196';
export type DdReturnTeam=0|1;
export type DdReturnSeat=0|1|2|3;
export type DdReturnEffect='survivor'|'scout-plane';
export type DdReturnDefinition={kind:'monster';effect:DdReturnEffect};
export type DdReturnLookup=(id:string)=>DdReturnDefinition|undefined;
export type DdReturnNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type DdBanishOrigin='monsters'|'hand'|'deck'|'grave'|'backrow'|'field'|'extra';
export type DdBanishedEvent={
 eventId:string;sequence:number;turn:number;cardUid:string;cardId:string;
 fromZone:DdBanishOrigin;wasFaceUpOnField:boolean;binding:TargetBinding
};
export type DdEndPhaseEvent={
 eventId:string;sequence:number;turn:number;activeSeat:DdReturnSeat;
 window:'end-phase-trigger'
};
export type DdReturnRecord={
 eventId:string;sequence:number;turn:number;cardUid:string;cardId:string;effect:DdReturnEffect;
 ownerSeat:DdReturnSeat;ownerTeam:DdReturnTeam;fromZone:DdBanishOrigin;
 wasFaceUpOnField:boolean;eligible:boolean;binding:TargetBinding
};
export type DdReturnPlan={
 planId:string;endPhaseEventId:string;banishEventId:string;sequence:number;turn:number;
 activeSeat:DdReturnSeat;cardUid:string;cardId:string;effect:DdReturnEffect;
 ownerSeat:DdReturnSeat;ownerTeam:DdReturnTeam;binding:TargetBinding;fingerprint:string
};
export type DdReturnResult={
 planId:string;cardUid:string;effect:DdReturnEffect;
 status:'resolved'|'effect-negated'|'stale-target'|'stale-window'|'no-zone'|'duplicate';
 operation?:'special-summon';destinationTeam?:DdReturnTeam;ownerSeat?:DdReturnSeat;
 position?:'atk';turn:number;replayed:boolean;originalStatus?:DdReturnResult['status']
};
type Receipt={fingerprint:string;effectNegated:boolean;result:DdReturnResult};
type EndPhaseReceipt={fingerprint:string;plans:DdReturnPlan[]};
export type DdBanishReturnSession={
 duel:TagDuel;lookup:DdReturnLookup;isNegated:DdReturnNegationCheck;
 lastBanishSequence:number;lastEndPhaseSequence:number;
 banishEventFingerprints:Record<string,string>;banishedRecords:Record<string,DdReturnRecord>;
 pending:Record<string,DdReturnPlan>;receipts:Record<string,Receipt>;
 endPhaseEvents:Record<string,EndPhaseReceipt>;usedThisTurn:Record<string,number>
};
const definitions:Readonly<Record<string,DdReturnDefinition>>={
 [DD_SURVIVOR_ID]:{kind:'monster',effect:'survivor'},
 [DD_SCOUT_PLANE_ID]:{kind:'monster',effect:'scout-plane'}
};
export const defaultDdReturnLookup:DdReturnLookup=(id)=>definitions[id];

function validTeam(value:unknown):value is DdReturnTeam{return value===0||value===1;}
function validSeat(value:unknown):value is DdReturnSeat{return value===0||value===1||value===2||value===3;}
function validId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||
  !/^[-a-zA-Z0-9:_]+$/.test(value)||['__proto__','constructor','prototype'].includes(value)){
  throw new Error(label+' inválido.');
 }
}
function physicalSeat(uid:string):DdReturnSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as DdReturnSeat;
}
function hash(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||!Array.isArray(duel.core.players)||
  duel.core.players.length!==2||!Array.isArray(duel.active)||duel.active.length!==2||
  !Array.isArray(duel.members)||duel.members.length!==4||!duel.reserves||
  !duel.core.teamRotation||!Array.isArray(duel.core.chain)){
  throw new Error('O adapter exige um TagDuel clássico 2v2 válido.');
 }
}
function assertRules(duel:TagDuel):void{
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
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(duel.members[seat]?.team!==seat%2)throw new Error('UID físico não corresponde ao assento proprietário.');
  const info=getDuelCard(card.id);
  if(!info)throw new Error('Carta física fora do catálogo habilitado: '+card.id);
  if(extraUids.has(card.uid)||info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)
   throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // The Field Zone is separate; hand overflow is resolved by the owner rules at End Phase.
}
function inventorySnapshot(duel:TagDuel):string[]{
 return tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function handSnapshot(duel:TagDuel):string[]{
 const result:string[]=[];
 for(const player of duel.core.players)for(const card of player.hand)result.push(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.hand)result.push(card.uid);
 return result.sort();
}
function assertUnchanged(beforeInventory:string[],beforeHands:string[],duel:TagDuel):void{
 if(JSON.stringify(beforeInventory)!==JSON.stringify(inventorySnapshot(duel)))
  throw new Error('O adapter concedeu, removeu ou alterou uma carta física.');
 if(JSON.stringify(beforeHands)!==JSON.stringify(handSnapshot(duel)))
  throw new Error('O adapter alterou uma mão privada.');
}
function locateBanished(duel:TagDuel,ownerTeam:DdReturnTeam,uid:string){
 return duel.core.players[ownerTeam].banished?.find(card=>card.uid===uid);
}
function assertSession(session:DdBanishReturnSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||!session.banishEventFingerprints||!session.banishedRecords||
  !session.pending||!session.receipts||!session.endPhaseEvents||!session.usedThisTurn||
  !Number.isSafeInteger(session.lastBanishSequence)||session.lastBanishSequence<0||
  !Number.isSafeInteger(session.lastEndPhaseSequence)||session.lastEndPhaseSequence<0||
  Object.keys(session.banishEventFingerprints).length>8192||Object.keys(session.banishedRecords).length>4096||
  Object.keys(session.pending).length>4096||Object.keys(session.receipts).length>4096||
  Object.keys(session.endPhaseEvents).length>4096){
  throw new Error('Sessão de retorno D.D. inválida.');
 }
 assertRules(session.duel);
}
export function createDdBanishReturnSession(
 input:TagDuel,lookup:DdReturnLookup=defaultDdReturnLookup,
 isNegated:DdReturnNegationCheck=()=>false
):DdBanishReturnSession{
 assertRules(input);
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Callbacks D.D. de retorno inválidos.');
 const duel=structuredClone(input);synchronizeCardLifetimes(duel.core);
 const session:DdBanishReturnSession={
  duel,lookup,isNegated,lastBanishSequence:0,lastEndPhaseSequence:0,
  banishEventFingerprints:{},banishedRecords:{},pending:{},receipts:{},endPhaseEvents:{},usedThisTurn:{}
 };
 assertSession(session);return session;
}

/** Records the physical banishment after the central resolver has moved the card. */
export function recordDdBanishedCard(
 session:DdBanishReturnSession,event:DdBanishedEvent
):{status:'recorded'|'ignored'|'duplicate';eligible:boolean;ownerSeat?:DdReturnSeat;ownerTeam?:DdReturnTeam}{
 assertSession(session);
 if(!event||typeof event!=='object')throw new Error('Evento físico de banimento inválido.');
 validId(event.eventId,'Evento de banimento');validId(event.cardUid,'UID banido');validId(event.cardId,'ID da carta');
 const eventFingerprint=hash([event.eventId,event.sequence,event.turn,event.cardUid,event.cardId,
  event.fromZone,event.wasFaceUpOnField,event.binding?.epoch]);
 const cached=session.banishEventFingerprints[event.eventId];
 if(cached){
  if(cached!==eventFingerprint)throw new Error('Replay divergente do evento de banimento D.D.');
  return {status:'duplicate',eligible:!!session.banishedRecords[event.cardUid]?.eligible};
 }
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastBanishSequence||
  !Number.isSafeInteger(event.turn)||event.turn<1||event.turn>session.duel.core.turn||
  !['monsters','hand','deck','grave','backrow','field','extra'].includes(event.fromZone)||
  typeof event.wasFaceUpOnField!=='boolean'||!event.binding||event.binding.uid!==event.cardUid||
  event.binding.zone!=='banished'||!Number.isSafeInteger(event.binding.epoch)||event.binding.epoch<0){
  throw new Error('Evento físico de banimento inválido.');
 }
 if(event.fromZone!=='monsters'&&event.wasFaceUpOnField)
  throw new Error('Somente uma carta banida da Monster Zone pode registrar face-up no campo.');
 const definition=session.lookup(event.cardId);
 if(!definition){session.lastBanishSequence=event.sequence;session.banishEventFingerprints[event.eventId]=eventFingerprint;return {status:'ignored',eligible:false};}
 const ownerSeat=physicalSeat(event.cardUid),ownerTeam=(ownerSeat%2) as DdReturnTeam;
 if(session.duel.members[ownerSeat]?.team!==ownerTeam)throw new Error('Assento físico e equipe proprietária divergentes.');
 const card=locateBanished(session.duel,ownerTeam,event.cardUid),binding=bindTarget(session.duel.core,event.cardUid);
 if(!card||card.id!==event.cardId||!binding||binding.zone!=='banished'||
  binding.epoch!==event.binding.epoch||!targetBindingValid(session.duel.core,event.binding)){
  throw new Error('A carta precisa estar banida na Zona da equipe proprietária com binding atual.');
 }
 const eligible=definition.effect==='scout-plane'||
  definition.effect==='survivor'&&event.fromZone==='monsters'&&event.wasFaceUpOnField;
 const record:DdReturnRecord={
  eventId:event.eventId,sequence:event.sequence,turn:event.turn,cardUid:event.cardUid,cardId:event.cardId,
  effect:definition.effect,ownerSeat,ownerTeam,fromZone:event.fromZone,
  wasFaceUpOnField:event.wasFaceUpOnField,eligible,binding:event.binding
 };
 session.banishedRecords[event.cardUid]=record;
 session.banishEventFingerprints[event.eventId]=eventFingerprint;session.lastBanishSequence=event.sequence;
 assertSession(session);
 return {status:'recorded',eligible,ownerSeat,ownerTeam};
}

function assertEndPhaseEvent(session:DdBanishReturnSession,event:DdEndPhaseEvent):void{
 const duel=session.duel,core=duel.core;
 validId(event?.eventId,'Evento de End Phase');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastEndPhaseSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==core.turn||!validSeat(event.activeSeat)||
  event.window!=='end-phase-trigger'){
  throw new Error('Janela de End Phase inválida.');
 }
 if((core.phase!=='main'&&core.phase!=='discard')||!validTeam(core.current)||
  event.activeSeat!==duel.cursor||duel.active[core.current]!==event.activeSeat||
  core.phase==='main'&&core.turnEnding!==true){
  throw new Error('O retorno D.D. só pode ser preparado na End Phase do assento ativo.');
 }
}
export function prepareDdEndPhaseReturns(
 session:DdBanishReturnSession,event:DdEndPhaseEvent
):DdReturnPlan[]{
 assertSession(session);
 if(!event||typeof event!=='object')throw new Error('Janela de End Phase inválida.');
 validId(event.eventId,'Evento de End Phase');
 const eventFingerprint=hash(event),existing=session.endPhaseEvents[event.eventId];
 if(existing){
  if(existing.fingerprint!==eventFingerprint)throw new Error('Evento de End Phase D.D. reutilizado com payload diferente.');
  return structuredClone(existing.plans);
 }
 assertEndPhaseEvent(session,event);
 const plans:DdReturnPlan[]=[];
 for(const record of Object.values(session.banishedRecords)){
  if(!record.eligible||record.turn!==event.turn||session.usedThisTurn[record.cardUid]===event.turn)continue;
  const card=locateBanished(session.duel,record.ownerTeam,record.cardUid);
  const binding=bindTarget(session.duel.core,record.cardUid);
  if(!card||card.id!==record.cardId||!binding||binding.zone!=='banished'||
   !targetBindingValid(session.duel.core,record.binding))continue;
  if(session.duel.core.players[record.ownerTeam].monsters.length>=RULES_PROFILE.monsterZones)continue;
  const planId=event.eventId+':'+record.cardUid;
  const plan:DdReturnPlan={
   planId,endPhaseEventId:event.eventId,banishEventId:record.eventId,sequence:event.sequence,
   turn:event.turn,activeSeat:event.activeSeat,cardUid:record.cardUid,cardId:record.cardId,
   effect:record.effect,ownerSeat:record.ownerSeat,ownerTeam:record.ownerTeam,
   binding:record.binding,fingerprint:hash([eventFingerprint,record])
  };
  plans.push(plan);session.pending[planId]=structuredClone(plan);
  session.usedThisTurn[record.cardUid]=event.turn;
 }
 session.lastEndPhaseSequence=event.sequence;
 session.endPhaseEvents[event.eventId]={fingerprint:eventFingerprint,plans:structuredClone(plans)};
 assertSession(session);return structuredClone(plans);
}

/** Returns a summon instruction; the central resolver places the original physical card. */
export function resolveDdEndPhaseReturn(
 session:DdBanishReturnSession,planId:string,effectNegated=false
):DdReturnResult{
 assertSession(session);validId(planId,'Plano de retorno');
 const cached=session.receipts[planId];
 if(cached){
  if(cached.effectNegated!==effectNegated)throw new Error('Replay D.D. tentou alterar a negação original.');
  return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 }
 const plan=session.pending[planId];
 if(!plan)throw new Error('Retorno D.D. não foi preparado.');
 const beforeInventory=inventorySnapshot(session.duel),beforeHands=handSnapshot(session.duel);
 let status:DdReturnResult['status']='resolved',operation:'special-summon'|undefined;
 if(session.duel.core.turn!==plan.turn||
  (session.duel.core.phase!=='main'&&session.duel.core.phase!=='discard')||
  session.duel.cursor!==plan.activeSeat||!validTeam(session.duel.core.current)||
  session.duel.active[session.duel.core.current]!==plan.activeSeat)status='stale-window';
 else{
  const card=locateBanished(session.duel,plan.ownerTeam,plan.cardUid);
  if(!card||card.id!==plan.cardId||!targetBindingValid(session.duel.core,plan.binding))status='stale-target';
  else if(effectNegated||session.isNegated(session.duel.core,plan.cardUid))status='effect-negated';
  else if(session.duel.core.players[plan.ownerTeam].monsters.length>=RULES_PROFILE.monsterZones)status='no-zone';
  else operation='special-summon';
 }
 delete session.pending[planId];
 const result:DdReturnResult={
  planId,cardUid:plan.cardUid,effect:plan.effect,status,
  ...(operation?{operation,destinationTeam:plan.ownerTeam,ownerSeat:plan.ownerSeat,position:'atk'}:{}),
  turn:plan.turn,replayed:false
 };
 session.receipts[planId]={fingerprint:plan.fingerprint,effectNegated,result};
 assertUnchanged(beforeInventory,beforeHands,session.duel);assertSession(session);
 return structuredClone(result);
}
