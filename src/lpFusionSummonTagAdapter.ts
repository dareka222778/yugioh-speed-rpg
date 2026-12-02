import type {TargetBinding} from './cardLifetime';
import {targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard,getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const MAGICAL_SCIENTIST_ID='34206604';
export const SUMMONER_OF_ILLUSIONS_ID='14644902';
type Team=0|1;
type Seat=0|1|2|3;
type CleanupKind='return-to-extra'|'destroy-to-grave';
type PhysicalCard={id:string;uid:string;entityKind?:string;faceUp?:boolean;position?:string;[key:string]:unknown};

export type FusionPlanBase={
  canSummon:boolean;
  reason:string;
  team:Team;
  turn:number;
  recordId:string;
  sourceUid:string;
  fusionUid?:string;
  fusionCardId?:string;
  ownerSeat?:Seat;
  cleanupKind:CleanupKind;
};
export type MagicalScientistEvent={
  turn:number;team:Team;activationId:string;sourceUid:string;sourceBinding:TargetBinding;fusionUid:string;fusionBinding:TargetBinding;
};
export type MagicalScientistOptions={
  magicalScientistCardId?:string;negatedSourceUids?:readonly string[];usedActivationIds?:readonly string[];
};
export type MagicalScientistDecision=FusionPlanBase&{
  canActivate:boolean;
  reason:'ready'|'wrong-phase'|'wrong-turn-or-priority'|'source-not-found'|'source-not-magical-scientist'|'source-not-face-up'|'stale-source-binding'|'source-negated'|'insufficient-lp'|'no-monster-zone'|'fusion-not-in-active-extra'|'stale-fusion-binding'|'not-fusion'|'fusion-level-unknown'|'fusion-level-too-high'|'duplicate-activation';
  activationId?:string;costLP:number;costTiming:'activation';fusionLevel?:number;cannotAttackDirectly:boolean;
};
export type SummonerOfIllusionsEvent={
  window:string;turn:number;controllerTeam:Team;flipEventId:string;sourceUid:string;sourceBinding:TargetBinding;
  tributeUid:string;tributeBinding:TargetBinding;fusionUid:string;fusionBinding:TargetBinding;
};
export type SummonerOfIllusionsOptions={
  summonerOfIllusionsCardId?:string;negatedSourceUids?:readonly string[];consumedFlipEventIds?:readonly string[];
};
export type SummonerOfIllusionsDecision=FusionPlanBase&{
  canResolve:boolean;
  reason:'ready'|'wrong-window'|'stale-turn'|'source-not-found'|'source-not-summoner'|'source-not-face-up'|'stale-source-binding'|'source-negated'|'duplicate-flip-event'|'tribute-not-found'|'cannot-tribute-source'|'stale-tribute-binding'|'fusion-not-in-active-extra'|'stale-fusion-binding'|'not-fusion';
  flipEventId?:string;tributeUid?:string;tributeTiming:'resolution';costLP:0;
};
export type TemporaryFusionRecord={
  recordId:string;team:Team;turn:number;sourceUid:string;fusionUid:string;fusionCardId:string;ownerSeat:Seat;
  cleanupKind:CleanupKind;binding:TargetBinding;
};
export type FusionCleanupEvent={window:string;turn:number};
export type FusionCleanupDecision={
  action:'return-to-extra'|'destroy-to-grave'|'skip';
  reason:'ready'|'wrong-window'|'stale-turn'|'already-consumed'|'stale-fusion-binding'|'fusion-not-on-team-field'|'fusion-card-changed'|'owner-mismatch'|'owner-extra-unavailable'|'extra-deck-full';
  team?:Team;ownerSeat?:Seat;uid?:string;cardId?:string;recordId?:string;
};

function assertTeam(value:number):asserts value is Team{
  if(value!==0&&value!==1)throw new Error('Equipe inválida para o adapter de Fusion Summon.');
}
function assertPasscode(value:string):void{
  if(typeof value!=='string'||!/^\d{8}$/.test(value))throw new Error('Passcode inválido para o adapter de Fusion Summon.');
}
function physicalSeat(uid:string):Seat|null{
  const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function physicalHolder(duel:TagDuel,seat:Seat){
  const team=(seat%2) as Team;
  return duel.active[team]===seat?duel.core.players[team]:duel.reserves[seat];
}
function assertClassic(duel:TagDuel):void{
  if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter exige TagDuel clássico.');
  assertTagDuel(duel);
}
function assertBinding(binding:TargetBinding,uid:string,zone:'monsters'|'extra'):void{
  if(!binding||binding.uid!==uid||binding.zone!==zone||!Number.isSafeInteger(binding.epoch)||binding.epoch<0){
    throw new Error('Binding UID/epoch inválido para Fusion Summon.');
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
function cardLevel(id:string):number|null{
  const value=engineCard(id)?.level;
  return typeof value==='number'&&Number.isSafeInteger(value)?value:null;
}

/** Check physical Main Deck 20–30, Extra Deck 5 and 3+3 zones without applying hand cleanup. */
export function assertLpFusionSummonRules(duel:TagDuel):void{
  assertClassic(duel);
  const rules=rulesFor(duel.core);
  if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||rules.handLimit!==6||rules.handCheck!=='end'||
    rules.monsterZones!==3||rules.spellTrapZones!==3)throw new Error('Perfil TagDuel incompatível: Deck 20–30, Extra 5, mão 6 na End Phase e zonas 3+3.');
  const extraUids=new Set<string>();
  const illegalFusionZones:PhysicalCard[]=[];
  for(const player of duel.core.players){
    for(const card of player.extra??[]){if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion encontrada no Extra Deck.');extraUids.add(card.uid);}
    for(const card of [...player.deck,...player.hand,...player.backrow,...(player.field?[player.field]:[])]){
      if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalCard);
    }
  }
  for(const [seat,held] of Object.entries(duel.reserves)){
    for(const card of held.extra??[]){if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion encontrada no Extra Deck.');extraUids.add(card.uid);}
    for(const card of [...held.deck,...held.hand]){
      if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalCard);
    }
    if(Number(seat)<0||Number(seat)>3)throw new Error('Reserva física inválida para Fusion Summon.');
  }
  if(illegalFusionZones.length)throw new Error('Fusion Monster encontrado fora do Extra Deck, campo, Cemitério ou banidos.');
  const main=[0,0,0,0],extra=[0,0,0,0];
  for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
    const seat=physicalSeat(card.uid);if(seat===null)throw new Error('Carta sem proprietário físico: '+card.uid);
    const metadata=getDuelCard(card.id);if(!metadata)throw new Error('Carta física sem metadados habilitados: '+card.id);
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
  // The Field Zone is independent. A seventh card remains in hand until the End Phase.
}

/** Magical Scientist: pay 1000 shared LP, summon a Level 6 or lower Fusion from the active physical seat's Extra Deck. */
export function magicalScientistSummonDecision(
  duel:TagDuel,event:MagicalScientistEvent,options:MagicalScientistOptions={}
):MagicalScientistDecision{
  assertLpFusionSummonRules(duel);
  if(!event||typeof event!=='object')throw new Error('Evento de Magical Scientist inválido.');
  assertTeam(event.team);
  const base={canSummon:false,team:event.team,turn:duel.core.turn,recordId:event.activationId,sourceUid:event.sourceUid,cleanupKind:'return-to-extra' as const,costLP:1000,costTiming:'activation' as const,cannotAttackDirectly:false};
  if(typeof event.activationId!=='string'||!event.activationId.trim())throw new Error('Activation ID obrigatório para Magical Scientist.');
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,canActivate:false,reason:'wrong-turn-or-priority',cannotAttackDirectly:false};
  if(!mainPhaseOpen(duel,event.team))return {...base,canActivate:false,reason:duel.core.phase!=='main'?'wrong-phase':'wrong-turn-or-priority',cannotAttackDirectly:false};
  if((options.usedActivationIds??[]).includes(event.activationId))return {...base,canActivate:false,reason:'duplicate-activation',cannotAttackDirectly:false};
  const cardId=options.magicalScientistCardId??MAGICAL_SCIENTIST_ID;assertPasscode(cardId);
  if((options.negatedSourceUids??[]).includes(event.sourceUid))return {...base,canActivate:false,reason:'source-negated',cannotAttackDirectly:false};
  const source=duel.core.players[event.team].monsters.find(card=>card.uid===event.sourceUid);
  if(!source)return {...base,canActivate:false,reason:'source-not-found',cannotAttackDirectly:false};
  if(source.id!==cardId)return {...base,canActivate:false,reason:'source-not-magical-scientist',cannotAttackDirectly:false};
  if(source.faceUp!==true)return {...base,canActivate:false,reason:'source-not-face-up',cannotAttackDirectly:false};
  assertBinding(event.sourceBinding,event.sourceUid,'monsters');
  if(!bindingValidReadOnly(duel,event.sourceBinding))return {...base,canActivate:false,reason:'stale-source-binding',cannotAttackDirectly:false};
  if(duel.core.players[event.team].lp<1000)return {...base,canActivate:false,reason:'insufficient-lp',cannotAttackDirectly:false};
  if(duel.core.players[event.team].monsters.length>=3)return {...base,canActivate:false,reason:'no-monster-zone',cannotAttackDirectly:false};
  const activeSeat=duel.active[event.team] as Seat,holder=physicalHolder(duel,activeSeat);
  const fusion=holder?.extra?.find(card=>card.uid===event.fusionUid);
  if(!fusion)return {...base,canActivate:false,reason:'fusion-not-in-active-extra',cannotAttackDirectly:false};
  assertBinding(event.fusionBinding,event.fusionUid,'extra');
  if(!bindingValidReadOnly(duel,event.fusionBinding))return {...base,canActivate:false,reason:'stale-fusion-binding',cannotAttackDirectly:false};
  if(!cardIsFusion(fusion.id))return {...base,canActivate:false,reason:'not-fusion',cannotAttackDirectly:false};
  const level=cardLevel(fusion.id);
  if(level===null)return {...base,canActivate:false,reason:'fusion-level-unknown',cannotAttackDirectly:false};
  if(level>6)return {...base,canActivate:false,reason:'fusion-level-too-high',cannotAttackDirectly:false};
  const ownerSeat=physicalSeat(fusion.uid);
  if(ownerSeat===null||ownerSeat!==activeSeat)return {...base,canActivate:false,reason:'fusion-not-in-active-extra',cannotAttackDirectly:false};
  return {...base,canSummon:true,canActivate:true,reason:'ready',activationId:event.activationId,fusionUid:fusion.uid,fusionCardId:fusion.id,ownerSeat,fusionLevel:level,cannotAttackDirectly:true};
}

/** Summoner of Illusions: FLIP trigger; tribute one other team monster, then summon any Fusion from the active teammate's Extra Deck. */
export function summonerOfIllusionsDecision(
  duel:TagDuel,event:SummonerOfIllusionsEvent,options:SummonerOfIllusionsOptions={}
):SummonerOfIllusionsDecision{
  assertLpFusionSummonRules(duel);
  if(!event||typeof event!=='object')throw new Error('Evento de Summoner of Illusions inválido.');
  assertTeam(event.controllerTeam);
  const base={canSummon:false,team:event.controllerTeam,turn:duel.core.turn,recordId:event.flipEventId,sourceUid:event.sourceUid,cleanupKind:'destroy-to-grave' as const,tributeTiming:'resolution' as const,costLP:0 as const};
  if(event.window!=='flip-trigger')return {...base,canResolve:false,reason:'wrong-window'};
  if(typeof event.flipEventId!=='string'||!event.flipEventId.trim())throw new Error('Flip Event ID obrigatório para Summoner of Illusions.');
  if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,canResolve:false,reason:'stale-turn'};
  if((options.consumedFlipEventIds??[]).includes(event.flipEventId))return {...base,canResolve:false,reason:'duplicate-flip-event'};
  const cardId=options.summonerOfIllusionsCardId??SUMMONER_OF_ILLUSIONS_ID;assertPasscode(cardId);
  if((options.negatedSourceUids??[]).includes(event.sourceUid))return {...base,canResolve:false,reason:'source-negated'};
  const source=duel.core.players[event.controllerTeam].monsters.find(card=>card.uid===event.sourceUid);
  if(!source)return {...base,canResolve:false,reason:'source-not-found'};
  if(source.id!==cardId)return {...base,canResolve:false,reason:'source-not-summoner'};
  if(source.faceUp!==true)return {...base,canResolve:false,reason:'source-not-face-up'};
  assertBinding(event.sourceBinding,event.sourceUid,'monsters');
  if(!bindingValidReadOnly(duel,event.sourceBinding))return {...base,canResolve:false,reason:'stale-source-binding'};
  const tribute=duel.core.players[event.controllerTeam].monsters.find(card=>card.uid===event.tributeUid);
  if(!tribute)return {...base,canResolve:false,reason:'tribute-not-found'};
  if(tribute.uid===source.uid)return {...base,canResolve:false,reason:'cannot-tribute-source'};
  assertBinding(event.tributeBinding,event.tributeUid,'monsters');
  if(!bindingValidReadOnly(duel,event.tributeBinding))return {...base,canResolve:false,reason:'stale-tribute-binding'};
  const activeSeat=duel.active[event.controllerTeam] as Seat,holder=physicalHolder(duel,activeSeat);
  const fusion=holder?.extra?.find(card=>card.uid===event.fusionUid);
  if(!fusion)return {...base,canResolve:false,reason:'fusion-not-in-active-extra'};
  assertBinding(event.fusionBinding,event.fusionUid,'extra');
  if(!bindingValidReadOnly(duel,event.fusionBinding))return {...base,canResolve:false,reason:'stale-fusion-binding'};
  if(!cardIsFusion(fusion.id))return {...base,canResolve:false,reason:'not-fusion'};
  const ownerSeat=physicalSeat(fusion.uid);
  if(ownerSeat===null||ownerSeat!==activeSeat)return {...base,canResolve:false,reason:'fusion-not-in-active-extra'};
  return {...base,canSummon:true,canResolve:true,reason:'ready',flipEventId:event.flipEventId,tributeUid:tribute.uid,fusionUid:fusion.uid,fusionCardId:fusion.id,ownerSeat};
}

export function createTemporaryFusionRecord(
  duel:TagDuel,plan:FusionPlanBase,summonedBinding:TargetBinding
):TemporaryFusionRecord{
  assertLpFusionSummonRules(duel);
  if(!plan?.canSummon||!plan.fusionUid||!plan.fusionCardId||plan.ownerSeat===undefined||plan.turn!==duel.core.turn)throw new Error('Plano de Fusion Summon não está pronto ou pertence a outro turno.');
  assertTeam(plan.team);assertBinding(summonedBinding,plan.fusionUid,'monsters');
  if(!bindingValidReadOnly(duel,summonedBinding))throw new Error('Binding da Fusion invocada está obsoleto.');
  const summoned=duel.core.players[plan.team].monsters.find(card=>card.uid===plan.fusionUid);
  if(!summoned||summoned.id!==plan.fusionCardId||physicalSeat(summoned.uid)!==plan.ownerSeat)throw new Error('Fusion invocada não corresponde ao plano.');
  return {recordId:plan.recordId,team:plan.team,turn:plan.turn,sourceUid:plan.sourceUid,fusionUid:plan.fusionUid,fusionCardId:plan.fusionCardId,ownerSeat:plan.ownerSeat,cleanupKind:plan.cleanupKind,binding:summonedBinding};
}

/** End Phase cleanup is a decision only; the host moves the exact card to Extra or GY. */
export function endPhaseFusionCleanupDecision(
  duel:TagDuel,record:TemporaryFusionRecord,event:FusionCleanupEvent,consumedRecordIds:readonly string[]=[]
):FusionCleanupDecision{
  assertLpFusionSummonRules(duel);
  if(!event||event.window!=='end-phase')return {action:'skip',reason:'wrong-window'};
  if(!record||typeof record.recordId!=='string'||!record.recordId||!record.fusionUid||!record.fusionCardId||!record.binding)throw new Error('Registro temporário de Fusion inválido.');
  if(!Number.isSafeInteger(event.turn)||event.turn!==record.turn||duel.core.turn!==record.turn)return {action:'skip',reason:'stale-turn',recordId:record.recordId};
  if(consumedRecordIds.includes(record.recordId))return {action:'skip',reason:'already-consumed',recordId:record.recordId};
  assertTeam(record.team);assertBinding(record.binding,record.fusionUid,'monsters');
  if(!bindingValidReadOnly(duel,record.binding))return {action:'skip',reason:'stale-fusion-binding',recordId:record.recordId};
  const fusion=duel.core.players[record.team].monsters.find(card=>card.uid===record.fusionUid);
  if(!fusion)return {action:'skip',reason:'fusion-not-on-team-field',recordId:record.recordId};
  if(fusion.id!==record.fusionCardId)return {action:'skip',reason:'fusion-card-changed',recordId:record.recordId};
  if(physicalSeat(fusion.uid)!==record.ownerSeat)return {action:'skip',reason:'owner-mismatch',recordId:record.recordId};
  if(record.cleanupKind==='return-to-extra'){
    const holder=physicalHolder(duel,record.ownerSeat);
    if(!holder||!Array.isArray(holder.extra))return {action:'skip',reason:'owner-extra-unavailable',recordId:record.recordId};
    if(holder.extra.length>=5)return {action:'skip',reason:'extra-deck-full',recordId:record.recordId};
    return {action:'return-to-extra',reason:'ready',team:record.team,ownerSeat:record.ownerSeat,uid:record.fusionUid,cardId:record.fusionCardId,recordId:record.recordId};
  }
  if(record.cleanupKind==='destroy-to-grave')return {action:'destroy-to-grave',reason:'ready',team:record.team,ownerSeat:record.ownerSeat,uid:record.fusionUid,cardId:record.fusionCardId,recordId:record.recordId};
  throw new Error('Tipo de cleanup temporário inválido.');
}
