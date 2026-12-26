/**
 * The words and links of a curated item's records (batch 2c).
 *
 * Plan: `projects/MyHub/planning/HubManager publishing - batch 2c curated items plan.md`.
 * Pure functions, no Obsidian, so a script can check them.
 */

import { hashtagsFor, NOTE_LIMIT } from "./cards";

/**
 * The link with `utm_` tracking codes removed (Mathew, 2026-12-26): Semble
 * groups cards by address. Returns "" when it isn't a web address. Without a
 * tracking code the address comes back exactly as written.
 */
export function cleanUrl(value: string): string {
	const url = value.trim();
	if (!/^https?:\/\/\S+$/i.test(url)) return "";
	const hashAt = url.indexOf("#");
	const hash = hashAt === -1 ? "" : url.slice(hashAt);
	const rest = hashAt === -1 ? url : url.slice(0, hashAt);
	const queryAt = rest.indexOf("?");
	if (queryAt === -1) return url;
	const parts = rest.slice(queryAt + 1).split("&");
	const kept = parts.filter((part) => !/^utm_/i.test(part));
	if (kept.length === parts.length) return url;
	return `${rest.slice(0, queryAt)}${kept.length ? `?${kept.join("&")}` : ""}${hash}`;
}

function bytes(text: string): number {
	return new TextEncoder().encode(text).length;
}

/**
 * The commentary's Markdown as the note card's plain text. Semble shows the
 * text as it is, so the shape has to survive: blank lines, bullets (nested ones
 * indented) and quotations, which get quotation marks in place of `>`.
 * (`markdownToPlainText` drops bullets and `>`; found 2026-12-26.)
 */
export function noteCardPlainText(markdown: string): string {
	let text = markdown.replace(/\r\n/g, "\n");
	text = text.replace(/```[\w-]*\n([\s\S]*?)```/g, "$1");
	text = text.replace(/^#{1,6}[ \t]+/gm, "");
	text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
	text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
	text = text.replace(/<[^>\n]+>/g, "");
	text = text.replace(/`([^`\n]+)`/g, "$1");

	// Bullets first, so a `*` bullet isn't taken for italics.
	text = text.replace(/^([ \t]*)[-*+][ \t]+/gm, (_m, indent: string) => (indent.replace(/\t/g, "    ").length >= 2 ? "    ◦ " : "• "));

	text = text.replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, "$1");
	text = text.replace(/\*(?=\S)([^*\n]*?\S)\*/g, "$1");
	// Underscores only at the edge of a word, so names like a_b keep theirs.
	text = text.replace(/(?<![\p{L}\p{N}_])(_{1,2})(?=\S)([^\n]*?\S)\1(?![\p{L}\p{N}_])/gu, "$2");
	// Italic punctuation left behind by copying, e.g. `_"._`.
	text = text.replace(/_(["'”’.,;:!?…]+)_/g, "$1");

	text = text.replace(/(?:^>.*(?:\n|$))+/gm, (block) => {
		const quoted = block.replace(/^>[> \t]*/gm, "").trim();
		if (!quoted) return "";
		const marked = /^["“]/.test(quoted) ? quoted : `“${quoted}”`;
		return `${marked}${block.endsWith("\n") ? "\n" : ""}`;
	});

	return text.replace(/\n{3,}/g, "\n\n").trim();
}

export interface NoteCardText {
	text: string;
	/** True when the commentary was cut to fit. */
	cut: boolean;
}

/**
 * The note card: the commentary as plain text, then the hashtags. Too long for
 * Semble's lexicon (bytes), the commentary is cut and the hashtags stay.
 */
export function curatedNoteText(commentary: string, tags: string[], limit: number = NOTE_LIMIT): NoteCardText {
	let hashtags = "";
	for (const hashtag of hashtagsFor(tags)) {
		const next = hashtags ? `${hashtags} ${hashtag}` : hashtag;
		if (bytes(next) > limit) break;
		hashtags = next;
	}

	const body = commentary.trim();
	const join = (part: string) => [part, hashtags].filter(Boolean).join("\n\n");
	if (bytes(join(body)) <= limit) return { text: join(body), cut: false };

	// By code point, so an accented letter or emoji is never split.
	const room = limit - bytes(hashtags) - bytes("\n\n") - bytes("…");
	let kept = "";
	let used = 0;
	for (const char of body) {
		used += bytes(char);
		if (used > room) break;
		kept += char;
	}
	const atWord = kept.replace(/\s+\S*$/, "");
	const shortened = (atWord.length > kept.length / 2 ? atWord : kept).trimEnd();
	return { text: join(shortened ? `${shortened}…` : ""), cut: true };
}
