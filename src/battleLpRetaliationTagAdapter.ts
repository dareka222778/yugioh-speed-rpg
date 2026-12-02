import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,tagMemberHand,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const AMAZONESS_SWORDS_WOMAN_ID='94004268';
export const REFLECT_BOUNDER_ID='02851070';
export const REFLECT_BOUNDER_KONAMI_CID=4762;
export type BattleLpRetaliationTeam=0|1;
export type BattleLpRetaliationSeat=0|1|2|3;
export type BattleLpRetaliationLookup=(id:string)=>'amazoness-swords-woman'|'reflect-bounder'|undefined;
export type BattleLpRetaliationNegationCheck=(duel:DuelState,uid:string)=>boolean;
type Team=BattleLpRetaliationTeam;
type Seat=BattleLpRetaliationSeat;
type Located={team:Team;monster:Monster};

export type AmazonessBattleDamageEvent=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;activeSeat:Seat;
 attackerUid:string;defenderUid:string;damageToTeam:Team;damageKind:'battle'|'effect';amount:number;
}>;
export type AmazonessBattleDamagePlan=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;activeSeat:Seat;
 sourceUid:string;sourceTeam:Team;recipientTeam:Team;replacedTeam:Team;
 attackerUid:string;defenderUid:string;amount:number;sourceBinding:TargetBinding;fingerprint:string;
}>;
export type AmazonessBattleDamageResult=Readonly<{
 eventId:string;status:'redirected'|'effect-negated'|'source-left-field'|'source-control-changed'|'battle-context-changed'|'duplicate';
 replacedTeam:Team;recipientTeam:Team;amount:number;lpBefore:number;lpAfter:number;lpDamage:number;
 replacement:true;replayed:boolean;originalStatus?:AmazonessBattleDamageResult['status'];
}>;
export type AmazonessPrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:AmazonessBattleDamagePlan}>
 |Readonly<{status:'not-triggered';reason:string}>;

export type ReflectBounderDamageEvent=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;activeSeat:Seat;
 timing:'before-damage-calculation';attackerUid:string;defenderUid:string;
 attackerAtkSnapshot:number;sourceFaceUpAttackAtDamageStepStart:boolean;
}>;
export type ReflectBounderDamagePlan=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;activeSeat:Seat;
 sourceUid:string;sourceTeam:Team;attackerUid:string;attackerTeam:Team;
 attackerAtkSnapshot:number;sourceBinding:TargetBinding;attackerBinding:TargetBinding;
 mandatory:true;targeting:false;destroyAfterDamage:true;fingerprint:string;
}>;
export type ReflectBounderDamageResult=Readonly<{
 eventId:string;status:'damage-applied'|'activation-negated'|'effect-negated'|'damage-prevented'|'zero-damage'|'battle-context-changed'|'duplicate';
 sourceUid:string;attackerTeam:Team;damageAmount:number;lpBefore:number;lpAfter:number;lpDamage:number;
 destroyAfterDamage:boolean;mandatory:true;targeting:false;replayed:boolean;
 originalStatus?:ReflectBounderDamageResult['status'];
}>;
export type ReflectBounderDestructionResult=Readonly<{
 eventId:string;status:'destroyed'|'source-no-longer-on-field'|'not-pending'|'duplicate';
 destroyed:boolean;replayed:boolean;
}>;
export type ReflectPrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:ReflectBounderDamagePlan}>
 |Readonly<{status:'not-triggered';reason:string}>;

