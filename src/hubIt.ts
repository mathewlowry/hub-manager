/**
 * "Hub it" — create a curated hub item from the current note.
 *
 * **The command is deliberately not called "hub this reading-queue item".** It
 * reads whatever recognised fields the current note happens to carry, fills what
 * it finds and prompts for the rest. Three things follow, all of them good: it
 * works on a reading-queue note because that note *happens* to carry those
 * fields, not because this plugin knows what a reading queue is; it works on any
 * note with a URL, and on no note at all; and HubManager is useful to someone
 * who has never heard of the reading-queue plugin. The dependency between the
 * two is a documented frontmatter vocabulary, not an API.
 *
 * **Only metadata crosses.** Title, URL, tags, author, site, date. The clipped
 * article body never travels into a hub item — queue notes hold full third-party
 * text, and that is the copyright guard. It is an explicit rule here, not an
 * emergent property of what happens to get copied.
 *
 * **And it never writes `publish: true`.** Publishing sweeps on `publish`, so a
 * newborn item flagged for release would go out regardless of where it sits.
 */

import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { HubTag, appendHubTag, loadHubTags } from "./hubTags";
import { ensureFolder, isInside, reveal, today, uniquePath } from "./paths";
import { DEFAULT_CURATED_TEMPLATE, fillTemplate, formatTags, loadTemplate } from "./template";
import { TagField } from "./tagField";
import { EMPTY_SOURCE, HUB_TYPES, HubManagerSettings, HubType, SourceFields } from "./types";

/**
 * Pull what a note offers.
 *
 * `target_url` falls back to `url`, and `source_published` to `published`,
 * because notes clipped before the 2026-09-03 rename carry the old keys and the
 * back catalogue is never migrated unless somebody deliberately does it.
 */
export function readSourceFields(app: App, file: TFile | null): SourceFields {
	if (!file) return { ...EMPTY_SOURCE };

	const cache = app.metadataCache.getFileCache(file);
	const fm = cache?.frontmatter;
	const str = (value: unknown): string => (typeof value === "string" ? value : "");

	const tags = Array.isArray(fm?.tags)
		? fm.tags.filter((t: unknown): t is string => typeof t === "string")
		: [];

	return {
		// The note's own title beats its filename: the filename has been through
		// safeFilename and may be truncated.
		title: str(fm?.title) || file.basename,
		targetUrl: str(fm?.target_url) || str(fm?.url),
		author: str(fm?.author),
		site: str(fm?.site),
		sourcePublished: str(fm?.source_published) || str(fm?.published),
		clipped: str(fm?.clipped),
		// `coverImage` and not `cover_image`: obsidian-standard-site hardcodes
		// that spelling, the same reason `publish` is not renameable either.
		coverImage: str(fm?.coverImage),
		projectTags: tags,
	};
}

class HubItModal extends Modal {
	private title: string;
	private type: HubType;
	private description = "";
	private tagField!: TagField;

