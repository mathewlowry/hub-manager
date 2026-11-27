/**
 * The images a source note offers as a curated item's main image.
 *
 * **Where they come from.** The source note's `coverImage` (the page's own
 * preview image) and the images in its body, which a clipper keeps as
 * Markdown or HTML images. Only their *addresses* are read: the body text never
 * travels into a hub item, so "only metadata crosses" still holds.
 *
 * **No network here.** This file reads the vault and nothing else. The grid
 * that shows the candidates is where remote images get loaded (Mathew's call,
 * 2026-11-27).
 *
 * **No file-extension test.** Some image addresses have none — Cosmik's blog
 * serves `…/api/atproto_images?…` — so a candidate is anything in image
 * syntax with an http(s) address. The grid drops what fails to load.
 */

import { App, TFile } from "obsidian";
import { isInside } from "./paths";

/** At most this many candidates: a grid of forty thumbnails helps nobody. */
export const MAX_CANDIDATES = 12;

const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
const HTML_IMAGE = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi;

/** Make an address absolute against the page it came from; null if unusable. */
function resolveUrl(raw: string, base: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	try {
		const url = base ? new URL(trimmed, base) : new URL(trimmed);
		return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
	} catch {
		return null;
	}
}

/** Image addresses in a note's text, in the order they appear. */
export function imageUrlsIn(text: string, base: string): string[] {
	const found: { index: number; url: string }[] = [];

	for (const pattern of [MARKDOWN_IMAGE, HTML_IMAGE]) {
		pattern.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = pattern.exec(text)) !== null) {
			const url = resolveUrl(match[1], base);
			if (url) found.push({ index: match.index, url });
		}
	}

	return found.sort((a, b) => a.index - b.index).map((f) => f.url);
}

/**
 * The grid's candidates: the current image first, then the body's, deduplicated
 * and capped. The current one is kept even if the body doesn't contain it,
 * because it is what the item has now.
 */
export function imageCandidates(current: string, bodyImages: string[], base: string): string[] {
	const out: string[] = [];
	const add = (raw: string) => {
		const url = resolveUrl(raw, base);
		if (url && !out.includes(url)) out.push(url);
	};

	if (current) add(current);
	for (const url of bodyImages) add(url);

	return out.slice(0, MAX_CANDIDATES);
}

/** The body images of a note, read from the vault. Never writes. */
export async function bodyImagesOf(app: App, file: TFile | null, base: string): Promise<string[]> {
	if (!file) return [];
	try {
		return imageUrlsIn(await app.vault.cachedRead(file), base);
	} catch (error) {
		console.error("[hub-manager] could not read the source note's images", error);
		return [];
	}
}

/**
 * The note a curated item came from, found by its URL.
 *
 * A curated item doesn't record its source note, so "Edit hub item" looks for
 * a note outside the hub whose `target_url` (or the older `url`) matches. When
 * a resource was clipped twice, the most recently modified note wins.
 */
export function findSourceNote(app: App, targetUrl: string, hubRoot: string): TFile | null {
	if (!targetUrl) return null;

	let best: TFile | null = null;
	for (const file of app.vault.getMarkdownFiles()) {
		if (isInside(file, hubRoot)) continue;
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		const url = typeof fm?.target_url === "string" ? fm.target_url : typeof fm?.url === "string" ? fm.url : "";
		if (url !== targetUrl) continue;
		if (!best || file.stat.mtime > best.stat.mtime) best = file;
	}
	return best;
}
