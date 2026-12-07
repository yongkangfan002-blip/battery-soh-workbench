'use strict';
// Bounded reader for Level-5 MAT elements. Numeric vectors keep their original shape.
const MatReader=(()=>{
const fail=message=>{throw Error(message)};
const requireValue=(ok,message)=>{if(!ok)fail(message)};
const MAX=128*1024*1024;
async function inflate(bytes,limit){
 const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
 const chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>limit){await reader.cancel();fail('MAT 解压大小超过限制');}chunks.push(value);}}finally{reader.releaseLock();}
 const result=new Uint8Array(n);let at=0;for(const chunk of chunks){result.set(chunk,at);at+=chunk.length;}return result;
}
async function read(buffer,chargeOnly=false){
 const file=new Uint8Array(buffer),magic=new TextDecoder().decode(file.subarray(0,116));
 requireValue(file.length>=128&&file.length<=32*1024**2&&magic.startsWith('MATLAB 5.0 MAT-file'),'支持 MATLAB v5–7.2 的 Level-5 MAT；v7.3/HDF5 或其他格式请先转换。');
 const endian=String.fromCharCode(file[126],file[127]);requireValue(endian==='IM'||endian==='MI','MAT 字节序标记无效');const le=endian==='IM';
 let total=0,nodes=0;const variables=Object.create(null);
 function walk(bytes,begin,end){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let off=begin;
  function tag(){
   requireValue(off+8<=end,'MAT 标签截断');
   const raw=view.getUint32(off,le),short=raw>0xffff;
   const type=short?view.getUint16(off,le):raw,n=short?view.getUint16(off+2,le):view.getUint32(off+4,le);
   requireValue(!short||n<=4,'MAT 短标签损坏');const start=off+(short?4:8);
   requireValue(start+n<=end,'MAT 元素越界');off+=short?8:8+(type===15?n:Math.ceil(n/8)*8);
   return {type,start,n,bytes:bytes.subarray(start,start+n)};
  }
  function numeric(t){
   const form={1:['getInt8',1],2:['getUint8',1],3:['getInt16',2],4:['getUint16',2],5:['getInt32',4],6:['getUint32',4],7:['getFloat32',4],9:['getFloat64',8],12:['getBigInt64',8],13:['getBigUint64',8]}[t.type];
   requireValue(form&&t.n%form[1]===0,'MAT 数值类型不支持');
   const count=t.n/form[1];requireValue(count<=12000000,'MAT 数组过大');
   const get=i=>Number(view[form[0]](t.start+i*form[1],le));
   return {length:count,get};
  }
  function matrix(t,depth){
   requireValue(t.type===14&&depth<20&&++nodes<200000,'不支持的 MAT 嵌套或元素数过多');
   const child=walk(bytes,t.start,t.start+t.n),flags=child.numeric(child.tag()).get(0),cls=flags&255,d=child.numeric(child.tag());
   requireValue(d.length>0&&d.length<=8,'MAT 维数无效');const dims=Array.from({length:d.length},(_,i)=>d.get(i));requireValue(dims.every(x=>Number.isInteger(x)&&x>=0),'MAT 维数无效');const len=dims.reduce((a,b)=>a*b,1);
   const name=new TextDecoder().decode(child.tag().bytes);
   if(cls===2){
    const width=child.numeric(child.tag()).get(0),names=child.tag().bytes;
    requireValue(width>0&&width<=256&&names.length%width===0&&len<=50000&&names.length/width<=128,'MAT struct 字段表不支持');
    const keys=[];for(let j=0;j<names.length;j+=width)keys.push(new TextDecoder().decode(names.subarray(j,j+width)).replace(/\0.*$/s,''));
    const values=[];for(let j=0;j<len;j++){const obj=Object.create(null);for(const k of keys)obj[k]=child.matrix(child.tag(),depth+1).value;values.push(obj);}
    return {name,value:{kind:'struct',values}};
   }
   if(cls===4){
    const v=child.tag();let str;
    if([1,2,16].includes(v.type))str=new TextDecoder('utf-8',{fatal:true}).decode(v.bytes);
    else if([3,4,17].includes(v.type))str=new TextDecoder(le?'utf-16le':'utf-16be',{fatal:true}).decode(v.bytes);
    else if(v.type===18){const dview=new DataView(v.bytes.buffer,v.bytes.byteOffset,v.n);str=Array.from({length:v.n/4},(_,i)=>String.fromCodePoint(dview.getUint32(i*4,le))).join('');}
    else fail('不支持的 MAT 字符编码');
    return {name,value:{kind:'text',dims,str}};
   }
   if(cls>=6&&cls<=15&&!(flags&0x800)){const v=child.numeric(child.tag());requireValue(v.length===len,'MAT 数值长度不匹配');return {name,value:{kind:'numeric',dims,...v}};}
   return {name,value:{kind:'unsupported'}};
  }
  return {tag,numeric,matrix,more:()=>off<end};
 }
 async function top(bytes,start,compressed){
  const w=walk(bytes,start,bytes.length);while(w.more()){const t=w.tag();
   if(t.type===15){requireValue(!compressed,'嵌套压缩 MAT 不支持');const plain=await inflate(t.bytes,MAX-total);total+=plain.length;await top(plain,0,true);}
   else{if(!compressed)total+=t.n;requireValue(total<=MAX,'MAT 内容过大');const {name,value}=w.matrix(t,0);requireValue(!Object.hasOwn(variables,name),'MAT 顶层变量重名');variables[name]=value;}
  }
 }
 await top(file,128,false);
 const keys=Object.keys(variables);let vars=variables;
 if(keys.length===1&&vars[keys[0]].kind==='struct'&&vars[keys[0]].values.length===1){
  const root=vars[keys[0]].values[0];
  if(root.cycle?.kind==='struct'){
   const records=[];let pending=null;
   const vector=(d,k)=>{const v=d?.[k];requireValue(v?.kind==='numeric'&&v.dims.filter(x=>x>1).length<=1,'NASA 采样字段缺失或非向量：'+k);return Float64Array.from({length:v.length},(_,j)=>v.get(j));};
   for(const op of root.cycle.values){const type=op.type?.str?.trim();
    requireValue(['charge','discharge','impedance'].includes(type),'cycle 记录缺少可识别的 type（charge、discharge 或 impedance）');
    if(chargeOnly&&type!=='charge')continue;
    requireValue(op.data?.kind==='struct'&&op.data.values.length===1,'cycle.'+type+' 需要一个标量 data 结构体');
    const d=op.data.values[0];
    if(type==='charge'){const t=vector(d,'Time'),v=vector(d,'Voltage_measured'),i=vector(d,'Current_measured');requireValue(t.length===v.length&&v.length===i.length,'NASA 时间、电压和电流长度不符');
     pending={battery:keys[0],cycle:records.length+1,t,v,i,cap:null};records.push(pending);}
    if(!chargeOnly&&type==='discharge'&&pending){
     const cap=d?.Capacity;
     if(cap?.kind==='numeric'&&cap.length===1&&Number.isFinite(cap.get(0)))pending.cap=cap.get(0);
     // Annotate a zero only when the trace ends just as discharge load starts.
     const t=d.Time,v=d.Voltage_measured,i=d.Current_measured,n=t?.length;
     if(pending.cap===0&&n>=2&&n<=3&&[t,v,i].every(a=>a?.kind==='numeric'&&a.length===n)){
      const seconds=t.get(n-1)-t.get(0),last=i.get(n-1);
      const ids=Array.from({length:n},(_,j)=>j);
      if(seconds>0&&seconds<=30&&last<-.1&&ids.every(j=>Number.isFinite(v.get(j))&&v.get(j)>2.7&&(j===0||t.get(j)>t.get(j-1)))&&ids.slice(0,-1).every(j=>Math.abs(i.get(j))<.05*Math.abs(last)))
       pending.dischargeNote='NASA 放电未完成：仅 '+n+' 点、'+seconds.toFixed(1)+' s，末点才进入放电负载，末电压 '+v.get(n-1).toFixed(5)+' V';
     }
     pending=null;
    }
   }requireValue(records.length,'NASA 文件没有充电记录');return {nasa:records};
  }vars=root;
 }
 const columns=Object.keys(vars);requireValue(columns.length>0&&columns.length<=96,'需要 1–96 个等长 MAT 数据列');
 const vectors=columns.map(k=>{const v=vars[k];if(v.kind==='numeric'&&v.dims.filter(x=>x>1).length<=1)return v;
  if(v.kind==='text'&&v.dims.length===2){const [n,m]=v.dims,chars=Array.from(v.str);requireValue(chars.length===n*m,'字符列形状无法对齐');return {length:n,get:i=>Array.from({length:m},(_,j)=>chars[j*n+i]).join('').trimEnd()};}
  fail('通用 MAT 仅支持顶层或一层标量 struct 的等长数值向量、定宽字符列。字段：'+k);});
 const n=vectors[0].length;requireValue(n>0&&n<=500000&&vectors.every(v=>v.length===n)&&n*columns.length<=4000000,'MAT 表格列长度不同或体量超限');
 return {columns,data:Array.from({length:n},(_,i)=>vectors.map(v=>{const x=v.get(i);return typeof x==='number'&&!Number.isFinite(x)?'':String(x);}))};
}
return {read};
})();if(typeof module!=='undefined')module.exports=MatReader;
