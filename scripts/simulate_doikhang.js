const assert=require('node:assert/strict');const game=require('../games/doikhang');
function seeded(seed){let x=seed>>>0;return()=>{x=(x+0x6D2B79F5)>>>0;let t=x;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};}
function run(seed){const random=seeded(seed),state=game.createInitialState([{id:'p1',name:'Bot 1'},{id:'p2',name:'Bot 2'}],{random});const played=[];let actions=0;while(!state.roundOver&&actions<1000){const pid=state.turnPlayerId,side=state.sides[pid],enemy=state.players.find(p=>p.id!==pid).id;let move=null;
  if(state.phase==='discard')move={type:'discard',uid:side.hand[0].uid};
  else if(state.phase==='main'||state.phase==='battle'){
    const playable=state.phase==='main'?side.hand.find(c=>c.cost<=state.points&&((c.type==='quan'&&side.lanes.some(x=>!x)&&!(c.effects||[]).some(e=>e.target?.startsWith('chosen_')))||(c.type==='phep'&&!(c.effects||[]).some(e=>e.target?.startsWith('chosen_')))||(c.type==='bay'&&side.traps.length<2))):null;
    if(playable){if(playable.type==='quan')move={type:'summon',uid:playable.uid,lane:side.lanes.findIndex(x=>!x)};else if(playable.type==='phep')move={type:'cast',uid:playable.uid};else move={type:'set_trap',uid:playable.uid};played.push({id:playable.id,pid});}
    else if(side.lanes.some((u,l)=>u&&!state.attackedThisTurn.includes(u.uid)&&!u.skipAttack&&(u.summonedTurn!==state.turnNumber||(u.keywords||[]).includes('lao')))){
      const lane=side.lanes.findIndex((u,l)=>u&&!state.attackedThisTurn.includes(u.uid)&&!u.skipAttack&&(u.summonedTurn!==state.turnNumber||(u.keywords||[]).includes('lao'))),targetLane=state.sides[enemy].lanes.findIndex((u,l)=>u&&Math.abs(l-lane)<=1);
      move=targetLane>=0?{type:'attack',fromLane:lane,target:{kind:'unit',side:enemy,lane:targetLane}}:!state.sides[enemy].lanes[lane]?{type:'attack',fromLane:lane,target:{kind:'hero',side:enemy}}:null;
    }
    if(!move)move={type:'end_turn'};
  }else move={type:'end_turn'};
  const result=game.handleAction(state,pid,move);assert.ifError(result.error&&new Error(`unexpected ${result.error}`));assert.ok(state.players.every(p=>Number.isFinite(state.sides[p.id].hp)));assert.ok(state.phase!=='discard'||state.sides[pid].hand.length>8);actions++;
}
return{winner:state.roundOver?.winnerId,turns:state.turnNumber,played};}
const N=2000,stats={p1:0,p2:0,draw:0,turns:0,cards:new Map()};for(let i=1;i<=N;i++){const r=run(i);stats.turns+=r.turns;if(r.winner==='p1')stats.p1++;else if(r.winner==='p2')stats.p2++;else stats.draw++;for(const p of r.played){const x=stats.cards.get(p.id)||{plays:0,wins:0};x.plays++;if(r.winner===p.pid)x.wins++;stats.cards.set(p.id,x);}}
const ranked=[...stats.cards].filter(([,x])=>x.plays>=10).map(([id,x])=>({id,plays:x.plays,rate:x.wins/x.plays})).sort((a,b)=>b.rate-a.rate);console.log(`Games: ${N}; P1 wins: ${(100*stats.p1/N).toFixed(1)}%; P2 wins: ${(100*stats.p2/N).toFixed(1)}%; draws/capped: ${stats.draw}; average game length: ${(stats.turns/N).toFixed(1)} turns`);console.log('Highest played-card win rate:',ranked.slice(0,5).map(x=>`${x.id} ${(100*x.rate).toFixed(1)}% (${x.plays})`).join(', '));console.log('Lowest played-card win rate:',ranked.slice(-5).reverse().map(x=>`${x.id} ${(100*x.rate).toFixed(1)}% (${x.plays})`).join(', '));
