/**
 * Procedural Web Audio API Foley Synthesizer for tactile wooden library realism:
 *  - Subtle cloth/walnut brush on hovering/sliding a book spine
 *  - Deep warm hardcover thud & leather hinge creak on opening/closing
 *  - Soft filtered archival rag-paper page-turn swoosh synchronized with LeafThrough turns!
 */
export class LibraryFoley {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  public muted = false;
  private lastHoverAt = 0;

  private ensureCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuf) {
      const len = Math.floor(this.ctx.sampleRate * 1.2);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      // Pink-ish warm organic noise for realistic paper & wood grain friction
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.96300 * b1 + white * 0.2965164;
        b2 = 0.57000 * b2 + white * 1.0526913;
        data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.09;
      }
      this.noiseBuf = buf;
    }
    return this.ctx;
  }

  public playHoverBrush(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastHoverAt < 95) return;
    this.lastHoverAt = nowMs;

    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuf) return;

    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(680 + Math.random() * 180, t);
    filter.Q.setValueAtTime(1.6, t);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.045, t + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t, Math.random() * 0.4, 0.12);
  }

  public playBookOpen(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;

    // 1. Warm wooden desk landing thump
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.14);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.001, t);
    oscGain.gain.linearRampToValueAtTime(0.095, t + 0.015);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);

    osc.connect(oscGain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.18);

    // 2. Cloth slide over walnut
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(520, t);
    lp.frequency.linearRampToValueAtTime(980, t + 0.24);
    lp.Q.setValueAtTime(1.2, t);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t);
    nGain.gain.linearRampToValueAtTime(0.08, t + 0.07);
    nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);

    src.connect(lp).connect(nGain).connect(ctx.destination);
    src.start(t, 0.1, 0.30);
  }

  public playBookClose(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(96, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.13);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.11, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);

    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  public playPageTurn(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuf) return;
    const t = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1150, t);
    bp.frequency.exponentialRampToValueAtTime(2200 + Math.random() * 450, t + 0.16);
    bp.frequency.exponentialRampToValueAtTime(920, t + 0.36);
    bp.Q.setValueAtTime(1.35, t);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.10, t + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.04, t + 0.22);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);

    src.connect(bp).connect(gain).connect(ctx.destination);
    src.start(t, Math.random() * 0.45, 0.42);
  }
}
