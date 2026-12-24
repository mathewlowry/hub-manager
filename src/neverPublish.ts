/**
 * Never-publish tags: a note carrying one stays off the hub.
 *
 * The setting lists tag names (`busdev` by default). Each covers itself and
 * everything nested under it, so `busdev` also blocks `busdev/atproto/2026pilot`.
 * A note "carries" a tag when it's in its `tags` (frontmatter or in the text)
 * or in its `hub_tags`.
 *
 * Deliberately a setting and not a mark in the tag list file: the block must
 * hold even when that file is missing, mistyped or in the old format.
 *
 * Decided by Mathew, 2026-12-24: "everything tagged busdev and all its
 * descendents is private, never to be published."
 */

import { hashtagOf } from "./hubTags";

/** The setting's text as comparable names. */
export function parseNeverPublish(setting: string): string[] {
	return setting.split(",").map(comparable).filter(Boolean);
}

function comparable(tag: string): string {
	return hashtagOf(tag.trim().replace(/^#+/, "")).toLowerCase();
}

/** True when the tag is on the list, or nested under something that is. */
export function isNeverPublish(tag: string, setting: string): boolean {
	const name = comparable(tag);
	return parseNeverPublish(setting).some((blocked) => name === blocked || name.startsWith(`${blocked}/`));
}

/** A frontmatter tag value as a list, whichever YAML shape it arrived in. */
function asList(value: unknown): string[] {
	if (Array.isArray(value)) return value.map((v) => String(v));
	return typeof value === "string" ? value.split(",") : [];
}

/**
 * The first never-publish tag a note carries, or null. Takes the parts of
 * Obsidian's metadata cache it reads, so it can be tried outside Obsidian.
 */
export function neverPublishTagIn(
	cache: { frontmatter?: Record<string, unknown>; tags?: { tag: string }[] } | null | undefined,
	setting: string,
): string | null {
	const fm = cache?.frontmatter;
	const all = [
		...asList(fm?.tags),
		...asList(fm?.tag),
		...asList(fm?.hub_tags),
		...(cache?.tags ?? []).map((t) => t.tag),
	];
	const found = all.find((tag) => isNeverPublish(tag, setting));
	return found ? found.trim().replace(/^#+/, "") : null;
}
