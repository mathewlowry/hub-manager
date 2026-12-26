/**
 * Semble cards for a hosted item or wiki page (batch 2b, step 5).
 *
 * - A **URL card** for the item's page, under the document's key.
 * - A **NOTE card** holding the hub tags as hashtags, when there are tags.
 *   Its key is the PDS's choice and is written to the note as `note_rkey`.
 *
 * Shapes follow Semble's own lexicon and record mapper
 * (github.com/cosmik-network/semble, read 2026-12-24).
 */

export const CARD_COLLECTION = "network.cosmik.card";

export const NOTE_LIMIT = 10000;

export interface StrongRef {
	uri: string;
	cid: string;
}

/**
 * Hub tags as hashtags, by the rule in the sidecar draft, section 5. A Semble
 * hashtag takes only ASCII letters, digits, `_` and `-`: accents are dropped and
 * any other run becomes one hyphen. A nested tag also gets each parent's
 * hashtag, and each hashtag appears once.
 */
export function hashtagsFor(tags: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const tag of tags) {
		const parts = tag.normalize("NFD").replace(/[\u0300-\u036f]/g, "").split("/");
		for (let depth = 1; depth <= parts.length; depth++) {
			const name = parts
				.slice(0, depth)
				.join("-")
				.replace(/[^A-Za-z0-9_-]+/g, "-")
				.replace(/-{2,}/g, "-")
				.replace(/^-+|-+$/g, "");
			if (!name || seen.has(name.toLowerCase())) continue;
			seen.add(name.toLowerCase());
			out.push(`#${name}`);
		}
	}
	return out;
}

/** The NOTE card's text, cut at a whole hashtag if it would be too long. */
export function noteText(tags: string[]): string {
	let text = "";
	for (const hashtag of hashtagsFor(tags)) {
		const next = text ? `${text} ${hashtag}` : hashtag;
		if (next.length > NOTE_LIMIT) break;
		text = next;
	}
	return text;
}

export function buildUrlCard(input: {
	url: string;
	title: string;
	description?: string;
	createdAt: string;
	/** Curated items only: what the note records about the source. */
	author?: string;
	siteName?: string;
	publishedDate?: string;
	imageUrl?: string;
}): Record<string, unknown> {
	return {
		$type: CARD_COLLECTION,
		type: "URL",
		content: {
			$type: `${CARD_COLLECTION}#urlContent`,
			url: input.url,
			metadata: {
				$type: `${CARD_COLLECTION}#urlMetadata`,
				title: input.title,
				...(input.description ? { description: input.description } : {}),
				...(input.author ? { author: input.author } : {}),
				...(input.siteName ? { siteName: input.siteName } : {}),
				...(input.publishedDate ? { publishedDate: input.publishedDate } : {}),
				...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
			},
		},
		createdAt: input.createdAt,
	};
}

export function buildNoteCard(input: { url: string; text: string; parent: StrongRef; createdAt: string }): Record<string, unknown> {
	return {
		$type: CARD_COLLECTION,
		type: "NOTE",
		content: { $type: `${CARD_COLLECTION}#noteContent`, text: input.text },
		url: input.url,
		parentCard: { uri: input.parent.uri, cid: input.parent.cid },
		createdAt: input.createdAt,
	};
}

/**
 * True when a NOTE card belongs to the item with this key. A copied note carries
 * the original's `note_rkey`; this is what stops the copy overwriting or
 * deleting the original's card.
 */
export function noteBelongsTo(value: unknown, itemRkey: string): boolean {
	const parent = (value as { parentCard?: { uri?: unknown } } | null | undefined)?.parentCard?.uri;
	return typeof parent === "string" && parent.endsWith(`/${CARD_COLLECTION}/${itemRkey}`);
}
