import type {DuelState,Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {tagInventory} from './tagDuel';

export const AMAZONESS_ARCHER_ID='91869203';
export const HYSTERIC_FAIRY_ID='21297224';
export const AMAZONESS_ARCHER_DAMAGE=1200;
export const HYSTERIC_FAIRY_RECOVERY=1000;

type Team=0|1;
type Operation='damage'|'recover';
type SourceLocation={team:Team;monster:Monster};

export type TwoMonsterTributeActivation={
 activationId:string;
 sourceUid:string;
 sourceId:string;
 sourcePhysicalOwnerSeat:number;
 controllerTeam:Team;
 turn:number;
 operation:Operation;
 effectValue:number;
 tributeUids:[string,string];
 tributeIds:[string,string];
 tributePhysicalOwnerSeats:[number,number];
 sourceWasTributed:boolean;
};

export type TwoMonsterTributeSession={
 duel:TagDuel;
 pending:Record<string,TwoMonsterTributeActivation>;
 receipts:Record<string,TwoMonsterTributeResolution>;
 resolved:string[];
};

export type TwoMonsterTributeActivationResult={
 activationId:string;
 cardId:string;
 sourceUid:string;
 sourcePhysicalOwnerSeat:number;
 controllerTeam:Team;
 operation:Operation;
 effectValue:number;
 tributeUids:[string,string];
 tributePhysicalOwnerSeats:[number,number];
 tributeOwnerTeams:[Team,Team];
 sourceWasTributed:boolean;
 tributeSentToOwnerGraves:true;
};

export type TwoMonsterTributeResolution={
 activationId:string;
 cardId:string;
 sourceUid:string;
 sourcePhysicalOwnerSeat:number;
 controllerTeam:Team;
 operation:Operation;
 sourceActivationNegated:boolean;
 sourceStillOnFieldAtResolution:boolean;
 effectApplied:boolean;
 amountApplied:number;
 recipientTeam:Team;
 teamLifePoints:[number,number];
 gameFinished:boolean;
 winnerTeam:Team|null;
 status:'resolved'|'effect-negated'|'duplicate';
 replayed:boolean;
 originalStatus?:'resolved'|'effect-negated';
};

function physicalSeat(uid:string):number{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido: '+uid);
 return Number(match[1]);
}

function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||
  !Array.isArray(duel.core.players)||duel.core.players.length!==2||
  !Array.isArray(duel.active)||duel.active.length!==2||
  !Array.isArray(duel.members)||duel.members.length!==4||
  !Array.isArray(duel.core.chain)||!duel.reserves){
  throw new Error('Estado TagDuel clássico inválido.');
 }
}

function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado: '+card.uid);
  physicalSeat(card.uid);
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
 if(after.size!==before.size)throw new Error('O custo alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id){
  throw new Error('O custo alterou a identidade física: '+uid);
 }
}

function assertHandsUnchanged(before:string[],duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(handSnapshot(duel))){
  throw new Error('O custo/efeito alterou uma mão privada.');
 }
}

function assertPhysicalRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const all=inventorySnapshot(duel),extra=new Set<string>(),extras=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>3)throw new Error('A equipe excedeu as três Monster Zones.');
  if(player.backrow.length>3)throw new Error('A equipe excedeu as três Spell/Trap Zones.');
  for(const card of player.extra??[]){
   extra.add(card.uid);
   extras[physicalSeat(card.uid)]++;
  }
 }
 for(const [seat,held] of Object.entries(duel.reserves)){
  if(!/^\\d$/.test(seat)||Number(seat)>3||duel.active.includes(Number(seat))){
   throw new Error('Assento físico de reserva inválido.');
  }
  for(const card of held.extra??[]){
   extra.add(card.uid);
   extras[physicalSeat(card.uid)]++;
  }
 }
 const main=[0,0,0,0];
 for(const uid of all.keys())if(!extra.has(uid))main[physicalSeat(uid)]++;
 for(let seat=0;seat<4;seat++){
  if(main[seat]<20||main[seat]>30){
   throw new Error('Deck principal físico fora do limite 20–30 no assento '+seat+'.');
  }
  if(extras[seat]>5)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Field Zone is independent from the three Spell/Trap Zones.
}

function findMonster(core:DuelState,uid:string):SourceLocation|undefined{
 for(const team of [0,1] as const){
  const monster=core.players[team].monsters.find(card=>card.uid===uid);
  if(monster)return {team,monster};
 }
 return undefined;
}

function locateSource(core:DuelState,uid:string):SourceLocation|undefined{
 const found=findMonster(core,uid);
 if(!found||![AMAZONESS_ARCHER_ID,HYSTERIC_FAIRY_ID].includes(found.monster.id))return undefined;
 return found;
}

