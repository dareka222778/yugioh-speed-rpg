import type {CardRef} from './duelEngine';
import type {TargetBinding} from './cardLifetime';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const FIEND_MEGACYBER_ID='66362965';
export const FIEND_MEGACYBER_KONAMI_CID=4761;
export const SWIFT_GAIA_ID='16589042';
export const SWIFT_GAIA_KONAMI_CID=5243;

export type HandFieldSummonKind='fiendMegacyber'|'swiftGaia';
export type HandFieldSummonLookup=(id:string)=>HandFieldSummonKind|undefined;
export type HandFieldTeam=0|1;
export type HandFieldSeat=0|1|2|3;
type LocatedCard={seat:HandFieldSeat;card:CardRef};
type DecisionPlan={
 decisionId:string;kind:HandFieldSummonKind;realCardId:string;cardId:string;cardUid:string;
 seat:HandFieldSeat;team:HandFieldTeam;turn:number;binding:TargetBinding;
 ownMonsterCount:number;opponentMonsterCount:number;handCount:number;
 tributeCount:0;normalSummonAvailable:boolean
};
export type HandFieldSummonEvaluation={
 status:'allowed'|'blocked';allowed:boolean;reason:string;decisionId?:string;
 kind:HandFieldSummonKind;realCardId:string;cardId?:string;cardUid?:string;seat:HandFieldSeat;
 team:HandFieldTeam;ownMonsterCount:number;opponentMonsterCount:number;handCount:number;
 tributeCount:0;normalSummonAvailable:boolean;replayed:boolean
};
export type HandFieldSummonRevalidation={
 status:'ready'|'stale';allowed:boolean;reason:string;decisionId:string;
 kind:HandFieldSummonKind;realCardId:string;cardId:string;cardUid:string;
 seat:HandFieldSeat;team:HandFieldTeam;ownMonsterCount:number;opponentMonsterCount:number;
 handCount:number;tributeCount:0;normalSummonAvailable:boolean;replayed:boolean
};
export type HandFieldSummonSession={
 duel:TagDuel;lookup:HandFieldSummonLookup;decisions:Record<string,DecisionPlan>
};

const isTeam=(value:unknown):value is HandFieldTeam=>value===0||value===1;
const isSeat=(value:unknown):value is HandFieldSeat=>typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=3;
function assertId(value:unknown,label:string,max=128):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>max||!/^[a-zA-Z0-9:_-]+$/.test(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):HandFieldSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido: '+uid);
 return Number(match[1]) as HandFieldSeat;
}
function teamForSeat(seat:HandFieldSeat):HandFieldTeam{return (seat%2) as HandFieldTeam;}
function clone<T>(value:T):T{return structuredClone(value);}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||duel.core.players.length!==2||
  duel.members.length!==4||duel.active.length!==2||!duel.core.teamRotation||
  !Array.isArray(duel.core.chain)||!duel.reserves)throw new Error('O adapter exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
}
function handForSeat(duel:TagDuel,seat:HandFieldSeat):CardRef[]{
 const team=teamForSeat(seat);
 if(duel.active[team]===seat)return duel.core.players[team].hand;
 const reserve=duel.reserves[String(seat)];
 if(!reserve)throw new Error('Mão privada do assento físico ausente.');
 return reserve.hand;
}
function isExtraCard(id:string):boolean{
 const card=engineCard(id);
 return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}
