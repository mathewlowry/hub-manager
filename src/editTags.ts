/**
 * "Edit hub tags" — the tag field, on an item that already exists.
 *
 * **Why this exists.** Tags were reachable in two places, and both had a
 * condition attached: the creation modal, which is gone the moment the item
 * exists, and type-ahead in the YAML, which needs the frontmatter rendered as
 * text. That second condition turned out to be a *permanent* setting rather
 * than something an edit-mode toggle switches — so the choice was raw YAML at
 * the top of every note forever, or no suggestions on an existing item.
 *
 * A command sidesteps the whole question. It works in Live Preview, in Source
 * mode and in Reading view, with the properties table left exactly as Obsidian
 * renders it, because it never touches the editor at all: it reads and writes
 * frontmatter directly.
 */

import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { HubTag, appendHubTag, loadHubTags } from "./hubTags";
import { isInside } from "./paths";
import { TagField } from "./tagField";
import { HubManagerSettings } from "./types";

/** The frontmatter key. Deliberately not `tags`; see the field set. */
const KEY = "hub_tags";

/** Tags currently on a file, as strings. */
function currentTags(app: App, file: TFile): string[] {
	const value = app.metadataCache.getFileCache(file)?.frontmatter?.[KEY];
	if (Array.isArray(value)) return value.filter((t): t is string => typeof t === "string");
	// A single unbracketed value is legal YAML and reads back as a string.
	return typeof value === "string" && value.trim() ? [value.trim()] : [];
}

class EditTagsModal extends Modal {
	private field!: TagField;

	constructor(
		app: App,
		private settings: HubManagerSettings,
		private vocabulary: HubTag[],
		private initial: string[],
		private onSubmit: (tags: string[]) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "Hub tags" });

		const setting = new Setting(contentEl);
		setting.settingEl.style.display = "block";
		this.field = new TagField(
			this.app,
			setting.controlEl,
			() => this.vocabulary,
			() => this.settings.allowNewTags,
			(name) => {
				void appendHubTag(this.app, this.settings.hubTagsPath, name);
				this.vocabulary = [...this.vocabulary, { name, count: 0 }];
			},
			this.initial,
		);

		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText("Save")
					.setCta()
					.onClick(() => {
						this.close();
						this.onSubmit(this.field.getTags());
					}),
			)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export async function editHubTags(app: App, settings: HubManagerSettings): Promise<void> {
	const file = app.workspace.getActiveFile();
	if (!file) return;

	const vocabulary = await loadHubTags(app, settings.hubTagsPath);

	new EditTagsModal(app, settings, vocabulary, currentTags(app, file), (tags) => {
		void write(app, file, tags);
	}).open();
}

async function write(app: App, file: TFile, tags: string[]): Promise<void> {
	try {
		// `processFrontMatter` rather than a text rewrite: it is Obsidian's own
		// serialiser, so the result is the shape Obsidian would have written and
		// the rest of the frontmatter is left exactly as it was.
		await app.fileManager.processFrontMatter(file, (fm) => {
			if (tags.length > 0) fm[KEY] = tags;
			else delete fm[KEY];
		});
		new Notice(`HubManager: ${tags.length} tag${tags.length === 1 ? "" : "s"} saved`);
	} catch (error) {
		console.error("[hub-manager] could not save the tags", error);
		new Notice("HubManager: could not save the tags — see the developer console");
	}
}

/**
 * Offered on any hub item.
 *
 * Not restricted to files that already carry the key: an item that has no tags
 * yet is exactly the one you most want to add some to.
 */
export function canEditHubTags(app: App, settings: HubManagerSettings): boolean {
	const file = app.workspace.getActiveFile();
	if (!file || file.extension !== "md") return false;
	return isInside(file, settings.hubRoot);
}