type Receipt<T>={fingerprint:string;result:T};
type DestructionPending={sourceUid:string;sourceBinding:TargetBinding};
export type BattleLpRetaliationSession={
 duel:TagDuel;lookup:BattleLpRetaliationLookup;isNegated:BattleLpRetaliationNegationCheck;
 lastSequence:{amazoness:number;reflect:number};
 seenAmazoness:Record<string,string>;seenReflect:Record<string,string>;
 amazonessPlans:Record<string,AmazonessBattleDamagePlan>;
 amazonessPending:Record<string,AmazonessBattleDamagePlan>;
 amazonessReceipts:Record<string,Receipt<AmazonessBattleDamageResult>>;
 reflectPlans:Record<string,ReflectBounderDamagePlan>;
 reflectPending:Record<string,ReflectBounderDamagePlan>;
 reflectReceipts:Record<string,Receipt<ReflectBounderDamageResult>>;
 reflectDestructionPending:Record<string,DestructionPending>;
 reflectDestructionReceipts:Record<string,ReflectBounderDestructionResult>;
};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function isSeat(value:unknown):value is Seat{return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;}
function isTeam(value:unknown):value is Team{return value===0||value===1;}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function defaultLookup(id:string):'amazoness-swords-woman'|'reflect-bounder'|undefined{
 if(id===AMAZONESS_SWORDS_WOMAN_ID)return 'amazoness-swords-woman';
 if(id===REFLECT_BOUNDER_ID)return 'reflect-bounder';
 return undefined;
}
function fingerprint(event:AmazonessBattleDamageEvent|ReflectBounderDamageEvent,sourceUid:string):string{
 return createHash('sha256').update(JSON.stringify([event,sourceUid])).digest('hex');
}
function locate(duel:TagDuel,uid:string):Located|undefined{
 let found:Located|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado entre equipes.');found={team,monster};}
 }
 return found;
}
function allPhysicalCards(duel:TagDuel){return tagInventory(duel);}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation)throw new Error('M745 exige TagDuel clássico 2v2.');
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
 for(const card of allPhysicalCards(duel).filter(item=>item.entityKind!=='token')){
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
 // Field Zone is independent; hands may exceed six until the owner's End Phase.
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of allPhysicalCards(duel).filter(item=>item.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado.');result.set(card.uid,card.id);
 }
 return result;
}
function handSnapshot(duel:TagDuel):string{
 return JSON.stringify(duel.members.map(member=>tagMemberHand(duel,member.id)
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(before:Map<string,string>,hands:string,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id)){
  throw new Error('O adapter M745 alterou ou concedeu inventário.');
 }
 if(handSnapshot(duel)!==hands)throw new Error('O adapter M745 alterou uma mão privada.');
}
function assertSession(session:BattleLpRetaliationSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !session.lastSequence||!Number.isSafeInteger(session.lastSequence.amazoness)||!Number.isSafeInteger(session.lastSequence.reflect)||
  !session.seenAmazoness||!session.seenReflect||!session.amazonessPlans||!session.amazonessPending||
  !session.amazonessReceipts||!session.reflectPlans||!session.reflectPending||!session.reflectReceipts||
  !session.reflectDestructionPending||!session.reflectDestructionReceipts)throw new Error('Sessão M745 inválida.');
 assertRules(session.duel);
}
function validateCommon(event:AmazonessBattleDamageEvent|ReflectBounderDamageEvent):void{
 if(!event||!isSeat(event.activeSeat)||!Number.isSafeInteger(event.sequence)||event.sequence<1||
  !Number.isSafeInteger(event.turn)||event.turn<1)throw new Error('Evento de batalha M745 inválido.');
 assertText(event.eventId,'ID de evento');assertText(event.battleId,'ID de batalha');
 assertText(event.attackerUid,'UID atacante');assertText(event.defenderUid,'UID defensor');
 if(event.attackerUid===event.defenderUid)throw new Error('Atacante e defensor não podem ser a mesma instância.');
}
function battleWindowValid(duel:TagDuel,event:{turn:number;activeSeat:Seat;attackerUid:string;defenderUid:string},attackerTeam:Team):boolean{
 const core=duel.core,pending=core.pending;
 return core.phase==='response'&&pending.kind==='attack'&&pending.stage==='calculation'&&
  core.damageStep===true&&core.resume==='battle'&&core.turn===event.turn&&core.current===attackerTeam&&
  duel.cursor===event.activeSeat&&duel.active[attackerTeam]===event.activeSeat&&
  core.teamRotation?.active[attackerTeam]===event.activeSeat&&pending.actor===attackerTeam&&
  pending.card===event.attackerUid&&pending.target===event.defenderUid;
}
function validateSequence(last:number,event:{sequence:number;turn:number},duel:TagDuel,label:string):void{
 if(event.sequence<=last||event.turn!==duel.core.turn)throw new Error('Evento '+label+' fora de sequência ou de turno.');
}
function notTriggered(reason:string):AmazonessPrepareResult{return {status:'not-triggered',reason};}
function reflectNotTriggered(reason:string):ReflectPrepareResult{return {status:'not-triggered',reason};}

