/**
 * The tag field: type-ahead over the hub vocabulary, with chips.
 *
 * **Type-ahead rather than a dropdown, and that choice does real work.** The
 * vocabulary is 1,659 tags. A dropdown that size is unusable, and the obvious
 * fix — showing only tags above some minimum use count — would have cut a
 * thousand perfectly good tags to work around the control. Type-ahead makes the
 * long tail free: nothing is listed until you have typed something that matches
 * it. So the whole vocabulary stays available and the counts are used only to
 * *rank* what surfaces first.
 *
 * Obsidian supplies the component. `AbstractInputSuggest` attaches a suggestion
 * popover to an input, and `prepareFuzzySearch` does the matching, so this looks
 * and behaves like every other suggestion field in the app rather than like a
 * plugin's idea of one.
 */

import { AbstractInputSuggest, App, prepareFuzzySearch } from "obsidian";
import { HubTag, namesTag, scoreTag } from "./hubTags";

/** Either an existing tag, or the offer to create what was typed. */
type Suggestion =
	| { kind: "existing"; tag: HubTag }
	/** Matches, but is already a chip: shown so it doesn't look like a fault. */
	| { kind: "taken"; name: string }
	| { kind: "create"; name: string };

class TagSuggest extends AbstractInputSuggest<Suggestion> {
	constructor(
		app: App,
		input: HTMLInputElement,
		private vocabulary: () => HubTag[],
		private chosen: () => string[],
		private allowNew: () => boolean,
		private blocked: (name: string) => boolean,
		private onPick: (name: string, isNew: boolean) => void,
	) {
		super(app, input);
	}

	protected getSuggestions(query: string): Suggestion[] {
		const text = query.trim();
		if (!text) return [];

		const taken = new Set(this.chosen().map((t) => t.toLowerCase()));
		const score = prepareFuzzySearch(text);

		const found = this.vocabulary()
			// Name or alias: typing an old spelling still finds the tag, and picking
			// it gives the tag's own name.
			.map((tag) => ({ tag, result: scoreTag(score, tag) }))
			.filter((row) => row.result !== null)
			// Fuzzy score first, then how established the tag is. Ranking by count
			// alone would bury an exact match for a rare tag; ranking by score
			// alone makes "soc" a coin toss between 460 uses and 3.
			.sort((a, b) => (b.result?.score ?? 0) - (a.result?.score ?? 0) || b.tag.count - a.tag.count)
			.map((row) => row.tag);

		// Pickable ones first; the already-added ones after them.
		const matches = found
			.filter((tag) => !taken.has(tag.name.toLowerCase()))
			.slice(0, 50)
			.map((tag): Suggestion => ({ kind: "existing", tag }));
		for (const tag of found) if (taken.has(tag.name.toLowerCase())) matches.push({ kind: "taken", name: tag.name });
		// A chip that isn't in the list file still counts when typed exactly.
		if (taken.has(text.toLowerCase()) && !found.some((tag) => tag.name.toLowerCase() === text.toLowerCase()))
			matches.push({ kind: "taken", name: text });

		const exact = this.vocabulary().some((tag) => namesTag(tag, text));
		if (this.allowNew() && !exact && !taken.has(text.toLowerCase()) && !this.blocked(text)) {
			matches.push({ kind: "create", name: text });
		}

		return matches;
	}

	renderSuggestion(value: Suggestion, el: HTMLElement): void {
		if (value.kind === "create") {
			// The label is the whole guard against a typo becoming a permanent
			// public tag: it makes creating one a visible, deliberate act rather
			// than a side effect of pressing Enter. A confirmation step on top
			// would tax every new idea to catch a rare slip.
			el.createSpan({ text: `Create tag: ${value.name}`, cls: "mod-complex" });
			return;
		}

		if (value.kind === "taken") {
			el.createSpan({ text: `${value.name} (already added)` }).style.opacity = "0.5";
			return;
		}

		el.createSpan({ text: value.tag.name });
		if (value.tag.count > 0) {
			el.createSpan({ text: `  (${value.tag.count})`, cls: "suggestion-note" });
		}
	}

	selectSuggestion(value: Suggestion): void {
		if (value.kind === "taken") return;
		this.onPick(
			value.kind === "create" ? value.name : value.tag.name,
			value.kind === "create",
		);
		this.setValue("");
		this.close();
	}
}

/** A chips-plus-input tag field, rendered into a container. */
export class TagField {
	private tags: string[] = [];
	private chipsEl: HTMLElement;
	private input: HTMLInputElement;

	constructor(
		app: App,
		container: HTMLElement,
		private vocabulary: () => HubTag[],
		private allowNew: () => boolean,
		blocked: (name: string) => boolean,
		private onCreate: (name: string) => void,
		initial: string[] = [],
	) {
		this.tags = [...initial];
		this.chipsEl = container.createDiv({ cls: "hub-manager-chips" });
		this.chipsEl.style.display = "flex";
		this.chipsEl.style.flexWrap = "wrap";
		this.chipsEl.style.gap = "4px";
		this.chipsEl.style.marginBottom = "6px";

		this.input = container.createEl("input", { type: "text" });
		this.input.placeholder = "Start typing a tag…";
		this.input.style.width = "100%";

		new TagSuggest(
			app,
			this.input,
			this.vocabulary,
			() => this.tags,
			this.allowNew,
			blocked,
			(name, isNew) => {
				this.add(name);
				if (isNew) this.onCreate(name);
			},
		);

		// Backspace on an empty field removes the last chip. Standard behaviour
		// for this shape of control, and it saves reaching for the mouse.
		this.input.addEventListener("keydown", (event) => {
			if (event.key === "Backspace" && this.input.value === "" && this.tags.length > 0) {
				event.preventDefault();
				this.tags.pop();
				this.renderChips();
			}
		});

		// Chips for whatever the item already carries, so editing starts from the
		// current state rather than from an empty field that would replace it.
		this.renderChips();
	}

	getTags(): string[] {
		return [...this.tags];
	}

	private add(name: string): void {
		const clean = name.trim();
		if (!clean) return;
		if (this.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) return;
		this.tags.push(clean);
		this.renderChips();
	}

	private renderChips(): void {
		this.chipsEl.empty();
		for (const tag of this.tags) {
			const chip = this.chipsEl.createSpan({ cls: "hub-manager-chip" });
			chip.style.padding = "2px 8px";
			chip.style.borderRadius = "10px";
			chip.style.background = "var(--background-modifier-hover)";
			chip.style.fontSize = "var(--font-ui-smaller)";
			chip.createSpan({ text: tag });

			const remove = chip.createSpan({ text: " ×" });
			remove.style.cursor = "pointer";
			remove.style.opacity = "0.6";
			remove.onclick = () => {
				this.tags = this.tags.filter((t) => t !== tag);
				this.renderChips();
			};
		}
	}
}
