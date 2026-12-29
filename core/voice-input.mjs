// Local amplitude gate. It neither records audio nor classifies speakers.
export const DEFAULT_MIC_SENSITIVITY = 40;
export function normalizeSensitivity(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_MIC_SENSITIVITY;
  return Math.max(0, Math.min(100, Math.round(value)));
}
export function thresholdDb(sensitivity) {
  // Low sensitivity admits only loud inputs; high sensitivity hears quieter inputs.
  return -24 - 0.36 * normalizeSensitivity(sensitivity);
}
export function rmsDb(samples) {
  if (!samples.length) return -100;
  let squares=0;
  for (const sample of samples) squares+=sample*sample;
  return Math.max(-100,20*Math.log10(Math.sqrt(squares/samples.length)||1e-5));
}
export class VoiceInputGate {
  constructor({sampleRate=16000,sensitivity=DEFAULT_MIC_SENSITIVITY,holdMs=480}={}) {
    this.sampleRate=sampleRate;
    this.holdMs=holdMs;
    this.setSensitivity(sensitivity);
  }
  setSensitivity(value) {
    const next=normalizeSensitivity(value);
    if (next===this.sensitivity) return;
    this.sensitivity=next;
    this.remainingMs=0;
    this.previous=null;
    this.previousOpen=false;
  }
  process(samples) {
    const db=rmsDb(samples);
    const threshold=thresholdDb(this.sensitivity);
    const above=db>=threshold;
    const open=above||this.remainingMs>0;
    this.remainingMs=above?this.holdMs:Math.max(0,this.remainingMs-samples.length/this.sampleRate*1000);
    // One buffer of look-ahead preserves the beginning of speech. A short
    // hold preserves syllable tails; silent buffers still reach the decoder
    // so its normal end-of-utterance detection can complete.
    const output=this.previous&&(this.previousOpen||open)?this.previous:new Float32Array(samples.length);
    this.previous=Float32Array.from(samples);
    this.previousOpen=open;
    return {samples:output,db,threshold,above,open};
  }
}
