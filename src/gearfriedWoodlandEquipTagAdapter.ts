import type {Backrow,Monster} from './duelEngine';
import type {TargetBinding} from './cardLifetime';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard,getEffect} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const GEARFRIED_THE_IRON_KNIGHT_ID='00423705';
export const GEARFRIED_THE_IRON_KNIGHT_KONAMI_CID=5059;
export const WOODLAND_SPRITE_ID='06979239';
export const WOODLAND_SPRITE_KONAMI_CID=5032;
export type EquipEffect='gearfried'|'woodlandSprite';
export type EquipCardInfo={kind:'equip'};
export type EquipMonsterInfo={kind:'monster';effect:EquipEffect};
export type EquipCardLookup=(id:string)=>EquipCardInfo|EquipMonsterInfo|undefined;
export type EquipTeam=0|1;
export type EquipSeat=0|1|2|3;
type PhysicalCard={uid:string;id:string;entityKind?:string;[key:string]:unknown};
type LocatedMonster={team:EquipTeam;monster:Monster};
type LocatedBackrow={team:EquipTeam;card:Backrow};
type EquipBinding={
 uid:string;id:string;binding:TargetBinding;ownerSeat:EquipSeat;ownerTeam:EquipTeam;controllerTeam:EquipTeam
};
type GearfriedPlan={
 eventId:string;sourceUid:string;sourceTeam:EquipTeam;sourceSeat:EquipSeat;sourceBinding:TargetBinding;
 turn:number;equips:EquipBinding[]
};
type WoodlandPlan={
 activationId:string;sourceUid:string;sourceTeam:EquipTeam;sourceSeat:EquipSeat;sourceBinding:TargetBinding;
 activeSeat:EquipSeat;turn:number;equip:EquipBinding;damageTeam:EquipTeam
};
export type GearfriedActivation={eventId:string;sourceUid:string;turn:number;equippedUids:string[];replayed:boolean};
export type GearfriedDestroyDecision={uid:string;id:string;ownerSeat:EquipSeat;ownerTeam:EquipTeam;controllerTeam:EquipTeam};
export type GearfriedResolution={
 eventId:string;sourceUid:string;status:'destroy-decisions'|'no-valid-equips'|'activation-negated'|'effect-negated'|'source-left-field';
 destroy:GearfriedDestroyDecision[];replayed:boolean
};
export type WoodlandActivation={
 activationId:string;sourceUid:string;equipUid:string;turn:number;sourceTeam:EquipTeam;activeSeat:EquipSeat;
 costOwnerSeat:EquipSeat;costOwnerTeam:EquipTeam;costControllerTeam:EquipTeam;damageTeam:EquipTeam;replayed:boolean
};
export type WoodlandCostReceipt={
 activationId:string;equipUid:string;ownerSeat:EquipSeat;ownerTeam:EquipTeam;replayed:boolean
};
export type WoodlandResolution={
 activationId:string;sourceUid:string;status:'damage'|'cost-unpaid'|'activation-negated'|'effect-negated';
 damage:number;damageTeam?:EquipTeam;winner:EquipTeam|null;replayed:boolean
};
export type GearfriedWoodlandSession={
 duel:TagDuel;inventory:Record<string,string>;
 gearfriedPending:Record<string,GearfriedPlan>;gearfriedActivations:Record<string,GearfriedActivation>;
 gearfriedResolved:Record<string,GearfriedResolution>;
 woodlandPending:Record<string,WoodlandPlan>;woodlandActivations:Record<string,WoodlandActivation>;
 woodlandCosts:Record<string,WoodlandCostReceipt>;woodlandResolved:Record<string,WoodlandResolution>
};
const isTeam=(value:unknown):value is EquipTeam=>value===0||value===1;
const isSeat=(value:unknown):value is EquipSeat=>typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=3;
function assertId(value:unknown,label:string,max=128):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>max||!/^[a-zA-Z0-9:_-]+$/.test(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):EquipSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido: '+uid);
 return Number(match[1]) as EquipSeat;
}
function teamForSeat(seat:EquipSeat):EquipTeam{return (seat%2) as EquipTeam;}
function clone<T>(value:T):T{return structuredClone(value);}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||duel.core.players.length!==2||
  duel.members.length!==4||duel.active.length!==2||!duel.core.teamRotation||
  !Array.isArray(duel.core.chain)||!duel.reserves)throw new Error('O adapter exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
}
function cardIsFusion(id:string):boolean{
 const card=engineCard(id);
 return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}
