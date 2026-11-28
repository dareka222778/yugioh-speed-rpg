import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {randomIndex,assertDuelRandom} from './duelRandom';
import {atk,def} from './duelEngineCurrent';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelPlayer,DuelState,Monster,CardRef} from './duelEngine';

export const SPEAR_DRAGON_ID='88369727';
export const SPEAR_DRAGON_KONAMI_CID=5334;
export const DARK_DRICERATOPS_ID='65240384';
export const DARK_DRICERATOPS_KONAMI_CID=5887;
export const MEFIST_ID='46820049';
export const MEFIST_KONAMI_CID=5771;
export const ENRAGED_BATTLE_OX_ID='90846359';
export const ENRAGED_BATTLE_OX_KONAMI_CID=5884;

export type PiercingEffectKind='spear-dragon'|'dark-driceratops'|'mefist'|'enraged-battle-ox'|'none';
export type PiercingRace='Beast'|'Beast-Warrior'|'Winged Beast'|'Dragon'|'Dinosaur'|'Fiend'|'Warrior'|string;
export type PiercingDefinition={id:string;name:string;kind:'monster';effect:PiercingEffectKind;race:PiercingRace};
export type PiercingLookup=(id:string)=>PiercingDefinition|undefined;
export type PiercingNegationCheck=(duel:DuelState,uid:string)=>boolean;
type PiercingHeld={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type CardInfo={kind?:'monster'|'spell'|'trap';fusion?:unknown};

const definitions:Readonly<Record<string,PiercingDefinition>>={
 [SPEAR_DRAGON_ID]:{id:SPEAR_DRAGON_ID,name:'Spear Dragon',kind:'monster',effect:'spear-dragon',race:'Dragon'},
 [DARK_DRICERATOPS_ID]:{id:DARK_DRICERATOPS_ID,name:'Dark Driceratops',kind:'monster',effect:'dark-driceratops',race:'Dinosaur'},
 [MEFIST_ID]:{id:MEFIST_ID,name:'Mefist the Infernal General',kind:'monster',effect:'mefist',race:'Fiend'},
 [ENRAGED_BATTLE_OX_ID]:{id:ENRAGED_BATTLE_OX_ID,name:'Enraged Battle Ox',kind:'monster',effect:'enraged-battle-ox',race:'Beast-Warrior'}
};
const eligibleOxRaces=new Set(['Beast','Beast-Warrior','Winged Beast']);
const intrinsicPiercing=new Set<PiercingEffectKind>(['spear-dragon','dark-driceratops','mefist']);
export function defaultPiercingLookup(id:string):PiercingDefinition|undefined{return definitions[id];}
function assertId(value:string,label:string):void{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function physicalSeat(uid:string):PiercingSeat{
 const match=/^m([0-3]):/.exec(uid);if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as PiercingSeat;
}
function holder(duel:TagDuel,seat:PiercingSeat):DuelPlayer|PiercingHeld{
 const team=(seat%2) as PiercingTeam;
 if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Reserva física ausente para o assento '+seat+'.');
 return held;
}
function battleWindow(duel:TagDuel):boolean{
 return duel.core.phase==='battle'||((duel.core.phase==='response'||duel.core.phase==='choice')&&duel.core.resume==='battle');
}
function findMonster(duel:TagDuel,uid:string):{team:PiercingTeam;monster:Monster}|undefined{
 for(let team=0;team<2;team++){
  const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster)return {team:team as PiercingTeam,monster};
 }
 return undefined;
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
 for(let seat=0;seat<4;seat++)result[String(seat)]=holder(duel,seat as PiercingSeat).hand.map(card=>card.uid);
 return result;
}
function deckSnapshot(duel:TagDuel):Record<string,string[]>{
 const result:Record<string,string[]>={};
 for(let seat=0;seat<4;seat++)result[String(seat)]=holder(duel,seat as PiercingSeat).deck.map(card=>card.uid);
 return result;
}
function assertPrivateChanges(
 beforeHands:Record<string,string[]>,beforeDecks:Record<string,string[]>,duel:TagDuel,
 plan:PiercingPlan,result:PiercingResult
):void{
 const afterHands=handSnapshot(duel),afterDecks=deckSnapshot(duel);
 for(let seat=0;seat<4;seat++){
  const expected=[...beforeHands[String(seat)]];
  if(result.discardedUid&&seat===plan.opponentSeat){
   const index=expected.indexOf(result.discardedUid);
   if(index<0)throw new Error('Descarte não pertencia à mão física adversária.');
   expected.splice(index,1);
  }
  if(JSON.stringify(afterHands[String(seat)])!==JSON.stringify(expected))
   throw new Error('A resolução alterou uma mão física não autorizada.');
  if(JSON.stringify(afterDecks[String(seat)])!==JSON.stringify(beforeDecks[String(seat)]))
   throw new Error('A resolução alterou um Deck físico.');
 }
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('A família de piercing exige TagDuel clássico.');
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
}
function assertSession(session:PiercingSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||!session.pending||!session.receipts)
  throw new Error('Sessão de piercing inválida.');
 assertRules(session.duel);assertDuelRandom(session.duel.core.random);
}

