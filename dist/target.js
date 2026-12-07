'use strict';
(()=>{
 let info=null,output=null;
 const clear=()=>{output=null;$('targetOut').replaceChildren();};
 $('openTarget').onclick=()=>{clear();info=null;$('targetMap').replaceChildren();$('targetFile').value='';$('infer').disabled=true;$('targetMsg').textContent='';$('targetDialog').showModal();};
 $('targetDialog').oncancel=e=>{if($('closeTarget').disabled)e.preventDefault();};
 $('closeTarget').onclick=()=>$('targetDialog').close();
 $('targetMap').oninput=clear;
 $('targetFile').onchange=async e=>{
  const f=e.target.files[0];clear();info=null;$('targetMap').replaceChildren();$('infer').disabled=true;if(!f)return;
  e.target.disabled=true;try{info=await api('targetFile',null,f);
   const common=config().mappings;const keys=['battery','cycle','time','tu','voltage','vu','current','iu','direction','phase','charge'];
   $('targetMap').innerHTML=info.kind==='nasa'?'<p>NASA 充电采样自动识别，单位为 s、V、A。每次充电均保留，包括末次充电。</p>':'<div class="mapgrid">'+keys.map(k=>{const values=[...new Set(common.map(m=>m[k]))],value=values.length===1?values[0]:'';return '<label>'+fields[k]+(k==='charge'?'<input data-target="charge" value="'+esc(value)+'">':'<select data-target="'+k+'">'+opts(['',...(units[k]||info.columns)],value)+'</select>')+'</label>';}).join('')+'</div>';
   $('infer').disabled=false;$('targetMsg').textContent='核对目标文件的单位、充电方向和阶段后运行。';
  }catch(e){$('targetMsg').textContent=e.message;}finally{$('targetFile').disabled=false;}
 };
 $('infer').onclick=async()=>{
  clear();const mapping=Object.fromEntries([...$('targetMap').querySelectorAll('[data-target]')].map(el=>[el.dataset.target,el.value]));
  try{if(info.kind!=='nasa'&&(['battery','cycle','time','voltage','current','tu','vu','iu','direction'].some(k=>!mapping[k])||(mapping.phase&&!mapping.charge)))throw Error('请补全列、单位、充电极性及对应的充电阶段值');
   for(const el of $('targetDialog').querySelectorAll('input,select,button'))el.disabled=true;
   $('targetMsg').textContent='正在使用训练电池拟合并预测…';
   output=await api('infer',{...selection(),mapping});const valid=output.audit.filter(r=>!r.reason).length;
   $('targetMsg').textContent=output.target+' · 可预测 '+valid+' / '+output.audit.length+' 圈 · 训练电池 '+output.trainingBatteries.join('、')+' · 有效训练端点 '+output.training.length+' · 排除训练圈 '+output.trainingExcluded.length+' · 输入 '+output.features.map(k=>defs[k][0]).join('、');
   const lookup=new Map(output.predictions.map(r=>[JSON.stringify([r.cycle,r.model]),r.prediction]));
   $('targetOut').innerHTML='<h3>逐圈预测 SOH（%）</h3>'+table(['循环',...output.models,'跳过原因'],output.audit.map(r=>[r.cycle,...output.models.map(m=>fmt(lookup.get(JSON.stringify([r.cycle,m])))),r.reason||'—']))+(output.assist?table(['训练候选','Pearson r','训练圈','选中','原因'],output.ranking.map(r=>[defs[r.feature][0],fmt(r.pearson),r.n,r.selected?'是':'否',r.reason||'—'])):'')+'<button id="downloadTarget">导出目标预测 ZIP</button>';
   $('downloadTarget').onclick=()=>{const {predictions,audit,training,trainingExcluded,...cfg}=output;const zip={'config.json':fflate.strToU8(JSON.stringify(cfg,null,2))};for(const [name,rows,fields] of [['predictions',predictions,['battery','cycle','model','prediction']],['target_cycles',audit,['battery','cycle','reason']],['training_cycles',training,['battery','cycle']],['training_excluded',trainingExcluded,['battery','cycle','reason']]])zip[name+'.csv']=fflate.strToU8(Papa.unparse({fields,data:rows.map(r=>fields.map(k=>r[k]))},{escapeFormulae:true}));const url=URL.createObjectURL(new Blob([fflate.zipSync(zip)]));const a=document.createElement('a');a.href=url;a.download='SOH-target.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  }catch(e){$('targetMsg').textContent='未完成 · '+e.message;}finally{for(const el of $('targetDialog').querySelectorAll('input,select,button'))el.disabled=false;}
 };
})();
