import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {engineCard} from './effectRegistry';
import {bindTarget,targetBindingValid,type TargetBinding} from './cardLifetime';
import {canAffectMonster,monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {assertDuelRandom,randomIndex,type DuelRandom} from './duelRandom';
import type {Monster} from './duelEngine';

export const SASUKE_SAMURAI_4_ID='64538655';
export const ROULETTE_BARREL_ID='46303688';
export type RandomBattleTeam=0|1;
export type RandomBattleSeat=0|1|2|3;
export type RandomBattleLookup=(id:string)=>{kind:'monster';effect:'sasuke-samurai-4'|'roulette-barrel'}|undefined;
export type RandomBattleNegationCheck=(duel:TagDuel['core'],uid:string)=>boolean;
export type CoinCall='heads'|'tails';
export type SasukeBattleEvent={
 eventId:string;sequence:number;turn:number;actorSeat:RandomBattleSeat;
 sourceUid:string;opponentUid:string;call:CoinCall;
};
export type SasukeBattlePlan={
 eventId:string;turn:number;actorSeat:RandomBattleSeat;sourceUid:string;sourceTeam:RandomBattleTeam;
 opponentUid:string;opponentTeam:RandomBattleTeam;call:CoinCall;
 sourceBinding:TargetBinding;opponentBinding:TargetBinding;fingerprint:string;
};
export type SasukeBattleResult={
 eventId:string;sourceUid:string;opponentUid:string;call:CoinCall;coin:CoinCall|null;
 correct:boolean;destroyTargetUid:string|null;negated:boolean;replayed:boolean;
};
export type RouletteActivation={
 eventId:string;sequence:number;turn:number;actorSeat:RandomBattleSeat;sourceUid:string;
};
export type RouletteRollPlan={
 eventId:string;turn:number;actorSeat:RandomBattleSeat;sourceUid:string;sourceBinding:TargetBinding;
 dice:[number,number];targetOptionsByResult:Record<string,string[]>;targetBindings:Record<string,TargetBinding>;
 fingerprint:string;
};
export type RouletteChoice={
 eventId:string;sequence:number;turn:number;actorSeat:RandomBattleSeat;sourceUid:string;
 chosenResult:number;targetUid?:string|null;
};
export type RouletteResult={
 eventId:string;sourceUid:string;dice:[number,number]|null;chosenResult:number|null;
 destroyTargetUid:string|null;negated:boolean;replayed:boolean;
};
type RoulettePending={activation:RouletteActivation;sourceBinding:TargetBinding;sourceTeam:RandomBattleTeam;usedKey:string};
type Receipt<T>={fingerprint:string;result:T};
export type RandomBattleSession={
 duel:TagDuel;lookup:RandomBattleLookup;isNegated:RandomBattleNegationCheck;lastSequence:number;
 seen:Record<string,string>;sasukePending:Record<string,SasukeBattlePlan>;
 sasukeReceipts:Record<string,Receipt<SasukeBattleResult>>;
 roulettePending:Record<string,RoulettePending>;rouletteRolls:Record<string,RouletteRollPlan>;
 rouletteReceipts:Record<string,Receipt<RouletteResult>>;usedTurn:Record<string,number>;
};

const defaultLookup:RandomBattleLookup=id=>{
 if(id===SASUKE_SAMURAI_4_ID)return {kind:'monster',effect:'sasuke-samurai-4'};
 if(id===ROULETTE_BARREL_ID)return {kind:'monster',effect:'roulette-barrel'};
 return undefined;
};
const validTeam=(value:unknown):value is RandomBattleTeam=>value===0||value===1;
const validEventId=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0&&value.length<=128&&/^[-a-zA-Z0-9:_]+$/.test(value);
const fingerprint=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function physicalSeat(uid:string):RandomBattleSeat|null{
 const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as RandomBattleSeat:null;
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  if(result.has(card.uid)||physicalSeat(card.uid)===null)throw new Error('Identidade física duplicada ou inválida: '+card.uid);
  result.set(card.uid,card.id);
 }
 return result;
}
function handSnapshot(duel:TagDuel):string[]{
 const result:string[]=[];
 for(const player of duel.core.players)for(const card of player.hand)result.push(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.hand)result.push(card.uid);
 return result.sort();
}
function assertConserved(before:Map<string,string>,hands:string[],duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O adapter alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O adapter alterou a identidade física: '+uid);
 if(JSON.stringify(handSnapshot(duel))!==JSON.stringify(hands))throw new Error('O adapter alterou uma mão privada.');
}
function assertRandomBattleRules(duel:TagDuel):void{
 if(duel.mode!=='tag-classic')throw new Error('O adapter exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5 são obrigatórios.');
 }
 const extraUids=new Set<string>(),extra=[0,0,0,0],main=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Mais de três Monster Zones na equipe.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones na equipe.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const [uid,id] of inventorySnapshot(duel)){
  const seat=physicalSeat(uid);if(seat===null)throw new Error('Carta sem proprietário físico.');
  if(extraUids.has(uid)||!!engineCard(id)?.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Field Zone remains independent from the three Spell/Trap Zones.
}
function randomStream(duel:TagDuel):DuelRandom{
 const random=duel.core.random;
 assertDuelRandom(random);
 return random;
}
function assertSession(session:RandomBattleSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||!session.seen||!session.sasukePending||
  !session.sasukeReceipts||!session.roulettePending||!session.rouletteRolls||!session.rouletteReceipts||!session.usedTurn){
  throw new Error('Sessão de efeitos aleatórios inválida.');
 }
 assertRandomBattleRules(session.duel);
 assertDuelRandom(session.duel.core.random);
}
function findMonster(duel:TagDuel,team:RandomBattleTeam,uid:string):Monster|undefined{
 return duel.core.players[team].monsters.find(monster=>monster.uid===uid);
}
function findOnField(duel:TagDuel,uid:string):{monster:Monster;team:RandomBattleTeam}|undefined{
 for(const team of [0,1] as const){const monster=findMonster(duel,team,uid);if(monster)return {monster,team};}
 return undefined;
}
function validateSequence(session:RandomBattleSession,event:{eventId:string;sequence:number;turn:number}):void{
 if(!validEventId(event.eventId)||!Number.isSafeInteger(event.sequence)||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn){
  throw new Error('Evento de efeito aleatório inválido ou fora de sequência.');
 }
}
function validateReplay<T>(session:RandomBattleSession,key:string,payload:unknown,pending:T|undefined):T|undefined{
 const fp=fingerprint(payload),seen=session.seen[key];
 if(!seen)return undefined;
 if(seen!==fp)throw new Error('ID de evento reutilizado com payload diferente.');
 return pending?structuredClone(pending):undefined;
}
function remember(session:RandomBattleSession,key:string,payload:unknown):string{
 const fp=fingerprint(payload);session.seen[key]=fp;return fp;
}
function sourceTeamForSeat(duel:TagDuel,seat:RandomBattleSeat):RandomBattleTeam{
 const team=(seat%2) as RandomBattleTeam;
 if(duel.active[team]!==seat)throw new Error('Somente o representante ativo do proprietário da carta pode agir.');
 return team;
}

