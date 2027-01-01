/**
 * "Publish everything": every note that the single-item commands would accept,
 * sent in one long run. It paces itself, can be stopped, and carries on where
 * it left off. The dry run sends nothing and doesn't log in.
 *
 * The fence is the same as for single items, `publish: true` included.
 */

import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { prepareCurated, sendCurated, whyNotPublishableCurated } from "./curatedPublishing";
import { prepareOverview, sendOverview, whyNotPublishableOverview } from "./overviewPublishing";
import { syncOverviews } from "./overviewSync";
import { isInside } from "./paths";
import { PdsClient } from "./publish/atproto";
import { Pacer, Spent, Stopped } from "./publish/pacer";
import { DOCUMENT_COLLECTION } from "./publish/record";
import { fail, frontmatterOf, hubTags, Publisher, str, whyBlockedByTag, whyNotPublishable } from "./publishing";
import { planTagRecords, writeTagRecords } from "./tagRecords";
import { HubManagerSettings } from "./types";

interface Job {
	/** Kept in the progress file, so a later run skips it. */
	key: string;
	kind: "old" | "page" | "curated" | "oldLink" | "overview";
	file: TFile;
}

interface Plan {
	jobs: Job[];
	/** Why notes are held back, with the notes. */
	held: Map<string, string[]>;
	counts: { pages: number; old: number; curated: number; overviews: number };
	tags: string[];
	points: number;
}

interface Progress {
	done: string[];
	spent: Spent;
}

let running: Pacer | null = null;

export const isPublishingEverything = (): boolean => running !== null;

export function stopPublishingEverything(): void {
	if (!running) return;
	running.stopped = true;
	new Notice("HubManager: stopping after the item in hand.", 8000);
}

/** Not this item's fault: it goes on a later run, once another has gone. */
class Waiting extends Error {}

/** The note a `current_version` or `previous_version` link points at. */
function linkedBy(app: App, file: TFile, property: "current_version" | "previous_version"): TFile | null {
	const link = str(frontmatterOf(app, file)[property]);
	const target = link.replace(/^\[\[|\]\]$/g, "").split("|")[0].split("#")[0].trim();
	return target ? app.metadataCache.getFirstLinkpathDest(target, file.path) : null;
}

/** An archived version goes out when its current version does. */
function whyNotOld(app: App, settings: HubManagerSettings, file: TFile): string | null {
	const fm = frontmatterOf(app, file);
	if (str(fm.visibility).toLowerCase() === "private") return "it's marked visibility: private, and these records are public";
	const blocked = whyBlockedByTag(app, settings, file);
	if (blocked) return blocked;
	const current = linkedBy(app, file, "current_version");
	if (!current) return fm.publish === true ? null : "it's an old version with no current_version link and no publish: true";
	return whyNotPublishable(app, settings, current) === null ? null : "it's an old version of a page that isn't being published";
}

export function planEverything(app: App, settings: HubManagerSettings): Plan {
	const held = new Map<string, string[]>();
	const hold = (why: string, file: TFile) => held.set(why, [...(held.get(why) ?? []), file.path]);
	const old: TFile[] = [];
	const pages: TFile[] = [];
	const curated: TFile[] = [];
	const overviews: TFile[] = [];

	for (const file of app.vault.getMarkdownFiles()) {
		let list: TFile[];
		let why: string | null;
		if (isInside(file, settings.curatedFolder)) {
			list = curated;
			why = whyNotPublishableCurated(app, settings, file);
		} else if (isInside(file, settings.overviewsFolder)) {
			list = overviews;
			why = whyNotPublishableOverview(app, settings, file);
		} else if (isInside(file, settings.siteFolder)) {
			if (isInside(file, settings.wikiFolder) && file.basename.toLowerCase() === "sidebar") continue;
			const isOld = frontmatterOf(app, file).permanent === true;
			list = isOld ? old : pages;
			why = isOld ? whyNotOld(app, settings, file) : whyNotPublishable(app, settings, file);
		} else continue;
		if (why) hold(why, file);
		else list.push(file);
	}

	const number = (file: TFile) => Number(frontmatterOf(app, file).version) || 0;
	old.sort((a, b) => number(a) - number(b) || a.path.localeCompare(b.path));
	const job = (kind: Job["kind"]) => (file: TFile) => ({ key: `${kind}:${file.path}`, kind, file });
	const jobs = [
		...old.map(job("old")),
		...pages.map(job("page")),
		...curated.map(job("curated")),
		// Again, now that the current versions have addresses to link to.
		...old.filter((file) => linkedBy(app, file, "current_version")).map(job("oldLink")),
		...overviews.map(job("overview")),
	];

	const tags = [...new Set([...old, ...pages, ...curated].flatMap((file) => hubTags(frontmatterOf(app, file))))];
	// 3 points a record: 4 for a page, 3 for a curated item, 5 for an Overview.
	const points = (old.length * 2 + pages.length) * 12 + curated.length * 9 + overviews.length * 15 + tags.length * 3;
	return { jobs, held, counts: { pages: pages.length, old: old.length, curated: curated.length, overviews: overviews.length }, tags, points };
}

