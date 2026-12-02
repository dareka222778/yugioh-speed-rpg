import type {DuelState,Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {hasFaceUpRulesName,monsterEffectsNegated} from './continuousEffects';

export const LEGENDARY_FISHERMAN_ID='03643300';
export const LEGENDARY_FISHERMAN_KONAMI_CID=5069;
export const UMI_ID='22702055';

export type FishermanTeam=0|1;
export type FishermanSeat=0|1|2|3;
export type FishermanDefinition={kind:'monster';effect:'legendary-fisherman'};
export type FishermanLookup=(id:string)=>FishermanDefinition|undefined;
export type FishermanNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type LegendaryFishermanSession={
 duel:TagDuel;
 lookup:FishermanLookup;
 isNegated:FishermanNegationCheck;
};
type Held={deck:{uid:string;id:string;entityKind?:string}[];hand:{uid:string;id:string;entityKind?:string}[];extra?:{uid:string;id:string;entityKind?:string}[]};
type Located={team:FishermanTeam;monster:Monster};

export const defaultLegendaryFishermanLookup:FishermanLookup=id=>
 id===LEGENDARY_FISHERMAN_ID?{kind:'monster',effect:'legendary-fisherman'}:undefined;

const isTeam=(value:unknown):value is FishermanTeam=>value===0||value===1;
const isSeat=(value:unknown):value is FishermanSeat=>Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;
function physicalSeat(uid:string):FishermanSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico sem assento proprietário verificável.');
 return Number(match[1]) as FishermanSeat;
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||!Array.isArray(duel.core.players)||
  duel.core.players.length!==2||!Array.isArray(duel.active)||duel.active.length!==2||
  !Array.isArray(duel.members)||duel.members.length!==4||!duel.reserves||
  !duel.core.teamRotation||!Array.isArray(duel.core.chain)){
  throw new Error('The Legendary Fisherman exige TagDuel clássico 2v2.');
 }
 assertTagDuel(duel);
}
function findMonster(duel:TagDuel,uid:string):Located|undefined{
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster)return {team,monster};
 }
}
function assertSession(session:LegendaryFishermanSession):void{
 if(!session||typeof session!=='object'||!session.duel||
  typeof session.lookup!=='function'||typeof session.isNegated!=='function'){
  throw new Error('Sessão M731 inválida.');
 }
 assertLegendaryFishermanRules(session);
}

export function createLegendaryFishermanSession(
 duel:TagDuel,
 lookup:FishermanLookup=defaultLegendaryFishermanLookup,
 isNegated:FishermanNegationCheck=(core,uid)=>monsterEffectsNegated(core,uid)
):LegendaryFishermanSession{
 const session={duel,lookup,isNegated};
 assertLegendaryFishermanRules(session);
 return session;
}

export function assertLegendaryFishermanRules(session:LegendaryFishermanSession):void{
 const duel=session.duel;
 assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.extraDeckMax!==5||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5 são obrigatórios.');
 }
 const extraUids=new Set<string>(),main=[0,0,0,0],extra=[0,0,0,0];
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const held of Object.values(duel.reserves) as Held[])for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel)){
  if(card.entityKind==='token')continue;
  const seat=physicalSeat(card.uid),info=getDuelCard(card.id);
  if(!isSeat(seat)||!info)throw new Error('Carta física sem assento ou fora do catálogo habilitado.');
  if(extraUids.has(card.uid)||!!info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)
   throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 for(const team of [0,1] as const){
  const player=duel.core.players[team];
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones na equipe.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones na equipe.');
  if(player.field){
   const fieldInfo=getDuelCard(player.field.id);
   if(fieldInfo?.kind!=='spell'||fieldInfo.field!==true)
    throw new Error('A Field Zone é separada da backrow e aceita somente Magias de Campo.');
  }
 }
 // A mão só é limitada quando o host fecha a End Phase; não truncar nem descartar aqui.
}

export function hasFaceUpUmi(session:LegendaryFishermanSession):boolean{
 assertSession(session);
 return hasFaceUpRulesName(session.duel.core,['Umi']);
}
export function isLegendaryFishermanProtected(session:LegendaryFishermanSession,uid:string):boolean{
 assertSession(session);
 const found=findMonster(session.duel,uid);
 if(!found||!found.monster.faceUp||session.lookup(found.monster.id)?.effect!=='legendary-fisherman')return false;
 return hasFaceUpRulesName(session.duel.core,['Umi'])&&!session.isNegated(session.duel.core,uid);
}
/** The protection applies to Spell effects only; Trap and monster effects remain legal. */
export function isUnaffectedBySpellEffect(session:LegendaryFishermanSession,uid:string):boolean{
 return isLegendaryFishermanProtected(session,uid);
}
export function canBeAffectedBySpellEffect(session:LegendaryFishermanSession,uid:string):boolean{
 return !!findMonster(session.duel,uid)&&!isLegendaryFishermanProtected(session,uid);
}
export function canBeAffectedByTrapOrMonsterEffect(session:LegendaryFishermanSession,uid:string):boolean{
 assertSession(session);
 return !!findMonster(session.duel,uid);
}
/** Fisherman is removed from attack-target selection, not from direct-attack calculation. */
export function canBeAttackTarget(session:LegendaryFishermanSession,uid:string):boolean{
 return !!findMonster(session.duel,uid)&&!isLegendaryFishermanProtected(session,uid);
}
export function getAttackableMonsterUids(session:LegendaryFishermanSession,defendingTeam:FishermanTeam):string[]{
 assertSession(session);
 if(!isTeam(defendingTeam))throw new Error('Equipe defensora inválida.');
 return session.duel.core.players[defendingTeam].monsters
  .filter(monster=>canBeAttackTarget(session,monster.uid)).map(monster=>monster.uid);
}
/** True means this effect leaves the normal direct-attack route available. */
export function canDirectAttackAgainstTeam(session:LegendaryFishermanSession,defendingTeam:FishermanTeam):boolean{
 return getAttackableMonsterUids(session,defendingTeam).length===0;
}
export function getLegendaryFishermanState(session:LegendaryFishermanSession,uid:string){
 const found=findMonster(session.duel,uid),protectedByUmi=isLegendaryFishermanProtected(session,uid);
 return {
  present:!!found,
  hasFaceUpUmi:hasFaceUpUmi(session),
  protectedByUmi,
  unaffectedBySpell:protectedByUmi,
  canBeAttackTarget:!!found&&!protectedByUmi
 };
}
