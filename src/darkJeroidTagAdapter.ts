import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,type TargetBinding} from './cardLifetime';
import {canAffectMonster,monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const DARK_JEROID_ID='90980792';
export const DARK_JEROID_KONAMI_CID=5499;
export type DarkJeroidTeam=0|1;
export type DarkJeroidSeat=0|1|2|3;
export type DarkJeroidSummonType='normal'|'flip'|'special';
export type DarkJeroidDefinition=Readonly<{
 id:string;name:string;kind:'monster';effect:'dark-jeroid'
}>;
export type DarkJeroidLookup=(id:string)=>DarkJeroidDefinition|undefined;
export type DarkJeroidNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type DarkJeroidAffectCheck=(duel:DuelState,uid:string)=>boolean;
export type DarkJeroidSummonEvent=Readonly<{
 eventId:string;sequence:number;turn:number;summonType:DarkJeroidSummonType;
 sourceUid:string;sourceBinding:TargetBinding;targetUid:string;targetBinding:TargetBinding
}>;
export type DarkJeroidPlan=Readonly<{
 eventId:string;triggerId:string;sourceUid:string;sourceTeam:DarkJeroidTeam;
 targetUid:string;targetTeam:DarkJeroidTeam;sourceBinding:TargetBinding;targetBinding:TargetBinding;
 turn:number;sequence:number;atkDelta:-800;duration:'while-face-up';fingerprint:string
}>;
export type DarkJeroidPrepareResult=Readonly<{
 status:'prepared'|'no-trigger'|'duplicate';plan?:DarkJeroidPlan
}>;
export type DarkJeroidResolution=Readonly<{
 eventId:string;triggerId:string;sourceUid:string;targetUid:string;
 sourceTeam:DarkJeroidTeam;targetTeam:DarkJeroidTeam;
 status:'resolved'|'effect-negated'|'stale-source'|'stale-target'|'target-unaffected'|'stale-turn'|'duplicate';
 modifier?:Readonly<{targetUid:string;targetBinding:TargetBinding;atkDelta:-800;duration:'while-face-up'}>;
 replayed:boolean;originalStatus?:DarkJeroidResolution['status']
}>;
type LocatedMonster={team:DarkJeroidTeam;monster:Monster};
type EventReceipt={fingerprint:string;triggerId?:string};
type ResolutionReceipt={fingerprint:string;result:DarkJeroidResolution};
type CardInfo={fusion?:unknown};

const definitions:Readonly<Record<string,DarkJeroidDefinition>>={
 [DARK_JEROID_ID]:{id:DARK_JEROID_ID,name:'Dark Jeroid',kind:'monster',effect:'dark-jeroid'}
};
export function defaultDarkJeroidLookup(id:string):DarkJeroidDefinition|undefined{return definitions[id];}

export type DarkJeroidSession={
 duel:TagDuel;lookup:DarkJeroidLookup;isNegated:DarkJeroidNegationCheck;canAffect:DarkJeroidAffectCheck;
 lastSequence:number;pending:Record<string,DarkJeroidPlan>;events:Record<string,EventReceipt>;
 receipts:Record<string,ResolutionReceipt>
};

function assertId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>256||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):DarkJeroidSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as DarkJeroidSeat;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('Dark Jeroid exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.extraDeckMax!==5||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Perfil clássico divergente: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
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
  if(duel.members[seat]?.team!==seat%2)throw new Error('UID físico não corresponde à equipe proprietária.');
  if(!info)throw new Error('Carta física fora do catálogo habilitado: '+ref.id);
  if(extraUids.has(ref.uid)||info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<20||main[seat]>30)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>5)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // A Field Zone is separate. Hand size is checked only at End Phase, never on every effect.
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
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 for(let team=0;team<2;team++){
  const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster)return {team:team as DarkJeroidTeam,monster};
 }
 return undefined;
}
function hash(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function eventFingerprint(event:DarkJeroidSummonEvent):string{
 return hash([event.eventId,event.sequence,event.turn,event.summonType,event.sourceUid,
  event.sourceBinding.zone,event.sourceBinding.epoch,event.targetUid,
  event.targetBinding.zone,event.targetBinding.epoch]);
}
function assertSession(session:DarkJeroidSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||typeof session.canAffect!=='function'||
  !session.pending||!session.events||!session.receipts||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  Object.keys(session.pending).length>4096||Object.keys(session.events).length>4096||
  Object.keys(session.receipts).length>4096){
  throw new Error('Sessão Dark Jeroid inválida.');
 }
 assertRules(session.duel);
}
function assertEventEnvelope(event:DarkJeroidSummonEvent):void{
 if(!event||typeof event!=='object')throw new Error('Evento de Invocação ausente.');
 assertId(event.eventId,'Evento Dark Jeroid');assertId(event.sourceUid,'UID de origem');assertId(event.targetUid,'UID de alvo');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||!Number.isSafeInteger(event.turn)||event.turn<1||
  !['normal','flip','special'].includes(event.summonType)||
  !event.sourceBinding||event.sourceBinding.uid!==event.sourceUid||event.sourceBinding.zone!=='monsters'||
  !Number.isSafeInteger(event.sourceBinding.epoch)||event.sourceBinding.epoch<0||
  !event.targetBinding||event.targetBinding.uid!==event.targetUid||event.targetBinding.zone!=='monsters'||
  !Number.isSafeInteger(event.targetBinding.epoch)||event.targetBinding.epoch<0){
  throw new Error('Evento ou binding de Invocação inválido.');
 }
}
function bindingMatches(duel:TagDuel,expected:TargetBinding):boolean{
 const current=bindTarget(duel.core,expected.uid);
 return !!current&&current.zone==='monsters'&&current.epoch===expected.epoch;
}
function sourceMatches(session:DarkJeroidSession,plan:DarkJeroidPlan):boolean{
 const source=findMonster(session.duel,plan.sourceUid);
 const current=bindTarget(session.duel.core,plan.sourceUid);
 const definition=source?session.lookup(source.monster.id):undefined;
 return !!source&&source.monster.faceUp&&definition?.id===DARK_JEROID_ID&&
  definition.effect==='dark-jeroid'&&!!current&&current.zone==='monsters'&&
  current.epoch===plan.sourceBinding.epoch;
}
function targetMatches(session:DarkJeroidSession,plan:DarkJeroidPlan):boolean{
 const target=findMonster(session.duel,plan.targetUid);
 const current=bindTarget(session.duel.core,plan.targetUid);
 return !!target&&target.monster.faceUp&&!!current&&current.zone==='monsters'&&
  current.epoch===plan.targetBinding.epoch;
}

