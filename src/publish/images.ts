/**
 * Pictures inside the text: batch 2b, step 3.
 *
 * Each `![[picture.png]]` in a hosted note is uploaded to the PDS (shrunk to
 * fit, like the cover), listed in the item's sidecar (`images`), and written
 * into the published text as an ordinary Markdown image pointing at the
 * picture on the PDS, so any reader shows it.
 *
 * Why the sidecar: a PDS keeps an uploaded picture only while some record
 * points at it. The document points at it by web address only, which doesn't
 * count; the sidecar holds the picture itself (checked 2026-12-17: kept 3+
 * hours with only a sidecar pointing at it).
 *
 * Trade-off (plan, step 3): the link names the PDS (eurosky.social today). If
 * the account ever moved, the links would be rewritten on the next publish;
 * the sidecar keeps the pictures, so nothing is lost.
 *
 * Pure functions, no Obsidian, so a script can check them.
 */

export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];

/** The lexicon's limit (`ai.myhub.defs#itemFields.images`). */
export const MAX_IMAGES = 50;

export interface ImageEmbed {
	/** The embed exactly as written, e.g. `![[diagram.png|300]]`. */
	raw: string;
	/** What's inside before any `|`, e.g. `diagram.png`. */
	target: string;
	/** Alt text, when the part after `|` is words rather than a size. */
	alt: string;
}

const EMBED = /!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;

function isImageTarget(target: string): boolean {
	const ext = target.trim().split(".").pop()?.toLowerCase() ?? "";
	return IMAGE_EXTENSIONS.includes(ext);
}

/** A size such as `300` or `300x200`, which Obsidian accepts after `|`. */
function isSize(text: string): boolean {
	return /^\s*\d+(\s*x\s*\d+)?\s*$/i.test(text);
}

/** Picture embeds in the text, in order. Embedded notes are not pictures. */
export function findImageEmbeds(body: string): ImageEmbed[] {
	const found: ImageEmbed[] = [];
	EMBED.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = EMBED.exec(body)) !== null) {
		const target = match[1].trim();
		if (!isImageTarget(target)) continue;
		const after = (match[2] ?? "").trim();
		found.push({ raw: match[0], target, alt: after && !isSize(after) ? after : "" });
	}
	return found;
}

/** The address of a picture on the PDS that holds it. */
export function blobUrl(pdsUrl: string, did: string, cid: string): string {
	return `${pdsUrl.replace(/\/+$/, "")}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${encodeURIComponent(cid)}`;
}

/** Placeholder address, swapped for the real one after the upload. */
export function placeholderUrl(index: number): string {
	return `hubmanager-image:${index}`;
}

/** Characters that would break `![alt](…)`. */
function safeAlt(alt: string): string {
	return alt.replace(/[[\]\r\n]/g, " ").trim();
}

/**
 * Replace each picture embed with a Markdown image whose address is a
 * placeholder. `indexOf(embed)` says which picture (null: leave it out, e.g.
 * not in the vault). Run before the Obsidian-to-Markdown transform, which drops
 * any `![[…]]` still left.
 */
export function replaceImageEmbeds(body: string, embeds: ImageEmbed[], indexOf: (embed: ImageEmbed) => number | null): string {
	let result = body;
	for (const embed of embeds) {
		const index = indexOf(embed);
		const replacement = index === null ? "" : `![${safeAlt(embed.alt)}](${placeholderUrl(index)})`;
		result = result.split(embed.raw).join(replacement);
	}
	return result;
}

/** Swap every placeholder for the picture's real address. */
export function fillImageUrls(markdown: string, urls: string[]): string {
	return markdown.replace(/\(hubmanager-image:(\d+)\)/g, (whole, n: string) => {
		const url = urls[Number(n)];
		return url ? `(${url})` : whole;
	});
}