export function createRandomBattleSession(input:TagDuel,lookup:RandomBattleLookup=defaultLookup,
 isNegated:RandomBattleNegationCheck=monsterEffectsNegated):RandomBattleSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consultas de efeito aleatório inválidas.');
 assertRandomBattleRules(input);
 const duel=structuredClone(input);
 // structuredClone separates these convenience references from core.teamRotation;
 // restore the canonical aliases before any 2v2 ownership/seat check.
 const rotation=duel.core.teamRotation;
 if(!rotation)throw new Error('Rotação física 2v2 ausente.');
 duel.active=rotation.active;duel.cursor=rotation.cursor;duel.reserves=rotation.reserves;
 assertDuelRandom(duel.core.random);
 const session:RandomBattleSession={duel,lookup,isNegated,lastSequence:0,seen:Object.create(null),
  sasukePending:Object.create(null),sasukeReceipts:Object.create(null),roulettePending:Object.create(null),
  rouletteRolls:Object.create(null),rouletteReceipts:Object.create(null),usedTurn:Object.create(null)};
 assertSession(session);return session;
}

/** Sasuke's controller calls heads/tails before the damage calculation window resolves. */
export function prepareSasukeBattle(session:RandomBattleSession,event:SasukeBattleEvent):SasukeBattlePlan{
 assertSession(session);
 const key=event.eventId+':sasuke:prepare',existing=validateReplay(session,key,event,session.sasukePending[event.eventId]);
 if(existing)return existing;
 validateSequence(session,event);
 if(event.call!=='heads'&&event.call!=='tails')throw new Error('Declare cara ou coroa antes do sorteio.');
 const duel=session.duel,core=duel.core,pending=core.pending;
 if(core.phase!=='response'||pending.kind!=='attack'||pending.stage!=='damage'||!core.damageStep||core.resume!=='battle'){
  throw new Error('Sasuke Samurai #4 só pode agir antes do cálculo de dano.');
 }
 const source=findOnField(duel,event.sourceUid),opponent=findOnField(duel,event.opponentUid);
 if(!source||!opponent||source.team===opponent.team||
  !([pending.card,pending.target].includes(event.sourceUid))||
  !([pending.card,pending.target].includes(event.opponentUid))||pending.card===pending.target){
  throw new Error('Os participantes do combate não correspondem ao evento Sasuke.');
 }
 const sourceTeam=source.team,opponentTeam=opponent.team,seat=event.actorSeat;
 const sourceOwner=physicalSeat(source.monster.uid),opponentOwner=physicalSeat(opponent.monster.uid);
 if(sourceTeam!==sourceTeamForSeat(duel,seat)||sourceOwner===null||opponentOwner===null||
  sourceOwner%2!==sourceTeam||opponentOwner%2!==opponentTeam){
  throw new Error('Proprietário físico/equipe do Sasuke ou do oponente inválido.');
 }
 const definition=session.lookup(source.monster.id);
 if(!source.monster.faceUp||!opponent.monster.faceUp||definition?.kind!=='monster'||definition.effect!=='sasuke-samurai-4'||
  session.isNegated(core,source.monster.uid))throw new Error('Sasuke Samurai #4 não está ativo.');
 const sourceBinding=bindTarget(core,source.monster.uid),opponentBinding=bindTarget(core,opponent.monster.uid);
 if(!sourceBinding||!opponentBinding)throw new Error('Identidade de zona do combate ausente.');
 const plan:SasukeBattlePlan={eventId:event.eventId,turn:event.turn,actorSeat:seat,sourceUid:source.monster.uid,
  sourceTeam,opponentUid:opponent.monster.uid,opponentTeam,call:event.call,sourceBinding,opponentBinding,
  fingerprint:fingerprint(event)};
 session.lastSequence=event.sequence;remember(session,key,event);session.sasukePending[event.eventId]=structuredClone(plan);
 assertSession(session);return structuredClone(plan);
}

