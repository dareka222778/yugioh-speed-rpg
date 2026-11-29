import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const DD_WARRIOR_LADY_ID='07563579';
export type DdWarriorLadyTeam=0|1;
export type DdWarriorLadySeat=0|1|2|3;
export type DdWarriorLadyDefinition={kind:'monster';effect:'dd-warrior-lady'};
export type DdWarriorLadyLookup=(id:string)=>DdWarriorLadyDefinition|undefined;
export type DdWarriorLadyNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type DdWarriorLadyBattleEvent={
 eventId:string;sequence:number;turn:number;activeSeat:DdWarriorLadySeat;
 attackerUid:string;defenderUid:string;
 step:'after-damage-calculation';damageCalculated:true
};
export type DdWarriorLadyPlan={
 eventId:string;sequence:number;turn:number;activeSeat:DdWarriorLadySeat;
 sourceUid:string;opponentUid:string;sourceTeam:DdWarriorLadyTeam;opponentTeam:DdWarriorLadyTeam;
 sourceOwnerSeat:DdWarriorLadySeat;opponentOwnerSeat:DdWarriorLadySeat;
 sourceBinding:TargetBinding;opponentBinding:TargetBinding;fingerprint:string
};
export type DdWarriorLadyResult={
 eventId:string;sourceUid:string;opponentUid:string;
 status:'resolved'|'declined'|'effect-negated'|'source-lost'|'target-lost'|'stale-window'|'duplicate';
 operation?:'banish-both';sourceOwnerSeat?:DdWarriorLadySeat;opponentOwnerSeat?:DdWarriorLadySeat;
 sourceTeam?:DdWarriorLadyTeam;opponentTeam?:DdWarriorLadyTeam;turn:number;sequence:number;
 replayed:boolean;originalStatus?:DdWarriorLadyResult['status']
};
type LocatedMonster={team:DdWarriorLadyTeam;monster:Monster};
type Receipt={fingerprint:string;activate:boolean;effectNegated:boolean;result:DdWarriorLadyResult};
export type DdWarriorLadySession={
 duel:TagDuel;lookup:DdWarriorLadyLookup;isNegated:DdWarriorLadyNegationCheck;
 lastSequence:number;pending:Record<string,DdWarriorLadyPlan>;receipts:Record<string,Receipt>
};
export const defaultDdWarriorLadyLookup:DdWarriorLadyLookup=(id)=>
 id===DD_WARRIOR_LADY_ID?{kind:'monster',effect:'dd-warrior-lady'}:undefined;

function validTeam(value:unknown):value is DdWarriorLadyTeam{return value===0||value===1;}
function validSeat(value:unknown):value is DdWarriorLadySeat{return value===0||value===1||value===2||value===3;}
function validId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||
  !/^[-a-zA-Z0-9:_]+$/.test(value)||['__proto__','constructor','prototype'].includes(value)){
  throw new Error(label+' inválido.');
 }
}
function physicalSeat(uid:string):DdWarriorLadySeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as DdWarriorLadySeat;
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
 // Field Zone is independent; hand size is checked only in the End Phase.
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
function assertSession(session:DdWarriorLadySession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||!session.pending||!session.receipts||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  Object.keys(session.pending).length>4096||Object.keys(session.receipts).length>4096){
  throw new Error('Sessão D.D. Warrior Lady inválida.');
 }
 assertRules(session.duel);
}
function assertBattleEvent(
 session:DdWarriorLadySession,event:DdWarriorLadyBattleEvent,sourceUid:string
):{
 source:LocatedMonster;opponent:LocatedMonster;sourceOwnerSeat:DdWarriorLadySeat;
 opponentOwnerSeat:DdWarriorLadySeat
}{
 const duel=session.duel,core=duel.core;
 validId(event?.eventId,'Evento');validId(event?.attackerUid,'Atacante');
 validId(event?.defenderUid,'Defensor');validId(sourceUid,'Fonte');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==core.turn||
  !validSeat(event.activeSeat)||event.step!=='after-damage-calculation'||event.damageCalculated!==true){
  throw new Error('Somente o evento após o cálculo de dano do turno atual pode disparar D.D. Warrior Lady.');
 }
 if(core.phase!=='battle'||!validTeam(core.current)||event.activeSeat!==duel.cursor||
  duel.active[core.current]!==event.activeSeat){
  throw new Error('Evento fora da Battle Phase ou do assento ativo.');
 }
 if(event.attackerUid===event.defenderUid)throw new Error('Atacante e defensor não podem ser a mesma instância.');
 const attacker=findMonster(duel,event.attackerUid),defender=findMonster(duel,event.defenderUid);
 if(!attacker||!defender||attacker.team===defender.team||attacker.team!==core.current){
  throw new Error('O evento precisa representar dois monstros adversários em uma batalha válida.');
 }
 if(!attacker.monster.faceUp||!defender.monster.faceUp){
  throw new Error('Os dois participantes precisam estar revelados após o cálculo de dano.');
 }
 const source=sourceUid===attacker.monster.uid?attacker:
  sourceUid===defender.monster.uid?defender:undefined;
 if(!source||source.monster.entityKind==='token'||
  session.lookup(source.monster.id)?.effect!=='dd-warrior-lady'){
  throw new Error('A fonte precisa ser a instância D.D. Warrior Lady que participou da batalha.');
 }
 if(session.isNegated(core,sourceUid))throw new Error('O efeito de D.D. Warrior Lady está negado.');
 const opponent=source===attacker?defender:attacker;
 const sourceOwnerSeat=physicalSeat(sourceUid),opponentOwnerSeat=physicalSeat(opponent.monster.uid);
 if(duel.members[sourceOwnerSeat]?.team!==sourceOwnerSeat%2||
  duel.members[opponentOwnerSeat]?.team!==opponentOwnerSeat%2){
  throw new Error('Proprietário físico inconsistente.');
 }
 const sourceBinding=bindTarget(core,sourceUid),opponentBinding=bindTarget(core,opponent.monster.uid);
 if(!sourceBinding||sourceBinding.zone!=='monsters'||!opponentBinding||opponentBinding.zone!=='monsters'){
  throw new Error('Binding físico dos participantes da batalha ausente.');
 }
 return {source,opponent,sourceOwnerSeat,opponentOwnerSeat};
}

