'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const tag=require('../dist/tagDuel');
const {getDuelCard,getPlayableCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {swapTeamSeat}=require('../dist/teamRotation');
const adapter=require('../dist/injectionFairyLilyDamageCalculationTagAdapter');

const enabled=getEnabledCardIds();
function unique(kind,count){
 const seen=new Set();
 return enabled.filter(id=>{
  const card=getDuelCard(id);
  if(!card||card.kind!==kind||card.fusion||kind==='spell'&&card.field)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',14),spellIds=unique('spell',3),trapIds=unique('trap',3);
assert.equal(monsterIds.length,14);assert.equal(spellIds.length,3);assert.equal(trapIds.length,3);
const lilyProxy=monsterIds[0],opponentProxy=monsterIds[1],deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const lookup=id=>id===lilyProxy?'injection-fairy-lily':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0,handChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function game(first=0){
 const players=[0,1,2,3].map(i=>({id:'m744-'+i,name:'M744 '+i,cards:[...deck],extra:[]}));
 return tag.createTagDuel(players,{seed:'m744-lily-'+first,first,classic:true});
}
function holder(duel,seat){
 const team=seat%2,value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);
 return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const pool of [held.hand,held.deck,held.extra??[]]){
  const i=pool.findIndex(card=>card.id===id);if(i>=0)return pool.splice(i,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(duel,ownerSeat,controllerTeam,{id=lilyProxy,faceUp=true,position='atk'}={}){
 const card=take(duel,ownerSeat,id);
 const monster={...card,position,faceUp,entered:duel.core.turn,changed:duel.core.turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 duel.core.players[controllerTeam].monsters.push(monster);synchronizeCardLifetimes(duel.core);return monster;
}
function locate(duel,uid){
 for(const team of [0,1]){const monster=duel.core.players[team].monsters.find(m=>m.uid===uid);if(monster)return {team,monster};}
}
function inventory(duel){
 return tag.tagInventory(duel).filter(c=>c.entityKind!=='token').map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function hands(duel){
 return JSON.stringify(duel.members.map(m=>tag.tagMemberHand(duel,m.id).map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(beforeInventory,beforeHands,duel){
 assert.deepEqual(inventory(duel),beforeInventory);inventoryChecks++;
 assert.equal(hands(duel),beforeHands);handChecks++;
}
function sessionFor(duel,options={}){return adapter.createInjectionFairyLilySession(duel,lookup,options.isNegated);}
function setBattle(duel,source,opponent,{sourceAttacks=true,eventId='event-1',battleId='battle-1',sequence=1,timing='damage-calculation',stage='calculation',actorSeat}={}){
 const sourceFound=locate(duel,source.uid),opponentFound=locate(duel,opponent.uid);
 const attacker=sourceAttacks?source:opponent,defender=sourceAttacks?opponent:source;
 const attackerTeam=sourceAttacks?sourceFound.team:opponentFound.team;
 const sourceTeam=sourceFound.team;
 duel.core.phase='response';duel.core.resume='battle';duel.core.priority=1-attackerTeam;
 duel.core.passes=0;duel.core.damageStep=true;
 duel.core.pending={kind:'attack',actor:attackerTeam,card:attacker.uid,target:defender.uid,stage,defenders:[defender.uid]};
 return {eventId,battleId,sequence,turn:duel.core.turn,actorSeat:actorSeat??duel.active[sourceTeam],timing,
  attackerUid:attacker.uid,defenderUid:defender.uid,sourceUid:source.uid};
}
function setup({first=0,sourceTeam=0,sourceOwnerSeat=sourceTeam,sourceAttacks=true,lp=8000,opponentFaceUp=true}={}){
 const duel=game(first);duel.core.players[sourceTeam].lp=lp;
 const source=deploy(duel,sourceOwnerSeat,sourceTeam,{faceUp:true,position:'atk'});
 const opponent=deploy(duel,1-sourceTeam,1-sourceTeam,{id:opponentProxy,faceUp:opponentFaceUp,position:'atk'});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent,{sourceAttacks});
 return {duel,source,opponent,session,event};
}
function prepare(ctx,overrides={}){return adapter.prepareInjectionFairyLilyDamageCalculation(ctx.session,{...ctx.event,...overrides});}
function commit(ctx){return adapter.commitInjectionFairyLilyActivation(ctx.session,ctx.event);}
function payReceipt(ctx,receipt){ctx.session.duel.core.players[receipt.payerTeam].lp=receipt.lpAfter;}
function resolve(ctx,receipt,options={}){return adapter.resolveInjectionFairyLilyDamageCalculation(ctx.session,{...ctx.event,sequence:ctx.event.sequence+1},receipt,options);}

scenario('identidade, passcode, CID e stats oficiais; Lily permanece fora do catálogo/certificação',()=>{
 assert.equal(adapter.INJECTION_FAIRY_LILY_ID,'79575620');
 assert.equal(adapter.INJECTION_FAIRY_LILY_KONAMI_CID,5031);
 assert.equal(adapter.INJECTION_FAIRY_LILY_BASE_ATK,400);
 assert.equal(adapter.INJECTION_FAIRY_LILY_BASE_DEF,1500);
 assert.equal(adapter.INJECTION_FAIRY_LILY_LP_COST,2000);
 assert.equal(adapter.INJECTION_FAIRY_LILY_ATK_BONUS,3000);
 assert.equal(getDuelCard(adapter.INJECTION_FAIRY_LILY_ID),undefined);
 assert.equal(getPlayableCard(adapter.INJECTION_FAIRY_LILY_ID),undefined);
 assert.equal(enabled.includes(adapter.INJECTION_FAIRY_LILY_ID),false);
});
scenario('lookup exato reconhece somente Injection Fairy Lily',()=>{
 const exact=adapter.createExactInjectionFairyLilyLookup();
 assert.equal(exact(adapter.INJECTION_FAIRY_LILY_ID),'injection-fairy-lily');
 assert.equal(exact(opponentProxy),undefined);
});
scenario('Quick Effect dispara quando Lily ataca',()=>{
 const c=setup(),before=inventory(c.session.duel),beforeHands=hands(c.session.duel);
 const p=prepare(c);
 assert.equal(p.status,'triggered');assert.equal(p.plan.lpCost,2000);assert.equal(p.plan.atkBonus,3000);
 assert.equal(p.plan.optional,true);assert.equal(p.plan.oncePerBattle,true);assert.equal(p.plan.targeting,false);
 assert.equal(p.plan.sourceTeam,0);assert.equal(p.plan.opponentTeam,1);
 assertConserved(before,beforeHands,c.session.duel);
});
scenario('Quick Effect também dispara quando Lily é atacada',()=>{
 const c=setup({first:0,sourceTeam:1,sourceOwnerSeat:1,sourceAttacks:false});
 const p=prepare(c);assert.equal(p.status,'triggered');assert.equal(p.plan.sourceTeam,1);
});
scenario('Lily pode responder durante o turno adversário se estiver defendendo',()=>{
 const c=setup({first:0,sourceTeam:1,sourceOwnerSeat:1,sourceAttacks:false});
 assert.equal(c.session.duel.core.current,0);
 assert.equal(prepare(c).status,'triggered');
});
scenario('fora da Damage Calculation o efeito não dispara',()=>{
 const c=setup();
 assert.equal(prepare(c,{timing:'battle-start'}).status,'not-triggered');
});
scenario('fase de batalha sem stage calculation não dispara',()=>{
 const c=setup();c.session.duel.core.pending.stage='declare';
 assert.equal(prepare(c).status,'not-triggered');
});
scenario('evento deve corresponder aos participantes do ataque pendente',()=>{
 const c=setup();
 assert.equal(prepare(c,{attackerUid:'m0:other'}).status,'not-triggered');
});
scenario('Lily precisa ser um dos participantes da batalha',()=>{
 const c=setup();
 assert.equal(prepare(c,{sourceUid:'m0:not-in-battle'}).status,'not-triggered');
});
scenario('Lily face-down não ativa o Quick Effect',()=>{
 const c=setup();const source=locate(c.session.duel,c.source.uid).monster;
 source.faceUp=false;
 assert.equal(prepare(c).status,'not-triggered');
});
scenario('oponente ausente ou face-down invalida a janela de batalha',()=>{
 const c=setup({opponentFaceUp:false});
 assert.equal(prepare(c).status,'not-triggered');
});
scenario('outro monstro não recebe o efeito de Injection Fairy Lily',()=>{
 const c=setup();c.session.lookup=id=>undefined;
 assert.equal(prepare(c).status,'not-triggered');
});
scenario('efeito negado antes da ativação não permite pagar custo',()=>{
 const c=setup({});c.session.isNegated=()=>true;
 assert.equal(prepare(c).status,'not-triggered');
});
scenario('duas equipes iguais não podem batalhar entre si',()=>{
 const c=setup();const other=deploy(c.session.duel,2,0,{id:opponentProxy});
 const event=setBattle(c.session.duel,c.source,other);
 assert.equal(prepare({...c,event}).status,'not-triggered');
});
scenario('ator físico deve ser o assento ativo da equipe controladora',()=>{
 const c=setup();
 assert.throws(()=>prepare(c,{actorSeat:2}),/assento|controlador/i);
});
scenario('LP compartilhado abaixo de 2000 impede ativação',()=>{
 const c=setup({lp:1999});
 assert.deepEqual(prepare(c),{status:'not-triggered',reason:'insufficient-shared-team-lp'});
});
scenario('LP exatamente 2000 permite pagar o custo e termina o duelo',()=>{
 const c=setup({lp:2000}),p=prepare(c);assert.equal(p.status,'triggered');
 const receipt=commit(c);assert.equal(receipt.lpBefore,2000);assert.equal(receipt.lpAfter,0);
 assert.equal(receipt.terminal,true);
 const result=resolve(c,receipt);
 assert.equal(result.status,'duel-ended-by-cost');assert.equal(result.atkBonus,0);
});
scenario('LP 2001 permite pagar e deixa 1 LP',()=>{
 const c=setup({lp:2001}),p=prepare(c);assert.equal(p.status,'triggered');
 const receipt=commit(c);assert.equal(receipt.lpAfter,1);assert.equal(receipt.terminal,false);
});
scenario('preparar o efeito não paga nem altera LP',()=>{
 const c=setup({lp:5000}),before=c.session.duel.core.players[0].lp;
 prepare(c);assert.equal(c.session.duel.core.players[0].lp,before);
});
scenario('commit registra exatamente 2000 LP sem mutar automaticamente o duelo',()=>{
 const c=setup({lp:5000});prepare(c);const receipt=commit(c);
 assert.equal(receipt.lpCost,2000);assert.equal(receipt.lpBefore,5000);assert.equal(receipt.lpAfter,3000);
 assert.equal(c.session.duel.core.players[0].lp,5000);
});
scenario('custo pago permanece pago quando a ativação é negada',()=>{
 const c=setup({lp:5000});prepare(c);const receipt=commit(c);payReceipt(c,receipt);
 const result=resolve(c,receipt,{activationNegated:true});
 assert.equal(result.status,'activation-negated');assert.equal(result.atkBonus,0);
 assert.equal(c.session.duel.core.players[0].lp,3000);assert.equal(result.costPaid,true);
});
scenario('custo pago permanece pago quando o efeito é negado',()=>{
 const c=setup({lp:5000});prepare(c);const receipt=commit(c);payReceipt(c,receipt);
 const result=resolve(c,receipt,{effectNegated:true});
 assert.equal(result.status,'effect-negated');assert.equal(c.session.duel.core.players[0].lp,3000);
});
scenario('resolução bem-sucedida concede +3000 ATK só no cálculo atual',()=>{
 const c=setup({lp:8000});prepare(c);const receipt=commit(c);payReceipt(c,receipt);
 const result=resolve(c,receipt);
 assert.equal(result.status,'applied');assert.equal(result.atkBonus,3000);
 assert.equal(result.duration,'damage-calculation-only');assert.equal(result.lpAfter,6000);
});
scenario('helper aplica bônus somente ao UID da Lily e não altera DEF',()=>{
 const c=setup();prepare(c);const receipt=commit(c);payReceipt(c,receipt);const result=resolve(c,receipt);
 assert.equal(adapter.applyInjectionFairyLilyAtkBonus(c.source.uid,400,result),3400);
 assert.equal(adapter.applyInjectionFairyLilyAtkBonus(c.opponent.uid,1800,result),1800);
 assert.equal('defBonus' in result,false);
});
scenario('stats persistentes da Monster permanecem inalterados',()=>{
 const c=setup();prepare(c);const receipt=commit(c);payReceipt(c,receipt);resolve(c,receipt);
 const source=locate(c.session.duel,c.source.uid).monster;
 assert.equal(source.atkBoost,0);assert.equal(source.defBoost,0);
});
scenario('a mesma instância só ativa uma vez por batalha',()=>{
 const c=setup();assert.equal(prepare(c).status,'triggered');
 const next=setBattle(c.session.duel,c.source,c.opponent,{eventId:'event-2',battleId:'battle-1',sequence:2});
 assert.equal(adapter.prepareInjectionFairyLilyDamageCalculation(c.session,next).status,'not-triggered');
});
scenario('repetir o mesmo eventId e payload não cria segundo custo',()=>{
 const c=setup(),first=prepare(c),second=prepare(c);
 assert.equal(first.status,'triggered');assert.equal(second.status,'duplicate');
 assert.equal(commit(c).lpAfter,6000);assert.equal(commit(c).lpAfter,6000);
});
scenario('batalha diferente permite usar novamente no mesmo turno',()=>{
 const c=setup();assert.equal(prepare(c).status,'triggered');
 const next=setBattle(c.session.duel,c.source,c.opponent,{eventId:'event-2',battleId:'battle-2',sequence:2});
 assert.equal(adapter.prepareInjectionFairyLilyDamageCalculation(c.session,next).status,'triggered');
});
scenario('turno seguinte e batalha nova permitem nova ativação',()=>{
 const c=setup();assert.equal(prepare(c).status,'triggered');
 c.session.duel.core.turn++;
 const next=setBattle(c.session.duel,c.source,c.opponent,{eventId:'event-2',battleId:'battle-2',sequence:2});
 assert.equal(adapter.prepareInjectionFairyLilyDamageCalculation(c.session,next).status,'triggered');
});
scenario('remoção da Lily antes da resolução impede o bônus',()=>{
 const c=setup();prepare(c);const receipt=commit(c);
 const found=locate(c.session.duel,c.source.uid);
 c.session.duel.core.players[found.team].monsters=c.session.duel.core.players[found.team].monsters.filter(m=>m.uid!==c.source.uid);
 c.session.duel.core.players[found.team].grave.push({uid:c.source.uid,id:c.source.id});
 synchronizeCardLifetimes(c.session.duel.core);
 const result=resolve(c,receipt);assert.equal(result.status,'battle-context-invalid');assert.equal(result.atkBonus,0);
});
scenario('sair e retornar cria nova epoch e invalida o bônus da ativação antiga',()=>{
 const c=setup();prepare(c);const receipt=commit(c);
 const found=locate(c.session.duel,c.source.uid),card=found.monster;
 c.session.duel.core.players[found.team].monsters=c.session.duel.core.players[found.team].monsters.filter(m=>m.uid!==card.uid);
 c.session.duel.core.players[found.team].grave.push({uid:card.uid,id:card.id});synchronizeCardLifetimes(c.session.duel.core);
 c.session.duel.core.players[found.team].grave=c.session.duel.core.players[found.team].grave.filter(x=>x.uid!==card.uid);
 c.session.duel.core.players[found.team].monsters.push({...card,faceUp:true,position:'atk'});synchronizeCardLifetimes(c.session.duel.core);
 assert.equal(resolve(c,receipt).status,'battle-context-invalid');
});
scenario('troca de controle preserva o bônus para a mesma instância no campo',()=>{
 const c=setup();prepare(c);const receipt=commit(c);
 const [card]=c.session.duel.core.players[0].monsters.splice(c.session.duel.core.players[0].monsters.findIndex(m=>m.uid===c.source.uid),1);
 c.session.duel.core.players[1].monsters.push(card);synchronizeCardLifetimes(c.session.duel.core);
 assert.equal(resolve(c,receipt).status,'applied');
});
scenario('oponente removido antes da resolução invalida o cálculo',()=>{
 const c=setup();prepare(c);const receipt=commit(c);
 const found=locate(c.session.duel,c.opponent.uid);
 c.session.duel.core.players[found.team].monsters=c.session.duel.core.players[found.team].monsters.filter(m=>m.uid!==c.opponent.uid);
 c.session.duel.core.players[found.team].grave.push({uid:c.opponent.uid,id:c.opponent.id});synchronizeCardLifetimes(c.session.duel.core);
 assert.equal(resolve(c,receipt).status,'battle-context-invalid');
});
scenario('negação contínua depois da ativação impede bônus sem reembolsar custo',()=>{
 const c=setup();prepare(c);const receipt=commit(c);payReceipt(c,receipt);
 c.session.isNegated=()=>true;
 const result=resolve(c,receipt);
 assert.equal(result.status,'effect-negated');assert.equal(result.lpAfter,6000);
});
scenario('carta pertencente ao parceiro físico usa o LP compartilhado do time controlador',()=>{
 const c=setup({sourceOwnerSeat:2,sourceTeam:0});
 const p=prepare(c);assert.equal(p.status,'triggered');assert.equal(p.plan.sourceTeam,0);
 assert.equal(p.plan.actorSeat,0);assert.equal(c.source.owner,0);
});
scenario('Quick Effect da equipe defensora é válido mesmo fora do seu turno',()=>{
 const c=setup({first:0,sourceTeam:1,sourceOwnerSeat:1,sourceAttacks:false});
 assert.equal(c.session.duel.core.current,0);
 assert.equal(prepare(c).status,'triggered');
});
scenario('rotação física exige o novo assento ativo e preserva o mesmo time pagador',()=>{
 const duel=game();swapTeamSeat(duel,0);
 const source=deploy(duel,2,0),opponent=deploy(duel,1,1,{id:opponentProxy});
 const session=sessionFor(duel),event=setBattle(session.duel,source,opponent,{actorSeat:session.duel.active[0]});
 const p=adapter.prepareInjectionFairyLilyDamageCalculation(session,event);
 assert.equal(p.status,'triggered');assert.equal(p.plan.sourceTeam,0);
});
scenario('inventário físico e mãos privadas permanecem invariantes durante prepare/commit/resolve',()=>{
 const c=setup(),before=inventory(c.session.duel),beforeHands=hands(c.session.duel);
 prepare(c);const receipt=commit(c);payReceipt(c,receipt);resolve(c,receipt);
 assertConserved(before,beforeHands,c.session.duel);
});
scenario('resultado é não-alvo e não contém UID de alvo selecionado',()=>{
 const c=setup();prepare(c);const receipt=commit(c);payReceipt(c,receipt);
 const result=resolve(c,receipt);
 assert.equal(result.targeting,false);assert.equal(Object.hasOwn(result,'target'),false);
 assert.equal(Object.hasOwn(result,'targets'),false);
});
scenario('recibo de custo adulterado é rejeitado',()=>{
 const c=setup();prepare(c);const receipt=commit(c);
 assert.throws(()=>resolve(c,{...receipt,lpAfter:receipt.lpAfter+1}),/Recibo/);
});
scenario('não é possível resolver sem pagar o custo',()=>{
 const c=setup();prepare(c);
 assert.throws(()=>adapter.resolveInjectionFairyLilyDamageCalculation(c.session,
  {...c.event,sequence:c.event.sequence+1},{...commit(c),costPaid:false}),/Recibo/);
});
scenario('evento fora de sequência é rejeitado',()=>{
 const c=setup();prepare(c);const receipt=commit(c);
 assert.throws(()=>adapter.resolveInjectionFairyLilyDamageCalculation(c.session,
  {...c.event,sequence:c.event.sequence},receipt),/sequência/);
});
scenario('ID de batalha e UID de origem são obrigatórios',()=>{
 const c=setup();
 assert.throws(()=>prepare(c,{battleId:'bad id'}),/ID de batalha/);
});
scenario('resultado público não expõe UID ou LP privado',()=>{
 const c=setup();prepare(c);const receipt=commit(c);payReceipt(c,receipt);
 const result=resolve(c,receipt),publicResult=adapter.publicInjectionFairyLilyResult(result);
 assert.equal(Object.hasOwn(publicResult,'sourceUid'),false);
 assert.equal(Object.hasOwn(publicResult,'lpAfter'),false);
 assert.equal(publicResult.atkBonus,3000);
});
scenario('limite de Monster Zones 3+3 é aplicado',()=>{
 const c=setup();for(let i=0;i<3;i++)deploy(c.session.duel,0,0,{id:monsterIds[i+2]});
 assert.throws(()=>prepare(c),/limite de zonas/);
});
scenario('limite de Spell/Trap Zones 3+3 é aplicado',()=>{
 const c=setup();for(const id of [...spellIds,trapIds[0]]){
  const card=take(c.session.duel,0,id);
  c.session.duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:0});
 }
 assert.throws(()=>prepare(c),/limite de zonas/);
});
scenario('Deck Principal abaixo de 20 é rejeitado',()=>{
 const c=setup();c.session.duel.core.players[0].deck.pop();
 assert.throws(()=>prepare(c),/20–30/);
});
scenario('hand limit 6 continua sendo verificado somente na End Phase',()=>{
 const c=setup();const team=0;
 while(c.session.duel.core.players[team].hand.length<7){
  const card=c.session.duel.core.players[team].deck.pop();c.session.duel.core.players[team].hand.push(card);
 }
 assert.equal(prepare(c).status,'triggered');
});
scenario('uma resolução repetida é idempotente e marcada como duplicate',()=>{
 const c=setup();prepare(c);const receipt=commit(c);payReceipt(c,receipt);
 const first=resolve(c,receipt),second=resolve(c,receipt);
 assert.equal(first.status,'applied');assert.equal(second.status,'duplicate');assert.equal(second.replayed,true);
});
scenario('o efeito nunca concede cartas ao inventário',()=>{
 const c=setup(),before=inventory(c.session.duel);
 prepare(c);const receipt=commit(c);payReceipt(c,receipt);resolve(c,receipt);
 assert.deepEqual(inventory(c.session.duel),before);
});

after(()=>{
 fs.mkdirSync('artifacts',{recursive:true});
 fs.writeFileSync('artifacts/m744-injection-fairy-lily-results.json',JSON.stringify({
  mission:'M744',cardId:adapter.INJECTION_FAIRY_LILY_ID,scenarioCount,passed:completed,
  inventoryChecks,handChecks,ownerRules:{mainDeck:'20-30 per physical seat',extraDeck:5,monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,handLimit:6,handCheck:'End Phase'}
 },null,2)+'\n');
});