/** An activation negated by the chain is cancelled without consuming the private random stream. */
export function cancelSasukeBattleActivation(session:RandomBattleSession,event:{eventId:string;sequence:number;turn:number;actorSeat:RandomBattleSeat;sourceUid:string;opponentUid:string;call:CoinCall}):{eventId:string;cancelled:true}{
 assertSession(session);
 const plan=session.sasukePending[event.eventId];if(!plan)throw new Error('Ativação Sasuke não aguarda cancelamento.');
 validateSequence(session,event);
 if(event.turn!==plan.turn||event.actorSeat!==plan.actorSeat||event.sourceUid!==plan.sourceUid||
  event.opponentUid!==plan.opponentUid||event.call!==plan.call)throw new Error('Cancelamento Sasuke diverge da ativação.');
 delete session.sasukePending[event.eventId];session.lastSequence=event.sequence;return {eventId:event.eventId,cancelled:true};
}
/** The HMAC stream is consumed only when the activated effect resolves; no seed leaves the server. */
export function resolveSasukeBattle(session:RandomBattleSession,event:{eventId:string;sequence:number;turn:number;actorSeat:RandomBattleSeat;sourceUid:string;opponentUid:string;call:CoinCall}):SasukeBattleResult{
 assertSession(session);
 const cached=session.sasukeReceipts[event.eventId],key=event.eventId+':sasuke:resolve';
 if(cached){if(cached.fingerprint!==fingerprint(event))throw new Error('Resolução Sasuke repetida com payload diferente.');return {...structuredClone(cached.result),replayed:true};}
 const plan=session.sasukePending[event.eventId];if(!plan)throw new Error('Efeito Sasuke não aguarda resolução.');
 validateSequence(session,event);
 if(event.actorSeat!==plan.actorSeat||event.turn!==plan.turn||event.sourceUid!==plan.sourceUid||
  event.opponentUid!==plan.opponentUid||event.call!==plan.call)throw new Error('A declaração de Sasuke mudou antes da resolução.');
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 let coin:CoinCall|null=null,correct=false,destroyTargetUid:string|null=null,negated=false;
 if(session.isNegated(session.duel.core,plan.sourceUid))negated=true;
 else{
  coin=randomIndex(randomStream(session.duel),2)===0?'heads':'tails';
  correct=coin===plan.call;
  if(correct&&targetBindingValid(session.duel.core,plan.opponentBinding)&&canAffectMonster(session.duel.core,plan.opponentUid,'monster'))destroyTargetUid=plan.opponentUid;
 }
 const result:SasukeBattleResult={eventId:event.eventId,sourceUid:plan.sourceUid,opponentUid:plan.opponentUid,
  call:plan.call,coin,correct,destroyTargetUid,negated,replayed:false};
 session.lastSequence=event.sequence;delete session.sasukePending[event.eventId];
 session.sasukeReceipts[event.eventId]={fingerprint:fingerprint(event),result:structuredClone(result)};
 assertConserved(before,hands,session.duel);assertSession(session);return structuredClone(result);
}

