import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,tagMemberHand,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const UNHAPPY_GIRL_ID='27618634';
export const UNHAPPY_GIRL_KONAMI_CID=5955;
export type UnhappyGirlTeam=0|1;
export type UnhappyGirlSeat=0|1|2|3;
export type UnhappyGirlLookup=(id:string)=>'unhappy-girl'|undefined;
export type UnhappyGirlNegationCheck=(duel:DuelState,uid:string)=>boolean;
type Team=UnhappyGirlTeam;
type Seat=UnhappyGirlSeat;
type Located={team:Team;monster:Monster};

export type UnhappyGirlBattleEvent=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;activeSeat:Seat;
 timing:'after-damage-calculation'|'other';battleCompleted:boolean;
 attackerUid:string;defenderUid:string;
}>;
export type UnhappyGirlBattleLockPlan=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;activeSeat:Seat;
 sourceUid:string;targetUid:string;sourceTeam:Team;targetTeam:Team;
 sourceBinding:TargetBinding;targetBinding:TargetBinding;
 sourceWasFaceUpAttack:true;targeting:false;expiresWithSource:true;fingerprint:string;
}>;
export type UnhappyGirlBattleLockResult=Readonly<{
 eventId:string;status:'locked'|'source-inactive'|'target-left-field'|'effect-negated'|'duplicate';
 targetUid:string;sourceUid:string;locked:boolean;replayed:boolean;
 originalStatus?:UnhappyGirlBattleLockResult['status'];
}>;
export type UnhappyGirlPrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:UnhappyGirlBattleLockPlan}>
 |Readonly<{status:'not-triggered';reason:string}>;
export type UnhappyGirlLockStatus=Readonly<{
 locked:boolean;activeSourceCount:number;canDeclareAttack:boolean;canManuallyChangePosition:boolean;
}>;
export type UnhappyGirlBattleProtection=Readonly<{preventDestruction:boolean;applyBattleDamage:true}>;
type Receipt<T>={fingerprint:string;result:T};
type ActiveLock=UnhappyGirlBattleLockPlan;