export function createExactBattleLpRetaliationLookup():BattleLpRetaliationLookup{return id=>defaultLookup(id);}
export function createBattleLpRetaliationSession(input:TagDuel,
 lookup:BattleLpRetaliationLookup=defaultLookup,
 isNegated:BattleLpRetaliationNegationCheck=monsterEffectsNegated):BattleLpRetaliationSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consultas M745 inválidas.');
 assertRules(input);
 const duel=structuredClone(input),rotation=duel.core.teamRotation;
 if(!rotation)throw new Error('Rotação física 2v2 ausente.');
 duel.active=rotation.active;duel.cursor=rotation.cursor;duel.reserves=rotation.reserves;
 const session:BattleLpRetaliationSession={
  duel,lookup,isNegated,lastSequence:{amazoness:0,reflect:0},
  seenAmazoness:Object.create(null),seenReflect:Object.create(null),
  amazonessPlans:Object.create(null),amazonessPending:Object.create(null),amazonessReceipts:Object.create(null),
  reflectPlans:Object.create(null),reflectPending:Object.create(null),reflectReceipts:Object.create(null),
  reflectDestructionPending:Object.create(null),reflectDestructionReceipts:Object.create(null)
 };
 assertSession(session);return session;
}

/** Continuous replacement: battle damage the Amazoness controller would take is assigned to the opponent team. */
export function prepareAmazonessSwordsWomanDamage(session:BattleLpRetaliationSession,
 event:AmazonessBattleDamageEvent,sourceUid:string):AmazonessPrepareResult{
 assertSession(session);validateCommon(event);assertText(sourceUid,'UID Amazoness Swords Woman');
 if(!isTeam(event.damageToTeam)||!['battle','effect'].includes(event.damageKind)||
  !Number.isSafeInteger(event.amount)||event.amount<0)throw new Error('Quantidade/tipo de dano inválidos.');
 if(event.damageKind!=='battle'||event.amount===0)return notTriggered('not-positive-battle-damage');
 const source=locate(session.duel,sourceUid),attacker=locate(session.duel,event.attackerUid),defender=locate(session.duel,event.defenderUid);
 if(!source||!attacker||!defender)return notTriggered('battle-participant-left-field');
 if(sourceUid!==event.attackerUid&&sourceUid!==event.defenderUid)return notTriggered('source-not-a-battle-participant');
 if(attacker.team===defender.team)return notTriggered('battle-participants-on-same-team');
 if(!source.monster.faceUp)return notTriggered('source-not-face-up');
 if(session.lookup(source.monster.id)!=='amazoness-swords-woman')return notTriggered('source-is-not-amazoness-swords-woman');
 if(session.isNegated(session.duel.core,sourceUid))return notTriggered('source-effect-negated');
 if(event.damageToTeam!==source.team)return notTriggered('damage-was-not-assigned-to-amazoness-team');
 if(!battleWindowValid(session.duel,event,attacker.team))return notTriggered('battle-window-or-active-seat-invalid');
 const owner=physicalSeat(sourceUid);
 if(owner===null||!session.duel.members[owner])throw new Error('Proprietário físico da Amazoness não verificável.');
 const sourceBinding=bindTarget(session.duel.core,sourceUid);
 if(!sourceBinding)throw new Error('Vínculo físico da Amazoness ausente.');
 const fp=fingerprint(event,sourceUid),existing=session.amazonessPlans[event.eventId];
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de evento Amazoness reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seenAmazoness[event.eventId]&&session.seenAmazoness[event.eventId]!==fp){
  throw new Error('ID de evento Amazoness reutilizado com payload divergente.');
 }
 validateSequence(session.lastSequence.amazoness,event,session.duel,'Amazoness');
 const plan:AmazonessBattleDamagePlan=Object.freeze({
  eventId:event.eventId,battleId:event.battleId,sequence:event.sequence,turn:event.turn,activeSeat:event.activeSeat,
  sourceUid,sourceTeam:source.team,recipientTeam:(1-source.team) as Team,replacedTeam:source.team,
  attackerUid:event.attackerUid,defenderUid:event.defenderUid,amount:event.amount,sourceBinding,fingerprint:fp
 });
 session.amazonessPlans[event.eventId]=plan;session.amazonessPending[event.eventId]=plan;
 session.seenAmazoness[event.eventId]=fp;session.lastSequence.amazoness=event.sequence;
 assertSession(session);return {status:'triggered',plan};
}

