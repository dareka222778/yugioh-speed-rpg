import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {assertDuelRandom,shuffleDuel} from './duelRandom';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelPlayer,DuelState,Monster,CardRef} from './duelEngine';

export const NIMBLE_MOMONGA_ID='22567609';
export const NIMBLE_MOMONGA_KONAMI_CID=4922;
export const GIANT_GERM_ID='95178994';
export const GIANT_GERM_KONAMI_CID=4921;
export type SwarmEffectKind='nimble-momonga'|'giant-germ';
export type SwarmTeam=0|1;
export type SwarmSeat=0|1|2|3;
export type SwarmDefinition={id:string;name:string;kind:'monster';effect:SwarmEffectKind};
export type SwarmLookup=(id:string)=>SwarmDefinition|undefined;
export type SwarmNegationCheck=(duel:DuelState,uid:string)=>boolean;
type SwarmHeld={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type CardInfo={kind?:'monster'|'spell'|'trap';fusion?:unknown};

const definitions:Readonly<Record<string,SwarmDefinition>>={
 [NIMBLE_MOMONGA_ID]:{id:NIMBLE_MOMONGA_ID,name:'Nimble Momonga',kind:'monster',effect:'nimble-momonga'},
 [GIANT_GERM_ID]:{id:GIANT_GERM_ID,name:'Giant Germ',kind:'monster',effect:'giant-germ'}
};
export function defaultSwarmLookup(id:string):SwarmDefinition|undefined{return definitions[id];}
function assertId(value:string,label:string):void{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function physicalSeat(uid:string):SwarmSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as SwarmSeat;
}
function holder(duel:TagDuel,seat:SwarmSeat):DuelPlayer|SwarmHeld{
 const team=(seat%2) as SwarmTeam;
 if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Reserva física ausente para o assento '+seat+'.');
 return held;
}
function battleWindow(duel:TagDuel):boolean{
 return duel.core.phase==='battle'||((duel.core.phase==='response'||duel.core.phase==='choice')&&duel.core.resume==='battle');
}
function sourceInTeamGrave(duel:TagDuel,team:SwarmTeam,uid:string):CardRef|undefined{
 return duel.core.players[team].grave.find(card=>card.uid===uid);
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
 if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id))
  throw new Error('A adaptação alterou ou concedeu inventário.');
}
function handSnapshot(duel:TagDuel):Record<string,string[]>{
 const result:Record<string,string[]>={};
 for(let seat=0;seat<4;seat++)result[String(seat)]=holder(duel,seat as SwarmSeat).hand.map(card=>card.uid);
 return result;
}
function deckSnapshot(duel:TagDuel):Record<string,string[]>{
 const result:Record<string,string[]>={};
 for(let seat=0;seat<4;seat++)result[String(seat)]=holder(duel,seat as SwarmSeat).deck.map(card=>card.uid);
 return result;
}
function assertPrivateChanges(
 beforeHands:Record<string,string[]>,beforeDecks:Record<string,string[]>,duel:TagDuel,
 plan:SwarmPlan,result:SwarmResult
):void{
 const afterHands=handSnapshot(duel),afterDecks=deckSnapshot(duel);
 for(let seat=0;seat<4;seat++){
  if(JSON.stringify(afterHands[String(seat)])!==JSON.stringify(beforeHands[String(seat)]))
   throw new Error('A resolução alterou uma mão física não autorizada.');
  const expected=new Set(beforeDecks[String(seat)]);
  if(seat===plan.activeSeat)for(const uid of result.summonedUids)expected.delete(uid);
  const actual=new Set(afterDecks[String(seat)]);
  if(actual.size!==expected.size||[...expected].some(uid=>!actual.has(uid)))
   throw new Error('A resolução alterou o Deck físico de um assento não autorizado.');
 }
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('A família de recrutadores exige TagDuel clássico.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.handLimit!==6||rules.handCheck!=='end')
  throw new Error('Perfil clássico do proprietário divergente.');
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
 // The Field Zone is independent; hand overflow is resolved only at End Phase.
}
function assertSession(session:SwarmSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||!session.pending||!session.receipts)
  throw new Error('Sessão de recrutador inválida.');
 assertRules(session.duel);
 assertDuelRandom(session.duel.core.random);
}
function assertBattleDestroyedEvent(duel:TagDuel,event:SwarmBattleDestroyedEvent):CardRef{
 assertId(event.eventId,'Evento');assertId(event.sourceUid,'Carta destruída');
 if((event.controllerTeam!==0&&event.controllerTeam!==1)||
  (event.activeSeat!==0&&event.activeSeat!==1&&event.activeSeat!==2&&event.activeSeat!==3)||
  event.destruction!=='battle'||event.destination!=='grave'||
  !Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn||!battleWindow(duel))
  throw new Error('Somente destruição em batalha enviada ao Cemitério na janela de batalha pode disparar o efeito.');
 if(event.activeSeat!==duel.active[event.controllerTeam]||event.activeSeat%2!==event.controllerTeam)
  throw new Error('O Deck consultado deve pertencer ao assento ativo da equipe controladora.');
 const source=sourceInTeamGrave(duel,event.controllerTeam,event.sourceUid);
 if(!source)throw new Error('A carta destruída não está no Cemitério compartilhado da equipe controladora.');
 physicalSeat(source.uid);
 return source;
}
function availableInDeck(duel:TagDuel,team:SwarmTeam,cardId:string):CardRef[]{
 const seat=duel.active[team] as SwarmSeat,deck=holder(duel,seat).deck;
 if(deck.some(card=>physicalSeat(card.uid)!==seat))throw new Error('O Deck consultado mistura proprietários físicos.');
 return deck.filter(card=>card.id===cardId);
}

