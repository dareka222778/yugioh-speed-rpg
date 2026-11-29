import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {canAffectMonster,monsterEffectsNegated} from './continuousEffects';
import {cleanEquips} from './classicEffects';
import {removeToken} from './tokens';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {CardRef,DuelState,Monster} from './duelEngine';

export const CHAOS_SORCERER_ID='09596126';
export const BLACK_LUSTER_SOLDIER_ID='72989439';
export type ChaosTeam=0|1;
export type ChaosSeat=0|1|2|3;
export type ChaosEffect='chaos-sorcerer'|'black-luster-soldier';
export type ChaosDefinition={kind:'monster';effect:ChaosEffect};
export type ChaosLookup=(id:string)=>ChaosDefinition|undefined;
export type ChaosNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type ChaosTargetCheck=(duel:DuelState,uid:string)=>boolean;
export type ChaosEventBase={eventId:string;sequence:number;turn:number;activeSeat:ChaosSeat};
export type ChaosSummonEvent=ChaosEventBase&{
 sourceUid:string;lightUid:string;darkUid:string;summonNegated?:boolean;position?:'atk'|'def'
};
export type ChaosBanishEvent=ChaosEventBase&{sourceUid:string;targetUid:string;activationNegated?:boolean};
export type ChaosResolutionEvent={
 eventId:string;activationEventId:string;sequence:number;turn:number;activeSeat:ChaosSeat;effectNegated?:boolean
};
export type BlackLusterBattleEvent=ChaosEventBase&{
 sourceUid:string;defenderUid:string;defenderTeam:ChaosTeam;destroyedByBattle:boolean;
 accepted:boolean;activationNegated?:boolean;effectNegated?:boolean
};
export type ChaosStatus=
 |'summoned'|'summon-negated'|'source-lost'|'insufficient-costs'|'zone-full'
 |'activation-negated'|'activated'|'effect-negated'|'banished'|'target-lost'
 |'target-protected'|'already-used'|'not-battle-destruction'
 |'second-attack-granted'|'second-attack-declined';
