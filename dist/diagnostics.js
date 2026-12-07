'use strict';
const Diagnostics=(()=>{
 function analyze(predictions){
  const points=[],segments=[];
  for(const fold of new Set(predictions.map(r=>r.fold))){
   const held=predictions.filter(r=>r.fold===fold);
   for(const model of new Set(held.map(r=>r.model))){
    const rows=held.filter(r=>r.model===model).sort((a,b)=>a.cycle-b.cycle);
    const groups=[[],[],[]];
    rows.forEach((r,i)=>{const stage=rows.length===1?1:(rows.length===2?2*i:Math.floor(3*i/rows.length));const point={...r,residual:r.prediction-r.soh,stage:['早','中','晚'][stage]};groups[stage].push(point);points.push(point);});
    groups.forEach((g,j)=>{const bias=g.length?g.reduce((s,r)=>s+r.residual,0)/g.length:null;segments.push({fold,model,stage:['早','中','晚'][j],first:g[0]?.cycle??null,last:g.at(-1)?.cycle??null,n:g.length,bias});});
   }
  }return {points,segments};
 }
 function chart(rows,residual){
  const lines=residual?[['残差','#087f83',r=>r.residual]]:[['实测','#18334b',r=>r.soh],['预测','#087f83',r=>r.prediction]];
  if(!rows.length)return '';
  const x0=rows[0].cycle,x1=rows.at(-1).cycle,ys=lines.flatMap(l=>rows.map(l[2]));if(residual)ys.push(0);
  const ymin=ys.reduce((a,b)=>Math.min(a,b),Infinity),ymax=ys.reduce((a,b)=>Math.max(a,b),-Infinity),pad=Math.max((ymax-ymin)*.08,.1),low=ymin-pad,high=ymax+pad;
  const x=v=>x1===x0?360:65+(v-x0)/(x1-x0)*600,y=v=>205-155*(v-low)/(high-low);
  let s='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 260" role="img" aria-label="'+(residual?'有符号残差':'实测和预测')+'"><rect width="720" height="260" fill="white"/><g font-family="sans-serif" font-size="13">';
  for(let j=0;j<5;j++){let v=low+(high-low)*j/4;s+='<path d="M65 '+y(v)+'H665" stroke="#d6dfe5"/><text x="60" text-anchor="end" y="'+(y(v)+4)+'">'+v.toFixed(2)+'</text>';}
  const ticks=[...new Set(Array.from({length:5},(_,j)=>Math.round(x0+(x1-x0)*j/4)))];for(const v of ticks)s+='<text x="'+x(v)+'" y="225" text-anchor="middle">'+v+'</text>';
  if(residual)s+='<path d="M65 '+y(0)+'H665" stroke="#435766" stroke-dasharray="6 4"/><text x="670" y="'+y(0)+'">0</text>';
  lines.forEach(([name,color,get],j)=>{let path='';rows.forEach((r,i)=>{const u=x(r.cycle),v=y(get(r));path+=(i&&rows[i-1].cycle+1===r.cycle?'L':'M')+u+' '+v;s+='<circle cx="'+u+'" cy="'+v+'" r="1.9" fill="'+color+'"/>';});s+='<path fill="none" stroke="'+color+'" stroke-width="1.8" d="'+path+'"/><text x="'+(80+75*j)+'" y="23" fill="'+color+'">'+name+'</text>';});
  return s+'<text x="345" y="251">循环</text><text x="490" y="23">'+(residual?'残差（SOH 百分点）':'SOH（%）')+'</text></g></svg>';
 }
 return {analyze,chart};
})();if(typeof module!=='undefined')module.exports=Diagnostics;
