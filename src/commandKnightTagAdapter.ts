import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const COMMAND_KNIGHT_ID='10375182';
export const COMMAND_KNIGHT_KONAMI_CID=5017;
export type CommandKnightTeam=0|1;
export type CommandKnightSeat=0|1|2|3;
export type CommandKnightLookup=(id:string)=>'command-knight'|undefined;
export type CommandKnightNegationCheck=(duel:DuelState,uid:string)=>boolean;
type Team=CommandKnightTeam;
type Seat=CommandKnightSeat;
type Located={team:Team;monster:Monster};

export type CommandKnightAura=Readonly<{
 team:Team;targetUid:string;isFaceUpWarrior:boolean;activeSourceCount:number;
 atkBonus:number;appliesToSelf:boolean;
}>;
export type CommandKnightAttackTargetPolicy=Readonly<{
 targetUid:string;targetTeam:Team;attackingTeam:Team;protected:boolean;
 reason:'not-command-knight'|'source-face-down'|'source-negated'|'no-other-monster'|'same-team'|'protected';
}>;
export type CommandKnightSession={
 duel:TagDuel;lookup:CommandKnightLookup;isNegated:CommandKnightNegationCheck;
};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function isTeam(value:unknown):value is Team{return value===0||value===1;}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function defaultLookup(id:string):'command-knight'|undefined{
 return id===COMMAND_KNIGHT_ID?'command-knight':undefined;
}
function locate(duel:TagDuel,uid:string):Located|undefined{
 let found:Located|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado entre equipes.');found={team,monster};}
 }
 return found;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation)throw new Error('M749 exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1])throw new Error('Rotação física 2v2 inconsistente.');
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.handLimit!==6||rules.handCheck!=='end'||rules.monsterZones!==3||
  rules.spellTrapZones!==3||rules.extraDeckMax!==5)throw new Error('Regras incompatíveis com o perfil do proprietário.');
 const extraUids=new Set<string>();
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0],seen=new Set<string>();
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  if(seen.has(card.uid))throw new Error('UID físico duplicado.');seen.add(card.uid);
  const owner=physicalSeat(card.uid);
  if(owner===null||!duel.members[owner]||duel.members[owner].team!==owner%2)throw new Error('Proprietário físico não verificável: '+card.uid);
  const metadata=getDuelCard(card.id);
  if(!metadata)throw new Error('Carta física fora do catálogo habilitado: '+card.id);
  if(extraUids.has(card.uid)||metadata.fusion)extra[owner]++;else main[owner]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco no assento '+seat+'.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones compartilhadas.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones compartilhadas.');
 }
 // Field Zone is separate; hands may exceed six until their owner's End Phase.
}
function assertSession(session:CommandKnightSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'){
  throw new Error('Sessão M749 inválida.');
 }
 assertRules(session.duel);
}
function activeSources(session:CommandKnightSession,team:Team):Located[]{
 return session.duel.core.players[team].monsters
  .filter(monster=>monster.faceUp&&session.lookup(monster.id)==='command-knight'&&
   !session.isNegated(session.duel.core,monster.uid))
  .map(monster=>({team,monster}));
}
export function createExactCommandKnightLookup():CommandKnightLookup{return id=>defaultLookup(id);}
export function createCommandKnightSession(input:TagDuel,
 lookup:CommandKnightLookup=defaultLookup,
 isNegated:CommandKnightNegationCheck=monsterEffectsNegated):CommandKnightSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consultas M749 inválidas.');
 assertRules(input);
 const duel=structuredClone(input),rotation=duel.core.teamRotation;
 if(!rotation)throw new Error('Rotação física 2v2 ausente.');
 duel.active=rotation.active;duel.cursor=rotation.cursor;duel.reserves=rotation.reserves;
 const session={duel,lookup,isNegated};assertSession(session);return session;
}

/** Each active face-up copy contributes +400 to every face-up Warrior on its shared team field, including itself. */
export function getCommandKnightAura(session:CommandKnightSession,targetUid:string):CommandKnightAura{
 assertSession(session);assertText(targetUid,'UID de monstro');
 const target=locate(session.duel,targetUid);
 if(!target)return {team:0,targetUid,isFaceUpWarrior:false,activeSourceCount:0,atkBonus:0,appliesToSelf:false};
 const metadata=getDuelCard(target.monster.id),isFaceUpWarrior=target.monster.faceUp&&metadata?.race==='Warrior';
 const sources=activeSources(session,target.team);
 const atkBonus=isFaceUpWarrior?sources.length*400:0;
 return {team:target.team,targetUid,isFaceUpWarrior,activeSourceCount:sources.length,atkBonus,
  appliesToSelf:isFaceUpWarrior&&session.lookup(target.monster.id)==='command-knight'&&sources.some(x=>x.monster.uid===targetUid)};
}

/** This only filters a new opponent attack-target choice; it does not cancel an already declared attack. */
export function getCommandKnightAttackTargetPolicy(session:CommandKnightSession,targetUid:string,
 attackingTeam:Team):CommandKnightAttackTargetPolicy{
 assertSession(session);assertText(targetUid,'UID Command Knight');
 if(!isTeam(attackingTeam))throw new Error('Equipe atacante M749 inválida.');
 const target=locate(session.duel,targetUid);
 if(!target)return {targetUid,targetTeam:0,attackingTeam,protected:false,reason:'not-command-knight'};
 if(target.team===attackingTeam)return {targetUid,targetTeam:target.team,attackingTeam,protected:false,reason:'same-team'};
 if(session.lookup(target.monster.id)!=='command-knight')return {targetUid,targetTeam:target.team,attackingTeam,protected:false,reason:'not-command-knight'};
 if(!target.monster.faceUp)return {targetUid,targetTeam:target.team,attackingTeam,protected:false,reason:'source-face-down'};
 if(session.isNegated(session.duel.core,targetUid))return {targetUid,targetTeam:target.team,attackingTeam,protected:false,reason:'source-negated'};
 if(session.duel.core.players[target.team].monsters.length<=1)return {targetUid,targetTeam:target.team,attackingTeam,protected:false,reason:'no-other-monster'};
 return {targetUid,targetTeam:target.team,attackingTeam,protected:true,reason:'protected'};
}
export function commandKnightAllowsOpponentAttackTarget(session:CommandKnightSession,targetUid:string,
 attackingTeam:Team):boolean{
 return !getCommandKnightAttackTargetPolicy(session,targetUid,attackingTeam).protected;
}
export function publicCommandKnightAura(aura:CommandKnightAura){
 return {team:aura.team,isFaceUpWarrior:aura.isFaceUpWarrior,activeSourceCount:aura.activeSourceCount,
  atkBonus:aura.atkBonus,appliesToSelf:aura.appliesToSelf};
}
