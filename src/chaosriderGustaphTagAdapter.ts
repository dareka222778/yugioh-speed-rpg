import type {CardRef,Monster} from './duelEngine';
import type {TargetBinding} from './cardLifetime';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard,getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const CHAOSRIDER_GUSTAPH_ID='47829960';
export const CHAOSRIDER_GUSTAPH_KONAMI_CID=5828;
export type ChaosriderTeam=0|1;
export type ChaosriderSeat=0|1|2|3;
export type ChaosriderLookup=(id:string)=>{kind:'monster';effect:'chaosrider'}|undefined;
type PhysicalCard={id:string;uid:string;entityKind?:string;faceUp?:boolean;position?:string;[key:string]:unknown};
export type ChaosriderPlan={
 activationId:string;sourceUid:string;sourceTeam:ChaosriderTeam;sourceSeat:ChaosriderSeat;
 sourceBinding:TargetBinding;turn:number;banishedUids:string[];atkGain:number;
 expiresAfterTurn:number;expiresAfterTeam:ChaosriderTeam;
};
export type ChaosriderActivationReceipt={
 activationId:string;sourceUid:string;banishedUids:string[];atkGain:number;
 expiresAfterTurn:number;expiresAfterTeam:ChaosriderTeam;replayed:boolean;
};
export type ChaosriderResolution={
 activationId:string;sourceUid:string;atkGain:number;expiresAfterTurn:number;
 expiresAfterTeam:ChaosriderTeam;currentControllerTeam?:ChaosriderTeam;
 status:'boosted'|'activation-negated'|'effect-negated'|'source-left-field';replayed:boolean;
};
export type ChaosriderBonus={
 sourceUid:string;sourceTeam:ChaosriderTeam;sourceBinding:TargetBinding;amount:number;
 expiresAfterTurn:number;expiresAfterTeam:ChaosriderTeam;
};
export type ChaosriderGustaphSession={
 duel:TagDuel;pending:Record<string,ChaosriderPlan>;resolved:Record<string,ChaosriderResolution>;
 activations:Record<string,ChaosriderActivationReceipt>;usedTurn:Record<string,number>;
 bonuses:Record<string,ChaosriderBonus>;
};

const isTeam=(v:unknown):v is ChaosriderTeam=>v===0||v===1;
const isSeat=(v:unknown):v is ChaosriderSeat=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=3;
function assertId(v:unknown,label:string,max=128):asserts v is string{
 if(typeof v!=='string'||!v.trim()||v.length>max||!/^[a-zA-Z0-9:_-]+$/.test(v))throw new Error(label+' inválido.');
}
function teamForSeat(seat:ChaosriderSeat):ChaosriderTeam{return (seat%2) as ChaosriderTeam;}
function physicalSeat(uid:string):ChaosriderSeat|null{
 const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as ChaosriderSeat:null;
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter exige TagDuel clássico.');
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||!duel.core.teamRotation||
  !Array.isArray(duel.core.chain)||!duel.reserves)throw new Error('Estrutura física TagDuel incompleta.');
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(c=>c.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(seat===null||duel.members[seat]?.team!==teamForSeat(seat)||result.has(card.uid))throw new Error('Identidade física inválida: '+card.uid);
  result.set(card.uid,card.id);
 }
 return result;
}
function assertSameInventory(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O custo alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O custo alterou a identidade física: '+uid);
}
function cardIsFusion(id:string):boolean{
 const card=engineCard(id);
 return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}
