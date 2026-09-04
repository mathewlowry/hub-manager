/**
 * The hub's tag vocabulary.
 *
 * **These are not the vault's project tags, and the two cannot share a format.**
 * Project tags are Obsidian hashtags used to file a resource inside the vault —
 * `#busdev/atproto/2026pilot` means nothing to a reader — and a hashtag cannot
 * contain a space. Hub tags are reader-facing topic labels, and 279 of the 1,659
 * on the live hub *do* contain spaces: *social media*, *content strategy*,
 * *knowledge management*. So a hub tag is a plain string and its file is a plain
 * list.
 *
 * The file is `/hub/hub tags.md`, snapshotted from the hub itself. Its shape is
 * `- name (count)` lines under `## band` headings, and the count is what a
 * suggestion is ranked by — so that typing "soc" puts *social media* (460) above
 * *social capital* (3).
 */

import { App, TFile, normalizePath } from "obsidian";

/** One tag and how often the hub has used it. */
export interface HubTag {
	name: string;
	count: number;
}

/** `- social media (460)`, or `- social media` when a hand-added line omits the count. */
const TAG_LINE = /^\s*[-*]\s+(.+?)(?:\s+\((\d+)\))?\s*$/;

/** Where tags created from the tag field are appended. */
const ADDED_HEADING = "## Added since the snapshot";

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

	const tags: HubTag[] = [];
	const seen = new Set<string>();

	for (const line of text.split("\n")) {
		// Only list items count. Prose, headings and the frontmatter block are
		// all part of this file by design and none of them are tags.
		const match = TAG_LINE.exec(line);
		if (!match) continue;

		const name = stripMarkup(match[1]);
		if (!name || seen.has(name.toLowerCase())) continue;

		seen.add(name.toLowerCase());
		tags.push({ name, count: match[2] ? Number(match[2]) : 0 });
	}

	tags.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
	return tags;
}

/**
 * Add a tag to the file so the next item can pick it normally.
 *
 * Appended under its own heading rather than merged into the frequency bands:
 * those bands are a snapshot of the live hub, and a tag that has never been
 * published does not belong among counts it has not earned.
 *
 * Never throws — losing the write costs the vocabulary one entry, and failing
 * the command would cost the item.
 */
export async function appendHubTag(app: App, path: string, tag: string): Promise<void> {
	try {
		const file = app.vault.getAbstractFileByPath(normalizePath(path.trim()));
		if (!(file instanceof TFile)) return;

		await app.vault.process(file, (data) => {
			if (data.includes(ADDED_HEADING)) {
				return data.replace(ADDED_HEADING, `${ADDED_HEADING}\n\n- ${tag}`);
			}
			return `${data.replace(/\s*$/, "")}\n\n${ADDED_HEADING}\n\n- ${tag}\n`;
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
