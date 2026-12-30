/**
 * The MyHub item sidecar (`ai.myhub.sidecar`): batch 2b, step 2.
 *
 * Written beside each published document, under the same record key, holding
 * what `site.standard.document` has no field for: the Type, The Best, the
 * version, and the item's old web addresses. Shape: `lexicons/ai/myhub/`.
 * Design: `projects/MyHub/planning/MyHub sidecar - design draft.md`.
 *
 * Pure functions, no Obsidian: `publishing.ts` reads the note and passes the
 * values in, so this can be checked by a script.
 */

import type { BlobRef } from "./record";

export const SIDECAR_COLLECTION = "ai.myhub.sidecar";
export const HUB_TYPES = "ai.myhub.defs#hubTypes";
export const QUALITY_SCALE = "ai.myhub.defs#quality";

/** MyHub's Type vocabulary (the field set: `like` | `think` | `do`). */
const TYPES = ["like", "think", "do"];

/**
 * MyHub's quality scale. Absent means the lowest option (Normal), which is
 * never written. To become a HubManager setting (field set, `quality`); a
 * fixed table until something other than "best" is wanted.
 */
const QUALITY_RANKS: Record<string, number> = { normal: 0, best: 10 };

export interface SidecarInput {
	/** The document's address (curated: the Semble card's): the sidecar's subject. */
	subject: string;
	/** Absent means hosted. */
	source?: "hosted" | "curated";
	/** Curated only (a document carries its own tags): the hub tags. */
	tags?: string[];
	/** Curated only: the commentary, as Markdown. */
	body?: string;
	type: unknown;
	quality: unknown;
	version: unknown;
	/** The previous version's document address, when it's published. */
	previousUri?: string;
	/** On an archived version (step 4): the current version's document address. */
	currentUri?: string;
	/** `permanent: true` on an archived version. */
	permanent?: unknown;
	/** `interim_url`: where the item is or was live outside the PDS. One address or a list. */
	interimUrl: unknown;
	now: string;
}

export interface SidecarRecord {
	$type: "ai.myhub.sidecar";
	subject: string;
	item: {
		source: "hosted" | "curated";
		tags?: string[];
		body?: string;
		classification?: Array<{ vocabulary: string; value: string }>;
		rating?: { scale: string; label: string; rank: number };
		versions?: { number?: number; permanent?: boolean; previous?: string; current?: string };
		/** Pictures inside the text (step 3), added at send time after upload. */
		images?: Array<{ name: string; image: BlobRef; alt?: string }>;
	};
	legacy?: string[];
	updatedAt: string;
}

export interface BuiltSidecar {
	record: SidecarRecord;
	/** One line per field, for the publish preview. */
	summary: string[];
	/** Values in the note that were left out, and why. */
	warnings: string[];
}

function text(value: unknown): string {
	return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

/** The lexicon's limit for `legacy`. */
const MAX_LEGACY = 20;

/**
 * A note's old addresses, from `interim_url` (one address or a list), each once.
 * `bad` holds what isn't a web address or doesn't fit, for the preview.
 */
export function legacyAddresses(value: unknown): { addresses: string[]; bad: string[] } {
	const addresses: string[] = [];
	const bad: string[] = [];
	for (const entry of Array.isArray(value) ? value : [value]) {
		const address = text(entry);
		if (!address || addresses.includes(address)) continue;
		if (/^https?:\/\/\S+$/.test(address) && addresses.length < MAX_LEGACY) addresses.push(address);
		else bad.push(address);
	}
	return { addresses, bad };
}

/** Step 4: the previous version became known after the sidecar was built. */
export function withPrevious(record: SidecarRecord, previousUri: string): SidecarRecord {
	return { ...record, item: { ...record.item, versions: { ...record.item.versions, previous: previousUri } } };
}

export function buildSidecar(input: SidecarInput): BuiltSidecar {
	const source = input.source ?? "hosted";
	const summary: string[] = [source];
	const warnings: string[] = [];
	const record: SidecarRecord = {
		$type: "ai.myhub.sidecar",
		subject: input.subject,
		item: { source },
		updatedAt: input.now,
	};
	if (input.tags?.length) {
		record.item.tags = input.tags.slice(0, 100);
		summary.push(`${record.item.tags.length} tags`);
		if (input.tags.length > 100) warnings.push("only the first 100 tags fit");
	}
	if (input.body) {
		record.item.body = input.body;
		summary.push("your commentary");
	}

	// Type. Absent is fine: a wiki page that isn't also a hub item.
	const type = text(input.type).toLowerCase();
	if (TYPES.includes(type)) {
		record.item.classification = [{ vocabulary: HUB_TYPES, value: type }];
		summary.push(`Type ${type}`);
	} else if (type) {
		warnings.push(`type "${text(input.type)}" isn't like, think or do, so no Type is sent`);
	} else {
		summary.push(source === "curated" ? "no Type" : "no Type (a wiki page only)");
	}

	// The Best. Absent or "normal" writes nothing.
	const quality = text(input.quality).toLowerCase();
	if (quality && quality !== "normal") {
		if (quality in QUALITY_RANKS) {
			record.item.rating = { scale: QUALITY_SCALE, label: quality, rank: QUALITY_RANKS[quality] };
			summary.push(quality === "best" ? "The Best" : `quality ${quality}`);
		} else {
			warnings.push(`quality "${text(input.quality)}" isn't on the scale (best), so it's left out`);
		}
	}

	// Version.
	const versions: NonNullable<SidecarRecord["item"]["versions"]> = {};
	const raw = text(input.version);
	if (raw) {
		const n = Number(raw);
		if (Number.isInteger(n) && n >= 1) versions.number = n;
		else warnings.push(`version "${raw}" isn't a whole number from 1, so it's left out`);
	}
	if (input.permanent === true) versions.permanent = true;
	if (input.previousUri) versions.previous = input.previousUri;
	if (input.currentUri) versions.current = input.currentUri;
	if (versions.number !== undefined || versions.previous || versions.current || versions.permanent) {
		record.item.versions = versions;
		const parts = [
			versions.number !== undefined ? `version ${versions.number}` : "",
			versions.permanent ? "permanent" : "",
			versions.previous ? "linked to the previous version" : "",
			versions.current ? "linked to the current version" : "",
		];
		summary.push(parts.filter(Boolean).join(", "));
	}

	// Old addresses: `interim_url` only. The import writes each item's old
	// myhub.ai address there.
	const { addresses, bad } = legacyAddresses(input.interimUrl);
	if (addresses.length) {
		record.legacy = addresses;
		summary.push(`old address${addresses.length > 1 ? "es" : ""} ${addresses.join(", ")}`);
	}
	for (const address of bad) warnings.push(`interim_url "${address}" isn't a web address (or is past the 20th), so it's left out`);

	return { record, summary, warnings };
}
