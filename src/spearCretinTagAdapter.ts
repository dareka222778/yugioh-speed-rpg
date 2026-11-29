import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,type TargetBinding} from './cardLifetime';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {CardRef,DuelState} from './duelEngine';

export const SPEAR_CRETIN_ID='58551308';
export const SPEAR_CRETIN_KONAMI_CID=4923;
export type SpearCretinTeam=0|1;
export type SpearCretinSeat=0|1|2|3;
export type SpearCretinReason='battle'|'effect'|'cost'|'tribute'|'other';
export type SpearCretinPosition='atk'|'def';
export type SpearCretinDefinition=Readonly<{id:string;name:string;kind:'monster';effect:'spear-cretin'}>;
export type SpearCretinLookup=(id:string)=>SpearCretinDefinition|undefined;
export type SpearCretinSendEvent=Readonly<{
 eventId:string;sequence:number;turn:number;sourceUid:string;sourceBinding:TargetBinding;
 graveBinding:TargetBinding;wasFlippedFaceUp:boolean;reason:SpearCretinReason
}>;
export type SpearCretinPlan=Readonly<{
 eventId:string;triggerId:string;sourceUid:string;sourceOwnerSeat:SpearCretinSeat;
 sourceTeam:SpearCretinTeam;sourceBinding:TargetBinding;graveBinding:TargetBinding;
 turn:number;sequence:number;teamSelectionPolicy:'one-monster-per-shared-team-graveyard';
 fingerprint:string
}>;
export type SpearCretinChoice=Readonly<{team:SpearCretinTeam;uid:string;position:SpearCretinPosition}>;
export type SpearCretinTargetOption=Readonly<{uid:string;team:SpearCretinTeam;ownerSeat:SpearCretinSeat;binding:TargetBinding}>;
export type SpearCretinTeamOptions=Readonly<{team:SpearCretinTeam;monsterZonesAvailable:number;targets:readonly SpearCretinTargetOption[]}>;
export type SpearCretinSummon=Readonly<{uid:string;team:SpearCretinTeam;ownerSeat:SpearCretinSeat;position:SpearCretinPosition;faceUp:boolean}>;
export type SpearCretinResolution=Readonly<{
 eventId:string;triggerId:string;sourceUid:string;
 status:'resolved'|'no-summons'|'effect-negated'|'stale-turn'|'duplicate';
 choices:readonly SpearCretinChoice[];summons:readonly SpearCretinSummon[];
 replayed:boolean;originalStatus?:SpearCretinResolution['status']
}>;
type EventReceipt={fingerprint:string;triggerId?:string};
type ResolutionReceipt={fingerprint:string;result:SpearCretinResolution};
type CardInfo={kind?:string;fusion?:unknown;ritual?:unknown};

const definitions:Readonly<Record<string,SpearCretinDefinition>>={
 [SPEAR_CRETIN_ID]:{id:SPEAR_CRETIN_ID,name:'Spear Cretin',kind:'monster',effect:'spear-cretin'}
};
export function defaultSpearCretinLookup(id:string):SpearCretinDefinition|undefined{return definitions[id];}

export type SpearCretinSession={
 duel:TagDuel;lookup:SpearCretinLookup;lastSequence:number;
 pending:Record<string,SpearCretinPlan>;events:Record<string,EventReceipt>;
 receipts:Record<string,ResolutionReceipt>
};