export type ChaosResult={
 eventId:string;activationEventId?:string;sourceUid:string;status:ChaosStatus;
 team:ChaosTeam;activeSeat:ChaosSeat;sourceOwnerSeat?:ChaosSeat;targetUid?:string;
 costUids?:string[];position?:'atk'|'def';replayed:boolean;
 attackCountBefore?:number;attackCountAfter?:number
};
type Receipt={fingerprint:string;result:ChaosResult};
type Held={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type PrivateSnapshot=Record<string,{deck:string[];hand:string[];extra:string[]}>;
type LocatedMonster={team:ChaosTeam;monster:Monster};
type PendingBanish={
 activationEventId:string;sourceUid:string;targetUid:string;targetBinding:TargetBinding;
 turn:number;activeSeat:ChaosSeat;team:ChaosTeam;sourceOwnerSeat:ChaosSeat;effect:ChaosEffect
};
export type ChaosSession={
 duel:TagDuel;lookup:ChaosLookup;isNegated:ChaosNegationCheck;canAffect:ChaosTargetCheck;
 lastSequence:number;receipts:Record<string,Receipt>;resolutionReceipts:Record<string,Receipt>;
 pendingBanish:Record<string,PendingBanish>
};

export const defaultChaosLookup:ChaosLookup=(id)=>{
 if(id===CHAOS_SORCERER_ID)return {kind:'monster',effect:'chaos-sorcerer'};
 if(id===BLACK_LUSTER_SOLDIER_ID)return {kind:'monster',effect:'black-luster-soldier'};
 return undefined;
};
const validTeam=(value:unknown):value is ChaosTeam=>value===0||value===1;
const validSeat=(value:unknown):value is ChaosSeat=>value===0||value===1||value===2||value===3;
function validId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||
  !/^[-a-zA-Z0-9:_]+$/.test(value)||['__proto__','constructor','prototype'].includes(value)){
  throw new Error(label+' inválido.');
 }
}
function physicalSeat(uid:string):ChaosSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as ChaosSeat;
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
function heldForSeat(duel:TagDuel,seat:ChaosSeat):Held{
 const team=seat%2;
 if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Zona privada do assento físico indisponível.');
 return held;
}
/** Deck 20–30, Extra 5, 3+3 zonas e mão 6 verificada somente na End Phase. */
export function assertChaosRules(duel:TagDuel):void{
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
function assertSession(session:ChaosSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||typeof session.canAffect!=='function'||
  !session.receipts||typeof session.receipts!=='object'||Array.isArray(session.receipts)||
  !session.resolutionReceipts||typeof session.resolutionReceipts!=='object'||Array.isArray(session.resolutionReceipts)||
  !session.pendingBanish||typeof session.pendingBanish!=='object'||Array.isArray(session.pendingBanish)||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  Object.keys(session.receipts).length>4096||Object.keys(session.resolutionReceipts).length>4096||
  Object.keys(session.pendingBanish).length>128){
  throw new Error('Sessão M729 inválida.');
 }
 assertChaosRules(session.duel);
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
  const held=heldForSeat(duel,seat as ChaosSeat);
  result[String(seat)]={
   deck:held.deck.map(card=>card.uid).sort(),
   hand:held.hand.map(card=>card.uid).sort(),
   extra:(held.extra??[]).map(card=>card.uid).sort()
  };
 }
 return result;
}
function assertPrivateExcept(before:PrivateSnapshot,duel:TagDuel,allowedSeat:ChaosSeat,allowedZone:'hand'):void{
 const after=privateSnapshot(duel);
 for(let seat=0;seat<4;seat++)for(const zone of ['deck','hand','extra'] as const){
  if(seat===allowedSeat&&zone===allowedZone)continue;
  if(JSON.stringify(before[String(seat)][zone])!==JSON.stringify(after[String(seat)][zone]))
   throw new Error('O adapter alterou zona privada de outro assento: '+seat+'/'+zone+'.');
 }
}
function assertEventBase(session:ChaosSession,event:ChaosEventBase,window:'main'|'battle'):void{
 const duel=session.duel,core=duel.core;
 validId(event?.eventId,'Evento');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==core.turn||!validSeat(event.activeSeat)||
  event.activeSeat!==duel.cursor||!validTeam(core.current)||core.current!==event.activeSeat%2||
  duel.active[core.current]!==event.activeSeat||core.chain.length!==0||core.turnEnding){
  throw new Error('Evento fora da rotação/turno físico ativo.');
 }
 if(window==='main'&&(core.phase!=='main'||core.pending.kind!=='none'))
  throw new Error('O efeito de ignição exige a Main Phase sem resolução pendente.');
 if(window==='battle'&&core.phase!=='battle'&&core.resume!=='battle')
  throw new Error('O segundo ataque exige um evento confirmado da Battle Phase.');
}
function assertResolutionBase(session:ChaosSession,event:ChaosResolutionEvent):void{
 validId(event?.eventId,'Evento de resolução');validId(event?.activationEventId,'Ativação');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn||!validSeat(event.activeSeat)||
  event.activeSeat!==session.duel.cursor){
  throw new Error('Resolução fora do turno/assento físico da ativação.');
 }
}
function replay(receipts:Record<string,Receipt>,event:{eventId:string}):ChaosResult|undefined{
 const previous=receipts[event.eventId];
 if(!previous)return;
 if(previous.fingerprint!==fingerprint(event))throw new Error('ID de evento reutilizado com dados diferentes.');
 return {...structuredClone(previous.result),replayed:true};
}
function record(session:ChaosSession,event:ChaosEventBase,result:ChaosResult):ChaosResult{
 session.lastSequence=event.sequence;
 session.receipts[event.eventId]={fingerprint:fingerprint(event),result:structuredClone(result)};
 assertSession(session);
 return structuredClone(result);
}
function recordResolution(session:ChaosSession,event:ChaosResolutionEvent,result:ChaosResult):ChaosResult{
 session.lastSequence=event.sequence;
 session.resolutionReceipts[event.eventId]={fingerprint:fingerprint(event),result:structuredClone(result)};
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
function asMonster(card:CardRef,ownerSeat:ChaosSeat,turn:number,position:'atk'|'def'):Monster{
 return {...card,position,faceUp:true,entered:turn,lastSummonedTurn:turn,changed:turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
}
function assertPhysicalOwner(duel:TagDuel,uid:string,ownerTeam:number|undefined):ChaosSeat{
 const seat=physicalSeat(uid),physicalTeam=duel.members[seat]?.team;
 if(physicalTeam===undefined||ownerTeam!==undefined&&ownerTeam!==physicalTeam)
  throw new Error('Proprietário físico da carta incompatível.');
 return seat;
}
function banishMonster(duel:TagDuel,uid:string):boolean{
 const found=findMonster(duel,uid);if(!found)return false;
 if(found.monster.entityKind==='token'){
  const removed=removeToken(duel.core,uid,'banish');if(removed)cleanEquips(duel.core);return removed;
 }
 const physicalOwner=assertPhysicalOwner(duel,uid,found.monster.owner);
 const owner=found.monster.owner??physicalOwner%2;
 duel.core.players[found.team].monsters=duel.core.players[found.team].monsters.filter(card=>card.uid!==uid);
 const ref:CardRef={uid:found.monster.uid,id:found.monster.id,...found.monster.properlySummoned?{properlySummoned:true}:{}};
 (duel.core.players[owner].banished??=[]).push(ref);
 cleanEquips(duel.core);synchronizeCardLifetimes(duel.core);return true;
}
export function createChaosSession(
 duel:TagDuel,lookup:ChaosLookup=defaultChaosLookup,
 isNegated:ChaosNegationCheck=monsterEffectsNegated,
 canAffect:ChaosTargetCheck=(state,uid)=>canAffectMonster(state,uid,'monster')
):ChaosSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function'||typeof canAffect!=='function')
  throw new Error('Consulta de cartas/negação/proteção inválida.');
 assertChaosRules(duel);
 return {duel:structuredClone(duel),lookup,isNegated,canAffect,lastSequence:0,
  receipts:{},resolutionReceipts:{},pendingBanish:{}};
}
/** Both Chaos monsters banish one LIGHT and one DARK monster from their team's shared GY.
 * Costs are paid before the summon attempt and remain banished if that summon is negated. */
export function executeChaosSummon(session:ChaosSession,event:ChaosSummonEvent):ChaosResult{
 assertSession(session);
 const previous=replay(session.receipts,event);if(previous)return previous;
 assertEventBase(session,event,'main');
 validId(event.sourceUid,'Fonte');validId(event.lightUid,'Custo LIGHT');validId(event.darkUid,'Custo DARK');
 if(event.sourceUid===event.lightUid||event.sourceUid===event.darkUid||event.lightUid===event.darkUid)
  throw new Error('Fonte e custos devem ser três instâncias distintas.');
 if(event.position!==undefined&&event.position!=='atk'&&event.position!=='def')
  throw new Error('Posição de Invocação inválida.');
 const duel=session.duel,team=event.activeSeat%2 as ChaosTeam,held=heldForSeat(duel,event.activeSeat);
 const sourceIndex=held.hand.findIndex(card=>card.uid===event.sourceUid);
 if(sourceIndex<0||session.lookup(held.hand[sourceIndex].id)?.kind!=='monster'||
  getDuelCard(held.hand[sourceIndex].id)?.kind!=='monster')
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'source-lost',team,activeSeat:event.activeSeat,replayed:false});
 if(physicalSeat(event.sourceUid)!==event.activeSeat)
  throw new Error('A fonte deve pertencer à mão privada do assento ativo.');
 const effect=session.lookup(held.hand[sourceIndex].id)!.effect;
 if(effect!=='chaos-sorcerer'&&effect!=='black-luster-soldier')
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'source-lost',team,activeSeat:event.activeSeat,replayed:false});
 if(duel.core.players[team].monsters.length>=3)
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'zone-full',team,activeSeat:event.activeSeat,replayed:false});
 const grave=duel.core.players[team].grave;
 const lightIndex=grave.findIndex(card=>card.uid===event.lightUid);
 const darkIndex=grave.findIndex(card=>card.uid===event.darkUid);
 const light=lightIndex>=0?getDuelCard(grave[lightIndex].id):undefined;
 const dark=darkIndex>=0?getDuelCard(grave[darkIndex].id):undefined;
 if(lightIndex<0||darkIndex<0||!light||!dark||light.kind!=='monster'||dark.kind!=='monster'||
  light.attribute!=='LIGHT'||dark.attribute!=='DARK'||
  physicalSeat(event.lightUid)%2!==team||physicalSeat(event.darkUid)%2!==team){
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'insufficient-costs',
   team,activeSeat:event.activeSeat,replayed:false});
 }
 const sourceBinding=bindTarget(duel.core,event.sourceUid);
 const lightBinding=bindTarget(duel.core,event.lightUid);
 const darkBinding=bindTarget(duel.core,event.darkUid);
 if(!sourceBinding||!lightBinding||!darkBinding||!targetBindingValid(duel.core,sourceBinding)||
  !targetBindingValid(duel.core,lightBinding)||!targetBindingValid(duel.core,darkBinding))
  throw new Error('Mão/Cemitério mudou antes do pagamento do procedimento.');
 const beforeInventory=inventorySnapshot(duel),beforePrivate=privateSnapshot(duel);
 const costs=[grave[lightIndex],grave[darkIndex]];
 duel.core.players[team].grave=grave.filter(card=>card.uid!==event.lightUid&&card.uid!==event.darkUid);
 (duel.core.players[team].banished??=[]).push(...costs);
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
  sourceOwnerSeat:event.activeSeat,costUids:[event.lightUid,event.darkUid],
  position:status==='summoned'?position:undefined,replayed:false
 });
}
/** The banish choice is once per turn. A negated activation does not lock attacks;
 * an activated effect does, even if its resolution is later negated or the target leaves. */