/** Owner's rules. Fusion cards remain Extra Deck cards after being summoned or sent to GY. */
export function assertChaosriderTagRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const main=[0,0,0,0],extra=[0,0,0,0],illegalFusionZones:PhysicalCard[]=[];
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones.');
  if(!Number.isFinite(player.lp))throw new Error('LP compartilhado inválido.');
  for(const card of player.extra??[])if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion no Extra Deck.');
  for(const card of [...player.deck,...player.hand,...player.backrow,...(player.field?[player.field]:[])])
   if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalCard);
 }
 for(const [seat,held] of Object.entries(duel.reserves)){
  if(!isSeat(Number(seat)))throw new Error('Reserva física inválida.');
  for(const card of held.extra??[])if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion no Extra Deck.');
  for(const card of [...held.deck,...held.hand])if(cardIsFusion(card.id))illegalFusionZones.push(card as PhysicalCard);
 }
 if(illegalFusionZones.length)throw new Error('Fusion Monster fora do Extra Deck.');
 for(const card of tagInventory(duel).filter(c=>c.entityKind!=='token')){
  const seat=physicalSeat(card.uid);if(seat===null)throw new Error('Carta sem proprietário físico: '+card.uid);
  if(!getDuelCard(card.id))throw new Error('Carta física sem metadados habilitados: '+card.id);
  if(cardIsFusion(card.id))extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Field Zone is separate; a hand may exceed six until the active seat's End Phase.
}
function findMonster(duel:TagDuel,uid:string):{team:ChaosriderTeam;monster:Monster}|undefined{
 for(const team of [0,1] as const){const monster=duel.core.players[team].monsters.find(m=>m.uid===uid);if(monster)return {team,monster};}
 return undefined;
}
function sourceStillMonster(duel:TagDuel,uid:string,binding:TargetBinding):{team:ChaosriderTeam;monster:Monster}|undefined{
 const found=findMonster(duel,uid);
 return binding.zone==='monsters'&&targetBindingValid(duel.core,binding)&&found?.monster.faceUp?found:undefined;
}
function assertActivationWindow(duel:TagDuel,team:ChaosriderTeam,seat:ChaosriderSeat):void{
 if(!isTeam(team)||!isSeat(seat)||duel.cursor!==seat||duel.active[team]!==seat||duel.core.current!==team||
  duel.core.phase!=='main'||duel.core.resume!=='main'||duel.core.pending.kind!=='none'||
  duel.core.chain.length!==0||duel.core.priority!==team){
  throw new Error('Chaosrider Gustaph só pode ativar na Main Phase do assento ativo.');
 }
}
function paySpellBanishCost(duel:TagDuel,team:ChaosriderTeam,uids:readonly string[]):TagDuel{
 if(!Array.isArray(uids)||uids.length<1||uids.length>2||new Set(uids).size!==uids.length)
  throw new Error('Chaosrider deve banir de uma a duas Magias distintas.');
 const before=inventorySnapshot(duel),next=structuredClone(duel),player=next.core.players[team],selected:CardRef[]=[];
 for(const uid of uids){
  assertId(uid,'UID de custo');
  const card=player.grave.find(c=>c.uid===uid);
  const ownerSeat=physicalSeat(uid);
  if(!card||card.entityKind==='token'||getDuelCard(card.id)?.kind!=='spell'||ownerSeat===null||teamForSeat(ownerSeat)!==team)
   throw new Error('Custo inválido: somente Magias do Cemitério compartilhado da equipe controladora.');
  selected.push(card);
 }
 const chosen=new Set(uids);
 player.grave=player.grave.filter(card=>!chosen.has(card.uid));
 player.banished??=[];player.banished.push(...selected);
 synchronizeCardLifetimes(next.core);assertTagDuel(next);assertSameInventory(before,next);return next;
}
function sameIds(a:readonly string[],b:readonly string[]):boolean{return JSON.stringify(a)===JSON.stringify(b);}
function assertSession(session:ChaosriderGustaphSession):void{
 if(!session||!session.duel||!session.pending||!session.resolved||!session.activations||!session.usedTurn||!session.bonuses)
  throw new Error('Sessão Chaosrider inválida.');
 assertTagDuel(session.duel);assertChaosriderTagRules(session.duel);
}
export const defaultChaosriderLookup:ChaosriderLookup=(id)=>
 id===CHAOSRIDER_GUSTAPH_ID?{kind:'monster',effect:'chaosrider'}:undefined;

