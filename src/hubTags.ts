/**
 * The hub's tag vocabulary.
 *
 * **Two file formats are read.**
 *
 * - **The tagset** (`/tagset.md`, from 2026-12-20): the vault's one tag
 *   vocabulary, shared with the reading queue. One bullet per tag, the name in
 *   backticks so it can hold spaces: `` - `social media` (460) — definition ``.
 *   Indented lines beneath may say `private` (filing only: never offered here),
 *   `replaced by: …` (not for new items: never offered here), `alias: a, b`
 *   (other spellings the type-ahead also matches), plus `yes:` / `no:` examples
 *   and `same as:` that this plugin doesn't need.
 * - **The old hub tags list** (`/hub/hub tags.md`): `- name (count)` lines.
 *   Kept so the setting can point at either file while the two machines move
 *   over.
 *
 * The count ranks suggestions, so that typing "soc" puts *social media* (460)
 * above *social capital* (3).
 *
 * Until 2026-12-20 the reading queue's project tags were a separate vocabulary
 * in a separate format. Nested hub tags (a slash means nesting, as in Obsidian)
 * removed the format gap, and the two now share the tagset, with `private`
 * keeping filing tags out of anything published.
 */

import { App, TFile, normalizePath } from "obsidian";

/** One tag, how often the hub has used it, and its other spellings. */
export interface HubTag {
	name: string;
	count: number;
	aliases: string[];
}