export function activateChaosBanish(session:ChaosSession,event:ChaosBanishEvent):ChaosResult{
 assertSession(session);
 const previous=replay(session.receipts,event);if(previous)return previous;
 assertEventBase(session,event,'main');
 validId(event.sourceUid,'Fonte');validId(event.targetUid,'Alvo');
 const duel=session.duel,team=event.activeSeat%2 as ChaosTeam,located=findMonster(duel,event.sourceUid);
 if(!located||located.team!==team||!located.monster.faceUp)
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'source-lost',team,activeSeat:event.activeSeat,replayed:false});
 const effect=session.lookup(located.monster.id)?.effect;
 if(effect!=='chaos-sorcerer'&&effect!=='black-luster-soldier')
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'source-lost',team,activeSeat:event.activeSeat,replayed:false});
 const sourceOwnerSeat=assertPhysicalOwner(duel,event.sourceUid,located.monster.owner);
 if(located.monster.effectUsedTurn===event.turn)
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'already-used',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false});
 const target=findMonster(duel,event.targetUid);
 const targetBinding=bindTarget(duel.core,event.targetUid);
 if(!target||!targetBinding||targetBinding.zone!=='monsters'||effect==='chaos-sorcerer'&&!target.monster.faceUp)
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'target-lost',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false});
 if(event.activationNegated===true)
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'activation-negated',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false});
 const beforeInventory=inventorySnapshot(duel);
 located.monster.effectUsedTurn=event.turn;
 located.monster.attacked=event.turn;
 located.monster.attackCount=Math.max(1,located.monster.attackCount??1);
 session.pendingBanish[event.eventId]={
  activationEventId:event.eventId,sourceUid:event.sourceUid,targetUid:event.targetUid,targetBinding,
  turn:event.turn,activeSeat:event.activeSeat,team,sourceOwnerSeat,effect
 };
 synchronizeCardLifetimes(duel.core);
 assertInventoryUnchanged(beforeInventory,duel);
 return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'activated',
  team,activeSeat:event.activeSeat,sourceOwnerSeat,targetUid:event.targetUid,replayed:false});
}
/** Resolves the original target binding; a changed zone/epoch or face-down target is never replaced. */
export function resolveChaosBanish(session:ChaosSession,event:ChaosResolutionEvent):ChaosResult{
 assertSession(session);
 const previous=replay(session.resolutionReceipts,event);if(previous)return previous;
 assertResolutionBase(session,event);
 const pending=session.pendingBanish[event.activationEventId];
 if(!pending)throw new Error('Ativação de banimento pendente inexistente.');
 if(pending.turn!==event.turn||pending.activeSeat!==event.activeSeat)
  throw new Error('Resolução não corresponde à ativação física.');
 const duel=session.duel,beforeInventory=inventorySnapshot(duel);
 let status:ChaosStatus;
 if(event.effectNegated===true||session.isNegated(duel.core,pending.sourceUid)){
  status='effect-negated';
 }else{
  const target=findMonster(duel,pending.targetUid);
  if(!target||(pending.effect==='chaos-sorcerer'&&!target.monster.faceUp)||!targetBindingValid(duel.core,pending.targetBinding)){
   status='target-lost';
  }else if(!session.canAffect(duel.core,pending.targetUid)){
   status='target-protected';
  }else{
   banishMonster(duel,pending.targetUid);status='banished';
  }
 }
 delete session.pendingBanish[event.activationEventId];
 synchronizeCardLifetimes(duel.core);
 assertInventoryUnchanged(beforeInventory,duel);
 return recordResolution(session,event,{
  eventId:event.eventId,activationEventId:event.activationEventId,sourceUid:pending.sourceUid,
  status,team:pending.team,activeSeat:event.activeSeat,sourceOwnerSeat:pending.sourceOwnerSeat,
  targetUid:pending.targetUid,replayed:false
 });
}
/** BLS may spend its once-per-turn choice on a second attack instead of banishing.
 * Resetting attackCount to zero grants exactly one further declaration in the host engine. */
