/**
 * "Edit hub item" — everything an existing item carries, in one command.
 *
 * **One command rather than one per field.** An item is edited far more often
 * than it is created, and the alternative is a palette full of commands each of
 * which has to be remembered and found. This replaces "Edit hub tags", which
 * was this command with one row.
 *
 * **It closes a hole as well as consolidating.** "Hub it" writes `target_url`,
 * `author`, `site`, `source_published` and `coverImage` straight from the
 * source note without ever showing them, so a wrong author inherited from a
 * queue note could previously only be fixed by hand.
 *
 * **Why a command at all**, rather than typing in the note: the creation modal
 * is gone the moment the item exists, and the tag type-ahead offered on the
 * YAML needs the frontmatter rendered as text — which is *Editor → Properties
 * in document → Source*, a vault-wide permanent setting, not something the
 * edit-mode toggle switches per note. A command works in Live Preview, Source
 * mode and Reading view alike, and leaves the properties table exactly as
 * Obsidian draws it.
 */

import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { folderOf } from "./coverImage";
import { EMPTY_VALUES, ItemForm, ItemFormValues, FieldName, formVocabulary, validate } from "./itemForm";
import { HubTag } from "./hubTags";
import { isInside } from "./paths";
import { bodyImagesOf, findSourceNote, imageCandidates } from "./sourceImages";
import { HubManagerSettings, HubType } from "./types";

/** Frontmatter key for each form field. The form knows nothing about YAML. */
const KEYS: Record<FieldName, string> = {
	title: "title",
	type: "type",
	visibility: "visibility",
	description: "description",
	tags: "hub_tags",
	slug: "slug",
	coverImage: "coverImage",
	targetUrl: "target_url",
	author: "author",
	site: "site",
	sourcePublished: "source_published",
};

/** What the file says about itself. */
interface ItemState {
	values: ItemFormValues;
	/** `hosted`, `curated`, or empty when the file does not say. */
	source: string;
	/** A record exists. The rkey is the only proof; `publish: true` is not. */
	published: boolean;
}

function str(value: unknown): string {
	return typeof value === "string" ? value : "";
}

/**
 * Read the item.
 *
 * 🚨 **Nothing here falls back to a settings default.** An absent key arrives
 * as an empty string and is written back only if the user fills it in. The
 * identical line that is correct in a creation command — an unset Type becoming
 * `defaultType` — is a silent overwrite here. `visibility` is where that does
 * real damage: no command may change it as a side effect.
 */
export function readItemState(app: App, file: TFile, settings: HubManagerSettings): ItemState {
	const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};

	const tags = Array.isArray(fm.hub_tags)
		? fm.hub_tags.filter((t: unknown): t is string => typeof t === "string")
		: str(fm.hub_tags).trim()
			? [str(fm.hub_tags).trim()]
			: [];

	const type = str(fm.type).toLowerCase();

	// The folder is the fallback and never the authority: `source` is an explicit
	// field precisely so that a file moved by accident cannot silently change
	// what it claims to be. Reading it this way round keeps that true — a file
	// with no `source` at all gets the common fields and a warning, not a guess
	// written back.
	const source = ["hosted", "curated"].includes(str(fm.source).toLowerCase())
		? str(fm.source).toLowerCase()
		: isInside(file, settings.curatedFolder)
			? "curated"
			: isInside(file, settings.siteFolder)
				? "hosted"
				: "";

	return {
		values: {
			...EMPTY_VALUES,
			title: str(fm.title) || file.basename,
			type: (["like", "think", "do"].includes(type) ? type : "like") as HubType,
			visibility: str(fm.visibility),
			description: str(fm.description),
			tags,
			slug: str(fm.slug),
			coverImage: str(fm.coverImage),
			targetUrl: str(fm.target_url),
			author: str(fm.author),
			site: str(fm.site),
			sourcePublished: str(fm.source_published),
		},
		source,
		published: typeof fm.rkey === "string" || typeof fm.myhub_rkey === "string",
	};
}

/** Which rows this shape gets. */
function fieldsFor(source: string): FieldName[] {
	const common: FieldName[] = ["title", "type", "visibility", "description", "tags"];

	// Curated: the target metadata, and `coverImage` as a URL — someone else's
	// picture, pointed at and never copied.
	//
	// **It has a slug too** *(2026-09-05)*. A curated item never becomes a
	// `site.standard.document`, which is what `slug` was first introduced for —
	// but it does have a page on the hub at `/items/<slug>` like everything else,
	// and without a slug that address follows the title and moves when the title
	// is edited.
	if (source === "curated") {
		return [...common, "slug", "targetUrl", "author", "site", "sourcePublished", "coverImage"];
	}

	// Hosted: the slug is the address twice over — the hub page and the
	// standard.site path — and the cover image is a vault file the publisher
	// uploads as a blob.
	if (source === "hosted") return [...common, "slug", "coverImage"];

	// No `source`, so neither shape's fields can be offered honestly.
	return common;
}

class EditItemModal extends Modal {
	private form!: ItemForm;