/** Applies the replacement damage to the opposing shared LP pool; the host must not apply the original damage again. */
export function resolveAmazonessSwordsWomanDamage(session:BattleLpRetaliationSession,eventId:string,
 options:{effectNegated?:boolean}={}):AmazonessBattleDamageResult{
 assertSession(session);assertText(eventId,'ID de evento Amazoness');
 if(!options||options.effectNegated!==undefined&&typeof options.effectNegated!=='boolean')throw new Error('Opções de negação Amazoness inválidas.');
 const cached=session.amazonessReceipts[eventId];
 if(cached)return {...cached.result,status:'duplicate',lpDamage:0,replayed:true,originalStatus:cached.result.status};
 const plan=session.amazonessPending[eventId];
 if(!plan)throw new Error('Dano Amazoness não foi preparado.');
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 let status:AmazonessBattleDamageResult['status']='battle-context-changed';
 let lpBefore=0,lpAfter=0,lpDamage=0;
 const source=locate(session.duel,plan.sourceUid);
 if(options.effectNegated===true||source&&targetBindingValid(session.duel.core,plan.sourceBinding)&&session.isNegated(session.duel.core,plan.sourceUid)){
  status='effect-negated';
 }else if(session.duel.core.turn!==plan.turn||session.duel.cursor!==plan.activeSeat||
  !session.duel.core.damageStep||session.duel.core.pending.kind!=='attack'||
  session.duel.core.pending.stage!=='calculation'||session.duel.core.pending.card!==plan.attackerUid||
  session.duel.core.pending.target!==plan.defenderUid){
  status='battle-context-changed';
 }else if(!source||!source.monster.faceUp||!targetBindingValid(session.duel.core,plan.sourceBinding)){
  status='source-left-field';
 }else if(source.team!==plan.sourceTeam){
  status='source-control-changed';
 }else{
  lpBefore=session.duel.core.players[plan.recipientTeam].lp;
  if(!Number.isSafeInteger(lpBefore)||lpBefore<0)throw new Error('LP compartilhado inválido.');
  lpAfter=Math.max(0,lpBefore-plan.amount);lpDamage=lpBefore-lpAfter;
  session.duel.core.players[plan.recipientTeam].lp=lpAfter;status='redirected';
 }
 delete session.amazonessPending[eventId];
 const result:AmazonessBattleDamageResult={
  eventId,status,replacedTeam:plan.replacedTeam,recipientTeam:plan.recipientTeam,
  amount:plan.amount,lpBefore,lpAfter,lpDamage,replacement:true,replayed:false
 };
 session.amazonessReceipts[eventId]={fingerprint:plan.fingerprint,result:structuredClone(result)};
 assertConserved(before,hands,session.duel);assertSession(session);return result;
}