export function createDdWarriorLadySession(
 input:TagDuel,lookup:DdWarriorLadyLookup=defaultDdWarriorLadyLookup,
 isNegated:DdWarriorLadyNegationCheck=monsterEffectsNegated
):DdWarriorLadySession{
 assertRules(input);
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Callbacks D.D. Warrior Lady inválidos.');
 const duel=structuredClone(input);synchronizeCardLifetimes(duel.core);
 const session:DdWarriorLadySession={duel,lookup,isNegated,lastSequence:0,pending:{},receipts:{}};
 assertSession(session);return session;
}

/** Captures the optional trigger without changing the duel; the resolver applies the banish to both physical owners. */
export function prepareDdWarriorLady(
 session:DdWarriorLadySession,event:DdWarriorLadyBattleEvent,sourceUid:string
):DdWarriorLadyPlan{
 assertSession(session);
 const eventFingerprint=fingerprint([event,sourceUid]);
 const existing=session.pending[event.eventId];
 if(existing){
  if(existing.fingerprint!==eventFingerprint)throw new Error('Evento D.D. Warrior Lady reutilizado com payload diferente.');
  return structuredClone(existing);
 }
 if(Object.hasOwn(session.receipts,event.eventId))throw new Error('Evento D.D. Warrior Lady já resolvido.');
 const {source,opponent,sourceOwnerSeat,opponentOwnerSeat}=assertBattleEvent(session,event,sourceUid);
 const plan:DdWarriorLadyPlan={
  eventId:event.eventId,sequence:event.sequence,turn:event.turn,activeSeat:event.activeSeat,
  sourceUid,opponentUid:opponent.monster.uid,sourceTeam:source.team,opponentTeam:opponent.team,
  sourceOwnerSeat,opponentOwnerSeat,
  sourceBinding:bindTarget(session.duel.core,sourceUid)!,
  opponentBinding:bindTarget(session.duel.core,opponent.monster.uid)!,
  fingerprint:eventFingerprint
 };
 session.pending[event.eventId]=structuredClone(plan);session.lastSequence=event.sequence;
 assertSession(session);return structuredClone(plan);
}

/** The card is optional: declining is a valid resolution and never changes either monster. */
export function resolveDdWarriorLady(
 session:DdWarriorLadySession,eventId:string,activate=true,effectNegated=false
):DdWarriorLadyResult{
 assertSession(session);validId(eventId,'Evento');
 const cached=session.receipts[eventId];
 if(cached){
  if(cached.activate!==activate||cached.effectNegated!==effectNegated)
   throw new Error('Replay D.D. Warrior Lady tentou alterar a decisão original.');
  return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 }
 const plan=session.pending[eventId];
 if(!plan)throw new Error('Efeito D.D. Warrior Lady não foi preparado.');
 const beforeInventory=inventorySnapshot(session.duel),beforeHands=handSnapshot(session.duel);
 let status:DdWarriorLadyResult['status']='resolved';
 let operation:'banish-both'|undefined;
 if(!activate)status='declined';
 else if(session.duel.core.turn!==plan.turn||session.duel.core.phase!=='battle'||
  session.duel.cursor!==plan.activeSeat||!validTeam(session.duel.core.current)||
  session.duel.active[session.duel.core.current]!==plan.activeSeat)status='stale-window';
 else{
  const source=findMonster(session.duel,plan.sourceUid);
  const opponent=findMonster(session.duel,plan.opponentUid);
  if(!source||source.team!==plan.sourceTeam||
   !targetBindingValid(session.duel.core,plan.sourceBinding))status='source-lost';
  else if(!opponent||opponent.team!==plan.opponentTeam||
   !targetBindingValid(session.duel.core,plan.opponentBinding))status='target-lost';
  else if(effectNegated||session.isNegated(session.duel.core,plan.sourceUid))status='effect-negated';
  else operation='banish-both';
 }
 delete session.pending[eventId];
 const result:DdWarriorLadyResult={
  eventId,sourceUid:plan.sourceUid,opponentUid:plan.opponentUid,status,
  ...(operation?{
   operation,sourceOwnerSeat:plan.sourceOwnerSeat,opponentOwnerSeat:plan.opponentOwnerSeat,
   sourceTeam:plan.sourceTeam,opponentTeam:plan.opponentTeam
  }:{}),
  turn:plan.turn,sequence:plan.sequence,replayed:false
 };
 session.receipts[eventId]={fingerprint:plan.fingerprint,activate,effectNegated,result};
 assertUnchanged(beforeInventory,beforeHands,session.duel);assertSession(session);
 return structuredClone(result);
}
