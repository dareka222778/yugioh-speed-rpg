import type {TargetBinding} from './cardLifetime';
import {targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const SASUKE_SAMURAI_ID='16222645';
export const SASUKE_SAMURAI_2_ID='11760174';
type Team=0|1;
type Seat=0|1|2|3;

export type SasukeDamageStepEvent={window:string;turn:number;attackingTeam:Team;attackerUid:string;targetUid:string;attackerBinding:TargetBinding;targetBinding:TargetBinding};
export type SasukeDamageStepOptions={sasukeSamuraiCardId?:string;negatedSourceUids?:readonly string[];immuneTargetUids?:readonly string[]};
export type SasukeDamageStepDecision={
  allowed:boolean;
  reason:'ready'|'wrong-window'|'wrong-turn'|'source-not-found'|'source-not-sasuke'|'source-not-face-up-attack'|'target-not-found'|'target-not-opponent'|'target-not-face-down-defense'|'stale-binding'|'source-negated'|'target-immune';
  turn:number;attackingTeam:Team;sourceUid?:string;targetUid?:string;sourceBinding?:TargetBinding;targetBinding?:TargetBinding;
  destroyTarget:boolean;revealTarget:boolean;calculateDamage:boolean;
};
export type SasukeDamageStepResolution={
  destroyTarget:boolean;reason:'ready'|'not-armed'|'stale-turn'|'stale-target'|'target-changed'|'target-immune'|'source-negated';
  targetUid?:string;targetBinding?:TargetBinding;revealTarget:false;calculateDamage:false;
};
export type SasukeSamurai2Usage=readonly string[];
export type SasukeSamurai2Options={sasukeSamurai2CardId?:string};
export type SasukeSamurai2ActivationDecision={
  canActivate:boolean;reason:'ready'|'wrong-phase'|'wrong-turn-or-priority'|'source-not-found'|'source-not-sasuke-2'|'source-not-face-up'|'stale-binding'|'already-used'|'insufficient-lp';
  turn:number;sourceUid?:string;sourceBinding?:TargetBinding;usageKey?:string;costLP:number;lockUntil:'end-phase';consumeUsageOnActivation:boolean;
};
export type SasukeSamurai2ActivationEvent={
  cardId:string;sourceUid:string;sourceEpoch:number;controllerTeam:Team;activatedTurn:number;resolved:boolean;activationNegated?:boolean;effectNegated?:boolean;
};
export type SasukeSamurai2ActivationKind='spell-card'|'trap-card'|'monster-effect'|'spell-effect'|'trap-effect';
export type SasukeSamurai2LockDecision={
  allowed:boolean;reason:'no-active-lock'|'sasuke-samurai-2-lock'|'not-card-activation';
  blockedBy:string[];expiresAfterTurn:number|null;blockedActivationKind:SasukeSamurai2ActivationKind|null;
};

function assertTeam(value:number):asserts value is Team{
  if(value!==0&&value!==1)throw new Error('Equipe física inválida para os efeitos Sasuke Samurai.');
}
function assertPasscode(value:string):void{
  if(typeof value!=='string'||!/^\d{8}$/.test(value))throw new Error('Passcode inválido para os efeitos Sasuke Samurai.');
}
function physicalSeat(uid:string):Seat|null{
  const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function assertClassic(duel:TagDuel):void{
  if(!duel||duel.mode!=='tag-classic')throw new Error('Os efeitos Sasuke Samurai exigem TagDuel clássico.');
  assertTagDuel(duel);
}
function assertBinding(binding:TargetBinding,uid:string):void{
  if(!binding||binding.uid!==uid||binding.zone!=='monsters'||!Number.isSafeInteger(binding.epoch)||binding.epoch<0)throw new Error('Binding UID/epoch inválido para o efeito Sasuke Samurai.');
}
function bindingValidReadOnly(duel:TagDuel,binding:TargetBinding):boolean{
  return targetBindingValid(structuredClone(duel.core),binding);
}
function mainPhaseOpen(duel:TagDuel,team:Team):boolean{
  const core=duel.core;
  return core.phase==='main'&&core.current===team&&core.priority===team&&core.pending?.kind==='none'&&
    core.chain.length===0&&!core.damageStep&&!core.turnEnding&&!core.pendingNegated;
}

/** Validates the owner's 20–30 / Extra 5 / 3+3 profile without performing End Phase hand cleanup. */
export function assertSasukeSamuraiRules(duel:TagDuel):void{
  assertClassic(duel);
  const rules=rulesFor(duel.core);
  if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
    rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5)throw new Error('O adapter exige Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra Deck 5.');
  const extraUids=new Set<string>();
  for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
  for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
  const main=[0,0,0,0],extra=[0,0,0,0];
  for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
    const seat=physicalSeat(card.uid);if(seat===null)throw new Error('Carta sem proprietário físico: '+card.uid);
    const metadata=getDuelCard(card.id);if(!metadata)throw new Error('Carta física sem metadados habilitados: '+card.id);
    if(extraUids.has(card.uid)||metadata.fusion)extra[seat]++;else main[seat]++;
  }
  for(let seat=0;seat<4;seat++){
    if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
    if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
  }
  for(const team of [0,1] as const){
    const player=duel.core.players[team];
    if(player.monsters.length>rules.monsterZones)throw new Error('Limite de três Monster Zones excedido.');
    if(player.backrow.length>rules.spellTrapZones)throw new Error('Limite de três Spell/Trap Zones excedido.');
  }
  // Field Zone stays separate; a seventh card is untouched until the End Phase.
}

