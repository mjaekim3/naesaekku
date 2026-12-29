export const SPEAKER_DIM=512;
export const DEFAULT_SPEAKER_THRESHOLD=.55;
export const ENROLLMENT_CLIPS=5;
export const ENROLLMENT_SECONDS=6;
export function speakerThreshold(value) {
  return typeof value==="number"&&Number.isFinite(value)?Math.max(.4,Math.min(.8,Math.round(value*100)/100)):DEFAULT_SPEAKER_THRESHOLD;
}
export function unitVector(value) {
  if (!(Array.isArray(value)||ArrayBuffer.isView(value))||value.length!==SPEAKER_DIM) throw Error("잘못된 목소리 특징값");
  let norm=0;
  for(const n of value){if(!Number.isFinite(n))throw Error("잘못된 목소리 특징값");norm+=n*n;}
  if(norm<1e-12)throw Error("목소리 특징값이 비어 있어요.");
  return Array.from(value,n=>n/Math.sqrt(norm));
}
export function cosine(a,b) {
  const x=unitVector(a),y=unitVector(b);
  return x.reduce((sum,n,i)=>sum+n*y[i],0);
}
export function centroid(vectors) {
  if(!Array.isArray(vectors)||!vectors.length)throw Error("목소리 특징값이 없어요.");
  const sum=new Float32Array(SPEAKER_DIM);
  for(const v of vectors)unitVector(v).forEach((n,i)=>sum[i]+=n);
  return unitVector(sum);
}
export function matchSpeaker(profiles,embedding,threshold=DEFAULT_SPEAKER_THRESHOLD){
  let best=null;
  for(const p of profiles){const score=cosine(p.embedding,embedding);if(!best||score>best.score)best={id:p.id,name:p.name,score};}
  return best&&best.score>=speakerThreshold(threshold)?best:null;
}
export function validateAudio(samples,minSeconds=.65,maxSeconds=12) {
  if(!(samples instanceof Float32Array)||samples.length<16000*minSeconds||samples.length>16000*maxSeconds)throw Error("음성이 너무 짧거나 길어요.");
  let voiced=0;
  for(let i=0;i<samples.length;i+=320){
    let energy=0,n=0;
    for(let j=i;j<Math.min(i+320,samples.length);j++){const v=samples[j];if(!Number.isFinite(v)||Math.abs(v)>1.001)throw Error("잘못된 오디오 입력");energy+=v*v;n++;}
    if(Math.sqrt(energy/n)>.008)voiced+=n;
  }
  if(voiced<16000*(minSeconds>=3?2.5:.35))throw Error("목소리가 충분히 감지되지 않았어요.");
  return samples;
}
export class VoiceAudioTimeline {
  constructor(sampleRate=16000){this.rate=sampleRate;this.end=0;this.chunks=[];this.lastWordEnd=-1;}
  push(samples){const start=this.end;this.end+=samples.length;this.chunks.push({start,samples:Float32Array.from(samples)});const cutoff=this.end-this.rate*16;while(this.chunks.length&&this.chunks[0].start+this.chunks[0].samples.length<=cutoff)this.chunks.shift();}
  slice(words){
    if(!Array.isArray(words)||!words.length)return null;
    const start=words[0]?.start,end=words.at(-1)?.end;
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end-start>12||end-start<.65)return null;
    const lo=Math.max(0,Math.floor(start*this.rate)),hi=Math.ceil(end*this.rate);
    if(!this.chunks.length||lo<this.chunks[0].start||hi>this.end||end<=this.lastWordEnd||this.end-hi>5*this.rate)return null;
    this.lastWordEnd=end;
    const result=new Float32Array(hi-lo);
    for(const c of this.chunks){const a=Math.max(lo,c.start),b=Math.min(hi,c.start+c.samples.length);if(b>a)result.set(c.samples.subarray(a-c.start,b-c.start),a-lo);}
    return result;
  }
  clear(){this.chunks=[];this.end=0;this.lastWordEnd=-1;}
}