/** How long the limits make a run, in words. */
const howLong = (points: number): string =>
	points <= 4500 ? "a few minutes" : points <= 32000 ? `at least ${Math.floor(points / 4500)} hour(s)` : `at least ${Math.ceil(points / 32000)} days`;

const reportPath = (settings: HubManagerSettings): string => {
	const parent = settings.siteFolder.replace(/\/+$/, "").split("/").slice(0, -1).join("/");
	return `${parent ? `${parent}/` : ""}publish everything report.md`;
};

async function writeReport(app: App, settings: HubManagerSettings, plan: Plan, heading: string, extra: string[]): Promise<string> {
	const lines = [
		`# ${heading}`,
		"",
		`${new Date().toLocaleString()}`,
		"",
		...extra,
		"",
		"## What goes out",
		"",
		`- Pages (posts and wiki): ${plan.counts.pages}`,
		`- Old versions: ${plan.counts.old}`,
		`- Curated items: ${plan.counts.curated}`,
		`- Overviews: ${plan.counts.overviews}`,
		`- Tags: ${plan.tags.length}`,
		`- About ${plan.points.toLocaleString()} write points, before the Semble collection links. At up to 4,500 an hour and 32,000 a day, that is ${howLong(plan.points)}.`,
		"",
		"The wiki sidebar is not included: run \"Publish wiki sidebar\" afterwards.",
		"",
		"## Held back",
		"",
		...(plan.held.size
			? [...plan.held].sort((a, b) => b[1].length - a[1].length).flatMap(([why, paths]) => [`### ${why}: ${paths.length}`, "", ...paths.slice(0, 50).map((p) => `- \`${p}\``), ...(paths.length > 50 ? [`- and ${paths.length - 50} more`] : []), ""])
			: ["Nothing."]),
	];
	const path = reportPath(settings);
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) await app.vault.modify(existing, lines.join("\n"));
	else await app.vault.create(path, lines.join("\n"));
	return path;
}

export async function dryRunEverything(app: App, settings: HubManagerSettings): Promise<void> {
	try {
		const plan = planEverything(app, settings);
		const path = await writeReport(app, settings, plan, "Publish everything: dry run", ["Nothing was sent or changed."]);
		new Notice(`HubManager: dry run done. See ${path}`, 10000);
	} catch (error) {
		fail("the dry run failed", error);
	}
}

const progressPath = (app: App) => `${app.vault.configDir}/plugins/hub-manager/bulk-progress.json`;

async function readProgress(app: App): Promise<Progress> {
	const path = progressPath(app);
	if (!(await app.vault.adapter.exists(path))) return { done: [], spent: [] };
	// A damaged file stops the run rather than starting again from nothing.
	return JSON.parse(await app.vault.adapter.read(path)) as Progress;
}

export async function publishEverything(app: App, settings: HubManagerSettings, publisher: Publisher): Promise<void> {
	if (running) {
		new Notice("HubManager: already publishing everything.");
		return;
	}
	if (!settings.publicationUri) {
		new Notice("HubManager: choose a publication first.");
		return;
	}
	try {
		const plan = planEverything(app, settings);
		const progress = await readProgress(app);
		new EverythingModal(app, settings, plan, progress, (links) => void run(app, settings, publisher, plan, progress, links)).open();
	} catch (error) {
		fail("could not prepare the run", error);
	}
}