/** Sasuke Samurai destroys the exact face-down Defense target at Damage Step start. */
export function sasukeSamuraiDamageStepDecision(duel:TagDuel,event:SasukeDamageStepEvent,options:SasukeDamageStepOptions={}):SasukeDamageStepDecision{
  assertSasukeSamuraiRules(duel);if(!event||typeof event!=='object')throw new Error('Evento de Damage Step inválido.');
  assertTeam(event.attackingTeam);const cardId=options.sasukeSamuraiCardId??SASUKE_SAMURAI_ID;assertPasscode(cardId);
  const base={turn:duel.core.turn,attackingTeam:event.attackingTeam,destroyTarget:false,revealTarget:false,calculateDamage:false} as const;
  if(event.window!=='damage-step-start')return {...base,allowed:false,reason:'wrong-window'};
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn||event.attackingTeam!==duel.core.current)return {...base,allowed:false,reason:'wrong-turn'};
  assertBinding(event.attackerBinding,event.attackerUid);assertBinding(event.targetBinding,event.targetUid);
  if(!bindingValidReadOnly(duel,event.attackerBinding)||!bindingValidReadOnly(duel,event.targetBinding))return {...base,allowed:false,reason:'stale-binding'};
  if((options.negatedSourceUids??[]).includes(event.attackerUid))return {...base,allowed:false,reason:'source-negated'};
  const attacker=duel.core.players[event.attackingTeam].monsters.find(card=>card.uid===event.attackerUid);
  if(!attacker)return {...base,allowed:false,reason:'source-not-found'};
  if(attacker.id!==cardId)return {...base,allowed:false,reason:'source-not-sasuke'};
  if(attacker.faceUp!==true||attacker.position!=='atk')return {...base,allowed:false,reason:'source-not-face-up-attack'};
  const targetTeam=(1-event.attackingTeam) as Team;
  const target=duel.core.players[targetTeam].monsters.find(card=>card.uid===event.targetUid);
  if(!target)return {...base,allowed:false,reason:'target-not-found'};
  if(targetTeam===event.attackingTeam)return {...base,allowed:false,reason:'target-not-opponent'};
  if(target.faceUp!==false||target.position!=='def')return {...base,allowed:false,reason:'target-not-face-down-defense'};
  if((options.immuneTargetUids??[]).includes(event.targetUid))return {...base,allowed:false,reason:'target-immune'};
  return {...base,allowed:true,reason:'ready',sourceUid:event.attackerUid,targetUid:event.targetUid,sourceBinding:event.attackerBinding,targetBinding:event.targetBinding,destroyTarget:true};
}

/** Revalidates UID/epoch at resolution; never reveals or retargets a face-down monster. */
export function resolveSasukeSamuraiDamageStep(duel:TagDuel,decision:SasukeDamageStepDecision,options:SasukeDamageStepOptions={}):SasukeDamageStepResolution{
  assertSasukeSamuraiRules(duel);
  if(!decision?.allowed||!decision.targetUid||!decision.targetBinding)return {destroyTarget:false,reason:'not-armed',revealTarget:false,calculateDamage:false};
  if(duel.core.turn!==decision.turn)return {destroyTarget:false,reason:'stale-turn',revealTarget:false,calculateDamage:false};
  if((options.negatedSourceUids??[]).includes(decision.sourceUid??''))return {destroyTarget:false,reason:'source-negated',revealTarget:false,calculateDamage:false};
  if(!bindingValidReadOnly(duel,decision.targetBinding))return {destroyTarget:false,reason:'stale-target',revealTarget:false,calculateDamage:false};
  const target=duel.core.players[(1-decision.attackingTeam) as Team].monsters.find(card=>card.uid===decision.targetUid);
  if(!target||target.faceUp!==false||target.position!=='def')return {destroyTarget:false,reason:'target-changed',revealTarget:false,calculateDamage:false};
  if((options.immuneTargetUids??[]).includes(decision.targetUid))return {destroyTarget:false,reason:'target-immune',revealTarget:false,calculateDamage:false};
  return {destroyTarget:true,reason:'ready',targetUid:decision.targetUid,targetBinding:decision.targetBinding,revealTarget:false,calculateDamage:false};
}

