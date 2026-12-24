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
 * **Only metadata crosses.** Title, URL, public tags, author, site, date. The clipped
 * article body never travels into a hub item — queue notes hold full third-party
 * text, and that is the copyright guard. It is an explicit rule here, not an
 * emergent property of what happens to get copied.
 *
 * **And it never writes `publish: true`.** Publishing sweeps on `publish`, so a
 * newborn item flagged for release would go out regardless of where it sits.
 */

import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { HubTag, prefillTags } from "./hubTags";
import { EMPTY_VALUES, ItemForm, ItemFormValues, formVocabulary, validate } from "./itemForm";
import { neverPublishTagIn } from "./neverPublish";
import { ensureFolder,isInside, reveal, today, uniquePath } from "./paths";
import { slugify } from "./slug";
import { bodyImagesOf, imageCandidates } from "./sourceImages";
import { DEFAULT_CURATED_TEMPLATE, fillTemplate, formatTags, loadTemplate } from "./template";
import { EMPTY_SOURCE, HubManagerSettings, SourceFields } from "./types";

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
	private form!: ItemForm;

	constructor(
		app: App,
		private settings: HubManagerSettings,
		private source: SourceFields,
		private vocabulary: HubTag[],
		/** The source page's images; a grid row appears when there are 2 or more. */
		private candidates: string[],
		private onSubmit: (values: ItemFormValues) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "Hub it" });

		// The main image is chosen here only when there is a choice to make.
		// With one image or none, it crosses from the source note as before.
		const withGrid = this.settings.showImageGrid && this.candidates.length >= 2;

		// The source note's public tags start in the tag field (Mathew, 2026-12-20).
		// The vocabulary has no private or replaced tags, so filing tags never
		// arrive here; you can still remove any before creating the item.
		const { matched, unmatched } = prefillTags(this.vocabulary, this.source.projectTags);

		// Four rows of the edit modal's form. The target metadata this command
		// carries across — URL, author, site, date, cover image — is not shown
		// here: it comes from the source note rather than from you, and "Edit hub
		// item" is where it is corrected once the item exists.
		this.form = new ItemForm(this.app, contentEl, this.settings, this.vocabulary, {
			fields: withGrid
				? ["title", "slug", "type", "description", "tags", "coverImage"]
				: ["title", "slug", "type", "description", "tags"],
			initial: {
				...EMPTY_VALUES,
				title: this.source.title,
				// Generated from the title the note arrived with, then tracking it
				// until you touch the field — same as "New hosted item".
				slug: slugify(this.source.title),
				// A default, and defaults belong to creation.
				type: this.settings.defaultType,
				visibility: this.settings.defaultVisibility,
				tags: matched,
				// What the item gets unless the grid changes it.
				coverImage: this.source.coverImage,
			},
			coverImageMode: "url",
			coverCandidates: this.candidates,
			coverContext: { folder: this.settings.curatedFolder, file: null },
			slugTracksTitle: true,
			slugLocked: false,
		});

		// Say which of the note's tags were left behind: private filing tags,
		// replaced ones, workflow tags like `readme`, or anything not in the
		// vocabulary. Until 2026-12-20 none were copied; now the public ones are.
		const leftOut = unmatched.filter((t) => t.toLowerCase() !== "readme");
		if (leftOut.length > 0) {
			const note = contentEl.createEl("p", {
				text: `Not carried over from the note: ${leftOut.join(", ")} (private, replaced, or not in the tag list).`,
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
					const values = this.form.getValues();

					const problem = validate(values, true);
					if (problem) {
						new Notice(`HubManager: ${problem}`);
						return;
					}

					if (this.settings.warnOnMissingSlug && !values.slug) {
						new Notice("HubManager: this item has no slug — its hub URL would follow its title");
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
	// Refused outright, not just stripped of the tag: the new item wouldn't
	// carry it, so nothing would stop that item being published later.
	const blocked = active ? neverPublishTagIn(app.metadataCache.getFileCache(active), settings.neverPublishTags) : null;
	if (blocked) {
		new Notice(`HubManager: not hubbed, because this note is tagged ${blocked}, which is never published.`);
		return;
	}
	const source = readSourceFields(app, active);
	const vocabulary = await formVocabulary(app, settings);
	const candidates = settings.showImageGrid
		? imageCandidates(source.coverImage, await bodyImagesOf(app, active, source.targetUrl), source.targetUrl)
		: [];

	new HubItModal(app, settings, source, vocabulary, candidates, (values) => {
		void createCuratedItem(app, settings, source, values, active);
	}).open();
}

async function createCuratedItem(
	app: App,
	settings: HubManagerSettings,
	source: SourceFields,
	values: ItemFormValues,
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
			title: values.title,
			type: values.type,
			visibility: values.visibility,
			tags: formatTags(values.tags),
			description: values.description,
			// The item's address on the hub — `/items/<slug>`. Not a
			// `site.standard.document` path: a curated item never becomes one.
			slug: values.slug,
			target_url: source.targetUrl,
			author: source.author,
			site: source.site,
			source_published: source.sourcePublished,
			// The date the resource entered the queue, not the date it was hubbed:
			// the item is the same resource, and the queue note already knows when
			// it arrived. Only a hub item with no source falls back to today.
			clipped: source.clipped || today(),
			// The grid's choice when it was shown; otherwise the source's, carried
			// through the form's initial values unchanged.
			coverImage: values.coverImage,
		});

		const path = uniquePath(app, settings.curatedFolder, values.title);
		const file = await app.vault.create(path, body);

		// Beside the note it came from, so the new item's metadata can be checked
		// against its source without switching panes. Meaningless when there was
		// no source note, so fall back to a normal tab.
		await reveal(app, file, settings.openBeside && !!sourceFile);

		new Notice(`HubManager: created ${file.basename}`);

		if (settings.debug) {
			console.log("[hub-manager] curated item created", { path, source, values });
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
