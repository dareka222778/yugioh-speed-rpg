import {createHash} from 'node:crypto';
import type {DuelState,Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {rulesFor} from './rulesProfile';
import {canAffectMonster,continuousTrapsNegated} from './continuousEffects';
import {synchronizeCardLifetimes} from './cardLifetime';
import {assertTokenTransition,removeToken} from './tokens';

export const REMOVE_BRAINWASHING_ID='94739788';
export const BLINDLY_LOYAL_GOBLIN_ID='35215622';
export const MATAZA_THE_ZAPPER_ID='22609617';
type Team=0|1;
type Seat=0|1|2|3;
type CardKind='monster'|'spell'|'trap';
type SpellTrap=NonNullable<DuelState['players'][number]['field']>;
export type RemoveBrainwashingCardInfo={kind:CardKind;name?:string};
export type RemoveBrainwashingLookup=(id:string)=>RemoveBrainwashingCardInfo|undefined;
export type RemoveBrainwashingAction=
 |{kind:'return';uid:string;fromTeam:Team;toTeam:Team;ownerSeat:Seat}
 |{kind:'overflow';uid:string;fromTeam:Team;toTeam:Team;ownerSeat:Seat;choosingTeam:Team;choices:string[]};
export type RemoveBrainwashingPendingChoice={returningUid:string;choosingTeam:Team;choices:string[];stateFingerprint:string};
export type RemoveBrainwashingResult={
 sourceUid:string;controllerTeam:Team|null;active:boolean;applied:boolean;
 returnedUids:string[];destroyedUids:string[];blockedUids:string[];
 pendingChoice?:RemoveBrainwashingPendingChoice
};

export function removeBrainwashingStateFingerprint(duel:TagDuel):string{
 return createHash('sha256').update(JSON.stringify(duel)).digest('hex');
}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function normalizedName(value:string|undefined):string{
 return (value??'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
function findTrap(core:DuelState,uid:string):{team:Team;card:SpellTrap}|null{
 for(const team of [0,1] as const){
  const card=core.players[team].backrow.find(candidate=>candidate.uid===uid);
  if(card)return {team,card};
 }
 return null;
}
function activeSource(
 duel:TagDuel,sourceUid:string,lookup:RemoveBrainwashingLookup,cardId:string
):{team:Team;card:SpellTrap}|null{
 const source=findTrap(duel.core,sourceUid);
 if(!source||source.card.id!==cardId||lookup(cardId)?.kind!=='trap'||
  !source.card.faceUp||source.card.resolved!==true||continuousTrapsNegated(duel.core))return null;
 return source;
}
function controlLocked(
 monster:Monster,currentTeam:Team,sourceTeam:Team,lookup:RemoveBrainwashingLookup
):boolean{
 const name=normalizedName(lookup(monster.id)?.name);
 if(monster.id===BLINDLY_LOYAL_GOBLIN_ID||name==='blindly loyal goblin')return true;
 if((monster.id===MATAZA_THE_ZAPPER_ID||name==='mataza the zapper')&&sourceTeam!==currentTeam)return true;
 return false;
}
export function assertPhysicalExtraDeckCounts(extraCounts:readonly number[],maximum=5):void{
 if(!Array.isArray(extraCounts)||extraCounts.length!==4||!Number.isSafeInteger(maximum)||maximum<0||
  extraCounts.some(count=>!Number.isSafeInteger(count)||count<0))throw new Error('Contagem do Deck Adicional inválida.');
 if(extraCounts.some(count=>count>maximum))throw new Error('Deck Adicional físico excede cinco cartas.');
}
/** Owner format: 20–30 main cards, Extra 5, 3+3 shared zones and hand check only at End Phase. */
export function assertRemoveBrainwashingRules(duel:TagDuel):void{
 assertTagDuel(duel);
 if(duel.mode!=='tag-classic')throw new Error('Remove Brainwashing exige TagDuel clássico.');
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||
  rules.handLimit!==6||rules.handCheck!=='end'||rules.monsterZones!==3||rules.spellTrapZones!==3){
  throw new Error('Perfil de regras incompatível com o proprietário.');
 }
 const extraUids=new Set<string>(),extra=[0,0,0,0],main=[0,0,0,0];
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const [seat,held] of Object.entries(duel.reserves)){
  if(!/^[0-3]$/.test(seat))throw new Error('Assento físico de reserva inválido.');
  for(const card of held.extra??[])extraUids.add(card.uid);
 }
 for(const card of tagInventory(duel).filter(candidate=>candidate.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(seat===null)throw new Error('UID sem proprietário físico m0–m3.');
  if(extraUids.has(card.uid))extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++)if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax){
  throw new Error('Deck principal físico fora do limite 20–30 no assento '+seat+'.');
 }
 assertPhysicalExtraDeckCounts(extra,rules.extraDeckMax);
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Equipe excedeu as três Monster Zones.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Equipe excedeu as três Spell/Trap Zones.');
  // A Field Zone é separada das três Spell/Trap Zones.
 }
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(candidate=>candidate.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado: '+card.uid);
  if(physicalSeat(card.uid)===null)throw new Error('UID sem proprietário físico m0–m3.');
  result.set(card.uid,card.id);
 }
 return result;
}
function assertSameInventory(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('A operação alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('A operação alterou a identidade física: '+uid);
}
function isBlocked(
 core:DuelState,monster:Monster,currentTeam:Team,sourceTeam:Team,lookup:RemoveBrainwashingLookup
):boolean{
 return controlLocked(monster,currentTeam,sourceTeam,lookup)||!canAffectMonster(core,monster.uid,'trap');
}
function blockedTargets(
 duel:TagDuel,sourceTeam:Team,lookup:RemoveBrainwashingLookup
):string[]{
 const blocked:string[]=[];
 for(const team of [0,1] as const)for(const monster of duel.core.players[team].monsters){
  if(!monster.faceUp)continue;
  const seat=physicalSeat(monster.uid);
  if(seat===null)throw new Error('Monstro sem proprietário físico m0–m3.');
  if(seat%2===team)continue;
  if(isBlocked(duel.core,monster,team,sourceTeam,lookup))blocked.push(monster.uid);
 }
 return blocked;
}
export function removeBrainwashingActions(
 duel:TagDuel,sourceUid:string,lookup:RemoveBrainwashingLookup,options:{cardId?:string}={}
):RemoveBrainwashingAction[]{
 assertRemoveBrainwashingRules(duel);
 const cardId=options.cardId??REMOVE_BRAINWASHING_ID;
 const source=activeSource(duel,sourceUid,lookup,cardId);
 if(!source)return [];
 const actions:RemoveBrainwashingAction[]=[];
 for(const fromTeam of [0,1] as const)for(const monster of duel.core.players[fromTeam].monsters){
  if(!monster.faceUp)continue;
  const ownerSeat=physicalSeat(monster.uid);
  if(ownerSeat===null)throw new Error('Monstro sem proprietário físico m0–m3.');
  const toTeam=(ownerSeat%2) as Team;
  if(toTeam===fromTeam||isBlocked(duel.core,monster,fromTeam,source.team,lookup))continue;
  if(duel.core.players[toTeam].monsters.length<3){
   actions.push({kind:'return',uid:monster.uid,fromTeam,toTeam,ownerSeat});
  }else{
   actions.push({
    kind:'overflow',uid:monster.uid,fromTeam,toTeam,ownerSeat,choosingTeam:toTeam,
    choices:duel.core.players[toTeam].monsters.map(candidate=>candidate.uid)
   });
  }
 }
 return actions;
}
function moveMonster(core:DuelState,from:Team,to:Team,uid:string):Monster|undefined{
 if(from===to)return;
 const index=core.players[from].monsters.findIndex(monster=>monster.uid===uid);
 if(index<0)return;
 const [monster]=core.players[from].monsters.splice(index,1);
 const ownerSeat=physicalSeat(uid);
 if(ownerSeat===null)throw new Error('Monstro sem proprietário físico m0–m3.');
 monster.owner=ownerSeat%2;
 core.players[to].monsters.push(monster);
 return monster;
}
function sendAttachedEquipsToPhysicalOwnerGrave(core:DuelState,targetUid:string):void{
 for(const team of [0,1] as const){
  const attached=core.players[team].backrow.filter(card=>card.equippedTo===targetUid);
  if(!attached.length)continue;
  core.players[team].backrow=core.players[team].backrow.filter(card=>card.equippedTo!==targetUid);
  for(const card of attached){
   const ownerSeat=physicalSeat(card.uid);
   if(ownerSeat===null)throw new Error('Equip sem proprietário físico m0–m3.');
   core.players[ownerSeat%2].grave.push({
    uid:card.uid,id:card.id,
    ...(card.properlySummoned?{properlySummoned:true}:{})
   });
  }
 }
}
function sendMonsterToPhysicalOwnerGrave(core:DuelState,controller:Team,uid:string):boolean{
 const monster=core.players[controller].monsters.find(candidate=>candidate.uid===uid);
 if(!monster)return false;
 const ownerSeat=physicalSeat(uid);
 if(ownerSeat===null)throw new Error('Monstro sem proprietário físico m0–m3.');
 sendAttachedEquipsToPhysicalOwnerGrave(core,uid);
 if(monster.entityKind==='token'){
  const entry=core.tokenLedger?.entries.find(candidate=>candidate.uid===uid&&candidate.status==='active');
  if(!entry||entry.owner!==ownerSeat%2)throw new Error('Ficha sem proprietário correspondente no ledger.');
  const removed=removeToken(core,uid,'destroy');
  synchronizeCardLifetimes(core);
  return removed;
 }
 core.players[controller].monsters=core.players[controller].monsters.filter(candidate=>candidate.uid!==uid);
 core.players[ownerSeat%2].grave.push({
  uid:monster.uid,id:monster.id,
  ...(monster.properlySummoned?{properlySummoned:true}:{})
 });
 synchronizeCardLifetimes(core);
 return true;
}
/**
 * Applies the Continuous Trap as a state-based policy. Overflow is a player
 * choice by the team regaining control; if any choice is missing, the input
 * state is returned unchanged so the caller can resubmit the complete choice set.
 */
export function applyRemoveBrainwashing(
 input:TagDuel,sourceUid:string,lookup:RemoveBrainwashingLookup,
 options:{cardId?:string;overflowChoices?:Record<string,string>;expectedStateFingerprint?:string}={}
):{duel:TagDuel;result:RemoveBrainwashingResult}{
 assertRemoveBrainwashingRules(input);
 const cardId=options.cardId??REMOVE_BRAINWASHING_ID;
 const source=activeSource(input,sourceUid,lookup,cardId);
 const base:RemoveBrainwashingResult={
  sourceUid,controllerTeam:source?.team??null,active:!!source,applied:false,
  returnedUids:[],destroyedUids:[],blockedUids:[]
 };
 if(!source)return {duel:structuredClone(input),result:base};
 const choices=options.overflowChoices??{};
 if(!choices||typeof choices!=='object'||Array.isArray(choices))throw new Error('Mapa de overflow inválido.');
 const fingerprint=removeBrainwashingStateFingerprint(input);
 if(Object.keys(choices).length&&(typeof options.expectedStateFingerprint!=='string'||options.expectedStateFingerprint!==fingerprint)){
  throw new Error('Estado mudou desde a escolha de overflow; refaça a seleção.');
 }
 const before=inventorySnapshot(input),next=structuredClone(input);
 const blocked=blockedTargets(input,source.team,lookup),returned:string[]=[],destroyed:string[]=[];
 const usedChoices=new Set<string>();
 for(let step=0;step<12;step++){
  const action=removeBrainwashingActions(next,sourceUid,lookup,{cardId})[0];
  if(!action)break;
  if(action.kind==='overflow'){
   const selected=choices[action.uid];
   if(typeof selected!=='string'||!selected){
    return {duel:structuredClone(input),result:{...base,blockedUids:blocked,pendingChoice:{
     returningUid:action.uid,choosingTeam:action.choosingTeam,choices:[...action.choices],stateFingerprint:fingerprint
    }}};
   }
   if(!action.choices.includes(selected))throw new Error('Escolha de overflow inválida ou obsoleta.');
   if(!sendMonsterToPhysicalOwnerGrave(next.core,action.toTeam,selected)){
    throw new Error('A carta escolhida para liberar a zona não está mais no campo da equipe.');
   }
   usedChoices.add(action.uid);
   destroyed.push(selected);
  }
  if(!moveMonster(next.core,action.fromTeam,action.toTeam,action.uid)){
   throw new Error('O monstro deixou o campo antes do retorno ao proprietário.');
  }
  returned.push(action.uid);
 }
 if(removeBrainwashingActions(next,sourceUid,lookup,{cardId}).length){
  throw new Error('Limite de processamento de retorno excedido.');
 }
 for(const key of Object.keys(choices))if(!usedChoices.has(key)){
  throw new Error('Escolha de overflow sem evento correspondente ou já obsoleta.');
 }
 synchronizeCardLifetimes(next.core);
 assertSameInventory(before,next);
 assertTokenTransition(input.core,next.core);
 assertRemoveBrainwashingRules(next);
 return {duel:next,result:{
  ...base,applied:returned.length>0||destroyed.length>0,
  returnedUids:returned,destroyedUids:destroyed,blockedUids:blocked
 }};
}