export type PiercingTeam=0|1;
export type PiercingSeat=0|1|2|3;
export type PiercingDamageResult={
 attackerUid:string;defenderUid:string;turn:number;piercing:boolean;damage:number;
 attackPower:number;defensePower:number;source:'intrinsic'|'enraged-battle-ox'|'none';damagePrevented:boolean
};
export type PiercingBattleEvent={
 eventId:string;turn:number;attackerUid:string;attackerTeam:PiercingTeam;attackerSeat:PiercingSeat;
 damageToOpponent:number;damageStepComplete:true
};
export type PiercingPlan={
 eventId:string;attackerUid:string;definitionId:string;effectKind:'spear-dragon'|'mefist';
 attackerTeam:PiercingTeam;attackerSeat:PiercingSeat;opponentSeat:PiercingSeat;turn:number;
 damageToOpponent:number;sourceBinding:TargetBinding;fingerprint:string
};
export type PiercingResult={
 eventId:string;attackerUid:string;definitionId:string;effectKind:'spear-dragon'|'mefist';
 status:'position-changed'|'random-discarded'|'no-op-empty-hand'|'no-op-source-left-field'|
 'effect-negated'|'stale-window'|'duplicate';
 attackerTeam:PiercingTeam;attackerSeat:PiercingSeat;opponentSeat:PiercingSeat;
 damageToOpponent:number;positionChanged:boolean;discardedUid?:string;discardedCardId?:string;
 randomCounterBefore:number;randomCounterAfter:number;replayed:boolean;originalStatus?:PiercingResult['status']
};
export type PiercingSession={
 duel:TagDuel;lookup:PiercingLookup;isNegated:PiercingNegationCheck;
 pending:Record<string,PiercingPlan>;receipts:Record<string,{fingerprint:string;result:PiercingResult}>
};
export function createPiercingSession(
 input:TagDuel,lookup:PiercingLookup=defaultPiercingLookup,isNegated:PiercingNegationCheck=monsterEffectsNegated
):PiercingSession{
 assertRules(input);assertDuelRandom(input.core.random);
 const session:PiercingSession={duel:structuredClone(input),lookup,isNegated,pending:{},receipts:{}};
 assertSession(session);return session;
}

/** Returns the actual piercing amount; the central combat resolver applies LP once. */
export function calculatePiercingDamage(
 session:PiercingSession,attackerUid:string,defenderUid:string,damagePrevented=false
):PiercingDamageResult{
 assertSession(session);assertId(attackerUid,'Atacante');assertId(defenderUid,'Defensor');
 const attacker=findMonster(session.duel,attackerUid),defender=findMonster(session.duel,defenderUid);
 if(!attacker||!defender||attacker.team===defender.team||attacker.monster.position!=='atk'||
  !attacker.monster.faceUp||defender.monster.position!=='def'){
  return {attackerUid,defenderUid,turn:session.duel.core.turn,piercing:false,damage:0,attackPower:0,defensePower:0,source:'none',damagePrevented};
 }
 const attackerDefinition=session.lookup(attacker.monster.id);
 const intrinsic=!!attackerDefinition&&intrinsicPiercing.has(attackerDefinition.effect)&&
  !session.isNegated(session.duel.core,attackerUid);
 const ox=session.duel.core.players[attacker.team].monsters.find(monster=>monster.faceUp&&
  session.lookup(monster.id)?.effect==='enraged-battle-ox'&&!session.isNegated(session.duel.core,monster.uid));
 const race=attackerDefinition?.race??'';
 const granted=!!ox&&eligibleOxRaces.has(race);
 const piercing=intrinsic||granted;
 if(!piercing)return {attackerUid,defenderUid,turn:session.duel.core.turn,piercing:false,damage:0,attackPower:0,defensePower:0,source:'none',damagePrevented};
 const context:DuelState={...session.duel.core,pending:{kind:'attack',actor:attacker.team,card:attackerUid,target:defenderUid,stage:'calculation'}};
 const attackPower=atk(attacker.monster,context),defensePower=def(defender.monster,context);
 const target=session.duel.core.players[defender.team];
 const protectedByDuel=target.battleProtectedUntil===session.duel.core.turn||
  (target.battleDamageGuard?.turn===session.duel.core.turn&&target.battleDamageGuard.attacker===attackerUid);
 const prevented=damagePrevented||protectedByDuel;
 const damage=prevented?0:Math.max(0,attackPower-defensePower);
 return {attackerUid,defenderUid,turn:session.duel.core.turn,piercing:true,damage,attackPower,defensePower,
  source:intrinsic?'intrinsic':'enraged-battle-ox',damagePrevented:prevented};
}
function assertAfterDamageEvent(duel:TagDuel,event:PiercingBattleEvent,lookup:PiercingLookup,isNegated:PiercingNegationCheck):{team:PiercingTeam;attacker:Monster;definition:PiercingDefinition}{
 assertId(event.eventId,'Evento');assertId(event.attackerUid,'Atacante');
 if((event.attackerTeam!==0&&event.attackerTeam!==1)||
  (event.attackerSeat!==0&&event.attackerSeat!==1&&event.attackerSeat!==2&&event.attackerSeat!==3)||
  event.attackerSeat!==duel.active[event.attackerTeam]||event.attackerSeat%2!==event.attackerTeam||
  event.turn!==duel.core.turn||!Number.isSafeInteger(event.turn)||!battleWindow(duel)||event.damageStepComplete!==true||
  !Number.isSafeInteger(event.damageToOpponent)||event.damageToOpponent<0)
  throw new Error('Evento pós-Damage Step inválido ou fora da equipe ativa.');
 const found=findMonster(duel,event.attackerUid);
 if(!found||found.team!==event.attackerTeam||!found.monster.faceUp||found.monster.position!=='atk')
  throw new Error('Atacante não está face-up em Ataque no momento do evento.');
 const definition=lookup(found.monster.id);
 if(!definition||!['spear-dragon','mefist'].includes(definition.effect)||isNegated(duel.core,event.attackerUid))
  throw new Error('A carta não possui gatilho pós-Damage Step ativo.');
 if(definition.effect==='mefist'&&event.damageToOpponent<=0)
  throw new Error('Mefist só descarta quando causa dano de batalha real ao oponente.');
 return {team:found.team,attacker:found.monster,definition};
}
export function prepareAfterDamageStep(
 session:PiercingSession,event:PiercingBattleEvent
):PiercingPlan{
 assertSession(session);
 const {team,attacker,definition}=assertAfterDamageEvent(session.duel,event,session.lookup,session.isNegated);
 if(Object.hasOwn(session.pending,event.eventId)||Object.hasOwn(session.receipts,event.eventId))
  throw new Error('Evento pós-batalha duplicado.');
 const sourceBinding=bindTarget(session.duel.core,event.attackerUid);
 if(!sourceBinding||sourceBinding.zone!=='monsters')throw new Error('Vínculo físico do atacante ausente.');
 const payload={eventId:event.eventId,attackerUid:event.attackerUid,definitionId:definition.id,effectKind:definition.effect as 'spear-dragon'|'mefist',
  attackerTeam:team,attackerSeat:event.attackerSeat,opponentSeat:session.duel.active[1-team] as PiercingSeat,
  turn:event.turn,damageToOpponent:event.damageToOpponent,sourceBinding};
 const plan:PiercingPlan={...payload,fingerprint:fingerprint(payload)};
 session.pending[event.eventId]=plan;assertSession(session);return structuredClone(plan);
}

