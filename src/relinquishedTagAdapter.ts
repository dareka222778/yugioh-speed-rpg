import {createHash} from 'node:crypto';
import type {CardRef,DuelState,Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {canAffectMonster,continuousModifier,monsterEffectsNegated} from './continuousEffects';

export const RELINQUISHED_ID='64631466';
export const RELINQUISHED_KONAMI_CID=4737;
export const THOUSAND_EYES_RESTRICT_ID='63519819';
export const THOUSAND_EYES_RESTRICT_KONAMI_CID=4740;

export type RelinquishedTeam=0|1;
export type RelinquishedSeat=0|1|2|3;
export type RelinquishedEffect='relinquished'|'thousand-eyes-restrict';
export type RelinquishedDefinition={kind:'monster';effect:RelinquishedEffect};
export type RelinquishedLookup=(id:string)=>RelinquishedDefinition|undefined;
export type RelinquishedNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type RelinquishedAffectCheck=(duel:DuelState,uid:string)=>boolean;

export type RelinquishedAbsorptionEvent={
 eventId:string;sequence:number;turn:number;activeSeat:RelinquishedSeat;
 sourceUid:string;targetUid:string
};
export type RelinquishedResolutionOptions={activationNegated?:boolean;effectNegated?:boolean};
export type RelinquishedReleaseEvent={
 eventId:string;sequence:number;turn:number;sourceUid:string;
 destination:'grave'|'banished';cause:'source-left'|'target-removed'
};
export type RelinquishedBattleEvent={
 eventId:string;sequence:number;turn:number;sourceUid:string;
 damageToController:number;sourceWouldBeDestroyed:boolean
};
export type RelinquishedResultStatus=
 |'pending'|'equipped'|'activation-negated'|'effect-negated'|'source-lost'|'target-lost'
 |'source-negated'|'source-not-face-up'|'target-immune'|'invalid-source'|'invalid-target'
 |'token-not-equipable'|'already-equipped'|'once-per-turn'|'zone-full'|'wrong-window'
 |'wrong-seat'|'wrong-turn'|'no-pending'|'no-equip'|'released'|'battle-resolved'
 |'source-lost-before-battle'|'controller-changed'|'duplicate';
export type RelinquishedResult={
 eventId:string;status:RelinquishedResultStatus;effect?:RelinquishedEffect;
 sourceUid?:string;targetUid?:string;targetId?:string;sourceTeam?:RelinquishedTeam;
 ownerSeat?:RelinquishedSeat;ownerTeam?:RelinquishedTeam;targetRevealed?:boolean;
 atkAfter?:number;defAfter?:number;destination?:'grave'|'banished';
 reflectedDamage?:number;sourceSurvived?:boolean;opponentLpAfter?:number;
 winnerCandidate?:RelinquishedTeam|null;replayed:boolean
};

type TeamPlayer=DuelState['players'][number];
type LocatedMonster={team:RelinquishedTeam;player:TeamPlayer;monster:Monster;index:number};
type Held={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type PrivateSnapshot=Record<string,{deck:string[];hand:string[];extra:string[]}>;
type PendingAbsorption={
 eventId:string;declarationFingerprint:string;sequence:number;turn:number;
 activeSeat:RelinquishedSeat;effect:RelinquishedEffect;sourceUid:string;targetUid:string;
 sourceTeam:RelinquishedTeam;sourceOwnerSeat:RelinquishedSeat;sourceBinding:TargetBinding;
 targetBinding:TargetBinding
};
type EquippedMonster={
 effect:RelinquishedEffect;sourceUid:string;sourceTeam:RelinquishedTeam;
 sourceOwnerSeat:RelinquishedSeat;controllerSeat:RelinquishedSeat;sourceBinding:TargetBinding;
 targetUid:string;card:CardRef;ownerSeat:RelinquishedSeat;ownerTeam:RelinquishedTeam;
 targetBinding:TargetBinding;targetAtk:number;targetDef:number;faceDownAtActivation:boolean;
 previousAtkBoost:number;previousDefBoost:number;appliedAtkBoost:number;appliedDefBoost:number;
 equippedTurn:number
};
type Processed={
 declarationFingerprint:string;resolutionFingerprint?:string;result:RelinquishedResult
};
export type RelinquishedSession={
 duel:TagDuel;lookup:RelinquishedLookup;isNegated:RelinquishedNegationCheck;
 canAffect:RelinquishedAffectCheck;lastSequence:number;
 pending:Record<string,PendingAbsorption>;equipped:EquippedMonster[];
 processed:Record<string,Processed>
};

export const defaultRelinquishedLookup:RelinquishedLookup=(id)=>{
 if(id===RELINQUISHED_ID)return {kind:'monster',effect:'relinquished'};
 if(id===THOUSAND_EYES_RESTRICT_ID)return {kind:'monster',effect:'thousand-eyes-restrict'};
 return undefined;
};
const isTeam=(value:unknown):value is RelinquishedTeam=>value===0||value===1;
const isSeat=(value:unknown):value is RelinquishedSeat=>Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;
function validText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[-a-zA-Z0-9:_]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):RelinquishedSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico sem assento proprietário verificável.');
 return Number(match[1]) as RelinquishedSeat;
}
function ownerTeam(duel:TagDuel,seat:RelinquishedSeat):RelinquishedTeam{
 const team=duel.members[seat]?.team;
 if(!isTeam(team))throw new Error('Assento físico sem equipe válida.');
 return team;
}
function fingerprint(value:unknown):string{
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||!Array.isArray(duel.core.players)||
  duel.core.players.length!==2||!Array.isArray(duel.active)||duel.active.length!==2||
  !Array.isArray(duel.members)||duel.members.length!==4||!duel.reserves||
  !duel.core.teamRotation||!Array.isArray(duel.core.chain)){
  throw new Error('Relinquished exige TagDuel clássico 2v2.');
 }
 assertTagDuel(duel);
}
function heldForSeat(duel:TagDuel,seat:RelinquishedSeat):Held{
 const team=seat%2;
 if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Zona privada do assento físico indisponível.');
 return held;
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 for(const team of [0,1] as const){
  const player=duel.core.players[team],index=player.monsters.findIndex(card=>card.uid===uid);
  if(index>=0)return {team,player,monster:player.monsters[index],index};
 }
}
function mainPhaseTeam(duel:TagDuel):RelinquishedTeam|null{
 const core=duel.core,team=core.current;
 if(!isTeam(team)||core.phase!=='main'||core.pending.kind!=='none'||core.chain.length!==0||
  core.turnEnding||core.choice||core.priority!==team)return null;
 return team;
}
function activeSeatAllowed(duel:TagDuel,seat:RelinquishedSeat,team:RelinquishedTeam):boolean{
 if(seat!==duel.cursor||ownerTeam(duel,seat)!==team)return false;
 if(duel.active[team]===seat)return true;
 const overflow=duel.core.teamRotation?.overflowReturn;
 return overflow?.seat===seat&&overflow.team===team;
}
function result(eventId:string,status:RelinquishedResultStatus,extra:Partial<RelinquishedResult>={}):RelinquishedResult{
 return {eventId,status,replayed:false,...extra};
}
function inventorySnapshot(session:RelinquishedSession):string[]{
 const cards=[...tagInventory(session.duel),...session.equipped.map(entry=>entry.card)]
  .filter(card=>card.entityKind!=='token');
 const seen=new Set<string>(),items:string[]=[];
 for(const card of cards){
  if(seen.has(card.uid))throw new Error('UID físico duplicado no inventário mais equipamentos.');
  seen.add(card.uid);items.push(card.uid+'|'+card.id);
 }
 return items.sort();
}
function privateSnapshot(duel:TagDuel):PrivateSnapshot{
 const result:PrivateSnapshot={};
 for(let seat=0;seat<4;seat++){
  const held=heldForSeat(duel,seat as RelinquishedSeat);
  result[String(seat)]={
   deck:held.deck.map(card=>card.uid).sort(),
   hand:held.hand.map(card=>card.uid).sort(),
   extra:(held.extra??[]).map(card=>card.uid).sort()
  };
 }
 return result;
}
function assertPrivateUnchanged(before:PrivateSnapshot,duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(privateSnapshot(duel)))
  throw new Error('A operação alterou Deck, Mão ou Extra privado de um assento.');
}
function assertSameInventory(before:string[],session:RelinquishedSession):void{
 if(JSON.stringify(before)!==JSON.stringify(inventorySnapshot(session)))
  throw new Error('A operação concedeu, removeu ou duplicou uma carta física.');
}
function activeEquip(session:RelinquishedSession,sourceUid:string):EquippedMonster|undefined{
 return session.equipped.find(entry=>entry.sourceUid===sourceUid);
}
function currentStats(duel:DuelState,monster:Monster,stat:'atk'|'def'):number{
 if(!monster.faceUp)return 0;
 const info=getDuelCard(monster.id);
 const base=stat==='atk'?(info?.atk??0):(info?.defense??0);
 const boost=stat==='atk'?monster.atkBoost:monster.defBoost;
 return base+boost+continuousModifier(duel,monster,stat);
}
function cardRef(monster:Monster):CardRef{
 return {
  uid:monster.uid,id:monster.id,
  ...(monster.properlySummoned===undefined?{}:{properlySummoned:monster.properlySummoned})
 };
}
function releaseEntry(session:RelinquishedSession,entry:EquippedMonster,destination:'grave'|'banished'):void{
 const source=findMonster(session.duel,entry.sourceUid);
 if(source){
  source.monster.atkBoost=entry.previousAtkBoost;
  source.monster.defBoost=entry.previousDefBoost;
 }
 session.equipped=session.equipped.filter(item=>item.targetUid!==entry.targetUid);
 const owner=session.duel.core.players[entry.ownerTeam];
 if(destination==='grave')owner.grave.push(entry.card);
 else (owner.banished??=[]).push(entry.card);
 synchronizeCardLifetimes(session.duel.core);
}
function recordProcessed(
 session:RelinquishedSession,eventId:string,declarationFingerprint:string,
 resolutionFingerprint:string|undefined,value:RelinquishedResult
):RelinquishedResult{
 session.processed[eventId]={declarationFingerprint,resolutionFingerprint,result:value};
 delete session.pending[eventId];
 return value;
}

