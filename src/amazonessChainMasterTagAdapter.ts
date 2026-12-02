import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {CardRef,DuelState} from './duelEngine';

export const AMAZONESS_CHAIN_MASTER_ID='29654737';
export const AMAZONESS_CHAIN_MASTER_KONAMI_CID=5291;
export const AMAZONESS_CHAIN_MASTER_LP_COST=1500;

export type ChainMasterSeat=0|1|2|3;
export type ChainMasterTeam=0|1;
export type ChainMasterDefinition={id:string;name:string;kind:'monster';effect:'chain-master'};
export type ChainMasterLookup=(id:string)=>ChainMasterDefinition|undefined;
export type ChainMasterCardInfo={kind?:string;name?:string;englishName?:string;fusion?:boolean};
export type ChainMasterInfoLookup=(id:string)=>ChainMasterCardInfo|undefined;
export type ChainMasterNegationCheck=(duel:DuelState,uid:string)=>boolean;

type HeldCards={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type LocatedCard={team:ChainMasterTeam;card:CardRef};
type SnapshotCard={uid:string;id:string;name:string;kind:string;ownerSeat:ChainMasterSeat;holderSeat:ChainMasterSeat;binding:TargetBinding};
type PrivateHandCard=Omit<SnapshotCard,'binding'>;
type HandSnapshot={viewerSeat:ChainMasterSeat;holderSeat:ChainMasterSeat;cards:SnapshotCard[];fingerprint:string};

export type AmazonessChainMasterBattleEvent={
 eventId:string;turn:number;phase:'battle';turnSeat:ChainMasterSeat;
 controllerTeam:ChainMasterTeam;controllerSeat:ChainMasterSeat;opponentSeat:ChainMasterSeat;
 sourceUid:string;destroyedByBattle:true;sentToGY:true
};
export type AmazonessChainMasterPlan={
 eventId:string;sourceUid:string;sourceOwnerSeat:ChainMasterSeat;controllerTeam:ChainMasterTeam;
 controllerSeat:ChainMasterSeat;opponentSeat:ChainMasterSeat;turnSeat:ChainMasterSeat;turn:number;
 lpCost:1500;lpTeam:ChainMasterTeam;lpBefore:number;sourceBinding:TargetBinding;fingerprint:string
};
export type AmazonessChainMasterStatus='resolved'|'effect-negated'|'seat-changed'|'stale-choice'|'no-legal-monster'|'duplicate';
export type AmazonessChainMasterPublicResult={
 eventId:string;sourceUid:string;status:AmazonessChainMasterStatus;lpCost:1500;
 lpTeam:ChainMasterTeam;costTiming:'activation';replayed:boolean
};
export type AmazonessChainMasterPrivateResult={
 recipientSeat:ChainMasterSeat;sourceSeat:ChainMasterSeat;destinationSeat:ChainMasterSeat;
 ownerSeat:ChainMasterSeat;cardUid:string;cardId:string;cardName:string
};
export type AmazonessChainMasterResolution={
 operation:'transfer-monster-to-hand';fromSeat:ChainMasterSeat;destinationSeat:ChainMasterSeat;
 ownerSeat:ChainMasterSeat;cardUid:string;cardId:string
};
export type AmazonessChainMasterResult={
 public:AmazonessChainMasterPublicResult;private?:AmazonessChainMasterPrivateResult;
 resolution?:AmazonessChainMasterResolution;replayed:boolean;
 originalStatus?:Exclude<AmazonessChainMasterStatus,'duplicate'>
};
type CachedResult={fingerprint:string;controllerSeat:ChainMasterSeat;result:AmazonessChainMasterResult};
export type AmazonessChainMasterSession={
 duel:TagDuel;lookup:ChainMasterLookup;infoLookup:ChainMasterInfoLookup;isNegated:ChainMasterNegationCheck;
 pending:Record<string,AmazonessChainMasterPlan>;handSnapshots:Record<string,HandSnapshot>;
 receipts:Record<string,CachedResult>;uses:Record<string,string>
};

const definitions:Readonly<Record<string,ChainMasterDefinition>>={
 [AMAZONESS_CHAIN_MASTER_ID]:{id:AMAZONESS_CHAIN_MASTER_ID,name:'Amazoness Chain Master',kind:'monster',effect:'chain-master'}
};
export function defaultAmazonessChainMasterLookup(id:string):ChainMasterDefinition|undefined{return definitions[id];}

function assertId(value:string,label:string):void{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function physicalSeat(uid:string):ChainMasterSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as ChainMasterSeat;
}
function heldForSeat(duel:TagDuel,seat:ChainMasterSeat):HeldCards{
 const team=(seat%2) as ChainMasterTeam;
 const held=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!held)throw new Error('Mão/Deck ausente para o assento físico '+seat+'.');
 return held;
}
function findInGrave(duel:TagDuel,team:ChainMasterTeam,uid:string):LocatedCard|undefined{
 const matches=duel.core.players[team].grave.filter(card=>card.uid===uid);
 if(matches.length>1)throw new Error('UID duplicado no Cemitério compartilhado.');
 return matches[0]?{team,card:matches[0]}:undefined;
}
function cardInfo(id:string,lookup:ChainMasterInfoLookup):ChainMasterCardInfo|undefined{
 return lookup(id)??(getDuelCard(id) as ChainMasterCardInfo|undefined);
}
function displayName(info:ChainMasterCardInfo):string{return info.englishName||info.name||'Carta sem nome';}
function eventKey(eventId:string,sourceUid:string):string{return eventId+':'+sourceUid;}

export function assertAmazonessChainMasterRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('Amazoness Chain Master exige TagDuel clássico.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.extraDeckMax!==5||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.handLimit!==6||rules.handCheck!=='end')throw new Error('Perfil clássico do proprietário divergente.');
 for(const player of duel.core.players){
  if(player.monsters.length>3||player.backrow.length>3)throw new Error('Limite de zonas 3+3 excedido.');
 }
 const extraUids=new Set<string>();
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const ref of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const seat=physicalSeat(ref.uid),info=getDuelCard(ref.id) as ChainMasterCardInfo|undefined;
  if(!info)throw new Error('Carta fora do catálogo habilitado: '+ref.id);
  if(extraUids.has(ref.uid)||info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)
   throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // A Field Zone is separate. The six-card hand check belongs only to End Phase.
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(value=>value.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado: '+card.uid);
  result.set(card.uid,card.id);
 }
 return result;
}
function assertInventoryUnchanged(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id))
  throw new Error('O adapter alterou ou concedeu inventário.');
}
function assertSession(session:AmazonessChainMasterSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.infoLookup!=='function'||typeof session.isNegated!=='function'||
  !session.pending||!session.handSnapshots||!session.receipts||!session.uses)
  throw new Error('Sessão Amazoness Chain Master inválida.');
 assertAmazonessChainMasterRules(session.duel);
}
function seatsStillMatch(duel:TagDuel,plan:AmazonessChainMasterPlan):boolean{
 const opponentTeam=(1-plan.controllerTeam) as ChainMasterTeam;
 return duel.core.turn===plan.turn&&duel.cursor===plan.turnSeat&&
  duel.core.current===(plan.turnSeat%2)&&duel.active[plan.controllerTeam]===plan.controllerSeat&&
  duel.active[opponentTeam]===plan.opponentSeat;
}
function privateSnapshot(session:AmazonessChainMasterSession,plan:AmazonessChainMasterPlan):HandSnapshot{
 const key=eventKey(plan.eventId,plan.sourceUid),existing=session.handSnapshots[key];
 if(existing)return existing;
 if(session.isNegated(session.duel.core,plan.sourceUid))throw new Error('Efeito negado não pode inspecionar a mão.');
 if(!seatsStillMatch(session.duel,plan))throw new Error('Assentos físicos mudaram antes da inspeção.');
 const held=heldForSeat(session.duel,plan.opponentSeat);
 const cards=held.hand.map(card=>{
  const info=cardInfo(card.id,session.infoLookup);
  if(!info)throw new Error('Metadados ausentes para carta na mão privada.');
  const binding=bindTarget(session.duel.core,card.uid);
  if(!binding||binding.zone!=='hand')throw new Error('Não foi possível vincular carta da mão privada.');
  return {uid:card.uid,id:card.id,name:displayName(info),kind:info.kind??'unknown',
   ownerSeat:physicalSeat(card.uid),holderSeat:plan.opponentSeat,binding};
 });
 const snapshot:HandSnapshot={viewerSeat:plan.controllerSeat,holderSeat:plan.opponentSeat,cards,
  fingerprint:fingerprint(cards.map(card=>({uid:card.uid,id:card.id,ownerSeat:card.ownerSeat,binding:card.binding})))};
 session.handSnapshots[key]=snapshot;
 return snapshot;
}

