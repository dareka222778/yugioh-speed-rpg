import type {TargetBinding} from './cardLifetime';
import {targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard,getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const CURE_MERMAID_ID='85802526';
export const SKULL_MARK_LADYBUG_ID='64306248';
type Team=0|1;
type Seat=0|1|2|3;
type PhysicalCard={id:string;uid:string;entityKind?:string;faceUp?:boolean;position?:string;[key:string]:unknown};
type OriginZone='monsters'|'backrow'|'hand'|'deck'|'extra'|'banished';

export type CureMermaidStandbyEvent={
  window:'standby';turn:number;controllerTeam:Team;standbyEventId:string;
  sourceUid:string;sourceBinding:TargetBinding;
};
export type CureMermaidOptions={
  cureMermaidCardId?:string;negatedSourceUids?:readonly string[];
  consumedStandbyEventIds?:readonly string[];consumedStandbyKeys?:readonly string[];
};
export type CureMermaidDecision={
  canResolve:boolean;
  reason:'ready'|'wrong-window'|'stale-turn'|'wrong-team'|'duplicate-standby-event'|
    'duplicate-standby-key'|'source-negated'|'source-not-found'|'source-not-cure-mermaid'|
    'source-not-face-up'|'stale-source-binding'|'duel-finished';
  team:Team;turn:number;sourceUid:string;standbyEventId?:string;standbyKey?:string;
  sourceBinding?:TargetBinding;lpDelta?:800;
};

export type SkullMarkLadybugGraveEvent={
  window:'sent-to-grave';turn:number;graveEventId:string;sourceUid:string;sourceCardId:string;
  ownerSeat:Seat;fromZone:OriginZone;toZone:'grave';toTeam:Team;controllerTeamAtMove?:Team;
};
export type SkullMarkLadybugOptions={
  skullMarkLadybugCardId?:string;negatedGraveEventIds?:readonly string[];
  consumedGraveEventIds?:readonly string[];
};
export type SkullMarkLadybugDecision={
  canResolve:boolean;
  reason:'ready'|'wrong-window'|'stale-turn'|'duplicate-grave-event'|'grave-event-negated'|
    'source-not-skull-mark-ladybug'|'source-owner-unknown'|'owner-seat-mismatch'|
    'not-sent-to-grave'|'wrong-owner-grave'|'invalid-origin-zone'|'duel-finished';
  turn:number;sourceUid:string;ownerSeat?:Seat;team?:Team;graveEventId?:string;lpDelta?:1000;
};

function assertTeam(value:number):asserts value is Team{
  if(value!==0&&value!==1)throw new Error('Equipe inválida para o adapter de LP.');
}
function assertPasscode(value:string):void{
  if(typeof value!=='string'||!/^[0-9]{8}$/.test(value))throw new Error('Passcode inválido para o adapter de LP.');
}
function physicalSeat(uid:string):Seat|null{
  const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function assertClassic(duel:TagDuel):void{
  if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter de LP exige TagDuel clássico.');
  assertTagDuel(duel);
}
function assertBinding(binding:TargetBinding,uid:string):void{
  if(!binding||binding.uid!==uid||binding.zone!=='monsters'||!Number.isSafeInteger(binding.epoch)||binding.epoch<0){
    throw new Error('Binding UID/epoch inválido para Cure Mermaid.');
  }
}
function bindingValidReadOnly(duel:TagDuel,binding:TargetBinding):boolean{
  return targetBindingValid(structuredClone(duel.core),binding);
}
function cardIsFusion(id:string):boolean{
  const card=engineCard(id);
  return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}

/** Owner's TagDuel constraints; the hand limit is checked only at End Phase by the host. */
export function assertLpGainTagRules(duel:TagDuel):void{
  assertClassic(duel);
  const rules=rulesFor(duel.core);
  if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||rules.handLimit!==6||
    rules.handCheck!=='end'||rules.monsterZones!==3||rules.spellTrapZones!==3){
    throw new Error('Perfil incompatível: Deck 20–30, Extra 5, mão 6 na End Phase e zonas 3+3.');
  }
  const extraUids=new Set<string>(),illegalFusionZones:PhysicalCard[]=[];
  for(const player of duel.core.players){
    for(const card of player.extra??[]){if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion no Extra Deck.');extraUids.add(card.uid);}
    for(const card of [...player.deck,...player.hand,...player.backrow,...(player.field?[player.field]:[])]){
      if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalCard);
    }
  }
  for(const [seat,held] of Object.entries(duel.reserves)){
    for(const card of held.extra??[]){if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion no Extra Deck.');extraUids.add(card.uid);}
    for(const card of [...held.deck,...held.hand])if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalCard);
    if(Number(seat)<0||Number(seat)>3)throw new Error('Reserva física inválida para LP.');
  }
  if(illegalFusionZones.length)throw new Error('Fusion Monster fora do Extra Deck.');
  const main=[0,0,0,0],extra=[0,0,0,0];
  for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
    const seat=physicalSeat(card.uid);if(seat===null)throw new Error('Carta sem proprietário físico: '+card.uid);
    if(!getDuelCard(card.id))throw new Error('Carta física sem metadados habilitados: '+card.id);
    if(extraUids.has(card.uid))extra[seat]++;else if(!cardIsFusion(card.id))main[seat]++;
  }
  for(let seat=0;seat<4;seat++){
    if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
    if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
  }
  for(const team of [0,1] as const){
    const player=duel.core.players[team];
    if(player.monsters.length>rules.monsterZones)throw new Error('Limite de três Monster Zones excedido.');
    if(player.backrow.length>rules.spellTrapZones)throw new Error('Limite de três Spell/Trap Zones excedido.');
    if(!Number.isFinite(player.lp))throw new Error('LP compartilhado inválido para a equipe '+team+'.');
  }
  // Field Zone is separate; no hand overflow is forced before End Phase.
}