/** Enforces the owner's rules, counting an absorbed monster as a physical card and as one occupied S/T Zone.
 * Hand overflow is intentionally deferred to End Phase; the independent Field Zone is not a fourth backrow slot. */
export function assertRelinquishedRules(session:RelinquishedSession):void{
 const duel=session.duel;
 assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.extraDeckMax!==5||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5 são obrigatórios.');
 }
 const extraUids=new Set<string>(),main=[0,0,0,0],extra=[0,0,0,0];
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const cards=[...tagInventory(duel),...session.equipped.map(entry=>entry.card)];
 const allUids=new Set<string>();
 for(const card of cards){
  if(allUids.has(card.uid))throw new Error('UID físico duplicado no estado M726.');
  allUids.add(card.uid);
  if(card.entityKind==='token')continue;
  const seat=physicalSeat(card.uid);
  if(ownerTeam(duel,seat)!==seat%2)throw new Error('UID físico não corresponde ao assento proprietário.');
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
 const sourceUids=new Set<string>(),targetUids=new Set<string>();
 for(const entry of session.equipped){
  if(sourceUids.has(entry.sourceUid)||targetUids.has(entry.targetUid)||
   entry.sourceUid===entry.targetUid||!isTeam(entry.sourceTeam)||!isTeam(entry.ownerTeam)||
   !isSeat(entry.ownerSeat)||ownerTeam(duel,entry.ownerSeat)!==entry.ownerTeam||
   entry.card.uid!==entry.targetUid||entry.card.entityKind==='token'){
   throw new Error('Ledger de Equip inválido.');
  }
  sourceUids.add(entry.sourceUid);targetUids.add(entry.targetUid);
 }
 for(const team of [0,1] as const){
  const player=duel.core.players[team];
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones na equipe.');
  const equippedSlots=session.equipped.filter(entry=>entry.sourceTeam===team).length;
  if(player.backrow.length+equippedSlots>rules.spellTrapZones)
   throw new Error('Mais de três Spell/Trap Zones, incluindo monstros equipados.');
  if(player.field&&getDuelCard(player.field.id)?.kind!=='spell')
   throw new Error('A Field Zone aceita somente Magias e permanece separada da backrow.');
 }
 // Não se valida tamanho da mão aqui: a regra seis só é aplicada pelo host ao fechar a End Phase.
}
function assertSession(session:RelinquishedSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||typeof session.canAffect!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  !session.pending||typeof session.pending!=='object'||Array.isArray(session.pending)||
  !session.processed||typeof session.processed!=='object'||Array.isArray(session.processed)||
  !Array.isArray(session.equipped)||session.equipped.length>6||
  Object.keys(session.pending).length>4096||Object.keys(session.processed).length>4096){
  throw new Error('Sessão M726 inválida.');
 }
 assertRelinquishedRules(session);
}
function nextSequence(session:RelinquishedSession,sequence:number):void{
 if(!Number.isSafeInteger(sequence)||sequence<1||sequence<=session.lastSequence)
  throw new Error('Sequência de evento M726 não monotônica.');
}
function storeImmediate(
 session:RelinquishedSession,event:RelinquishedAbsorptionEvent,fp:string,
 status:RelinquishedResultStatus,extra:Partial<RelinquishedResult>={}
):RelinquishedResult{
 const value=result(event.eventId,status,extra);
 session.processed[event.eventId]={declarationFingerprint:fp,result:value};
 return value;
}