export function createAmazonessChainMasterSession(
 input:TagDuel,lookup:ChainMasterLookup=defaultAmazonessChainMasterLookup,
 infoLookup:ChainMasterInfoLookup=(id)=>getDuelCard(id) as ChainMasterCardInfo|undefined,
 isNegated:ChainMasterNegationCheck=monsterEffectsNegated
):AmazonessChainMasterSession{
 assertAmazonessChainMasterRules(input);
 const duel=structuredClone(input);
 synchronizeCardLifetimes(duel.core);
 const session:AmazonessChainMasterSession={duel,lookup,infoLookup,isNegated,pending:{},handSnapshots:{},receipts:{},uses:{}};
 assertSession(session);return session;
}

/** Activation is only legal after battle destruction and the card reaching its owner's shared GY.
 * The 1500 LP payment is an activation-time instruction for the central resolver; this adapter never pays it.
 */
export function prepareAmazonessChainMasterEffect(
 session:AmazonessChainMasterSession,event:AmazonessChainMasterBattleEvent,sourceUid:string
):AmazonessChainMasterPlan{
 assertSession(session);assertId(sourceUid,'Fonte');assertId(event.eventId,'Evento de batalha');
 if(event.sourceUid!==sourceUid||event.destroyedByBattle!==true||event.sentToGY!==true||event.phase!=='battle'||
  !Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn||
  !Number.isInteger(event.controllerTeam)||![0,1].includes(event.controllerTeam)||
  !Number.isInteger(event.turnSeat)||event.turnSeat<0||event.turnSeat>3||
  !Number.isInteger(event.controllerSeat)||event.controllerSeat<0||event.controllerSeat>3||
  !Number.isInteger(event.opponentSeat)||event.opponentSeat<0||event.opponentSeat>3)
  throw new Error('Evento de destruição por batalha inválido.');
 const controllerTeam=event.controllerTeam,opponentTeam=(1-controllerTeam) as ChainMasterTeam;
 if(event.controllerSeat%2!==controllerTeam||event.opponentSeat%2!==opponentTeam||
  event.turnSeat!==session.duel.cursor||session.duel.core.phase!=='battle'||
  session.duel.core.current!==(event.turnSeat%2)||
  session.duel.active[controllerTeam]!==event.controllerSeat||
  session.duel.active[opponentTeam]!==event.opponentSeat)
  throw new Error('Rotação/assentos físicos incompatíveis com o gatilho.');
 const sourceOwnerSeat=physicalSeat(sourceUid);
 if(sourceOwnerSeat%2!==controllerTeam)throw new Error('A carta deve retornar ao Cemitério de sua equipe proprietária.');
 const source=findInGrave(session.duel,controllerTeam,sourceUid);
 if(!source||session.lookup(source.card.id)?.effect!=='chain-master')
  throw new Error('Amazoness Chain Master precisa ter sido destruída em batalha e enviada ao Cemitério.');
 const sourceBinding=bindTarget(session.duel.core,sourceUid);
 if(!sourceBinding||sourceBinding.zone!=='grave')throw new Error('Binding do Cemitério inválido.');
 const lpBefore=session.duel.core.players[controllerTeam].lp;
 if(!Number.isSafeInteger(lpBefore)||lpBefore<AMAZONESS_CHAIN_MASTER_LP_COST)
  throw new Error('LP compartilhado insuficiente para pagar 1500.');
 const payload={eventId:event.eventId,sourceUid,sourceOwnerSeat,controllerTeam,
  controllerSeat:event.controllerSeat,opponentSeat:event.opponentSeat,turnSeat:event.turnSeat,
  turn:event.turn,lpCost:AMAZONESS_CHAIN_MASTER_LP_COST as 1500,lpTeam:controllerTeam,lpBefore,sourceBinding};
 const key=eventKey(event.eventId,sourceUid),useKey=sourceUid+':'+event.turn;
 if(Object.hasOwn(session.pending,key)||Object.hasOwn(session.receipts,key)||Object.hasOwn(session.uses,useKey))
  throw new Error('Este gatilho de Amazoness Chain Master já foi preparado.');
 const plan:AmazonessChainMasterPlan={...payload,fingerprint:fingerprint(payload)};
 session.pending[key]=plan;session.uses[useKey]=key;
 assertSession(session);return structuredClone(plan);
}

/** Full hand inspection is returned only to the active physical seat of the controller team.
 * The inactive partner and all public projections receive no card identities.
 */
export function getAmazonessChainMasterPrivateHandView(
 session:AmazonessChainMasterSession,eventId:string,sourceUid:string,viewerSeat:ChainMasterSeat
):PrivateHandCard[]{
 assertSession(session);assertId(eventId,'Evento');assertId(sourceUid,'Fonte');
 const key=eventKey(eventId,sourceUid),plan=session.pending[key];
 if(!plan)throw new Error('Ativação Amazoness Chain Master não encontrada.');
 if(viewerSeat!==plan.controllerSeat)throw new Error('Somente o assento físico controlador ativo pode inspecionar a mão.');
 const before=inventorySnapshot(session.duel),snapshot=privateSnapshot(session,plan);
 assertInventoryUnchanged(before,session.duel);
 return structuredClone(snapshot.cards.map(({binding,...card})=>card));
}