export function createChaosriderGustaphAdapter(lookup:ChaosriderLookup=defaultChaosriderLookup){
 if(typeof lookup!=='function')throw new Error('Consulta Chaosrider inválida.');
 function createSession(duel:TagDuel):ChaosriderGustaphSession{
  assertTagDuel(duel);assertChaosriderTagRules(duel);
  return {duel:structuredClone(duel),pending:{},resolved:{},activations:{},usedTurn:{},bonuses:{}};
 }
 function activate(session:ChaosriderGustaphSession,activationId:string,sourceUid:string,activeSeat:ChaosriderSeat,banishedUids:readonly string[]):ChaosriderActivationReceipt{
  assertSession(session);assertId(activationId,'ID de ativação');assertId(sourceUid,'UID da fonte');
  const previous=session.activations[activationId];
  if(previous){
   if(previous.sourceUid!==sourceUid||!sameIds(previous.banishedUids,banishedUids))
    throw new Error('ID de ativação Chaosrider reutilizado com fatos diferentes.');
   return {...previous,replayed:true};
  }
  const found=findMonster(session.duel,sourceUid);
  if(!found||!found.monster.faceUp||lookup(found.monster.id)?.kind!=='monster'||lookup(found.monster.id)?.effect!=='chaosrider')
   throw new Error('Fonte Chaosrider não está face-up no campo.');
  assertActivationWindow(session.duel,found.team,activeSeat);
  if(!Array.isArray(banishedUids)||banishedUids.length<1||banishedUids.length>2)
   throw new Error('Chaosrider deve banir de uma a duas Magias.');
  const sourceSeat=physicalSeat(sourceUid);if(sourceSeat===null)throw new Error('Fonte Chaosrider sem proprietário físico.');
  const binding=bindTarget(session.duel.core,sourceUid);
  if(!binding||binding.zone!=='monsters')throw new Error('Binding da fonte Chaosrider ausente.');
  const useKey=sourceUid+'@'+binding.epoch;
  if(session.usedTurn[useKey]===session.duel.core.turn)throw new Error('Chaosrider já ativou neste turno.');
  const turn=session.duel.core.turn,team=found.team,amount=banishedUids.length*300;
  const expiresAfterTurn=turn+1,expiresAfterTeam=(1-team) as ChaosriderTeam;
  const next=paySpellBanishCost(session.duel,team,banishedUids);
  session.duel=next;session.usedTurn[useKey]=turn;
  const plan:ChaosriderPlan={activationId,sourceUid,sourceTeam:team,sourceSeat,sourceBinding:binding,turn,
   banishedUids:[...banishedUids],atkGain:amount,expiresAfterTurn,expiresAfterTeam};
  session.pending[activationId]=plan;
  const receipt:ChaosriderActivationReceipt={activationId,sourceUid,banishedUids:[...banishedUids],atkGain:amount,
   expiresAfterTurn,expiresAfterTeam,replayed:false};
  session.activations[activationId]=receipt;assertSession(session);return receipt;
 }
 function resolve(session:ChaosriderGustaphSession,activationId:string,options:{negatedActivation?:boolean;negatedEffect?:boolean}={}):ChaosriderResolution{
  assertSession(session);assertId(activationId,'ID de ativação');
  const previous=session.resolved[activationId];if(previous)return {...previous,replayed:true};
  const plan=session.pending[activationId];if(!plan)throw new Error('Ativação Chaosrider não encontrada.');
  let status:ChaosriderResolution['status'],currentControllerTeam:ChaosriderTeam|undefined;
  if(options.negatedActivation)status='activation-negated';
  else if(options.negatedEffect)status='effect-negated';
  else{
   const source=sourceStillMonster(session.duel,plan.sourceUid,plan.sourceBinding);
   if(!source)status='source-left-field';
   else{status='boosted';currentControllerTeam=source.team;
    session.bonuses[plan.sourceUid]={sourceUid:plan.sourceUid,sourceTeam:plan.sourceTeam,sourceBinding:plan.sourceBinding,
     amount:plan.atkGain,expiresAfterTurn:plan.expiresAfterTurn,expiresAfterTeam:plan.expiresAfterTeam};}
  }
  const result:ChaosriderResolution={activationId,sourceUid:plan.sourceUid,atkGain:plan.atkGain,
   expiresAfterTurn:plan.expiresAfterTurn,expiresAfterTeam:plan.expiresAfterTeam,
   ...(currentControllerTeam!==undefined?{currentControllerTeam}:{}),status,replayed:false};
  delete session.pending[activationId];session.resolved[activationId]=result;assertSession(session);return result;
 }
 function bonus(session:ChaosriderGustaphSession,uid:string):number{
  assertSession(session);const entry=session.bonuses[uid];if(!entry)return 0;
  if(session.duel.core.turn>entry.expiresAfterTurn||!sourceStillMonster(session.duel,entry.sourceUid,entry.sourceBinding)){
   delete session.bonuses[uid];return 0;
  }
  return entry.amount;
 }
 function effectiveAtk(session:ChaosriderGustaphSession,uid:string):number|undefined{
  assertSession(session);const found=findMonster(session.duel,uid);if(!found)return;
  return Math.max(0,(getDuelCard(found.monster.id)?.atk??0)+found.monster.atkBoost+bonus(session,uid));
 }
 function expireBonuses(session:ChaosriderGustaphSession,completedTurn:number,completedTeam:ChaosriderTeam):string[]{
  assertSession(session);
  if(!Number.isSafeInteger(completedTurn)||completedTurn<1||!isTeam(completedTeam))throw new Error('Janela de expiração Chaosrider inválida.');
  const expired:string[]=[];
  for(const [uid,entry] of Object.entries(session.bonuses)){
   if(completedTurn>=entry.expiresAfterTurn&&completedTeam===entry.expiresAfterTeam){delete session.bonuses[uid];expired.push(uid);}
  }
  assertSession(session);return expired;
 }
 return {createSession,activate,resolve,bonus,effectiveAtk,expireBonuses};
}