export function createRelinquishedSession(
 duel:TagDuel,lookup:RelinquishedLookup=defaultRelinquishedLookup,
 isNegated:RelinquishedNegationCheck=(state,uid)=>monsterEffectsNegated(state,uid),
 canAffect:RelinquishedAffectCheck=(state,uid)=>canAffectMonster(state,uid,'monster')
):RelinquishedSession{
 const session:RelinquishedSession={duel,lookup,isNegated,canAffect,lastSequence:0,pending:{},equipped:[],processed:{}};
 assertRelinquishedRules(session);
 return session;
}

/** Capture the target at activation time. The target is checked again by UID/epoch when the chain resolves. */
export function declareRelinquishedAbsorption(
 session:RelinquishedSession,event:RelinquishedAbsorptionEvent
):RelinquishedResult{
 assertSession(session);
 validText(event.eventId,'ID do evento');
 if(!isSeat(event.activeSeat)||!Number.isSafeInteger(event.turn)||event.turn<1||
  typeof event.sourceUid!=='string'||typeof event.targetUid!=='string'||event.sourceUid===event.targetUid)
  throw new Error('Evento de absorção inválido.');
 if(Object.keys(session.processed).length>=4096)throw new Error('Limite de recibos M726 excedido.');
 const fp=fingerprint(event),previous=session.processed[event.eventId];
 if(previous){
  if(previous.declarationFingerprint!==fp)throw new Error('ID de evento reutilizado com conteúdo diferente.');
  return {...previous.result,replayed:true};
 }
 const pending=session.pending[event.eventId];
 if(pending){
  if(pending.declarationFingerprint!==fp)throw new Error('ID pendente reutilizado com conteúdo diferente.');
  return result(event.eventId,'pending',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid,replayed:true});
 }
 nextSequence(session,event.sequence);
 if(event.turn!==session.duel.core.turn)return storeImmediate(session,event,fp,'wrong-turn');
 const team=mainPhaseTeam(session.duel);
 if(team===null)return storeImmediate(session,event,fp,'wrong-window');
 if(!activeSeatAllowed(session.duel,event.activeSeat,team))
  return storeImmediate(session,event,fp,'wrong-seat');
 const source=findMonster(session.duel,event.sourceUid);
 if(!source||source.team!==team)return storeImmediate(session,event,fp,'invalid-source');
 const definition=session.lookup(source.monster.id);
 if(definition?.kind!=='monster')return storeImmediate(session,event,fp,'invalid-source');
 if(!source.monster.faceUp)return storeImmediate(session,event,fp,'source-not-face-up',{effect:definition.effect});
 if(session.isNegated(session.duel.core,source.monster.uid))
  return storeImmediate(session,event,fp,'source-negated',{effect:definition.effect});
 if(source.monster.effectUsedTurn===event.turn)
  return storeImmediate(session,event,fp,'once-per-turn',{effect:definition.effect});
 if(activeEquip(session,event.sourceUid))
  return storeImmediate(session,event,fp,'already-equipped',{effect:definition.effect});
 const target=findMonster(session.duel,event.targetUid);
 if(!target||target.team!==1-team)return storeImmediate(session,event,fp,'invalid-target',{effect:definition.effect});
 if(target.monster.entityKind==='token')
  return storeImmediate(session,event,fp,'token-not-equipable',{effect:definition.effect});
 if(!session.canAffect(session.duel.core,target.monster.uid))
  return storeImmediate(session,event,fp,'target-immune',{effect:definition.effect});
 const rules=rulesFor(session.duel.core);
 const occupied=session.duel.core.players[team].backrow.length+
  session.equipped.filter(entry=>entry.sourceTeam===team).length;
 if(occupied>=rules.spellTrapZones)
  return storeImmediate(session,event,fp,'zone-full',{effect:definition.effect});
 synchronizeCardLifetimes(session.duel.core);
 const sourceBinding=bindTarget(session.duel.core,event.sourceUid);
 const targetBinding=bindTarget(session.duel.core,event.targetUid);
 if(!sourceBinding)return storeImmediate(session,event,fp,'invalid-source',{effect:definition.effect});
 if(!targetBinding)return storeImmediate(session,event,fp,'invalid-target',{effect:definition.effect});
 source.monster.effectUsedTurn=event.turn;
 session.pending[event.eventId]={
  eventId:event.eventId,declarationFingerprint:fp,sequence:event.sequence,turn:event.turn,
  activeSeat:event.activeSeat,effect:definition.effect,sourceUid:event.sourceUid,targetUid:event.targetUid,
  sourceTeam:team,sourceOwnerSeat:physicalSeat(source.monster.uid),
  sourceBinding,targetBinding
 };
 session.lastSequence=event.sequence;
 return result(event.eventId,'pending',{effect:definition.effect,sourceUid:event.sourceUid,targetUid:event.targetUid});
}

