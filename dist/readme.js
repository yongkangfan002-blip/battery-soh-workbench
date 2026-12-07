'use strict';
// Local, evidence-based dictionary matching. No markup interpretation or network access.
const Notes=(()=>{
const names={battery:'battery|battery id|cell|cell id|specimen|电池|电池编号|电芯编号',cycle:'cycle|cycle index|cycle number|循环|循环号|循环序号',time:'time|elapsed time|timestamp|时间|采样时间',voltage:'voltage|potential|电压',current:'current|电流',phase:'phase|stage|step|阶段|工步|充放电阶段',capacity:'discharge capacity|capacity|放电容量|实测放电容量',soh:'soh|state of health|健康状态|soh标签'};
const unitkey={time:'tu',voltage:'vu',current:'iu',capacity:'cu',soh:'su'};
const unitsBy={time:{s:1,ms:.001,min:60},voltage:{V:1,mV:.001},current:{A:1,mA:.001},capacity:{Ah:1,mAh:.001},soh:{'%':1,'0–1':100}};
const base={time:'s',voltage:'V',current:'A',capacity:'Ah',soh:'%'};
const norm=s=>s.trim().toLowerCase().replace(/[_-]/g,' ').replace(/\s+/g,' ');
const enumKey=s=>Object.keys(names).find(k=>names[k].split('|').includes(norm(s)));
const txt=s=>s.trim().replace(/^[-*]\s+/,'').replace(/[*\x60]/g,'').trim();
let doc=null,epoch=0,applied=null;
function undoApplied(){if(!applied)return;for(const [id,v,previous] of applied){const el=$(id),key=el.type==='checkbox'?'checked':'value';if(el[key]===v)el[key]=previous;}$('bounds').hidden=!$('fixed').checked;applied=null;}
function ambiguousReference(){return doc&&(doc.groups.size>0||new Set(doc.params.ref).size>1)&&doc.params.ref.length>0;}

const prior=new WeakMap(),touched=new WeakSet();
function parse(raw){
 let section='',head=null,fenced=false;const claims=[],meta=[],params={ref:[],win:[],cc:[]},groups=new Set();
 const metaKey=/^(数据来源|来源|source|批次|batch|化学体系|chemistry|温度|temperature|充电倍率|放电倍率|charge rate|discharge rate|截止电压|充电上限|cutoff voltage|规程|protocol|电池对应|电池列表|cells|电池编号列表|参考容量|额定容量|reference capacity|rated capacity|分析窗口|analysis window|ic window)$/i;
 const add=(k,col,unit,line)=>claims.push({k,col:txt(col),unit:txt(unit||''),line});
 raw.split(/\r?\n/).forEach((rawLine,i)=>{
 let l=rawLine.trim(),line=i+1;if(/^(\x60{3}|~~~)/.test(l)){fenced=!fenced;return;}if(fenced)return;
 // Restrict current extraction to explicit charging CC clauses, before the CV transition.
 const namedCC=txt(l).match(/^(?:充电恒流(?:设定|电流)?|恒流充电电流|(?:charging|charge) CC (?:setpoint|current))\s*[:：=]\s*(.+)$/i);
 if(namedCC){const m=namedCC[1].match(/^(\d+(?:\.\d+)?)\s*(mA|A)$/i);params.cc.push(m?+m[1]*(m[2].toLowerCase()==='ma'?.001:1):null);}
 const ccClauses=namedCC?[]:l.split(/(?<=[。;；])|(?<=\.)\s+(?=[A-Z])/).filter(sentence=>/\bcharging\b.*?\bconstant current\b|恒流充电|充电恒流/i.test(sentence));
 for(const sentence of ccClauses){
  const charge=sentence.match(/(?:\bcharging\b.*?\bconstant current\b|恒流充电|充电恒流)(.*)/i)[1];
  const step=charge.split(/\buntil\b|\bthen\b|恒压|直至|直到|达到/i)[0];
  const currents=[...step.matchAll(/(\d+(?:\.\d+)?)\s*(mA|A)\b/gi)];
  const multi=(sentence.match(/constant current|恒流/gi)||[]).length>1||/multi.?step|多(?:个)?工步|分段|\bthen\s+(?:at\s+)?\d+(?:\.\d+)?\s*m?A\b/i.test(sentence);
  const explicit=/^\s*(?:\(CC\)\s*)?(?:mode\s*)?(?:at\s*|of\s*|为\s*|[:：=]\s*)?\d+(?:\.\d+)?\s*m?A\s*[,，。.]?\s*$/i.test(step);
  const a=explicit&&currents.length===1&&!multi?+currents[0][1]*(currents[0][2].toLowerCase()==='ma'?.001:1):null;
  params.cc.push(a>0?a:null);
 }
 if(/^#{1,6}\s/.test(l)){section=txt(l.replace(/^#+\s*/,''));if(/(?:组|group|batch|cell\b|电池\s*\w)/i.test(section))groups.add(section);head=null;return;}
 if(l.includes('|')){const cells=l.replace(/^\||\|$/g,'').split('|').map(txt);
 const index=re=>cells.findIndex(v=>re.test(v));
 let role=index(/^(字段含义|字段角色|含义|物理量|语义|变量含义|描述|meaning|description|role|quantity|field meaning)$/i);
 let column=index(/^(原列|原列名|字段名|列名|字段|原始列名|csv\s*列名?|csv\s*column|column(?: name)?|field(?: name)?)$/i);
 const literalColumn=index(/^(列名|原列名|csv column|column(?: name)?|变量名)$/i);
 if(role<0&&literalColumn>=0){role=index(/^(field|字段|变量|parameter|用途)$/i);column=literalColumn;}
 if(role>=0&&column>=0&&role!==column){head={role,column,unit:index(/^(单位|unit[s]?)$/i)};return;}
 if(head&&enumKey(cells[head.role]||''))add(enumKey(cells[head.role]),cells[head.column]||'',cells[head.unit],line);
 return;}
 head=null;const kv=txt(l).match(/^([^:：=]+?)\s*[:：=]\s*(.+)$/);if(!kv)return;
 const [,key,value]=kv;
 if(/^(group|分组|组别)$/i.test(key)){section=value;groups.add(value);return;}
 if(metaKey.test(key)){meta.push([section,key,value]);if(/^(参考容量|额定容量|reference capacity|rated capacity)$/i.test(key)){
 const m=value.match(/^(\d+(?:\.\d+)?)\s*(mAh|Ah)$/i);if(m)params.ref.push(+m[1]*(m[2].toLowerCase()==='mah'?.001:1));else params.ref.push(null);}
 if(/^(分析窗口|analysis window|ic window)$/i.test(key)){const m=value.match(/^(\d+(?:\.\d+)?)\s*(?:V\s*)?(?:-|–|—|~|至)\s*(\d+(?:\.\d+)?)\s*V$/i);params.win.push(m&&+m[2]>+m[1]?[+m[1],+m[2]]:null);}return;}
 if(/^(充电方向|充电极性|充电电流符号|charge polarity|charge direction|charging direction|charge sign)$/i.test(key)){const sign=/^(正|正向|正电流|positive|\+)$/i.test(value)?'positive':/^(负|负向|负电流|negative|-)$/i.test(value)?'negative':'';if(sign)add('direction',sign,'',line);return;}
 if(/^(充电阶段值|充电值|charge stage|charge value)$/i.test(key)){add('charge',value,'',line);return;}
 const k=enumKey(key);if(k){const m=value.match(/^(.+?)\s*(?:\(([^)]+)\)|\[([^\]]+)\])$/);add(k,m?m[1]:value,m?(m[2]||m[3]):'',line);}
 });
 return {claims,meta:meta.map(([s,k,v])=>(s?'['+s+'] ':'')+k+'：'+v).join('\n'),params,groups};
}
function getUnit(k,v){return Object.keys(unitsBy[k]||{}).find(t=>t.toLowerCase()===v.toLowerCase().replace(/^0-1$/,'0–1'));}
function unitFromHeader(k,s){const end=s.match(/(?:[_\s[(])([A-Za-z%]+)[)\]]?$/);return end&&getUnit(k,end[1]);}
function setSuggestion(el,value){if(!el||touched.has(el))return;if(!prior.has(el))prior.set(el,el.value);el.value=value;}
function uniqueParam(vals){return vals.length&&vals[0]!=null&&vals.every(v=>JSON.stringify(v)===JSON.stringify(vals[0]))?vals[0]:null;}
function refresh(){
 const evidence=[];for(const box of $('maps').children){
 const src=sources[+box.dataset.file];if(src.kind==="nasa")continue;const inputs=Object.fromEntries([...box.querySelectorAll('[data-key]')].map(e=>[e.dataset.key,e]));
 for(const e of Object.values(inputs))if(prior.has(e)){if(!touched.has(e))e.value=prior.get(e);prior.delete(e);}
 if(!doc)continue;
 for(const k of Object.keys(names)){
 const cs=doc.claims.filter(c=>c.k===k);const vals=[...new Set(cs.map(c=>c.col))];const uk=unitkey[k];let why='',col=vals[0],unit='';
 if(!cs.length)why='README 未说明';else if(vals.length!==1)why='存在多个候选列';else if(!src.columns.includes(col))why='表头不存在该列';
 let ex=[];if(!why){ex=src.samples[col]||[];if(!ex.length)why='未发现非空值';
 else if(!['battery','phase'].includes(k)&&!ex.every(v=>Number.isFinite(Number(v))))why='样本含非数值';
 else if(k==='cycle'&&!ex.every(v=>Number.isSafeInteger(Number(v))))why='循环号不是整数';}
 const matchedColumn=!why;
 if(!why&&touched.has(inputs[k])&&inputs[k].value!==col)why='手动列与字典不同，请核对单位';
 if(!why&&uk){const claimUnits=[...new Set(cs.map(c=>c.unit).filter(Boolean))];const header=unitFromHeader(k,col);
 unit=claimUnits.length===1?getUnit(k,claimUnits[0]):header;
 if(claimUnits.length>1||(claimUnits.length&&!unit)||(header&&unit&&unit!==header))why='单位冲突或不支持';
 else if(!unit)why='缺少原单位';
 else if(k==='voltage'&&ex.some(v=>Number(v)*unitsBy[k][unit]<=0||Number(v)*unitsBy[k][unit]>20))why='换算电压超出单体核对范围，请人工确认';}
 if(why){setSuggestion(inputs[k],matchedColumn?col:'');if(uk)setSuggestion(inputs[uk],'');}
 else{setSuggestion(inputs[k],col);if(uk)setSuggestion(inputs[uk],unit);}
 evidence.push([src.name,fields[k],cs.length?'行 '+cs.map(c=>c.line).join('/'):'—',vals.join(' / ')||'—',ex.slice(0,3).join(', ')||'—',why||(uk?unit+' × '+unitsBy[k][unit]+' → '+base[k]:'已匹配'),touched.has(inputs[k])?'手动':(why?'待核对':'预填')]);
 }
 for(const k of ['charge','direction']){const cs=doc.claims.filter(c=>c.k===k),vs=[...new Set(cs.map(c=>c.col))];let ok=vs.length===1;
 if(k==='charge')ok=ok&&src.phaseValues?.(inputs.phase.value,vs[0]);
 if(k==='direction'&&ok)ok=src.signMatches(inputs.current.value,inputs.phase.value,inputs.charge.value,vs[0]);
 setSuggestion(inputs[k],ok?vs[0]:'');evidence.push([src.name,fields[k],cs.length?'行 '+cs.map(c=>c.line).join('/'):'—',vs.join(' / ')||'—','—',ok?'原值已核对':'请核对阶段值或充电极性',touched.has(inputs[k])?'手动':ok?'预填':'待核对']);}
 }
 $('evidence').innerHTML=evidence.length?table(['文件','含义','README','原列或值','样本','换算 / 原因','来源'],evidence):'';
 const ref=doc&&!doc.groups.size?uniqueParam(doc.params.ref):null,win=doc&&!doc.groups.size?uniqueParam(doc.params.win):null;
 const cc=doc&&!doc.groups.size&&doc.params.cc.length===1?uniqueParam(doc.params.cc):null;
 $('ccSuggestion').hidden=!(cc>0);$('ccHint').textContent=cc>0?'确认采用 README 充电恒流 '+cc+' A':'';
 $('ccConflict').textContent=doc?.params.cc.length&&!cc?'恒流规程存在分组、多个工步或数值不明确，请核对并手填。':'';
 $('useRefLabel').hidden=!(ref>0);$('useWinLabel').hidden=!win;
 $('refHint').textContent=ref>0?'确认采用 README 参考容量 '+ref+' Ah':'';
 $('winHint').textContent=win?'确认采用 README 分析窗口 '+win.join('–')+' V':'';
 $('groupsHint').textContent=doc?.groups.size?'已识别分组。各组条件分开记录；若分母不同，请映射按电池计算的 SOH。':'';
 $('parse').textContent=doc?'确认映射并查看 IC 曲线':'解析并查看 IC 曲线';
}
function clear(){undoApplied();epoch++;doc=null;$('notesRaw').textContent='';$('notesMeta').value='';$('notesChecked').checked=false;$('useCC').checked=$('useRef').checked=$('useWin').checked=false;$('notesFile').value='';$('notesName').textContent='尚未选择';$('notesMsg').textContent='';refresh();invalidate(0);}
$('notesRemove').onclick=clear;
$('notesFile').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;const ticket=++epoch;
 try{if(!/\.(md|txt)$/i.test(file.name)||!file.size||file.size>65536)throw Error('请选择非空的 .md 或 .txt，最大 64 KiB。');
 const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
 if(!raw.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw))throw Error('文件为空或包含二进制控制字符。');
 if(ticket!==epoch)return;undoApplied();doc=parse(raw);$('notesName').textContent=file.name;$('notesRaw').textContent=raw;$('notesMeta').value=doc.meta;$('notesChecked').checked=$('useCC').checked=$('useRef').checked=$('useWin').checked=false;
 $('notesMsg').textContent=doc.claims.length?'字段字典已读取。':'未识别明确的字段字典，请手动映射。';invalidate(0);refresh();
 }catch(err){if(ticket===epoch)$('notesMsg').textContent='未替换现有记录：'+err.message;}};
