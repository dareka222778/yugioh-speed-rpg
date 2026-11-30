import type {Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory,tagMemberHand} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,type TargetBinding,synchronizeCardLifetimes} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';

export const INJECTION_FAIRY_LILY_ID='79575620';
export const INJECTION_FAIRY_LILY_KONAMI_CID=5031;
export const INJECTION_FAIRY_LILY_BASE_ATK=400;
export const INJECTION_FAIRY_LILY_BASE_DEF=1500;
export const INJECTION_FAIRY_LILY_LP_COST=2000;
export const INJECTION_FAIRY_LILY_ATK_BONUS=3000;
export type InjectionFairyLilyTeam=0|1;
export type InjectionFairyLilySeat=0|1|2|3;
export type InjectionFairyLilyLookup=(id:string)=>'injection-fairy-lily'|undefined;
export type InjectionFairyLilyNegationCheck=(duel:TagDuel['core'],uid:string)=>boolean;
type Team=InjectionFairyLilyTeam;
type Seat=InjectionFairyLilySeat;
type Located={team:Team;monster:Monster};

export type InjectionFairyLilyDamageEvent=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;actorSeat:Seat;
 timing:'damage-calculation';attackerUid:string;defenderUid:string;sourceUid:string;
}>;
export type InjectionFairyLilyPlan=Readonly<{
 eventId:string;battleId:string;turn:number;actorSeat:Seat;sourceUid:string;opponentUid:string;
 attackerUid:string;defenderUid:string;sourceTeam:Team;opponentTeam:Team;
 sourceBinding:TargetBinding;opponentBinding:TargetBinding;
 lpCost:2000;lpBefore:number;lpAfter:number;atkBonus:3000;
 optional:true;oncePerBattle:true;targeting:false;duration:'damage-calculation-only';fingerprint:string;
}>;
export type InjectionFairyLilyCostReceipt=Readonly<{
 eventId:string;battleId:string;sourceUid:string;payerTeam:Team;
 lpCost:2000;lpBefore:number;lpAfter:number;costPaid:true;terminal:boolean;fingerprint:string;
}>;
export type InjectionFairyLilyResult=Readonly<{
 eventId:string;battleId:string;sourceUid:string;opponentUid:string;
 status:'applied'|'activation-negated'|'effect-negated'|'battle-context-invalid'|'duel-ended-by-cost'|'duplicate';
 atkBonus:number;lpCost:2000;lpAfter:number;costPaid:true;
 duration:'damage-calculation-only'|null;optional:true;targeting:false;replayed:boolean;
}>;
export type InjectionFairyLilyPrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:InjectionFairyLilyPlan}>
 |Readonly<{status:'not-triggered';reason:string}>;