/** Resolve the pending equip after responses. A face-down target is revealed by becoming an Equip card and contributes 0/0. */
export function resolveRelinquishedAbsorption(
 session:RelinquishedSession,eventId:string,options:RelinquishedResolutionOptions={}
):RelinquishedResult{
 assertSession(session);validText(eventId,'ID do evento');
 const pending=session.pending[eventId];
 if(!pending){
  const processed=session.processed[eventId];
  if(processed){
   const fp=fingerprint({eventId,activationNegated:!!options.activationNegated,effectNegated:!!options.effectNegated});
   if(processed.resolutionFingerprint&&processed.resolutionFingerprint!==fp)
    throw new Error('Resolução repetida com parâmetros diferentes.');
   return {...processed.result,replayed:true};
  }
  return result(eventId,'no-pending');
 }
 const resolutionFingerprint=fingerprint({eventId,activationNegated:!!options.activationNegated,effectNegated:!!options.effectNegated});
 const beforeInventory=inventorySnapshot(session),beforePrivate=privateSnapshot(session.duel);
 const source=findMonster(session.duel,pending.sourceUid),target=findMonster(session.duel,pending.targetUid);
 let value:RelinquishedResult;
 if(options.activationNegated){
  // An activation negated by the opponent does not consume this once-per-turn activation.
  if(source&&source.monster.effectUsedTurn===pending.turn)delete source.monster.effectUsedTurn;
  value=result(eventId,'activation-negated',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid});
 }else if(options.effectNegated||source&&session.isNegated(session.duel.core,source.monster.uid)){
  value=result(eventId,'effect-negated',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid});
 }else if(!target||!targetBindingValid(session.duel.core,pending.targetBinding)){
  value=result(eventId,'target-lost',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid});
 }else if(!source||!targetBindingValid(session.duel.core,pending.sourceBinding)||!source.monster.faceUp){
  // If the equip source leaves the field or is turned face-down before resolution,
  // the targeted monster is sent to its physical owner's Graveyard instead of being equipped.
  const ownerSeat=physicalSeat(target.monster.uid);
  const targetOwnerTeam=ownerTeam(session.duel,ownerSeat);
  const targetId=target.monster.id;
  target.player.monsters.splice(target.index,1);
  session.duel.core.players[targetOwnerTeam].grave.push(cardRef(target.monster));
  synchronizeCardLifetimes(session.duel.core);
  assertTagDuel(session.duel);
  value=result(eventId,'source-lost',{
   effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid,
   targetId,ownerSeat,ownerTeam:targetOwnerTeam
  });
 }else if(source.team!==pending.sourceTeam||target.team===pending.sourceTeam){
  value=result(eventId,'invalid-target',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid});
 }else if(target.monster.entityKind==='token'){
  value=result(eventId,'token-not-equipable',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid});
 }else if(!session.canAffect(session.duel.core,target.monster.uid)){
  value=result(eventId,'target-immune',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid});
 }else if(activeEquip(session,pending.sourceUid)){
  value=result(eventId,'already-equipped',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid});
 }else{
  const rules=rulesFor(session.duel.core);
  const occupied=session.duel.core.players[pending.sourceTeam].backrow.length+
   session.equipped.filter(entry=>entry.sourceTeam===pending.sourceTeam).length;
  if(occupied>=rules.spellTrapZones){
   value=result(eventId,'zone-full',{effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid});
  }else{
   const sourceInfo=getDuelCard(source.monster.id),targetInfo=getDuelCard(target.monster.id);
   if(!sourceInfo||!targetInfo)throw new Error('Metadata de batalha indisponível para o alvo ou fonte.');
   const targetAtk=target.monster.faceUp?currentStats(session.duel.core,target.monster,'atk'):0;
   const targetDef=target.monster.faceUp?currentStats(session.duel.core,target.monster,'def'):0;
   const sourceContinuousAtk=continuousModifier(session.duel.core,source.monster,'atk');
   const sourceContinuousDef=continuousModifier(session.duel.core,source.monster,'def');
   const previousAtkBoost=source.monster.atkBoost,previousDefBoost=source.monster.defBoost;
   const appliedAtkBoost=targetAtk-(sourceInfo.atk??0)-sourceContinuousAtk;
   const appliedDefBoost=targetDef-(sourceInfo.defense??0)-sourceContinuousDef;
   const ownerSeat=physicalSeat(target.monster.uid),targetOwnerTeam=ownerTeam(session.duel,ownerSeat);
   const ref=cardRef(target.monster);
   target.player.monsters.splice(target.index,1);
   source.monster.atkBoost=appliedAtkBoost;source.monster.defBoost=appliedDefBoost;
   session.equipped.push({
    effect:pending.effect,sourceUid:pending.sourceUid,sourceTeam:pending.sourceTeam,
    sourceOwnerSeat:pending.sourceOwnerSeat,controllerSeat:pending.activeSeat,
    sourceBinding:pending.sourceBinding,targetUid:pending.targetUid,card:ref,
    ownerSeat,ownerTeam:targetOwnerTeam,targetBinding:pending.targetBinding,
    targetAtk,targetDef,faceDownAtActivation:!target.monster.faceUp,
    previousAtkBoost,previousDefBoost,appliedAtkBoost,appliedDefBoost,equippedTurn:pending.turn
   });
   synchronizeCardLifetimes(session.duel.core);
   assertTagDuel(session.duel);
   value=result(eventId,'equipped',{
    effect:pending.effect,sourceUid:pending.sourceUid,targetUid:pending.targetUid,
    targetId:target.monster.id,targetRevealed:true,sourceTeam:pending.sourceTeam,
    ownerSeat,ownerTeam:targetOwnerTeam,atkAfter:targetAtk,defAfter:targetDef
   });
  }
 }
 const stored=recordProcessed(session,eventId,pending.declarationFingerprint,resolutionFingerprint,value);
 assertRelinquishedRules(session);assertSameInventory(beforeInventory,session);
 assertPrivateUnchanged(beforePrivate,session.duel);
 return stored;
}