export function executeBlackLusterSecondAttack(
 session:ChaosSession,event:BlackLusterBattleEvent
):ChaosResult{
 assertSession(session);
 const previous=replay(session.receipts,event);if(previous)return previous;
 assertEventBase(session,event,'battle');
 validId(event.sourceUid,'Fonte');validId(event.defenderUid,'Defensor');
 if(!validTeam(event.defenderTeam))throw new Error('Equipe defensora inválida.');
 const duel=session.duel,team=event.activeSeat%2 as ChaosTeam,located=findMonster(duel,event.sourceUid);
 if(!located||located.team!==team||!located.monster.faceUp||located.monster.position!=='atk'||
  session.lookup(located.monster.id)?.effect!=='black-luster-soldier')
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'source-lost',team,activeSeat:event.activeSeat,replayed:false});
 const sourceOwnerSeat=assertPhysicalOwner(duel,event.sourceUid,located.monster.owner);
 if(event.defenderTeam===team||findMonster(duel,event.defenderUid)||event.destroyedByBattle!==true||
  located.monster.attacked!==event.turn||located.monster.attackCount!==1){
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'not-battle-destruction',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false});
 }
 if(located.monster.effectUsedTurn===event.turn)
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'already-used',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false});
 if(event.activationNegated===true)
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'activation-negated',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false});
 if(!event.accepted)
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'second-attack-declined',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,replayed:false});
 const beforeInventory=inventorySnapshot(duel),before=located.monster.attackCount;
 located.monster.effectUsedTurn=event.turn;
 if(event.effectNegated===true||session.isNegated(duel.core,event.sourceUid)){
  assertInventoryUnchanged(beforeInventory,duel);
  return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'effect-negated',
   team,activeSeat:event.activeSeat,sourceOwnerSeat,attackCountBefore:before,
   attackCountAfter:before,replayed:false});
 }
 located.monster.attacked=0;delete located.monster.attackCount;
 assertInventoryUnchanged(beforeInventory,duel);
 return record(session,event,{eventId:event.eventId,sourceUid:event.sourceUid,status:'second-attack-granted',
  team,activeSeat:event.activeSeat,sourceOwnerSeat,attackCountBefore:before,
  attackCountAfter:located.monster.attackCount,replayed:false});
}
