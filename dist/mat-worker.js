'use strict';
importScripts('./mat-reader.js');
onmessage=async ({data})=>{try{postMessage({table:await MatReader.read(data.buffer,data.chargeOnly)});}catch(error){postMessage({error:error.message});}};
