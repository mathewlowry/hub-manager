/**
 * Type-ahead for `hub_tags` while editing the frontmatter as text.
 *
 * The modal has a tag field; the file does not, and a hub item is edited far
 * more often than it is created. This adds the same vocabulary, with the same
 * ranking, to the editor itself.
 *
 * **It works on the YAML as text, not in the Properties panel.** Obsidian's
 * property editor is its own widget with no supported hook for a plugin to add
 * suggestions to; reaching into its DOM would work until the next release
 * quietly changed it. `EditorSuggest` is the supported surface, and it covers
 * frontmatter whenever the frontmatter is visible as text — in Source mode, or
 * in Live Preview with *Editor → Properties in document* set to **Source**.
 *
 * Both YAML shapes are handled, because both occur in practice: HubManager
 * writes a flow sequence, and Obsidian's property editor rewrites it into a
 * block list the moment it touches the file.
 */

import {
	App,
	Editor,
	EditorPosition,
	EditorSuggest,
	EditorSuggestContext,
	EditorSuggestTriggerInfo,
	TFile,
	prepareFuzzySearch,
} from "obsidian";
import { HubTag, loadHubTags, namesTag, scoreTag } from "./hubTags";
import { isNeverPublish } from "./neverPublish";
import { isInside } from "./paths";
import { HubManagerSettings } from "./types";

/** The frontmatter key this suggests for. */
const KEY = "hub_tags";

/** How many suggestions to build before the popover's own limit applies. */
const MAX_MATCHES = 50;

/** Which YAML shape the cursor is sitting in. */
type Shape = "block" | "flow";

export class HubTagSuggest extends EditorSuggest<HubTag> {
	private vocabulary: HubTag[] = [];
	private loaded = false;
	private shape: Shape = "block";
	/** The tags already in the note, not counting the one being typed. */
	private taken: string[] = [];

	constructor(
		app: App,
		private settings: () => HubManagerSettings,
	) {
		super(app);
	}

	/**
	 * Drop the cached vocabulary.
	 *
	 * Called when the tag list file changes — including when this plugin appends
	 * a tag created from the modal, so a tag invented a minute ago is offered
	 * here without reloading Obsidian.
	 */
	invalidate(): void {
		this.loaded = false;
	}

	onTrigger(
		cursor: EditorPosition,
		editor: Editor,
		file: TFile | null,
	): EditorSuggestTriggerInfo | null {
		// Cheapest checks first: this runs on every keypress.
		if (!file) return null;
		if (!isInside(file, this.settings().hubRoot)) return null;

		const frontmatterEnd = closingFence(editor);
		if (frontmatterEnd === null || cursor.line <= 0 || cursor.line >= frontmatterEnd) return null;

		const line = editor.getLine(cursor.line);
		const before = line.slice(0, cursor.ch);

		// `hub_tags: [one, two` — a flow sequence, which is what this plugin
		// writes. The query is whatever follows the last separator.
		const flow = new RegExp(`^${KEY}:\\s*\\[(.*)$`).exec(before);
		if (flow) {
			const afterSeparator = /(?:^|,)\s*([^,]*)$/.exec(flow[1]);
			const query = afterSeparator ? afterSeparator[1] : "";
			this.shape = "flow";
			return {
				start: { line: cursor.line, ch: cursor.ch - query.length },
				end: cursor,
				query: unquote(query),
			};
		}

		// `  - one` — a block list, which is what Obsidian rewrites it to. Only
		// valid when the nearest key above the cursor is ours: an identical list
		// item under `tags:` two lines up is a different vocabulary entirely.
		const item = /^\s*-\s*(.*)$/.exec(before);
		if (item && ownerKey(editor, cursor.line) === KEY) {
			this.shape = "block";
			return {
				start: { line: cursor.line, ch: cursor.ch - item[1].length },
				end: cursor,
				query: unquote(item[1]),
			};
		}

		return null;
	}