export type SwarmBattleDestroyedEvent={
 eventId:string;turn:number;controllerTeam:SwarmTeam;activeSeat:SwarmSeat;sourceUid:string;
 destruction:'battle'|'effect';destination:'grave'|'banished'|'hand'|'deck'
};
export type SwarmPlan={
 eventId:string;sourceUid:string;sourceCardId:string;definitionId:string;effectKind:SwarmEffectKind;
 controllerTeam:SwarmTeam;activeSeat:SwarmSeat;turn:number;selectedUids:string[];
 sourceBinding:TargetBinding;fingerprint:string
};
export type SwarmResult={
 eventId:string;sourceUid:string;definitionId:string;effectKind:SwarmEffectKind;
 status:'resolved'|'effect-negated'|'stale-window'|'duplicate';
 controllerTeam:SwarmTeam;activeSeat:SwarmSeat;lifePointTeam:SwarmTeam;lifePointDelta:number;
 summonedUids:string[];summonedCardIds:string[];randomCounterBefore:number;randomCounterAfter:number;
 replayed:boolean;originalStatus?:SwarmResult['status']
};
export type SwarmSession={
 duel:TagDuel;lookup:SwarmLookup;isNegated:SwarmNegationCheck;
 pending:Record<string,SwarmPlan>;receipts:Record<string,{fingerprint:string;result:SwarmResult}>
};
export function createSwarmSession(
 input:TagDuel,lookup:SwarmLookup=defaultSwarmLookup,isNegated:SwarmNegationCheck=monsterEffectsNegated
):SwarmSession{
 assertRules(input);assertDuelRandom(input.core.random);
 const session:SwarmSession={duel:structuredClone(input),lookup,isNegated,pending:{},receipts:{}};
 assertSession(session);return session;
}
export function availableSwarmCopyUids(session:SwarmSession,team:SwarmTeam,cardId:string):string[]{
 assertSession(session);
 if(team!==0&&team!==1)throw new Error('Equipe inválida.');
 assertId(cardId,'Identidade da carta');
 return availableInDeck(session.duel,team,cardId).map(card=>card.uid);
}
export function prepareBattleDestroyedSwarm(
 session:SwarmSession,event:SwarmBattleDestroyedEvent,selectedUids:string[]=[]
):SwarmPlan{
 assertSession(session);
 const source=assertBattleDestroyedEvent(session.duel,event);
 const definition=session.lookup(source.id);
 if(!definition||definition.kind!=='monster'||!['nimble-momonga','giant-germ'].includes(definition.effect)||
  session.isNegated(session.duel.core,event.sourceUid))
  throw new Error('A carta destruída não possui um efeito de recrutamento ativo.');
 if(!Array.isArray(selectedUids)||selectedUids.some(uid=>typeof uid!=='string'))
  throw new Error('Seleção de cópias inválida.');
 const unique=new Set(selectedUids);
 if(unique.size!==selectedUids.length)throw new Error('A seleção contém UIDs duplicados.');
 const activeSeat=session.duel.active[event.controllerTeam] as SwarmSeat;
 const free=Math.max(0,3-session.duel.core.players[event.controllerTeam].monsters.length);
 if(selectedUids.length>free)throw new Error('A seleção excede as zonas de Monstro livres.');
 const available=availableInDeck(session.duel,event.controllerTeam,source.id);
 for(const uid of selectedUids){
  assertId(uid,'UID selecionado');
  if(!available.some(card=>card.uid===uid))throw new Error('A cópia selecionada não pertence ao Deck físico ativo ou não tem o mesmo nome.');
 }
 if(Object.hasOwn(session.pending,event.eventId)||Object.hasOwn(session.receipts,event.eventId))
  throw new Error('Evento de recrutamento duplicado.');
 const sourceBinding=bindTarget(session.duel.core,event.sourceUid);
 if(!sourceBinding||sourceBinding.zone!=='grave')throw new Error('Vínculo físico da carta no Cemitério ausente.');
 const payload={eventId:event.eventId,sourceUid:event.sourceUid,sourceCardId:source.id,definitionId:definition.id,
  effectKind:definition.effect,controllerTeam:event.controllerTeam,activeSeat,turn:event.turn,
  selectedUids:[...selectedUids],sourceBinding};
 const plan:SwarmPlan={...payload,fingerprint:fingerprint(payload)};
 session.pending[event.eventId]=plan;
 assertSession(session);return structuredClone(plan);
}

