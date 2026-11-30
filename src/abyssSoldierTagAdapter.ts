import type {CardRef,DuelState,Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';

export const ABYSS_SOLDIER_ID='18318842';
export const ABYSS_SOLDIER_KONAMI_CID=5927;

type Team=0|1;
type Seat=0|1|2|3;
type FieldZone='monsters'|'backrow'|'field';
export type AbyssSoldierCardInfo={kind:'monster'|'spell'|'trap';attribute?:string|null;fusion?:boolean;field?:boolean;effect?:string};
export type AbyssSoldierLookup=(id:string)=>AbyssSoldierCardInfo|undefined;
export type AbyssSoldierNegationCheck=(duel:DuelState,uid:string)=>boolean;
type Held={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type LocatedMonster={team:Team;monster:Monster};
type LocatedFieldCard={team:Team;zone:FieldZone;card:CardRef & Record<string,any>};

export type AbyssSoldierActivation={
 activationId:string;
 sourceUid:string;
 sourceId:string;
 sourcePhysicalOwnerSeat:Seat;
 controllerTeam:Team;
 activeSeat:Seat;
 turn:number;
 discardUid:string;
 discardId:string;
 discardPhysicalOwnerSeat:Seat;
 targetUid:string;
 targetId:string;
 targetPhysicalOwnerSeat:Seat;
 targetZone:FieldZone;
 targetBinding:TargetBinding;
};
export type AbyssSoldierResolution={
 activationId:string;
 cardId:string;
 sourceUid:string;
 sourcePhysicalOwnerSeat:Seat;
 controllerTeam:Team;
 activeSeat:Seat;
 discardUid:string;
 targetUid:string;
 targetPhysicalOwnerSeat:Seat;
 targetZone:FieldZone;
 sourceActivationNegated:boolean;
 sourceStillOnFieldAtResolution:boolean;
 effectApplied:boolean;
 recipientSeat:Seat|null;
 recipientTeam:Team|null;
 teamLifePoints:[number,number];
 status:'resolved'|'effect-negated'|'target-moved'|'duplicate';
 replayed:boolean;
 originalStatus?:Exclude<AbyssSoldierResolution['status'],'duplicate'>;
};
export type AbyssSoldierSession={
 duel:TagDuel;
 lookup:AbyssSoldierLookup;
 isNegated:AbyssSoldierNegationCheck;
 pending:Record<string,AbyssSoldierActivation>;
 receipts:Record<string,AbyssSoldierResolution>;
 used:Record<string,number>;
};
export type AbyssSoldierActivationResult={
 activationId:string;
 cardId:string;
 sourceUid:string;
 sourcePhysicalOwnerSeat:Seat;
 controllerTeam:Team;
 activeSeat:Seat;
 discardUid:string;
 discardPhysicalOwnerSeat:Seat;
 targetUid:string;
 targetPhysicalOwnerSeat:Seat;
 targetZone:FieldZone;
 costPaid:true;
 targetBound:true;
};
const isTeam=(v:unknown):v is Team=>v===0||v===1;
const isSeat=(v:unknown):v is Seat=>Number.isInteger(v)&&Number(v)>=0&&Number(v)<=3;

export const defaultAbyssSoldierLookup:AbyssSoldierLookup=id=>{
 if(id===ABYSS_SOLDIER_ID)return {kind:'monster',attribute:'WATER',effect:'abyss-soldier'};
 const card=getDuelCard(id);
 if(!card)return undefined;
 return {kind:card.kind as AbyssSoldierCardInfo['kind'],attribute:card.attribute??undefined,fusion:!!card.fusion,field:!!card.field};
};

function physicalSeat(uid:string):Seat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico sem assento proprietário verificável.');
 return Number(match[1]) as Seat;
}
function heldForSeat(duel:TagDuel,seat:Seat):Held{
 const team=(seat%2) as Team;
 if(duel.active[team]===seat)return duel.core.players[team] as Held;
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('A mão/deck privado do proprietário físico não está disponível.');
 return held as Held;
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||!Array.isArray(duel.core.players)||
  duel.core.players.length!==2||!Array.isArray(duel.active)||duel.active.length!==2||
  !Array.isArray(duel.members)||duel.members.length!==4||!duel.reserves||
  !duel.core.teamRotation||!Array.isArray(duel.core.chain)){
  throw new Error('Abyss Soldier exige TagDuel clássico 2v2.');
 }
 assertTagDuel(duel);
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado: '+card.uid);
  physicalSeat(card.uid);result.set(card.uid,card.id);
 }
 return result;
}
function assertSameInventory(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O efeito alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O efeito alterou a identidade física: '+uid);
}
function handSnapshot(duel:TagDuel):string[][]{
 return [0,1,2,3].map(seat=>heldForSeat(duel,seat as Seat).hand.map(c=>c.uid).sort());
}
function assertHandDelta(before:string[][],duel:TagDuel,changedSeat:Seat|null,addedUid?:string,removedUid?:string):void{
 const after=handSnapshot(duel);
 for(let seat=0;seat<4;seat++){
  const expected=[...before[seat]];
  if(seat===changedSeat&&removedUid){
   const index=expected.indexOf(removedUid);
   if(index<0)throw new Error('A mão privada não continha o custo esperado.');
   expected.splice(index,1);
  }
  if(seat===changedSeat&&addedUid)expected.push(addedUid);
  expected.sort();
  if(JSON.stringify(expected)!==JSON.stringify(after[seat]))throw new Error('O efeito alterou uma mão privada não autorizada: assento '+seat+'.');
 }
}
function findMonster(core:DuelState,uid:string):LocatedMonster|undefined{
 for(const team of [0,1] as const){
  const monster=core.players[team].monsters.find(card=>card.uid===uid);
  if(monster)return {team,monster};
 }
 return undefined;
}
function findFieldCard(core:DuelState,uid:string):LocatedFieldCard|undefined{
 for(const team of [0,1] as const){
  const player=core.players[team];
  const monster=player.monsters.find(card=>card.uid===uid);
  if(monster)return {team,zone:'monsters',card:monster as CardRef & Record<string,any>};
  const backrow=player.backrow.find(card=>card.uid===uid);
  if(backrow)return {team,zone:'backrow',card:backrow as CardRef & Record<string,any>};
  if(player.field?.uid===uid)return {team,zone:'field',card:player.field as CardRef & Record<string,any>};
 }
 return undefined;
}
function removeFieldCard(duel:TagDuel,located:LocatedFieldCard):CardRef{
 const player=duel.core.players[located.team];
 if(located.zone==='field'){
  if(player.field?.uid!==located.card.uid)throw new Error('A carta da Field Zone mudou antes da resolução.');
  const card=player.field;delete player.field;return {uid:card.uid,id:card.id};
 }
 const list=located.zone==='monsters'?player.monsters:player.backrow;
 const index=list.findIndex(card=>card.uid===located.card.uid);
 if(index<0)throw new Error('A carta deixou o campo antes da resolução.');
 const [card]=list.splice(index,1);return {uid:card.uid,id:card.id};
}
function addToPhysicalOwnerHand(duel:TagDuel,card:CardRef):Seat{
 const seat=physicalSeat(card.uid);
 heldForSeat(duel,seat).hand.push({uid:card.uid,id:card.id});
 return seat;
}
function assertPhysicalRules(session:Pick<AbyssSoldierSession,'duel'|'lookup'>):void{
 const duel=session.duel;assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.extraDeckMax!==5||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5 são obrigatórios.');
 }
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(duel)){
  if(card.entityKind==='token')continue;
  const seat=physicalSeat(card.uid),info=session.lookup(card.id)??(()=>{const c=getDuelCard(card.id);return c?{kind:c.kind as AbyssSoldierCardInfo['kind'],attribute:c.attribute,fusion:!!c.fusion}:undefined;})();
  if(!info)throw new Error('Carta física sem metadados verificáveis: '+card.id);
  if(info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 for(const team of [0,1] as const){
  const player=duel.core.players[team];
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones na equipe.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones na equipe.');
  if(player.field){
   const info=session.lookup(player.field.id)??getDuelCard(player.field.id);
   if(info?.kind!=='spell'||info.field!==true)throw new Error('A Field Zone é separada da backrow e aceita somente Magias de Campo.');
  }
 }
 // A mão é limitada apenas ao encerrar a End Phase; este adapter nunca descarta por conta própria.
}
function assertSession(session:AbyssSoldierSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||!session.pending||typeof session.pending!=='object'||
  !session.receipts||typeof session.receipts!=='object'||!session.used||typeof session.used!=='object'){
  throw new Error('Sessão Abyss Soldier inválida.');
 }
 assertPhysicalRules(session);
 for(const [id,a] of Object.entries(session.pending)){
  if(!id||!a||a.activationId!==id||a.sourceId!==ABYSS_SOLDIER_ID||
   !isSeat(a.sourcePhysicalOwnerSeat)||!isSeat(a.activeSeat)||!isTeam(a.controllerTeam)||
   !Number.isSafeInteger(a.turn)||a.turn<1||typeof a.targetUid!=='string'||
   !isSeat(a.targetPhysicalOwnerSeat)||!['monsters','backrow','field'].includes(a.targetZone)||
   a.targetBinding.uid!==a.targetUid||a.targetBinding.zone!==a.targetZone){
   throw new Error('Ativação pendente Abyss Soldier inválida.');
  }
 }
 for(const [uid,turn] of Object.entries(session.used))if(!uid||!Number.isSafeInteger(turn)||turn<1)throw new Error('Registro Once Per Turn inválido.');
}
export function createAbyssSoldierSession(
 duel:TagDuel,
 lookup:AbyssSoldierLookup=defaultAbyssSoldierLookup,
 isNegated:AbyssSoldierNegationCheck=(core,uid)=>monsterEffectsNegated(core,uid)
):AbyssSoldierSession{
 const session={duel:structuredClone(duel),lookup,isNegated,pending:{},receipts:{},used:{}};
 assertPhysicalRules(session);return session;
}
export function assertAbyssSoldierRules(session:AbyssSoldierSession):void{assertSession(session);}

