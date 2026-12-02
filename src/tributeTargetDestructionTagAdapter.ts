import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import type {Monster} from './duelEngine';
import {monsterEffectsNegated} from './continuousEffects';
import {sendMonsterToGrave} from './monsterExit';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';

export const EXILED_FORCE_ID='74131780';
export const ZABORG_THE_THUNDER_MONARCH_ID='51945556';
export const MOBIUS_THE_FROST_MONARCH_ID='04929256';
export type TributeDestructionEffect='exiledForce'|'zaborg'|'mobius';
export type TributeDestructionTeam=0|1;
export type TributeDestructionSeat=0|1|2|3;
export type TributeDestructionTarget={
 uid:string;team:TributeDestructionTeam;ownerSeat:TributeDestructionSeat;zone:'monster'|'backrow'|'field';binding:TargetBinding;
};
export type TributeDestructionCardInfo={kind:'monster';effect:TributeDestructionEffect};
export type TributeDestructionLookup=(id:string)=>TributeDestructionCardInfo|undefined;
export type TributeSummonEvent={
 eventId:string;sequence:number;turn:number;actorSeat:TributeDestructionSeat;
 sourceUid:string;sourceBinding:TargetBinding;
 phaseType:'tribute-summon';summonType:'tribute';
};
export type TributeDestructionPlan={
 activationId:string;effect:TributeDestructionEffect;sourceUid:string;
 sourceOwnerSeat:TributeDestructionSeat;actorSeat:TributeDestructionSeat;
 controllerTeam:TributeDestructionTeam;turn:number;targetOptions:TributeDestructionTarget[];
 costPaid:boolean;eventId?:string;sequence?:number;selectedTargets?:string[];
};
export type TributeDestructionResolution={
 activationId:string;effect:TributeDestructionEffect;sourceUid:string;
 sourceOwnerSeat:TributeDestructionSeat;controllerTeam:TributeDestructionTeam;
 targetUid:string;targetOwnerSeat:TributeDestructionSeat;targetTeam:TributeDestructionTeam;
 turn:number;costPaid:boolean;
 status:'destroyed'|'target-lost'|'activation-negated'|'duplicate';
 originalStatus?:'destroyed'|'target-lost'|'activation-negated';replayed?:true;
};
export type MobiusResolution={
 activationId:string;effect:'mobius';sourceUid:string;sourceOwnerSeat:TributeDestructionSeat;
 controllerTeam:TributeDestructionTeam;turn:number;costPaid:false;selectedTargets:string[];
 destroyedUids:string[];lostUids:string[];status:'destroyed'|'partial'|'target-lost'|'activation-negated'|'duplicate';
 originalStatus?:'destroyed'|'partial'|'target-lost'|'activation-negated';replayed?:true;
};
export type TributeDestructionSession={
 duel:TagDuel;pending:Record<string,TributeDestructionPlan>;
 resolved:Record<string,TributeDestructionResolution>;mobiusResolved:Record<string,MobiusResolution>;
 eventReceipts:Record<string,string>;
};
export const defaultTributeDestructionLookup:TributeDestructionLookup=(id)=>{
 if(id===EXILED_FORCE_ID)return {kind:'monster',effect:'exiledForce'};
 if(id===ZABORG_THE_THUNDER_MONARCH_ID)return {kind:'monster',effect:'zaborg'};
 if(id===MOBIUS_THE_FROST_MONARCH_ID)return {kind:'monster',effect:'mobius'};
 return undefined;
};
function validTeam(value:unknown):value is TributeDestructionTeam{return value===0||value===1;}
function physicalSeat(uid:string):TributeDestructionSeat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as TributeDestructionSeat:null;
}
function validId(value:unknown):value is string{
 return typeof value==='string'&&value.trim().length>0&&value.length<=128&&/^[-a-zA-Z0-9:_]+$/.test(value);
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||!Array.isArray(duel.core.players)||
  duel.core.players.length!==2||!Array.isArray(duel.active)||duel.active.length!==2||
  !Array.isArray(duel.members)||duel.members.length!==4||!duel.reserves||
  !duel.core.teamRotation||!Array.isArray(duel.core.chain)){
  throw new Error('O adapter exige um TagDuel clássico 2v2 válido.');
 }
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const cards=tagInventory(duel).filter(card=>card.entityKind!=='token'),result=new Map<string,string>();
 for(const card of cards){
  if(result.has(card.uid))throw new Error('UID físico duplicado: '+card.uid);
  if(physicalSeat(card.uid)===null)throw new Error('UID físico 2v2 inválido: '+card.uid);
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
function assertSameInventory(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O adapter alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O adapter alterou a identidade física: '+uid);
}
function assertHandsUnchanged(before:string[],duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(handSnapshot(duel)))throw new Error('O adapter alterou uma mão privada.');
}
export function assertTributeTargetDestructionRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||
  rules.handCheck!=='end'||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5 são obrigatórios.');
 }
 const extraUids=new Set<string>(),extra=[0,0,0,0],main=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Mais de três Monster Zones na equipe.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones na equipe.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const [uid,id] of inventorySnapshot(duel)){
  const seat=physicalSeat(uid);
  if(seat===null)throw new Error('Carta sem proprietário físico.');
  if(extraUids.has(uid)||!!getDuelCard(id)?.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)
   throw new Error('Deck principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)
   throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 // A Field Zone é independente das três Spell/Trap Zones.
}
function assertSession(session:TributeDestructionSession):void{
 if(!session||!session.duel||!session.pending||!session.resolved||!session.mobiusResolved||!session.eventReceipts||
  typeof session.pending!=='object'||typeof session.resolved!=='object'||typeof session.mobiusResolved!=='object'||typeof session.eventReceipts!=='object'){
  throw new Error('Sessão de destruição por Tributo inválida.');
 }
 assertTagDuel(session.duel);
 assertTributeTargetDestructionRules(session.duel);
}
function findMonster(duel:TagDuel,team:TributeDestructionTeam,uid:string):Monster|undefined{
 return duel.core.players[team].monsters.find(monster=>monster.uid===uid);
}
function targetOptions(duel:TagDuel,excludeUid?:string):TributeDestructionTarget[]{
 const result:TributeDestructionTarget[]=[];
 duel.core.players.forEach((player,teamIndex)=>{
  for(const monster of player.monsters){
   if(monster.uid===excludeUid)continue;
   const ownerSeat=physicalSeat(monster.uid),binding=bindTarget(duel.core,monster.uid);
   if(ownerSeat===null||!binding||binding.zone!=='monsters')throw new Error('Alvo sem identidade física ou binding válido.');
   result.push({uid:monster.uid,team:teamIndex as TributeDestructionTeam,ownerSeat,zone:'monster',binding});
  }
 });
 return result;
}
function backrowTargetOptions(duel:TagDuel):TributeDestructionTarget[]{
 const result:TributeDestructionTarget[]=[];
 duel.core.players.forEach((player,teamIndex)=>{
  for(const card of player.backrow){
   const ownerSeat=physicalSeat(card.uid),binding=bindTarget(duel.core,card.uid);
   if(ownerSeat===null||!binding||binding.zone!=='backrow')throw new Error('Alvo de Backrow sem identidade física ou binding válido.');
   result.push({uid:card.uid,team:teamIndex as TributeDestructionTeam,ownerSeat,zone:'backrow',binding});
  }
  if(player.field){
   const card=player.field,ownerSeat=physicalSeat(card.uid),binding=bindTarget(duel.core,card.uid);
   if(ownerSeat===null||!binding||binding.zone!=='field')throw new Error('Alvo de Field Zone sem identidade física ou binding válido.');
   result.push({uid:card.uid,team:teamIndex as TributeDestructionTeam,ownerSeat,zone:'field',binding});
  }
 });
 return result;
}
function locateBackrowTarget(duel:TagDuel,team:TributeDestructionTeam,uid:string):'backrow'|'field'|null{
 const player=duel.core.players[team];
 if(player.backrow.some(card=>card.uid===uid))return 'backrow';
 if(player.field?.uid===uid)return 'field';
 return null;
}
function mobiusTargetStillValid(duel:TagDuel,plan:TributeDestructionPlan,uid:string):TributeDestructionTarget|null{
 const planned=plan.targetOptions.find(target=>target.uid===uid);
 if(!planned||(planned.zone!=='backrow'&&planned.zone!=='field')||
  planned.binding.zone!==planned.zone||!targetBindingValid(duel.core,planned.binding))return null;
 const team=duel.core.players.findIndex(player=>player.backrow.some(card=>card.uid===uid)||player.field?.uid===uid);
 if(team!==planned.team||locateBackrowTarget(duel,planned.team,uid)!==planned.zone)return null;
 return planned;
}
function sendSpellTrapToPhysicalOwnerGrave(duel:TagDuel,uid:string):boolean{
 for(const player of duel.core.players){
  const index=player.backrow.findIndex(card=>card.uid===uid);
  if(index>=0){
   const [card]=player.backrow.splice(index,1),ownerSeat=physicalSeat(card.uid);
   if(ownerSeat===null)throw new Error('Carta Spell/Trap sem proprietário físico.');
   duel.core.players[ownerSeat%2].grave.push({uid:card.uid,id:card.id});
   synchronizeCardLifetimes(duel.core);
   return true;
  }
  if(player.field?.uid===uid){
   const card=player.field;player.field=null;
   const ownerSeat=physicalSeat(card.uid);
   if(ownerSeat===null)throw new Error('Carta de Campo sem proprietário físico.');
   duel.core.players[ownerSeat%2].grave.push({uid:card.uid,id:card.id});
   synchronizeCardLifetimes(duel.core);
   return true;
  }
 }
 return false;
}
function validMainWindow(duel:TagDuel,actorSeat:number):TributeDestructionTeam{
 const team=duel.core.current;
 if(!validTeam(team)||duel.core.phase!=='main'||duel.core.pending.kind!=='none'||
  duel.core.priority!==team||duel.core.chain.length!==0||duel.core.choice||
  duel.core.turnEnding||duel.core.damageStep||!Number.isInteger(actorSeat)||actorSeat<0||actorSeat>3||
  duel.active[team]!==actorSeat){
  throw new Error('O efeito de Exiled Force exige o participante ativo na Main Phase.');
 }
 return team;
}
function assertTargetStillValid(duel:TagDuel,plan:TributeDestructionPlan,selectedUid:string):TributeDestructionTarget|null{
 const planned=plan.targetOptions.find(target=>target.uid===selectedUid);
 if(!planned||planned.zone!=='monster'||planned.binding.zone!=='monsters'||!targetBindingValid(duel.core,planned.binding))return null;
 const team=duel.core.players.findIndex(player=>player.monsters.some(monster=>monster.uid===selectedUid));
 if(team!==planned.team)return null;
 return planned;
}
export function createTributeTargetDestructionAdapter(lookup:TributeDestructionLookup=defaultTributeDestructionLookup,isNegated:(duel:TagDuel,sourceUid:string)=>boolean=(duel,uid)=>monsterEffectsNegated(duel.core,uid)){
 if(typeof lookup!=='function')throw new Error('Consulta de cartas inválida.');
 function createSession(duel:TagDuel):TributeDestructionSession{
  assertTagDuel(duel);assertTributeTargetDestructionRules(duel);
  return {duel:structuredClone(duel),pending:{},resolved:{},mobiusResolved:{},eventReceipts:{}};
 }
 function prepareExiledForce(session:TributeDestructionSession,actorSeat:number,sourceUid:string,activationId:string):TributeDestructionPlan{
  assertSession(session);
  if(!validId(activationId)||typeof sourceUid!=='string'||!sourceUid||
   Object.hasOwn(session.pending,activationId)||Object.hasOwn(session.resolved,activationId)||Object.hasOwn(session.mobiusResolved,activationId)){
   throw new Error('Ativação de Exiled Force inválida ou duplicada.');
  }
  const duel=session.duel,team=validMainWindow(duel,actorSeat),source=findMonster(duel,team,sourceUid);
  if(!source||source.entityKind==='token'||!source.faceUp||lookup(source.id)?.effect!=='exiledForce')
   throw new Error('A fonte precisa ser Exiled Force face-up controlada pela equipe ativa.');
  if(isNegated(duel,sourceUid))throw new Error('O efeito de Exiled Force está negado.');
  const options=targetOptions(duel,sourceUid);
  if(!options.length)throw new Error('Exiled Force não pode ativar sem outro monstro-alvo no campo.');
  const sourceOwnerSeat=physicalSeat(sourceUid);
  if(sourceOwnerSeat===null)throw new Error('UID físico da fonte inválido.');
  const before=inventorySnapshot(duel),handsBefore=handSnapshot(duel),working=structuredClone(duel);
  if(!sendMonsterToGrave(working.core,sourceUid,false,'tribute'))
   throw new Error('O custo de Tributo de Exiled Force não pôde ser pago.');
  const plan:TributeDestructionPlan={
   activationId,effect:'exiledForce',sourceUid,sourceOwnerSeat,actorSeat:actorSeat as TributeDestructionSeat,
   controllerTeam:team,turn:working.core.turn,targetOptions:options,costPaid:true
  };
  session.duel=working;session.pending[activationId]=structuredClone(plan);
  assertSameInventory(before,session.duel);assertHandsUnchanged(handsBefore,session.duel);
  assertSession(session);
  return structuredClone(plan);
 }
 function prepareZaborgTributeSummon(session:TributeDestructionSession,event:TributeSummonEvent,activationId:string):TributeDestructionPlan{
  assertSession(session);
  if(!event||!validId(event.eventId)||!validId(activationId)||!Number.isSafeInteger(event.sequence)||event.sequence<1||
   !Number.isInteger(event.turn)||!Number.isInteger(event.actorSeat)||event.actorSeat<0||event.actorSeat>3||
   typeof event.sourceUid!=='string'||!event.sourceUid||
   Object.hasOwn(session.pending,activationId)||Object.hasOwn(session.resolved,activationId)||Object.hasOwn(session.mobiusResolved,activationId)||
   Object.hasOwn(session.eventReceipts,event.eventId)){
   throw new Error('Evento de Tribute Summon inválido ou duplicado.');
  }
  const duel=session.duel,core=duel.core,pending=core.pending;
  if((core.phase!=='response'&&core.phase!=='choice')||pending.kind!=='summon'||!pending.triggersQueued||
   core.turnEnding||core.damageStep||!validTeam(pending.actor)||core.current!==pending.actor||
   duel.active[pending.actor]!==event.actorSeat||pending.card!==event.sourceUid||
   event.turn!==core.turn||event.phaseType!=='tribute-summon'||event.summonType!=='tribute'||
   event.sourceBinding?.uid!==event.sourceUid||event.sourceBinding.zone!=='monsters'||
   !targetBindingValid(core,event.sourceBinding)){
   throw new Error('O evento não representa um Tribute Summon ativo e vinculado.');
  }
  const team=pending.actor as TributeDestructionTeam,source=findMonster(duel,team,event.sourceUid);
  if(!source||source.entityKind==='token'||!source.faceUp||source.id!==pending.id||
   source.lastSummonedTurn!==core.turn||source.changed!==core.turn||
   lookup(source.id)?.effect!=='zaborg'){
   throw new Error('A fonte não é Zaborg face-up recém-Invocado por Tributo.');
  }
  if(isNegated(duel,source.uid))throw new Error('O efeito de Zaborg está negado.');
  const options=targetOptions(duel);
  if(!options.length)throw new Error('Zaborg não encontrou monstro-alvo no campo.');
  const sourceOwnerSeat=physicalSeat(source.uid);
  if(sourceOwnerSeat===null)throw new Error('UID físico de Zaborg inválido.');
  const plan:TributeDestructionPlan={
   activationId,effect:'zaborg',sourceUid:source.uid,sourceOwnerSeat,actorSeat:event.actorSeat,
   controllerTeam:team,turn:core.turn,targetOptions:options,costPaid:false,
   eventId:event.eventId,sequence:event.sequence
  };
  session.pending[activationId]=structuredClone(plan);
  session.eventReceipts[event.eventId]=activationId;
  return structuredClone(plan);
 }
 function resolveTargetedDestruction(session:TributeDestructionSession,activationId:string,selectedUid:string,activationNegated=false):TributeDestructionResolution{
  assertSession(session);
  const previous=session.resolved[activationId];
  if(previous){
   const originalStatus=previous.status==='duplicate'?previous.originalStatus:previous.status;
   if(!originalStatus)throw new Error('Recibo de resolução duplicada sem status original.');
   return {...structuredClone(previous),status:'duplicate',originalStatus,replayed:true};
  }
  const plan=session.pending[activationId];
  if(!plan||plan.effect==='mobius'||typeof selectedUid!=='string'||!selectedUid||
   !plan.targetOptions.some(target=>target.uid===selectedUid)||typeof activationNegated!=='boolean'){
   throw new Error('A resolução exige uma ativação pendente e um alvo anunciado.');
  }
  const working=structuredClone(session.duel),before=inventorySnapshot(working),handsBefore=handSnapshot(working);
  const target=plan.targetOptions.find(item=>item.uid===selectedUid)!;
  let status:TributeDestructionResolution['status']='target-lost';
  if(activationNegated)status='activation-negated';
  else{
   const current=assertTargetStillValid(working,plan,selectedUid);
   if(current&&sendMonsterToGrave(working.core,selectedUid,false,'destroy'))status='destroyed';
  }
  const result:TributeDestructionResolution={
   activationId,effect:plan.effect,sourceUid:plan.sourceUid,sourceOwnerSeat:plan.sourceOwnerSeat,
   controllerTeam:plan.controllerTeam,targetUid:selectedUid,targetOwnerSeat:target.ownerSeat,
   targetTeam:target.team,turn:plan.turn,costPaid:plan.costPaid,status
  };
  session.duel=working;delete session.pending[activationId];session.resolved[activationId]=structuredClone(result);
  assertSameInventory(before,session.duel);assertHandsUnchanged(handsBefore,session.duel);
  assertSession(session);
  return structuredClone(result);
 }
 function prepareMobiusTributeSummon(session:TributeDestructionSession,event:TributeSummonEvent,activationId:string,selectedUids:string[]):TributeDestructionPlan{
  assertSession(session);
  if(!event||!validId(event.eventId)||!validId(activationId)||!Number.isSafeInteger(event.sequence)||event.sequence<1||
   !Number.isInteger(event.turn)||!Number.isInteger(event.actorSeat)||event.actorSeat<0||event.actorSeat>3||
   typeof event.sourceUid!=='string'||!event.sourceUid||!Array.isArray(selectedUids)||
   selectedUids.length<1||selectedUids.length>2||new Set(selectedUids).size!==selectedUids.length||
   Object.hasOwn(session.pending,activationId)||Object.hasOwn(session.resolved,activationId)||
   Object.hasOwn(session.mobiusResolved,activationId)||Object.hasOwn(session.eventReceipts,event.eventId)){
   throw new Error('Evento de Mobius duplicado ou seleção de alvos inválida.');
  }
  const duel=session.duel,core=duel.core,pending=core.pending;
  if((core.phase!=='response'&&core.phase!=='choice')||pending.kind!=='summon'||!pending.triggersQueued||
   core.turnEnding||core.damageStep||!validTeam(pending.actor)||core.current!==pending.actor||
   duel.active[pending.actor]!==event.actorSeat||pending.card!==event.sourceUid||
   event.turn!==core.turn||event.phaseType!=='tribute-summon'||event.summonType!=='tribute'||
   event.sourceBinding?.uid!==event.sourceUid||event.sourceBinding.zone!=='monsters'||
   !targetBindingValid(core,event.sourceBinding)){
   throw new Error('O evento não representa um Tribute Summon ativo e vinculado.');
  }
  const team=pending.actor as TributeDestructionTeam,source=findMonster(duel,team,event.sourceUid);
  if(!source||source.entityKind==='token'||!source.faceUp||source.id!==pending.id||
   source.lastSummonedTurn!==core.turn||source.changed!==core.turn||
   lookup(source.id)?.effect!=='mobius'){
   throw new Error('A fonte não é Mobius face-up recém-Invocado por Tributo.');
  }
  if(isNegated(duel,source.uid))throw new Error('O efeito de Mobius está negado.');
  const options=backrowTargetOptions(duel);
  const selected=selectedUids.map(uid=>options.find(target=>target.uid===uid));
  if(selected.some(target=>!target))throw new Error('Mobius só pode selecionar Spell/Trap ou Field Zone anunciadas.');
  const sourceOwnerSeat=physicalSeat(source.uid);
  if(sourceOwnerSeat===null)throw new Error('UID físico de Mobius inválido.');
  const plan:TributeDestructionPlan={
   activationId,effect:'mobius',sourceUid:source.uid,sourceOwnerSeat,actorSeat:event.actorSeat,
   controllerTeam:team,turn:core.turn,targetOptions:options,costPaid:false,
   eventId:event.eventId,sequence:event.sequence,selectedTargets:[...selectedUids]
  };
  session.pending[activationId]=structuredClone(plan);
  session.eventReceipts[event.eventId]=activationId;
  return structuredClone(plan);
 }
 function resolveMobius(session:TributeDestructionSession,activationId:string,activationNegated=false):MobiusResolution{
  assertSession(session);
  const previous=session.mobiusResolved[activationId];
  if(previous){
   const originalStatus=previous.status==='duplicate'?previous.originalStatus:previous.status;
   if(!originalStatus)throw new Error('Recibo Mobius duplicado sem status original.');
   return {...structuredClone(previous),status:'duplicate',originalStatus,replayed:true};
  }
  if(Object.hasOwn(session.resolved,activationId))throw new Error('ID de ativação já foi usado por outra família.');
  const plan=session.pending[activationId];
  if(!plan||plan.effect!=='mobius'||!plan.selectedTargets||typeof activationNegated!=='boolean')
   throw new Error('A resolução Mobius exige uma ativação pendente.');
  const working=structuredClone(session.duel),before=inventorySnapshot(working),handsBefore=handSnapshot(working);
  const destroyedUids:string[]=[],lostUids:string[]=[];
  if(!activationNegated){
   for(const uid of plan.selectedTargets){
    const target=mobiusTargetStillValid(working,plan,uid);
    if(target&&sendSpellTrapToPhysicalOwnerGrave(working,uid))destroyedUids.push(uid);
    else lostUids.push(uid);
   }
  }
  const status:MobiusResolution['status']=activationNegated?'activation-negated':
   destroyedUids.length===plan.selectedTargets.length?'destroyed':
   destroyedUids.length>0?'partial':'target-lost';
  const result:MobiusResolution={
   activationId,effect:'mobius',sourceUid:plan.sourceUid,sourceOwnerSeat:plan.sourceOwnerSeat,
   controllerTeam:plan.controllerTeam,turn:plan.turn,costPaid:false,selectedTargets:[...plan.selectedTargets],
   destroyedUids,lostUids,status
  };
  session.duel=working;delete session.pending[activationId];session.mobiusResolved[activationId]=structuredClone(result);
  assertSameInventory(before,session.duel);assertHandsUnchanged(handsBefore,session.duel);
  assertSession(session);
  return structuredClone(result);
 }
 return {createSession,prepareExiledForce,prepareZaborgTributeSummon,prepareMobiusTributeSummon,resolveTargetedDestruction,resolveMobius};
}