type CostEntry={fingerprint:string;receipt:InjectionFairyLilyCostReceipt};
type ResultEntry={fingerprint:string;result:InjectionFairyLilyResult};
export type InjectionFairyLilySession={
 duel:TagDuel;lookup:InjectionFairyLilyLookup;isNegated:InjectionFairyLilyNegationCheck;
 lastSequence:number;seen:Record<string,string>;battleSources:Record<string,string>;
 plans:Record<string,InjectionFairyLilyPlan>;pending:Record<string,InjectionFairyLilyPlan>;
 costs:Record<string,CostEntry>;receipts:Record<string,ResultEntry>;
};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function isSeat(value:unknown):value is Seat{return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;}
function physicalSeat(uid:string):Seat|null{const m=/^m([0-3]):/.exec(uid);return m?Number(m[1]) as Seat:null;}
function defaultLookup(id:string):'injection-fairy-lily'|undefined{
 return id===INJECTION_FAIRY_LILY_ID?'injection-fairy-lily':undefined;
}
function fingerprint(event:InjectionFairyLilyDamageEvent):string{
 return JSON.stringify([event.eventId,event.battleId,event.turn,event.actorSeat,event.timing,
  event.attackerUid,event.defenderUid,event.sourceUid]);
}
function locate(duel:TagDuel,uid:string):Located|undefined{
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster)return {team,monster};
 }
 return undefined;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation)throw new Error('Injection Fairy Lily exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1])throw new Error('Rotação física 2v2 inconsistente.');
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const extraUids=new Set<string>(),main=[0,0,0,0],extra=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Mais de três Monster Zones compartilhadas.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones compartilhadas.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const owner=physicalSeat(card.uid);
  if(owner===null||!duel.members[owner]||duel.members[owner].team!==owner%2)throw new Error('Proprietário físico não verificável: '+card.uid);
  if(extraUids.has(card.uid)||getDuelCard(card.id)?.fusion)extra[owner]++;
  else main[owner]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional excedeu cinco no assento '+seat+'.');
 }
 // Field Zone is separate; hand limit is enforced by the host at End Phase.
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const map=new Map<string,string>();
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  if(map.has(card.uid))throw new Error('UID físico duplicado.');
  map.set(card.uid,card.id);
 }
 return map;
}
function handSnapshot(duel:TagDuel):string{
 return JSON.stringify(duel.members.map(member=>tagMemberHand(duel,member.id)
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(before:Map<string,string>,hands:string,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O adapter alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O adapter alterou a identidade física: '+uid);
 if(handSnapshot(duel)!==hands)throw new Error('O adapter alterou uma mão privada.');
}
function activeSeatForTeam(duel:TagDuel,team:Team,seat:Seat):void{
 if(duel.active[team]!==seat||duel.core.teamRotation?.active[team]!==seat){
  throw new Error('O assento não representa o controlador ativo de Injection Fairy Lily.');
 }
}
function validateEvent(event:InjectionFairyLilyDamageEvent):void{
 if(!event||!isSeat(event.actorSeat)){
  throw new Error('Evento de Damage Calculation inválido.');
 }
 assertText(event.eventId,'ID de evento');assertText(event.battleId,'ID de batalha');
 assertText(event.attackerUid,'UID atacante');assertText(event.defenderUid,'UID defensor');assertText(event.sourceUid,'UID Injection Fairy Lily');
 if(event.attackerUid===event.defenderUid)throw new Error('Participantes de batalha duplicados.');
}
function validateSequence(session:InjectionFairyLilySession,event:InjectionFairyLilyDamageEvent):void{
 if(!Number.isSafeInteger(event.sequence)||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn){
  throw new Error('Evento Injection Fairy Lily fora de sequência ou de turno.');
 }
}
function assertSession(session:InjectionFairyLilySession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  !session.seen||!session.battleSources||!session.plans||!session.pending||!session.costs||!session.receipts){
  throw new Error('Sessão Injection Fairy Lily inválida.');
 }
 assertRules(session.duel);
}
export function createExactInjectionFairyLilyLookup():InjectionFairyLilyLookup{
 return id=>defaultLookup(id);
}
export function createInjectionFairyLilySession(input:TagDuel,
 lookup:InjectionFairyLilyLookup=defaultLookup,
 isNegated:InjectionFairyLilyNegationCheck=monsterEffectsNegated):InjectionFairyLilySession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consultas Injection Fairy Lily inválidas.');
 assertRules(input);
 const duel=structuredClone(input),rotation=duel.core.teamRotation;
 if(!rotation)throw new Error('Rotação física 2v2 ausente.');
 duel.active=rotation.active;duel.cursor=rotation.cursor;duel.reserves=rotation.reserves;
 const session:InjectionFairyLilySession={duel,lookup,isNegated,lastSequence:0,
  seen:Object.create(null),battleSources:Object.create(null),plans:Object.create(null),
  pending:Object.create(null),costs:Object.create(null),receipts:Object.create(null)};
 assertSession(session);return session;
}

/** Optional Quick Effect during the open Damage Calculation window; no cost is paid here. */
export function prepareInjectionFairyLilyDamageCalculation(
 session:InjectionFairyLilySession,event:InjectionFairyLilyDamageEvent
):InjectionFairyLilyPrepareResult{
 assertSession(session);validateEvent(event);
 const duel=session.duel,core=duel.core,pending=core.pending,fp=fingerprint(event);
 if((event.timing as string)!=='damage-calculation')return {status:'not-triggered',reason:'damage-calculation-window-not-open'};
 const existing=session.plans[event.eventId];
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de evento Injection Fairy Lily reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seen[event.eventId]&&session.seen[event.eventId]!==fp){
  throw new Error('ID de evento Injection Fairy Lily reutilizado com payload diferente.');
 }
 if(core.phase!=='response'||pending.kind!=='attack'||pending.stage!=='calculation'||
  !core.damageStep||core.resume!=='battle'){
  return {status:'not-triggered',reason:'damage-calculation-window-not-open'};
 }
 if(pending.card!==event.attackerUid||pending.target!==event.defenderUid){
  return {status:'not-triggered',reason:'battle-participants-mismatch'};
 }
 if(event.sourceUid!==event.attackerUid&&event.sourceUid!==event.defenderUid){
  return {status:'not-triggered',reason:'source-not-a-battle-participant'};
 }
 const source=locate(duel,event.sourceUid),opponentUid=event.sourceUid===event.attackerUid?event.defenderUid:event.attackerUid;
 const opponent=locate(duel,opponentUid);
 if(!source||!opponent)return {status:'not-triggered',reason:'battle-participant-left-field'};
 if(source.team===opponent.team)return {status:'not-triggered',reason:'battle-participants-on-same-team'};
 if(!source.monster.faceUp||!opponent.monster.faceUp)return {status:'not-triggered',reason:'battle-participant-not-face-up'};
 if(session.lookup(source.monster.id)!=='injection-fairy-lily')return {status:'not-triggered',reason:'source-is-not-injection-fairy-lily'};
 if(session.isNegated(core,source.monster.uid))return {status:'not-triggered',reason:'source-effect-negated'};
 activeSeatForTeam(duel,source.team,event.actorSeat);
 const sourceOwner=physicalSeat(source.monster.uid),opponentOwner=physicalSeat(opponent.monster.uid);
 if(sourceOwner===null||opponentOwner===null||!duel.members[sourceOwner]||!duel.members[opponentOwner]){
  throw new Error('Proprietário físico de participante de batalha não verificável.');
 }
 const lpBefore=core.players[source.team].lp;
 if(!Number.isSafeInteger(lpBefore)||lpBefore<INJECTION_FAIRY_LILY_LP_COST){
  return {status:'not-triggered',reason:'insufficient-shared-team-lp'};
 }
 const sourceBinding=bindTarget(core,source.monster.uid),opponentBinding=bindTarget(core,opponent.monster.uid);
 if(!sourceBinding||!opponentBinding)return {status:'not-triggered',reason:'battle-zone-binding-missing'};
 const key=event.battleId+':'+event.sourceUid+'@'+sourceBinding.epoch;
 if(session.battleSources[key])return {status:'not-triggered',reason:'already-used-this-battle'};
 validateSequence(session,event);
 const before=inventorySnapshot(duel),hands=handSnapshot(duel);
 const plan:InjectionFairyLilyPlan=Object.freeze({
  eventId:event.eventId,battleId:event.battleId,turn:event.turn,actorSeat:event.actorSeat,
  sourceUid:event.sourceUid,opponentUid,attackerUid:event.attackerUid,defenderUid:event.defenderUid,
  sourceTeam:source.team,opponentTeam:opponent.team,sourceBinding,opponentBinding,
  lpCost:INJECTION_FAIRY_LILY_LP_COST,lpBefore,lpAfter:lpBefore-INJECTION_FAIRY_LILY_LP_COST,
  atkBonus:INJECTION_FAIRY_LILY_ATK_BONUS,optional:true,oncePerBattle:true,targeting:false,
  duration:'damage-calculation-only',fingerprint:fp
 });
 session.plans[event.eventId]=plan;session.pending[event.eventId]=plan;
 session.seen[event.eventId]=fp;session.battleSources[key]=event.eventId;session.lastSequence=event.sequence;
 assertConserved(before,hands,duel);assertSession(session);
 return {status:'triggered',plan};
}

