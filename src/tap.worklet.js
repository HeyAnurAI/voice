/* global AudioWorkletProcessor, registerProcessor */
// The microphone's sound as it comes, 32 ms at a time: what the voice detector is given.
class VoiceTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(512);
    this.at = 0;
  }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.at++] = ch[i];
      if (this.at === 512) {
        this.port.postMessage(this.buf.slice());
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor("voice-tap", VoiceTap);