/** Resolves the mandatory LP change first, then the optional summons selected from the active physical Deck. */
export function resolveBattleDestroyedSwarm(
 session:SwarmSession,eventId:string,effectNegated=false
):SwarmResult{
 assertSession(session);assertId(eventId,'Evento');
 const cached=session.receipts[eventId];
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pending[eventId];
 if(!plan)throw new Error('Efeito de recrutamento não foi preparado.');
 const before=inventorySnapshot(session.duel),beforeHands=handSnapshot(session.duel),beforeDecks=deckSnapshot(session.duel);
 const randomCounterBefore=session.duel.core.random!.counter;
 const lifePointTeam=(plan.effectKind==='nimble-momonga'?plan.controllerTeam:(1-plan.controllerTeam)) as SwarmTeam;
 let lifePointDelta=0,status:SwarmResult['status']='resolved';
 const summonedUids:string[]=[],summonedCardIds:string[]=[];
 if(effectNegated)status='effect-negated';
 else if(session.duel.core.turn!==plan.turn||!battleWindow(session.duel)||
  session.duel.active[plan.controllerTeam]!==plan.activeSeat)status='stale-window';
 else{
  lifePointDelta=plan.effectKind==='nimble-momonga'?1000:-500;
  session.duel.core.players[lifePointTeam].lp+=lifePointDelta;
  const deck=holder(session.duel,plan.activeSeat).deck;
  if(deck.some(card=>physicalSeat(card.uid)!==plan.activeSeat))
   throw new Error('A resolução tentou consultar o Deck físico de outro participante.');
  const field=session.duel.core.players[plan.controllerTeam];
  let free=Math.max(0,3-field.monsters.length);
  for(const uid of plan.selectedUids){
   if(free<=0)break;
   const index=deck.findIndex(card=>card.uid===uid&&card.id===plan.sourceCardId);
   if(index<0)continue;
   const [card]=deck.splice(index,1);
   const faceUp=plan.effectKind==='giant-germ';
   const monster:Monster={...card,position:faceUp?'atk':'def',faceUp,entered:session.duel.core.turn,
    lastSummonedTurn:session.duel.core.turn,changed:session.duel.core.turn,attacked:0,atkBoost:0,defBoost:0,
    owner:plan.controllerTeam};
   field.monsters.push(monster);summonedUids.push(card.uid);summonedCardIds.push(card.id);free--;
  }
  if(summonedUids.length)shuffleDuel(deck,session.duel.core);
  synchronizeCardLifetimes(session.duel.core);
 }
 delete session.pending[eventId];
 const result:SwarmResult={eventId,sourceUid:plan.sourceUid,definitionId:plan.definitionId,effectKind:plan.effectKind,
  status,controllerTeam:plan.controllerTeam,activeSeat:plan.activeSeat,lifePointTeam,
  lifePointDelta,summonedUids,summonedCardIds,randomCounterBefore,
  randomCounterAfter:session.duel.core.random!.counter,replayed:false};
 session.receipts[eventId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(before,session.duel);
 assertPrivateChanges(beforeHands,beforeDecks,session.duel,plan,result);
 return structuredClone(result);
}
