/**
 * Tag records: the hub's tags, published as a vocabulary.
 *
 * Each tag on a published item, and each of its parents, gets an
 * `org.hypercerts.vocab.tag` record (Hypercerts' lexicon, used as it is).
 * Plan: `projects/MyHub/planning/tagsets - publishing a tag vocabulary.md`.
 *
 * Only the name, definition, aliases, parent and status leave the vault. `yes:`
 * and `no:` examples and use counts are never sent, and `private` and
 * never-publish tags get no record at all.
 *
 * Pure functions, no Obsidian, so a script can check them.
 */

export const TAG_COLLECTION = "org.hypercerts.vocab.tag";
const CATEGORY = "topic";
const DESCRIPTION_GRAPHEMES = 1000;
const NAME_LIMIT = 200;
const KEY_LIMIT = 120;
const ALIAS_LIMIT = 50;

export interface VocabEntry {
	name: string;
	definition: string;
	aliases: string[];
	private: boolean;
	replacedBy: string;
}

export interface Vocabulary {
	byName: Map<string, VocabEntry>;
	byAlias: Map<string, VocabEntry>;
}

const HEAD = /^[-*+]\s+`([^`]+)`(?:\s+\(\d+\))?\s*(?:[—–:-]+\s*(.*))?$/;
const FIELD = /^\s*[-*+]?\s*(private|alias|replaced by|same as|yes|no)\b\s*(?::\s*(.*))?$/i;

/** The tagset file, or null when the text isn't in that format. */
export function parseVocabulary(text: string): Vocabulary | null {
	const byName = new Map<string, VocabEntry>();
	let current: VocabEntry | null = null;
	let inFrontmatter = false;

	text.split(/\r?\n/).forEach((line, index) => {
		if (line.trim() === "---" && (index === 0 || inFrontmatter)) {
			inFrontmatter = !inFrontmatter;
			return;
		}
		if (inFrontmatter || !line.trim()) return;

		if (!/^\s/.test(line)) {
			const head = HEAD.exec(line.trim());
			current = null;
			if (!head) return;
			const name = head[1].trim();
			if (!name || byName.has(name.toLowerCase())) return;
			current = { name, definition: (head[2] ?? "").trim(), aliases: [], private: false, replacedBy: "" };
			byName.set(name.toLowerCase(), current);
			return;
		}
		if (!current) return;

		const field = FIELD.exec(line);
		const kind = field?.[1].toLowerCase();
		const value = (field?.[2] ?? "").trim();
		if (kind === "private" && !value) current.private = true;
		else if (kind === "alias" && value) current.aliases.push(...value.split(",").map((a) => a.trim()).filter(Boolean));
		else if (kind === "replaced by" && value) current.replacedBy = value;
		else if ((kind === "yes" || kind === "no" || kind === "same as") && value) return;
		else {
			const more = line.replace(/^\s*(?:[-*+]\s+)?/, "").trim();
			current.definition = current.definition ? `${current.definition} ${more}` : more;
		}
	});

	if (!byName.size) return null;
	const byAlias = new Map<string, VocabEntry>();
	for (const entry of byName.values()) for (const alias of entry.aliases) byAlias.set(alias.toLowerCase(), entry);
	return { byName, byAlias };
}

export interface PlannedTag {
	name: string;
	key: string;
	rkey: string;
	definition: string;
	aliases: string[];
	/** The parent's name, when the parent gets a record too. */
	parent: string;
	/** The replacement's name, when this tag is replaced and the replacement is public. */
	replacedBy: string;
	replaced: boolean;
}

/** The record key part for a tag: the Semble hashtag rule, lower case. */
export function tagKey(name: string): string {
	return name
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "-")
		.replace(/-{2,}/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, KEY_LIMIT);
}

/** Wikilinks would name notes in the vault: keep only the words shown. */
function plainDefinition(text: string): string {
	const plain = text.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1").trim();
	// Counted in code points, never more generous than the lexicon's graphemes.
	const chars = Array.from(plain);
	return chars.length <= DESCRIPTION_GRAPHEMES ? plain : `${chars.slice(0, DESCRIPTION_GRAPHEMES - 1).join("")}…`;
}

/**
 * The records an item's tags call for, parents before children and a
 * replacement before the tag it replaces. `blocked` says a tag is never-publish.
 */
export function planTags(tags: string[], vocabulary: Vocabulary, blocked: (name: string) => boolean): PlannedTag[] {
	const planned = new Map<string, PlannedTag>();
	const seenKeys = new Set<string>();
	const visiting = new Set<string>();

	const find = (name: string) => vocabulary.byName.get(name.toLowerCase()) ?? vocabulary.byAlias.get(name.toLowerCase());

	/** Adds the tag (parents first) and returns its name, or "" when it mustn't go out. */
	const add = (raw: string): string => {
		const parts = (find(raw.trim())?.name ?? raw.trim()).split("/").map((p) => p.trim()).filter(Boolean);
		let parent = "";
		for (let depth = 1; depth <= parts.length; depth++) {
			const path = parts.slice(0, depth).join("/");
			const entry = find(path);
			const name = (entry?.name ?? path).slice(0, NAME_LIMIT);
			// `private` and never-publish cover everything nested below.
			if (entry?.private || blocked(path) || blocked(name)) return "";
			const id = name.toLowerCase();
			if (!planned.has(id) && !visiting.has(id)) {
				visiting.add(id);
				const replacedBy = entry?.replacedBy ? add(entry.replacedBy) : "";
				const key = tagKey(name);
				if (key && !seenKeys.has(key)) {
					seenKeys.add(key);
					planned.set(id, {
						name,
						key,
						rkey: `${CATEGORY}.${key}`,
						definition: plainDefinition(entry?.definition ?? ""),
						aliases: (entry?.aliases ?? []).slice(0, ALIAS_LIMIT),
						parent,
						replacedBy,
						replaced: !!entry?.replacedBy,
					});
				}
				visiting.delete(id);
			}
			parent = planned.has(id) ? planned.get(id)!.name : "";
		}
		return parent;
	};

	for (const tag of tags) add(tag);
	return [...planned.values()];
}

export interface Ref {
	uri: string;
	cid: string;
}

export function buildTagRecord(tag: PlannedTag, createdAt: string, parent?: Ref, replacement?: Ref): Record<string, unknown> {
	return {
		$type: TAG_COLLECTION,
		category: CATEGORY,
		key: tag.key,
		name: tag.name,
		...(tag.definition ? { description: tag.definition } : {}),
		...(tag.aliases.length ? { aliases: tag.aliases } : {}),
		...(parent ? { broader: [{ uri: parent.uri, cid: parent.cid }] } : {}),
		status: tag.replaced ? "deprecated" : "accepted",
		...(replacement ? { supersededBy: { uri: replacement.uri, cid: replacement.cid } } : {}),
		createdAt,
	};
}

/** The same record, whatever order the PDS returns its fields in. */
export function sameRecord(a: unknown, b: unknown): boolean {
	const stable = (value: unknown): string =>
		JSON.stringify(value, (_key, v) =>
			v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y))) : v,
		);
	return stable(a) === stable(b);
}
