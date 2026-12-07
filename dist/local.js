'use strict';
const localApi=(()=>{
let tables=[],files=[],derived=null,config=null,trained=null,signature='';
const need=Workbench.need, bytes=fflate.strToU8;
const mapping={battery:'specimen',cycle:'run_no',time:'minutes',tu:'min',voltage:'potential_mV',vu:'mV',current:'sensor_mA',iu:'mA',direction:'negative',phase:'operation',charge:'充入',capacity:'delivered_mAh',cu:'mAh',soh:'',su:'%'};
let targetTable=null,targetInfo=null;
async function add(name,buffer,target=false){
 need(/\.(csv|mat)$/i.test(name)&&buffer.byteLength<=32*1024**2,'请选择 32 MiB 以内的 CSV 或 MAT');
 need(target||files.length<12&&files.reduce((s,f)=>s+f.size,0)+buffer.byteLength<=96*1024**2,'每批最多 12 文件、96 MiB');
 need(target||!files.some(f=>f.name===name),'重复文件名');
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');
 let columns,data;
 if(/\.mat$/i.test(name)){
  const worker=new Worker('./mat-worker.js');
  const parsed=await new Promise((resolve,reject)=>{worker.onmessage=e=>e.data.error?reject(Error(e.data.error)):resolve(e.data.table);worker.onerror=e=>reject(Error(e.message));worker.postMessage({buffer,chargeOnly:target});}).finally(()=>worker.terminate());
  if(parsed.nasa){const entry={name,kind:'nasa',columns:[],size:buffer.byteLength,sha256};if(target){targetTable=parsed;targetInfo=entry;}else{files.push(entry);tables.push(parsed);}return entry;}
  ({columns,data}=parsed);
 }else{
 const source=new TextDecoder('utf-8',{fatal:true}).decode(buffer);need(!source.includes('\0'),'CSV 含二进制字节');
 const parsed=Papa.parse(source,{delimiter:',',skipEmptyLines:'greedy'});need(!parsed.errors.length,'CSV 解析失败');
 [columns,...data]=parsed.data;}need(columns&&columns.length<=96&&columns.every(Boolean)&&new Set(columns).size===columns.length,'表头须唯一且非空，最多 96 列');
 need(data.length>0&&data.length<=500000&&data.every(r=>r.length===columns.length),'行数或列数不符合规范');

 const samples=Object.fromEntries(columns.map((key,j)=>{const seen=new Set();for(const row of data){if(row[j].trim())seen.add(row[j]);if(seen.size===8)break;}return [key,[...seen]];}));
 const phaseValues=(col,value)=>{const j=columns.indexOf(col);return j>=0&&data.some(r=>r[j].trim()===value);};
 const signMatches=(col,phase,charge,sign)=>{const i=columns.indexOf(col),p=columns.indexOf(phase),s=sign==='negative'?-1:1;if(i<0)return false;let yes=0,no=0;for(const r of data){if(p>=0&&r[p].trim()!==charge)continue;const a=Number(r[i])*s;if(a>0)yes++;if(a<0)no++;}return yes>0&&(p<0||yes>no);};
 const f={name,kind:'table',columns,size:buffer.byteLength,sha256,samples,phaseValues,signMatches};if(target){targetTable={columns,data};targetInfo=f;}else{files.push(f);tables.push({columns,data});}return f;
}
function svg(lines,xlabel,ylabel){const all=lines.flatMap(l=>l.points);if(!all.length)return '<p>此循环无有效曲线</p>';
 const bounds=all.reduce(([a,b,c,d],[x,y])=>[Math.min(a,x),Math.max(b,x),Math.min(c,y),Math.max(d,y)],[Infinity,-Infinity,Infinity,-Infinity]);
 const [a,b,c,d]=bounds;const X=x=>65+590*(x-a)/(b-a||1),Y=y=>212-155*(y-c)/(d-c||1);
 let content='<rect width="720" height="280" fill="white"/>';
 for(let k=0;k<=4;k++){const x=65+147.5*k,y=212-38.75*k;content+='<path stroke="#d7e3dd" d="M65 '+y+'H655"/><text x="59" y="'+(y+4)+'" text-anchor="end">'+(c+(d-c)*k/4).toFixed(2)+'</text><text x="'+x+'" y="235" text-anchor="middle">'+(a+(b-a)*k/4).toFixed(2)+'</text>';}
 lines.forEach(({label,points},j)=>{const color=['#19334c','#007b85','#87501d','#5158a0','#96334b'][j%5];content+='<text x="'+(56+205*(j%3))+'" y="'+(17+15*Math.floor(j/3))+'" fill="'+color+'">'+label+'</text><polyline fill="none" stroke="'+color+'" stroke-width="2.5" stroke-dasharray="'+(['none','7 3','3 3','10 3 2 3','5 2 1 2'][j%5])+'" points="'+points.map(([x,y])=>X(x).toFixed(2)+','+Y(y).toFixed(2)).join(' ')+'"/>';if(points.length===1)content+='<circle r="3" cx="'+X(points[0][0])+'" cy="'+Y(points[0][1])+'" fill="'+color+'"/>';});
 return '<svg role="img" aria-label="'+ylabel+'" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 280" font-size="13" font-family="sans-serif">'+content+'<text x="360" y="263" text-anchor="middle">'+xlabel+'</text><text transform="translate(16 140) rotate(-90)" text-anchor="middle">'+ylabel+'</text></svg>';}
function pchart(p){const names=[...new Set(p.map(r=>r.model))],g=p.filter(r=>r.model===names[0]);return svg([{label:'实测',points:g.map(r=>[r.cycle,r.soh])},...names.map(label=>({label,points:p.filter(r=>r.model===label).map(r=>[r.cycle,r.prediction])}))],'循环','SOH (%)');}
function fit(d,target=null){
 const worker=new Worker('./model-worker.js');
 let loading=d.models.includes('LightGBM'),stage='启动模型 Worker',timer;
 return new Promise((resolve,reject)=>{
  const fail=message=>reject(Error(loading?'LightGBM 启动失败 · '+stage+' · '+message+'。可在本页重试。':message));
  const watch=()=>{clearTimeout(timer);if(loading)timer=setTimeout(()=>fail('连续 90 秒没有加载进展'),90000);};
  worker.onerror=e=>fail(e.message||'Worker 脚本无法运行');
  worker.onmessageerror=()=>fail('无法读取 Worker 消息');
  worker.onmessage=({data})=>{
   if(data.error){if(data.component)stage="组件读取失败";fail(data.error);return;}
   if(data.ready){loading=false;clearTimeout(timer);return;}
   if(data.progress){stage=data.progress;document.getElementById('status').textContent='训练中 · '+stage;watch();return;}
   resolve(data.result);
  };
  watch();worker.postMessage({rows:derived.rows,features:d.features,models:d.models,assist:d.assist,target});
 }).finally(()=>{clearTimeout(timer);worker.terminate();});
}
function reset(){tables=[];files=[];derived=null;config=null;trained=null;signature='';}
return async(a,d,file)=>{
 if(a==='targetFile'){targetTable=null;targetInfo=null;need(file.size<=32*1024**2,'单文件超出 32 MiB');return add(file.name,await file.arrayBuffer(),true);}
 if(a==='infer'){
  need(trained&&targetTable,'请完成训练评估并导入目标文件');
  const mapping={...d.mapping,soh:'',capacity:''};
  const target=Workbench.extract([targetTable],{mappings:[mapping],reference:null,window:config.window,ccA:config.ccA}).rows;
  const output=await fit(d,target);
  return {...output,mode:'独立目标预测',targetFile:{name:targetInfo.name,sha256:targetInfo.sha256,kind:targetInfo.kind,mapping},trainFiles:files.map(({name,sha256})=>({name,sha256})),trainConfig:config,assist:d.assist,preprocessing:'仅从全部有效训练端点计算均值、标准差、相关性和模型参数',seed:42};
 }
 if(a==='reset'){reset();return {};}
 if(a==='upload')return add(file.name,await file.arrayBuffer());
 if(a==='sample'){reset();const resp=await fetch('./custom-five.csv');need(resp.ok,'示例加载失败');await add('custom-five.csv',await resp.arrayBuffer());return {sources:files.slice(),mapping};}
 if(a==='extract'){derived=Workbench.extract(tables,d);config=structuredClone(d);trained=null;return derived;}
 need(derived,'请先提取特征');
 if(a==='curve'){const c=derived.curves[d.index];return {svg:svg([{label:'恒流 IC',points:c.x.map((x,i)=>[x,c.y[i]])}],'电压 (V)','dQ/dV (Ah/V)'),reason:[derived.rows[d.index].reason||derived.rows[d.index].peakNote,derived.rows[d.index].label_reason].filter(Boolean).join("；")};}
 if(a==='train'){need(d.models.length,'请勾选模型');trained=!d.assist&&d.models.length===1&&d.models[0]==='Ridge'?Workbench.train(derived.rows,d.features):await fit(d);trained.comparison=d.extra||d.compare?Workbench.compare(derived.rows,d.extra):null;signature=JSON.stringify([d.features,d.models,d.compare,d.extra,d.assist]);const charts=Object.fromEntries(trained.metrics.map(r=>[r.fold,pchart(trained.predictions.filter(p=>p.fold===r.fold))]));return {...trained,charts};}
 if(a==='export'){need(d.features.length,'请选择特征');need(!d.trained||(trained&&signature===JSON.stringify([d.features,d.models,d.compare,d.extra,d.assist])),'请重新训练');
 const zip={},csv=(name,rows,fields)=>{zip[name]=bytes(Papa.unparse({fields,data:rows.map(r=>fields.map(k=>r[k]??''))},{newline:'\n',escapeFormulae:true}));};
 csv('features.csv',derived.rows,['battery','cycle','soh','label_status','label_reason','capacity_raw','capacity_unit','soh_raw','soh_unit',...d.features,'reason','peakNote','cc_cv','cc_end_v','cc_end_s','cc_end_a','cc_original_end_v','cc_removed','cc_reason']);
 const manifest={...config,ccRule:{mode:config.ccA==null?'positive-current-p90':'confirmed-setpoint',toleranceFraction:.06,minPoints:8,transitionRule:'persistent-taper-voltage-plateau-v1',evidenceSamples:9,centralSpanV:.012,maxMedianShiftV:.008},selectionMode:typeof d.assist==='number'&&d.assist>0?'all-six-top-k':d.assist?'candidate-top-one':'manual',featureDefinitions:Object.fromEntries(d.features.map(k=>[k,Workbench.features[k]])),assist:d.assist,foldParameters:d.trained?trained.foldParameters:null,foldFeatures:d.trained?trained.foldFeatures:null,comparison:d.trained&&trained.comparison?{model:'Ridge',alpha:1,extra:d.extra||null,inputs:trained.comparison.inputs,sample_rule:'同一训练、测试完整交集'}:null,experiment:Notes.metadata(),files:files.map(({name,sha256})=>({name,sha256})),features:d.features,models:d.trained?d.models:[],history:d.trained?(trained.history||1):1,parameters:d.trained?(trained.parameters||{Ridge:{alpha:1}}):null,trained:d.trained,split:'LOBO',alpha:1,seed:d.trained&&trained.parameters?42:null,preprocess:'训练折标准化；仅选中列和标签完整的循环',soh:'直接 SOH 优先；否则 100 × 实测放电 Ah / 参考容量 Ah。所用标签来源为零或负值则排除监督训练和评分，保留原始值和充电特征。'};
 zip['config.json']=bytes(JSON.stringify(manifest,null,2));
 csv('coverage.csv',Workbench.coverage(derived.rows).map(g=>({...g,reasons:JSON.stringify(g.reasons)})),['battery','total','kept','reasons']);
 if(d.trained&&trained.comparison){for(const k of ['predictions','metrics'])csv('comparison_'+k+'.csv',trained.comparison[k],Object.keys(trained.comparison[k][0]));}
 if(d.trained){const diag=Diagnostics.analyze(trained.predictions);csv('residuals.csv',diag.points,Object.keys(diag.points[0]));csv('segments.csv',diag.segments,Object.keys(diag.segments[0]));trained.metrics.forEach((m,j)=>{const p=diag.points.filter(r=>r.fold===m.fold&&r.model===m.model);for(const residual of [false,true])zip['plots/'+(residual?'residual':'validation')+'-'+(j+1)+'.svg']=bytes(Diagnostics.chart(p,residual));});
 for(const [key,name] of [['predictions','predictions'],['metrics','metrics'],['stats','train_stats'],['overall','overall']])csv(name+'.csv',trained[key],Object.keys(trained[key][0]));
 [...new Set(trained.metrics.map(r=>r.fold))].forEach((fold,j)=>zip['plots/fold-'+(j+1)+'.svg']=bytes(Diagnostics.chart(diag.points.filter(p=>p.fold===fold&&p.model===d.models[0]),false)));}
 const drawn=new Set();derived.curves.forEach((c,i)=>{const b=derived.rows[i].battery;if(c.x.length&&!drawn.has(b)){drawn.add(b);zip['plots/ic-'+drawn.size+'.svg']=bytes(svg([{label:'恒流 IC',points:c.x.map((x,k)=>[x,c.y[k]])}],'电压 (V)','dQ/dV (Ah/V)'));}});
 const extra=d.trained&&(d.assist||d.models.some(k=>k!=='Ridge'))?['models.js',...(d.models.includes('LightGBM')?["lightgbm.js", "pyodide/joblib-1.4.2-py3-none-any.whl", "pyodide/pyodide.js", "pyodide/pyodide.asm.wasm", "pyodide/pyodide.asm.js", "pyodide/scikit_learn-1.7.0-cp313-cp313-pyodide_2025_0_wasm32.whl", "pyodide/threadpoolctl-3.5.0-py3-none-any.whl", "pyodide/python_stdlib.zip", "pyodide/pyodide.mjs", "pyodide/pyodide-lock.json", "pyodide/scipy-1.14.1-cp313-cp313-pyodide_2025_0_wasm32.whl", "pyodide/libopenblas-0.3.26.zip", "pyodide/numpy-2.2.5-cp313-cp313-pyodide_2025_0_wasm32.whl", "pyodide/lightgbm-4.6.0-py3-none-pyodide_2025_0_wasm32.whl"]:[]),...(d.models.includes('随机森林')?['forest.js','LICENSE-forest.txt']:[]),...(d.models.includes('SVR')?['svm.js','LICENSE-svm.txt']:[]),...(d.models.includes('Transformer')?['transformer.js']:[]),...((d.models.includes('CNN-BiLSTM')||d.models.includes('Transformer'))?['tf.min.js','LICENSE-tf.txt']:[])]:[];for(const asset of ['compute.js','mat-reader.js','papa.js','LICENSE-papa.txt','replay.cjs',...extra]){let response;
 if(asset==='pyodide/threadpoolctl-3.5.0-py3-none-any.whl'){await import('./lightgbm.js');response=await window.lightgbmBundledWheel();}
 else response=await fetch('./'+asset);
 need(response.ok,'无法读取复现脚本');zip[asset]=new Uint8Array(await response.arrayBuffer());}
 zip['README.txt']=bytes('在解压目录使用 Node 20+ 执行 node replay.cjs 原始 CSV 或 MAT 所在目录。脚本校验文件哈希，并重新提取、拟合、保存 replay.json。sample 文件可在网站下载。原始采样仅在设备内处理。模型参数、历史长度与训练折标准化配置见 config.json。');
 return new Blob([fflate.zipSync(zip)],{type:'application/zip'});}
 throw Error('未知操作');};})();