/** If the equipped monster leaves the source, it returns to its physical owner's Graveyard/Banished Zone. */
export function releaseRelinquishedEquip(
 session:RelinquishedSession,event:RelinquishedReleaseEvent
):RelinquishedResult{
 assertSession(session);validText(event.eventId,'ID do evento');validText(event.sourceUid,'UID da fonte');
 if(!Number.isSafeInteger(event.turn)||event.turn<1||!['grave','banished'].includes(event.destination)||
  !['source-left','target-removed'].includes(event.cause))throw new Error('Turno/destino de liberação inválido.');
 const fp=fingerprint(event),previous=session.processed[event.eventId];
 if(previous){
  if(previous.declarationFingerprint!==fp)throw new Error('ID de liberação reutilizado com conteúdo diferente.');
  return {...previous.result,replayed:true};
 }
 nextSequence(session,event.sequence);
 if(event.turn!==session.duel.core.turn)throw new Error('Liberação fora do turno corrente.');
 const entry=activeEquip(session,event.sourceUid);
 if(!entry){
  const value=result(event.eventId,'no-equip',{sourceUid:event.sourceUid,destination:event.destination});
  session.processed[event.eventId]={declarationFingerprint:fp,resolutionFingerprint:fp,result:value};
  session.lastSequence=event.sequence;return value;
 }
 const beforeInventory=inventorySnapshot(session),beforePrivate=privateSnapshot(session.duel);
 releaseEntry(session,entry,event.destination);
 const value=result(event.eventId,'released',{
  effect:entry.effect,sourceUid:entry.sourceUid,targetUid:entry.targetUid,targetId:entry.card.id,
  sourceTeam:entry.sourceTeam,ownerSeat:entry.ownerSeat,ownerTeam:entry.ownerTeam,destination:event.destination
 });
 session.processed[event.eventId]={declarationFingerprint:fp,resolutionFingerprint:fp,result:value};
 session.lastSequence=event.sequence;
 assertTagDuel(session.duel);assertRelinquishedRules(session);assertSameInventory(beforeInventory,session);
 assertPrivateUnchanged(beforePrivate,session.duel);
 return value;
}