/** Only Monster Cards from the inspected hand can be selected. */
export function getAmazonessChainMasterChoiceOptions(
 session:AmazonessChainMasterSession,eventId:string,sourceUid:string,viewerSeat:ChainMasterSeat
):PrivateHandCard[]{
 const cards=getAmazonessChainMasterPrivateHandView(session,eventId,sourceUid,viewerSeat);
 return cards.filter(card=>card.kind==='monster');
}

/** Produces a private transfer instruction. No hand, GY, LP, zone or inventory is mutated here. */
export function resolveAmazonessChainMasterEffect(
 session:AmazonessChainMasterSession,eventId:string,sourceUid:string,viewerSeat:ChainMasterSeat,
 selectedUid?:string,effectNegated=false
):AmazonessChainMasterResult{
 assertSession(session);assertId(eventId,'Evento');assertId(sourceUid,'Fonte');
 if(!Number.isInteger(viewerSeat)||viewerSeat<0||viewerSeat>3)throw new Error('Assento de resolução inválido.');
 if(selectedUid!==undefined)assertId(selectedUid,'Carta escolhida');
 const key=eventKey(eventId,sourceUid),cached=session.receipts[key];
 if(cached){
  if(viewerSeat!==cached.controllerSeat)throw new Error('Somente o assento controlador pode receber o resultado privado.');
  const original=cached.result;
  return {...structuredClone(original),public:{...original.public,status:'duplicate',replayed:true},
   replayed:true,originalStatus:original.public.status as Exclude<AmazonessChainMasterStatus,'duplicate'>};
 }
 const plan=session.pending[key];
 if(!plan)throw new Error('Ativação Amazoness Chain Master não encontrada.');
 if(viewerSeat!==plan.controllerSeat)throw new Error('Somente o assento controlador pode resolver a transferência privada.');
 const before=inventorySnapshot(session.duel);
 let status:AmazonessChainMasterStatus='no-legal-monster';
 let privateResult:AmazonessChainMasterPrivateResult|undefined;
 let resolution:AmazonessChainMasterResolution|undefined;
 if(effectNegated||session.isNegated(session.duel.core,sourceUid))status='effect-negated';
 else if(!seatsStillMatch(session.duel,plan))status='seat-changed';
 else{
  const snapshot=privateSnapshot(session,plan);
  const options=snapshot.cards.filter(card=>card.kind==='monster');
  if(!options.length){
   if(selectedUid!==undefined)throw new Error('Não existe monstro elegível na mão inspecionada.');
   status='no-legal-monster';
  }else{
   if(selectedUid===undefined)throw new Error('Escolha um monstro da mão inspecionada.');
   const selected=options.find(card=>card.uid===selectedUid);
   if(!selected)throw new Error('A escolha não pertence às opções privadas autorizadas.');
   const current=heldForSeat(session.duel,plan.opponentSeat).hand.find(card=>card.uid===selected.uid);
   if(!current||!targetBindingValid(session.duel.core,selected.binding)||
    current.id!==selected.id||cardInfo(current.id,session.infoLookup)?.kind!=='monster'){
    status='stale-choice';
   }else{
    status='resolved';
    privateResult={recipientSeat:plan.controllerSeat,sourceSeat:plan.opponentSeat,
     destinationSeat:plan.controllerSeat,ownerSeat:selected.ownerSeat,
     cardUid:selected.uid,cardId:selected.id,cardName:selected.name};
    resolution={operation:'transfer-monster-to-hand',fromSeat:plan.opponentSeat,
     destinationSeat:plan.controllerSeat,ownerSeat:selected.ownerSeat,cardUid:selected.uid,cardId:selected.id};
   }
  }
 }
 const result:AmazonessChainMasterResult={
  public:{eventId,sourceUid,status,lpCost:plan.lpCost,lpTeam:plan.lpTeam,costTiming:'activation',replayed:false},
  ...(privateResult?{private:privateResult}:{}),...(resolution?{resolution}:{}),replayed:false
 };
 session.receipts[key]={fingerprint:plan.fingerprint,controllerSeat:plan.controllerSeat,result};
 delete session.pending[key];
 assertSession(session);assertInventoryUnchanged(before,session.duel);
 return structuredClone(result);
}
