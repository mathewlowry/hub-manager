/**
 * "Create new version" — fork the current text into the archive and carry on.
 *
 * **Nothing on the web changes, and nothing is published.** The old version
 * forks off into `/hub/site/archive/` as a permanent snapshot; the live item
 * stays exactly where it is, keeps its slug, its rkeys and its URL, and keeps
 * serving version N to readers while you write N+1 into the same file.
 *
 * That is what `publish: false` does here: it *holds*, it does not retract.
 * Abandoning a revision is therefore free — delete the snapshot, reset the
 * version, flip the flag back — precisely because nothing was pushed.
 *
 * There is no `drafts/` folder and that is deliberate: one item stays one file.
 * The snapshot is taken from the vault at the *start* of a revision, so the old
 * text is safe on disk before the active file is touched.
 */

import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { ensureFolder, isInside, reveal, safeFilename, today } from "./paths";
import { snapshotSlug } from "./slug";
import { HubManagerSettings } from "./types";

/** What a hub file says about itself, as far as versioning cares. */
interface ItemFacts {
	title: string;
	source: string;
	slug: string;
	version: number;
	permanent: boolean;
	published: boolean;
}

export function readItemFacts(app: App, file: TFile): ItemFacts {
	const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
	const version = Number(fm.version);

	return {
		title: typeof fm.title === "string" ? fm.title : file.basename,
		source: typeof fm.source === "string" ? fm.source : "",
		slug: typeof fm.slug === "string" ? fm.slug : "",
		version: Number.isFinite(version) && version > 0 ? Math.floor(version) : 1,
		permanent: fm.permanent === true,
		// "Published" means **this has been out in the world**. Not `publish:
		// true`, which says cleared to go rather than gone.
		//
		// The rkeys were the entire test until 2026-09-05, and that would have
		// been wrong in production rather than merely inconvenient in testing: a
		// **migrated item is live on the hub today and has no rkey**, never having
		// been pushed to a PDS. The command would have hidden itself on exactly
		// the items with the most to protect — years-old posts carrying inbound
		// links. `published_at` covers them, and a migration fills it naturally.
		published:
			typeof fm.rkey === "string" ||
			typeof fm.myhub_rkey === "string" ||
			hasValue(fm.published_at),
	};
}

/**
 * True when a frontmatter value is actually there.
 *
 * `published_at` is a timestamp, and how it arrives depends on how it was
 * written — Obsidian's date property, a quoted string, or the plugin's own
 * write-back. Anything non-empty means the same thing here.
 */
function hasValue(value: unknown): boolean {
	if (value instanceof Date) return true;
	return typeof value === "string" ? value.trim() !== "" : value != null && value !== false;
}

/**
 * The command appears only where it applies.
 *
 * Curated items are never versioned — the hub does not hold their text — and a
 * permanent snapshot is by definition never edited again. An unpublished item
 * needs no snapshot either: there is no live version to protect, so editing in
 * place is the whole story.
 *
 * **"Published" here means live somewhere, by any route** — see `readItemFacts`.
 * A consequence worth knowing: with no publisher yet, the only way to see this
 * command is on an item that carries `published_at`, which is exactly what a
 * migrated post has.
 */
export function canCreateVersion(app: App, settings: HubManagerSettings): boolean {
	const file = app.workspace.getActiveFile();
	if (!file || file.extension !== "md") return false;
	if (settings.enforceFolderScope && !isInside(file, settings.hubRoot)) return false;

	const facts = readItemFacts(app, file);
	return facts.source === "hosted" && !facts.permanent && facts.published;
}

