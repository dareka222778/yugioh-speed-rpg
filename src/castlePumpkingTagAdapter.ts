import type {Monster} from './duelEngine';
import type {TargetBinding} from './cardLifetime';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid} from './cardLifetime';
import {continuousModifier} from './continuousEffects';
import {rulesFor} from './rulesProfile';
import {engineCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const CASTLE_OF_DARK_ILLUSIONS_ID='00062121';
export const CASTLE_OF_DARK_ILLUSIONS_KONAMI_CID=4089;
export const PUMPKING_THE_KING_OF_GHOSTS_ID='29155212';
export const PUMPKING_THE_KING_OF_GHOSTS_KONAMI_CID=4105;

export type CastlePumpkingTeam=0|1;
export type CastlePumpkingSeat=0|1|2|3;
export type CastlePumpkingEffect='castleOfDarkIllusions'|'pumpkingTheKingOfGhosts';
export type CastlePumpkingCardInfo={
 kind:'monster';
 realCardId:string;
 effect?:CastlePumpkingEffect;
 atk?:number;
 def?:number;
 race?:string;
 monsterType?:string;
};
export type CastlePumpkingLookup=(id:string)=>CastlePumpkingCardInfo|undefined;
type LocatedMonster={team:CastlePumpkingTeam;monster:Monster};
type BonusKind='castle-flip'|'castle-standby';
type StatBonus={
 eventId:string;sourceUid:string;sourceBinding:TargetBinding;targetBinding:TargetBinding;
 kind:BonusKind;turn:number;atk:number;def:number
};
type CastleActivation={
 eventId:string;sourceUid:string;sourceBinding:TargetBinding;activatedTurn:number;
 sourceTeam:CastlePumpkingTeam;standbyCount:number;active:boolean
};
type PumpkingState={
 sourceUid:string;sourceBinding:TargetBinding;standbyCount:number;lastStandbyTurn:number
};
type FlipReceipt={
 eventId:string;sourceUid:string;sourceTeam:CastlePumpkingTeam;turn:number;
 status:'applied'|'effect-negated';targetUids:string[];atkDelta:number;defDelta:number;replayed:boolean
};
type FlipReceiptRecord={fingerprint:string;receipt:FlipReceipt};
type CastleStandbyBoost={
 sourceUid:string;standbyCount:number;targetUids:string[];atkDelta:number;defDelta:number
};
type PumpkingStandbyBoost={
 sourceUid:string;team:CastlePumpkingTeam;standbyCount:number;atkDelta:number;defDelta:number
};
export type CastlePumpkingStandbyReceipt={
 eventId:string;turn:number;team:CastlePumpkingTeam;
 castleBoosts:CastleStandbyBoost[];pumpkingBoosts:PumpkingStandbyBoost[];
 resetPumpkingUids:string[];replayed:boolean
};
type StandbyReceiptRecord={fingerprint:string;receipt:CastlePumpkingStandbyReceipt};
export type CastlePumpkingEffectiveStats={
 uid:string;team:CastlePumpkingTeam;baseAtk:number;baseDef:number;
 atk:number;def:number;atkBonus:number;defBonus:number
};
export type CastlePumpkingSession={
 duel:TagDuel;inventory:Record<string,string>;lookup:CastlePumpkingLookup;
 bonuses:Record<string,StatBonus[]>;castleActivations:Record<string,CastleActivation>;
 pumpkingStates:Record<string,PumpkingState>;
 flipReceipts:Record<string,FlipReceiptRecord>;
 standbyReceipts:Record<string,StandbyReceiptRecord>;
 standbyWindows:Record<string,string>
};

const isTeam=(v:unknown):v is CastlePumpkingTeam=>v===0||v===1;
const isSeat=(v:unknown):v is CastlePumpkingSeat=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=3;
const builtins:Record<string,CastlePumpkingCardInfo>={
 [CASTLE_OF_DARK_ILLUSIONS_ID]:{kind:'monster',realCardId:CASTLE_OF_DARK_ILLUSIONS_ID,effect:'castleOfDarkIllusions',atk:920,def:1930,race:'Fiend',monsterType:'effect'},
 [PUMPKING_THE_KING_OF_GHOSTS_ID]:{kind:'monster',realCardId:PUMPKING_THE_KING_OF_GHOSTS_ID,effect:'pumpkingTheKingOfGhosts',atk:1800,def:2000,race:'Zombie',monsterType:'effect'}
};
function assertId(v:unknown,label:string,max=128):asserts v is string{
 if(typeof v!=='string'||!v.trim()||v.length>max||!/^[a-zA-Z0-9:_-]+$/.test(v))throw new Error(label+' inválido.');
}
function clone<T>(value:T):T{return structuredClone(value);}
function physicalSeat(uid:string):CastlePumpkingSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido: '+uid);
 return Number(match[1]) as CastlePumpkingSeat;
}
function cardIsFusion(id:string):boolean{
 const card=engineCard(id) as unknown as {kind?:string;monsterType?:string;fusion?:unknown[]}|undefined;
 return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||duel.core.players.length!==2||
  duel.members.length!==4||duel.active.length!==2||!duel.core.teamRotation||
  !Array.isArray(duel.core.chain)||!duel.reserves)throw new Error('O adapter exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
}
function inventorySnapshot(duel:TagDuel):Record<string,string>{
 const result:Record<string,string>={};
 for(const card of tagInventory(duel).filter(c=>c.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(!isSeat(seat)||Object.hasOwn(result,card.uid))throw new Error('Identidade física duplicada ou inválida: '+card.uid);
  result[card.uid]=card.id;
 }
 return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b)));
}
function assertSameInventory(before:Record<string,string>,duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(inventorySnapshot(duel)))throw new Error('O adapter alterou a quantidade ou identidade física das cartas.');
}
/** Main Deck 20–30, Extra 5, 3+3 shared zones and a separate Field Zone. Hand size is checked only by the End Phase host flow. */
export function assertCastlePumpkingTagRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Regras incompatíveis: Deck 20–30, Extra 5, zonas 3+3 e mão 6 na End Phase.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones.');
  if(!Number.isFinite(player.lp))throw new Error('LP compartilhado inválido.');
  if(player.field&&typeof player.field.faceUp!=='boolean')throw new Error('Field Zone inválida.');
 }
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(duel).filter(c=>c.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(cardIsFusion(card.id))extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Deliberately do not discard or reject a seventh card before the active seat's End Phase.
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(m=>m.uid===uid);
  if(monster)return {team,monster};
 }
 return;
}
function allMonsters(duel:TagDuel):LocatedMonster[]{
 return ([0,1] as const).flatMap(team=>duel.core.players[team].monsters.map(monster=>({team,monster})));
}
function sourceBinding(duel:TagDuel,uid:string):TargetBinding{
 const binding=bindTarget(duel.core,uid);
 if(!binding||binding.zone!=='monsters')throw new Error('Binding físico da fonte ausente.');
 return binding;
}
function targetBinding(duel:TagDuel,uid:string):TargetBinding{
 const binding=bindTarget(duel.core,uid);
 if(!binding||binding.zone!=='monsters')throw new Error('Binding físico do alvo ausente.');
 return binding;
}
function infoFor(session:CastlePumpkingSession,id:string):CastlePumpkingCardInfo|undefined{
 const custom=session.lookup(id);
 if(custom)return custom;
 const known=builtins[id];
 if(known)return {...known};
 const raw=engineCard(id) as unknown as {kind?:string;atk?:number;defense?:number;def?:number;race?:string;monsterType?:string}|undefined;
 if(raw?.kind!=='monster')return;
 return {kind:'monster',realCardId:id,atk:raw.atk,def:raw.defense??raw.def,race:raw.race,monsterType:raw.monsterType};
}
function isCastle(info:CastlePumpkingCardInfo|undefined):boolean{
 return info?.effect==='castleOfDarkIllusions'||info?.realCardId===CASTLE_OF_DARK_ILLUSIONS_ID;
}
function isPumpking(info:CastlePumpkingCardInfo|undefined):boolean{
 return info?.effect==='pumpkingTheKingOfGhosts'||info?.realCardId===PUMPKING_THE_KING_OF_GHOSTS_ID;
}
function isZombie(session:CastlePumpkingSession,monster:Monster):boolean{
 return infoFor(session,monster.id)?.race?.toLowerCase()==='zombie';
}
function faceUpCastles(session:CastlePumpkingSession):LocatedMonster[]{
 return allMonsters(session.duel).filter(x=>x.monster.faceUp&&isCastle(infoFor(session,x.monster.id)));
}
function faceUpZombies(session:CastlePumpkingSession):LocatedMonster[]{
 return allMonsters(session.duel).filter(x=>x.monster.faceUp&&isZombie(session,x.monster));
}
function assertSession(session:CastlePumpkingSession):void{
 if(!session||!session.duel||!session.inventory||!session.lookup||!session.bonuses||
  !session.castleActivations||!session.pumpkingStates||!session.flipReceipts||
  !session.standbyReceipts||!session.standbyWindows)throw new Error('Sessão Castle/Pumpking inválida.');
 assertCastlePumpkingTagRules(session.duel);
 assertSameInventory(session.inventory,session.duel);
}
function sameFingerprint(a:string,b:string):boolean{return a===b;}
function addBonus(session:CastlePumpkingSession,eventId:string,sourceUid:string,source:TargetBinding,target:LocatedMonster,kind:BonusKind,turn:number,amount:number):void{
 const binding=targetBinding(session.duel,target.monster.uid);
 const list=session.bonuses[target.monster.uid]??=[];
 list.push({eventId,sourceUid,sourceBinding:source,targetBinding:binding,kind,turn,atk:amount,def:amount});
 session.bonuses[target.monster.uid]=list;
}
/** Call after a field movement, and before resolving stats/Standby events. */
export function synchronizeCastlePumpkingField(session:CastlePumpkingSession):{resetPumpkingUids:string[]}{
 assertSession(session);
 const castlesPresent=faceUpCastles(session).length>0,resetPumpkingUids:string[]=[];
 for(const activation of Object.values(session.castleActivations)){
  const source=findMonster(session.duel,activation.sourceUid);
  if(!source||!targetBindingValid(session.duel.core,activation.sourceBinding)||!source.monster.faceUp)activation.active=false;
 }
 for(const [uid,state] of Object.entries(session.pumpkingStates)){
  const source=findMonster(session.duel,uid);
  if(!source||!targetBindingValid(session.duel.core,state.sourceBinding)){
   delete session.pumpkingStates[uid];continue;
  }
  if(!castlesPresent&&(state.standbyCount!==0||state.lastStandbyTurn!==0)){
   state.standbyCount=0;state.lastStandbyTurn=0;resetPumpkingUids.push(uid);
  }
 }
 return {resetPumpkingUids:resetPumpkingUids.sort()};
}
export const defaultCastlePumpkingLookup:CastlePumpkingLookup=(id)=>{
 const known=builtins[id];
 if(known)return {...known};
 const raw=engineCard(id) as unknown as {kind?:string;atk?:number;defense?:number;def?:number;race?:string;monsterType?:string}|undefined;
 if(raw?.kind!=='monster')return undefined;
 return {kind:'monster',realCardId:id,atk:raw.atk,def:raw.defense??raw.def,race:raw.race,monsterType:raw.monsterType};
};
/** Read-only TagDuel adapter. The host supplies trusted Flip/Standby events; this module never mutates cards, LP, zones or inventory. */
export function createCastlePumpkingTagAdapter(lookup:CastlePumpkingLookup=defaultCastlePumpkingLookup){
 if(typeof lookup!=='function')throw new Error('Consulta Castle/Pumpking inválida.');
 function createSession(duel:TagDuel):CastlePumpkingSession{
  assertCastlePumpkingTagRules(duel);
  const next=clone(duel);synchronizeCardLifetimes(next.core);
  return {duel:next,inventory:inventorySnapshot(next),lookup,bonuses:{},castleActivations:{},
   pumpkingStates:{},flipReceipts:{},standbyReceipts:{},standbyWindows:{}};
 }
 function onCastleFlipResolved(session:CastlePumpkingSession,eventId:string,sourceUid:string,options:{effectNegated?:boolean}={}):FlipReceipt{
  assertSession(session);assertId(eventId,'ID do evento FLIP');assertId(sourceUid,'UID da fonte');
  if(options.effectNegated!==undefined&&typeof options.effectNegated!=='boolean')throw new Error('Estado de negação inválido.');
  const effectNegated=options.effectNegated===true,previous=session.flipReceipts[eventId];
  if(previous){
   if(previous.receipt.sourceUid!==sourceUid||(previous.receipt.status==='effect-negated')!==effectNegated){
    throw new Error('ID de FLIP reutilizado com fatos diferentes.');
   }
   return {...clone(previous.receipt),replayed:true};
  }
  const source=findMonster(session.duel,sourceUid);
  if(!source||!source.monster.faceUp||!isCastle(infoFor(session,source.monster.id)))throw new Error('O evento FLIP exige Castle of Dark Illusions face-up no campo.');
  const binding=sourceBinding(session.duel,sourceUid),turn=session.duel.core.turn;
  const fingerprint=JSON.stringify([sourceUid,binding.epoch,turn,effectNegated]);
  const targetUids:string[]=[];
  if(!effectNegated){
   for(const target of faceUpZombies(session)){
    addBonus(session,eventId,sourceUid,binding,target,'castle-flip',turn,200);
    targetUids.push(target.monster.uid);
   }
   session.castleActivations[eventId]={eventId,sourceUid,sourceBinding:binding,activatedTurn:turn,
    sourceTeam:source.team,standbyCount:0,active:true};
  }
  const receipt:FlipReceipt={eventId,sourceUid,sourceTeam:source.team,turn,status:effectNegated?'effect-negated':'applied',
   targetUids:targetUids.sort(),atkDelta:effectNegated?0:200,defDelta:effectNegated?0:200,replayed:false};
  session.flipReceipts[eventId]={fingerprint,receipt:clone(receipt)};
  assertSession(session);return clone(receipt);
 }
 function onStandbyPhase(session:CastlePumpkingSession,eventId:string,turn:number,team:CastlePumpkingTeam,options:{
  phase:'standby';effectNegatedUids?:readonly string[]
 } ):CastlePumpkingStandbyReceipt{
  assertSession(session);assertId(eventId,'ID de Standby');
  if(!options||options.phase!=='standby')throw new Error('O host deve confirmar explicitamente a janela Standby.');
  const negatedUids=options.effectNegatedUids??[];
  if(!Array.isArray(negatedUids)||negatedUids.some(uid=>typeof uid!=='string'||!uid.trim())||new Set(negatedUids).size!==negatedUids.length){
   throw new Error('Lista de efeitos negados inválida.');
  }
  const fingerprint=JSON.stringify([turn,team,options.phase,[...negatedUids].sort()]);
  const previous=session.standbyReceipts[eventId];
  if(previous){
   if(!sameFingerprint(previous.fingerprint,fingerprint))throw new Error('ID de Standby reutilizado com fatos diferentes.');
   return {...clone(previous.receipt),replayed:true};
  }
  if(!Number.isSafeInteger(turn)||turn<1||turn!==session.duel.core.turn||!isTeam(team)||session.duel.core.current!==team){
   throw new Error('Standby deve pertencer ao turno e à equipe ativos.');
  }
  const windowKey=turn+':'+team,used=session.standbyWindows[windowKey];
  if(used&&used!==eventId)throw new Error('A Standby Phase desta equipe/turno já foi processada.');
  const negated=new Set(negatedUids),castleBoosts:CastleStandbyBoost[]=[],pumpkingBoosts:PumpkingStandbyBoost[]=[];
  const resetPumpkingUids:string[]=[];
  synchronizeCastlePumpkingField(session);
  for(const activation of Object.values(session.castleActivations)){
   if(!activation.active||turn<=activation.activatedTurn||activation.standbyCount>=4)continue;
   const source=findMonster(session.duel,activation.sourceUid);
   if(!source||!targetBindingValid(session.duel.core,activation.sourceBinding)||!source.monster.faceUp){
    activation.active=false;continue;
   }
   if(source.team!==team||negated.has(activation.sourceUid))continue;
   const targets=faceUpZombies(session),targetUids:string[]=[];
   for(const target of targets){
    addBonus(session,eventId,activation.sourceUid,activation.sourceBinding,target,'castle-standby',turn,200);
    targetUids.push(target.monster.uid);
   }
   activation.standbyCount++;
   castleBoosts.push({sourceUid:activation.sourceUid,standbyCount:activation.standbyCount,
    targetUids:targetUids.sort(),atkDelta:200,defDelta:200});
   if(activation.standbyCount>=4)activation.active=false;
  }
  const castlesPresent=faceUpCastles(session).length>0;
  for(const [uid,state] of Object.entries(session.pumpkingStates)){
   const source=findMonster(session.duel,uid);
   if(!source||!targetBindingValid(session.duel.core,state.sourceBinding)){
    delete session.pumpkingStates[uid];continue;
   }
   if(!castlesPresent&&(state.standbyCount!==0||state.lastStandbyTurn!==0)){
    state.standbyCount=0;state.lastStandbyTurn=0;resetPumpkingUids.push(uid);
   }
  }
  if(castlesPresent){
   for(const source of allMonsters(session.duel).filter(x=>x.monster.faceUp&&isPumpking(infoFor(session,x.monster.id)))){
    const uid=source.monster.uid;
    let state=session.pumpkingStates[uid];
    if(!state||!targetBindingValid(session.duel.core,state.sourceBinding)){
     state={sourceUid:uid,sourceBinding:sourceBinding(session.duel,uid),standbyCount:0,lastStandbyTurn:0};
     session.pumpkingStates[uid]=state;
    }
    if(source.team!==team||negated.has(uid)||turn<=state.lastStandbyTurn||state.standbyCount>=4)continue;
    state.standbyCount++;state.lastStandbyTurn=turn;
    pumpkingBoosts.push({sourceUid:uid,team,standbyCount:state.standbyCount,atkDelta:100,defDelta:100});
   }
  }
  const receipt:CastlePumpkingStandbyReceipt={eventId,turn,team,castleBoosts,pumpkingBoosts,
   resetPumpkingUids:[...new Set(resetPumpkingUids)].sort(),replayed:false};
  session.standbyReceipts[eventId]={fingerprint,receipt:clone(receipt)};
  session.standbyWindows[windowKey]=eventId;
  assertSession(session);return clone(receipt);
 }
 function effectiveStats(session:CastlePumpkingSession,uid:string,options:{effectNegated?:boolean}={}):CastlePumpkingEffectiveStats|undefined{
  assertSession(session);assertId(uid,'UID da carta');
  if(options.effectNegated!==undefined&&typeof options.effectNegated!=='boolean')throw new Error('Estado de negação inválido.');
  synchronizeCastlePumpkingField(session);
  const found=findMonster(session.duel,uid);
  if(!found||!found.monster.faceUp)return;
  const info=infoFor(session,found.monster.id);
  if(!info||!Number.isSafeInteger(info.atk)||!Number.isSafeInteger(info.def))return;
  const swapped=found.monster.swappedUntil===session.duel.core.turn;
  const baseAtk=swapped?info.def!:info.atk!,baseDef=swapped?info.atk!:info.def!;
  const bonuses=(session.bonuses[uid]??[]).filter(b=>targetBindingValid(session.duel.core,b.targetBinding));
  let atkBonus=bonuses.reduce((sum,b)=>sum+b.atk,0),defBonus=bonuses.reduce((sum,b)=>sum+b.def,0);
  if(isPumpking(info)&&!options.effectNegated&&faceUpCastles(session).length>0){
   const state=session.pumpkingStates[uid];
   if(state&&targetBindingValid(session.duel.core,state.sourceBinding)){
    atkBonus+=100+state.standbyCount*100;defBonus+=100+state.standbyCount*100;
   }else{atkBonus+=100;defBonus+=100;}
  }
  const atk=Math.max(0,Math.trunc(baseAtk+(found.monster.atkBoost??0)+continuousModifier(session.duel.core,found.monster,'atk')+atkBonus));
  const def=Math.max(0,Math.trunc(baseDef+(found.monster.defBoost??0)+continuousModifier(session.duel.core,found.monster,'def')+defBonus));
  return {uid,team:found.team,baseAtk,baseDef,atk,def,atkBonus,defBonus};
 }
 return {createSession,onCastleFlipResolved,onStandbyPhase,effectiveStats,synchronizeField:synchronizeCastlePumpkingField};
}
