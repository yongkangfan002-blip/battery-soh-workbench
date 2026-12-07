'use strict';
// Sampled from viridis at evenly spaced positions. Use the numeric cycle ID,
// so a gap between cycles occupies its original share of the colour scale.
const IcOverlay=(()=>{
 const palette=['#440154','#482878','#3e4989','#31688e','#26828e','#1f9e89','#35b779','#6ece58','#b5de2b','#fde725'];
 function color(t){
  const x=t*(palette.length-1),i=Math.min(Math.floor(x),palette.length-2);
  const rgb=palette.slice(i,i+2).map(hex=>[1,3,5].map(at=>parseInt(hex.slice(at,at+2),16)));
  return 'rgb('+rgb[0].map((v,k)=>Math.round(v+(rgb[1][k]-v)*(x-i))).join(',')+')';
 }
 function draw(rows,curves,battery,small){
  const lines=[],missing=new Map(),partial=new Map();
  let total=0,xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
  rows.forEach((r,i)=>{
   if(r.battery!==battery)return;
   total++;
   const {x,y}=curves[i];
   if(!x.length){const why=r.reason||'没有可用恒流 IC';missing.set(why,(missing.get(why)||0)+1);return;}
   if(r.reason)partial.set(r.reason,(partial.get(r.reason)||0)+1);
   lines.push({cycle:r.cycle,x,y});
   xmin=Math.min(xmin,x[0]);xmax=Math.max(xmax,x.at(-1));for(const v of y){ymin=Math.min(ymin,v);ymax=Math.max(ymax,v);}
  });
  const reason=['已画 '+lines.length+' / '+total+' 圈'];
  for(const [s,n] of partial)reason.push(s+' '+n+' 圈（已画实际片段）');
  for(const [s,n] of missing)reason.push('未绘 '+n+' 圈：'+s);
  if(!lines.length)return {svg:'<p>当前电池没有可绘制的恒流 IC 曲线。</p>',reason:reason.join(' · ')};
  lines.sort((a,b)=>a.cycle-b.cycle);
  const first=lines[0].cycle,last=lines.at(-1).cycle,t=c=>last===first?.5:(c-first)/(last-first);
  const w=small?400:780,h=small?296:352,left=small?61:77,right=w-(small?73:103),top=32,bottom=h-48,bar=right+(small?13:28);
  const pad=(ymax-ymin)*.025||Math.max(.001,Math.abs(ymin)*.025);ymin-=pad;ymax+=pad;
  const X=v=>left+(right-left)*(v-xmin)/(xmax-xmin||1),Y=v=>bottom-(bottom-top)*(v-ymin)/(ymax-ymin);
  const text=(x,y,s,anchor='middle')=>'<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'">'+s+'</text>';
  const axis=(x,y,x2,y2)=>'<path d="M'+x+' '+y+'L'+x2+' '+y2+'" stroke="#e1e5e9"/>';
  let svg='<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="按原循环号着色的恒流充电 IC 叠加图" viewBox="0 0 '+w+' '+h+'" font-size="'+(small?12:14)+'" fill="#263e50"><rect width="100%" height="100%" fill="white"/>';
  for(let i=0;i<=4;i++){
   const f=i/4,u=xmin+(xmax-xmin)*f,v=ymin+(ymax-ymin)*f;
   svg+=axis(X(u),top,X(u),bottom)+axis(left,Y(v),right,Y(v))+text(X(u),bottom+19,Number(u.toPrecision(4)))+text(left-6,Y(v)+4,Number(v.toPrecision(4)),'end');
  }
  for(const {cycle,x,y} of lines){
   const points=x.map((v,i)=>X(v).toFixed(2)+','+Y(y[i]).toFixed(2)).join(' ');
   svg+='<polyline data-cycle="'+cycle+'" points="'+points+'" stroke="'+color(t(cycle))+'" stroke-width="1" fill="none"><title>循环 '+cycle+'</title></polyline>';
  }
  svg+=text((left+right)/2,h-4,'电压 (V)')+'<text transform="translate(15 '+((top+bottom)/2)+') rotate(-90)" text-anchor="middle">dQ/dV (Ah/V)</text>';
  svg+='<defs><linearGradient id="ic-scale" x1="0" x2="0" y1="1" y2="0">'+palette.map((c,i)=>'<stop offset="'+i/(palette.length-1)+'" stop-color="'+c+'"/>').join('')+'</linearGradient></defs>';
  svg+=text(bar+4,top-12,'循环号')+'<rect x="'+bar+'" y="'+top+'" width="10" height="'+(bottom-top)+'" fill="'+(first===last?color(.5):'url(#ic-scale)')+'"/>';
  let previous=-Infinity;
  for(const {cycle} of lines){const f=t(cycle);if(cycle!==first&&cycle!==last&&(f-previous<.21||1-f<.21))continue;
   svg+=text(bar+14,bottom-f*(bottom-top)+4,cycle,'start');previous=f;
  }
  reason.push('早期 '+first+' 圈 → 晚期 '+last+' 圈');
  return {svg:svg+'</svg>',reason:reason.join(' · ')};
 }
 return {draw};
})();
