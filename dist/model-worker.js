'use strict';
// This worker receives derived numeric features only. Allow local engine assets.
const siteFetch=self.fetch.bind(self);
let loadingLight=false;
const report=progress=>postMessage({progress});
self.fetch=async(resource,options)=>{
 const url=new URL(typeof resource==='string'||resource instanceof URL?resource:resource.url,self.location.href);
 if(url.origin!==self.location.origin||(options?.method||resource.method||'GET').toUpperCase()!=='GET')throw Error('模型组件仅允许同站只读资源');
 if(!loadingLight)return siteFetch(resource,options);
 const name=url.pathname.split('/').pop();
 if(name===Lgbm.bundledName&&url.pathname===new URL('./pyodide/'+name,self.location).pathname){
  report('校验内置 wheel · '+name);
  const res=await Lgbm.bundledWheel();
  report('已校验内置包，等待安装 · threadpoolctl');
  return res;
 }
 report('等待同站响应及完整性校验 · '+name);
 try{
  const res=await siteFetch(resource,{...options,redirect:'error'});
  if(!res.ok)throw Error('HTTP '+res.status);
  if(/text\/html/i.test(res.headers.get('content-type')||''))throw Error('收到 HTML 页面');
  if(name.endsWith('.whl')||name==='libopenblas-0.3.26.zip'){
   report('读取响应体 · '+name+' · HTTP '+res.status);
   const bytes=await res.arrayBuffer();
   report('已读取 '+bytes.byteLength+' 字节，等待安装 · '+name);
   return new Response(bytes,{headers:{'Content-Type':'application/octet-stream'}});
  }
  return res;
 }catch(error){
  const message=name+' · '+error.message;
  postMessage({error:message,component:name});throw Error(message);
 }
};
importScripts('./compute.js','./models.js');
self.onmessage=async({data:{rows,features,models,assist,target}})=>{
 try{
 const libs={};
 if(models.includes('随机森林')){importScripts('./forest.js');libs.RF=SoHForest.RandomForestRegression;}
 if(models.includes('SVR')){importScripts('./svm.js');libs.SVM=SoHSVM;}
 if(models.includes('Transformer')){importScripts('./transformer.js');libs.transformer=Transformer;}
 if(models.includes('CNN-BiLSTM')||models.includes('Transformer')){importScripts('./tf.min.js');libs.tf=self.tf;}
 if(models.includes('LightGBM')){loadingLight=true;report('载入 LightGBM 和 Pyodide 脚本');importScripts('./lightgbm.js','./pyodide/pyodide.js');libs.light=await Lgbm.initialize(loadPyodide,new URL('./pyodide/',self.location).href,report);loadingLight=false;postMessage({ready:true});libs.lightParams=Lgbm.params;}
 const result=await MultiModel.run(Workbench,rows,features,models,libs,msg=>postMessage({progress:msg}),assist,target);
 postMessage({result});
 }catch(err){postMessage({error:err.message||String(err)});}
};