/** Called after the core has computed battle damage but before it destroys the source. */
export function resolveRelinquishedBattle(
 session:RelinquishedSession,event:RelinquishedBattleEvent
):RelinquishedResult{
 assertSession(session);validText(event.eventId,'ID do evento');validText(event.sourceUid,'UID da fonte');
 if(!Number.isSafeInteger(event.turn)||event.turn<1||!Number.isSafeInteger(event.damageToController)||
  event.damageToController<0||typeof event.sourceWouldBeDestroyed!=='boolean')
  throw new Error('Evento de batalha M726 inválido.');
 const fp=fingerprint(event),previous=session.processed[event.eventId];
 if(previous){
  if(previous.declarationFingerprint!==fp)throw new Error('ID de batalha reutilizado com conteúdo diferente.');
  return {...previous.result,replayed:true};
 }
 nextSequence(session,event.sequence);
 if(event.turn!==session.duel.core.turn)throw new Error('Batalha fora do turno corrente.');
 const entry=activeEquip(session,event.sourceUid),source=findMonster(session.duel,event.sourceUid);
 if(!entry){
  const value=result(event.eventId,'no-equip',{sourceUid:event.sourceUid});
  session.processed[event.eventId]={declarationFingerprint:fp,resolutionFingerprint:fp,result:value};
  session.lastSequence=event.sequence;return value;
 }
 if(!source){
  const value=result(event.eventId,'source-lost-before-battle',{sourceUid:event.sourceUid,targetUid:entry.targetUid});
  session.processed[event.eventId]={declarationFingerprint:fp,resolutionFingerprint:fp,result:value};
  session.lastSequence=event.sequence;return value;
 }
 if(source.team!==entry.sourceTeam){
  const value=result(event.eventId,'controller-changed',{sourceUid:event.sourceUid,targetUid:entry.targetUid});
  session.processed[event.eventId]={declarationFingerprint:fp,resolutionFingerprint:fp,result:value};
  session.lastSequence=event.sequence;return value;
 }
 const beforeInventory=inventorySnapshot(session),beforePrivate=privateSnapshot(session.duel);
 const effectActive=source.monster.faceUp&&!session.isNegated(session.duel.core,event.sourceUid);
 let reflectedDamage=0;
 const opponentTeam=(1-entry.sourceTeam) as RelinquishedTeam;
 if(effectActive&&entry.effect==='relinquished'&&event.damageToController>0){
  const opponent=session.duel.core.players[opponentTeam];
  opponent.lp=Math.max(0,opponent.lp-event.damageToController);
  reflectedDamage=event.damageToController;
 }
 let sourceSurvived=!event.sourceWouldBeDestroyed;
 if(event.sourceWouldBeDestroyed){
  releaseEntry(session,entry,'grave');
  sourceSurvived=effectActive;
 }
 const opponentLpAfter=session.duel.core.players[opponentTeam].lp;
 const value=result(event.eventId,'battle-resolved',{
  effect:entry.effect,sourceUid:event.sourceUid,targetUid:entry.targetUid,targetId:entry.card.id,
  sourceTeam:entry.sourceTeam,ownerSeat:entry.ownerSeat,ownerTeam:entry.ownerTeam,
  reflectedDamage,sourceSurvived,opponentLpAfter,
  winnerCandidate:opponentLpAfter===0?entry.sourceTeam:null
 });
 session.processed[event.eventId]={declarationFingerprint:fp,resolutionFingerprint:fp,result:value};
 session.lastSequence=event.sequence;
 assertTagDuel(session.duel);assertRelinquishedRules(session);assertSameInventory(beforeInventory,session);
 assertPrivateUnchanged(beforePrivate,session.duel);
 return value;
}

/** Thousand-Eyes Restrict prevents every other monster from attacking or changing battle position. */
function blockedByThousandEyes(session:RelinquishedSession,monsterUid:string):boolean{
 for(const player of session.duel.core.players)for(const monster of player.monsters){
  if(monster.uid===monsterUid||!monster.faceUp)continue;
  if(session.lookup(monster.id)?.effect==='thousand-eyes-restrict'&&
   !session.isNegated(session.duel.core,monster.uid))return true;
 }
 return false;
}
export function canDeclareRelinquishedAttack(session:RelinquishedSession,monsterUid:string):boolean{
 assertSession(session);
 return !!findMonster(session.duel,monsterUid)&&!blockedByThousandEyes(session,monsterUid);
}
export function canChangeRelinquishedBattlePosition(session:RelinquishedSession,monsterUid:string):boolean{
 assertSession(session);
 return !!findMonster(session.duel,monsterUid)&&!blockedByThousandEyes(session,monsterUid);
}
export function getRelinquishedEquip(session:RelinquishedSession,sourceUid:string):CardRef|undefined{
 assertSession(session);
 const entry=activeEquip(session,sourceUid);
 return entry?{...entry.card}:undefined;
}