$('maps').addEventListener('input',e=>{if(e.target.dataset.key){touched.add(e.target);if(doc)refresh();}});
$('notesMeta').oninput=()=>{$('notesChecked').checked=false;};
function accept(){
 if(!doc)return;
 const before=['ref','fixed','lo','hi','ccValue','ccUnit'].map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]);
 for(const box of $('maps').children){if(sources[+box.dataset.file].kind==='nasa')continue;const get=k=>box.querySelector('[data-key="'+k+'"]').value;
 for(const [k,u] of Object.entries(unitkey))if(get(k)&&!get(u))throw Error('请核对'+fields[k]+'单位');
 if(!get('direction'))throw Error('请确认充电电流符号');if(get('phase')&&!get('charge'))throw Error('请确认充电阶段值');}
 if($('useCC').checked&&!$('ccSuggestion').hidden){$('ccValue').value=uniqueParam(doc.params.cc);$('ccUnit').value='A';}
 if($('useRef').checked&&!$('useRefLabel').hidden)$('ref').value=uniqueParam(doc.params.ref);
 if($('useWin').checked&&!$('useWinLabel').hidden){const w=uniqueParam(doc.params.win);$('fixed').checked=true;$('bounds').hidden=false;$('lo').value=w[0];$('hi').value=w[1];}
 const changed=before.map(([id,old])=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value,old]).filter(([,v,old])=>v!==old);
 if(changed.length)applied=changed;
 $('useCC').checked=$('useRef').checked=$('useWin').checked=false;
}
return {refresh,accept,datasetChanged:()=>{applied=null;$('useCC').checked=$('useRef').checked=$('useWin').checked=$('notesChecked').checked=false;},ambiguousReference,metadata:()=>$('notesChecked').checked&&$('notesMeta').value.trim()?{reviewed:true,conditions:$('notesMeta').value.trim()}:null};
})();
