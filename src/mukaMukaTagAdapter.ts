import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const MUKA_MUKA_ID='46657337';
export const MUKA_MUKA_KONAMI_CID=4522;
export const MUKA_MUKA_BASE_ATK=600;
export const MUKA_MUKA_BASE_DEF=300;
export const MUKA_MUKA_PER_HAND_CARD=300;
export type MukaMukaTeam=0|1;
export type MukaMukaSeat=0|1|2|3;
export type MukaMukaLookup=(id:string)=>'muka-muka'|undefined;
export type MukaMukaNegationCheck=(duel:DuelState,uid:string)=>boolean;
type Team=MukaMukaTeam;
type Seat=MukaMukaSeat;

export type MukaMukaStatsOptions=Readonly<{
 lookup?:MukaMukaLookup;
 isNegated?:MukaMukaNegationCheck;
 baseAtk?:number;
 baseDef?:number;
}>;

export type MukaMukaStatsResult=Readonly<{
 status:'applied'|'negated'|'not-applicable';
 sourceUid:string;
 controllerTeam:Team|null;
 activeSeat:Seat|null;
 handCount:number;
 bonus:number;
 atk:number;
 def:number;
 turn:number;
 sourceBinding?:TargetBinding;
 handFingerprint?:string;
 fingerprint:string;
}>;

export type MukaMukaPublicStats=Readonly<{
 status:MukaMukaStatsResult['status'];
 controllerTeam:Team|null;
 activeSeat:Seat|null;
 atk:number;
 def:number;
}>;

type LocatedMonster={team:Team;monster:Monster};
function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value)){
  throw new Error(label+' inválido.');
 }
}
function isSeat(value:unknown):value is Seat{return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function defaultLookup(id:string):'muka-muka'|undefined{
 return id===MUKA_MUKA_ID?'muka-muka':undefined;
}
function locate(duel:TagDuel,uid:string):LocatedMonster|undefined{
 let found:LocatedMonster|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster){
   if(found)throw new Error('UID duplicado entre as equipes.');
   found={team,monster};
  }
 }
 return found;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation)throw new Error('Muka Muka exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1]){
  throw new Error('Rotação física 2v2 inconsistente.');
 }
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.handLimit!==6||rules.handCheck!=='end'||rules.monsterZones!==3||
  rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const extraUids=new Set<string>(),main=[0,0,0,0],extra=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones compartilhadas.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones compartilhadas.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const owner=physicalSeat(card.uid);
  if(owner===null||!duel.members[owner]||duel.members[owner].team!==owner%2){
   throw new Error('Proprietário físico não verificável: '+card.uid);
  }
  const metadata=getDuelCard(card.id);
  if(!metadata)throw new Error('Carta física fora do catálogo habilitado: '+card.id);
  if(extraUids.has(card.uid)||metadata.fusion)extra[owner]++;
  else main[owner]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax){
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  }
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco no assento '+seat+'.');
 }
 // Field Zone não integra o limite 3+3; a mão só sofre descarte na End Phase.
}
function handFingerprint(hand:readonly {uid:string}[]):string{
 return createHash('sha256').update(hand.map(card=>card.uid).sort().join('|')).digest('hex');
}
function resultFingerprint(sourceUid:string,team:Team|null,seat:Seat|null,turn:number,
 handHash:string,baseAtk:number,baseDef:number,status:string):string{
 return createHash('sha256').update(JSON.stringify([
  sourceUid,team,seat,turn,handHash,baseAtk,baseDef,status
 ])).digest('hex');
}
function notApplicable(sourceUid:string,turn:number,baseAtk:number,baseDef:number):MukaMukaStatsResult{
 const empty=createHash('sha256').update('not-applicable:'+sourceUid+':'+turn).digest('hex');
 return {status:'not-applicable',sourceUid,controllerTeam:null,activeSeat:null,handCount:0,
  bonus:0,atk:baseAtk,def:baseDef,turn,fingerprint:empty};
}

/**
 * Recomputes the continuous effect from the current active physical seat of the
 * controlling team. In this project's TagDuel model, core.players[team].hand is
 * the active member's private hand; the inactive partner's reserve hand is not shared.
 * This is a project adapter convention, not an engine certification.
 */
export function calculateMukaMukaStats(duel:TagDuel,sourceUid:string,
 options:MukaMukaStatsOptions={}):MukaMukaStatsResult{
 assertText(sourceUid,'UID do Muka Muka');
 if(!options||options.lookup!==undefined&&typeof options.lookup!=='function'||
  options.isNegated!==undefined&&typeof options.isNegated!=='function'){
  throw new Error('Opções Muka Muka inválidas.');
 }
 const baseAtk=options.baseAtk??MUKA_MUKA_BASE_ATK;
 const baseDef=options.baseDef??MUKA_MUKA_BASE_DEF;
 if(!Number.isSafeInteger(baseAtk)||baseAtk<0||!Number.isSafeInteger(baseDef)||baseDef<0){
  throw new Error('ATK/DEF base inválidos.');
 }
 assertRules(duel);
 const turn=duel.core.turn;
 const source=locate(duel,sourceUid);
 if(!source||!source.monster.faceUp||
  (options.lookup??defaultLookup)(source.monster.id)!=='muka-muka'){
  return notApplicable(sourceUid,turn,baseAtk,baseDef);
 }
 const activeSeat=duel.active[source.team];
 if(!isSeat(activeSeat)||activeSeat%2!==source.team||
  duel.core.teamRotation?.active[source.team]!==activeSeat){
  throw new Error('Assento físico ativo do controlador inválido.');
 }
 const hand=duel.core.players[source.team].hand;
 for(const card of hand){
  if(physicalSeat(card.uid)!==activeSeat){
   throw new Error('A mão consultada contém carta privada de outro assento.');
  }
 }
 const hash=handFingerprint(hand);
 const isNegated=options.isNegated??monsterEffectsNegated;
 if(isNegated(duel.core,sourceUid)){
  return {
   status:'negated',sourceUid,controllerTeam:source.team,activeSeat,handCount:hand.length,
   bonus:0,atk:baseAtk,def:baseDef,turn,
   sourceBinding:bindTarget(structuredClone(duel.core),sourceUid),
   handFingerprint:hash,
   fingerprint:resultFingerprint(sourceUid,source.team,activeSeat,turn,hash,baseAtk,baseDef,'negated')
  };
 }
 const bonus=hand.length*MUKA_MUKA_PER_HAND_CARD;
 const binding=bindTarget(structuredClone(duel.core),sourceUid);
 if(!binding)throw new Error('Binding físico do Muka Muka ausente.');
 return {
  status:'applied',sourceUid,controllerTeam:source.team,activeSeat,handCount:hand.length,
  bonus,atk:baseAtk+bonus,def:baseDef+bonus,turn,sourceBinding:binding,
  handFingerprint:hash,
  fingerprint:resultFingerprint(sourceUid,source.team,activeSeat,turn,hash,baseAtk,baseDef,'applied')
 };
}

export function createExactMukaMukaLookup():MukaMukaLookup{return id=>defaultLookup(id);}

export function publicMukaMukaStats(result:MukaMukaStatsResult):MukaMukaPublicStats{
 return {status:result.status,controllerTeam:result.controllerTeam,activeSeat:result.activeSeat,
  atk:result.atk,def:result.def};
}