	async getSuggestions(context: EditorSuggestContext): Promise<HubTag[]> {
		if (!this.loaded) {
			const tags = await loadHubTags(this.app, this.settings().hubTagsPath);
			this.vocabulary = tags.filter((tag) => !isNeverPublish(tag.name, this.settings().neverPublishTags));
			this.loaded = true;
		}

		this.taken = chosenTags(context.editor, context.start, context.end);

		const query = context.query.trim();
		if (!query) {
			// An empty query on a fresh list item: offer the established tags
			// rather than nothing, since the vocabulary is already ranked by use.
			return this.vocabulary.filter((tag) => !this.isTaken(tag)).slice(0, MAX_MATCHES);
		}

		const score = prepareFuzzySearch(query);

		return this.vocabulary
			.map((tag) => ({ tag, result: scoreTag(score, tag) }))
			.filter((row) => row.result !== null)
			.sort((a, b) => (b.result?.score ?? 0) - (a.result?.score ?? 0) || b.tag.count - a.tag.count)
			.map((row) => row.tag)
			// Pickable ones first; the already-added ones after them.
			.sort((a, b) => Number(this.isTaken(a)) - Number(this.isTaken(b)))
			.slice(0, MAX_MATCHES);
	}

	/** Whether the note already lists this tag, by its name or an alias. */
	private isTaken(tag: HubTag): boolean {
		return this.taken.some((value) => namesTag(tag, value));
	}

	renderSuggestion(tag: HubTag, el: HTMLElement): void {
		if (this.isTaken(tag)) {
			el.createSpan({ text: `${tag.name} (already added)` }).style.opacity = "0.5";
			return;
		}
		el.createSpan({ text: tag.name });
		if (tag.count > 0) {
			el.createSpan({ text: `  (${tag.count})`, cls: "suggestion-note" });
		}
	}

	selectSuggestion(tag: HubTag): void {
		const context = this.context;
		if (!context || this.isTaken(tag)) return;

		context.editor.replaceRange(render(tag.name, this.shape), context.start, context.end);
		this.close();
	}
}

/**
 * The line holding the frontmatter's closing `---`, or null when the file has
 * no frontmatter.
 *
 * Read from the editor rather than the metadata cache: the cache lags a keypress
 * behind, and this decides whether to suggest at all.
 */
function closingFence(editor: Editor): number | null {
	if (editor.getLine(0).trim() !== "---") return null;

	// Frontmatter is short. Scanning a bounded window keeps this cheap even
	// though it runs on every keystroke.
	const limit = Math.min(editor.lastLine(), 60);
	for (let line = 1; line <= limit; line++) {
		if (editor.getLine(line).trim() === "---") return line;
	}
	return null;
}

/** The frontmatter key a block-list item belongs to. */
function ownerKey(editor: Editor, line: number): string | null {
	for (let i = line - 1; i >= 0; i--) {
		const text = editor.getLine(i);
		if (/^\s*-\s/.test(text)) continue;  // another item in the same list
		const key = /^([A-Za-z0-9_-]+):/.exec(text);
		return key ? key[1] : null;
	}
	return null;
}

/**
 * The `hub_tags` values already in the frontmatter, leaving out the text being
 * typed (from `start` to `end`). Read from the editor, which is never behind.
 */
function chosenTags(editor: Editor, start: EditorPosition, end: EditorPosition): string[] {
	const fence = closingFence(editor);
	if (fence === null) return [];

	const values: string[] = [];
	let inList = false;
	for (let i = 1; i < fence; i++) {
		let text = editor.getLine(i);
		if (i === start.line) text = text.slice(0, start.ch) + text.slice(end.ch);

		const key = new RegExp(`^${KEY}:(.*)$`).exec(text);
		if (key) {
			inList = true;
			values.push(...key[1].replace(/[[\]]/g, "").split(","));
			continue;
		}
		const item = /^\s*-\s*(.*)$/.exec(text);
		if (inList && item) values.push(item[1]);
		else inList = false;
	}
	return values.map(unquote).filter(Boolean);
}

/** Strip the quotes a partially typed value may already carry. */
function unquote(value: string): string {
	return value.trim().replace(/^["']/, "").replace(/["']$/, "");
}

/**
 * A tag as it should appear in the file.
 *
 * Quoted only where YAML needs it. A block-list item may contain spaces
 * unquoted — `- social media` is valid — but one beginning with `#` would be
 * read as a comment and the item would vanish, and a `: ` inside a value turns
 * it into a mapping. The hub's own vocabulary contains examples of both, so this
 * is not hypothetical.
 */
function render(name: string, shape: Shape): string {
	const needsQuotes = shape === "flow" || name.startsWith("#") || name.includes(": ");
	return needsQuotes ? `"${name.replace(/"/g, '\\"')}"` : name;
}
