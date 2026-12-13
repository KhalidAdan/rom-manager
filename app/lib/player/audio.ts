/**
 * The volume knob EmulatorJS doesn't really have.
 *
 * Its own volume and mute adjust whichever sound sources it can find at that
 * moment. Sources made later, or by cores that keep them private, play on at
 * full volume while the button says muted. So everything the page plays goes
 * through one gain node of ours first, put in place before any sound exists.
 */
export function controlAudio(page: Window, initialVolume: number) {
  let volume = initialVolume;
  let outputs: { context: AudioContext; master: GainNode }[] = [];
  let RealAudioContext = (page as Window & typeof globalThis).AudioContext;

  class ControlledAudioContext extends RealAudioContext {
    #master: GainNode;
    constructor(options?: AudioContextOptions) {
      super(options);
      this.#master = this.createGain();
      this.#master.gain.value = volume;
      this.#master.connect(super.destination);
      outputs.push({ context: this, master: this.#master });
    }
    // what cores connect to when they want to be heard
    get destination() {
      return this.#master as unknown as AudioDestinationNode;
    }
  }
  Object.assign(page, {
    AudioContext: ControlledAudioContext,
    webkitAudioContext: ControlledAudioContext,
  });

  // A core may close one and open another; a closed one refuses to be told.
  let open = () => outputs.filter(({ context }) => context.state !== "closed");

  return {
    setVolume(changed: number) {
      volume = changed;
      for (let { master } of outputs) master.gain.value = changed;
    },
    /** Silence for real while paused, not whatever was left in the buffer. */
    pause() {
      for (let { context } of open()) void context.suspend();
    },
    resume() {
      for (let { context } of open()) void context.resume();
    },
  };
}