function assertId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>256||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):SpearCretinSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as SpearCretinSeat;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('Spear Cretin exige TagDuel clássico 2v2.');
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
 // One shared Field Zone per team; hand size is checked only at End Phase.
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
function hash(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function eventFingerprint(event:SpearCretinSendEvent):string{
 return hash([event.eventId,event.sequence,event.turn,event.sourceUid,event.sourceBinding.zone,
  event.sourceBinding.epoch,event.graveBinding.zone,event.graveBinding.epoch,
  event.wasFlippedFaceUp,event.reason]);
}
function assertSession(session:SpearCretinSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||!session.pending||
  !session.events||!session.receipts||!Number.isSafeInteger(session.lastSequence)||
  session.lastSequence<0||Object.keys(session.pending).length>4096||
  Object.keys(session.events).length>4096||Object.keys(session.receipts).length>4096){
  throw new Error('Sessão Spear Cretin inválida.');
 }
 assertRules(session.duel);
}
function assertEvent(event:SpearCretinSendEvent):void{
 if(!event||typeof event!=='object')throw new Error('Evento Spear Cretin ausente.');
 assertId(event.eventId,'Evento Spear Cretin');assertId(event.sourceUid,'UID de Spear Cretin');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||!Number.isSafeInteger(event.turn)||event.turn<1||
  typeof event.wasFlippedFaceUp!=='boolean'||!['battle','effect','cost','tribute','other'].includes(event.reason)||
  !event.sourceBinding||event.sourceBinding.uid!==event.sourceUid||event.sourceBinding.zone!=='monsters'||
  !Number.isSafeInteger(event.sourceBinding.epoch)||event.sourceBinding.epoch<0||
  !event.graveBinding||event.graveBinding.uid!==event.sourceUid||event.graveBinding.zone!=='grave'||
  !Number.isSafeInteger(event.graveBinding.epoch)||event.graveBinding.epoch<1||
  event.graveBinding.epoch!==event.sourceBinding.epoch+1){
  throw new Error('Evento ou transição física de Spear Cretin inválida.');
 }
}
function locateInGrave(duel:TagDuel,uid:string):{team:SpearCretinTeam;card:CardRef}|undefined{
 for(let team=0;team<2;team++){
  const card=duel.core.players[team].grave.find(item=>item.uid===uid);
  if(card)return {team:team as SpearCretinTeam,card};
 }
 return undefined;
}
function sourceMovementValid(duel:TagDuel,event:SpearCretinSendEvent):boolean{
 const source=locateInGrave(duel,event.sourceUid),current=bindTarget(duel.core,event.sourceUid);
 const seat=physicalSeat(event.sourceUid);
 return !!source&&source.team===seat%2&&source.card.entityKind!=='token'&&
  !!current&&current.zone==='grave'&&current.epoch===event.graveBinding.epoch;
}
function eligibleMonster(card:CardRef):boolean{
 if(card.entityKind==='token')return false;
 const info=getDuelCard(card.id) as CardInfo|undefined;
 if(info?.kind!=='monster')return false;
 if((info.fusion||info.ritual)&&card.properlySummoned!==true)return false;
 return true;
}
function targetOptions(session:SpearCretinSession):SpearCretinTeamOptions[]{
 const result:SpearCretinTeamOptions[]=[];
 for(let team=0;team<2;team++){
  const monsterZonesAvailable=Math.max(0,3-session.duel.core.players[team].monsters.length);
  const targets=monsterZonesAvailable===0?[]:session.duel.core.players[team].grave
   .filter(eligibleMonster)
   .flatMap(card=>{
    const binding=bindTarget(session.duel.core,card.uid);
    if(!binding||binding.zone!=='grave')return [];
    return [{uid:card.uid,team:team as SpearCretinTeam,ownerSeat:physicalSeat(card.uid),binding}];
   });
  result.push({team:team as SpearCretinTeam,monsterZonesAvailable,targets});
 }
 return result;
}

export function createSpearCretinSession(
 input:TagDuel,lookup:SpearCretinLookup=defaultSpearCretinLookup
):SpearCretinSession{
 assertRules(input);
 const session:SpearCretinSession={duel:structuredClone(input),lookup,lastSequence:0,pending:{},events:{},receipts:{}};
 assertSession(session);return session;
}

/** Observe only a real monsters-to-Graveyard movement after the card was flipped face-up. */
export function prepareSpearCretinTrigger(
 session:SpearCretinSession,event:SpearCretinSendEvent
):{status:'prepared'|'no-trigger'|'duplicate';plan?:SpearCretinPlan}{
 assertSession(session);assertEvent(event);
 const fingerprint=eventFingerprint(event),seen=Object.hasOwn(session.events,event.eventId)?session.events[event.eventId]:undefined;
 if(seen){
  if(seen.fingerprint!==fingerprint)throw new Error('Replay divergente do evento Spear Cretin.');
  return {status:'duplicate'};
 }
 if(event.sequence<=session.lastSequence||event.turn!==session.duel.core.turn)
  throw new Error('Sequência ou turno do evento Spear Cretin inválido.');
 if(!sourceMovementValid(session.duel,event))throw new Error('Spear Cretin não completou a transição física para o Cemitério.');
 const source=locateInGrave(session.duel,event.sourceUid)!;
 const definition=session.lookup(source.card.id);
 if(definition?.id!==SPEAR_CRETIN_ID||definition.effect!=='spear-cretin'||!event.wasFlippedFaceUp){
  session.lastSequence=event.sequence;session.events[event.eventId]={fingerprint};
  return {status:'no-trigger'};
 }
 const seat=physicalSeat(event.sourceUid),triggerId=event.eventId+'::'+event.sourceUid;
 if(Object.hasOwn(session.pending,triggerId)||Object.hasOwn(session.receipts,triggerId))
  throw new Error('Trigger Spear Cretin duplicado.');
 const payload={eventId:event.eventId,triggerId,sourceUid:event.sourceUid,sourceOwnerSeat:seat,
  sourceTeam:source.team,sourceBinding:event.sourceBinding,graveBinding:event.graveBinding,
  turn:event.turn,sequence:event.sequence,teamSelectionPolicy:'one-monster-per-shared-team-graveyard' as const};
 const plan:SpearCretinPlan={...payload,fingerprint:hash([fingerprint,payload])};
 session.pending[triggerId]=plan;session.events[event.eventId]={fingerprint,triggerId};
 session.lastSequence=event.sequence;assertSession(session);
 return {status:'prepared',plan:structuredClone(plan)};
}