function moveTributesToOwnerGraves(core:DuelState,controllerTeam:Team,uids:[string,string]):Monster[]{
 const moved:Monster[]=[];
 for(const uid of uids){
  const index=core.players[controllerTeam].monsters.findIndex(card=>card.uid===uid);
  if(index<0)throw new Error('O monstro tributado deixou o campo da equipe controladora.');
  const [monster]=core.players[controllerTeam].monsters.splice(index,1);
  const ownerTeam=(physicalSeat(uid)%2) as Team;
  if(core.players.some(player=>player.grave.some(card=>card.uid===uid))){
   throw new Error('O monstro tributado já está em um Cemitério.');
  }
  core.players[ownerTeam].grave.push({uid:monster.uid,id:monster.id});
  moved.push(monster);
 }
 return moved;
}

function assertSession(input:TwoMonsterTributeSession):void{
 assertPhysicalRules(input.duel);
 if(!input.pending||typeof input.pending!=='object'||Array.isArray(input.pending)||
  !input.receipts||typeof input.receipts!=='object'||Array.isArray(input.receipts)||
  !Array.isArray(input.resolved)||input.resolved.length>4096||
  new Set(input.resolved).size!==input.resolved.length){
  throw new Error('Ledger de dois Tributos inválido.');
 }
 for(const [id,activation] of Object.entries(input.pending)){
  if(!id||!activation||activation.activationId!==id||
   ![AMAZONESS_ARCHER_ID,HYSTERIC_FAIRY_ID].includes(activation.sourceId)||
   !Number.isSafeInteger(activation.turn)||activation.turn<1||
   ![0,1].includes(activation.controllerTeam)||
   !['damage','recover'].includes(activation.operation)||
   !Number.isSafeInteger(activation.effectValue)||activation.effectValue<0||
   !Array.isArray(activation.tributeUids)||activation.tributeUids.length!==2||
   activation.tributeUids[0]===activation.tributeUids[1]){
   throw new Error('Ativação pendente de dois Tributos inválida.');
  }
  physicalSeat(activation.sourceUid);
  for(const uid of activation.tributeUids)physicalSeat(uid);
 }
 for(const [id,receipt] of Object.entries(input.receipts)){
  if(!id||!receipt||receipt.activationId!==id||!input.resolved.includes(id)||
   !['resolved','effect-negated'].includes(receipt.status)||receipt.replayed!==false){
   throw new Error('Recibo de dois Tributos inválido.');
  }
 }
}

export function assertTwoMonsterTributeRules(duel:TagDuel):void{
 assertPhysicalRules(duel);
}

export function createTwoMonsterTributeSession(duel:TagDuel):TwoMonsterTributeSession{
 assertPhysicalRules(duel);
 return {duel:structuredClone(duel),pending:{},receipts:{},resolved:[]};
}

/** Pay both Tributes at activation, preserving each physical owner in its team Graveyard. */
export function activateTwoMonsterTribute(
 input:TwoMonsterTributeSession,sourceUid:string,tributeUids:[string,string],activationId:string
):{session:TwoMonsterTributeSession;result:TwoMonsterTributeActivationResult}{
 assertSession(input);
 if(typeof activationId!=='string'||!/^[A-Za-z0-9:_-]{1,80}$/.test(activationId)||
  input.pending[activationId]||input.receipts[activationId]||input.resolved.includes(activationId)){
  throw new Error('ID de ativação ausente ou duplicado.');
 }
 physicalSeat(sourceUid);
 if(!Array.isArray(tributeUids)||tributeUids.length!==2||
  typeof tributeUids[0]!=='string'||typeof tributeUids[1]!=='string'||
  tributeUids[0]===tributeUids[1]){
  throw new Error('Escolha exatamente dois monstros físicos distintos como Tributo.');
 }
 physicalSeat(tributeUids[0]);physicalSeat(tributeUids[1]);
 const location=locateSource(input.duel.core,sourceUid);
 if(!location)throw new Error('Amazoness Archer ou Hysteric Fairy não está na Monster Zone.');
 const {team,monster}=location;
 const core=input.duel.core;
 if(core.phase!=='main'||core.current!==team||core.pending.kind!=='none'||
  core.chain.length>0||core.damageStep){
  throw new Error('A ativação exige Main Phase sem Chain pendente da equipe controladora.');
 }
 if(!monster.faceUp)throw new Error('A fonte precisa estar face-up para ativar seu efeito de Ignição.');
 for(const uid of tributeUids){
  const target=findMonster(core,uid);
  if(!target||target.team!==team)throw new Error('Os dois Tributos precisam estar sob controle da equipe da fonte.');
 }
 const operation:Operation=monster.id===AMAZONESS_ARCHER_ID?'damage':'recover';
 const effectValue=operation==='damage'?AMAZONESS_ARCHER_DAMAGE:HYSTERIC_FAIRY_RECOVERY;
 const before=inventorySnapshot(input.duel),hands=handSnapshot(input.duel);
 const next=structuredClone(input);
 const moved=moveTributesToOwnerGraves(next.duel.core,team,tributeUids);
 const activation:TwoMonsterTributeActivation={
  activationId,sourceUid,sourceId:monster.id,sourcePhysicalOwnerSeat:physicalSeat(sourceUid),
  controllerTeam:team,turn:next.duel.core.turn,operation,effectValue,
  tributeUids:[...tributeUids],tributeIds:[moved[0].id,moved[1].id],
  tributePhysicalOwnerSeats:[physicalSeat(tributeUids[0]),physicalSeat(tributeUids[1])],
  sourceWasTributed:tributeUids.includes(sourceUid)
 };
 next.pending[activationId]=activation;
 assertSession(next);assertSameInventory(before,next.duel);assertHandsUnchanged(hands,next.duel);
 return {session:next,result:{
  activationId,cardId:monster.id,sourceUid,sourcePhysicalOwnerSeat:activation.sourcePhysicalOwnerSeat,
  controllerTeam:team,operation,effectValue,tributeUids:[...tributeUids],
  tributePhysicalOwnerSeats:[...activation.tributePhysicalOwnerSeats],
  tributeOwnerTeams:activation.tributePhysicalOwnerSeats.map(seat=>(seat%2) as Team) as [Team,Team],
  sourceWasTributed:activation.sourceWasTributed,tributeSentToOwnerGraves:true
 }};
}

