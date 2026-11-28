import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {removeToken,type TokenRemoval} from './tokens';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {CardRef,DuelState} from './duelEngine';

export const SOUL_ABSORPTION_ID='68073522';
export const SOUL_ABSORPTION_KONAMI_CID=5850;
export const GREN_MAJU_DA_EIZA_ID='36584821';
export const GREN_MAJU_DA_EIZA_KONAMI_CID=5834;
export const BANISHER_OF_THE_LIGHT_ID='61528025';
export const BANISHER_OF_THE_LIGHT_KONAMI_CID=4914;

export type BanishCountTeam=0|1;
export type BanishCountSeat=0|1|2|3;
export type BanishCountEffect='soul-absorption'|'gren-maju'|'banisher-of-light';
export type BanishCountDefinition=Readonly<{
 id:string;name:string;kind:'spell'|'monster';effect:BanishCountEffect
}>;
export type BanishCountLookup=(id:string)=>BanishCountDefinition|undefined;
export type BanishCountNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type BanishBatchReason='effect'|'cost'|'battle'|'tribute'|'send'|'discard'|'mill'|'other';
export type BanishBatchCard=Readonly<{uid:string;from:TargetBinding}>;
export type BanisherReplacementEvent=Readonly<{
 eventId:string;sequence:number;turn:number;destination:'grave';cardUid:string;
 from:TargetBinding;reason:BanishBatchReason;tokenRemovalCause?:TokenRemoval
}>;
export type BanisherReplacementResult=Readonly<{
 eventId:string;cardUid:string;status:'banished'|'no-replacement'|'token-ceased'|'already-banished'|'duplicate';
 banisherUid?:string;ownerTeam?:BanishCountTeam;banishedCard?:BanishBatchCard;
 replayed:boolean;originalStatus?:BanisherReplacementResult['status']
}>;
export type BanishBatchEvent=Readonly<{
 kind:'banish-batch';eventId:string;sequence:number;turn:number;afterChain:boolean;
 reason:BanishBatchReason;cards:readonly BanishBatchCard[]
}>;
export type BanishCountPlan=Readonly<{
 eventId:string;triggerId:string;sourceUid:string;sourceCardId:string;
 controllerTeam:BanishCountTeam;sourceBinding:TargetBinding;banishedCount:number;
 banishedUids:readonly string[];turn:number;sequence:number;fingerprint:string
}>;
export type BanishCountPrepareResult=Readonly<{
 status:'prepared'|'no-trigger'|'duplicate';plans:readonly BanishCountPlan[]
}>;
export type BanishCountResolution=Readonly<{
 eventId:string;triggerId:string;sourceUid:string;controllerTeam:BanishCountTeam;
 status:'resolved'|'effect-negated'|'stale-source'|'stale-turn'|'duplicate';
 banishedCount:number;lifePointDelta:number;replayed:boolean;originalStatus?:BanishCountResolution['status']
}>;
export type GrenMajuStats=Readonly<{
 uid:string;controllerTeam:BanishCountTeam;banishedCount:number;atk:number;def:number
}>;
type CardInfo={fusion?:unknown};
type EventReceipt={fingerprint:string;triggerIds:readonly string[]};
type ReplacementReceipt={fingerprint:string;result:BanisherReplacementResult};
type PhysicalLocation={zone:TargetBinding['zone'];card:CardRef;pool?:CardRef[];index?:number;fieldTeam?:BanishCountTeam};
type ResolutionReceipt={fingerprint:string;result:BanishCountResolution};

const definitions:Readonly<Record<string,BanishCountDefinition>>={
 [SOUL_ABSORPTION_ID]:{id:SOUL_ABSORPTION_ID,name:'Soul Absorption',kind:'spell',effect:'soul-absorption'},
 [GREN_MAJU_DA_EIZA_ID]:{id:GREN_MAJU_DA_EIZA_ID,name:'Gren Maju Da Eiza',kind:'monster',effect:'gren-maju'},
 [BANISHER_OF_THE_LIGHT_ID]:{id:BANISHER_OF_THE_LIGHT_ID,name:'Banisher of the Light',kind:'monster',effect:'banisher-of-light'}
};
export function createExactBanishCountLookup():BanishCountLookup{return id=>definitions[id];}
export function defaultBanishCountLookup(id:string):BanishCountDefinition|undefined{return definitions[id];}

