/**
 * The one form behind three commands.
 *
 * **The edit modal is the superset; the creation modals are subsets of it.**
 * Not the other way round, and that ordering is the whole structural point.
 * "Hub it" collects four fields and writes five more it never shows — a wrong
 * author inherited from a queue note could only be fixed by hand. "Edit hub
 * item" shows everything an item may carry, so the creation modals are simply
 * this form with fewer rows switched on.
 *
 * 🚨 **The rule that separates editing from creating: every control
 * initialises from what it is given, and this form never reads a settings
 * default.** At creation an unset Type falling back to `defaultType` is
 * correct; in an edit modal the identical line silently rewrites what is
 * already in the file. `visibility` is where that does real damage — the field
 * set's invariant 4 says no command changes it as a side effect, and a modal
 * showing "public" because it failed to read "private" breaks that in the
 * quietest way available. So the *command* supplies initial values: defaults on
 * create, parsed frontmatter on edit. This file has no opinion.
 */

import { App, Setting } from "obsidian";
import { CoverImageContext, CoverImageField } from "./coverImage";
import { HubTag, appendHubTag, loadHubTags } from "./hubTags";
import { isNeverPublish } from "./neverPublish";
import { isSlug, slugify } from "./slug";
import { TagField } from "./tagField";
import { HUB_TYPES, HubManagerSettings, HubType } from "./types";

export type FieldName =
	| "title"
	| "type"
	| "visibility"
	| "description"
	| "tags"
	| "slug"
	| "coverImage"
	| "targetUrl"
	| "author"
	| "site"
	| "sourcePublished";

export interface ItemFormValues {
	title: string;
	type: HubType;
	visibility: string;
	description: string;
	tags: string[];
	slug: string;
	coverImage: string;
	targetUrl: string;
	author: string;
	site: string;
	sourcePublished: string;
}

export const EMPTY_VALUES: ItemFormValues = {
	title: "",
	type: "like",
	visibility: "",
	description: "",
	tags: [],
	slug: "",
	coverImage: "",
	targetUrl: "",
	author: "",
	site: "",
	sourcePublished: "",
};

export interface ItemFormOptions {
	/** Which rows to render, in this order. Anything absent is never written. */
	fields: FieldName[];
	/** Starting values. From the file when editing, from settings when creating. */
	initial: ItemFormValues;
	/** A picker for a hosted item, a plain URL box for a curated one. */
	coverImageMode: "picker" | "url";
	coverContext: CoverImageContext;
	/** Curated only: the source page's images, offered as a grid when 2 or more. */
	coverCandidates?: string[];
	/** The slug follows the title until touched. Creation only — see below. */
	slugTracksTitle: boolean;
	/**
	 * Show the slug read-only, with an unlock.
	 *
	 * Editing a slug before publication is free; afterwards it moves a live
	 * page. The command decides when this applies; the form only draws it.
	 */
	slugLocked: boolean;
}

/** Renders the rows and holds their current values. */
export class ItemForm {
	private values: ItemFormValues;
	private tagField?: TagField;
	private coverField?: CoverImageField;
	private slugInput?: HTMLInputElement;
	private slugEdited = false;
	private slugUnlocked = false;

	constructor(
		private app: App,
		private container: HTMLElement,
		private settings: HubManagerSettings,
		private vocabulary: HubTag[],
		private options: ItemFormOptions,
	) {
		this.values = { ...options.initial, tags: [...options.initial.tags] };

		for (const field of options.fields) this.render(field);
	}

	/** What the modal should write. Tags are copied; nothing else is shared. */
	getValues(): ItemFormValues {
		return {
			...this.values,
			title: this.values.title.trim(),
			description: this.values.description.trim(),
			slug: this.values.slug.trim(),
			tags: this.tagField ? this.tagField.getTags() : [...this.values.tags],
			coverImage: this.coverField ? this.coverField.getValue() : this.values.coverImage,
			targetUrl: this.values.targetUrl.trim(),
			author: this.values.author.trim(),
			site: this.values.site.trim(),
			sourcePublished: this.values.sourcePublished.trim(),
		};
	}

	/** True when the slug shown is the one that will be written. */
	slugIsEditable(): boolean {
		return !this.options.slugLocked || this.slugUnlocked;
	}

	private render(field: FieldName): void {
		switch (field) {
			case "title":
				return this.text("Title", "", "title", (input) => {
					window.setTimeout(() => input.select(), 0);
				});

			case "type":
				return this.typeRow();

			case "visibility":
				return this.visibilityRow();

			case "description":
				return this.text("Description", "One line, shown with the item. Optional.", "description");

			case "tags":
				return this.tagRow();

			case "slug":
				return this.slugRow();

			case "coverImage":
				this.coverField = new CoverImageField(
					this.app,
					this.container,
					this.options.coverImageMode,
					this.values.coverImage,
					this.options.coverContext,
					this.options.coverCandidates ?? [],
				);
				return;

			case "targetUrl":
				return this.text("Original URL", "Where the resource itself lives.", "targetUrl");

			case "author":
				return this.text("Author", "Of the original.", "author");

			case "site":
				return this.text("Site", "Publication or domain.", "site");

			case "sourcePublished":
				return this.text("Published", "The original's publication date.", "sourcePublished");
		}
	}

