import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {assertDuelRandom,randomIndex} from './duelRandom';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster,CardRef} from './duelEngine';

export const DON_ZALOOG_ID='76922029';
export const DON_ZALOOG_KONAMI_CID=5426;
export type DonZaloogMode='random-discard'|'mill-two';
export type DonZaloogDefinition={id:string;name:string;kind:'monster';effect:'don-zaloog';level?:number};
export type DonZaloogLookup=(id:string)=>DonZaloogDefinition|undefined;
export type DonZaloogNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type DonZaloogTeam=0|1;
export type DonZaloogSeat=0|1|2|3;
type CardInfo={kind?:'monster'|'spell'|'trap';name?:string;englishName?:string;fusion?:unknown};
type MonsterOnField={team:DonZaloogTeam;monster:Monster};

const definitions:Readonly<Record<string,DonZaloogDefinition>>={
 [DON_ZALOOG_ID]:{id:DON_ZALOOG_ID,name:'Don Zaloog',kind:'monster',effect:'don-zaloog',level:4}
};
export function defaultDonZaloogLookup(id:string):DonZaloogDefinition|undefined{return definitions[id];}
function assertId(value:string,label:string):void{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function physicalSeat(uid:string):DonZaloogSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as DonZaloogSeat;
}
function findMonster(duel:TagDuel,uid:string):MonsterOnField|undefined{
 let found:MonsterOnField|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(value=>value.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado no campo.');found={team,monster};}
 }
 return found;
}
function effectOf(id:string,lookup:DonZaloogLookup):string|undefined{return lookup(id)?.effect;}
function assertDamageEvent(duel:TagDuel,event:DonZaloogBattleDamageEvent):{team:DonZaloogTeam;opponentTeam:DonZaloogTeam;attacker:MonsterOnField}{
 assertId(event.eventId,'Evento');assertId(event.attackerUid,'Atacante');
 if(event.defenderUid!==undefined)assertId(event.defenderUid,'Defensor');
 if(event.damageKind!=='battle'||!Number.isSafeInteger(event.amount)||event.amount<=0||
  (event.damageToTeam!==0&&event.damageToTeam!==1))throw new Error('Somente dano de batalha positivo pode disparar Don Zaloog.');
 const attacker=findMonster(duel,event.attackerUid);
 if(!attacker||attacker.team===event.damageToTeam||attacker.team!==(1-event.damageToTeam)||
  !attacker.monster.faceUp||attacker.monster.position!=='atk')throw new Error('Evento não representa dano de batalha válido.');
 if(event.defenderUid){
  const defender=findMonster(duel,event.defenderUid);
  if(!defender||defender.team!==event.damageToTeam)throw new Error('Defensor não pertence à equipe que recebeu o dano.');
 }
 const team=attacker.team;
 if(event.turn!==duel.core.turn||duel.core.phase!=='battle'||event.activeSeat!==duel.cursor||
  event.activeSeat%2!==team||duel.active[team]!==event.activeSeat||duel.core.current!==team){
  throw new Error('Evento fora do assento/turno ativo da Battle Phase.');
 }
 return {team,opponentTeam:(1-team) as DonZaloogTeam,attacker};
}
function handSnapshot(duel:TagDuel):Record<string,string[]>{
 const result:Record<string,string[]>={};
 for(let seat=0;seat<4;seat++){
  const team=(seat%2) as DonZaloogTeam;
  const hand=duel.active[team]===seat?duel.core.players[team].hand:duel.reserves[String(seat)].hand;
  result[String(seat)]=hand.map(card=>card.uid);
 }
 return result;
}
function deckSnapshot(duel:TagDuel):Record<string,string[]>{
 const result:Record<string,string[]>={};
 for(let seat=0;seat<4;seat++){
  const team=(seat%2) as DonZaloogTeam;
  const deck=duel.active[team]===seat?duel.core.players[team].deck:duel.reserves[String(seat)].deck;
  result[String(seat)]=deck.map(card=>card.uid);
 }
 return result;
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(value=>value.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado.');
  result.set(card.uid,card.id);
 }
 return result;
}
function assertInventoryUnchanged(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id))throw new Error('A adaptação alterou ou concedeu inventário.');
}
function assertPrivateChanges(
 beforeHands:Record<string,string[]>,beforeDecks:Record<string,string[]>,duel:TagDuel,
 plan:DonZaloogPlan,result:DonZaloogResult
):void{
 const afterHands=handSnapshot(duel),afterDecks=deckSnapshot(duel);
 for(let seat=0;seat<4;seat++){
  let expectedHand=[...beforeHands[String(seat)]],expectedDeck=[...beforeDecks[String(seat)]];
  if(result.status==='random-discarded'&&seat===plan.opponentSeat)
   expectedHand=expectedHand.filter(uid=>uid!==result.discardedUid);
  if(result.status==='milled'&&seat===plan.opponentSeat)
   expectedDeck=expectedDeck.slice(result.milledUids?.length??0);
  if(JSON.stringify(afterHands[String(seat)])!==JSON.stringify(expectedHand))throw new Error('A resolução alterou uma mão privada não autorizada.');
  if(JSON.stringify(afterDecks[String(seat)])!==JSON.stringify(expectedDeck))throw new Error('A resolução alterou um Deck físico não autorizado.');
 }
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('Don Zaloog exige TagDuel clássico.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Perfil clássico do proprietário divergente.');
 }
 const extraUids=new Set<string>();
 for(const player of duel.core.players){
  if(player.monsters.length>3||player.backrow.length>3)throw new Error('Limite de zonas 3+3 excedido.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const ref of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const seat=physicalSeat(ref.uid),info=getDuelCard(ref.id) as CardInfo|undefined;
  if(!info)throw new Error('Carta fora do catálogo habilitado: '+ref.id);
  if(extraUids.has(ref.uid)||info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<20||main[seat]>30)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>5)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // The Field Zone is separate; the hand limit is checked at End Phase, not during Battle Phase.
}
function assertSession(session:DonZaloogSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !session.pending||!session.receipts)throw new Error('Sessão Don Zaloog inválida.');
 assertRules(session.duel);
 assertDuelRandom(session.duel.core.random);
}

