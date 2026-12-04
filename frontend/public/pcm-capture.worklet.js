/* Lossless mic capture (lib/recording/PcmRecorder.ts): mixes the input to mono,
   converts to 16-bit PCM and posts it in 100 ms blocks (4,800 frames at 48 kHz,
   `processorOptions.blockFrames` at another rate), so the main thread handles
   ten small messages a second, not 375. */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const frames = options && options.processorOptions && options.processorOptions.blockFrames;
    this.block = new Int16Array(frames > 0 ? frames : 4800);
    this.filled = 0;
    this.port.onmessage = (e) => { if (e.data === 'flush') this.flush(); };
  }

  flush() {
    if (this.filled === 0) return;
    const out = this.block.slice(0, this.filled);
    this.filled = 0;
    this.port.postMessage(out.buffer, [out.buffer]);
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    const frames = channels[0].length;
    for (let i = 0; i < frames; i++) {
      let s = 0;
      for (let c = 0; c < channels.length; c++) s += channels[c][i];
      s /= channels.length;
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      this.block[this.filled++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.filled === this.block.length) this.flush();
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
