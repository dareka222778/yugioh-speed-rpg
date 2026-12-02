import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,publicTagDuel,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {CardRef,DuelState,Monster} from './duelEngine';

export const WDJAT_ID='51351302';
export const WDJAT_KONAMI_CID=5518;
export type WdjatTeam=0|1;
export type WdjatSeat=0|1|2|3;
export type WdjatPhaseType='normal-summon'|'standby';
export type WdjatSummonType='normal'|'none';
export type WdjatDefinition=Readonly<{id:string;name:string;kind:'monster';effect:'wdjat-private-peek'}>;
export type WdjatLookup=(id:string)=>WdjatDefinition|undefined;
export type WdjatNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type WdjatEvent=Readonly<{
 eventId:string;sequence:number;turn:number;phaseType:WdjatPhaseType;summonType:WdjatSummonType;
 sourceUid:string;sourceBinding:TargetBinding;viewerSeat:WdjatSeat
}>;
export type WdjatSetOption=Readonly<{
 uid:string;zone:'monsters'|'backrow'|'field';position:'def'|'backrow'|'field';binding:TargetBinding
}>;
export type WdjatPlan=Readonly<{
 eventId:string;triggerId:string;sourceUid:string;sourceTeam:WdjatTeam;sourceBinding:TargetBinding;
 viewerSeat:WdjatSeat;turn:number;sequence:number;phaseType:WdjatPhaseType;fingerprint:string
}>;
export type WdjatPrivateReveal=Readonly<{
 viewerSeat:WdjatSeat;targetUid:string;cardId:string;cardName:string;cardKind:string;
 zone:'monsters'|'backrow'|'field';originalPosition:'def'|'backrow'|'field';
 faceUp:false;publiclyVisible:false;restoreToOriginalPosition:true
}>;
export type WdjatResolution=Readonly<{
 eventId:string;triggerId:string;sourceUid:string;
 status:'resolved'|'no-target'|'effect-negated'|'stale-source'|'stale-target'|'stale-turn'|'duplicate';
 privateReveal?:WdjatPrivateReveal;replayed:boolean;originalStatus?:WdjatResolution['status']
}>;
type LocatedMonster={team:WdjatTeam;monster:Monster};
type LocatedSetCard={team:WdjatTeam;zone:'monsters'|'backrow'|'field';card:CardRef&{faceUp?:boolean;position?:string}};
type EventReceipt={fingerprint:string;triggerId?:string};
type ResolutionReceipt={fingerprint:string;result:WdjatResolution};
type CardInfo={kind?:string;name?:string;englishName?:string;fusion?:unknown};

const definitions:Readonly<Record<string,WdjatDefinition>>={
 [WDJAT_ID]:{id:WDJAT_ID,name:'A Man with Wdjat',kind:'monster',effect:'wdjat-private-peek'}
};
export function defaultWdjatLookup(id:string):WdjatDefinition|undefined{return definitions[id];}

export type WdjatSession={
 duel:TagDuel;lookup:WdjatLookup;isNegated:WdjatNegationCheck;lastSequence:number;
 pending:Record<string,WdjatPlan>;events:Record<string,EventReceipt>;
 receipts:Record<string,ResolutionReceipt>;usedStandby:Record<string,true>;optionsByTrigger:Record<string,WdjatSetOption[]>
};