export function activateAbyssSoldier(
 input:AbyssSoldierSession,
 sourceUid:string,
 discardUid:string,
 targetUid:string,
 activationId:string
):{session:AbyssSoldierSession;result:AbyssSoldierActivationResult}{
 assertSession(input);
 if(!activationId||input.pending[activationId]||input.receipts[activationId])throw new Error('ID de ativação duplicado ou vazio.');
 const duel=structuredClone(input.duel),next:AbyssSoldierSession={...input,duel,pending:{...input.pending},receipts:{...input.receipts},used:{...input.used}};
 const source=findMonster(duel.core,sourceUid);
 if(!source||!source.monster.faceUp||input.lookup(source.monster.id)?.effect!=='abyss-soldier')throw new Error('A fonte deve ser um Abyss Soldier face-up no campo.');
 const controllerTeam=source.team,activeSeat=duel.active[controllerTeam] as Seat,turn=duel.core.turn;
 if(duel.core.current!==controllerTeam||duel.core.phase!=='main')throw new Error('Abyss Soldier só pode ser ativado na Main Phase da equipe controladora.');
 if(next.used[sourceUid]===turn)throw new Error('Abyss Soldier já ativou seu efeito neste turno.');
 const held=heldForSeat(duel,activeSeat),discardIndex=held.hand.findIndex(card=>card.uid===discardUid);
 if(discardIndex<0)throw new Error('O custo deve sair da mão privada do assento ativo.');
 const discard=held.hand[discardIndex],discardInfo=input.lookup(discard.id)??getDuelCard(discard.id);
 if(discardInfo?.kind!=='monster'||discardInfo.attribute!=='WATER')throw new Error('O custo exige exatamente um monstro WATER.');
 const discardPhysicalOwnerSeat=physicalSeat(discard.uid);
 if(discardPhysicalOwnerSeat%2!==controllerTeam)throw new Error('O custo pertence a uma equipe diferente da controladora.');
 const target=findFieldCard(duel.core,targetUid);
 if(!target)throw new Error('O alvo deve ser uma carta atualmente no campo.');
 const binding=bindTarget(duel.core,targetUid);
 if(!binding||!['monsters','backrow','field'].includes(binding.zone))throw new Error('O alvo não possui vínculo de zona verificável.');
 const beforeInventory=inventorySnapshot(duel),beforeHands=handSnapshot(duel);
 held.hand.splice(discardIndex,1);
 duel.core.players[controllerTeam].grave.push({uid:discard.uid,id:discard.id});
 synchronizeCardLifetimes(duel.core);
 next.used[sourceUid]=turn;
 const activation:AbyssSoldierActivation={
  activationId,sourceUid,sourceId:ABYSS_SOLDIER_ID,sourcePhysicalOwnerSeat:physicalSeat(sourceUid),
  controllerTeam,activeSeat,turn,discardUid:discard.uid,discardId:discard.id,discardPhysicalOwnerSeat,
  targetUid,targetId:target.card.id,targetPhysicalOwnerSeat:physicalSeat(target.card.uid),
  targetZone:binding.zone as FieldZone,targetBinding:binding
 };
 next.pending[activationId]=activation;
 assertSameInventory(beforeInventory,duel);
 assertHandDelta(beforeHands,duel,activeSeat,undefined,discard.uid);
 assertPhysicalRules(next);
 return {session:next,result:{
  activationId,cardId:ABYSS_SOLDIER_ID,sourceUid,sourcePhysicalOwnerSeat:activation.sourcePhysicalOwnerSeat,
  controllerTeam,activeSeat,discardUid:discard.uid,discardPhysicalOwnerSeat,targetUid,
  targetPhysicalOwnerSeat:activation.targetPhysicalOwnerSeat,targetZone:activation.targetZone,
  costPaid:true,targetBound:true
 }};
}

