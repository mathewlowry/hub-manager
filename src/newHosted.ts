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
 *
 * **The form is the edit modal's, with fewer rows** — creation is the subset;
 * see `itemForm.ts`. The one thing this command supplies that the edit command
 * must not is *defaults*: an unset Type here becomes the configured default,
 * which is correct at creation and a silent overwrite on an existing file.
 */

import { App, Modal, Notice, Setting } from "obsidian";
import { HubTag } from "./hubTags";
import { EMPTY_VALUES, ItemForm, ItemFormValues, formVocabulary, validate } from "./itemForm";
import { ensureFolder, reveal, uniquePath } from "./paths";
import { DEFAULT_HOSTED_TEMPLATE, fillTemplate, formatTags, loadTemplate } from "./template";
import { HubManagerSettings } from "./types";

class NewHostedModal extends Modal {
	private form!: ItemForm;

	constructor(
		app: App,
		private settings: HubManagerSettings,
		private vocabulary: HubTag[],
		private onSubmit: (values: ItemFormValues) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "New hosted item" });

		this.form = new ItemForm(this.app, contentEl, this.settings, this.vocabulary, {
			fields: ["title", "slug", "type", "description", "tags", "coverImage"],
			initial: {
				...EMPTY_VALUES,
				// Defaults belong to creation, and to creation only.
				type: "think",
				visibility: this.settings.defaultVisibility,
			},
			coverImageMode: "picker",
			// No file yet, so the configured site folder does the ranking work the
			// item's own folder will do once it exists.
			coverContext: { folder: this.settings.siteFolder, file: null },
			slugTracksTitle: true,
			slugLocked: false,
		});

		new Setting(contentEl).addButton((button) =>
			button
				.setButtonText("Create")
				.setCta()
				.onClick(() => {
					const values = this.form.getValues();

					const problem = validate(values, true);
					if (problem) {
						new Notice(`HubManager: ${problem}`);
						return;
					}

					if (this.settings.warnOnMissingSlug && !values.slug) {
						new Notice("HubManager: this item has no slug — its URL would follow its filename");
					}

					this.close();
					this.onSubmit(values);
				}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export async function newHostedItem(app: App, settings: HubManagerSettings): Promise<void> {
	const vocabulary = await formVocabulary(app, settings);

	new NewHostedModal(app, settings, vocabulary, (values) => {
		void create(app, settings, values);
	}).open();
}

async function create(
	app: App,
	settings: HubManagerSettings,
	values: ItemFormValues,
): Promise<void> {
	try {
		await ensureFolder(app, settings.siteFolder);

		const template = await loadTemplate(app, settings.hostedTemplatePath, DEFAULT_HOSTED_TEMPLATE);
		const body = fillTemplate(template, {
			title: values.title,
			type: values.type,
			visibility: values.visibility,
			tags: formatTags(values.tags),
			description: values.description,
			slug: values.slug,
			coverImage: values.coverImage,
		});

		const path = uniquePath(app, settings.siteFolder, values.title);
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
