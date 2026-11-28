import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import type {DuelState,Monster} from './duelEngine';
import {canAffectMonster,monsterEffectsNegated} from './continuousEffects';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {sendMonsterToGrave} from './monsterExit';

export const JOWLS_OF_DARK_DEMISE_ID='05257687';
export const SHADOW_TAMER_ID='37620434';
export type FlipControlEffect='jowls'|'shadow-tamer';
export type FlipControlTeam=0|1;
export type FlipControlSeat=0|1|2|3;
export type FlipControlCardInfo={
 kind:'monster'|'spell'|'trap';
 effect?:FlipControlEffect;
 race?:string|null;
};
export type FlipControlLookup=(id:string)=>FlipControlCardInfo|undefined;
export type FlipControlTarget={uid:string;binding:TargetBinding};
export type FlipControlPlan={
 activationId:string;
 effect:FlipControlEffect;
 actorSeat:FlipControlSeat;
 sourceUid:string;
 sourceOwnerSeat:FlipControlSeat;
 controllerTeam:FlipControlTeam;
 targetTeam:FlipControlTeam;
 turn:number;
 targetOptions:FlipControlTarget[];
};
export type FlipControlLease={
 activationId:string;
 effect:FlipControlEffect;
 actorSeat:FlipControlSeat;
 sourceUid:string;
 sourceOwnerSeat:FlipControlSeat;
 controllerTeam:FlipControlTeam;
 targetTeam:FlipControlTeam;
 turn:number;
 targetUid:string;
 targetBinding:TargetBinding;
};
export type FlipControlResolution={
 activationId:string;
 effect:FlipControlEffect;
 sourceUid:string;
 sourceOwnerSeat:FlipControlSeat;
 targetUid:string;
 controllerTeam:FlipControlTeam;
 targetTeam:FlipControlTeam;
 turn:number;
 status:'controlled'|'negated'|'target-lost'|'zone-full';
 directAttackGranted:boolean;
};
export type FlipControlEndPhaseResult={
 activationId:string;
 targetUid:string;
 status:'returned'|'already-returned'|'sent-to-owner-grave'|'target-left'|'control-changed';
};
export type FlipControlSession={
 duel:TagDuel;
 pending:Record<string,FlipControlPlan>;
 resolved:Record<string,FlipControlResolution>;
 active:Record<string,FlipControlLease>;
};