/** Mandatory Reflect Bounder Trigger Effect before damage calculation; ATK is snapshotted at the window. */
export function prepareReflectBounderDamage(session:BattleLpRetaliationSession,
 event:ReflectBounderDamageEvent):ReflectPrepareResult{
 assertSession(session);validateCommon(event);
 if(event.timing!=='before-damage-calculation')return reflectNotTriggered('wrong-damage-window');
 if(!Number.isSafeInteger(event.attackerAtkSnapshot)||event.attackerAtkSnapshot<0||
  typeof event.sourceFaceUpAttackAtDamageStepStart!=='boolean')throw new Error('Snapshot Reflect Bounder inválido.');
 const existing=session.reflectPlans[event.eventId],sourceUid=event.defenderUid;
 const fp=fingerprint(event,sourceUid);
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de evento Reflect Bounder reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seenReflect[event.eventId]&&session.seenReflect[event.eventId]!==fp){
  throw new Error('ID de evento Reflect Bounder reutilizado com payload divergente.');
 }
 const attacker=locate(session.duel,event.attackerUid),source=locate(session.duel,sourceUid);
 if(!attacker||!source)return reflectNotTriggered('battle-participant-left-field');
 if(attacker.team===source.team)return reflectNotTriggered('battle-participants-on-same-team');
 if(!event.sourceFaceUpAttackAtDamageStepStart||!source.monster.faceUp||source.monster.position!=='atk'){
  return reflectNotTriggered('source-not-face-up-attack-at-damage-step-start');
 }
 if(session.lookup(source.monster.id)!=='reflect-bounder')return reflectNotTriggered('source-is-not-reflect-bounder');
 if(session.isNegated(session.duel.core,sourceUid))return reflectNotTriggered('source-effect-negated');
 if(!battleWindowValid(session.duel,event,attacker.team))return reflectNotTriggered('battle-window-or-active-seat-invalid');
 const sourceOwner=physicalSeat(sourceUid),attackerOwner=physicalSeat(event.attackerUid);
 if(sourceOwner===null||attackerOwner===null||!session.duel.members[sourceOwner]||!session.duel.members[attackerOwner]){
  throw new Error('Proprietário físico de participante Reflect Bounder não verificável.');
 }
 const sourceBinding=bindTarget(session.duel.core,sourceUid),attackerBinding=bindTarget(session.duel.core,event.attackerUid);
 if(!sourceBinding||!attackerBinding)throw new Error('Vínculo físico de batalha Reflect Bounder ausente.');
 validateSequence(session.lastSequence.reflect,event,session.duel,'Reflect Bounder');
 const plan:ReflectBounderDamagePlan=Object.freeze({
  eventId:event.eventId,battleId:event.battleId,sequence:event.sequence,turn:event.turn,activeSeat:event.activeSeat,
  sourceUid,sourceTeam:source.team,attackerUid:event.attackerUid,attackerTeam:attacker.team,
  attackerAtkSnapshot:event.attackerAtkSnapshot,sourceBinding,attackerBinding,
  mandatory:true,targeting:false,destroyAfterDamage:true,fingerprint:fp
 });
 session.reflectPlans[event.eventId]=plan;session.reflectPending[event.eventId]=plan;
 session.seenReflect[event.eventId]=fp;session.lastSequence.reflect=event.sequence;
 assertSession(session);return {status:'triggered',plan};
}

