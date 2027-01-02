/**
 * Obsidian markdown → GFM, plus the plain-text version a record also carries.
 *
 * Copied unchanged from obsidian-standard-site 0.6.0 (src/transform.ts and
 * src/plaintext.ts), https://github.com/SootyOwl/obsidian-standard-site
 * Copyright (c) 2025 SootyOwl. MIT licence: see LICENSE-obsidian-standard-site.
 *
 * What it does, confirmed on a real PDS by the throwaway-post test (2026-12-05):
 * `%%comments%%` removed, `==highlights==` → `<mark>`, `![[embeds]]` dropped
 * (HubManager 0.12.0 turns picture embeds into Markdown images *before* this
 * runs, in `publishing.ts`, so only embedded notes and missing pictures go),
 * callout titles bolded, and a `[[wikilink]]` becomes a markdown link when the
 * resolver knows the target — otherwise just its text. **Which targets the
 * resolver knows is HubManager's decision, not this file's**: see
 * `wikilinkResolver` in `publishing.ts`, which only ever resolves notes inside
 * the hosted folder and Overviews.
 */

export interface ResolvedWikilink {
	path: string;
	uri?: string;
}

export type WikilinkResolver = (target: string) => ResolvedWikilink | null;

export interface TransformResult {
	text: string;
	references: Array<{ uri: string }>;
}

export function transformObsidianMarkdown(
	markdown: string,
	resolveWikilink: WikilinkResolver,
): TransformResult {
	let result = markdown;
	const references: Array<{ uri: string }> = [];

	result = result.replace(/%%\n[\s\S]*?\n%%/g, "");
	result = result.replace(/%%.*?%%/g, "");
	result = result.replace(/==(.*?)==/g, "<mark>$1</mark>");
	result = result.replace(/!\[\[.*?\]\]/g, "");
	result = result.replace(/^(>\s*)\[!(\w+)\][^\S\n]*(.*)/gm, (_match, prefix, _type, title) => {
		return title ? `${prefix}**${title}**` : `${prefix}`;
	});
	result = result.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, target, display) => {
		const resolved = resolveWikilink(target);
		const text = display || target.split("/").pop() || target;
		if (resolved) {
			if (resolved.uri) {
				references.push({ uri: resolved.uri });
			}
			return `[${text}](${resolved.path})`;
		}
		return text;
	});

	return { text: result, references };
}

export function markdownToPlainText(markdown: string): string {
	let text = markdown;

	// Remove code blocks, keep content
	text = text.replace(/```[\w]*\n([\s\S]*?)```/g, "$1");

	// Remove headings markers
	text = text.replace(/^#{1,6}\s+/gm, "");

	// Remove images, keep alt text
	text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");

	// Remove links, keep text
	text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

	// Remove bold/italic
	text = text.replace(/\*\*\*(.*?)\*\*\*/g, "$1");
	text = text.replace(/\*\*(.*?)\*\*/g, "$1");
	text = text.replace(/\*(.*?)\*/g, "$1");

	// Remove inline code backticks
	text = text.replace(/`([^`]+)`/g, "$1");

	// Remove HTML tags (like <mark>)
	text = text.replace(/<[^>]+>/g, "");

	// Remove list markers
	text = text.replace(/^[\s]*[-*+]\s+/gm, "");
	text = text.replace(/^[\s]*\d+\.\s+/gm, "");

	// Remove blockquote markers
	text = text.replace(/^>\s?/gm, "");

	// Clean up extra blank lines
	text = text.replace(/\n{3,}/g, "\n\n");

	return text.trim();
}