	constructor(
		app: App,
		private settings: HubManagerSettings,
		private source: SourceFields,
		private vocabulary: HubTag[],
		private onSubmit: (result: { title: string; type: HubType; description: string; tags: string[] }) => void,
	) {
		super(app);
		this.title = source.title;
		this.type = settings.defaultType;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "Hub it" });

		new Setting(contentEl).setName("Title").addText((text) => {
			text.setValue(this.title).onChange((value) => (this.title = value));
			text.inputEl.style.width = "100%";
			window.setTimeout(() => text.inputEl.select(), 0);
		});

		new Setting(contentEl).setName("Type").addDropdown((drop) => {
			for (const [value, label] of Object.entries(HUB_TYPES)) drop.addOption(value, label);
			drop.setValue(this.type).onChange((value) => (this.type = value as HubType));
		});

		new Setting(contentEl)
			.setName("Description")
			.setDesc("One line, shown with the item. Optional.")
			.addText((text) => {
				text.onChange((value) => (this.description = value));
				text.inputEl.style.width = "100%";
			});

		const tagSetting = new Setting(contentEl).setName("Hub tags");
		tagSetting.settingEl.style.display = "block";
		this.tagField = new TagField(
			this.app,
			tagSetting.controlEl,
			() => this.vocabulary,
			() => this.settings.allowNewTags,
			(name) => {
				void appendHubTag(this.app, this.settings.hubTagsPath, name);
				this.vocabulary = [...this.vocabulary, { name, count: 0 }];
			},
		);

		// The source note's own tags are shown and never applied. They are the
		// vault's project tags — filing, not topic labels — and copying them into
		// a hub item publishes a filing system. Mapping one to the other is a
		// judgement, and a wrong guess ships publicly.
		if (this.source.projectTags.length > 0) {
			const note = contentEl.createEl("p", {
				text: `The source note's project tags: ${this.source.projectTags.join(", ")} — for reference. They are not hub tags and are not copied.`,
			});
			note.style.fontSize = "var(--font-ui-smaller)";
			note.style.color = "var(--text-muted)";
		}

		if (this.source.targetUrl) {
			const url = contentEl.createEl("p", { text: this.source.targetUrl });
			url.style.fontSize = "var(--font-ui-smaller)";
			url.style.color = "var(--text-muted)";
			url.style.wordBreak = "break-all";
		}

		new Setting(contentEl).addButton((button) =>
			button
				.setButtonText("Create")
				.setCta()
				.onClick(() => {
					if (!this.title.trim()) {
						new Notice("HubManager: the item needs a title");
						return;
					}
					this.close();
					this.onSubmit({
						title: this.title.trim(),
						type: this.type,
						description: this.description.trim(),
						tags: this.tagField.getTags(),
					});
				}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Run the command. */
export async function hubIt(
	app: App,
	settings: HubManagerSettings,
	// The right-clicked file, when the command came from a context menu. Without
	// it the command would read whatever tab happened to be active, which is not
	// necessarily the note under the cursor.
	target?: TFile,
): Promise<void> {
	const active = target ?? app.workspace.getActiveFile();
	const source = readSourceFields(app, active);
	const vocabulary = await loadHubTags(app, settings.hubTagsPath);

	new HubItModal(app, settings, source, vocabulary, (result) => {
		void createCuratedItem(app, settings, source, result, active);
	}).open();
}

async function createCuratedItem(
	app: App,
	settings: HubManagerSettings,
	source: SourceFields,
	result: { title: string; type: HubType; description: string; tags: string[] },
	sourceFile: TFile | null,
): Promise<void> {
	try {
		await ensureFolder(app, settings.curatedFolder);

		const template = await loadTemplate(
			app,
			settings.curatedTemplatePath,
			DEFAULT_CURATED_TEMPLATE,
		);

		const body = fillTemplate(template, {
			title: result.title,
			type: result.type,
			visibility: settings.defaultVisibility,
			tags: formatTags(result.tags),
			description: result.description,
			target_url: source.targetUrl,
			author: source.author,
			site: source.site,
			source_published: source.sourcePublished,
			// The date the resource entered the queue, not the date it was hubbed:
			// the item is the same resource, and the queue note already knows when
			// it arrived. Only a hub item with no source falls back to today.
			clipped: source.clipped || today(),
			coverImage: source.coverImage,
		});

		const path = uniquePath(app, settings.curatedFolder, result.title);
		const file = await app.vault.create(path, body);

		// Beside the note it came from, so the new item's metadata can be checked
		// against its source without switching panes. Meaningless when there was
		// no source note, so fall back to a normal tab.
		await reveal(app, file, settings.openBeside && !!sourceFile);

		new Notice(`HubManager: created ${file.basename}`);

		if (settings.debug) {
			console.log("[hub-manager] curated item created", { path, source, result });
		}
	} catch (error) {
		console.error("[hub-manager] could not create the curated item", error);
		new Notice("HubManager: could not create the item — see the developer console");
	}
}

/** True when the command should appear: any note that is not already a hub item. */
export function canHubIt(app: App, settings: HubManagerSettings, target?: TFile): boolean {
	const active = target ?? app.workspace.getActiveFile();
	if (!active || active.extension !== "md") return false;
	return !isInside(active, settings.hubRoot);
}
