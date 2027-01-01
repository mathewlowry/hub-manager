/**
 * Keeps a long publishing run inside the server's write limits. Pure, no
 * Obsidian, so a script can check it.
 *
 * Bluesky's servers count 3 points for a new record, 2 for an update and 1 for
 * a deletion, and allow 5,000 an hour and 35,000 a day (reported figures, not
 * checked against Eurosky). The defaults stay a little under them.
 */

export class Stopped extends Error {
	constructor() {
		super("stopped");
		this.name = "Stopped";
	}
}

/** Points spent, by minute since 1970. */
export type Spent = Array<[number, number]>;

export interface PacerOptions {
	hourly?: number;
	daily?: number;
	/** Least time between two requests, reads included. */
	gapMs?: number;
	spent?: Spent;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	/** Called while waiting for room, with the time it expects to go on. */
	onWait?: (until: number) => void;
}

const MINUTE = 60_000;

export class Pacer {
	/** Set by "Stop": ends any wait. */
	stopped = false;
	/** Also stop before the next request, not only while waiting. */
	stopAtOnce = false;

	private hourly: number;
	private daily: number;
	private gapMs: number;
	private buckets: Spent;
	private last = 0;
	private now: () => number;
	private sleep: (ms: number) => Promise<void>;
	private onWait?: (until: number) => void;

	constructor(options: PacerOptions = {}) {
		this.hourly = options.hourly ?? 4500;
		this.daily = options.daily ?? 32000;
		this.gapMs = options.gapMs ?? 120;
		this.buckets = (options.spent ?? []).map(([m, p]) => [m, p]);
		this.now = options.now ?? Date.now;
		this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
		this.onWait = options.onWait;
	}

	spent(): Spent {
		this.prune();
		return this.buckets.map(([m, p]) => [m, p]);
	}

	private prune(): void {
		const oldest = Math.floor(this.now() / MINUTE) - 24 * 60;
		this.buckets = this.buckets.filter(([m]) => m > oldest);
	}

	/** When `points` will fit in the window of `minutes`, or 0 if they fit now. */
	private freeAt(points: number, minutes: number, limit: number): number {
		const from = Math.floor(this.now() / MINUTE) - minutes;
		const inside = this.buckets.filter(([m]) => m > from);
		let total = inside.reduce((sum, [, p]) => sum + p, 0);
		for (const [m, p] of inside) {
			if (total + points <= limit) break;
			total -= p;
			if (total + points <= limit) return (m + minutes) * MINUTE;
		}
		return 0;
	}

	/** Wait for room, then count `points` as spent. Reads take 0. */
	async take(points: number): Promise<void> {
		if (this.stopped && this.stopAtOnce) throw new Stopped();
		const gap = this.last + this.gapMs - this.now();
		if (gap > 0) await this.sleep(gap);

		for (;;) {
			this.prune();
			const until = points ? Math.max(this.freeAt(points, 60, this.hourly), this.freeAt(points, 24 * 60, this.daily)) : 0;
			if (!until || until <= this.now()) break;
			if (this.stopped) throw new Stopped();
			this.onWait?.(until);
			await this.sleep(Math.min(1000, until - this.now()));
		}

		this.last = this.now();
		if (!points) return;
		const minute = Math.floor(this.now() / MINUTE);
		const bucket = this.buckets[this.buckets.length - 1];
		if (bucket && bucket[0] === minute) bucket[1] += points;
		else this.buckets.push([minute, points]);
	}
}