/** Activation is per physical copy/zone epoch. The source need not remain after activation. */
export function prepareRouletteBarrel(session:RandomBattleSession,event:RouletteActivation):void{
 assertSession(session);
 const key=event.eventId+':roulette:prepare',existing=validateReplay(session,key,event,session.roulettePending[event.eventId]);
 if(existing)return;
 validateSequence(session,event);
 const duel=session.duel,source=findOnField(duel,event.sourceUid);
 const sourceOwner=source?physicalSeat(source.monster.uid):null;
 if(!source||sourceOwner===null||sourceTeamForSeat(duel,event.actorSeat)!==source.team||sourceOwner%2!==source.team||
  duel.core.phase!=='main'||duel.core.current!==source.team||duel.core.priority!==source.team||
  duel.core.chain.length||duel.core.choice||duel.core.turnEnding||duel.core.damageStep){
  throw new Error('Roulette Barrel só pode ser ativado na Main Phase aberta do representante ativo.');
 }
 const definition=session.lookup(source.monster.id);
 if(!source.monster.faceUp||definition?.kind!=='monster'||definition.effect!=='roulette-barrel'||
  session.isNegated(duel.core,source.monster.uid))throw new Error('Roulette Barrel não está ativo.');
 const sourceBinding=bindTarget(duel.core,source.monster.uid);if(!sourceBinding)throw new Error('Identidade de zona da Roulette Barrel ausente.');
 const usedKey=source.monster.uid+':'+sourceBinding.epoch;
 if(session.usedTurn[usedKey]===event.turn)throw new Error('Roulette Barrel já foi usada neste turno por esta instância.');
 const pending:RoulettePending={activation:structuredClone(event),sourceBinding,sourceTeam:source.team,usedKey};
 session.usedTurn[usedKey]=event.turn;session.lastSequence=event.sequence;remember(session,key,event);
 session.roulettePending[event.eventId]=pending;assertSession(session);
}