/** Resolves the snapshotted damage. Destruction is a separate post-calculation operation. */
export function resolveReflectBounderDamage(session:BattleLpRetaliationSession,eventId:string,
 options:{activationNegated?:boolean;effectNegated?:boolean;damagePrevented?:boolean}={}):ReflectBounderDamageResult{
 assertSession(session);assertText(eventId,'ID de evento Reflect Bounder');
 if(!options||['activationNegated','effectNegated','damagePrevented'].some(key=>
  options[key as keyof typeof options]!==undefined&&typeof options[key as keyof typeof options]!=='boolean')){
  throw new Error('Opções de resolução Reflect Bounder inválidas.');
 }
 const cached=session.reflectReceipts[eventId];
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.reflectPending[eventId];
 if(!plan)throw new Error('Dano Reflect Bounder não foi preparado.');
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 const source=locate(session.duel,plan.sourceUid);
 const sameSource=!!source&&targetBindingValid(session.duel.core,plan.sourceBinding);
 let status:ReflectBounderDamageResult['status']='battle-context-changed';
 let lpBefore=0,lpAfter=0,lpDamage=0;
 if(options.activationNegated===true)status='activation-negated';
 else if(options.effectNegated===true||sameSource&&session.isNegated(session.duel.core,plan.sourceUid))status='effect-negated';
 else if(session.duel.core.turn!==plan.turn)status='battle-context-changed';
 else if(options.damagePrevented===true)status='damage-prevented';
 else if(plan.attackerAtkSnapshot===0)status='zero-damage';
 else{
  lpBefore=session.duel.core.players[plan.attackerTeam].lp;
  if(!Number.isSafeInteger(lpBefore)||lpBefore<0)throw new Error('LP compartilhado inválido.');
  lpAfter=Math.max(0,lpBefore-plan.attackerAtkSnapshot);lpDamage=lpBefore-lpAfter;
  session.duel.core.players[plan.attackerTeam].lp=lpAfter;status='damage-applied';
  session.reflectDestructionPending[eventId]={sourceUid:plan.sourceUid,sourceBinding:plan.sourceBinding};
 }
 delete session.reflectPending[eventId];
 const result:ReflectBounderDamageResult={
  eventId,status,sourceUid:plan.sourceUid,attackerTeam:plan.attackerTeam,
  damageAmount:plan.attackerAtkSnapshot,lpBefore,lpAfter,lpDamage,
  destroyAfterDamage:status==='damage-applied',mandatory:true,targeting:false,replayed:false
 };
 session.reflectReceipts[eventId]={fingerprint:plan.fingerprint,result:structuredClone(result)};
 assertConserved(before,hands,session.duel);assertSession(session);return result;
}

/** Destroys only the exact Reflect Bounder instance that survived until after damage calculation. */
export function completeReflectBounderDamageCalculation(session:BattleLpRetaliationSession,
 eventId:string):ReflectBounderDestructionResult{
 assertSession(session);assertText(eventId,'ID de destruição Reflect Bounder');
 const cached=session.reflectDestructionReceipts[eventId];
 if(cached)return {...cached,status:'duplicate',replayed:true};
 const pending=session.reflectDestructionPending[eventId];
 if(!pending)return {eventId,status:'not-pending',destroyed:false,replayed:false};
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 const found=locate(session.duel,pending.sourceUid);
 let destroyed=false,status:ReflectBounderDestructionResult['status']='source-no-longer-on-field';
 if(found&&targetBindingValid(session.duel.core,pending.sourceBinding)&&
  session.lookup(found.monster.id)==='reflect-bounder'){
  const [monster]=session.duel.core.players[found.team].monsters.splice(
   session.duel.core.players[found.team].monsters.findIndex(item=>item.uid===pending.sourceUid),1
  );
  if(!monster)throw new Error('Instância Reflect Bounder desapareceu durante a destruição.');
  const ownerSeat=physicalSeat(pending.sourceUid);
  if(ownerSeat===null)throw new Error('Proprietário físico do Reflect Bounder ausente.');
  session.duel.core.players[ownerSeat%2].grave.push(monster);
  synchronizeCardLifetimes(session.duel.core);destroyed=true;status='destroyed';
 }
 delete session.reflectDestructionPending[eventId];
 const result:ReflectBounderDestructionResult={eventId,status,destroyed,replayed:false};
 session.reflectDestructionReceipts[eventId]=result;
 assertConserved(before,hands,session.duel);assertSession(session);return result;
}

export function publicAmazonessBattleDamageResult(result:AmazonessBattleDamageResult){
 return {status:result.status,replacedTeam:result.replacedTeam,recipientTeam:result.recipientTeam,
  amount:result.amount,lpDamage:result.lpDamage,replacement:true,replayed:result.replayed};
}
export function publicReflectBounderDamageResult(result:ReflectBounderDamageResult){
 return {status:result.status,attackerTeam:result.attackerTeam,damageAmount:result.damageAmount,
  lpDamage:result.lpDamage,destroyAfterDamage:result.destroyAfterDamage,
  mandatory:true,targeting:false,replayed:result.replayed};
}
export function publicReflectBounderDestructionResult(result:ReflectBounderDestructionResult){
 return {status:result.status,destroyed:result.destroyed,replayed:result.replayed};
}