function inventorySnapshot(duel:TagDuel):string{
 return JSON.stringify(tagInventory(duel).map(card=>[card.uid,card.id,card.entityKind??'']).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
}
function assertSameInventory(before:string,duel:TagDuel):void{
 if(before!==inventorySnapshot(duel))throw new Error('O adapter alterou a quantidade ou identidade física das cartas.');
}

/** Owner invariants for the classic 2v2 host. A Field Spell is independent of
 * the three shared Spell/Trap Zones; hand overflow is left to End Phase only. */
export function assertHandFieldSummonRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const profile=rulesFor(duel.core);
 const inventory=tagInventory(duel).filter(card=>card.entityKind!=='token');
 for(let seat=0;seat<4;seat++){
  const owned=inventory.filter(card=>physicalSeat(card.uid)===seat);
  const extra=owned.filter(card=>isExtraCard(card.id)).length;
  const main=owned.length-extra;
  if(main<profile.mainDeckMin||main>profile.mainDeckMax)throw new Error('Deck Principal físico deve conter de 20 a 30 cartas.');
  if(extra>profile.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>profile.monsterZones)throw new Error('Equipe excedeu três Zonas de Monstro.');
  if(player.backrow.length>profile.spellTrapZones)throw new Error('Equipe excedeu três Zonas de Magia/Armadilha.');
  // player.field is intentionally not counted against backrow capacity.
 }
}
function locateHandCard(duel:TagDuel,seat:HandFieldSeat,uid:string):LocatedCard|undefined{
 const card=handForSeat(duel,seat).find(item=>item.uid===uid);
 return card?{seat,card}:undefined;
}
function counts(duel:TagDuel,team:HandFieldTeam){
 return {own:duel.core.players[team].monsters.length,opponent:duel.core.players[1-team].monsters.length};
}
function blocked(kind:HandFieldSummonKind,seat:HandFieldSeat,reason:string,realCardId:string,team:HandFieldTeam,own=0,opponent=0,handCount=0,normalSummonAvailable=false):HandFieldSummonEvaluation{
 return {status:'blocked',allowed:false,reason,kind,realCardId,seat,team,ownMonsterCount:own,
  opponentMonsterCount:opponent,handCount,tributeCount:0,normalSummonAvailable,replayed:false};
}
function evaluate(
 session:HandFieldSummonSession,kind:HandFieldSummonKind,decisionId:string,uid:string,seat:HandFieldSeat
):HandFieldSummonEvaluation{
 assertId(decisionId,'ID de decisão');
 assertId(uid,'UID da carta');
 const duel=session.duel,team=teamForSeat(seat),realCardId=kind==='fiendMegacyber'?FIEND_MEGACYBER_ID:SWIFT_GAIA_ID;
 assertHandFieldSummonRules(duel);
 const before=inventorySnapshot(duel);
 if(!isSeat(seat))return blocked(kind,0,'Assento físico inválido.',realCardId,0);
 if(duel.cursor!==seat)return blocked(kind,seat,'Somente o participante físico ativo pode Invocar.',realCardId,team);
 if(duel.core.phase!=='main'||duel.core.pending.kind!=='none')return blocked(kind,seat,'A condição só pode ser avaliada em uma Main Phase aberta.',realCardId,team);
 const located=locateHandCard(duel,seat,uid);
 if(!located)return blocked(kind,seat,'A instância física não está na mão privada do participante.',realCardId,team,counts(duel,team).own,counts(duel,team).opponent,handForSeat(duel,seat).length,!duel.core.players[team].summoned);
 const cardKind=session.lookup(located.card.id);
 if(cardKind!==kind)return blocked(kind,seat,'A identidade da carta não corresponde à condição de Invocação.',realCardId,team,counts(duel,team).own,counts(duel,team).opponent,handForSeat(duel,seat).length,!duel.core.players[team].summoned);
 const binding=bindTarget(duel.core,uid);
 if(!binding||binding.zone!=='hand')return blocked(kind,seat,'Não foi possível vincular a instância física na mão.',realCardId,team);
 const hand=handForSeat(duel,seat),{own,opponent}=counts(duel,team),normalSummonAvailable=!duel.core.players[team].summoned;
 let allowed=false,reason='';
 if(kind==='fiendMegacyber'){
  allowed=opponent-own>=2;
  reason=allowed?'A equipe adversária controla pelo menos dois monstros a mais.':'A equipe adversária não controla dois monstros a mais.';
 }else{
  allowed=hand.length===1&&hand[0].uid===uid&&normalSummonAvailable;
  reason=hand.length!==1?'A mão privada do participante deve conter somente Swift Gaia.':
   !normalSummonAvailable?'A equipe já realizou sua Invocação-Normal neste turno.':
   'Swift Gaia pode ser Invocado-Normalmente sem Tributos.';
 }
 if(!allowed){assertSameInventory(before,duel);return blocked(kind,seat,reason,realCardId,team,own,opponent,hand.length,normalSummonAvailable);}
 const existing=session.decisions[decisionId];
 if(existing){
  const same=existing.kind===kind&&existing.cardUid===uid&&existing.seat===seat&&existing.turn===duel.core.turn;
  if(!same)throw new Error('ID de decisão reutilizado com fatos diferentes.');
  assertSameInventory(before,duel);
  return {status:'allowed',allowed:true,reason:'Decisão repetida de forma idempotente.',decisionId,
   kind,realCardId,cardId:located.card.id,cardUid:uid,seat,team,ownMonsterCount:own,
   opponentMonsterCount:opponent,handCount:hand.length,tributeCount:0,normalSummonAvailable,replayed:true};
 }
 session.decisions[decisionId]={decisionId,kind,realCardId,cardId:located.card.id,cardUid:uid,seat,team,
  turn:duel.core.turn,binding,ownMonsterCount:own,opponentMonsterCount:opponent,handCount:hand.length,
  tributeCount:0,normalSummonAvailable};
 assertSameInventory(before,duel);
 return {status:'allowed',allowed:true,reason,decisionId,kind,realCardId,cardId:located.card.id,
  cardUid:uid,seat,team,ownMonsterCount:own,opponentMonsterCount:opponent,handCount:hand.length,
  tributeCount:0,normalSummonAvailable,replayed:false};
}
export function createHandFieldSummonAdapter(lookup:HandFieldSummonLookup){
 if(typeof lookup!=='function')throw new Error('É necessário informar o lookup isolado das candidatas.');
 return {
  createSession(input:TagDuel):HandFieldSummonSession{
   assertClassicShape(input);
   const duel=clone(input);
   synchronizeCardLifetimes(duel.core);
   assertHandFieldSummonRules(duel);
   return {duel,lookup,decisions:{}};
  },
  evaluateFiendMegacyber(session:HandFieldSummonSession,decisionId:string,uid:string,seat:HandFieldSeat){
   return evaluate(session,'fiendMegacyber',decisionId,uid,seat);
  },
  evaluateSwiftGaia(session:HandFieldSummonSession,decisionId:string,uid:string,seat:HandFieldSeat){
   return evaluate(session,'swiftGaia',decisionId,uid,seat);
  },
  revalidate(session:HandFieldSummonSession,decisionId:string):HandFieldSummonRevalidation{
   assertClassicShape(session.duel);
   const before=inventorySnapshot(session.duel),plan=session.decisions[decisionId];
   if(!plan)throw new Error('Decisão de Invocação desconhecida.');
   const duel=session.duel,team=plan.team,hand=handForSeat(duel,plan.seat);
   const stale=(reason:string,own=duel.core.players[team].monsters.length,opponent=duel.core.players[1-team].monsters.length):HandFieldSummonRevalidation=>({
    status:'stale',allowed:false,reason,decisionId,kind:plan.kind,realCardId:plan.realCardId,
    cardId:plan.cardId,cardUid:plan.cardUid,seat:plan.seat,team,ownMonsterCount:own,
    opponentMonsterCount:opponent,handCount:hand.length,tributeCount:0,
    normalSummonAvailable:!duel.core.players[team].summoned,replayed:false
   });
   if(plan.turn!==duel.core.turn)return stale('O turno mudou após a avaliação.');
   if(duel.cursor!==plan.seat||duel.core.phase!=='main'||duel.core.pending.kind!=='none')return stale('A janela de Invocação deixou de estar aberta.');
   if(!targetBindingValid(duel.core,plan.binding))return stale('A instância física saiu da mão ou mudou de zona.');
   const located=locateHandCard(duel,plan.seat,plan.cardUid);
   if(!located||located.card.id!==plan.cardId||session.lookup(located.card.id)!==plan.kind)return stale('A instância física ou sua identidade mudou.');
   const {own,opponent}=counts(duel,team),normalSummonAvailable=!duel.core.players[team].summoned;
   if(plan.kind==='fiendMegacyber'&&opponent-own<2)return stale('A diferença de monstros deixou de satisfazer a condição.',own,opponent);
   if(plan.kind==='swiftGaia'&&(hand.length!==1||hand[0].uid!==plan.cardUid||!normalSummonAvailable))return stale('A mão privada ou a disponibilidade de Invocação-Normal mudou.',own,opponent);
   assertSameInventory(before,duel);
   return {status:'ready',allowed:true,reason:'Condição de Invocação revalidada; o host ainda deve executar a movimentação.',decisionId,
    kind:plan.kind,realCardId:plan.realCardId,cardId:plan.cardId,cardUid:plan.cardUid,seat:plan.seat,team,
    ownMonsterCount:own,opponentMonsterCount:opponent,handCount:hand.length,tributeCount:0,
    normalSummonAvailable,replayed:false};
  }
 };
}