/** Resolves only the post-Damage-Step side effects. Battle LP damage is never applied twice here. */
export function resolveAfterDamageStep(session:PiercingSession,eventId:string,effectNegated=false):PiercingResult{
 assertSession(session);assertId(eventId,'Evento');
 const cached=session.receipts[eventId];
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pending[eventId];if(!plan)throw new Error('Evento pós-batalha não preparado.');
 const before=inventorySnapshot(session.duel),beforeHands=handSnapshot(session.duel),beforeDecks=deckSnapshot(session.duel);
 const randomCounterBefore=session.duel.core.random!.counter;
 let status:PiercingResult['status']='position-changed',positionChanged=false,discardedUid:string|undefined,discardedCardId:string|undefined;
 if(effectNegated)status='effect-negated';
 else if(session.duel.core.turn!==plan.turn||!battleWindow(session.duel)||
  session.duel.active[plan.attackerTeam]!==plan.attackerSeat||session.duel.active[1-plan.attackerTeam]!==plan.opponentSeat)
  status='stale-window';
 else if(plan.effectKind==='spear-dragon'){
  const found=findMonster(session.duel,plan.attackerUid);
  if(found&&found.team===plan.attackerTeam){found.monster.position='def';found.monster.changed=session.duel.core.turn;positionChanged=true;status='position-changed';}
  else status='no-op-source-left-field';
 }else{
  const opponent=holder(session.duel,plan.opponentSeat);
  if(!opponent.hand.length)status='no-op-empty-hand';
  else{
   const index=randomIndex(session.duel.core.random!,opponent.hand.length);
   const [discarded]=opponent.hand.splice(index,1);
   session.duel.core.players[1-plan.attackerTeam].grave.push(discarded);
   discardedUid=discarded.uid;discardedCardId=discarded.id;status='random-discarded';
  }
 }
 if(positionChanged||discardedUid)synchronizeCardLifetimes(session.duel.core);
 const result:PiercingResult={eventId,attackerUid:plan.attackerUid,definitionId:plan.definitionId,effectKind:plan.effectKind,
  status,attackerTeam:plan.attackerTeam,attackerSeat:plan.attackerSeat,opponentSeat:plan.opponentSeat,
  damageToOpponent:plan.damageToOpponent,positionChanged,...discardedUid?{discardedUid,discardedCardId}: {},
  randomCounterBefore,randomCounterAfter:session.duel.core.random!.counter,replayed:false};
 delete session.pending[eventId];session.receipts[eventId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(before,session.duel);
 assertPrivateChanges(beforeHands,beforeDecks,session.duel,plan,result);
 return structuredClone(result);
}