/** Tagset head line: `` - `name` (count) — definition ``. */
const TAGSET_HEAD = /^[-*+]\s+`([^`]+)`(?:\s+\((\d+)\))?/;
/** Old list line: `- social media (460)`, or `- social media` when hand-added. */
const TAG_LINE = /^\s*[-*]\s+(.+?)(?:\s+\((\d+)\))?\s*$/;

/** Where tags created from the tag field are appended. */
const ADDED_HEADING = "## Added since the snapshot";

/**
 * The vault hashtag for a tag name: accents stripped, each run of spaces, dots
 * or `+` turned into one hyphen, slashes kept. `content strategy` →
 * `content-strategy`. The reading queue tags clips with these.
 */
export function hashtagOf(name: string): string {
	return name
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[\s.+]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.replace(/-*\/-*/g, "/");
}

/**
 * Read the vocabulary, most-used first.
 *
 * A missing or unreadable file is not an error: it means an empty vocabulary,
 * and with `allowNewTags` on you can still type tags and build one up. Failing
 * the command instead would make a mistyped path look like a broken plugin.
 */
export async function loadHubTags(app: App, path: string): Promise<HubTag[]> {
	const trimmed = path.trim();
	if (!trimmed) return [];

	const file = app.vault.getAbstractFileByPath(normalizePath(trimmed));
	if (!(file instanceof TFile)) return [];

	let text: string;
	try {
		text = await app.vault.read(file);
	} catch {
		return [];
	}

	return parseHubTags(text);
}

/** The parsing half of `loadHubTags`, separate so it can be tried outside Obsidian. */
export function parseHubTags(text: string): HubTag[] {
	const lines = text.split(/\r?\n/);
	const tagset = lines.some((line) => TAGSET_HEAD.test(line));

	const tags: (HubTag & { hidden: boolean })[] = [];
	const seen = new Set<string>();
	const privateNames: string[] = [];
	let current: (HubTag & { hidden: boolean }) | null = null;
	let inFrontmatter = false;

	lines.forEach((line, index) => {
		// The file's own frontmatter `tags:` list (type/reference, …) is not
		// vocabulary. Before 2026-12-20 the old parser offered those two as tags.
		if (line.trim() === "---" && (index === 0 || inFrontmatter)) {
			inFrontmatter = !inFrontmatter;
			return;
		}
		if (inFrontmatter) return;

		if (tagset) {
			const head = TAGSET_HEAD.exec(line);
			if (head) {
				const name = head[1].trim();
				if (!name || seen.has(name.toLowerCase())) {
					current = null;
					return;
				}
				seen.add(name.toLowerCase());
				current = { name, count: head[2] ? Number(head[2]) : 0, aliases: [], hidden: false };
				tags.push(current);
				return;
			}
			if (!/^\s/.test(line)) {
				// Prose, headings: indented lines below them belong to no tag.
				if (line.trim()) current = null;
				return;
			}
			if (!current) return;

			const field = /^\s*[-*+]?\s*(private|replaced by|alias)\b\s*:?\s*(.*)$/i.exec(line);
			if (!field) return;
			const kind = field[1].toLowerCase();
			if (kind === "alias") {
				current.aliases.push(
					...field[2]
						.split(",")
						.map((a) => a.trim())
						.filter(Boolean),
				);
			} else {
				current.hidden = true;
				if (kind === "private") privateNames.push(current.name.toLowerCase());
			}
			return;
		}

		// Old format: only list items count. Prose and headings are part of the
		// file by design and none of them are tags.
		const match = TAG_LINE.exec(line);
		if (!match) return;

		const name = stripMarkup(match[1]);
		if (!name || seen.has(name.toLowerCase())) return;

		seen.add(name.toLowerCase());
		tags.push({ name, count: match[2] ? Number(match[2]) : 0, aliases: [], hidden: false });
	});

	// `private` covers everything nested under the tag too (`replaced by` doesn't:
	// a replaced parent can have children that are still in use).
	const underPrivate = (name: string) =>
		privateNames.some((parent) => name.toLowerCase().startsWith(`${parent}/`));

	return tags
		.filter((tag) => !tag.hidden && !underPrivate(tag.name))
		.map(({ name, count, aliases }) => ({ name, count, aliases }))
		.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Score a tag against a fuzzy matcher: the best of its name and its aliases,
 * so typing "socmed" finds *social media* if that's one of its aliases.
 */
export function scoreTag(
	score: (text: string) => { score: number } | null,
	tag: HubTag,
): { score: number } | null {
	let best = score(tag.name);
	for (const alias of tag.aliases) {
		const result = score(alias);
		if (result && (!best || result.score > best.score)) best = result;
	}
	return best;
}

/** True when `text` is a tag's name or one of its aliases, case ignored. */
export function namesTag(tag: HubTag, text: string): boolean {
	const lower = text.toLowerCase();
	return tag.name.toLowerCase() === lower || tag.aliases.some((a) => a.toLowerCase() === lower);
}

/**
 * The hub tags a source note's own tags stand for, in the note's order.
 *
 * The reading queue tags a clip with vault hashtags (`content-strategy`); each
 * is matched back to the tag whose name gives that hashtag (*content strategy*).
 * The vocabulary passed in has already lost its `private` and `replaced` tags,
 * so filing tags are never pre-filled. Anything that matches nothing is left
 * out and reported separately by the caller.
 *
 * Decided by Mathew, 2026-12-20: "If those tags include public tags, they
 * should be prefilled in the item created if/when I later decide to Hub it."
 */
export function prefillTags(vocabulary: HubTag[], noteTags: string[]): { matched: string[]; unmatched: string[] } {
	const byHashtag = new Map<string, string>();
	for (const tag of vocabulary) {
		byHashtag.set(hashtagOf(tag.name).toLowerCase(), tag.name);
		for (const alias of tag.aliases) {
			const key = hashtagOf(alias).toLowerCase();
			if (!byHashtag.has(key)) byHashtag.set(key, tag.name);
		}
	}

	const matched: string[] = [];
	const unmatched: string[] = [];
	for (const raw of noteTags) {
		const bare = raw.replace(/^#/, "").trim();
		if (!bare) continue;
		const name = byHashtag.get(bare.toLowerCase());
		if (name) {
			if (!matched.includes(name)) matched.push(name);
		} else {
			unmatched.push(bare);
		}
	}
	return { matched, unmatched };
}

/**
 * Add a tag to the file so the next item can pick it normally.
 *
 * Appended under its own heading rather than merged into the frequency bands:
 * those bands are a snapshot of the live hub, and a tag that has never been
 * published does not belong among counts it has not earned. Written in
 * whichever format the file already uses.
 *
 * Never throws — losing the write costs the vocabulary one entry, and failing
 * the command would cost the item.
 */
export async function appendHubTag(app: App, path: string, tag: string): Promise<void> {
	try {
		const file = app.vault.getAbstractFileByPath(normalizePath(path.trim()));
		if (!(file instanceof TFile)) return;

		await app.vault.process(file, (data) => {
			const isTagset = data.split(/\r?\n/).some((line) => TAGSET_HEAD.test(line));
			const entry = isTagset ? `- \`${tag}\`` : `- ${tag}`;
			if (data.includes(ADDED_HEADING)) {
				return data.replace(ADDED_HEADING, `${ADDED_HEADING}\n\n${entry}`);
			}
			return `${data.replace(/\s*$/, "")}\n\n${ADDED_HEADING}\n\n${entry}\n`;
		});
	} catch (error) {
		console.error("[hub-manager] could not append hub tag", tag, error);
	}
}

/** Drop the bold/italic/link markup a hand-edited line might carry. */
function stripMarkup(raw: string): string {
	return raw
		.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*_`]/g, "")
		.trim();
}