function assertId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>256||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):WdjatSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as WdjatSeat;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('A Man with Wdjat exige TagDuel clássico 2v2.');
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
 for(const held of Object.values(duel.reserves))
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
 // Field Zone is independent; hand size is checked only at End Phase.
}
function inventorySnapshot(duel:TagDuel):string[]{
 return tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function assertInventoryUnchanged(before:readonly string[],duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.length!==before.length||after.some((entry,index)=>entry!==before[index]))
  throw new Error('A inspeção alterou ou concedeu inventário.');
}
function publicSnapshot(duel:TagDuel):string{return JSON.stringify(publicTagDuel(duel));}
function assertPublicUnchanged(before:string,duel:TagDuel):void{
 if(publicSnapshot(duel)!==before)throw new Error('A inspeção alterou o estado público do duelo.');
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 for(let team=0;team<2;team++){
  const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster)return {team:team as WdjatTeam,monster};
 }
 return undefined;
}
function findSetCard(duel:TagDuel,team:WdjatTeam,uid:string):LocatedSetCard|undefined{
 const player=duel.core.players[team];
 const monster=player.monsters.find(card=>card.uid===uid&&card.faceUp===false&&card.position==='def');
 if(monster)return {team,zone:'monsters',card:monster};
 const backrow=player.backrow.find(card=>card.uid===uid&&card.faceUp===false);
 if(backrow)return {team,zone:'backrow',card:backrow};
 const field=player.field;
 if(field&&field.uid===uid&&field.faceUp===false)return {team,zone:'field',card:field};
 return undefined;
}
function hash(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function eventFingerprint(event:WdjatEvent):string{
 return hash([event.eventId,event.sequence,event.turn,event.phaseType,event.summonType,
  event.sourceUid,event.sourceBinding.zone,event.sourceBinding.epoch,event.viewerSeat]);
}
function assertSession(session:WdjatSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !session.pending||!session.events||!session.receipts||!session.usedStandby||!session.optionsByTrigger||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  Object.keys(session.pending).length>4096||Object.keys(session.events).length>4096||
  Object.keys(session.receipts).length>4096||Object.keys(session.usedStandby).length>4096){
  throw new Error('Sessão Wdjat inválida.');
 }
 assertRules(session.duel);
}
function assertEvent(event:WdjatEvent):void{
 if(!event||typeof event!=='object')throw new Error('Evento Wdjat ausente.');
 assertId(event.eventId,'Evento Wdjat');assertId(event.sourceUid,'UID de origem');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||!Number.isSafeInteger(event.turn)||event.turn<1||
  !['normal-summon','standby'].includes(event.phaseType)||
  (event.phaseType==='normal-summon'?event.summonType!=='normal':event.summonType!=='none')||
  !event.sourceBinding||event.sourceBinding.uid!==event.sourceUid||event.sourceBinding.zone!=='monsters'||
  !Number.isSafeInteger(event.sourceBinding.epoch)||event.sourceBinding.epoch<0||
  !Number.isInteger(event.viewerSeat)||event.viewerSeat<0||event.viewerSeat>3){
  throw new Error('Evento ou binding Wdjat inválido.');
 }
}
function bindingMatches(duel:TagDuel,expected:TargetBinding):boolean{
 const current=bindTarget(duel.core,expected.uid);
 return !!current&&current.zone===expected.zone&&current.epoch===expected.epoch;
}
function sourceMatches(session:WdjatSession,plan:WdjatPlan):boolean{
 const source=findMonster(session.duel,plan.sourceUid),current=bindTarget(session.duel.core,plan.sourceUid);
 const definition=source?session.lookup(source.monster.id):undefined;
 return !!source&&source.team===plan.sourceTeam&&source.monster.faceUp&&
  definition?.id===WDJAT_ID&&definition.effect==='wdjat-private-peek'&&
  !!current&&current.zone==='monsters'&&current.epoch===plan.sourceBinding.epoch;
}
function setOptions(session:WdjatSession,plan:WdjatPlan):WdjatSetOption[]{
 const opponent=(1-plan.sourceTeam) as WdjatTeam,player=session.duel.core.players[opponent];
 const candidates:LocatedSetCard[]=[
  ...player.monsters.filter(card=>card.faceUp===false&&card.position==='def').map(card=>({team:opponent,zone:'monsters' as const,card})),
  ...player.backrow.filter(card=>card.faceUp===false).map(card=>({team:opponent,zone:'backrow' as const,card})),
  ...(player.field&&player.field.faceUp===false?[{team:opponent,zone:'field' as const,card:player.field}]:[])
 ];
 return candidates.flatMap(candidate=>{
  const binding=bindTarget(session.duel.core,candidate.card.uid);
  if(!binding||binding.zone!==candidate.zone)return [];
  return [{uid:candidate.card.uid,zone:candidate.zone,
   position:candidate.zone==='monsters'?'def':candidate.zone,binding}];
 });
}

export function createWdjatSession(
 input:TagDuel,lookup:WdjatLookup=defaultWdjatLookup,
 isNegated:WdjatNegationCheck=monsterEffectsNegated
):WdjatSession{
 assertRules(input);
 const session:WdjatSession={duel:structuredClone(input),lookup,isNegated,lastSequence:0,
  pending:{},events:{},receipts:{},usedStandby:{},optionsByTrigger:{}};
 assertSession(session);return session;
}

