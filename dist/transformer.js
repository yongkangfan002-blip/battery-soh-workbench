'use strict';
// One encoder block with scaled dot-product self-attention, sinusoidal positions,
// residual connections and a position-wise two-layer feed-forward network.
const Transformer=(()=>{
 const params={history:5,d_model:8,heads:1,d_ff:16,epochs:8,batch_size:32,learning_rate:.005,optimizer:'Adam',shuffle:false,seeds:[51,52,53,54,55,56,57],pooling:'mean',backend:'cpu'};
 async function fit(tf,X,y,T,width){
  await tf.setBackend('cpu');await tf.ready();
  const weights=[],variable=(a,b,seed)=>{const v=tf.tidy(()=>tf.variable(tf.initializers.glorotUniform({seed}).apply([a,b],'float32')));weights.push(v);return v;};
  const proj=variable(width,8,51),q=variable(8,8,52),k=variable(8,8,53),v=variable(8,8,54),hidden=variable(8,16,55),out=variable(16,8,56),head=variable(8,1,57);
  const pos=tf.tensor2d(Array.from({length:5},(_,i)=>Array.from({length:8},(_,j)=>Math[j%2?'cos':'sin'](i/10000**(2*Math.floor(j/2)/8)))));
  const mean=y.reduce((a,b)=>a+b,0)/y.length,sd=Math.sqrt(y.reduce((a,b)=>a+(b-mean)**2,0)/y.length)||1;
  const input=tf.tensor3d(X.flat(),[X.length,5,width]),test=tf.tensor3d(T.flat(),[T.length,5,width]),target=tf.tensor2d(y.map(n=>(n-mean)/sd),[y.length,1]);const opt=tf.train.adam(params.learning_rate);
  const linear=(x,w)=>x.reshape([-1,w.shape[0]]).matMul(w).reshape([x.shape[0],5,w.shape[1]]);
  const norm=x=>{const {mean,variance}=tf.moments(x,-1,true);return x.sub(mean).div(variance.add(1e-5).sqrt());};
  const forward=x=>{const h=linear(x,proj).add(pos);const attention=tf.softmax(tf.matMul(linear(h,q),linear(h,k),false,true).div(Math.sqrt(8)),-1);const a=norm(h.add(tf.matMul(attention,linear(h,v))));return norm(a.add(linear(linear(a,hidden).relu(),out))).mean(1).matMul(head);};
  try{
   for(let epoch=0;epoch<params.epochs;epoch++){for(let i=0;i<X.length;i+=params.batch_size){const n=Math.min(params.batch_size,X.length-i);tf.tidy(()=>opt.minimize(()=>forward(input.slice([i,0,0],[n,5,width])).sub(target.slice([i,0],[n,1])).square().mean(),false,weights));}await Promise.resolve();}
   return tf.tidy(()=>Array.from(forward(test).dataSync(),p=>p*sd+mean));
  }finally{tf.dispose([...weights,pos,input,test,target]);opt.dispose();}
 }
 return {params,fit};
})();if(typeof module!=='undefined')module.exports=Transformer;
