'use strict';
const MultiModel=(()=>{
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const deep='CNN-BiLSTM';
function inputRows(rows,cols,history,labelsRequired=true){
 const names=history===1?cols:Array.from({length:history},(_,i)=>cols.map(k=>k+'[t'+(i===history-1?'':i-history+1)+']')).flat();
 const result=[];
 for(const battery of [...new Set(rows.map(r=>r.battery))].sort()){
  const g=rows.filter(r=>r.battery===battery).sort((a,b)=>a.cycle-b.cycle);
  for(let i=history-1;i<g.length;i++){
   const end=g[i],seq=g.slice(i-history+1,i+1);
   if((labelsRequired&&!Number.isFinite(end.soh))||seq.some((r,j)=>r.cycle!==end.cycle-history+1+j||cols.some(k=>!Number.isFinite(r[k]))))continue;
   const v=seq.flatMap(r=>cols.map(k=>r[k]));
   result.push({battery,cycle:end.cycle,soh:end.soh,...Object.fromEntries(names.map((k,j)=>[k,v[j]]))});
  }
 }
 return {names,rows:result};
}
async function neural(tf,X,y,T,width){
 await tf.setBackend('cpu');await tf.ready();
 const init=seed=>tf.initializers.glorotUniform({seed});
 const model=tf.sequential();model.add(tf.layers.conv1d({inputShape:[5,width],filters:6,kernelSize:2,activation:'relu',kernelInitializer:init(42)}));
 model.add(tf.layers.bidirectional({layer:tf.layers.lstm({units:4,kernelInitializer:init(43),recurrentInitializer:init(44)}),mergeMode:'concat'}));
 model.add(tf.layers.dense({units:1,kernelInitializer:init(45)}));
 const optimizer=tf.train.adam(.01);model.compile({optimizer,loss:'meanSquaredError'});
 const mu=mean(y),sd=Math.sqrt(mean(y.map(v=>(v-mu)**2)))||1;
 const x=tf.tensor3d(X.flat(),[X.length,5,width]),test=tf.tensor3d(T.flat(),[T.length,5,width]),target=tf.tensor2d(y.map(v=>(v-mu)/sd),[y.length,1]);
 try{await model.fit(x,target,{epochs:8,batchSize:32,shuffle:false,verbose:0});const p=model.predict(test);try{return Array.from(await p.data(),v=>v*sd+mu)}finally{p.dispose()}}
 finally{x.dispose();target.dispose();test.dispose();model.dispose();optimizer.dispose();}
}
async function run(W,rows,cols,models,libs,report=()=>{},assist=false,target=null){
 W.need(models.length&&models.every(m=>['Ridge','随机森林','SVR',deep,'LightGBM','Transformer'].includes(m)),'请选择支持的模型');
 const k=assist===true?1:Number(assist)||0;
 if(typeof assist==='number'&&assist>0){W.need(Number.isInteger(k)&&k<=Object.keys(W.features).length,'K 超出范围');cols=Object.keys(W.features);}
 const history=(models.includes(deep)||models.includes('Transformer'))?5:1,{names:allNames,rows:data}=inputRows(rows,cols,history);
 const groups=[...new Set(data.map(r=>r.battery))];
 W.need(groups.length>=4,'正式训练至少需要 4 块可评分电池，当前 '+groups.length+' 块。请核对训练标签、窗口和连续历史。');
 const stats=[],foldFeatures={},foldParameters={};
 const predictions=[],metrics=[],overall=[];
 const rf={seed:42,nEstimators:50,maxFeatures:Math.max(1,Math.floor(Math.sqrt(assist?history:allNames.length))),replacement:false,useSampleBagging:true,noOOB:true,treeOptions:{maxDepth:8,minNumSamples:3}};
 const svr={kernel:'RBF',epsilon:.1,cost:10,gamma:1/(assist?history:allNames.length)};
 const parameters={Transformer:libs.transformer?.params,LightGBM:libs.lightParams,Ridge:{alpha:1},'随机森林':rf,SVR:svr,[deep]:{history:5,conv_filters:6,kernel_size:2,bidirectional_units:4,merge:'concat',optimizer:'Adam',learning_rate:.01,epochs:8,batch_size:32,shuffle:false,seeds:[42,43,44,45],target_scaling:'training z-score',backend:'cpu'}};
 let targetData,targetID,audit,standardization;
 if(target){
  const ids=[...new Set(target.map(r=>r.battery))];W.need(ids.length===1,'待测文件必须恰好含一块电池');targetID=ids[0];
  W.need(!rows.some(r=>r.battery===targetID),'待测电池编号已出现在训练数据，请选择独立电池');
  targetData=inputRows(target,cols,history,false).rows;
  const valid=new Set(targetData.map(r=>r.cycle));audit=target.map(r=>({battery:r.battery,cycle:r.cycle,reason:valid.has(r.cycle)?'':r.reason||'连续历史不足或历史特征缺失'}));
 }
 for(const fold of target?[targetID]:groups){
  const tr=target?data:data.filter(r=>r.battery!==fold),te=target?targetData:data.filter(r=>r.battery===fold);
  W.need(tr.length>=5,'每折至少需要 5 个训练圈');
  const endNames=history===1?cols:cols.map(k=>k+'[t]');
  const rank=W.ridgeFold(tr,[],endNames,fold).stats.map((r,j)=>({...r,feature:cols[j]}));
  for(const [j,r] of rank.entries()){
   const key=endNames[j];r.reason=tr.every(x=>x[key]===tr[0][key])?'训练特征为常数':tr.every(x=>x.soh===tr[0].soh)?'训练 SOH 为常数':!Number.isFinite(r.pearson)?'无法计算':'';
   if(r.reason)r.pearson=null;
  }
  const usable=rank.filter(r=>Number.isFinite(r.pearson)).sort((a,b)=>Math.abs(b.pearson)-Math.abs(a.pearson));
  W.need(!assist||usable.length,'该训练折没有可计算相关性的特征：'+fold);
  const chosen=assist?usable.slice(0,k).map(r=>r.feature):cols;
  const names=allNames.filter((_,j)=>chosen.includes(cols[j%cols.length]));
  if(typeof assist==='number'&&assist>0){rf.maxFeatures=Math.max(1,Math.floor(Math.sqrt(names.length)));svr.gamma=1/names.length;
   foldParameters[fold]=Object.fromEntries(models.map(m=>[m,structuredClone(parameters[m])]));}
  foldFeatures[fold]=chosen;
  const ridge=W.ridgeFold(tr,te,names,fold);
  stats.push(...(assist?[...usable,...rank.filter(r=>r.pearson==null)].map(r=>({...r,rank:usable.includes(r)?usable.indexOf(r)+1:null,selected:chosen.includes(r.feature)})):ridge.stats));
  const means=names.map(k=>mean(tr.map(r=>r[k]))),sds=names.map((k,j)=>Math.sqrt(mean(tr.map(r=>(r[k]-means[j])**2)))||1);
  if(target)standardization={columns:names,mean:means,scale:sds};
  const z=r=>names.map((k,j)=>(r[k]-means[j])/sds[j]),X=tr.map(z),T=te.map(z),y=tr.map(r=>r.soh);
  for(const model of models){report(fold+' · '+model);let pred;
   if(!te.length)continue;
   if(model==='Ridge')pred=ridge.yp.map(r=>r.prediction);
   if(model==='随机森林'){const forest=new libs.RF(rf);forest.train(X,y);pred=forest.predict(T);}
   if(model==='SVR'){const S=libs.SVM,svm=new S({...svr,type:S.SVM_TYPES.EPSILON_SVR,kernel:S.KERNEL_TYPES.RBF,quiet:true});try{svm.train(X,y);pred=svm.predict(T);}finally{svm.free();}}
   if(model==='LightGBM')pred=libs.light(X,y,T);
   if(model==='Transformer')pred=await libs.transformer.fit(libs.tf,X,y,T,chosen.length);
   if(model===deep)pred=await neural(libs.tf,X,y,T,chosen.length);
   W.need(pred.length===te.length&&pred.every(Number.isFinite),model+' 产生无效预测');
   if(target){predictions.push(...te.map((r,i)=>({battery:targetID,cycle:r.cycle,model,prediction:pred[i]})));continue;}
   const p=te.map((r,i)=>({battery:fold,cycle:r.cycle,soh:r.soh,prediction:pred[i],fold,model}));predictions.push(...p);
   metrics.push({fold,model,train:tr.length,...W.score(p)});
  }
 }
 if(target){const trainingIDs=new Set(data.map(r=>JSON.stringify([r.battery,r.cycle])));return {predictions,audit,ranking:stats,standardization,training:data.map(r=>({battery:r.battery,cycle:r.cycle})),trainingBatteries:groups,features:foldFeatures[targetID],candidates:cols,history,models,parameters:Object.fromEntries(models.map(m=>[m,parameters[m]])),target:targetID,trainingExcluded:rows.filter(r=>!trainingIDs.has(JSON.stringify([r.battery,r.cycle]))).map(r=>({battery:r.battery,cycle:r.cycle,reason:!Number.isFinite(r.soh)?(r.label_reason||'训练标签缺失'):r.reason||'特征或连续历史不足'}))};}
 models.forEach(model=>overall.push({model,...W.score(predictions.filter(r=>r.model===model))}));
 return {predictions,metrics,overall,stats,foldFeatures,foldParameters,history,parameters:Object.fromEntries(models.map(k=>[k,parameters[k]]))};
}
return {run,inputRows};
})();if(typeof module!=='undefined')module.exports=MultiModel;
