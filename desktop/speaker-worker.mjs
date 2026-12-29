import {parentPort,workerData} from "node:worker_threads";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
try {
  const {SpeakerEmbeddingExtractor}=require("sherpa-onnx-node");
  const extractor=new SpeakerEmbeddingExtractor({model:workerData.model,numThreads:2,provider:"cpu",debug:false});
  parentPort.postMessage({ready:true,dim:extractor.dim});
  parentPort.on("message",({id,samples})=>{
    try{
      const stream=extractor.createStream();
      stream.acceptWaveform({samples,sampleRate:16000});
      stream.inputFinished();
      if(!extractor.isReady(stream))throw Error("음성이 너무 짧아요.");
      const embedding=extractor.compute(stream,false);
      parentPort.postMessage({id,embedding:Array.from(embedding)});
    }catch(e){parentPort.postMessage({id,error:String(e.message||e).slice(0,200)});}
  });
}catch(e){parentPort.postMessage({error:String(e.message||e).slice(0,200)});}
