/**
 * "New hosted item" — an empty item you are going to write yourself.
 *
 * **A command rather than a folder template, and the slug is the reason.** A
 * Templater template firing on anything created in `/hub/site/` would cost
 * nothing to set up, and it cannot generate a slug from the title. A hosted
 * item's URL derives from its slug, so a hand-typed slug is a hand-typed
 * mistake — in the one field whose whole job is to stay correct forever.
 *
 * So the modal generates the slug, shows it, and lets you edit it. Visible and
 * changeable at the one moment when changing it is free.
 */

import { App, Modal, Notice, Setting } from "obsidian";
import { HubTag, appendHubTag, loadHubTags } from "./hubTags";
import { ensureFolder, reveal, uniquePath } from "./paths";
import { isSlug, slugify } from "./slug";
import { DEFAULT_HOSTED_TEMPLATE, fillTemplate, formatTags, loadTemplate } from "./template";
import { TagField } from "./tagField";
import { HUB_TYPES, HubManagerSettings, HubType } from "./types";

class NewHostedModal extends Modal {
	private title = "";
	private slug = "";
	private type: HubType;
	private description = "";
	private tagField!: TagField;
	private slugEdited = false;
	private slugInput?: HTMLInputElement;

	constructor(
		app: App,
		private settings: HubManagerSettings,
		private vocabulary: HubTag[],
		private onSubmit: (result: {
			title: string;
			slug: string;
			type: HubType;
			description: string;
			tags: string[];
		}) => void,
	) {
		super(app);
		this.type = "think";
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "New hosted item" });

		new Setting(contentEl).setName("Title").addText((text) => {
			text.onChange((value) => {
				this.title = value;
				// The slug tracks the title until you touch it, and then stops. An
				// edited slug that silently reverts on the next keystroke is worse
				// than no generator at all.
				if (!this.slugEdited) {
					this.slug = slugify(value);
					if (this.slugInput) this.slugInput.value = this.slug;
				}
			});
			text.inputEl.style.width = "100%";
			window.setTimeout(() => text.inputEl.focus(), 0);
		});

		new Setting(contentEl)
			.setName("Slug")
			.setDesc("The item's address. Set now, because changing it later moves the page.")
			.addText((text) => {
				this.slugInput = text.inputEl;
				text.setValue(this.slug).onChange((value) => {
					this.slugEdited = true;
					this.slug = value.trim();
				});
				text.inputEl.style.width = "100%";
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

		new Setting(contentEl).addButton((button) =>
			button
				.setButtonText("Create")
				.setCta()
				.onClick(() => {
					if (!this.title.trim()) {
						new Notice("HubManager: the item needs a title");
						return;
					}
					if (this.settings.warnOnMissingSlug && !this.slug) {
						new Notice("HubManager: this item has no slug — its URL would follow its filename");
					}
					if (this.slug && !isSlug(this.slug)) {
						new Notice("HubManager: a slug is lower-case words joined by hyphens");
						return;
					}
					this.close();
					this.onSubmit({
						title: this.title.trim(),
						slug: this.slug,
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

export async function newHostedItem(app: App, settings: HubManagerSettings): Promise<void> {
	const vocabulary = await loadHubTags(app, settings.hubTagsPath);

	new NewHostedModal(app, settings, vocabulary, (result) => {
		void create(app, settings, result);
	}).open();
}

async function create(
	app: App,
	settings: HubManagerSettings,
	result: { title: string; slug: string; type: HubType; description: string; tags: string[] },
): Promise<void> {
	try {
		await ensureFolder(app, settings.siteFolder);

		const template = await loadTemplate(app, settings.hostedTemplatePath, DEFAULT_HOSTED_TEMPLATE);
		const body = fillTemplate(template, {
			title: result.title,
			type: result.type,
			visibility: settings.defaultVisibility,
			tags: formatTags(result.tags),
			description: result.description,
			slug: result.slug,
		});

		const path = uniquePath(app, settings.siteFolder, result.title);
		const file = await app.vault.create(path, body);

		// No source note to sit beside, so this always opens as a normal tab —
		// you are about to write in it, not compare it with anything.
		await reveal(app, file, false);
		new Notice(`HubManager: created ${file.basename}`);
	} catch (error) {
		console.error("[hub-manager] could not create the hosted item", error);
		new Notice("HubManager: could not create the item — see the developer console");
	}
}