/** Cure Mermaid: +800 LP for its controller team during every Standby while it remains face-up. */
export function cureMermaidStandbyDecision(
  duel:TagDuel,event:CureMermaidStandbyEvent,options:CureMermaidOptions={}
):CureMermaidDecision{
  assertLpGainTagRules(duel);
  if(!event||typeof event!=='object')throw new Error('Evento Standby inválido para Cure Mermaid.');
  assertTeam(event.controllerTeam);
  const base={canResolve:false,reason:'wrong-window' as const,team:event.controllerTeam,turn:duel.core.turn,sourceUid:event.sourceUid};
  if(event.window!=='standby')return base;
  if(typeof event.standbyEventId!=='string'||!event.standbyEventId.trim())throw new Error('Standby Event ID obrigatório.');
  if(duel.core.winner!==null||duel.core.phase==='finished')return {...base,reason:'duel-finished'};
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,reason:'stale-turn'};
  if(event.controllerTeam!==duel.core.current)return {...base,reason:'wrong-team'};
  const key=event.turn+':'+event.controllerTeam+':'+event.sourceUid;
  if((options.consumedStandbyEventIds??[]).includes(event.standbyEventId))return {...base,reason:'duplicate-standby-event'};
  if((options.consumedStandbyKeys??[]).includes(key))return {...base,reason:'duplicate-standby-key'};
  if((options.negatedSourceUids??[]).includes(event.sourceUid))return {...base,reason:'source-negated'};
  const cardId=options.cureMermaidCardId??CURE_MERMAID_ID;assertPasscode(cardId);
  const source=duel.core.players[event.controllerTeam].monsters.find(card=>card.uid===event.sourceUid) as PhysicalCard|undefined;
  if(!source)return {...base,reason:'source-not-found'};
  if(source.entityKind==='token'||physicalSeat(source.uid)===null)return {...base,reason:'source-not-found'};
  if(source.id!==cardId)return {...base,reason:'source-not-cure-mermaid'};
  if(source.faceUp!==true)return {...base,reason:'source-not-face-up'};
  assertBinding(event.sourceBinding,event.sourceUid);
  if(!bindingValidReadOnly(duel,event.sourceBinding))return {...base,reason:'stale-source-binding'};
  return {...base,canResolve:true,reason:'ready',standbyEventId:event.standbyEventId,standbyKey:key,sourceBinding:event.sourceBinding,lpDelta:800};
}

/** Skull-Mark Ladybug: +1000 LP to the physical owner's team whenever it is sent to that team's GY. */
export function skullMarkLadybugGraveDecision(
  duel:TagDuel,event:SkullMarkLadybugGraveEvent,options:SkullMarkLadybugOptions={}
):SkullMarkLadybugDecision{
  assertLpGainTagRules(duel);
  if(!event||typeof event!=='object')throw new Error('Evento de envio ao Cemitério inválido.');
  const base={canResolve:false,reason:'wrong-window' as const,turn:duel.core.turn,sourceUid:event.sourceUid};
  if(event.window!=='sent-to-grave')return base;
  if(typeof event.graveEventId!=='string'||!event.graveEventId.trim())throw new Error('Grave Event ID obrigatório.');
  if(duel.core.winner!==null||duel.core.phase==='finished')return {...base,reason:'duel-finished'};
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,reason:'stale-turn'};
  if((options.consumedGraveEventIds??[]).includes(event.graveEventId))return {...base,reason:'duplicate-grave-event'};
  if((options.negatedGraveEventIds??[]).includes(event.graveEventId))return {...base,reason:'grave-event-negated'};
  const cardId=options.skullMarkLadybugCardId??SKULL_MARK_LADYBUG_ID;assertPasscode(cardId);
  if(event.sourceCardId!==cardId)return {...base,reason:'source-not-skull-mark-ladybug'};
  const ownerSeat=physicalSeat(event.sourceUid);
  if(ownerSeat===null)return {...base,reason:'source-owner-unknown'};
  if(event.ownerSeat!==ownerSeat)return {...base,reason:'owner-seat-mismatch'};
  if(event.toZone!=='grave')return {...base,reason:'not-sent-to-grave'};
  if(!['monsters','backrow','hand','deck','extra','banished'].includes(event.fromZone))return {...base,reason:'invalid-origin-zone'};
  const ownerTeam=(ownerSeat%2) as Team;
  if(event.toTeam!==ownerTeam)return {...base,reason:'wrong-owner-grave'};
  return {...base,canResolve:true,reason:'ready',graveEventId:event.graveEventId,ownerSeat,team:ownerTeam,lpDelta:1000};
}
