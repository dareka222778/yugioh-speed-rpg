import type {TargetBinding} from './cardLifetime';
import {bindTarget,targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard,getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const GUARDIAN_SPHINX_ID='40659562';
type Team=0|1;
type Seat=0|1|2|3;
type PhysicalMonster={id:string;uid:string;entityKind?:string;faceUp?:boolean;position?:string;[key:string]:unknown};

export type GuardianSphinxFlipEvent={
  window:string;turn:number;controllerTeam:Team;flipEventId:string;sourceUid:string;sourceBinding:TargetBinding;
};
export type GuardianSphinxFlipOptions={
  guardianSphinxCardId?:string;negatedSourceUids?:readonly string[];consumedFlipEventIds?:readonly string[];
};
export type GuardianSphinxReturnInstruction={
  uid:string;binding:TargetBinding;destination:'owner-hand'|'remove-token';faceUp:boolean;ownerSeat?:Seat;cardId?:string;
};
export type GuardianSphinxFlipDecision={
  canResolve:boolean;
  reason:'ready'|'wrong-window'|'stale-turn'|'wrong-phase'|'wrong-turn-or-priority'|'duplicate-flip-event'|
    'source-negated'|'source-not-found'|'source-not-guardian-sphinx'|'source-not-face-up'|'source-not-face-up-attack'|
    'stale-source-binding'|'target-owner-unknown'|'owner-hand-unavailable'|'stale-target-binding';
  team:Team;turn:number;sourceUid:string;flipEventId?:string;returns:GuardianSphinxReturnInstruction[];
};

export type GuardianSphinxSetEvent={
  window:string;turn:number;controllerTeam:Team;activationId:string;sourceUid:string;sourceBinding:TargetBinding;
};
export type GuardianSphinxSetOptions={
  guardianSphinxCardId?:string;negatedSourceUids?:readonly string[];usedActivationIds?:readonly string[];usedSetTurnKeys?:readonly string[];
};
export type GuardianSphinxSetDecision={
  action:'set-face-down-defense'|'skip';
  reason:'ready'|'wrong-window'|'stale-turn'|'wrong-phase'|'wrong-turn-or-priority'|'duplicate-activation'|
    'already-set-this-turn'|'source-negated'|'source-not-found'|'source-not-guardian-sphinx'|'source-not-face-up'|'stale-source-binding';
  team:Team;turn:number;sourceUid:string;activationId?:string;binding?:TargetBinding;
};

function assertTeam(value:number):asserts value is Team{
  if(value!==0&&value!==1)throw new Error('Equipe inválida para o adapter Guardian Sphinx.');
}
function assertPasscode(value:string):void{
  if(typeof value!=='string'||!/^[0-9]{8}$/.test(value))throw new Error('Passcode inválido para o adapter Guardian Sphinx.');
}
function physicalSeat(uid:string):Seat|null{
  const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function physicalHolder(duel:TagDuel,seat:Seat){
  const team=(seat%2) as Team;
  return duel.active[team]===seat?duel.core.players[team]:duel.reserves[seat];
}
function assertClassic(duel:TagDuel):void{
  if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter Guardian Sphinx exige TagDuel clássico.');
  assertTagDuel(duel);
}
function assertBinding(binding:TargetBinding,uid:string):void{
  if(!binding||binding.uid!==uid||binding.zone!=='monsters'||!Number.isSafeInteger(binding.epoch)||binding.epoch<0){
    throw new Error('Binding UID/epoch inválido para Guardian Sphinx.');
  }
}
function bindingValidReadOnly(duel:TagDuel,binding:TargetBinding):boolean{
  return targetBindingValid(structuredClone(duel.core),binding);
}
function mainPhaseOpen(duel:TagDuel,team:Team):boolean{
  const core=duel.core;
  return core.phase==='main'&&core.current===team&&core.priority===team&&core.pending?.kind==='none'&&
    core.chain.length===0&&!core.damageStep&&!core.turnEnding&&!core.pendingNegated;
}
function cardIsFusion(id:string):boolean{
  const card=engineCard(id);
  return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}

/** Validates the owner's 2v2 profile without enforcing the hand limit before End Phase. */
export function assertGuardianSphinxRules(duel:TagDuel):void{
  assertClassic(duel);
  const rules=rulesFor(duel.core);
  if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||rules.handLimit!==6||rules.handCheck!=='end'||
    rules.monsterZones!==3||rules.spellTrapZones!==3)throw new Error('Perfil incompatível: Deck 20–30, Extra 5, mão 6 na End Phase e zonas 3+3.');
  const extraUids=new Set<string>();
  const illegalFusionZones:PhysicalMonster[]=[];
  for(const player of duel.core.players){
    for(const card of player.extra??[]){if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion encontrada no Extra Deck.');extraUids.add(card.uid);}
    for(const card of [...player.deck,...player.hand,...player.backrow,...(player.field?[player.field]:[])]){
      if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalMonster);
    }
  }
  for(const [seat,held] of Object.entries(duel.reserves)){
    for(const card of held.extra??[]){if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion encontrada no Extra Deck.');extraUids.add(card.uid);}
    for(const card of [...held.deck,...held.hand])if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalMonster);
    if(Number(seat)<0||Number(seat)>3)throw new Error('Reserva física inválida para Guardian Sphinx.');
  }
  if(illegalFusionZones.length)throw new Error('Fusion Monster encontrado fora do Extra Deck, campo, Cemitério ou banidos.');
  const main=[0,0,0,0],extra=[0,0,0,0];
  for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
    const seat=physicalSeat(card.uid);if(seat===null)throw new Error('Carta sem proprietário físico: '+card.uid);
    if(!getDuelCard(card.id))throw new Error('Carta física sem metadados habilitados: '+card.id);
    if(extraUids.has(card.uid))extra[seat]++;
    else if(!cardIsFusion(card.id))main[seat]++;
  }
  for(let seat=0;seat<4;seat++){
    if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
    if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
  }
  for(const team of [0,1] as const){
    const player=duel.core.players[team];
    if(player.monsters.length>rules.monsterZones)throw new Error('Limite de três Monster Zones excedido.');
    if(player.backrow.length>rules.spellTrapZones)throw new Error('Limite de três Spell/Trap Zones excedido.');
  }
  // Field Zone is validated independently by the core; a seventh card remains in hand until End Phase.
}

