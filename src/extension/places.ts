import { sameLocation, type Location } from '../storage/location';
import type { SessionHost } from './session';

/**
 * Keeps the settings and the workbench at the same place, whichever of the two
 * the user changes, and however quickly one choice follows another. Knows
 * nothing of the editor, so it can be tested on its own.
 */

export interface Settings {
  /** Where they say the project is kept. */
  named(): Location | undefined;
  write(at: Location): Promise<void>;
}

export class Places {
  /** Grows with every choice, so that nothing is said about one that has been overtaken. */
  private choices = 0;
  private writes: Promise<unknown> = Promise.resolve();
  /** Settings are being written one after the other, so what they say together means nothing yet. */
  writing = false;

  constructor(
    private readonly host: Pick<SessionHost, 'location' | 'switchTo'>,
    private readonly settings: Settings,
    /** The workbench is on screen. */
    private readonly shown: () => boolean,
    /** The settings name a place that was not opened. */
    private readonly stayed: (named: Location | undefined) => void,
  ) {}

  /** Moves the workbench to another place, and then the settings. They follow only if that worked and it is still there, so they never point somewhere the workbench is not. */
  async moveTo(at: Location): Promise<boolean> {
    this.choices += 1;
    const shown = this.shown();
    if (shown && !(await this.host.switchTo(at))) return false;
    // One choice at a time, or the settings of two would mix.
    const write = this.writes.then(async () => {
      if (shown && this.shown() && !sameLocation(this.host.location, at)) return false;
      this.writing = true;
      try {
        await this.settings.write(at);
      } finally {
        this.writing = false;
      }
      return true;
    });
    this.writes = write.catch(() => {});
    return write;
  }

  /** The settings were changed. `place`: one of those that name the place, so it was chosen anew, even if it is the one that is open. */
  async settingsChanged(place: boolean): Promise<void> {
    if (this.writing || !this.shown()) return;
    const at = this.settings.named();
    if (!place && sameLocation(at, this.host.location)) return;
    const choice = ++this.choices;
    const moved = await this.host.switchTo(at);
    if (!moved && choice === this.choices && this.shown()) this.stayed(at);
  }
}
