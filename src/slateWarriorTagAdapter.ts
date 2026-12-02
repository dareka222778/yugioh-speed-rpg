import type {TargetBinding} from './cardLifetime';
import {bindTarget,targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard,getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const SLATE_WARRIOR_ID='78636495';
type Team=0|1;
type Seat=0|1|2|3;
type PhysicalCard={id:string;uid:string;entityKind?:string;faceUp?:boolean;position?:string;[key:string]:unknown};

export type SlateWarriorFlipEvent={
  window:'flip';turn:number;controllerTeam:Team;flipEventId:string;sourceUid:string;
  sourceBinding:TargetBinding;cause:'flip-summon'|'battle'|'effect';
};
export type SlateWarriorFlipOptions={
  slateWarriorCardId?:string;negatedSourceUids?:readonly string[];consumedFlipEventIds?:readonly string[];
};
export type SlateWarriorFlipDecision={
  canResolve:boolean;
  reason:'ready'|'wrong-window'|'stale-turn'|'duplicate-flip-event'|'source-negated'|
    'source-not-found'|'source-not-slate-warrior'|'source-not-face-up'|'stale-source-binding';
  team:Team;turn:number;sourceUid:string;flipEventId?:string;
  sourceBinding?:TargetBinding;atkDelta?:500;defDelta?:500;
};

export type SlateWarriorBattleEvent={
  window:'battle-destroyed';turn:number;battleEventId:string;cause:'battle'|'effect';
  destroyedUid:string;destroyedCardId:string;destroyerUid:string;destroyerBinding:TargetBinding;
  destination:'grave'|'banished'|'deck'|'hand';
};
export type SlateWarriorBattleOptions={
  slateWarriorCardId?:string;negatedBattleEventIds?:readonly string[];consumedBattleEventIds?:readonly string[];
};
export type SlateWarriorBattleDecision={
  canResolve:boolean;
  reason:'ready'|'wrong-window'|'stale-turn'|'duplicate-battle-event'|'battle-event-negated'|
    'not-destroyed-by-battle'|'source-not-slate-warrior'|'source-owner-unknown'|
    'invalid-destination'|'destroyed-card-not-in-destination'|
    'source-and-destroyer-same'|'destroyer-not-found'|'stale-destroyer-binding';
  turn:number;destroyedUid:string;destroyerUid:string;battleEventId?:string;
  destroyerBinding?:TargetBinding;atkDelta?:-500;defDelta?:-500;
};

function assertTeam(value:number):asserts value is Team{
  if(value!==0&&value!==1)throw new Error('Equipe inválida para o adapter Slate Warrior.');
}
function assertPasscode(value:string):void{
  if(typeof value!=='string'||!/^[0-9]{8}$/.test(value))throw new Error('Passcode inválido para o adapter Slate Warrior.');
}
function physicalSeat(uid:string):Seat|null{
  const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function assertClassic(duel:TagDuel):void{
  if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter Slate Warrior exige TagDuel clássico.');
  assertTagDuel(duel);
}
function assertBinding(binding:TargetBinding,uid:string,zone:'monsters'):void{
  if(!binding||binding.uid!==uid||binding.zone!==zone||!Number.isSafeInteger(binding.epoch)||binding.epoch<0){
    throw new Error('Binding UID/epoch inválido para Slate Warrior.');
  }
}
function bindingValidReadOnly(duel:TagDuel,binding:TargetBinding):boolean{
  return targetBindingValid(structuredClone(duel.core),binding);
}
function destroyedCardInDestination(duel:TagDuel,event:SlateWarriorBattleEvent):boolean{
  const seat=physicalSeat(event.destroyedUid);
  if(seat===null)return false;
  const team=seat%2;
  const holder=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
  const zone=event.destination==='grave'?duel.core.players[team].grave:
    event.destination==='banished'?(duel.core.players[team].banished??[]):
    event.destination==='deck'?(holder?.deck??[]):
    event.destination==='hand'?(holder?.hand??[]):[];
  return zone.some(card=>card.uid===event.destroyedUid&&card.id===event.destroyedCardId);
}
function cardIsFusion(id:string):boolean{
  const card=engineCard(id);
  return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}

/** Validate the owner's 2v2 profile without enforcing the hand limit before End Phase. */
export function assertSlateWarriorRules(duel:TagDuel):void{
  assertClassic(duel);
  const rules=rulesFor(duel.core);
  if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||rules.handLimit!==6||
    rules.handCheck!=='end'||rules.monsterZones!==3||rules.spellTrapZones!==3){
    throw new Error('Perfil incompatível: Deck 20–30, Extra 5, mão 6 na End Phase e zonas 3+3.');
  }
  const illegalFusionZones:PhysicalCard[]=[];
  for(const player of duel.core.players){
    for(const card of player.extra??[]){
      if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion encontrada no Extra Deck.');
    }
    for(const card of [...player.deck,...player.hand,...player.backrow,...(player.field?[player.field]:[])]){
      if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalCard);
    }
  }
  for(const [seat,held] of Object.entries(duel.reserves)){
    for(const card of held.extra??[]){
      if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion encontrada no Extra Deck.');
    }
    for(const card of [...held.deck,...held.hand]){
      if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalCard);
    }
    if(Number(seat)<0||Number(seat)>3)throw new Error('Reserva física inválida para Slate Warrior.');
  }
  if(illegalFusionZones.length)throw new Error('Fusion Monster encontrado fora do Extra Deck, campo, Cemitério ou banidos.');
  const main=[0,0,0,0],extra=[0,0,0,0];
  for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
    const seat=physicalSeat(card.uid);
    if(seat===null)throw new Error('Carta sem proprietário físico: '+card.uid);
    if(!getDuelCard(card.id))throw new Error('Carta física sem metadados habilitados: '+card.id);
    if(cardIsFusion(card.id))extra[seat]++;
    else main[seat]++;
  }
  for(let seat=0;seat<4;seat++){
    if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax){
      throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
    }
    if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
  }
  for(const team of [0,1] as const){
    const player=duel.core.players[team];
    if(player.monsters.length>rules.monsterZones)throw new Error('Limite de três Monster Zones excedido.');
    if(player.backrow.length>rules.spellTrapZones)throw new Error('Limite de três Spell/Trap Zones excedido.');
  }
  // Field Zone remains separate; a seventh card stays in hand until End Phase.
}

