'use strict';
// Deterministic incremental-capacity extraction and standardized ridge regression.
const Workbench=(()=>{
const features={peak_height:['峰高','Ah/V','窗口内最大 IC。若最大值在边界，仅表示边界最大值。'],peak_voltage:['峰位','V','窗口最大 IC 对应电压。边界最大值不能确认独立峰。'],area:['窗口面积','Ah'],
 centroid:['IC 面积重心','V','以各电压段的充电容量为权重，计算窗口内的平均电压。'],
 iqr_voltage:['中间 50% 面积电压跨度','V','累计面积从 25% 升至 75% 时的电压差。'],
 high_share:['高压半窗面积占比','%','电压窗口中点以上的充电容量占整个窗口容量的百分比。']};
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const sq=x=>x*x;
// Boundaries use only consecutive charge-side measurements, in s, V and A.
function median(a){const s=a.slice().sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;}
function ccBoundary(points,best){
 const original=best.at(-1),start=points.indexOf(best[0]),end=start+best.length;
 const measured=median(best.map(p=>p[2])),cadence=median(best.slice(1).map((p,i)=>p[0]-best[i][0]));
 const finish=(cut,confirmed,reason)=>({segment:best.slice(0,cut),audit:{cc_cv:confirmed?'已确认':'未确认',cc_end_v:best[cut-1][1],cc_end_s:best[cut-1][0],cc_end_a:best[cut-1][2],cc_original_end_v:original[1],cc_removed:best.length-cut,cc_reason:reason}});
 // Inspect the immediate continuation even when the current has left the CC band.
 let stop=end;
 while(stop<points.length&&stop<end+20){
  const p=points[stop],dt=p[0]-points[stop-1][0];
  if(!p.every(Number.isFinite)||p[2]<=0||dt<=0||dt>4*cadence)break;
  stop++;
 }
 let latestGap=start;
 for(let j=start+1;j<stop;j++){
  if(points[j][0]-points[j-1][0]>4*cadence)latestGap=j;
  const k=j-8;
  if(k<latestGap+8||k>end)continue;
  const w=points.slice(k,j+1),amps=w.map(p=>p[2]),volts=w.map(p=>p[1]);
  const first=median(amps.slice(0,3)),last=median(amps.slice(-3)),v0=median(volts.slice(0,3)),v1=median(volts.slice(-3));
  const middle=median(amps.slice(3,6));
  if(first-middle<.004*measured||middle-last<.004*measured||first-last<.02*measured||last>.955*measured||amps.filter(a=>a<.99*measured).length<7)continue;
  const sorted=volts.slice().sort((a,b)=>a-b);
  if(sorted[7]-sorted[1]>.012||Math.abs(v1-v0)>.008||v0-points[latestGap][1]<.004)continue;
  // Reject a transient dip that immediately returns to CC or resumes a voltage ramp.
  const next=points.slice(j+1,Math.min(stop,j+9));
  if(next.some(p=>p[2]>=.99*measured||Math.abs(p[1]-v1)>.015))continue;
  let cut=Math.min(k,end);
  const plateau=median(volts);
  while(cut>latestGap+8){
   const p=points[cut-1];
   if(p[2]>=.985*measured&&Math.abs(p[1]-plateau)>.002)break;
   cut--;
  }
  return finish(cut-start,true,'连续 9 点电压趋平且电流持续下降；按测得平台与降流回溯估计过渡起点');
 }
 return finish(best.length,false,'未同时观测到持续降流与电压平台；沿用原恒流段');
}
function incremental(points,window,ccA){
 const pos=points.filter(p=>p.every(Number.isFinite)&&p[2]>0).map(p=>p[2]).sort((a,b)=>a-b);
 need(pos.length>=8,'充电有效点少于 8');
 const f=(pos.length-1)*.9, cur=ccA??(pos[Math.floor(f)]+(pos[Math.ceil(f)]-pos[Math.floor(f)])*(f%1));
 let run=[],best=[];
 for(const p of points){const valid=p.every(Number.isFinite)&&p[2]>0&&Math.abs(p[2]-cur)<=.06*cur;
 if(!valid||(run.length&&p[0]<=run.at(-1)[0])){if(run.length>best.length)best=run;run=[];}if(valid)run.push(p);}
 if(run.length>best.length)best=run;need(best.length>=8,'恒流段无法可靠识别：电流容差内连续采样少于 8 点');
 const boundary=ccBoundary(points,best);best=boundary.segment;
 const v=[],q=[];let total=0;best.forEach(([t,u,i],k)=>{if(k)total+=(t-best[k-1][0])*(i+best[k-1][2])/7200;if(!v.length||u>v.at(-1)){v.push(u);q.push(total)}});
 const span=v.at(-1)-v[0];if(v.length<8||span<.02)return {...boundary.audit,reason:'电压覆盖或上升采样点不足'};
 const bins=Math.min(300,Math.max(3,Math.floor(span/.01))),h=span/bins;
 let j=1;const edges=[],z=[],x=[],y=[];
 for(let k=0;k<=bins;k++){const u=k===bins?v.at(-1):v[0]+k*h;while(j<v.length-1&&v[j]<u)j++;
 edges.push(u);z.push(q[j-1]+(u-v[j-1])/(v[j]-v[j-1])*(q[j]-q[j-1]));if(k){x.push((u+edges[k-1])/2);y.push((z[k]-z[k-1])/(u-edges[k-1]));}}
 const [lo,hi]=window||[v[0],v.at(-1)];let peak=-1,area=0,count=0;
 if(lo<v[0]||hi>v.at(-1))return {...boundary.audit,x,y,reason:'固定窗口覆盖不足'};
 let moment=0,highArea=0;
 const midpoint=(lo+hi)/2,parts=[];
 x.forEach((u,k)=>{
  const left=Math.max(edges[k],lo),right=Math.min(edges[k+1],hi);
  if(right>left){
   const mass=(right-left)*y[k];
   area+=mass;
   moment+=mass*(left+right)/2;
   highArea+=Math.max(0,right-Math.max(midpoint,left))*y[k];
   if(mass>0)parts.push({left,right,mass});
  }
  if(u>=lo&&u<=hi){count++;if(peak<0||y[k]>y[peak])peak=k;}
 });
 if(count<2)return {...boundary.audit,x,y,reason:'窗口内不足两个 IC 分箱'};
 const result={...boundary.audit,x,y,area,peak_height:y[peak],peak_voltage:x[peak],peakNote:(peak===x.findIndex(u=>u>=lo)||peak===x.findLastIndex(u=>u<=hi))?'最大值在分析边界，峰高和峰位仅作窗口最大值，未确认独立峰':(y[peak]>y[peak-1]&&y[peak]>y[peak+1]?'窗口内局部峰，两侧分箱均较低':'窗口最大值未形成严格局部峰'),reason:''};
 if(area>0&&Number.isFinite(area)){
  // IC is constant within each bin. Interpolate percentiles within the clipped bin.
  const voltageAt=fraction=>{
   const target=area*fraction;let before=0;
   for(const {left,right,mass} of parts){
    if(before+mass>=target)return left+(right-left)*(target-before)/mass;
    before+=mass;
   }
   return parts.at(-1).right;
  };
  result.centroid=moment/area;
  result.iqr_voltage=voltageAt(.75)-voltageAt(.25);
  result.high_share=100*highArea/area;
 }
 return result;
}
function cycleLabel(g,reference){
 const direct=g.soh!=null;
 const value=direct?g.soh:g.cap;
 const source=direct?'直接 SOH':'实测放电容量';
 const audit={capacity_raw:g.capacityRaw??g.cap??null,capacity_unit:g.capacityUnit??(g.cap!=null?'Ah':null),soh_raw:g.sohRaw??g.soh??null,soh_unit:g.sohUnit??(direct?'%':null)};
 if(value==null)return {...audit,soh:null,label_status:'缺失',label_reason:'缺少 SOH 和实测放电容量'};
 if(!(value>0))return {...audit,soh:null,label_status:'异常',label_reason:source+(value===0?'为零':'为负')+(direct||!g.dischargeNote?'':'；'+g.dischargeNote)};
 if(!direct&&reference==null)return {...audit,soh:null,label_status:'缺少参考容量',label_reason:'实测放电容量为正，尚未提供参考容量'};
 return {...audit,soh:direct?value:100*value/reference,label_status:'有效',label_reason:''};
}
function extract(tables,cfg){
 need(cfg.reference==null||(Number.isFinite(cfg.reference)&&cfg.reference>0),'参考容量须为正数');
 need(!cfg.window||(cfg.window.every(Number.isFinite)&&cfg.window[1]>cfg.window[0]),'窗口上限须大于下限');
 need(cfg.ccA==null||(Number.isFinite(cfg.ccA)&&cfg.ccA>0),'充电恒流值须为正数');
 const rows=[],curves=[],used=new Set();
 tables.forEach(({columns,data,nasa},index)=>{
 const batches=new Map();
 if(nasa){for(const {battery:b,cycle:c,t,v,i,cap,dischargeNote} of nasa){batches.set(JSON.stringify([b,c]),{b,c,cap,dischargeNote,soh:null,points:Array.from(t,(time,j)=>[time,v[j],i[j]])});}}
 else{
 const m=cfg.mappings[index];for(const k of ['battery','cycle','time','voltage','current'])need(columns.includes(m[k]),'请完成必填列映射');
 const col=Object.fromEntries(Object.keys(m).map(k=>[k,columns.indexOf(m[k])]));
 need(!/capacity|duration|容量|时长/i.test(m.time)&&(!m.phase||!/capacity|duration|容量|时长/i.test(m.phase)),'时间须映射逐点采样时间，阶段须映射工步，容量和持续时长属于汇总字段');
 let chargeFound=false;
 for(const row of data){
 const str=k=>(row[col[k]]??'').trim(),num=k=>{if(!str(k))return NaN;const v=Number(str(k));need(Number.isFinite(v),'数值列含无效数据：'+m[k]);return v;};
 const b=str('battery'),c=num('cycle');need(b&&Number.isSafeInteger(c),'电池编号与整数循环序号不能为空');
 const key=JSON.stringify([b,c]);if(!batches.has(key))batches.set(key,{b,c,points:[],cap:null,soh:null});const g=batches.get(key);
 const matched=!m.phase||str('phase')===m.charge;chargeFound||=matched;
 g.points.push([num('time')*({s:1,min:60,ms:.001}[m.tu]),num('voltage')*(m.vu==='mV'?.001:1),matched?num('current')*(m.iu==='mA'?.001:1)*(m.direction==='negative'?-1:1):0]);
 for(const [src,key,factor] of [['capacity','cap',m.cu==='mAh'?.001:1],['soh','soh',m.su==='0–1'?100:1]]){if(m[src]&&str(src)){let val=num(src)*factor;need(g[key]==null||g[key]===val,'同一循环的标签或容量冲突');g[key]=val;g[src+"Raw"]=num(src);g[src+"Unit"]=src==="capacity"?m.cu:m.su;}}
 }
 need([...batches.values()].some(g=>g.points.length>1),'每圈仅一行，是循环汇总表。计算 IC 需要逐点时间、电压和电流；容量或恒流时长不能代替采样。');
 need(chargeFound,'未找到指定充电阶段值');}
 for(const [key,g] of batches){need(!used.has(key),'跨文件出现重复的电池/循环');used.add(key);let r;try{r=incremental(g.points,cfg.window,cfg.ccA)}catch(e){r={reason:e.message}}
 curves.push({x:r.x||[],y:r.y||[]});rows.push({battery:g.b,cycle:g.c,...cycleLabel(g,cfg.reference),cc_cv:r.cc_cv||'无可用段',cc_end_v:r.cc_end_v??null,cc_end_a:r.cc_end_a??null,cc_end_s:r.cc_end_s??null,cc_original_end_v:r.cc_original_end_v??null,cc_removed:r.cc_removed??null,cc_reason:r.cc_reason||r.reason,reason:r.reason,peakNote:r.peakNote||'',...Object.fromEntries(Object.keys(features).map(k=>[k,Number.isFinite(r[k])?r[k]:null]))});}
 });return {rows,curves,features};
}
function solve(A,b){const n=b.length;for(let j=0;j<n;j++){let p=j;for(let k=j+1;k<n;k++)if(Math.abs(A[k][j])>Math.abs(A[p][j]))p=k;[A[p],A[j]]=[A[j],A[p]];[b[p],b[j]]=[b[j],b[p]];const den=A[j][j];need(den>0||den<0,'系数矩阵奇异');for(let i=j+1;i<n;i++){let f=A[i][j]/den;for(let k=j;k<n;k++)A[i][k]-=f*A[j][k];b[i]-=f*b[j];}}
 for(let i=n-1;i>=0;i--){for(let k=i+1;k<n;k++)b[i]-=A[i][k]*b[k];b[i]/=A[i][i];}return b;}
function score(p){return {scored:p.length,RMSE:Math.sqrt(mean(p.map(r=>sq(r.prediction-r.soh)))),MAE:mean(p.map(r=>Math.abs(r.prediction-r.soh)))};}
function ridgeFold(tr,te,cols,fold){
 const mu=cols.map(c=>mean(tr.map(r=>r[c]))),sd=cols.map((c,k)=>Math.sqrt(mean(tr.map(r=>sq(r[c]-mu[k]))))||1);
 const z=r=>cols.map((c,k)=>(r[c]-mu[k])/sd[k]),ys=mean(tr.map(r=>r.soh));
 const X=tr.map(z),A=cols.map((_,i)=>cols.map((_,j)=>(i===j?1:0)+X.reduce((s,x)=>s+x[i]*x[j],0)));
 const rhs=cols.map((_,i)=>X.reduce((s,x,k)=>s+x[i]*(tr[k].soh-ys),0));
 const weights=solve(A,rhs.slice());
 const yp=te.map(r=>({battery:r.battery,cycle:r.cycle,soh:r.soh,prediction:z(r).reduce((s,x,i)=>s+x*weights[i],ys),fold,model:'Ridge'}));
 const stats=[];
 cols.forEach((feature,i)=>{const den=Math.sqrt(X.reduce((s,x)=>s+sq(x[i]),0)*tr.reduce((s,r)=>s+sq(r.soh-ys),0));stats.push({fold,feature,n:tr.length,pearson:den?rhs[i]/den:null});});
 return {yp,stats};
}
function train(rows,cols,allowed=features){
 need(cols.length&&cols.every(c=>Object.hasOwn(allowed,c)),'请选择输入特征');
 const good=rows.filter(r=>Number.isFinite(r.soh)&&cols.every(c=>Number.isFinite(r[c]))),groups=[...new Set(good.map(r=>r.battery))].sort();
 need(groups.length>=4,'正式训练至少需要 4 块可评分电池');
 const predictions=[],metrics=[],stats=[];
 for(const fold of groups){const tr=good.filter(r=>r.battery!==fold),te=good.filter(r=>r.battery===fold).sort((a,b)=>a.cycle-b.cycle);need(tr.length>=5,'每折至少需要 5 个训练圈');
 const fit=ridgeFold(tr,te,cols,fold);
 predictions.push(...fit.yp);metrics.push({fold,model:'Ridge',train:tr.length,...score(fit.yp)});stats.push(...fit.stats);
 }return {predictions,metrics,stats,overall:[{model:'Ridge',...score(predictions)}]};
}
function coverage(rows){
 const groups=new Map();
 for(const {battery,reason} of rows){if(!groups.has(battery))groups.set(battery,{battery,total:0,kept:0,reasons:{}});const g=groups.get(battery);g.total++;if(!reason)g.kept++;else g.reasons[reason]=(g.reasons[reason]||0)+1;}
 return [...groups.values()];
}
function compare(rows,extra=null){
 const base=extra?['peak_height','area']:['area'],extended=extra?[...base,extra]:['area','peak_height'];
 need(!extra||(Object.hasOwn(features,extra)&&!base.includes(extra)),'请选择基线以外的一项');
 const common=rows.filter(r=>Number.isFinite(r.soh)&&extended.every(k=>Number.isFinite(r[k])));
 const first=train(common,base),second=train(common,extended);
 const metrics=first.metrics.map((r,i)=>{const b=second.metrics[i];return {fold:r.fold,train:r.train,scored:r.scored,area_rmse:r.RMSE,both_rmse:b.RMSE,delta_rmse:b.RMSE-r.RMSE,area_mae:r.MAE,both_mae:b.MAE,delta_mae:b.MAE-r.MAE};});
 const predictions=first.predictions.map((r,i)=>({battery:r.battery,cycle:r.cycle,soh:r.soh,area:r.prediction,both:second.predictions[i].prediction}));
 if(extra){
  for(const r of metrics){for(const measure of ['rmse','mae']){r['baseline_'+measure]=r['area_'+measure];r['augmented_'+measure]=r['both_'+measure];delete r['area_'+measure];delete r['both_'+measure];}}
  for(const r of predictions){r.baseline=r.area;r.augmented=r.both;delete r.area;delete r.both;}
 }
 return {metrics,predictions,inputs:[base,extended]};
}
return {ridgeFold,features,extract,train,need,coverage,compare,score};
})();if(typeof module!=='undefined')module.exports=Workbench;