/** Prepare the trigger; the Set card is selected at resolution, not targeted here. */
export function prepareWdjatPeek(session:WdjatSession,event:WdjatEvent):{status:'prepared'|'no-trigger'|'duplicate';plan?:WdjatPlan}{
 assertSession(session);assertEvent(event);
 const fingerprint=eventFingerprint(event),seen=Object.hasOwn(session.events,event.eventId)?session.events[event.eventId]:undefined;
 if(seen){
  if(seen.fingerprint!==fingerprint)throw new Error('Replay divergente do evento Wdjat.');
  return {status:'duplicate'};
 }
 if(event.sequence<=session.lastSequence||event.turn!==session.duel.core.turn)
  throw new Error('Sequência ou turno do evento Wdjat inválido.');
 const source=findMonster(session.duel,event.sourceUid);
 if(!source||!source.monster.faceUp||!bindingMatches(session.duel,event.sourceBinding))
  throw new Error('A Man with Wdjat não está face-up com binding atual.');
 const definition=session.lookup(source.monster.id);
 const validPhase=event.phaseType==='normal-summon'
  ?event.summonType==='normal'&&session.duel.core.current===source.team
  :event.summonType==='none'&&session.duel.core.phase==='standby'&&session.duel.core.current===source.team;
 if(definition?.id!==WDJAT_ID||definition.effect!=='wdjat-private-peek'||!validPhase||
  event.viewerSeat!==session.duel.active[source.team]||session.duel.members[event.viewerSeat].team!==source.team||
  session.isNegated(session.duel.core,source.monster.uid)){
  session.lastSequence=event.sequence;session.events[event.eventId]={fingerprint};
  return {status:'no-trigger'};
 }
 const standbyKey=source.monster.uid+':'+event.turn;
 if(event.phaseType==='standby'&&Object.hasOwn(session.usedStandby,standbyKey)){
  session.lastSequence=event.sequence;session.events[event.eventId]={fingerprint};
  return {status:'no-trigger'};
 }
 const triggerId=event.eventId+'::'+event.sourceUid;
 if(Object.hasOwn(session.pending,triggerId)||Object.hasOwn(session.receipts,triggerId))
  throw new Error('Trigger Wdjat duplicado.');
 const payload={eventId:event.eventId,triggerId,sourceUid:event.sourceUid,sourceTeam:source.team,
  sourceBinding:event.sourceBinding,viewerSeat:event.viewerSeat,turn:event.turn,sequence:event.sequence,phaseType:event.phaseType};
 const plan:WdjatPlan={...payload,fingerprint:hash([fingerprint,payload])};
 if(event.phaseType==='standby')session.usedStandby[standbyKey]=true;
 session.pending[triggerId]=plan;session.events[event.eventId]={fingerprint,triggerId};
 session.lastSequence=event.sequence;assertSession(session);
 return {status:'prepared',plan:structuredClone(plan)};
}

/** Options reveal only opaque UIDs/zones; no hidden card identity is returned here. */
export function listWdjatSetOptions(session:WdjatSession,triggerId:string):WdjatSetOption[]{
 assertSession(session);assertId(triggerId,'Trigger Wdjat');
 const plan=session.pending[triggerId];
 if(!plan)throw new Error('Trigger Wdjat não foi preparado.');
 const options=setOptions(session,plan);session.optionsByTrigger[triggerId]=structuredClone(options);return structuredClone(options);
}

export function resolveWdjatPeek(
 session:WdjatSession,triggerId:string,targetUid:string,effectNegated=false
):WdjatResolution{
 assertSession(session);assertId(triggerId,'Trigger Wdjat');assertId(targetUid,'UID da carta Set');
 const cached=Object.hasOwn(session.receipts,triggerId)?session.receipts[triggerId]:undefined;
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pending[triggerId];
 if(!plan)throw new Error('Trigger Wdjat não foi preparado.');
 const inventoryBefore=inventorySnapshot(session.duel),publicBefore=publicSnapshot(session.duel);
 let status:WdjatResolution['status']='resolved',privateReveal:WdjatPrivateReveal|undefined;
 if(effectNegated||session.isNegated(session.duel.core,plan.sourceUid))status='effect-negated';
 else if(session.duel.core.turn!==plan.turn)status='stale-turn';
 else if(!sourceMatches(session,plan))status='stale-source';
 else{
  const options=Object.hasOwn(session.optionsByTrigger,triggerId)
   ?session.optionsByTrigger[triggerId]:setOptions(session,plan);
  const option=options.find(item=>item.uid===targetUid);
  const located=findSetCard(session.duel,(1-plan.sourceTeam) as WdjatTeam,targetUid);
  const current=bindTarget(session.duel.core,targetUid);
  if(options.length===0)status='no-target';
  else if(!option||!located||!current||current.zone!==option.zone||current.epoch!==option.binding.epoch)status='stale-target';
  else{
   const info=getDuelCard(located.card.id) as CardInfo|undefined;
   if(!info)status='stale-target';
   else privateReveal={viewerSeat:plan.viewerSeat,targetUid,cardId:located.card.id,
    cardName:info.englishName??info.name??located.card.id,cardKind:info.kind??'unknown',
    zone:located.zone,originalPosition:located.zone==='monsters'?'def':located.zone,
    faceUp:false,publiclyVisible:false,restoreToOriginalPosition:true};
  }
 }
 if(status==='resolved'&&!privateReveal)status='no-target';
 delete session.pending[triggerId];delete session.optionsByTrigger[triggerId];
 const result:WdjatResolution={eventId:plan.eventId,triggerId,sourceUid:plan.sourceUid,status,
  ...(privateReveal?{privateReveal}:{}),replayed:false};
 session.receipts[triggerId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(inventoryBefore,session.duel);assertPublicUnchanged(publicBefore,session.duel);
 return structuredClone(result);
}