/** A negated activation releases the soft once-per-turn use; effect negation does not. */
export function cancelRouletteActivation(session:RandomBattleSession,event:{eventId:string;sequence:number;turn:number;actorSeat:RandomBattleSeat;sourceUid:string}):{eventId:string;cancelled:true}{
 assertSession(session);
 const pending=session.roulettePending[event.eventId];if(!pending)throw new Error('Ativação Roulette não aguarda cancelamento.');
 validateSequence(session,event);
 if(event.turn!==pending.activation.turn||event.actorSeat!==pending.activation.actorSeat||event.sourceUid!==pending.activation.sourceUid){
  throw new Error('Cancelamento Roulette diverge da ativação.');
 }
 delete session.roulettePending[event.eventId];
 if(session.usedTurn[pending.usedKey]===event.turn)delete session.usedTurn[pending.usedKey];
 session.lastSequence=event.sequence;return {eventId:event.eventId,cancelled:true};
}
/** Rolls two persisted six-sided dice after the effect survives negation. */
export function resolveRouletteBarrel(session:RandomBattleSession,event:{eventId:string;sequence:number;turn:number;actorSeat:RandomBattleSeat;sourceUid:string}):RouletteRollPlan|RouletteResult{
 assertSession(session);
 const cached=session.rouletteReceipts[event.eventId];
 if(cached){if(cached.fingerprint!==fingerprint(event))throw new Error('Resolução Roulette repetida com payload diferente.');return {...structuredClone(cached.result),replayed:true};}
 const existing=session.rouletteRolls[event.eventId];
 if(existing){if(existing.fingerprint!==fingerprint({...event,stage:'roll'}))throw new Error('Rolagem Roulette repetida com payload diferente.');return structuredClone(existing);}
 const pending=session.roulettePending[event.eventId];if(!pending)throw new Error('Roulette Barrel não aguarda resolução.');
 validateSequence(session,event);
 if(event.turn!==pending.activation.turn||event.actorSeat!==pending.activation.actorSeat||event.sourceUid!==pending.activation.sourceUid){
  throw new Error('Ativação Roulette mudou antes da resolução.');
 }
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 if(session.isNegated(session.duel.core,pending.activation.sourceUid)){
  const result:RouletteResult={eventId:event.eventId,sourceUid:event.sourceUid,dice:null,chosenResult:null,destroyTargetUid:null,negated:true,replayed:false};
  session.lastSequence=event.sequence;delete session.roulettePending[event.eventId];
  session.rouletteReceipts[event.eventId]={fingerprint:fingerprint(event),result:structuredClone(result)};
  assertConserved(before,hands,session.duel);assertSession(session);return structuredClone(result);
 }
 const random=randomStream(session.duel),dice:[number,number]=[randomIndex(random,6)+1,randomIndex(random,6)+1];
 const targetOptionsByResult:Record<string,string[]>={},targetBindings:Record<string,TargetBinding>={};
 for(const result of new Set(dice)){
  const options=session.duel.core.players.flatMap(player=>player.monsters.filter(monster=>{
   const info=engineCard(monster.id);return monster.faceUp&&info?.level===result&&canAffectMonster(session.duel.core,monster.uid,'monster');
  }).map(monster=>monster.uid));
  targetOptionsByResult[String(result)]=options;
  for(const uid of options){const binding=bindTarget(session.duel.core,uid);if(binding)targetBindings[uid]=binding;}
 }
 const plan:RouletteRollPlan={eventId:event.eventId,turn:event.turn,actorSeat:event.actorSeat,sourceUid:event.sourceUid,
  sourceBinding:pending.sourceBinding,dice,targetOptionsByResult,targetBindings,fingerprint:fingerprint({...event,stage:'roll'})};
 session.lastSequence=event.sequence;session.rouletteRolls[event.eventId]=structuredClone(plan);
 assertConserved(before,hands,session.duel);assertSession(session);return structuredClone(plan);
}

/** The selected die result is not a target; the chosen monster is bound separately and never retargeted. */
export function chooseRouletteBarrelTarget(session:RandomBattleSession,event:RouletteChoice):RouletteResult{
 assertSession(session);
 const cached=session.rouletteReceipts[event.eventId];
 if(cached){if(cached.fingerprint!==fingerprint(event))throw new Error('Escolha Roulette repetida com payload diferente.');return {...structuredClone(cached.result),replayed:true};}
 const plan=session.rouletteRolls[event.eventId];if(!plan)throw new Error('Roulette Barrel ainda não apresentou os resultados dos dados.');
 validateSequence(session,event);
 if(event.turn!==plan.turn||event.actorSeat!==plan.actorSeat||event.sourceUid!==plan.sourceUid||
  !plan.dice.includes(event.chosenResult))throw new Error('Resultado de dado Roulette inválido.');
 const options=plan.targetOptionsByResult[String(event.chosenResult)]??[];
 const legalNow=options.filter(uid=>{
  const target=findOnField(session.duel,uid),binding=plan.targetBindings[uid];
  return !!target&&target.monster.faceUp&&engineCard(target.monster.id)?.level===event.chosenResult&&
   canAffectMonster(session.duel.core,uid,'monster')&&!!binding&&targetBindingValid(session.duel.core,binding);
 });
 let destroyTargetUid:string|null=null;
 if(event.targetUid){
  if(!options.includes(event.targetUid))throw new Error('Alvo Roulette não corresponde ao resultado escolhido.');
  if(!legalNow.includes(event.targetUid))throw new Error('Alvo Roulette deixou o campo ou mudou de identidade.');
  destroyTargetUid=event.targetUid;
 }else if(legalNow.length)throw new Error('Escolha um monstro face-up do Level indicado pelo dado.');
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 const result:RouletteResult={eventId:event.eventId,sourceUid:event.sourceUid,dice:[...plan.dice],chosenResult:event.chosenResult,
  destroyTargetUid,negated:false,replayed:false};
 session.lastSequence=event.sequence;delete session.roulettePending[event.eventId];delete session.rouletteRolls[event.eventId];
 session.rouletteReceipts[event.eventId]={fingerprint:fingerprint(event),result:structuredClone(result)};
 assertConserved(before,hands,session.duel);assertSession(session);return structuredClone(result);
}