	/** One text row bound to one string field. */
	private text(
		name: string,
		desc: string,
		key: "title" | "description" | "targetUrl" | "author" | "site" | "sourcePublished",
		andThen?: (input: HTMLInputElement) => void,
	): void {
		new Setting(this.container)
			.setName(name)
			.setDesc(desc)
			.addText((text) => {
				text.setValue(this.values[key]).onChange((value) => {
					this.values[key] = value;
					if (key === "title") this.retrackSlug(value);
				});
				text.inputEl.style.width = "100%";
				andThen?.(text.inputEl);
			});
	}

	private typeRow(): void {
		new Setting(this.container).setName("Type").addDropdown((drop) => {
			for (const [value, label] of Object.entries(HUB_TYPES)) drop.addOption(value, label);
			drop.setValue(this.values.type).onChange((value) => (this.values.type = value as HubType));
		});
	}

	/**
	 * `visibility` is a string, never a boolean — an audience identifier slots
	 * into the same field when permissioned data arrives.
	 *
	 * So the dropdown offers the two legal values today **plus whatever the file
	 * already says**, which is how an unrecognised value survives being looked
	 * at. A dropdown that silently replaced it would be exactly the side effect
	 * invariant 4 forbids.
	 */
	private visibilityRow(): void {
		const current = this.values.visibility.trim();
		const choices = ["public", "private"];
		if (current && !choices.includes(current)) choices.push(current);

		new Setting(this.container)
			.setName("Visibility")
			.setDesc("Who the item is for. Nothing enforces it yet; it never gates publishing.")
			.addDropdown((drop) => {
				if (!current) drop.addOption("", "(not set)");
				for (const value of choices) drop.addOption(value, value);
				drop.setValue(current).onChange((value) => (this.values.visibility = value));
			});
	}

	private tagRow(): void {
		const setting = new Setting(this.container).setName("Hub tags");
		setting.settingEl.style.display = "block";

		this.tagField = new TagField(
			this.app,
			setting.controlEl,
			() => this.vocabulary,
			() => this.settings.allowNewTags,
			(name) => isNeverPublish(name, this.settings.neverPublishTags),
			(name) => {
				void appendHubTag(this.app, this.settings.hubTagsPath, name);
				this.vocabulary = [...this.vocabulary, { name, count: 0, aliases: [] }];
			},
			this.values.tags,
		);
	}

	private slugRow(): void {
		const locked = this.options.slugLocked;

		const setting = new Setting(this.container)
			.setName("Slug")
			.setDesc(
				locked
					? "This item has been published: its slug is its live address. Changing it moves the page and breaks every link to it."
					: "The item's address. Set now, because changing it later moves the page.",
			);

		setting.addText((text) => {
			this.slugInput = text.inputEl;
			text.setValue(this.values.slug).onChange((value) => {
				this.slugEdited = true;
				this.values.slug = value.trim();
			});
			text.inputEl.style.width = "100%";
			text.inputEl.readOnly = locked;
			if (locked) text.inputEl.style.opacity = "0.6";
		});

		// **Generating a slug is always one click away, even where it does not
		// generate itself.** On an existing item the slug must not follow the
		// title — retitling a published post cannot be allowed to move it — but
		// an item that has *no* slug then leaves you hand-typing the one field
		// whose whole purpose is to not be hand-typed. A button, rather than
		// auto-filling: it stays a deliberate act, so nothing is written into a
		// file that had nothing there.
		if (!locked) {
			setting.addButton((button) =>
				button
					.setButtonText("From title")
					.setTooltip("Generate a slug from the current title")
					.onClick(() => {
						this.slugEdited = true;
						this.values.slug = slugify(this.values.title);
						if (this.slugInput) this.slugInput.value = this.values.slug;
					}),
			);
		}

		if (locked) {
			setting.addButton((button) =>
				button.setButtonText("Unlock").onClick(() => {
					this.slugUnlocked = true;
					if (this.slugInput) {
						this.slugInput.readOnly = false;
						this.slugInput.style.opacity = "1";
						this.slugInput.focus();
					}
					button.buttonEl.remove();
				}),
			);
		}
	}

	/**
	 * The slug follows the title until you touch it, and then stops.
	 *
	 * Creation only. On an existing item the slug is an address that happens to
	 * resemble the title, not a thing derived from it — retitling a published
	 * post must not move it.
	 */
	private retrackSlug(title: string): void {
		if (!this.options.slugTracksTitle || this.slugEdited) return;
		this.values.slug = slugify(title);
		if (this.slugInput) this.slugInput.value = this.values.slug;
	}
}

/** Load the tag vocabulary a form needs. */
export async function formVocabulary(app: App, settings: HubManagerSettings): Promise<HubTag[]> {
	const tags = await loadHubTags(app, settings.hubTagsPath);
	return tags.filter((tag) => !isNeverPublish(tag.name, settings.neverPublishTags));
}

/**
 * Shared validation, so every command rejects the same things.
 *
 * **A rejection names the fix.** "A slug is lower-case words joined by hyphens"
 * states the rule and leaves you to apply it by hand, to a string you have
 * probably just pasted from the title — so the message carries what that string
 * should have been, and the modal has a button that writes it.
 */
export function validate(values: ItemFormValues, wantsSlug: boolean): string | null {
	if (!values.title) return "the item needs a title";
	if (wantsSlug && values.slug && !isSlug(values.slug)) {
		const suggestion = slugify(values.slug) || slugify(values.title);
		return suggestion
			? `a slug is lower-case words joined by hyphens — try "${suggestion}", or press "From title"`
			: 'a slug is lower-case words joined by hyphens — or press "From title"';
	}
	return null;
}