/** Choices are read at resolution time: Spear Cretin says "select", not "target". */
export function listSpearCretinChoiceOptions(
 session:SpearCretinSession,triggerId:string
):SpearCretinTeamOptions[]{
 assertSession(session);assertId(triggerId,'Trigger Spear Cretin');
 const plan=session.pending[triggerId];
 if(!plan)throw new Error('Trigger Spear Cretin não foi preparado.');
 return structuredClone(targetOptions(session));
}

export function resolveSpearCretinTrigger(
 session:SpearCretinSession,triggerId:string,choices:readonly SpearCretinChoice[],effectNegated=false
):SpearCretinResolution{
 assertSession(session);assertId(triggerId,'Trigger Spear Cretin');
 const cached=Object.hasOwn(session.receipts,triggerId)?session.receipts[triggerId]:undefined;
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pending[triggerId];
 if(!plan)throw new Error('Trigger Spear Cretin não foi preparado.');
 if(!Array.isArray(choices)||choices.length>2)throw new Error('Escolhas de Spear Cretin inválidas.');
 const before=inventorySnapshot(session.duel);
 let status:SpearCretinResolution['status']='resolved';
 let summons:SpearCretinSummon[]=[];
 if(effectNegated)status='effect-negated';
 else if(session.duel.core.turn!==plan.turn)status='stale-turn';
 else{
  const options=targetOptions(session),byTeam=new Map(options.map(option=>[option.team,option]));
  const seenTeams=new Set<number>(),seenUids=new Set<string>();
  for(const choice of choices){
   if(!choice||!Number.isInteger(choice.team)||choice.team<0||choice.team>1||
    !['atk','def'].includes(choice.position))throw new Error('Escolha de equipe/posição inválida.');
   assertId(choice.uid,'UID de monstro escolhido');
   if(seenTeams.has(choice.team)||seenUids.has(choice.uid))throw new Error('Equipe ou monstro selecionado em duplicidade.');
   seenTeams.add(choice.team);seenUids.add(choice.uid);
  }
  for(const team of [0,1] as const){
   const option=byTeam.get(team)!;
   const choice=choices.find(item=>item.team===team);
   if(option.targets.length===0){
    if(choice)throw new Error('A equipe não tem alvo elegível ou Zona de Monstros livre.');
    continue;
   }
   if(!choice)throw new Error('Cada equipe com alvo e zona livre deve escolher um monstro.');
   const selected=option.targets.find(target=>target.uid===choice.uid);
   if(!selected)throw new Error('Monstro escolhido não está mais no Cemitério da equipe.');
   const current=bindTarget(session.duel.core,selected.uid);
   if(!current||current.zone!=='grave'||current.epoch!==selected.binding.epoch)
    throw new Error('Binding do monstro escolhido ficou obsoleto.');
   summons.push({uid:selected.uid,team,ownerSeat:selected.ownerSeat,position:choice.position,faceUp:choice.position==='atk'});
  }
  if(summons.length===0)status='no-summons';
 }
 delete session.pending[triggerId];
 const result:SpearCretinResolution={eventId:plan.eventId,triggerId,sourceUid:plan.sourceUid,status,
  choices:structuredClone(choices),summons:structuredClone(summons),replayed:false};
 session.receipts[triggerId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(before,session.duel);
 return structuredClone(result);
}