export type BanishCountSession={
 duel:TagDuel;lookup:BanishCountLookup;
 isSoulAbsorptionNegated:BanishCountNegationCheck;
 isGrenMajuNegated:BanishCountNegationCheck;
 isBanisherNegated:BanishCountNegationCheck;
 lastSequence:number;lastReplacementSequence:number;
 pending:Record<string,BanishCountPlan>;
 events:Record<string,EventReceipt>;
 receipts:Record<string,ResolutionReceipt>;
 replacementEvents:Record<string,ReplacementReceipt>
};

function assertId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>256||['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):BanishCountSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as BanishCountSeat;
}
function ownerTeamOfUid(duel:TagDuel,uid:string):BanishCountTeam{
 const seat=physicalSeat(uid);
 if(duel.members[seat]?.team!==seat%2)throw new Error('UID físico não corresponde ao assento proprietário.');
 return (seat%2) as BanishCountTeam;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('A família de banimento exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.extraDeckMax!==5||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Perfil clássico do proprietário divergente: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const extraUids=new Set<string>();
 for(const player of duel.core.players){
  if(player.monsters.length>3||player.backrow.length>3)throw new Error('Limite de zonas 3+3 excedido.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const [seat,held] of Object.entries(duel.reserves))
  for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const ref of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const seat=physicalSeat(ref.uid),info=getDuelCard(ref.id) as CardInfo|undefined;
  if(!info)throw new Error('Carta física fora do catálogo habilitado: '+ref.id);
  if(extraUids.has(ref.uid)||info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<20||main[seat]>30)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>5)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Field Zone is separate; this adapter never changes hands or checks the six-card limit before End Phase.
}
function inventorySnapshot(duel:TagDuel):string[]{
 return tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function assertInventoryUnchanged(before:readonly string[],duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.length!==before.length||after.some((entry,index)=>entry!==before[index]))
  throw new Error('A adaptação alterou ou concedeu inventário.');
}
function assertSession(session:BanishCountSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||
  typeof session.isSoulAbsorptionNegated!=='function'||typeof session.isGrenMajuNegated!=='function'||typeof session.isBanisherNegated!=='function'||
  !session.pending||!session.events||!session.receipts||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  Object.keys(session.pending).length>4096||Object.keys(session.events).length>4096||
  Object.keys(session.receipts).length>4096||!session.replacementEvents||
  !Number.isSafeInteger(session.lastReplacementSequence)||session.lastReplacementSequence<0||
  Object.keys(session.replacementEvents).length>4096){
  throw new Error('Sessão de efeitos de banimento inválida.');
 }
 assertRules(session.duel);
}
function hash(value:unknown):string{
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function assertEventEnvelope(event:BanishBatchEvent):void{
 if(!event||typeof event!=='object')throw new Error('Evento de banimento ausente.');
 assertId(event.eventId,'Evento de banimento');
 if(!Array.isArray(event.cards)||event.cards.length>120)throw new Error('Lista de cartas banidas inválida.');
 for(const item of event.cards)if(!item||typeof item!=='object'||!item.from||typeof item.from!=='object')throw new Error('Binding da carta banida ausente.');
}
function eventFingerprint(event:BanishBatchEvent):string{
 const cards=[...event.cards].map(card=>[
  card.uid,card.from.zone,card.from.epoch
 ]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 return hash([event.kind,event.eventId,event.sequence,event.turn,event.afterChain,event.reason,cards]);
}
function assertBatchEvent(duel:TagDuel,event:BanishBatchEvent,lastSequence:number):void{
 if(event.kind!=='banish-batch'||event.afterChain!==true)
  throw new Error('Soul Absorption só observa o lote após a resolução da cadeia.');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn||
  !['effect','cost','battle','tribute','send','discard','mill','other'].includes(event.reason)||
  event.cards.length<1||event.cards.length>120){
  throw new Error('Janela ou sequência do lote de banimento inválida.');
 }
 const seen=new Set<string>();
 for(const item of event.cards){
  assertId(item?.uid,'UID banido');
  if(seen.has(item.uid))throw new Error('O lote contém UID físico duplicado.');
  seen.add(item.uid);
  if(!item.from||item.from.uid!==item.uid||item.from.zone==='banished'||
   !Number.isSafeInteger(item.from.epoch)||item.from.epoch<0){
   throw new Error('Binding de origem do banimento inválido.');
  }
  const ownerTeam=ownerTeamOfUid(duel,item.uid);
  const physical=duel.core.players[ownerTeam].banished?.find(card=>card.uid===item.uid);
  if(!physical||physical.entityKind==='token')throw new Error('A carta não está na zona banida da equipe proprietária.');
  const current=bindTarget(duel.core,item.uid);
  if(!current||current.zone!=='banished'||current.epoch!==item.from.epoch+1)
   throw new Error('A transição física para a zona banida não corresponde ao evento.');
 }
}
function locatePhysicalCard(duel:TagDuel,uid:string):PhysicalLocation|undefined{
 for(let team=0;team<2;team++){
  const player=duel.core.players[team];
  const pools:[TargetBinding['zone'],CardRef[]][]=[
   ['deck',player.deck],['hand',player.hand],['monsters',player.monsters],['backrow',player.backrow],
   ['grave',player.grave],['extra',player.extra??[]],['banished',player.banished??[]]
  ];
  for(const [zone,pool] of pools){
   const index=pool.findIndex(card=>card.uid===uid);
   if(index>=0)return {zone,card:pool[index],pool,index};
  }
  if(player.field?.uid===uid)return {zone:'field',card:player.field,fieldTeam:team as BanishCountTeam};
 }
 for(const held of Object.values(duel.reserves)){
  const pools:[TargetBinding['zone'],CardRef[]][]=[['deck',held.deck],['hand',held.hand],['extra',held.extra??[]]];
  for(const [zone,pool] of pools){
   const index=pool.findIndex(card=>card.uid===uid);
   if(index>=0)return {zone,card:pool[index],pool,index};
  }
 }
 return undefined;
}
function removePhysicalLocation(duel:TagDuel,location:PhysicalLocation):void{
 if(location.fieldTeam!==undefined){duel.core.players[location.fieldTeam].field=null;return;}
 if(!location.pool||location.index===undefined)throw new Error('Localização física não removível.');
 location.pool.splice(location.index,1);
}
function activeBanisher(session:BanishCountSession):{team:BanishCountTeam;uid:string}|undefined{
 for(let team=0;team<2;team++)for(const monster of session.duel.core.players[team].monsters){
  const definition=session.lookup(monster.id);
  if(monster.faceUp&&definition?.kind==='monster'&&definition.effect==='banisher-of-light'&&
   !session.isBanisherNegated(session.duel.core,monster.uid))return {team:team as BanishCountTeam,uid:monster.uid};
 }
 return undefined;
}
function sourceInBackrow(duel:TagDuel,team:BanishCountTeam,uid:string){
 return duel.core.players[team].backrow.find(card=>card.uid===uid);
}
function sourceBindingValid(session:BanishCountSession,plan:BanishCountPlan):boolean{
 const source=sourceInBackrow(session.duel,plan.controllerTeam,plan.sourceUid);
 const current=bindTarget(session.duel.core,plan.sourceUid);
 const definition=source?session.lookup(source.id):undefined;
 return !!source&&source.faceUp&&source.resolved!==false&&
  definition?.kind==='spell'&&definition.effect==='soul-absorption'&&
  !!current&&current.zone==='backrow'&&current.epoch===plan.sourceBinding.epoch;
}
export function createBanishCountSession(
 input:TagDuel,
 lookup:BanishCountLookup=defaultBanishCountLookup,
 isSoulAbsorptionNegated:BanishCountNegationCheck=()=>false,
 isGrenMajuNegated:BanishCountNegationCheck=monsterEffectsNegated,
 isBanisherNegated:BanishCountNegationCheck=monsterEffectsNegated
):BanishCountSession{
 assertRules(input);const session:BanishCountSession={
  duel:structuredClone(input),lookup,isSoulAbsorptionNegated,isGrenMajuNegated,isBanisherNegated,
  lastSequence:0,lastReplacementSequence:0,pending:{},events:{},receipts:{},replacementEvents:{}
 };
 assertSession(session);return session;
}


/** Replaces a would-be GY destination with the physical owner's banished pile. */
export function applyBanisherOfLightReplacement(
 session:BanishCountSession,event:BanisherReplacementEvent
):BanisherReplacementResult{
 assertSession(session);assertId(event?.eventId,'Evento de substituição');assertId(event?.cardUid,'Carta enviada ao Cemitério');
 if(event.destination!=='grave'||!Number.isSafeInteger(event.sequence)||event.sequence<1||
  !Number.isSafeInteger(event.turn)||
  !['effect','cost','battle','tribute','send','discard','mill','other'].includes(event.reason)||
  !event.from||event.from.uid!==event.cardUid||!Number.isSafeInteger(event.from.epoch)||event.from.epoch<0){
  throw new Error('Evento de substituição de destino inválido.');
 }
 const fingerprint=hash([event.eventId,event.sequence,event.turn,event.destination,event.cardUid,
  event.from.zone,event.from.epoch,event.reason,event.tokenRemovalCause??null]);
 const cached=Object.hasOwn(session.replacementEvents,event.eventId)?session.replacementEvents[event.eventId]:undefined;
 if(cached){
  if(cached.fingerprint!==fingerprint)throw new Error('Replay divergente da substituição de destino.');
  return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 }
 if(event.turn!==session.duel.core.turn)throw new Error('Evento de substituição fora do turno atual.');
 if(event.sequence<=session.lastReplacementSequence)throw new Error('Sequência de substituição não monotônica.');
 const current=bindTarget(session.duel.core,event.cardUid);
 const location=locatePhysicalCard(session.duel,event.cardUid);
 if(!current||current.zone!==event.from.zone||current.epoch!==event.from.epoch||
  !location||location.zone!==event.from.zone){
  throw new Error('Binding físico obsoleto antes da substituição.');
 }
 let result:BanisherReplacementResult;
 if(location.card.entityKind==='token'){
  if(location.zone!=='monsters')throw new Error('Ficha fora da Zona de Monstros.');
  const cause=event.tokenRemovalCause??(event.reason==='battle'?'battle':event.reason==='tribute'?'tribute':'destroy');
  if(!removeToken(session.duel.core,event.cardUid,cause))throw new Error('Ficha sem registro de criação.');
  result={eventId:event.eventId,cardUid:event.cardUid,status:'token-ceased',replayed:false};
 }else if(event.from.zone==='banished'){
  result={eventId:event.eventId,cardUid:event.cardUid,status:'already-banished',replayed:false};
 }else{
  const source=activeBanisher(session);
  if(!source)result={eventId:event.eventId,cardUid:event.cardUid,status:'no-replacement',replayed:false};
  else{
   const ownerTeam=ownerTeamOfUid(session.duel,event.cardUid);
   removePhysicalLocation(session.duel,location);
   (session.duel.core.players[ownerTeam].banished??=[]).push(location.card);
   synchronizeCardLifetimes(session.duel.core);
   result={eventId:event.eventId,cardUid:event.cardUid,status:'banished',banisherUid:source.uid,
    ownerTeam,banishedCard:{uid:event.cardUid,from:event.from},replayed:false};
  }
 }
 session.lastReplacementSequence=event.sequence;
 session.replacementEvents[event.eventId]={fingerprint,result};
 assertSession(session);
 return structuredClone(result);
}

/** Call only after the chain containing the banishment has fully resolved. */
export function prepareSoulAbsorptionBatch(
 session:BanishCountSession,event:BanishBatchEvent
):BanishCountPrepareResult{
 assertSession(session);assertEventEnvelope(event);
 const fingerprint=eventFingerprint(event),seen=Object.hasOwn(session.events,event.eventId)?session.events[event.eventId]:undefined;
 if(seen){
  if(seen.fingerprint!==fingerprint)throw new Error('Replay divergente do lote de banimento.');
  return {status:'duplicate',plans:[]};
 }
 assertBatchEvent(session.duel,event,session.lastSequence);
 const plans:BanishCountPlan[]=[];
 for(let team=0;team<2;team++){
  const controllerTeam=team as BanishCountTeam;
  for(const source of session.duel.core.players[controllerTeam].backrow){
   const definition=session.lookup(source.id);
   if(!source.faceUp||source.resolved===false||definition?.kind!=='spell'||
    definition.effect!=='soul-absorption'||
    session.isSoulAbsorptionNegated(session.duel.core,source.uid))continue;
   const binding=bindTarget(session.duel.core,source.uid);
   if(!binding||binding.zone!=='backrow')throw new Error('Soul Absorption sem binding físico na Zona de Magia/Armadilha.');
   const triggerId=event.eventId+'::'+source.uid;
   if(Object.hasOwn(session.pending,triggerId)||Object.hasOwn(session.receipts,triggerId))
    throw new Error('Trigger de Soul Absorption duplicado.');
   const payload={eventId:event.eventId,triggerId,sourceUid:source.uid,sourceCardId:source.id,
    controllerTeam,sourceBinding:binding,banishedCount:event.cards.length,
    banishedUids:event.cards.map(card=>card.uid).sort(),turn:event.turn,sequence:event.sequence};
   const plan:BanishCountPlan={...payload,fingerprint:hash([fingerprint,payload])};
   session.pending[triggerId]=plan;plans.push(plan);
  }
 }
 session.lastSequence=event.sequence;
 session.events[event.eventId]={fingerprint,triggerIds:plans.map(plan=>plan.triggerId)};
 assertSession(session);
 return {status:plans.length?'prepared':'no-trigger',plans:structuredClone(plans)};
}

/** Resolves one trigger per face-up Soul Absorption copy, once per completed banishment batch. */
export function resolveSoulAbsorptionBatch(
 session:BanishCountSession,triggerId:string,effectNegated=false
):BanishCountResolution{
 assertSession(session);assertId(triggerId,'Trigger de Soul Absorption');
 const cached=Object.hasOwn(session.receipts,triggerId)?session.receipts[triggerId]:undefined;
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pending[triggerId];
 if(!plan)throw new Error('Trigger de Soul Absorption não foi preparado.');
 const before=inventorySnapshot(session.duel);
 let status:BanishCountResolution['status']='resolved',lifePointDelta=0;
 if(effectNegated||session.isSoulAbsorptionNegated(session.duel.core,plan.sourceUid))status='effect-negated';
 else if(session.duel.core.turn!==plan.turn)status='stale-turn';
 else if(!sourceBindingValid(session,plan))status='stale-source';
 else{
  lifePointDelta=plan.banishedCount*500;
  session.duel.core.players[plan.controllerTeam].lp+=lifePointDelta;
 }
 delete session.pending[triggerId];
 const result:BanishCountResolution={
  eventId:plan.eventId,triggerId,sourceUid:plan.sourceUid,controllerTeam:plan.controllerTeam,
  status,banishedCount:plan.banishedCount,lifePointDelta,replayed:false
 };
 session.receipts[triggerId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(before,session.duel);
 return structuredClone(result);
}

/** Gren Maju is calculated on demand so every banish/return immediately changes its stats. */
export function calculateGrenMajuStats(
 session:BanishCountSession,uid:string
):GrenMajuStats|null{
 assertSession(session);assertId(uid,'UID de Gren Maju');
 for(let team=0;team<2;team++){
  const controllerTeam=team as BanishCountTeam;
  const monster=session.duel.core.players[controllerTeam].monsters.find(card=>card.uid===uid);
  if(!monster)continue;
  const definition=session.lookup(monster.id);
  if(!monster.faceUp||definition?.kind!=='monster'||definition.effect!=='gren-maju'||
   session.isGrenMajuNegated(session.duel.core,monster.uid))return null;
  const banishedCount=(session.duel.core.players[controllerTeam].banished??[])
   .filter(card=>card.entityKind!=='token').length;
  const stat=banishedCount*400;
  return {uid:monster.uid,controllerTeam,banishedCount,atk:stat,def:stat};
 }
 return null;
}
export function listGrenMajuStats(session:BanishCountSession):GrenMajuStats[]{
 assertSession(session);
 const result:GrenMajuStats[]=[];
 for(const player of session.duel.core.players)
  for(const monster of player.monsters){
   const stats=calculateGrenMajuStats(session,monster.uid);
   if(stats)result.push(stats);
  }
 return result;
}