/** Sasuke Samurai #2 pays 800 shared LP in Main Phase; the resolved lock lasts through the End Phase. */
export function sasukeSamurai2ActivationDecision(
  duel:TagDuel,controllerTeam:number,sourceUid:string,sourceBinding:TargetBinding,
  usedUsageKeys:SasukeSamurai2Usage=[],options:SasukeSamurai2Options={}
):SasukeSamurai2ActivationDecision{
  assertSasukeSamuraiRules(duel);assertTeam(controllerTeam);
  const base={turn:duel.core.turn,costLP:800,lockUntil:'end-phase' as const,consumeUsageOnActivation:true};
  if(!mainPhaseOpen(duel,controllerTeam))return {...base,canActivate:false,reason:duel.core.phase!=='main'?'wrong-phase':'wrong-turn-or-priority'};
  const cardId=options.sasukeSamurai2CardId??SASUKE_SAMURAI_2_ID;assertPasscode(cardId);
  const source=duel.core.players[controllerTeam].monsters.find(card=>card.uid===sourceUid);
  if(!source)return {...base,canActivate:false,reason:'source-not-found'};
  if(source.id!==cardId)return {...base,canActivate:false,reason:'source-not-sasuke-2'};
  if(source.faceUp!==true)return {...base,canActivate:false,reason:'source-not-face-up'};
  assertBinding(sourceBinding,sourceUid);
  if(!bindingValidReadOnly(duel,sourceBinding))return {...base,canActivate:false,reason:'stale-binding'};
  if(!Array.isArray(usedUsageKeys)||usedUsageKeys.some(key=>typeof key!=='string'))throw new Error('Ledger de uso Sasuke Samurai #2 inválido.');
  const usageKey=sourceUid+'|'+sourceBinding.epoch+'|'+duel.core.turn;
  if(usedUsageKeys.includes(usageKey))return {...base,canActivate:false,reason:'already-used',sourceUid,sourceBinding,usageKey};
  if(duel.core.players[controllerTeam].lp<800)return {...base,canActivate:false,reason:'insufficient-lp',sourceUid,sourceBinding,usageKey};
  return {...base,canActivate:true,reason:'ready',sourceUid,sourceBinding,usageKey};
}

function assertSasukeSamurai2Event(event:SasukeSamurai2ActivationEvent,turn:number):void{
  if(!event||typeof event!=='object'||typeof event.cardId!=='string'||typeof event.sourceUid!=='string'||!event.sourceUid||
    !Number.isSafeInteger(event.sourceEpoch)||event.sourceEpoch<0||!Number.isSafeInteger(event.activatedTurn)||event.activatedTurn<1||event.activatedTurn>turn){
    throw new Error('Evento de resolução Sasuke Samurai #2 inválido.');
  }
  assertTeam(event.controllerTeam);
}

/** Blocks only new Spell/Trap Card activations; existing Spell/Trap effects still resolve. */
export function sasukeSamurai2SpellTrapLockDecision(
  duel:TagDuel,activationKind:SasukeSamurai2ActivationKind,events:readonly SasukeSamurai2ActivationEvent[],options:SasukeSamurai2Options={}
):SasukeSamurai2LockDecision{
  assertSasukeSamuraiRules(duel);
  const validKinds:SasukeSamurai2ActivationKind[]=['spell-card','trap-card','monster-effect','spell-effect','trap-effect'];
  if(!validKinds.includes(activationKind))throw new Error('Tipo de ativação inválido para Sasuke Samurai #2.');
  if(!Array.isArray(events))throw new Error('Eventos Sasuke Samurai #2 inválidos.');
  const cardId=options.sasukeSamurai2CardId??SASUKE_SAMURAI_2_ID;assertPasscode(cardId);
  const active:string[]=[];
  for(const event of events){
    assertSasukeSamurai2Event(event,duel.core.turn);
    if(event.cardId===cardId&&event.activatedTurn===duel.core.turn&&event.resolved===true&&event.activationNegated!==true&&event.effectNegated!==true)active.push(event.sourceUid);
  }
  const blocks=active.length>0&&(activationKind==='spell-card'||activationKind==='trap-card');
  return {
    allowed:!blocks,reason:blocks?'sasuke-samurai-2-lock':active.length===0?'no-active-lock':'not-card-activation',
    blockedBy:blocks?[...new Set(active)]:[],expiresAfterTurn:active.length?duel.core.turn:null,blockedActivationKind:blocks?activationKind:null
  };
}
