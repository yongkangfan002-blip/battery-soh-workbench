const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),W=require('./compute.js'),Papa=require('./papa.js');
const cfg=JSON.parse(fs.readFileSync(path.join(__dirname,'config.json'),'utf8'));const dir=process.argv[2];if(!dir)throw Error('请指定原始 CSV 目录');
(async()=>{
const tables=await Promise.all(cfg.files.map(async f=>{const b=fs.readFileSync(path.join(dir,path.basename(f.name)));if(crypto.createHash('sha256').update(b).digest('hex')!==f.sha256)throw Error('SHA256 不匹配');if(/\.mat$/i.test(f.name))return require('./mat-reader.js').read(b);const [columns,...data]=Papa.parse(new TextDecoder().decode(b),{delimiter:',',skipEmptyLines:'greedy'}).data;return {columns,data};}));
 const {rows}=W.extract(tables,cfg);let result={};
 if(cfg.trained){
  if(cfg.assist||cfg.models.some(m=>m!=='Ridge')){
   const libs={};
   if(cfg.models.includes('随机森林'))libs.RF=require('./forest.js').RandomForestRegression;
   if(cfg.models.includes('SVR'))libs.SVM=require('./svm.js');
   if(cfg.models.includes('Transformer'))libs.transformer=require('./transformer.js');
   if(cfg.models.includes('CNN-BiLSTM')||cfg.models.includes('Transformer'))libs.tf=require('./tf.min.js');
   if(cfg.models.includes('LightGBM')){const engine=require('./lightgbm.js');const {loadPyodide}=await import('./pyodide/pyodide.mjs');libs.light=await engine.initialize(loadPyodide,path.join(__dirname,'pyodide')+path.sep);libs.lightParams=engine.params;}
   result=await require('./models.js').run(W,rows,cfg.features,cfg.models,libs,undefined,cfg.assist);
  }else result=W.train(rows,cfg.features);
 }
 if(cfg.comparison)result.comparison=W.compare(rows,cfg.comparison.extra);
 fs.writeFileSync('replay.json',JSON.stringify({rows,...result},null,2));
})().catch(err=>{console.error(err.message);process.exitCode=1;});