	constructor(
		app: App,
		private settings: HubManagerSettings,
		private vocabulary: HubTag[],
		private file: TFile,
		private state: ItemState,
		/** Curated only: the source page's images, for the grid. */
		private candidates: string[],
		private onSubmit: (values: ItemFormValues, slugEditable: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "Edit hub item" });

		const fields = fieldsFor(this.state.source);

		this.form = new ItemForm(this.app, contentEl, this.settings, this.vocabulary, {
			fields,
			initial: this.state.values,
			coverImageMode: this.state.source === "hosted" ? "picker" : "url",
			coverContext: { folder: folderOf(this.file, this.settings.siteFolder), file: this.file },
			coverCandidates: this.candidates,
			// Never on an existing item: the slug is an address that happens to
			// resemble the title, not something derived from it. Retitling a
			// published post must not move it.
			slugTracksTitle: false,
			slugLocked: this.settings.lockSlugAfterPublish && this.state.published,
		});

		this.note(
			this.state.source
				? `${this.state.source === "hosted" ? "Hosted" : "Curated"} item. Its source and folder are not editable here.`
				: "This file has no source field, so only the fields common to both shapes are shown.",
		);

		// Said plainly rather than fixed. Writing only frontmatter is what makes
		// this safe; a command that rewrites prose is a different animal.
		this.note("Only frontmatter is written. A heading in the body keeps whatever it says.");

		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText("Save")
					.setCta()
					.onClick(() => {
						const values = this.form.getValues();
						const slugEditable = this.form.slugIsEditable();

						const problem = validate(values, fields.includes("slug") && slugEditable);
						if (problem) {
							new Notice(`HubManager: ${problem}`);
							return;
						}

						this.close();
						this.onSubmit(values, slugEditable);
					}),
			)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()));
	}

	private note(text: string): void {
		const el = this.contentEl.createEl("p", { text });
		el.style.fontSize = "var(--font-ui-smaller)";
		el.style.color = "var(--text-muted)";
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export async function editHubItem(app: App, settings: HubManagerSettings): Promise<void> {
	const file = app.workspace.getActiveFile();
	if (!file) return;

	const state = readItemState(app, file, settings);
	const vocabulary = await formVocabulary(app, settings);

	// A curated item doesn't record its source note, so it is found by URL.
	// No source note, or the grid switched off: the URL box alone, as before.
	let candidates: string[] = [];
	if (settings.showImageGrid && state.source === "curated") {
		const url = state.values.targetUrl;
		const sourceNote = findSourceNote(app, url, settings.hubRoot);
		if (sourceNote) {
			const fm = app.metadataCache.getFileCache(sourceNote)?.frontmatter;
			const sourceCover = typeof fm?.coverImage === "string" ? fm.coverImage : "";
			const body = await bodyImagesOf(app, sourceNote, url);
			candidates = imageCandidates(state.values.coverImage, [sourceCover, ...body], url);
		}
	}

	new EditItemModal(app, settings, vocabulary, file, state, candidates, (values, slugEditable) => {
		void write(app, file, state, values, slugEditable);
	}).open();
}

/**
 * Write back, touching only what the modal showed.
 *
 * **The emptying rule, so a save is never a surprise.** A field filled in is
 * written. A field left empty that the file never had is not added. A field the
 * user actually *cleared* — it held something, and now does not — has its key
 * removed, because that is what clearing a field means. A key that was already
 * empty is left exactly as it was, so opening the modal and pressing Save
 * changes nothing.
 *
 * `publish`, `rkey`, `myhub_rkey`, `published_at` and the versioning keys are
 * never in `fields`, so they are never touched: the gate stays a deliberate
 * act, the rkeys are the plugin's, and versioning belongs to "Create new
 * version".
 */
async function write(
	app: App,
	file: TFile,
	state: ItemState,
	values: ItemFormValues,
	slugEditable: boolean,
): Promise<void> {
	const fields = fieldsFor(state.source);

	try {
		await app.fileManager.processFrontMatter(file, (fm) => {
			for (const field of fields) {
				const key = KEYS[field];

				if (field === "tags") {
					if (values.tags.length > 0) fm[key] = values.tags;
					else if (state.values.tags.length > 0) delete fm[key];
					continue;
				}

				// A locked slug was never editable, so it is not rewritten — not
				// even with the same string, which would still be a write to the
				// one field whose job is to never change.
				if (field === "slug" && !slugEditable) continue;

				const next = values[field] as string;
				const before = state.values[field] as string;

				if (next) fm[key] = next;
				else if (before) delete fm[key];
			}
		});

		new Notice(`HubManager: ${file.basename} updated`);
	} catch (error) {
		console.error("[hub-manager] could not save the item", error);
		new Notice("HubManager: could not save the item — see the developer console");
	}
}

/**
 * Offered on any hub item.
 *
 * Not restricted to files that already carry the keys: an item missing half of
 * them is exactly the one you most want to open this on.
 */
export function canEditHubItem(app: App, settings: HubManagerSettings): boolean {
	const file = app.workspace.getActiveFile();
	if (!file || file.extension !== "md") return false;
	return isInside(file, settings.hubRoot);
}