export type DonZaloogBattleDamageEvent={
 eventId:string;turn:number;activeSeat:DonZaloogSeat;attackerUid:string;defenderUid?:string;
 damageToTeam:DonZaloogTeam;damageKind:'battle'|'effect';amount:number
};
export type DonZaloogPlan={
 eventId:string;sourceUid:string;team:DonZaloogTeam;opponentTeam:DonZaloogTeam;
 activeSeat:DonZaloogSeat;opponentSeat:DonZaloogSeat;turn:number;mode:DonZaloogMode;
 sourceBinding:TargetBinding;fingerprint:string
};
export type DonZaloogResult={
 eventId:string;sourceUid:string;mode:DonZaloogMode;
 status:'random-discarded'|'milled'|'no-op-empty-hand'|'no-op-empty-deck'|'effect-negated'|
 'active-seat-changed'|'opponent-seat-changed'|'duplicate';
 opponentSeat:DonZaloogSeat;discardedUid?:string;discardedCardId?:string;
 milledUids?:string[];milledCardIds?:string[];
 randomCounterBefore:number;randomCounterAfter:number;replayed:boolean;originalStatus?:DonZaloogResult['status']
};
export type DonZaloogSession={
 duel:TagDuel;lookup:DonZaloogLookup;isNegated:DonZaloogNegationCheck;
 pending:Record<string,DonZaloogPlan>;receipts:Record<string,{fingerprint:string;result:DonZaloogResult}>
};
export function createDonZaloogSession(
 input:TagDuel,lookup:DonZaloogLookup=defaultDonZaloogLookup,
 isNegated:DonZaloogNegationCheck=monsterEffectsNegated
):DonZaloogSession{
 assertRules(input);assertDuelRandom(input.core.random);
 const session:DonZaloogSession={duel:structuredClone(input),lookup,isNegated,pending:{},receipts:{}};
 assertSession(session);return session;
}
export function prepareDonZaloogEffect(
 session:DonZaloogSession,event:DonZaloogBattleDamageEvent,sourceUid:string,mode:DonZaloogMode
):DonZaloogPlan{
 assertSession(session);
 const {team,opponentTeam,attacker}=assertDamageEvent(session.duel,event);
 assertId(sourceUid,'Don Zaloog');
 if(mode!=='random-discard'&&mode!=='mill-two')throw new Error('Modo Don Zaloog inválido.');
 if(sourceUid!==event.attackerUid||attacker.monster.uid!==sourceUid||
  effectOf(attacker.monster.id,session.lookup)!=='don-zaloog'||session.isNegated(session.duel.core,sourceUid)){
  throw new Error('Don Zaloog não causou dano de batalha com o efeito ativo.');
 }
 if(Object.hasOwn(session.pending,event.eventId)||Object.hasOwn(session.receipts,event.eventId))
  throw new Error('Evento Don Zaloog duplicado.');
 const sourceBinding=bindTarget(session.duel.core,sourceUid);
 if(!sourceBinding)throw new Error('Vínculo físico de Don Zaloog ausente.');
 const opponentSeat=session.duel.active[opponentTeam] as DonZaloogSeat;
 const payload={eventId:event.eventId,sourceUid,team,opponentTeam,activeSeat:event.activeSeat,
  opponentSeat,turn:event.turn,mode,sourceBinding};
 const plan:DonZaloogPlan={eventId:event.eventId,sourceUid,team,opponentTeam,activeSeat:event.activeSeat,
  opponentSeat,turn:event.turn,mode,sourceBinding,fingerprint:fingerprint(payload)};
 session.pending[event.eventId]=plan;
 assertSession(session);return structuredClone(plan);
}