export type UnhappyGirlBattleLockSession={
 duel:TagDuel;lookup:UnhappyGirlLookup;isNegated:UnhappyGirlNegationCheck;
 lastSequence:number;seen:Record<string,string>;
 plans:Record<string,UnhappyGirlBattleLockPlan>;
 pending:Record<string,UnhappyGirlBattleLockPlan>;
 receipts:Record<string,Receipt<UnhappyGirlBattleLockResult>>;
 locks:Record<string,ActiveLock>;
};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function isSeat(value:unknown):value is Seat{return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function defaultLookup(id:string):'unhappy-girl'|undefined{
 return id===UNHAPPY_GIRL_ID?'unhappy-girl':undefined;
}
function fingerprint(event:UnhappyGirlBattleEvent,sourceUid:string):string{
 return createHash('sha256').update(JSON.stringify([event,sourceUid])).digest('hex');
}
function locate(duel:TagDuel,uid:string):Located|undefined{
 let found:Located|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado entre equipes.');found={team,monster};}
 }
 return found;
}
function allPhysicalCards(duel:TagDuel){return tagInventory(duel);}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation)throw new Error('M748 exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1])throw new Error('Rotação física 2v2 inconsistente.');
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.handLimit!==6||rules.handCheck!=='end'||rules.monsterZones!==3||
  rules.spellTrapZones!==3||rules.extraDeckMax!==5)throw new Error('Regras incompatíveis com o perfil do proprietário.');
 const extraUids=new Set<string>();
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0],seen=new Set<string>();
 for(const card of allPhysicalCards(duel).filter(item=>item.entityKind!=='token')){
  if(seen.has(card.uid))throw new Error('UID físico duplicado.');seen.add(card.uid);
  const owner=physicalSeat(card.uid);
  if(owner===null||!duel.members[owner]||duel.members[owner].team!==owner%2)throw new Error('Proprietário físico não verificável: '+card.uid);
  const metadata=getDuelCard(card.id);
  if(!metadata)throw new Error('Carta física fora do catálogo habilitado: '+card.id);
  if(extraUids.has(card.uid)||metadata.fusion)extra[owner]++;else main[owner]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco no assento '+seat+'.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones compartilhadas.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones compartilhadas.');
 }
 // Field Zone is separate; hands may exceed six until their owner's End Phase.
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of allPhysicalCards(duel).filter(item=>item.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado.');result.set(card.uid,card.id);
 }
 return result;
}
function handSnapshot(duel:TagDuel):string{
 return JSON.stringify(duel.members.map(member=>tagMemberHand(duel,member.id)
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(before:Map<string,string>,hands:string,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id)){
  throw new Error('O adapter M748 alterou ou concedeu inventário.');
 }
 if(handSnapshot(duel)!==hands)throw new Error('O adapter M748 alterou uma mão privada.');
}
function assertSession(session:UnhappyGirlBattleLockSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||!session.seen||!session.plans||
  !session.pending||!session.receipts||!session.locks)throw new Error('Sessão M748 inválida.');
 assertRules(session.duel);
}
function validateEvent(event:UnhappyGirlBattleEvent):void{
 if(!event||!isSeat(event.activeSeat)||!Number.isSafeInteger(event.sequence)||event.sequence<1||
  !Number.isSafeInteger(event.turn)||event.turn<1||typeof event.battleCompleted!=='boolean'){
  throw new Error('Evento de batalha M748 inválido.');
 }
 assertText(event.eventId,'ID de evento');assertText(event.battleId,'ID de batalha');
 assertText(event.attackerUid,'UID atacante');assertText(event.defenderUid,'UID defensor');
 if(event.attackerUid===event.defenderUid)throw new Error('Atacante e defensor não podem ser a mesma instância.');
}
function battleWindowValid(duel:TagDuel,event:UnhappyGirlBattleEvent,attackerTeam:Team):boolean{
 const core=duel.core,pending=core.pending;
 return event.timing==='after-damage-calculation'&&event.battleCompleted===true&&
  core.phase==='response'&&pending.kind==='attack'&&pending.stage==='calculation'&&
  core.damageStep===true&&core.resume==='battle'&&core.turn===event.turn&&core.current===attackerTeam&&
  duel.cursor===event.activeSeat&&duel.active[attackerTeam]===event.activeSeat&&
  core.teamRotation?.active[attackerTeam]===event.activeSeat&&pending.actor===attackerTeam&&
  pending.card===event.attackerUid&&pending.target===event.defenderUid;
}
function sourceActive(session:UnhappyGirlBattleLockSession,uid:string,binding?:TargetBinding):boolean{
 const source=locate(session.duel,uid);
 return !!source&&source.monster.faceUp&&source.monster.position==='atk'&&
  session.lookup(source.monster.id)==='unhappy-girl'&&
  (!binding||targetBindingValid(session.duel.core,binding))&&
  !session.isNegated(session.duel.core,uid);
}
function activeLocks(session:UnhappyGirlBattleLockSession,targetUid:string):ActiveLock[]{
 const target=locate(session.duel,targetUid);
 if(!target)return [];
 return Object.values(session.locks).filter(lock=>lock.targetUid===targetUid&&
  targetBindingValid(session.duel.core,lock.targetBinding)&&
  sourceActive(session,lock.sourceUid,lock.sourceBinding));
}
function notTriggered(reason:string):UnhappyGirlPrepareResult{return {status:'not-triggered',reason};}