export function resolveAbyssSoldier(
 input:AbyssSoldierSession,
 activationId:string
):{session:AbyssSoldierSession;result:AbyssSoldierResolution}{
 assertSession(input);
 const prior=input.receipts[activationId];
 if(prior)return {session:input,result:{...prior,status:'duplicate',replayed:true,originalStatus:prior.status as Exclude<AbyssSoldierResolution['status'],'duplicate'>}};
 const activation=input.pending[activationId];
 if(!activation)throw new Error('Ativação Abyss Soldier desconhecida.');
 const duel=structuredClone(input.duel),next:AbyssSoldierSession={...input,duel,pending:{...input.pending},receipts:{...input.receipts},used:{...input.used}};
 const beforeInventory=inventorySnapshot(duel),beforeHands=handSnapshot(duel);
 const sourceStillOnFieldAtResolution=!!findMonster(duel.core,activation.sourceUid);
 const sourceActivationNegated=input.isNegated(duel.core,activation.sourceUid);
 let effectApplied=false,recipientSeat:Seat|null=null,status:AbyssSoldierResolution['status']='target-moved';
 if(!sourceActivationNegated&&targetBindingValid(duel.core,activation.targetBinding)){
  const target=findFieldCard(duel.core,activation.targetUid);
  if(target&&target.zone===activation.targetZone){
   const card=removeFieldCard(duel,target);
   recipientSeat=addToPhysicalOwnerHand(duel,card);
   effectApplied=true;status='resolved';
  }
 }else if(sourceActivationNegated)status='effect-negated';
 synchronizeCardLifetimes(duel.core);
 assertSameInventory(beforeInventory,duel);
 assertHandDelta(beforeHands,duel,effectApplied?recipientSeat:null,effectApplied?activation.targetUid:undefined);
 assertPhysicalRules(next);
 delete next.pending[activationId];
 const result:AbyssSoldierResolution={
  activationId,cardId:ABYSS_SOLDIER_ID,sourceUid:activation.sourceUid,
  sourcePhysicalOwnerSeat:activation.sourcePhysicalOwnerSeat,controllerTeam:activation.controllerTeam,
  activeSeat:activation.activeSeat,discardUid:activation.discardUid,targetUid:activation.targetUid,
  targetPhysicalOwnerSeat:activation.targetPhysicalOwnerSeat,targetZone:activation.targetZone,
  sourceActivationNegated,sourceStillOnFieldAtResolution,effectApplied,recipientSeat,
  recipientTeam:recipientSeat===null?null:(recipientSeat%2) as Team,
  teamLifePoints:[duel.core.players[0].lp,duel.core.players[1].lp],
  status,replayed:false
 };
 next.receipts[activationId]=result;
 return {session:next,result};
}