/** The effect is non-targeting: the current opposing team field is read at resolution. */
export function guardianSphinxFlipSummonDecision(
  duel:TagDuel,event:GuardianSphinxFlipEvent,options:GuardianSphinxFlipOptions={}
):GuardianSphinxFlipDecision{
  assertGuardianSphinxRules(duel);
  if(!event||typeof event!=='object')throw new Error('Evento de Flip Summon inválido para Guardian Sphinx.');
  assertTeam(event.controllerTeam);
  const base={canResolve:false,reason:'wrong-window' as const,team:event.controllerTeam,turn:duel.core.turn,sourceUid:event.sourceUid,returns:[] as GuardianSphinxReturnInstruction[]};
  if(event.window!=='flip-summon')return base;
  if(typeof event.flipEventId!=='string'||!event.flipEventId.trim())throw new Error('Flip Event ID obrigatório para Guardian Sphinx.');
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,reason:'stale-turn'};
  if(!mainPhaseOpen(duel,event.controllerTeam))return {...base,reason:duel.core.phase!=='main'?'wrong-phase':'wrong-turn-or-priority'};
  if((options.consumedFlipEventIds??[]).includes(event.flipEventId))return {...base,reason:'duplicate-flip-event'};
  if((options.negatedSourceUids??[]).includes(event.sourceUid))return {...base,reason:'source-negated'};
  const cardId=options.guardianSphinxCardId??GUARDIAN_SPHINX_ID;assertPasscode(cardId);
  const source=duel.core.players[event.controllerTeam].monsters.find(card=>card.uid===event.sourceUid);
  if(!source)return {...base,reason:'source-not-found'};
  if(source.id!==cardId)return {...base,reason:'source-not-guardian-sphinx'};
  if(source.faceUp!==true)return {...base,reason:'source-not-face-up'};
  if(source.position!=='atk')return {...base,reason:'source-not-face-up-attack'};
  assertBinding(event.sourceBinding,event.sourceUid);
  if(!bindingValidReadOnly(duel,event.sourceBinding))return {...base,reason:'stale-source-binding'};
  const opposingTeam=(event.controllerTeam===0?1:0) as Team;
  const snapshot=structuredClone(duel.core);
  const returns:GuardianSphinxReturnInstruction[]=[];
  for(const target of duel.core.players[opposingTeam].monsters as PhysicalMonster[]){
    const binding=bindTarget(snapshot,target.uid);
    if(!binding||binding.zone!=='monsters')return {...base,reason:'stale-target-binding'};
    if(target.entityKind==='token'){
      returns.push({uid:target.uid,binding,destination:'remove-token',faceUp:target.faceUp===true});
      continue;
    }
    const ownerSeat=physicalSeat(target.uid);
    if(ownerSeat===null)return {...base,reason:'target-owner-unknown'};
    const owner=physicalHolder(duel,ownerSeat);
    if(!owner||!Array.isArray(owner.hand))return {...base,reason:'owner-hand-unavailable'};
    returns.push({uid:target.uid,binding,destination:'owner-hand',ownerSeat,faceUp:target.faceUp===true,...(target.faceUp===true?{cardId:target.id}:{})});
  }
  return {...base,canResolve:true,reason:'ready',flipEventId:event.flipEventId,returns};
}

