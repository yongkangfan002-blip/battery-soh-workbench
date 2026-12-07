'use strict';
const $=id=>document.getElementById(id), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const steps=['导入','IC 曲线','勾特征','勾模型','结果与导出'],titles=['导入电池数据','检查 IC 曲线','选择输入特征','选择训练模型','评估与导出'];
const intro=['导入一组电池的充放电记录，建立本次实验。','查看每块电池各循环的增量容量与实际电压覆盖。','勾选本次训练使用的量，检查缺失和筛除原因。','按电池自动划分训练集和测试集，在相同评分循环上比较所选模型。','比较未参与训练的电池上的预测误差。'];
let sources=[],rows=[],defs={},latest=0,step=0,result=null,preset={},busy=false,curves=[],icWindow=null;
const opts=(items,val)=>items.map(t=>'<option value="'+esc(t)+'" '+(t===val?'selected':'')+'>'+esc(t)+'</option>').join('');
function nav(n){step=n;document.querySelector('nav').innerHTML=steps.map((v,i)=>'<button data-step="'+i+'" '+(i===n?'aria-current="step"':'')+' '+(i>latest?'disabled':'')+'><b>0'+(i+1)+'</b>'+v+'</button>').join('');steps.forEach((_,i)=>$('p'+i).hidden=i!==n);$('stage').textContent='实验流程　/　0'+(n+1)+' OF 05';$('title').textContent=titles[n];$('intro').textContent=intro[n];}
function invalidate(n){$('coverageOut').textContent='';latest=Math.min(n,latest);result=null;nav(Math.min(step,latest));}
document.querySelector('nav').onclick=e=>{const b=e.target.closest('button');if(b&&!busy)nav(+b.dataset.step)};
const api=localApi;
function task(label,fn){return async()=>{if(busy)return;busy=true;document.body.classList.add('busy');$('status').textContent=label;try{await fn();$('status').textContent='';}catch(e){$('status').textContent='未完成 · '+e.message;}finally{busy=false;document.body.classList.remove('busy');}}}
const fields={battery:'电池编号',cycle:'循环序号',time:'采样时间',tu:'时间单位',voltage:'电压',vu:'电压单位',current:'电流',iu:'电流单位',direction:'充电电流符号',phase:'阶段列（可选）',charge:'充电阶段值',capacity:'实测放电容量（可选）',cu:'容量单位',soh:'直接 SOH（可选）',su:'SOH 单位'};
const units={tu:['s','min','ms'],vu:['V','mV'],iu:['A','mA'],direction:['positive','negative'],cu:['Ah','mAh'],su:['%','0–1']};
function maps(){ $('maps').innerHTML=sources.map((s,i)=>'<div class="card" data-file="'+i+'"><h2>'+esc(s.name)+'</h2>'+(s.kind==='nasa'?'<p>识别到 NASA cycle 结构，按采集顺序给每次充电编号，使用 data.Time、Voltage_measured、Current_measured；配对下一次充电前的首次放电容量（Ah）。未配对的圈保留，容量留空。</p>':'<div class="mapgrid">'+Object.entries(fields).map(([k,l])=>'<label>'+l+(k==='charge'?'<input data-key="charge" value="'+esc(preset[k]||'')+'">':'<select data-key="'+k+'">'+opts(units[k]||['',...s.columns],preset[k]||'')+'</select>')+'</label>').join('')+'</div><small>positive 表示充电为正，negative 表示充电为负。时间应按采集顺序排列；阶段列为空时按电流方向识别。</small>')+'</div>').join('');$('refbox').hidden=!sources.length;$('parse').disabled=!sources.length;Notes.refresh();}
function reset(){autoK=0;$('ccValue').value='';$('ccUnit').value='A';Notes.datasetChanged();sources=[];rows=[];preset={};defs={};result=null;latest=0;$('ref').value='';$('fixed').checked=false;$('lo').value='';$('hi').value='';$('bounds').hidden=true;maps();nav(0);}
for(const id of ['custom'])$(id).onclick=task('正在读取示例…',async()=>{reset();const d=await api('sample',{type:id});sources=d.sources;preset=d.mapping;$('ref').value=id==='nasa'?'1.86':'3.2';if(id==='nasa'){ $('lo').value='3.87';$('hi').value='4.17';}maps();});
function importFiles(list){const files=[...list];if(!files.length)return;return task('正在识别文件结构…',async()=>{$('files').value='';reset();await api('reset',{});for(const f of files){if(f.size>33554432)throw Error('单文件超出 32 MiB');sources.push(await api('upload',null,f));}maps();})();}
$('files').onchange=e=>importFiles(e.target.files);
const dropZone=$('files').closest('label');
dropZone.ondragover=e=>e.preventDefault();
dropZone.ondrop=e=>{e.preventDefault();importFiles(e.dataTransfer.files);};
function config(){const mappings=[...$('maps').children].map(box=>Object.fromEntries([...box.querySelectorAll('[data-key]')].map(el=>[el.dataset.key,el.value])));return {mappings,ccA:$('ccValue').value===''?null:Number($('ccValue').value)*($('ccUnit').value==='mA'?.001:1),reference:(Notes.ambiguousReference()||$('ref').value==='')?null:Number($('ref').value),window:$('fixed').checked?[Number($('lo').value),Number($('hi').value)]:null};}
function coverageTable(){return table(['电池','保留 / 总循环','覆盖率','排除原因'],Workbench.coverage(rows).map(g=>[g.battery,g.kept+' / '+g.total,(100*g.kept/g.total).toFixed(1)+'%',Object.entries(g.reasons).map(([r,n])=>r+' × '+n).join('；')||'—']));}
$('previewCoverage').onclick=task('正在核对窗口覆盖…',async()=>{await extract();showIC();$('coverageOut').innerHTML=coverageTable()});
async function extract(){const cfg=config(),d=await api('extract',cfg);icWindow=cfg.window;rows=d.rows;curves=d.curves;defs=d.features;}
function table(headers,data){return '<div class="table"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+data.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'}
const compactPlot=matchMedia('(max-width:600px)');
function showIC(){
 const battery=$('cell').value;
 $('icTitle').textContent=battery+' · 恒流充电 IC';
 const chart=IcOverlay.draw(rows,curves,battery,compactPlot.matches);
 $('icplot').innerHTML=chart.svg;$('why').textContent=chart.reason+(icWindow?' · 已核对窗口 '+icWindow.join('–')+' V':' · 按实际电压覆盖');
 const cellRows=rows.filter(r=>r.battery===battery);
 $('ccSummary').textContent='逐圈 CC→CV 边界 · 已确认 '+cellRows.filter(r=>r.cc_cv==='已确认').length+' / '+cellRows.length+' 圈';
 $('ccAudit').innerHTML=table(['循环','识别','保留至 (V)','时间 (s)','电流 (A)','移除尾点','依据'],cellRows.map(r=>[r.cycle,r.cc_cv,r.cc_end_v?.toFixed(5),r.cc_end_s?.toFixed(2),r.cc_end_a?.toFixed(3),r.cc_removed,r.cc_reason]));
 if(JSON.stringify(config().window)!==JSON.stringify(icWindow))$('why').textContent+=' · 窗口已更改，点「预览电压覆盖」更新统计';
}
compactPlot.addEventListener('change',()=>{if(step===1)showIC();});
$('parse').onclick=task('正在提取恒流段…',async()=>{Notes.accept();await extract();$('cell').innerHTML=opts([...new Set(rows.map(r=>r.battery))]);showIC();latest=1;nav(1);});
$('cell').onchange=showIC;
$('ccValue').oninput=$('ccUnit').onchange=$('maps').oninput=$('ref').oninput=()=>invalidate(0);
$('fixed').onchange=()=>{$('bounds').hidden=!$('fixed').checked;invalidate(1);showIC();};$('bounds').oninput=()=>{invalidate(1);showIC();};
const selected=name=>[...document.querySelectorAll('input[name='+name+']:checked')].map(c=>c.value);
let autoK=0;
function selection(){return {extra:$('extraFeature').value,features:autoK?Object.keys(defs):selected('feat'),models:selected('model'),compare:$('compare').checked,assist:autoK||$('assist').checked}}
function refresh(){const {features,models}=selection();let audit=[],valid=0,total=0,minTrain=Infinity,maxTest=0;
for(const b of new Set(rows.map(r=>r.battery))){const g=rows.filter(r=>r.battery===b),reasons={};let n=0;for(const r of g){const reason=[];if(r.soh==null)reason.push(r.label_reason||'缺少标签或参考容量');if(features.some(k=>r[k]==null))reason.push(r.reason||'特征缺失');if(reason.length){const s=reason.join('、');reasons[s]=(reasons[s]||0)+1;}else n++;}if(n)valid++;total+=n;maxTest=Math.max(maxTest,n);audit.push([b,g.length,n,Object.entries(reasons).map(([r,n])=>r+' × '+n).join('；')||'—']);}
minTrain=total-maxTest;const deep=models.includes('CNN-BiLSTM')||models.includes('Transformer');const seq=deep&&features.length?MultiModel.inputRows(rows,features,5).rows:[];const counts=new Map();seq.forEach(r=>counts.set(r.battery,(counts.get(r.battery)||0)+1));const note=(deep?'连续五圈可评分端点 '+seq.length+'，电池 '+counts.size+' 块。':'')+'可评分电池 '+valid+' 块 / 共 '+audit.length+' 块，正式训练至少需要 4 块；每折至少 5 个有效训练循环。';$('audit').innerHTML=(features.length?'<p>'+note+'</p>'+table(['电池','总循环','可评分','筛除原因'],audit):'<p>请选择至少一个输入特征。</p>');$('elig').innerHTML=$('audit').innerHTML+(deep?table(['电池','连续五圈可评分端点'],audit.map(r=>[r[0],counts.get(r[0])||0])):'');$('train').disabled=(deep&&(counts.size<4||seq.length-Math.max(...counts.values())<5))||valid<4||minTrain<5||!features.length||!models.length;$('exportF').disabled=$('tomodels').disabled=!features.length;}
$('tofeatures').onclick=task('正在计算窗口特征…',async()=>{autoK=0;await extract();$('coverageF').innerHTML=coverageTable();$('features').innerHTML=Object.entries(defs).map(([k,[label,u,description]])=>{const n=rows.filter(r=>r[k]==null).length;return '<label class="check"><input type="checkbox" name="feat" value="'+k+'"><strong>'+label+'</strong> '+u+'<small>'+(description?description+' ':'')+'缺失 '+n+' / '+rows.length+'（'+(100*n/rows.length).toFixed(1)+'%）</small></label>'}).join('');refresh();latest=2;nav(2);});
$('assist').onchange=$('features').onchange=()=>{autoK=0;invalidate(2);refresh()};$('tomodels').onclick=()=>{latest=3;nav(3);refresh()};$('p3').onchange=()=>{invalidate(3);refresh()};
const fmt=n=>n==null?'—':Number(n).toFixed(3);
$('train').onclick=task('正在逐折拟合所选模型…',async()=>{result=await api('train',selection());$('comparisonOut').innerHTML=result.comparison?'<div class="card"><h2>面积与面积＋峰高</h2><p>两组均用相同训练和测试交集；差值为加入峰高后减去仅面积，负数表示误差下降。</p>'+table(['电池','训练圈','两组测试圈','面积 RMSE','双特征 RMSE','Δ RMSE','面积 MAE','双特征 MAE','Δ MAE'],result.comparison.metrics.map(r=>[r.fold,r.train,r.scored,...['area_rmse','both_rmse','delta_rmse','area_mae','both_mae','delta_mae'].map(k=>fmt(r[k]))]))+'</div>':'';if(result.comparison&&selection().extra){const c=result.comparison;$('comparisonOut').innerHTML='<h2>单特征增量对照 · '+esc(defs[selection().extra][0])+'</h2><p>固定岭回归，基线为峰高＋窗口面积。两次拟合同用三项完整的训练圈与测试圈；差值为增加特征后减去基线。</p>'+table(['电池','共同训练圈','共同测试圈','基线 RMSE','增量 RMSE','Δ RMSE','基线 MAE','增量 MAE','Δ MAE'],c.metrics.map(r=>[r.fold,r.train,r.scored,...['baseline_rmse','augmented_rmse','delta_rmse','baseline_mae','augmented_mae','delta_mae'].map(k=>fmt(r[k]))]));}
 $('metrics').innerHTML=table(['测试电池','模型','训练圈','测试圈','RMSE','MAE'],result.metrics.map(r=>[r.fold,r.model,r.train,r.scored,fmt(r.RMSE),fmt(r.MAE)]));$('overall').innerHTML=table(['模型','测试圈','RMSE','MAE'],result.overall.map(r=>[r.model,r.scored,fmt(r.RMSE),fmt(r.MAE)]));$('stats').closest('details').open=!!autoK;$('stats').innerHTML=table(['留出电池','输入特征','训练圈','Pearson r','采用','原因'],result.stats.map(r=>[r.fold,(defs[r.feature]?.[0]||r.feature),r.n,fmt(r.pearson),r.selected===false?'否':'是',r.reason||'—']));$('resultCell').innerHTML=opts(Object.keys(result.charts));$('resultCell').onchange();latest=4;nav(4);});