/** Randomness comes only from the server-private, persisted DuelRandom stream; the seed is never returned. */
export function resolveDonZaloogEffect(
 session:DonZaloogSession,eventId:string,effectNegated=false
):DonZaloogResult{
 assertSession(session);assertId(eventId,'Evento');
 const cached=session.receipts[eventId];
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pending[eventId];
 if(!plan)throw new Error('Don Zaloog não foi preparado.');
 const before=inventorySnapshot(session.duel),beforeHands=handSnapshot(session.duel),beforeDecks=deckSnapshot(session.duel);
 const randomCounterBefore=session.duel.core.random!.counter;
 let status:DonZaloogResult['status']='random-discarded';
 let discardedUid:string|undefined,discardedCardId:string|undefined,milledUids:string[]|undefined,milledCardIds:string[]|undefined;
 if(effectNegated)status='effect-negated';
 else if(session.duel.core.turn!==plan.turn||session.duel.core.phase!=='battle'||session.duel.cursor!==plan.activeSeat||
  session.duel.active[plan.team]!==plan.activeSeat||session.duel.core.current!==plan.team)status='active-seat-changed';
 else if(session.duel.active[plan.opponentTeam]!==plan.opponentSeat)status='opponent-seat-changed';
 else if(plan.mode==='random-discard'){
  const hand=session.duel.core.players[plan.opponentTeam].hand;
  if(hand.some(card=>physicalSeat(card.uid)!==plan.opponentSeat))throw new Error('A mão consultada não pertence ao assento adversário ativo.');
  if(!hand.length)status='no-op-empty-hand';
  else{
   const random=session.duel.core.random;
   assertDuelRandom(random);
   const index=randomIndex(random,hand.length);
   const [card]=hand.splice(index,1);
   session.duel.core.players[plan.opponentTeam].grave.push(card);
   discardedUid=card.uid;discardedCardId=card.id;
   synchronizeCardLifetimes(session.duel.core);
   status='random-discarded';
  }
 }else{
  const deck=session.duel.core.players[plan.opponentTeam].deck;
  if(deck.some(card=>physicalSeat(card.uid)!==plan.opponentSeat))throw new Error('O Deck consultado não pertence ao assento adversário ativo.');
  const moved=deck.splice(0,Math.min(2,deck.length));
  if(!moved.length)status='no-op-empty-deck';
  else{
   session.duel.core.players[plan.opponentTeam].grave.push(...moved);
   milledUids=moved.map(card=>card.uid);milledCardIds=moved.map(card=>card.id);
   synchronizeCardLifetimes(session.duel.core);
   status='milled';
  }
 }
 delete session.pending[eventId];
 const randomCounterAfter=session.duel.core.random!.counter;
 const result:DonZaloogResult={eventId,sourceUid:plan.sourceUid,mode:plan.mode,status,opponentSeat:plan.opponentSeat,
  ...(discardedUid?{discardedUid,discardedCardId}:{}),...(milledUids?{milledUids,milledCardIds}:{}),
  randomCounterBefore,randomCounterAfter,replayed:false};
 session.receipts[eventId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(before,session.duel);
 assertPrivateChanges(beforeHands,beforeDecks,session.duel,plan,result);
 return structuredClone(result);
}