export function createExactUnhappyGirlLookup():UnhappyGirlLookup{return id=>defaultLookup(id);}
export function createUnhappyGirlBattleLockSession(input:TagDuel,
 lookup:UnhappyGirlLookup=defaultLookup,
 isNegated:UnhappyGirlNegationCheck=monsterEffectsNegated):UnhappyGirlBattleLockSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consultas M748 inválidas.');
 assertRules(input);
 const duel=structuredClone(input),rotation=duel.core.teamRotation;
 if(!rotation)throw new Error('Rotação física 2v2 ausente.');
 duel.active=rotation.active;duel.cursor=rotation.cursor;duel.reserves=rotation.reserves;
 const session:UnhappyGirlBattleLockSession={
  duel,lookup,isNegated,lastSequence:0,seen:Object.create(null),plans:Object.create(null),
  pending:Object.create(null),receipts:Object.create(null),locks:Object.create(null)
 };
 assertSession(session);return session;
}

/** The Unhappy Girl survives battle destruction only while face-up Attack and not negated. */
export function preventsUnhappyGirlBattleDestruction(session:UnhappyGirlBattleLockSession,sourceUid:string,
 cause:'battle'|'effect'='battle'):boolean{
 assertSession(session);assertText(sourceUid,'UID The Unhappy Girl');
 if(cause!=='battle'&&cause!=='effect')throw new Error('Causa de destruição M748 inválida.');
 return cause==='battle'&&sourceActive(session,sourceUid);
}

/** Records the opponent monster that completed a battle with the active Unhappy Girl. */
export function prepareUnhappyGirlBattleLock(session:UnhappyGirlBattleLockSession,
 event:UnhappyGirlBattleEvent,sourceUid:string):UnhappyGirlPrepareResult{
 assertSession(session);validateEvent(event);assertText(sourceUid,'UID The Unhappy Girl');
 if(event.timing!=='after-damage-calculation')return notTriggered('wrong-battle-window');
 if(!event.battleCompleted)return notTriggered('battle-not-completed');
 const attacker=locate(session.duel,event.attackerUid),defender=locate(session.duel,event.defenderUid);
 if(!attacker||!defender)return notTriggered('battle-participant-left-field');
 if(attacker.team===defender.team)return notTriggered('battle-participants-on-same-team');
 if(sourceUid!==event.attackerUid&&sourceUid!==event.defenderUid)return notTriggered('source-not-a-battle-participant');
 const source=locate(session.duel,sourceUid);
 if(!source||!source.monster.faceUp||source.monster.position!=='atk')return notTriggered('source-not-face-up-attack');
 if(session.lookup(source.monster.id)!=='unhappy-girl')return notTriggered('source-is-not-unhappy-girl');
 if(session.isNegated(session.duel.core,sourceUid))return notTriggered('source-effect-negated');
 const targetUid=sourceUid===event.attackerUid?event.defenderUid:event.attackerUid;
 const target=locate(session.duel,targetUid);
 if(!target)return notTriggered('opponent-monster-left-field');
 if(target.team===source.team)return notTriggered('target-is-not-opponent-monster');
 if(!battleWindowValid(session.duel,event,attacker.team))return notTriggered('battle-window-or-active-seat-invalid');
 const owner=physicalSeat(sourceUid);
 if(owner===null||!session.duel.members[owner])throw new Error('Proprietário físico de The Unhappy Girl não verificável.');
 const sourceBinding=bindTarget(session.duel.core,sourceUid),targetBinding=bindTarget(session.duel.core,targetUid);
 if(!sourceBinding||!targetBinding)throw new Error('Vínculo físico de batalha M748 ausente.');
 const fp=fingerprint(event,sourceUid),existing=session.plans[event.eventId];
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de evento M748 reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seen[event.eventId]&&session.seen[event.eventId]!==fp){
  throw new Error('ID de evento M748 reutilizado com payload divergente.');
 }
 if(event.sequence<=session.lastSequence||event.turn!==session.duel.core.turn){
  throw new Error('Evento M748 fora de sequência ou de turno.');
 }
 const plan:UnhappyGirlBattleLockPlan=Object.freeze({
  eventId:event.eventId,battleId:event.battleId,sequence:event.sequence,turn:event.turn,activeSeat:event.activeSeat,
  sourceUid,targetUid,sourceTeam:source.team,targetTeam:target.team,sourceBinding,targetBinding,
  sourceWasFaceUpAttack:true,targeting:false,expiresWithSource:true,fingerprint:fp
 });
 session.plans[event.eventId]=plan;session.pending[event.eventId]=plan;session.seen[event.eventId]=fp;
 session.lastSequence=event.sequence;assertSession(session);return {status:'triggered',plan};
}

