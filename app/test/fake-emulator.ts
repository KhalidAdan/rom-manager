import type {
  BatterySave,
  BootOptions,
  Bytes,
  Emulator,
} from "@/lib/player/types";
import { sram } from "./factories";

/**
 * A cartridge with no game in it: tests decide what it "saves" and where the
 * player "is". Its save states carry the battery save, as real ones do.
 */
export class FakeEmulator implements Emulator {
  adoptedLegacySave = false;
  isPaused = false;
  position = "title screen";
  battery: BatterySave | null;

  constructor(public options: BootOptions) {
    this.battery = options.save;
  }

  /** The game finishes writing a save. */
  saveInGame(progress: string) {
    this.battery = { data: sram(progress), rtc: null };
  }

  readSave = () => this.battery;
  captureState = (): Bytes =>
    new TextEncoder().encode(
      JSON.stringify({
        position: this.position,
        battery: this.battery ? [...this.battery.data] : null,
      })
    );
  loadState = (state: Bytes) => {
    let { position, battery } = JSON.parse(new TextDecoder().decode(state));
    this.position = position;
    this.battery = battery && { data: Uint8Array.from(battery), rtc: null };
  };
  screenshot = async () => new TextEncoder().encode(this.position) as Bytes;
  pause = () => {
    this.isPaused = true;
  };
  resume = () => {
    this.isPaused = false;
  };
  restart = () => {
    this.position = "title screen";
  };
}