async function run(app: App, settings: HubManagerSettings, publisher: Publisher, plan: Plan, progress: Progress, withLinks: boolean): Promise<void> {
	if (running) return;
	const status = new Notice("HubManager: starting…", 0);
	const pacer = new Pacer({
		spent: progress.spent,
		onWait: (until) => status.setMessage(`HubManager: at the server's limit. Carrying on at about ${new Date(until).toLocaleTimeString()}. "Stop publishing everything" ends the run.`),
	});
	running = pacer;

	const done = new Set(progress.done);
	const failures: string[] = [];
	const save = () => app.vault.adapter.write(progressPath(app), JSON.stringify({ done: [...done], spent: pacer.spent() }));
	let client: PdsClient | null = null;
	let ending = "Finished";

	try {
		client = await publisher.connect();
		client.pace = (points) => pacer.take(points);
		const publication = await client.getPublication(client.rkey(settings.publicationUri));
		const pubUrl = String(publication?.value?.url ?? "").trim().replace(/\/+$/, "");
		if (!pubUrl) throw new Error("the chosen publication has no web address, or isn't on your PDS");

		const oldFiles = new Set(plan.jobs.filter((job) => job.kind === "old").map((job) => job.file.path));
		const one = async (c: PdsClient, { kind, file }: Job) => {
			if (kind === "curated") {
				const why = whyNotPublishableCurated(app, settings, file);
				if (why) throw new Error(why);
				await sendCurated(app, settings, c, file, await prepareCurated(app, settings, publisher, c, file), true);
			} else if (kind === "overview") {
				const why = whyNotPublishableOverview(app, settings, file);
				if (why) throw new Error(why);
				await sendOverview(app, settings, c, file, await prepareOverview(app, settings, publisher, c, file), true);
			} else {
				const archived = kind !== "page";
				const why = archived ? whyNotOld(app, settings, file) : whyNotPublishable(app, settings, file);
				if (why) throw new Error(why);
				// An older version goes first, or the link back to it would be lost.
				const previous = linkedBy(app, file, "previous_version");
				if (previous && oldFiles.has(previous.path) && !str(frontmatterOf(app, previous).rkey)) throw new Waiting("its previous version hasn't gone out yet");
				if (kind === "oldLink" && !str(frontmatterOf(app, file).rkey)) throw new Waiting("it hasn't gone out yet");
				const current = archived ? linkedBy(app, file, "current_version") : null;
				const rkey = current ? str(frontmatterOf(app, current).rkey) : "";
				await publisher.publishInBulk(c, file, pubUrl, { archived, currentUri: rkey ? `at://${c.did}/${DOCUMENT_COLLECTION}/${rkey}` : undefined });
			}
		};

		const todo = plan.jobs.filter((job) => !done.has(job.key));
		let inARow = 0;
		for (let i = 0; i < todo.length; i++) {
			if (pacer.stopped) throw new Stopped();
			const job = todo[i];
			status.setMessage(`HubManager: ${i + 1} of ${todo.length}: ${job.file.basename}`);
			try {
				await one(client, job);
				done.add(job.key);
				inARow = 0;
			} catch (error) {
				if (error instanceof Stopped) throw error;
				if ((error as { status?: number }).status === 429) {
					// The server's own limit: wait, then try the same item again.
					const until = Date.now() + 10 * 60_000;
					while (Date.now() < until) {
						if (pacer.stopped) throw new Stopped();
						status.setMessage(`HubManager: the server asked us to slow down. Trying again at ${new Date(until).toLocaleTimeString()}.`);
						await new Promise((resolve) => setTimeout(resolve, 1000));
					}
					i--;
					continue;
				}
				failures.push(`\`${job.file.path}\`: ${error instanceof Error ? error.message : String(error)}`);
				if (!(error instanceof Waiting) && ++inARow >= 3) throw new Error("three items in a row failed, so the run stopped");
			}
			if (i % 10 === 0) await save();
		}

		pacer.stopAtOnce = true;
		if (!done.has("tags") && settings.publishTagRecords) {
			status.setMessage("HubManager: writing tag records…");
			const clashes = await writeTagRecords(client, await planTagRecords(app, settings, plan.tags));
			failures.push(...clashes.map((clash) => `No tag record for ${clash}`));
			done.add("tags");
		}
		if (withLinks) {
			status.setMessage("HubManager: adding items to their Semble collections. This is the longest part.");
			await syncOverviews(client);
		}
		if (failures.length) ending = "Finished, with failures";
	} catch (error) {
		ending = error instanceof Stopped ? "Stopped" : `Stopped: ${error instanceof Error ? error.message : String(error)}`;
	} finally {
		if (client) client.pace = undefined;
		running = null;
		status.hide();
		await save();
	}

	const path = await writeReport(app, settings, plan, `Publish everything: ${ending}`, [
		`${plan.jobs.filter((job) => done.has(job.key)).length} of ${plan.jobs.length} steps done.${plan.jobs.every((job) => done.has(job.key)) ? "" : ' Run "Publish everything" again to carry on.'}`,
		...(failures.length ? ["", "## Failed", "", ...failures.map((line) => `- ${line}`)] : []),
	]);
	new Notice(`HubManager: ${ending}. See ${path}`, 0);
}

class EverythingModal extends Modal {
	private links = true;

	constructor(
		app: App,
		private settings: HubManagerSettings,
		private plan: Plan,
		private progress: Progress,
		private confirm: (links: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		const { counts, held, jobs, points } = this.plan;
		const done = new Set(this.progress.done);
		const heldCount = [...held.values()].reduce((sum, paths) => sum + paths.length, 0);
		contentEl.createEl("h3", { text: "Publish everything?" });
		contentEl.createEl("p", {
			text: `To "${this.settings.publicationName}": ${counts.pages} pages, ${counts.old} old versions, ${counts.curated} curated items, ${counts.overviews} Overviews. ${heldCount} notes are held back (the dry run lists them).`,
		});
		contentEl.createEl("p", {
			text: `These are public records. ${jobs.filter((job) => done.has(job.key)).length} of ${jobs.length} steps were done in earlier runs. It will take ${howLong(points)}. Obsidian must stay open and this computer awake.`,
		});
		new Setting(contentEl)
			.setName("Add items to their Semble collections")
			.setDesc("More than half of all the writing. Turn off to do it later: publishing any Overview adds them.")
			.addToggle((toggle) => toggle.setValue(this.links).onChange((value) => (this.links = value)));
		new Setting(contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) =>
				button
					.setButtonText("Publish everything")
					.setWarning()
					.onClick(() => {
						this.close();
						this.confirm(this.links);
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
