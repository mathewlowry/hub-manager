/**
 * Getting a hosted item's cover image ready to upload — shrunk if it is too big.
 *
 * The throwaway-post test (T2) found that an image over the limit fails the
 * **whole** publish with "blob too big". Mathew chose (2026-12-05) to shrink a
 * copy rather than refuse: **the image file in the vault is never changed.**
 * The shrunk copy exists only in memory, for this one upload, and the preview
 * says it happened and by how much before anything is sent.
 *
 * Shrinking redraws the picture as a JPEG, first at lower quality, then smaller.
 * A JPEG has no transparency, so a transparent PNG gets a white background.
 */

import { App, TFile } from "obsidian";
import { COVER_IMAGE_MAX_BYTES } from "./publish/record";

const MIME: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	svg: "image/svg+xml",
	bmp: "image/bmp",
};

/** Aim a little under the limit, so a rounding difference can't tip it over. */
const TARGET_BYTES = Math.floor(COVER_IMAGE_MAX_BYTES * 0.95);

export interface PreparedCover {
	/** The vault file the image came from. */
	file: TFile;
	data: Uint8Array;
	mimeType: string;
	originalBytes: number;
	/** True when `data` is a shrunk copy, not the file as it is. */
	shrunk: boolean;
}

export type CoverResult =
	| { kind: "none" }
	| { kind: "missing"; given: string }
	| { kind: "ready"; cover: PreparedCover }
	| { kind: "failed"; file: TFile; reason: string };

/**
 * Find the item's cover image in the vault. A hosted item's `coverImage` is a
 * vault path; a `[[wikilink]]` form is accepted too, in case one was typed.
 */
function findCover(app: App, given: string, sourcePath: string): TFile | null {
	const cleaned = given.trim().replace(/^!?\[\[/, "").replace(/(\|.*)?\]\]$/, "");
	const direct = app.vault.getAbstractFileByPath(cleaned);
	if (direct instanceof TFile) return direct;
	return app.metadataCache.getFirstLinkpathDest(cleaned, sourcePath);
}

export async function prepareCover(app: App, coverImage: unknown, sourcePath: string): Promise<CoverResult> {
	if (typeof coverImage !== "string" || !coverImage.trim()) return { kind: "none" };

	const file = findCover(app, coverImage, sourcePath);
	if (!file) return { kind: "missing", given: coverImage };
	return prepareImageFile(app, file);
}

/**
 * Any picture in the vault, ready to upload: as it is when it fits, else a
 * shrunk copy in memory. Used for the cover and, from batch 2b step 3, for
 * pictures inside the text. The file in the vault is never changed.
 */
export async function prepareImageFile(app: App, file: TFile): Promise<Exclude<CoverResult, { kind: "none" } | { kind: "missing" }>> {
	const original = new Uint8Array(await app.vault.readBinary(file));
	const mimeType = MIME[file.extension.toLowerCase()] ?? "application/octet-stream";

	if (original.byteLength <= COVER_IMAGE_MAX_BYTES) {
		return { kind: "ready", cover: { file, data: original, mimeType, originalBytes: original.byteLength, shrunk: false } };
	}

	try {
		const shrunk = await shrinkToJpeg(original, mimeType);
		return {
			kind: "ready",
			cover: { file, data: shrunk, mimeType: "image/jpeg", originalBytes: original.byteLength, shrunk: true },
		};
	} catch (error) {
		return { kind: "failed", file, reason: error instanceof Error ? error.message : String(error) };
	}
}

async function shrinkToJpeg(data: Uint8Array, mimeType: string): Promise<Uint8Array> {
	const image = await loadImage(data, mimeType);

	// Covers are shown at most a screen wide; start no bigger than that.
	let scale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));

	for (let attempt = 0; attempt < 8; attempt++) {
		const width = Math.max(1, Math.round(image.naturalWidth * scale));
		const height = Math.max(1, Math.round(image.naturalHeight * scale));
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("this device can't redraw images");
		context.fillStyle = "#ffffff";
		context.fillRect(0, 0, width, height);
		context.drawImage(image, 0, 0, width, height);

		for (const quality of [0.85, 0.75, 0.65]) {
			const blob = await toBlob(canvas, quality);
			if (blob.size <= TARGET_BYTES) return new Uint8Array(await blob.arrayBuffer());
		}
		scale *= 0.75;
	}

	throw new Error("it couldn't be shrunk under the limit");
}

function loadImage(data: Uint8Array, mimeType: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: mimeType }));
		const image = new Image();
		image.onload = () => {
			URL.revokeObjectURL(url);
			resolve(image);
		};
		image.onerror = () => {
			URL.revokeObjectURL(url);
			reject(new Error("the image couldn't be read"));
		};
		image.src = url;
	});
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error("the image couldn't be redrawn"))),
			"image/jpeg",
			quality,
		);
	});
}

/** "2.4 MB", "640 KB". */
export function formatBytes(bytes: number): string {
	if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
	return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}