/** Pays the fixed LP cost at activation. The caller applies lpAfter to the live duel exactly once. */
export function commitInjectionFairyLilyActivation(
 session:InjectionFairyLilySession,event:InjectionFairyLilyDamageEvent
):InjectionFairyLilyCostReceipt{
 assertSession(session);validateEvent(event);
 const plan=session.plans[event.eventId];
 if(!plan||plan.fingerprint!==fingerprint(event))throw new Error('Plano Injection Fairy Lily ausente ou divergente.');
 const cached=session.costs[event.eventId];
 if(cached){
  if(cached.fingerprint!==plan.fingerprint)throw new Error('Replay de custo Injection Fairy Lily divergente.');
  return cached.receipt;
 }
 if(!session.pending[event.eventId])throw new Error('Ativação Injection Fairy Lily não aguarda custo.');
 const lpBefore=session.duel.core.players[plan.sourceTeam].lp;
 if(lpBefore!==plan.lpBefore||lpBefore<INJECTION_FAIRY_LILY_LP_COST){
  throw new Error('LP compartilhado mudou antes do pagamento do custo.');
 }
 const receipt:InjectionFairyLilyCostReceipt=Object.freeze({
  eventId:event.eventId,battleId:event.battleId,sourceUid:plan.sourceUid,payerTeam:plan.sourceTeam,
  lpCost:INJECTION_FAIRY_LILY_LP_COST,lpBefore,lpAfter:lpBefore-INJECTION_FAIRY_LILY_LP_COST,
  costPaid:true,terminal:lpBefore===INJECTION_FAIRY_LILY_LP_COST,fingerprint:plan.fingerprint
 });
 session.costs[event.eventId]={fingerprint:plan.fingerprint,receipt};
 return receipt;
}