function finishForLifePoints(core:DuelState,losingTeam:Team):Team|null{
 const draw=core.players.every(player=>player.lp<=0);
 const winnerTeam=draw?null:(1-losingTeam) as Team;
 delete core.movementSelection;delete core.afterEffectFlips;delete core.effectFlips;
 delete core.ritual;delete core.damageStep;delete core.triggerBuild;delete core.chainRoot;
 delete core.choice;delete core.handFlow;delete core.battleFlip;
 core.graveTriggers=[];core.summonTriggers=[];
 core.phase='finished';
 core.winner=winnerTeam===null?null:core.players[winnerTeam].id;
 core.reason='pontos de vida';
 core.log.push((winnerTeam===null?'Empate':core.players[winnerTeam].name+' venceu')+': pontos de vida.');
 return winnerTeam;
}

/** Resolve the already-paid effect. Negation never refunds either Tribute. */
export function resolveTwoMonsterTribute(
 input:TwoMonsterTributeSession,activationId:string,options:{sourceActivationNegated?:boolean}={}
):{session:TwoMonsterTributeSession;result:TwoMonsterTributeResolution}{
 assertSession(input);
 const cached=input.receipts[activationId];
 if(cached){
  return {session:structuredClone(input),result:{...structuredClone(cached),status:'duplicate',
   replayed:true,originalStatus:cached.status}};
 }
 const activation=input.pending[activationId];
 if(!activation||input.resolved.includes(activationId)){
  throw new Error('Ativação de dois Tributos ausente ou já resolvida.');
 }
 if(options.sourceActivationNegated!==undefined&&typeof options.sourceActivationNegated!=='boolean'){
  throw new Error('Estado de negação da ativação inválido.');
 }
 const before=inventorySnapshot(input.duel),hands=handSnapshot(input.duel);
 const next=structuredClone(input),core=next.duel.core;
 delete next.pending[activationId];next.resolved.push(activationId);
 const sourceActivationNegated=!!options.sourceActivationNegated;
 const effectApplied=!sourceActivationNegated;
 const recipientTeam=activation.operation==='damage'?(1-activation.controllerTeam) as Team:activation.controllerTeam;
 const lpBefore=core.players[recipientTeam].lp;
 if(!Number.isSafeInteger(lpBefore)||lpBefore<0)throw new Error('LP compartilhado deve ser inteiro não negativo.');
 let amountApplied=0,gameFinished=false,winnerTeam:Team|null=null;
 if(effectApplied&&activation.operation==='damage'){
  amountApplied=activation.effectValue;
  const lpAfter=Math.max(0,lpBefore-amountApplied);
  core.players[recipientTeam].lp=lpAfter;
  if(amountApplied>0&&lpAfter===0){
   winnerTeam=finishForLifePoints(core,recipientTeam);
   gameFinished=true;
  }
 }else if(effectApplied){
  const lpAfter=lpBefore+activation.effectValue;
  if(!Number.isSafeInteger(lpAfter))throw new Error('Recuperação excede o intervalo seguro de LP.');
  amountApplied=activation.effectValue;
  core.players[recipientTeam].lp=lpAfter;
 }
 const result:TwoMonsterTributeResolution={
  activationId,cardId:activation.sourceId,sourceUid:activation.sourceUid,
  sourcePhysicalOwnerSeat:activation.sourcePhysicalOwnerSeat,controllerTeam:activation.controllerTeam,
  operation:activation.operation,sourceActivationNegated,sourceStillOnFieldAtResolution:!!findMonster(core,activation.sourceUid),
  effectApplied,amountApplied,recipientTeam,teamLifePoints:[core.players[0].lp,core.players[1].lp],
  gameFinished,winnerTeam,status:sourceActivationNegated?'effect-negated':'resolved',replayed:false
 };
 next.receipts[activationId]=structuredClone(result);
 assertSession(next);assertSameInventory(before,next.duel);assertHandsUnchanged(hands,next.duel);
 return {session:next,result};
}