/** FLIP: the face-up Slate Warrior gains 500 ATK and DEF; no once-per-turn restriction. */
export function slateWarriorFlipDecision(
  duel:TagDuel,event:SlateWarriorFlipEvent,options:SlateWarriorFlipOptions={}
):SlateWarriorFlipDecision{
  assertSlateWarriorRules(duel);
  if(!event||typeof event!=='object')throw new Error('Evento FLIP inválido para Slate Warrior.');
  assertTeam(event.controllerTeam);
  const base={canResolve:false,reason:'wrong-window' as const,team:event.controllerTeam,turn:duel.core.turn,sourceUid:event.sourceUid};
  if(event.window!=='flip')return base;
  if(typeof event.flipEventId!=='string'||!event.flipEventId.trim())throw new Error('Flip Event ID obrigatório para Slate Warrior.');
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,reason:'stale-turn'};
  if((options.consumedFlipEventIds??[]).includes(event.flipEventId))return {...base,reason:'duplicate-flip-event'};
  if((options.negatedSourceUids??[]).includes(event.sourceUid))return {...base,reason:'source-negated'};
  if(!['flip-summon','battle','effect'].includes(event.cause))throw new Error('Causa FLIP inválida para Slate Warrior.');
  const cardId=options.slateWarriorCardId??SLATE_WARRIOR_ID;assertPasscode(cardId);
  const source=duel.core.players[event.controllerTeam].monsters.find(card=>card.uid===event.sourceUid) as PhysicalCard|undefined;
  if(!source)return {...base,reason:'source-not-found'};
  if(source.entityKind==='token'||physicalSeat(source.uid)===null)return {...base,reason:'source-not-found'};
  if(source.id!==cardId)return {...base,reason:'source-not-slate-warrior'};
  if(source.faceUp!==true)return {...base,reason:'source-not-face-up'};
  assertBinding(event.sourceBinding,event.sourceUid,'monsters');
  if(!bindingValidReadOnly(duel,event.sourceBinding))return {...base,reason:'stale-source-binding'};
  return {...base,canResolve:true,reason:'ready',flipEventId:event.flipEventId,sourceBinding:event.sourceBinding,atkDelta:500,defDelta:500};
}

/** The battle trigger is event-bound, mandatory and non-targeting; the destroyer must still exist. */
export function slateWarriorBattleDecision(
  duel:TagDuel,event:SlateWarriorBattleEvent,options:SlateWarriorBattleOptions={}
):SlateWarriorBattleDecision{
  assertSlateWarriorRules(duel);
  if(!event||typeof event!=='object')throw new Error('Evento de destruição por batalha inválido para Slate Warrior.');
  const base={canResolve:false,reason:'wrong-window' as const,turn:duel.core.turn,destroyedUid:event.destroyedUid,destroyerUid:event.destroyerUid};
  if(event.window!=='battle-destroyed')return base;
  if(typeof event.battleEventId!=='string'||!event.battleEventId.trim())throw new Error('Battle Event ID obrigatório para Slate Warrior.');
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,reason:'stale-turn'};
  if((options.consumedBattleEventIds??[]).includes(event.battleEventId))return {...base,reason:'duplicate-battle-event'};
  if((options.negatedBattleEventIds??[]).includes(event.battleEventId))return {...base,reason:'battle-event-negated'};
  if(event.cause!=='battle')return {...base,reason:'not-destroyed-by-battle'};
  const cardId=options.slateWarriorCardId??SLATE_WARRIOR_ID;assertPasscode(cardId);
  if(event.destroyedCardId!==cardId)return {...base,reason:'source-not-slate-warrior'};
  if(physicalSeat(event.destroyedUid)===null)return {...base,reason:'source-owner-unknown'};
  if(!['grave','banished','deck','hand'].includes(event.destination))return {...base,reason:'invalid-destination'};
  if(!destroyedCardInDestination(duel,event))return {...base,reason:'destroyed-card-not-in-destination'};
  if(event.destroyedUid===event.destroyerUid)return {...base,reason:'source-and-destroyer-same'};
  assertBinding(event.destroyerBinding,event.destroyerUid,'monsters');
  const destroyer=duel.core.players.flatMap(player=>player.monsters).find(card=>card.uid===event.destroyerUid);
  if(!destroyer)return {...base,reason:'destroyer-not-found'};
  if(!bindingValidReadOnly(duel,event.destroyerBinding))return {...base,reason:'stale-destroyer-binding'};
  return {...base,canResolve:true,reason:'ready',battleEventId:event.battleEventId,destroyerBinding:event.destroyerBinding,atkDelta:-500,defDelta:-500};
}