/** Resolves only the temporary ATK gain. Paid LP is never refunded, including on negation. */
export function resolveInjectionFairyLilyDamageCalculation(
 session:InjectionFairyLilySession,event:InjectionFairyLilyDamageEvent,
 cost:InjectionFairyLilyCostReceipt,
 options:{activationNegated?:boolean;effectNegated?:boolean}={}
):InjectionFairyLilyResult{
 assertSession(session);validateEvent(event);
 if(!options||options.activationNegated!==undefined&&typeof options.activationNegated!=='boolean'||
  options.effectNegated!==undefined&&typeof options.effectNegated!=='boolean'){
  throw new Error('Opções de negação Injection Fairy Lily inválidas.');
 }
 const plan=session.plans[event.eventId];
 if(!plan||plan.fingerprint!==fingerprint(event))throw new Error('Trigger Injection Fairy Lily não foi preparado.');
 const cached=session.receipts[event.eventId];
 if(cached){
  if(cached.fingerprint!==plan.fingerprint)throw new Error('Replay Injection Fairy Lily divergente.');
  return {...cached.result,status:'duplicate',replayed:true};
 }
 if(!session.pending[event.eventId])throw new Error('Trigger Injection Fairy Lily não aguarda resolução.');
 const stored=session.costs[event.eventId]?.receipt;
 if(!stored||JSON.stringify(stored)!==JSON.stringify(cost)||cost.costPaid!==true||
  cost.eventId!==event.eventId||cost.battleId!==event.battleId||cost.sourceUid!==plan.sourceUid||
  cost.payerTeam!==plan.sourceTeam||cost.lpCost!==INJECTION_FAIRY_LILY_LP_COST||
  cost.lpBefore!==plan.lpBefore||cost.lpAfter!==plan.lpAfter||cost.fingerprint!==plan.fingerprint||
  cost.terminal!==(cost.lpAfter===0)){
  throw new Error('Recibo de custo Injection Fairy Lily inválido.');
 }
 if(cost.lpAfter<0)throw new Error('Custo Injection Fairy Lily excede o LP disponível.');
 validateSequence(session,event);
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 let status:InjectionFairyLilyResult['status']='battle-context-invalid';
 if(cost.terminal)status='duel-ended-by-cost';
 else if(options.activationNegated===true)status='activation-negated';
 else if(options.effectNegated===true||session.isNegated(session.duel.core,plan.sourceUid))status='effect-negated';
 else{
  const source=locate(session.duel,plan.sourceUid),opponent=locate(session.duel,plan.opponentUid);
  const valid=!!source&&!!opponent&&source.monster.faceUp&&opponent.monster.faceUp&&
   targetBindingValid(session.duel.core,plan.sourceBinding)&&
   targetBindingValid(session.duel.core,plan.opponentBinding);
  if(valid)status='applied';
 }
 const applied=status==='applied';
 const result:InjectionFairyLilyResult={
  eventId:event.eventId,battleId:event.battleId,sourceUid:plan.sourceUid,opponentUid:plan.opponentUid,
  status,atkBonus:applied?INJECTION_FAIRY_LILY_ATK_BONUS:0,
  lpCost:INJECTION_FAIRY_LILY_LP_COST,lpAfter:cost.lpAfter,costPaid:true,
  duration:applied?'damage-calculation-only':null,optional:true,targeting:false,replayed:false
 };
 session.lastSequence=event.sequence;delete session.pending[event.eventId];
 session.receipts[event.eventId]={fingerprint:plan.fingerprint,result:structuredClone(result)};
 assertConserved(before,hands,session.duel);assertSession(session);
 return result;
}
export function applyInjectionFairyLilyAtkBonus(
 uid:string,baseAtk:number,result:InjectionFairyLilyResult
):number{
 if(typeof uid!=='string'||!uid||!Number.isFinite(baseAtk)||!result)throw new Error('Stats base Injection Fairy Lily inválidos.');
 return result.status==='applied'&&uid===result.sourceUid?baseAtk+result.atkBonus:baseAtk;
}
export function publicInjectionFairyLilyResult(result:InjectionFairyLilyResult):{
 status:InjectionFairyLilyResult['status'];atkBonus:number;lpCost:2000;costPaid:true;
 duration:InjectionFairyLilyResult['duration'];optional:true;targeting:false;
}{
 return {status:result.status,atkBonus:result.atkBonus,lpCost:2000,costPaid:true,
  duration:result.duration,optional:true,targeting:false};
}
