/**
 * The `site.standard.document` and `site.standard.publication` record shapes,
 * the document builder, and the rule that turns a file into a document path.
 *
 * Adapted from obsidian-standard-site 0.6.0 (src/types.ts and src/paths.ts),
 * https://github.com/SootyOwl/obsidian-standard-site
 * Copyright (c) 2025 SootyOwl. MIT licence: see LICENSE-obsidian-standard-site.
 *
 * Changed from the original: `NoteFrontmatter` is gone (HubManager reads its own
 * field set, where the tags are `hub_tags`), and the document path slugifier is
 * renamed `pathSlugify` so it cannot be confused with HubManager's own
 * `slug.ts`, which generates slugs for new items by a different rule.
 */

export const DOCUMENT_COLLECTION = "site.standard.document";
export const PUBLICATION_COLLECTION = "site.standard.publication";

/**
 * Cover images are kept under this. The throwaway-post test (2026-11-30) had an
 * image over 1MB refused with "blob too big"; the exact limit was not measured,
 * so this stays at 1MB, which HubManager's cover-image notes already assumed.
 */
export const COVER_IMAGE_MAX_BYTES = 1_000_000;

export interface BlobRef {
	$type: "blob";
	ref: { $link: string };
	mimeType: string;
	size: number;
}

export interface MarkpubMarkdown {
	$type: "at.markpub.markdown";
	text: string;
	flavor: "GFM" | "CommonMark";
	preferredRenderer?: string;
	extensions?: string[];
}

export interface DocumentRecord {
	$type: "site.standard.document";
	site: string;
	title: string;
	path?: string;
	description?: string;
	tags?: string[];
	publishedAt: string;
	updatedAt?: string;
	textContent?: string;
	content?: MarkpubMarkdown;
	coverImage?: BlobRef;
	bskyPostRef?: unknown;
	references?: Array<{ uri: string }>;
}

export interface PublicationRecord {
	$type: "site.standard.publication";
	url: string;
	name: string;
	description?: string;
	icon?: unknown;
	basicTheme?: unknown;
	preferences?: {
		showInDiscover?: boolean;
	};
}

export interface DocumentInput {
	siteUri: string;
	title: string;
	path: string;
	description?: string;
	tags?: string[];
	publishedAt: string;
	updatedAt?: string;
	markdown: string;
	plainText: string;
	coverImage?: BlobRef;
	references?: Array<{ uri: string }>;
}

export function buildDocumentRecord(input: DocumentInput): DocumentRecord {
	const record: DocumentRecord = {
		$type: "site.standard.document",
		site: input.siteUri,
		title: input.title,
		path: input.path,
		publishedAt: input.publishedAt,
		textContent: input.plainText,
		content: {
			$type: "at.markpub.markdown",
			text: input.markdown,
			flavor: "GFM",
		},
	};

	if (input.description) {
		record.description = input.description;
	}
	if (input.tags && input.tags.length > 0) {
		record.tags = input.tags;
	}
	if (input.updatedAt) {
		record.updatedAt = input.updatedAt;
	}
	if (input.coverImage) {
		record.coverImage = input.coverImage;
	}
	if (input.references && input.references.length > 0) {
		record.references = input.references;
	}

	return record;
}

function pathSlugify(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9\s-]/g, "")
		.replace(/\s+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/**
 * The document's path. A `slug` wins outright, used as written — which is what
 * keeps experiments.myhub.ai addresses like `/permanent_versions/atproto/…`
 * intact (confirmed by the throwaway-post test, T1). Without one, the path is
 * the folders below the publish root plus the slugified *filename*, so renaming
 * the file moves the page.
 */
export function deriveDocumentPath(filePath: string, publishRoot: string, slugOverride?: string): string {
	if (slugOverride) {
		return slugOverride.startsWith("/") ? slugOverride : `/${slugOverride}`;
	}

	const root = publishRoot.replace(/\/$/, "");
	let relative = filePath;
	if (root && relative.startsWith(root + "/")) {
		relative = relative.slice(root.length + 1);
	} else if (root && relative.startsWith(root)) {
		relative = relative.slice(root.length);
	}

	relative = relative.replace(/\.md$/, "");

	const parts = relative.split("/");
	const filename = parts.pop() || "";
	const dirPath = parts.length > 0 ? parts.join("/") + "/" : "";
	return `/${dirPath}${pathSlugify(filename)}`;
}

/** The last segment of an at:// URI. */
export function rkeyFromUri(uri: string): string {
	const parts = uri.split("/");
	return parts[parts.length - 1] ?? "";
}