/** Applies the continuous attack/position lock after the battle; it never changes the duel or inventory. */
export function resolveUnhappyGirlBattleLock(session:UnhappyGirlBattleLockSession,eventId:string,
 options:{effectNegated?:boolean}={}):UnhappyGirlBattleLockResult{
 assertSession(session);assertText(eventId,'ID de evento M748');
 if(!options||options.effectNegated!==undefined&&typeof options.effectNegated!=='boolean'){
  throw new Error('Opções de resolução M748 inválidas.');
 }
 const cached=session.receipts[eventId];
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pending[eventId];
 if(!plan)throw new Error('Bloqueio M748 não foi preparado.');
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 let status:UnhappyGirlBattleLockResult['status']='source-inactive';
 if(options.effectNegated===true||session.isNegated(session.duel.core,plan.sourceUid)){
  status='effect-negated';
 }else if(!sourceActive(session,plan.sourceUid,plan.sourceBinding)){
  status='source-inactive';
 }else if(!locate(session.duel,plan.targetUid)||!targetBindingValid(session.duel.core,plan.targetBinding)){
  status='target-left-field';
 }else{
  session.locks[eventId]=plan;status='locked';
 }
 delete session.pending[eventId];
 const result:UnhappyGirlBattleLockResult={
  eventId,status,sourceUid:plan.sourceUid,targetUid:plan.targetUid,
  locked:status==='locked',replayed:false
 };
 session.receipts[eventId]={fingerprint:plan.fingerprint,result:structuredClone(result)};
 assertConserved(before,hands,session.duel);assertSession(session);return result;
}

/** Battle protection never suppresses the ordinary battle-damage calculation. */
export function getUnhappyGirlBattleProtection(session:UnhappyGirlBattleLockSession,sourceUid:string):UnhappyGirlBattleProtection{
 return {preventDestruction:preventsUnhappyGirlBattleDestruction(session,sourceUid,'battle'),applyBattleDamage:true};
}

/** A lock follows the exact physical monster, not a replacement that reuses its UID after leaving. */
export function getUnhappyGirlBattleLockStatus(session:UnhappyGirlBattleLockSession,targetUid:string):UnhappyGirlLockStatus{
 assertSession(session);assertText(targetUid,'UID de monstro bloqueado');
 const locks=activeLocks(session,targetUid),locked=locks.length>0;
 return {locked,activeSourceCount:locks.length,canDeclareAttack:!locked,canManuallyChangePosition:!locked};
}
export function canUnhappyGirlTargetDeclareAttack(session:UnhappyGirlBattleLockSession,targetUid:string):boolean{
 return getUnhappyGirlBattleLockStatus(session,targetUid).canDeclareAttack;
}
/** Card-effect position changes are explicitly exempt; manual changes remain blocked. */
export function canUnhappyGirlTargetChangePosition(session:UnhappyGirlBattleLockSession,targetUid:string,
 byCardEffect=false):boolean{
 if(typeof byCardEffect!=='boolean')throw new Error('Origem da mudança de posição M748 inválida.');
 const status=getUnhappyGirlBattleLockStatus(session,targetUid);
 return byCardEffect||status.canManuallyChangePosition;
}
export function publicUnhappyGirlBattleLockResult(result:UnhappyGirlBattleLockResult){
 return {eventId:result.eventId,status:result.status,locked:result.locked,replayed:result.replayed,
  ...(result.originalStatus?{originalStatus:result.originalStatus}:{})};
}
