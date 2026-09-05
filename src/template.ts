/**
 * Rendering a hub item's file.
 *
 * The field set is one spec with three renderings — a hand-authored template,
 * this plugin, and the migration of old content — and three implementations of
 * one schema drift apart. The mitigation is that the shape lives in a vault
 * template where it can be read and changed without a rebuild, exactly as the
 * reading-queue plugin does it. `{{placeholders}}`, not Templater syntax:
 * Templater only runs when Obsidian inserts a template, and a plugin writing a
 * file directly cannot use one without depending on it.
 *
 * A missing or unreadable template falls back to the built-in below, so a
 * mistyped path degrades the note rather than losing the item.
 */

import { App, TFile, normalizePath } from "obsidian";

/** Fields the template quotes, so they must survive inside a YAML scalar. */
const QUOTED_FIELDS = ["title", "author", "site", "source_published", "description"];

const CONTROL_CHARS = new RegExp(
	"[" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + String.fromCharCode(127) + "]",
	"g",
);

/**
 * A curated item: the hub points at someone else's URL.
 *
 * **It carries a `slug`, and that was a correction** *(2026-09-05)*. The first
 * version had none, reasoning that the hub does not host the text so there is no
 * page to keep at a stable address. That conflated two URLs: the hub does not
 * host a curated item's *text*, but it does host a *page* for it, at
 * `/items/<slug>` like every other item. Without a slug that address is derived
 * from the title, so editing the title moves a live page — the exact failure a
 * slug prevents for hosted items. What a curated item still never has is a
 * `site` + `path` on standard.site; that is the other URL, and the one `slug`
 * was originally introduced for.
 *
 * **No article body**, ever: the clipped text of a
 * third party's article stays in the reading queue, and only metadata crosses.
 * **The body is empty apart from the heading, and that is the second draft.** The
 * first put an `[Original](…)` link and a `## Why this is here` prompt in it.
 * Both were scaffolding rather than content: the URL is already a field, so
 * repeating it in the body duplicates what anything rendering the item already
 * has, and the prompt got in the way — Mathew wrote his comment *above* the
 * heading meant to invite it. What you type here is the whole of your take on the
 * resource, with nothing competing with it.
 */
export const DEFAULT_CURATED_TEMPLATE = [
	"---",
	'title: "{{title}}"',
	"type: {{type}}",
	"source: curated",
	"visibility: {{visibility}}",
	"publish: false",
	"hub_tags: {{tags}}",
	'description: "{{description}}"',
	"slug: {{slug}}",
	"target_url: {{target_url}}",
	'author: "{{author}}"',
	'site: "{{site}}"',
	'source_published: "{{source_published}}"',
	"coverImage: {{coverImage}}",
	"clipped: {{clipped}}",
	"---",
	"",
	"# {{title}}",
	"",
	"",
].join("\n");

/**
 * A hosted item: the hub holds the text.
 *
 * `slug` is set at creation and never changes, because the URL must not. That is
 * the whole reason this is a command rather than a folder template — a template
 * cannot generate a slug from the title, and a hand-typed slug is a hand-typed
 * mistake.
 *
 * **`coverImage` here is a vault path, and in the curated template it is a URL.**
 * One key, two types, following `source`: a hosted item's picture is the
 * author's own and the record wants a blob uploaded from a vault image, while a
 * curated item points at a picture belonging to whoever published the resource.
 * See the field set, invariant 7.
 */
export const DEFAULT_HOSTED_TEMPLATE = [
	"---",
	'title: "{{title}}"',
	"type: {{type}}",
	"source: hosted",
	"visibility: {{visibility}}",
	"publish: false",
	"hub_tags: {{tags}}",
	'description: "{{description}}"',
	"slug: {{slug}}",
	"coverImage: {{coverImage}}",
	"version: 1",
	"---",
	"",
	"# {{title}}",
	"",
	"",
].join("\n");

/** Read a template from the vault, or fall back to the built-in one. */
export async function loadTemplate(
	app: App,
	path: string,
	fallback: string,
): Promise<string> {
	const trimmed = path.trim();
	if (!trimmed) return fallback;

	const file = app.vault.getAbstractFileByPath(normalizePath(trimmed));
	if (!(file instanceof TFile)) return fallback;

	try {
		const text = await app.vault.read(file);
		return text.trim() ? text : fallback;
	} catch {
		return fallback;
	}
}

/**
 * Substitute `{{name}}` placeholders in a single pass.
 *
 * One pass, not one replace per field, so a value that itself looks like a
 * placeholder is never re-substituted. Frontmatter values are escaped for a
 * double-quoted YAML scalar: a stray quote in the body is cosmetic, whereas
 * frontmatter that fails to parse is invisible to Bases, to Dataview, and to
 * anything that reads the item back.
 */
export function fillTemplate(template: string, fields: Record<string, string>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => {
		if (!(name in fields)) return whole;
		return QUOTED_FIELDS.includes(name) ? escapeYaml(fields[name]) : fields[name];
	});
}

/** Make a value safe inside a double-quoted YAML scalar. */
export function escapeYaml(value: string): string {
	return value
		.replace(/\\/g, "\\\\")
		.replace(/"/g, '\\"')
		.replace(CONTROL_CHARS, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * Tags as a YAML flow sequence, for the `hub_tags` field.
 *
 * **Not `tags`.** That key is one of Obsidian's built-in properties, typed as
 * Tags: it rejects a space, a dot or a plus, which rules out 298 of the 1,661
 * tags on the live hub, and anything written there would also join the
 * vault-wide tag index alongside the project tags. See `hub item field set.md`.
 *
 * Quoted individually because a hub tag may contain spaces, commas or a colon —
 * *social media*, *product/market fit* — and an unquoted flow sequence would
 * silently mangle them.
 */
export function formatTags(tags: string[]): string {
	const clean = tags.map((t) => t.trim()).filter(Boolean);
	if (clean.length === 0) return "[]";
	return `[${clean.map((t) => `"${escapeYaml(t)}"`).join(", ")}]`;
}