export const defaultFlipControlLookup:FlipControlLookup=(id)=>{
 if(id===JOWLS_OF_DARK_DEMISE_ID)return {kind:'monster',effect:'jowls',race:'Fiend'};
 if(id===SHADOW_TAMER_ID)return {kind:'monster',effect:'shadow-tamer',race:'Fiend'};
 const card=getDuelCard(id);
 return card?{kind:card.kind,race:card.race}:undefined;
};
function validTeam(value:unknown):value is FlipControlTeam{return value===0||value===1;}
function physicalSeat(uid:string):FlipControlSeat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as FlipControlSeat:null;
}
function validActivationId(value:unknown):value is string{
 return typeof value==='string'&&value.trim().length>0&&value.length<=128&&/^[-a-zA-Z0-9:_]+$/.test(value);
}
function findMonster(core:DuelState,team:FlipControlTeam,uid:string):Monster|undefined{
 return core.players[team].monsters.find(monster=>monster.uid===uid);
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado: '+card.uid);
  if(physicalSeat(card.uid)===null)throw new Error('UID sem proprietário físico m0–m3.');
  result.set(card.uid,card.id);
 }
 return result;
}
function handSnapshot(duel:TagDuel):string[]{
 const result:string[]=[];
 for(const player of duel.core.players)for(const card of player.hand)result.push(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.hand)result.push(card.uid);
 return result.sort();
}
function assertSameInventory(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O adapter alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O adapter alterou a identidade física: '+uid);
}
function assertHandsUnchanged(before:string[],duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(handSnapshot(duel)))throw new Error('O adapter alterou uma mão privada.');
}
function moveMonster(core:DuelState,from:FlipControlTeam,to:FlipControlTeam,uid:string):Monster|undefined{
 if(from===to)return;
 const index=core.players[from].monsters.findIndex(monster=>monster.uid===uid);
 if(index<0)return;
 const [monster]=core.players[from].monsters.splice(index,1);
 core.players[to].monsters.push(monster);
 return monster;
}
function targetStillEligible(
 core:DuelState,
 plan:FlipControlPlan,
 target:Monster,
 lookup:FlipControlLookup
):boolean{
 if(!canAffectMonster(core,target.uid,'monster'))return false;
 if(plan.effect==='shadow-tamer'){
  const info=lookup(target.id);
  return target.faceUp&&info?.kind==='monster'&&info.race==='Fiend';
 }
 return lookup(target.id)?.kind==='monster';
}
export function assertPhysicalExtraDeckCounts(extraCounts:readonly number[],maximum=RULES_PROFILE.extraDeckMax):void{
 if(!Array.isArray(extraCounts)||extraCounts.length!==4||!Number.isSafeInteger(maximum)||maximum<0||
  extraCounts.some(count=>!Number.isSafeInteger(count)||count<0))throw new Error('Contagem do Deck Adicional inválida.');
 if(extraCounts.some(count=>count>maximum))throw new Error('Deck Adicional físico excede cinco cartas.');
}
/** Enforces the owner's physical 2v2 rules without discarding a hand before End Phase. */
export function assertFlipControlRules(duel:TagDuel):void{
 assertTagDuel(duel);
 if(duel.mode!=='tag-classic')throw new Error('Mudança de controle exige TagDuel clássico.');
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Perfil de regras incompatível com o proprietário.');
 }
 const extraUids=new Set<string>(),extra=[0,0,0,0],main=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Equipe excedeu as três Monster Zones.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Equipe excedeu as três Spell/Trap Zones.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(seat===null)throw new Error('Carta sem proprietário físico.');
  if(extraUids.has(card.uid))extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)
   throw new Error('Deck principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)
   throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // The Field Zone is independent of the three shared Spell/Trap Zones.
}
function assertSession(session:FlipControlSession):void{
 if(!session||!session.duel||!session.pending||!session.resolved||!session.active||
  typeof session.pending!=='object'||typeof session.resolved!=='object'||typeof session.active!=='object'){
  throw new Error('Sessão de controle FLIP inválida.');
 }
 assertTagDuel(session.duel);
 assertFlipControlRules(session.duel);
}
function validFlipWindow(
 duel:TagDuel,
 actorSeat:number,
 sourceUid:string,
 lookup:FlipControlLookup
):{source:Monster;effect:FlipControlEffect;controllerTeam:FlipControlTeam;targetTeam:FlipControlTeam;sourceOwnerSeat:FlipControlSeat}{
 const pending=duel.core.pending;
 if((duel.core.phase!=='response'&&duel.core.phase!=='choice')||pending.kind!=='flip'||
  !pending.triggersQueued||duel.core.turnEnding||duel.core.damageStep||!validTeam(pending.actor)||
  duel.core.current!==pending.actor||!Number.isInteger(actorSeat)||actorSeat<0||actorSeat>3||
  duel.active[pending.actor]!==actorSeat||pending.card!==sourceUid){
  throw new Error('A ativação exige a janela de gatilho de uma Flip Summon pelo participante ativo.');
 }
 const source=findMonster(duel.core,pending.actor,sourceUid);
 if(!source||source.id!==pending.id||!source.faceUp||source.position!=='atk'||
  source.lastSummonedTurn!==duel.core.turn||source.changed!==duel.core.turn){
  throw new Error('A fonte não é o monstro face-up recém-Flip Summoned.');
 }
 const info=lookup(source.id);
 if(!info||info.kind!=='monster'||(info.effect!=='jowls'&&info.effect!=='shadow-tamer'))
  throw new Error('A fonte não pertence à família Jowls/Shadow Tamer.');
 if(monsterEffectsNegated(duel.core,sourceUid))throw new Error('O efeito do monstro está negado.');
 const sourceOwnerSeat=physicalSeat(sourceUid);
 if(sourceOwnerSeat===null)throw new Error('UID físico da fonte inválido.');
 return {
  source,effect:info.effect,controllerTeam:pending.actor,
  targetTeam:(1-pending.actor) as FlipControlTeam,sourceOwnerSeat
 };
}
export function createFlipControlTheftAdapter(lookup:FlipControlLookup=defaultFlipControlLookup){
 if(typeof lookup!=='function')throw new Error('Consulta de cartas inválida.');
 function createSession(duel:TagDuel):FlipControlSession{
  assertTagDuel(duel);assertFlipControlRules(duel);
  return {duel:structuredClone(duel),pending:{},resolved:{},active:{}};
 }
 function prepareFlipSummonEffect(
  session:FlipControlSession,
  actorSeat:number,
  sourceUid:string,
  activationId:string
 ):FlipControlPlan{
  assertSession(session);
  if(!validActivationId(activationId)||typeof sourceUid!=='string'||!sourceUid)
   throw new Error('Evento de ativação inválido.');
  if(Object.hasOwn(session.pending,activationId)||Object.hasOwn(session.resolved,activationId))
   throw new Error('Ativação duplicada.');
  const window=validFlipWindow(session.duel,actorSeat,sourceUid,lookup);
  const targetOptions=session.duel.core.players[window.targetTeam].monsters.flatMap(monster=>{
   if(!targetStillEligible(session.duel.core,{
    activationId,effect:window.effect,actorSeat:actorSeat as FlipControlSeat,
    sourceUid,sourceOwnerSeat:window.sourceOwnerSeat,controllerTeam:window.controllerTeam,
    targetTeam:window.targetTeam,turn:session.duel.core.turn,targetOptions:[]
   },monster,lookup))return [];
   const binding=bindTarget(session.duel.core,monster.uid);
   return binding?[{uid:monster.uid,binding}]:[];
  });
  if(!targetOptions.length)throw new Error('Não existe monstro adversário elegível para este efeito FLIP.');
  const plan:FlipControlPlan={
   activationId,effect:window.effect,actorSeat:actorSeat as FlipControlSeat,
   sourceUid,sourceOwnerSeat:window.sourceOwnerSeat,controllerTeam:window.controllerTeam,
   targetTeam:window.targetTeam,turn:session.duel.core.turn,targetOptions
  };
  session.pending[activationId]=structuredClone(plan);
  assertTagDuel(session.duel);
  return structuredClone(plan);
 }
 function resolveFlipSummonEffect(
  session:FlipControlSession,
  activationId:string,
  selectedUid:string,
  options:{effectNegated?:boolean}={}
 ):FlipControlResolution{
  assertSession(session);
  const previous=session.resolved[activationId];
  if(previous)return structuredClone(previous);
  const plan=session.pending[activationId];
  if(!plan)throw new Error('A ativação FLIP não aguarda resolução.');
  const planned=plan.targetOptions.find(target=>target.uid===selectedUid);
  if(!planned)throw new Error('Selecione um alvo anunciado na ativação.');
  const before=inventorySnapshot(session.duel),handsBefore=handSnapshot(session.duel);
  const working=structuredClone(session.duel),core=working.core;
  if(core.turn!==plan.turn||core.phase==='finished')throw new Error('A ativação ficou obsoleta antes da resolução.');
  let status:FlipControlResolution['status']='target-lost';
  const target=findMonster(core,plan.targetTeam,selectedUid);
  if(options.effectNegated===true)status='negated';
  else if(!target||!targetBindingValid(core,planned.binding)||!targetStillEligible(core,plan,target,lookup))
   status='target-lost';
  else if(core.players[plan.controllerTeam].monsters.length>=RULES_PROFILE.monsterZones)
   status='zone-full';
  else{
   const physicalOwner=physicalSeat(target.uid);
   if(physicalOwner===null)throw new Error('UID físico do alvo inválido.');
   target.owner??=physicalOwner%2;
   if(moveMonster(core,plan.targetTeam,plan.controllerTeam,selectedUid)){
    const lease:FlipControlLease={
     activationId,effect:plan.effect,actorSeat:plan.actorSeat,sourceUid:plan.sourceUid,
     sourceOwnerSeat:plan.sourceOwnerSeat,controllerTeam:plan.controllerTeam,targetTeam:plan.targetTeam,
     turn:plan.turn,targetUid:selectedUid,targetBinding:structuredClone(planned.binding)
    };
    session.active[activationId]=lease;
    status='controlled';
   }else status='target-lost';
  }
  const result:FlipControlResolution={
   activationId,effect:plan.effect,sourceUid:plan.sourceUid,sourceOwnerSeat:plan.sourceOwnerSeat,
   targetUid:selectedUid,controllerTeam:plan.controllerTeam,targetTeam:plan.targetTeam,turn:plan.turn,
   status,directAttackGranted:status==='controlled'&&plan.effect==='jowls'
  };
  session.duel=working;
  delete session.pending[activationId];
  session.resolved[activationId]=structuredClone(result);
  synchronizeCardLifetimes(session.duel.core);
  assertSameInventory(before,session.duel);
  assertHandsUnchanged(handsBefore,session.duel);
  assertFlipControlRules(session.duel);assertTagDuel(session.duel);
  return structuredClone(result);
 }
 /** Jowls grants direct attack only to the stolen monster and only in the activation turn. */
 function jowlsDirectAttackAllowed(session:FlipControlSession,uid:string,turn=session.duel.core.turn):boolean{
  assertSession(session);
  if(typeof uid!=='string'||!uid||!Number.isSafeInteger(turn))return false;
  const lease=Object.values(session.active).find(entry=>
   entry.effect==='jowls'&&entry.targetUid===uid&&entry.turn===turn);
  if(!lease||!targetBindingValid(session.duel.core,lease.targetBinding))return false;
  const target=findMonster(session.duel.core,lease.controllerTeam,uid);
  return !!target&&target.faceUp&&target.position==='atk';
 }
 /** End Phase lease expiry is explicit and idempotent; a full original field sends to physical owner GY. */
 function releaseAtEndPhase(
  session:FlipControlSession,
  endingTurn:number,
  endingTeam:number
 ):FlipControlEndPhaseResult[]{
  assertSession(session);
  if(!Number.isSafeInteger(endingTurn)||endingTurn!==session.duel.core.turn||
   !validTeam(endingTeam)||endingTeam!==session.duel.core.current||session.duel.core.phase==='finished')
   throw new Error('Evento de End Phase incompatível com o turno/equipe.');
  const before=inventorySnapshot(session.duel),handsBefore=handSnapshot(session.duel),results:FlipControlEndPhaseResult[]=[];
  const leases=Object.values(session.active).filter(lease=>
   lease.turn===endingTurn&&lease.controllerTeam===endingTeam).sort((a,b)=>a.activationId.localeCompare(b.activationId));
  for(const lease of leases){
   const target=findMonster(session.duel.core,lease.controllerTeam,lease.targetUid);
   let status:FlipControlEndPhaseResult['status'];
   if(!target||!targetBindingValid(session.duel.core,lease.targetBinding)){
    status=findMonster(session.duel.core,lease.targetTeam,lease.targetUid)?'already-returned':'target-left';
   }else if(session.duel.core.players[lease.targetTeam].monsters.length<RULES_PROFILE.monsterZones){
    moveMonster(session.duel.core,lease.controllerTeam,lease.targetTeam,lease.targetUid);
    status='returned';
   }else{
    const sent=sendMonsterToGrave(session.duel.core,lease.targetUid,false,'return');
    status=sent?'sent-to-owner-grave':'target-left';
   }
   delete session.active[lease.activationId];
   results.push({activationId:lease.activationId,targetUid:lease.targetUid,status});
  }
  synchronizeCardLifetimes(session.duel.core);
  assertSameInventory(before,session.duel);
  assertHandsUnchanged(handsBefore,session.duel);
  assertFlipControlRules(session.duel);assertTagDuel(session.duel);
  return results;
 }
 return {createSession,prepareFlipSummonEffect,resolveFlipSummonEffect,jowlsDirectAttackAllowed,releaseAtEndPhase};
}