function inventorySnapshot(duel:TagDuel):Record<string,string>{
 const result:Record<string,string>={};
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  physicalSeat(card.uid);
  if(Object.hasOwn(result,card.uid))throw new Error('UID físico duplicado: '+card.uid);
  result[card.uid]=card.id;
 }
 return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b)));
}
function assertSameInventory(before:Record<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('O adapter alterou a quantidade ou identidade física das cartas.');
}
/** The Field Zone is separate. Hand size is deliberately checked only by the active player's End Phase. */
export function assertGearfriedWoodlandTagRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(cardIsFusion(card.id))extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones.');
  if(!Number.isFinite(player.lp))throw new Error('LP compartilhado inválido.');
 }
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster)return {team,monster};
 }
 return undefined;
}
function findBackrow(duel:TagDuel,uid:string):LocatedBackrow|undefined{
 for(const team of [0,1] as const){
  const card=duel.core.players[team].backrow.find(item=>item.uid===uid);
  if(card)return {team,card};
 }
 return undefined;
}
function findGrave(duel:TagDuel,team:EquipTeam,uid:string):PhysicalCard|undefined{
 return duel.core.players[team].grave.find(card=>card.uid===uid) as PhysicalCard|undefined;
}
function monsterBinding(duel:TagDuel,uid:string):TargetBinding{
 const binding=bindTarget(duel.core,uid);
 if(!binding||binding.zone!=='monsters')throw new Error('Binding físico da Monster Zone ausente.');
 return binding;
}
function backrowBinding(duel:TagDuel,uid:string):TargetBinding{
 const binding=bindTarget(duel.core,uid);
 if(!binding||binding.zone!=='backrow')throw new Error('Binding físico da Spell/Trap Zone ausente.');
 return binding;
}
function sourceRule(lookup:EquipCardLookup,duel:TagDuel,uid:string,effect:EquipEffect):{
 team:EquipTeam;monster:Monster;seat:EquipSeat;binding:TargetBinding
}{
 const found=findMonster(duel,uid);
 if(!found||!found.monster.faceUp)throw new Error('A fonte deve estar face-up em uma Monster Zone.');
 const info=lookup(found.monster.id);
 if(info?.kind!=='monster'||info.effect!==effect)throw new Error('A identidade da fonte não corresponde ao efeito esperado.');
 return {team:found.team,monster:found.monster,seat:physicalSeat(uid),binding:monsterBinding(duel,uid)};
}
function equipBinding(lookup:EquipCardLookup,duel:TagDuel,uid:string,targetUid:string):EquipBinding{
 const found=findBackrow(duel,uid);
 if(!found||!found.card.faceUp||found.card.equippedTo!==targetUid||lookup(found.card.id)?.kind!=='equip'){
  throw new Error('A carta informada não é uma Equip Card face-up equipada à fonte.');
 }
 const ownerSeat=physicalSeat(uid);
 return {uid,id:found.card.id,binding:backrowBinding(duel,uid),ownerSeat,ownerTeam:teamForSeat(ownerSeat),controllerTeam:found.team};
}
function sourceStillFaceUp(duel:TagDuel,uid:string,binding:TargetBinding):LocatedMonster|undefined{
 if(binding.zone!=='monsters'||!targetBindingValid(duel.core,binding))return;
 const found=findMonster(duel,uid);
 return found?.monster.faceUp?found:undefined;
}
function equipStillAttached(lookup:EquipCardLookup,duel:TagDuel,sourceUid:string,equip:EquipBinding):boolean{
 if(equip.binding.zone!=='backrow'||!targetBindingValid(duel.core,equip.binding))return false;
 const found=findBackrow(duel,equip.uid);
 return !!found&&found.card.id===equip.id&&found.card.faceUp&&found.card.equippedTo===sourceUid&&lookup(found.card.id)?.kind==='equip';
}
function assertActivationWindow(duel:TagDuel,team:EquipTeam,activeSeat:EquipSeat):void{
 const core=duel.core;
 if(!isSeat(activeSeat)||duel.cursor!==activeSeat||duel.active[team]!==activeSeat||
  core.current!==team||core.priority!==team||core.phase!=='main'||core.resume!=='main'||
  core.pending.kind!=='none'||core.chain.length!==0){
  throw new Error('O efeito só pode ser ativado na Main Phase aberta do assento ativo.');
 }
}
function assertSession(session:GearfriedWoodlandSession):void{
 if(!session||!session.duel||!session.inventory||!session.gearfriedPending||!session.gearfriedActivations||
  !session.gearfriedResolved||!session.woodlandPending||!session.woodlandActivations||
  !session.woodlandCosts||!session.woodlandResolved)throw new Error('Sessão Gearfried/Woodland inválida.');
 assertGearfriedWoodlandTagRules(session.duel);
 assertSameInventory(session.inventory,session.duel);
}
function sameGearfriedFacts(a:GearfriedActivation,b:{sourceUid:string;equippedUids:string[]}):boolean{
 return a.sourceUid===b.sourceUid&&JSON.stringify([...a.equippedUids].sort())===JSON.stringify([...b.equippedUids].sort());
}
function sameWoodlandFacts(a:WoodlandActivation,b:{sourceUid:string;equipUid:string;activeSeat:EquipSeat}):boolean{
 return a.sourceUid===b.sourceUid&&a.equipUid===b.equipUid&&a.activeSeat===b.activeSeat;
}
export const defaultGearfriedWoodlandLookup:EquipCardLookup=(id)=>{
 if(id===GEARFRIED_THE_IRON_KNIGHT_ID)return {kind:'monster',effect:'gearfried'};
 if(id===WOODLAND_SPRITE_ID)return {kind:'monster',effect:'woodlandSprite'};
 if(getEffect(id)?.kind==='equip')return {kind:'equip'};
 return undefined;
};