export function createDarkJeroidSession(
 input:TagDuel,
 lookup:DarkJeroidLookup=defaultDarkJeroidLookup,
 isNegated:DarkJeroidNegationCheck=monsterEffectsNegated,
 canAffect:DarkJeroidAffectCheck=(duel,uid)=>canAffectMonster(duel,uid,'monster')
):DarkJeroidSession{
 assertRules(input);
 const session:DarkJeroidSession={duel:structuredClone(input),lookup,isNegated,canAffect,
  lastSequence:0,pending:{},events:{},receipts:{}};
 assertSession(session);return session;
}

/** Capture the target at trigger time. Resolution never chooses a replacement target. */
export function prepareDarkJeroidSummon(
 session:DarkJeroidSession,event:DarkJeroidSummonEvent
):DarkJeroidPrepareResult{
 assertSession(session);assertEventEnvelope(event);
 const fingerprint=eventFingerprint(event),seen=Object.hasOwn(session.events,event.eventId)?session.events[event.eventId]:undefined;
 if(seen){
  if(seen.fingerprint!==fingerprint)throw new Error('Replay divergente do evento Dark Jeroid.');
  return {status:'duplicate'};
 }
 if(event.sequence<=session.lastSequence||event.turn!==session.duel.core.turn)
  throw new Error('Sequência ou turno do evento Dark Jeroid inválido.');
 const source=findMonster(session.duel,event.sourceUid),target=findMonster(session.duel,event.targetUid);
 if(!source||!source.monster.faceUp||!bindingMatches(session.duel,event.sourceBinding))
  throw new Error('Origem Dark Jeroid não está face-up no campo com binding atual.');
 if(!target||!target.monster.faceUp||!bindingMatches(session.duel,event.targetBinding))
  throw new Error('Alvo Dark Jeroid deve ser um monstro face-up no campo.');
 const definition=session.lookup(source.monster.id);
 if(definition?.id!==DARK_JEROID_ID||definition.effect!=='dark-jeroid'){
  session.lastSequence=event.sequence;session.events[event.eventId]={fingerprint};
  return {status:'no-trigger'};
 }
 if(session.isNegated(session.duel.core,source.monster.uid)){
  session.lastSequence=event.sequence;session.events[event.eventId]={fingerprint};
  return {status:'no-trigger'};
 }
 const triggerId=event.eventId+'::'+event.sourceUid;
 if(Object.hasOwn(session.pending,triggerId)||Object.hasOwn(session.receipts,triggerId))
  throw new Error('Trigger Dark Jeroid duplicado.');
 const payload={eventId:event.eventId,triggerId,sourceUid:event.sourceUid,sourceTeam:source.team,
  targetUid:event.targetUid,targetTeam:target.team,sourceBinding:event.sourceBinding,targetBinding:event.targetBinding,
  turn:event.turn,sequence:event.sequence,atkDelta:-800 as const,duration:'while-face-up' as const};
 const plan:DarkJeroidPlan={...payload,fingerprint:hash([fingerprint,payload])};
 session.pending[triggerId]=plan;session.events[event.eventId]={fingerprint,triggerId};
 session.lastSequence=event.sequence;assertSession(session);
 return {status:'prepared',plan:structuredClone(plan)};
}

/** Returns a target-bound modifier plan; the central resolver must expire it when the target turns face-down or leaves. */
export function resolveDarkJeroidSummon(
 session:DarkJeroidSession,triggerId:string,effectNegated=false
):DarkJeroidResolution{
 assertSession(session);assertId(triggerId,'Trigger Dark Jeroid');
 const cached=Object.hasOwn(session.receipts,triggerId)?session.receipts[triggerId]:undefined;
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pending[triggerId];
 if(!plan)throw new Error('Trigger Dark Jeroid não foi preparado.');
 const before=inventorySnapshot(session.duel);
 let status:DarkJeroidResolution['status']='resolved';
 let modifier:DarkJeroidResolution['modifier'];
 if(effectNegated||session.isNegated(session.duel.core,plan.sourceUid))status='effect-negated';
 else if(session.duel.core.turn!==plan.turn)status='stale-turn';
 else if(!sourceMatches(session,plan))status='stale-source';
 else if(!targetMatches(session,plan))status='stale-target';
 else if(!session.canAffect(session.duel.core,plan.targetUid))status='target-unaffected';
 else modifier={targetUid:plan.targetUid,targetBinding:plan.targetBinding,atkDelta:-800,duration:'while-face-up'};
 delete session.pending[triggerId];
 const result:DarkJeroidResolution={eventId:plan.eventId,triggerId,sourceUid:plan.sourceUid,
  targetUid:plan.targetUid,sourceTeam:plan.sourceTeam,targetTeam:plan.targetTeam,status,
  ...(modifier?{modifier}:{}),replayed:false};
 session.receipts[triggerId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(before,session.duel);
 return structuredClone(result);
}