class ConfirmModal extends Modal {
	constructor(
		app: App,
		private facts: ItemFacts,
		private snapshotName: string,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "Create new version" });

		contentEl.createEl("p", {
			text: `Version ${this.facts.version} will be archived as "${this.snapshotName}".`,
		});
		contentEl.createEl("p", {
			text: `This file becomes version ${this.facts.version + 1}. Its slug, its URL and its records do not change.`,
		});
		contentEl.createEl("p", {
			text: `Its publication date moves to the archived copy, which keeps the date version ${this.facts.version} went out. Version ${this.facts.version + 1} gets its own date when you publish it.`,
		});

		const held = contentEl.createEl("p", {
			text: `Nothing is published. Version ${this.facts.version} keeps serving at its unchanged URL until you publish the revision.`,
		});
		held.style.color = "var(--text-muted)";

		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText(`Archive v${this.facts.version}`)
					.setCta()
					.onClick(() => {
						this.close();
						this.onConfirm();
					}),
			)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export async function createNewVersion(app: App, settings: HubManagerSettings): Promise<void> {
	const file = app.workspace.getActiveFile();
	if (!file) return;

	const facts = readItemFacts(app, file);
	const snapshotName = safeFilename(`${facts.title} - ${facts.version} - ${today()}`);

	new ConfirmModal(app, facts, snapshotName, () => {
		void snapshot(app, settings, file, facts, snapshotName);
	}).open();
}

async function snapshot(
	app: App,
	settings: HubManagerSettings,
	file: TFile,
	facts: ItemFacts,
	snapshotName: string,
): Promise<void> {
	try {
		await ensureFolder(app, settings.archiveFolder);

		const date = today();
		const path = `${settings.archiveFolder.replace(/\/+$/, "")}/${snapshotName}.md`;
		if (app.vault.getAbstractFileByPath(path)) {
			new Notice("HubManager: a snapshot with that name already exists");
			return;
		}

		// The snapshot starts as a byte copy of the file, frontmatter included,
		// and is then corrected. Copying and editing beats rebuilding: whatever
		// is in that file — fields this plugin has never heard of — travels into
		// the archive intact, which is what an archive is for.
		const content = await app.vault.read(file);
		const archived = await app.vault.create(path, content);

		const previous =
			app.metadataCache.getFileCache(file)?.frontmatter?.previous_version ?? undefined;

		await app.fileManager.processFrontMatter(archived, (fm) => {
			fm.title = `${facts.title} (v${facts.version})`;
			fm.version = facts.version;
			fm.permanent = true;
			fm.publish = false;
			fm.slug = snapshotSlug(facts.slug, facts.version, date);
			fm.current_version = `[[${file.basename}]]`;
			if (previous) fm.previous_version = previous;
			else delete fm.previous_version;

			// **The rkeys must not survive the copy.** They address the *live*
			// item's records. A snapshot inheriting them would, on its first
			// publish, overwrite the very version it exists to preserve — and the
			// mirror alongside it. The snapshot is a new item and gets its own
			// rkeys when it is published.
			delete fm.rkey;
			delete fm.myhub_rkey;
			delete fm.note_rkey;
			// `published_at` stays: it is when *this version* first went out
			// (Mathew, 2026-12-17), and this copy is that version.
		});

		await app.fileManager.processFrontMatter(file, (fm) => {
			fm.version = facts.version + 1;
			fm.previous_version = `[[${relativeLink(settings, path)}]]`;
			// Holds the live version while the revision is written. Not a retraction.
			fm.publish = false;
			// The date moved to the archived copy; the new version gets its own
			// on its first publish.
			delete fm.published_at;
		});

		await reveal(app, archived, settings.openBeside);

		new Notice(
			`HubManager: v${facts.version} archived. This file is now v${facts.version + 1} and is held back from publishing.`,
		);

		// The version link that belongs in the *body* of the active file has to be
		// an absolute hub URL — a wikilink to an unpublished archive note does not
		// survive the markdown transform into something a reader can follow. It is
		// not written here because the hub's item URL pattern is still an open
		// question with the MyHub team. See "Why item_URL cannot be decided yet".
		if (settings.debug) {
			console.log("[hub-manager] snapshot written; body version link deferred", { path });
		}
	} catch (error) {
		console.error("[hub-manager] could not create the version", error);
		new Notice("HubManager: could not create the version — see the developer console");
	}
}

/**
 * Link text for the snapshot, shortened to `archive/<name>` where it sits under
 * the site folder — which is how the field set writes it, and how it reads.
 */
function relativeLink(settings: HubManagerSettings, path: string): string {
	const site = `${settings.siteFolder.replace(/\/+$/, "")}/`;
	const withoutExtension = path.replace(/\.md$/, "");
	return withoutExtension.startsWith(site) ? withoutExtension.slice(site.length) : withoutExtension;
}