/** Read-only TagDuel adapter. The host performs movement and LP changes from returned decisions. */
export function createGearfriedWoodlandEquipAdapter(lookup:EquipCardLookup=defaultGearfriedWoodlandLookup){
 if(typeof lookup!=='function')throw new Error('Consulta Gearfried/Woodland inválida.');
 function createSession(duel:TagDuel):GearfriedWoodlandSession{
  assertGearfriedWoodlandTagRules(duel);
  const next=clone(duel);synchronizeCardLifetimes(next.core);
  return {duel:next,inventory:inventorySnapshot(next),gearfriedPending:{},gearfriedActivations:{},gearfriedResolved:{},
   woodlandPending:{},woodlandActivations:{},woodlandCosts:{},woodlandResolved:{}};
 }
 /** Capture the exact Equip Cards from the successful equip event; either team may have equipped them. */
 function planGearfriedEquipTrigger(session:GearfriedWoodlandSession,eventId:string,sourceUid:string,equippedUids:string[]):GearfriedActivation{
  assertSession(session);assertId(eventId,'ID do evento');assertId(sourceUid,'UID da fonte');
  if(!Array.isArray(equippedUids)||equippedUids.length<1||equippedUids.length>3||
   new Set(equippedUids).size!==equippedUids.length)throw new Error('O evento deve conter de uma a três Equip Cards únicas.');
  const previous=session.gearfriedActivations[eventId];
  if(previous){
   if(!sameGearfriedFacts(previous,{sourceUid,equippedUids}))throw new Error('ID de evento reutilizado com fatos diferentes.');
   return {...previous,replayed:true};
  }
  const source=sourceRule(lookup,session.duel,sourceUid,'gearfried');
  const equips=equippedUids.map(uid=>equipBinding(lookup,session.duel,uid,sourceUid));
  const plan:GearfriedPlan={eventId,sourceUid,sourceTeam:source.team,sourceSeat:source.seat,sourceBinding:source.binding,
   turn:session.duel.core.turn,equips};
  const receipt:GearfriedActivation={eventId,sourceUid,turn:plan.turn,equippedUids:[...equippedUids].sort(),replayed:false};
  session.gearfriedPending[eventId]=plan;session.gearfriedActivations[eventId]=receipt;
  assertSession(session);return {...receipt};
 }
 function resolveGearfriedEquipTrigger(session:GearfriedWoodlandSession,eventId:string,options:{
  activationNegated?:boolean;effectNegated?:boolean
 }={}):GearfriedResolution{
  assertSession(session);assertId(eventId,'ID do evento');
  const previous=session.gearfriedResolved[eventId];if(previous)return {...previous,replayed:true};
  const plan=session.gearfriedPending[eventId];if(!plan)throw new Error('Evento Gearfried não encontrado.');
  let status:GearfriedResolution['status'],destroy:GearfriedDestroyDecision[]=[];
  if(options.activationNegated)status='activation-negated';
  else if(options.effectNegated)status='effect-negated';
  else if(!sourceStillFaceUp(session.duel,plan.sourceUid,plan.sourceBinding))status='source-left-field';
  else{
   destroy=plan.equips.filter(equip=>equipStillAttached(lookup,session.duel,plan.sourceUid,equip))
    .map(equip=>({uid:equip.uid,id:equip.id,ownerSeat:equip.ownerSeat,ownerTeam:equip.ownerTeam,controllerTeam:equip.controllerTeam}));
   status=destroy.length?'destroy-decisions':'no-valid-equips';
  }
  const result:GearfriedResolution={eventId,sourceUid:plan.sourceUid,status,destroy,replayed:false};
  delete session.gearfriedPending[eventId];session.gearfriedResolved[eventId]=result;
  assertSession(session);return clone(result);
 }
 /** Woodland Sprite has no once-per-turn clause; each distinct equipped card may be paid once per activation. */
 function activateWoodlandSprite(session:GearfriedWoodlandSession,activationId:string,sourceUid:string,
  activeSeat:EquipSeat,equipUid:string):WoodlandActivation{
  assertSession(session);assertId(activationId,'ID de ativação');assertId(sourceUid,'UID da fonte');assertId(equipUid,'UID da Equip Card');
  const previous=session.woodlandActivations[activationId];
  if(previous){
   if(!sameWoodlandFacts(previous,{sourceUid,equipUid,activeSeat}))throw new Error('ID de ativação reutilizado com fatos diferentes.');
   return {...previous,replayed:true};
  }
  const source=sourceRule(lookup,session.duel,sourceUid,'woodlandSprite');
  assertActivationWindow(session.duel,source.team,activeSeat);
  const equip=equipBinding(lookup,session.duel,equipUid,sourceUid);
  const plan:WoodlandPlan={activationId,sourceUid,sourceTeam:source.team,sourceSeat:source.seat,
   sourceBinding:source.binding,activeSeat,turn:session.duel.core.turn,equip,damageTeam:(1-source.team) as EquipTeam};
  const receipt:WoodlandActivation={activationId,sourceUid,equipUid,turn:plan.turn,sourceTeam:source.team,
   activeSeat,costOwnerSeat:equip.ownerSeat,costOwnerTeam:equip.ownerTeam,costControllerTeam:equip.controllerTeam,
   damageTeam:plan.damageTeam,replayed:false};
  session.woodlandPending[activationId]=plan;session.woodlandActivations[activationId]=receipt;
  assertSession(session);return {...receipt};
 }
 /** The host calls this after moving the cost to the physical owner's shared team GY. */
 function recordWoodlandCostPayment(session:GearfriedWoodlandSession,activationId:string):WoodlandCostReceipt{
  assertSession(session);assertId(activationId,'ID de ativação');
  const previous=session.woodlandCosts[activationId];
  if(previous)return {...previous,replayed:true};
  const plan=session.woodlandPending[activationId];if(!plan)throw new Error('Ativação Woodland não encontrada.');
  if(findBackrow(session.duel,plan.equip.uid)||!findGrave(session.duel,plan.equip.ownerTeam,plan.equip.uid)){
   throw new Error('O custo precisa estar no Cemitério compartilhado da equipe proprietária física.');
  }
  const receipt:WoodlandCostReceipt={activationId,equipUid:plan.equip.uid,ownerSeat:plan.equip.ownerSeat,
   ownerTeam:plan.equip.ownerTeam,replayed:false};
  session.woodlandCosts[activationId]=receipt;assertSession(session);return {...receipt};
 }
 function resolveWoodlandSprite(session:GearfriedWoodlandSession,activationId:string,options:{
  activationNegated?:boolean;effectNegated?:boolean
 }={}):WoodlandResolution{
  assertSession(session);assertId(activationId,'ID de ativação');
  const previous=session.woodlandResolved[activationId];if(previous)return {...previous,replayed:true};
  const plan=session.woodlandPending[activationId];if(!plan)throw new Error('Ativação Woodland não encontrada.');
  let status:WoodlandResolution['status'];
  if(!session.woodlandCosts[activationId])status='cost-unpaid';
  else if(options.activationNegated)status='activation-negated';
  else if(options.effectNegated)status='effect-negated';
  else status='damage';
  const damage=status==='damage'?500:0;
  const winner=status==='damage'&&session.duel.core.players[plan.damageTeam].lp-damage<=0?plan.sourceTeam:null;
  const result:WoodlandResolution={activationId,sourceUid:plan.sourceUid,status,damage,
   ...(damage?{damageTeam:plan.damageTeam}:{}),winner,replayed:false};
  delete session.woodlandPending[activationId];session.woodlandResolved[activationId]=result;
  assertSession(session);return {...result};
 }
 return {createSession,planGearfriedEquipTrigger,resolveGearfriedEquipTrigger,
  activateWoodlandSprite,recordWoodlandCostPayment,resolveWoodlandSprite};
}