/** Recheck the exact zone epoch immediately before the host moves a returned monster. */
export function guardianSphinxReturnBindingValid(duel:TagDuel,instruction:GuardianSphinxReturnInstruction):boolean{
  assertGuardianSphinxRules(duel);
  if(!instruction||!instruction.uid||instruction.binding?.uid!==instruction.uid||instruction.binding.zone!=='monsters')return false;
  if(!bindingValidReadOnly(duel,instruction.binding))return false;
  const current=duel.core.players.flatMap(player=>player.monsters).find(card=>card.uid===instruction.uid);
  if(!current)return false;
  if(instruction.destination==='remove-token')return current.entityKind==='token';
  if(current.entityKind==='token'||physicalSeat(current.uid)!==instruction.ownerSeat)return false;
  return instruction.faceUp?current.faceUp===true&&current.id===instruction.cardId:current.faceUp!==true;
}

/** Once per turn ignition effect; the host applies the returned face-down Defense change. */
export function guardianSphinxSetDecision(
  duel:TagDuel,event:GuardianSphinxSetEvent,options:GuardianSphinxSetOptions={}
):GuardianSphinxSetDecision{
  assertGuardianSphinxRules(duel);
  if(!event||typeof event!=='object')throw new Error('Evento de posição inválido para Guardian Sphinx.');
  assertTeam(event.controllerTeam);
  const base={action:'skip' as const,reason:'wrong-window' as const,team:event.controllerTeam,turn:duel.core.turn,sourceUid:event.sourceUid};
  if(event.window!=='main-phase')return base;
  if(typeof event.activationId!=='string'||!event.activationId.trim())throw new Error('Activation ID obrigatório para Guardian Sphinx.');
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,reason:'stale-turn'};
  if(!mainPhaseOpen(duel,event.controllerTeam))return {...base,reason:duel.core.phase!=='main'?'wrong-phase':'wrong-turn-or-priority'};
  if((options.usedActivationIds??[]).includes(event.activationId))return {...base,reason:'duplicate-activation'};
  const setKey=event.sourceUid+':'+event.turn;
  if((options.usedSetTurnKeys??[]).includes(setKey))return {...base,reason:'already-set-this-turn'};
  if((options.negatedSourceUids??[]).includes(event.sourceUid))return {...base,reason:'source-negated'};
  const cardId=options.guardianSphinxCardId??GUARDIAN_SPHINX_ID;assertPasscode(cardId);
  const source=duel.core.players[event.controllerTeam].monsters.find(card=>card.uid===event.sourceUid);
  if(!source)return {...base,reason:'source-not-found'};
  if(source.id!==cardId)return {...base,reason:'source-not-guardian-sphinx'};
  if(source.faceUp!==true)return {...base,reason:'source-not-face-up'};
  assertBinding(event.sourceBinding,event.sourceUid);
  if(!bindingValidReadOnly(duel,event.sourceBinding))return {...base,reason:'stale-source-binding'};
  return {...base,action:'set-face-down-defense',reason:'ready',activationId:event.activationId,binding:event.sourceBinding};
}