$('resultCell').onchange=()=>{const models=[...new Set(result.predictions.map(r=>r.model))];$('diagModel').innerHTML=opts(models,$('diagModel').value);$('diagModel').onchange();};
$('diagModel').onchange=()=>{const keep=r=>r.fold===$('resultCell').value&&r.model===$('diagModel').value;const {points,segments}=Diagnostics.analyze(result.predictions.filter(keep));
$('predplot').innerHTML=Diagnostics.chart(points,false);$('resplot').innerHTML=Diagnostics.chart(points,true);$('segments').innerHTML=table(['排序段','首圈','末圈','有效圈','平均偏差（百分点）','方向'],segments.map(r=>[r.stage,r.first??'—',r.last??'—',r.n,r.n?fmt(r.bias):'—',!r.n?'—':r.bias>0?'高估':r.bias<0?'低估':'无偏差']));};
for(const [id,trained] of [['exportF',false],['exportR',true]])$(id).onclick=task('正在生成 ZIP…',async()=>{const blob=await api('export',{...selection(),trained});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=trained?'SOH-results.zip':'SOH-features.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
function syncModels(){const models=[...document.querySelectorAll('[name=model]')];$('quickModels').innerHTML=models.map((m,i)=>'<label class="check"><input data-model-index="'+i+'" type="checkbox" '+(m.checked?'checked':'')+'>'+esc(m.value==='Ridge'?'岭回归':m.value)+'</label>').join('');}
$('quickModels').onchange=e=>{document.querySelectorAll('[name=model]')[Number(e.target.dataset.modelIndex)].checked=e.target.checked;invalidate(1);};
$('p3').addEventListener('change',syncModels);
$('topK').onchange=()=>invalidate(1);$('extraFeature').onchange=()=>{$('compare').disabled=!!$('extraFeature').value;invalidate(1);};
$('quickRun').onclick=async()=>{if(busy)return;if(!selected('model').length){$('status').textContent='请至少选择一个模型';return;}
 await $('tofeatures').onclick();if(step!==2)return;autoK=Number($('topK').value);refresh();latest=3;nav(3);if(!$('train').disabled)await $('train').onclick();};
syncModels();nav(0);
