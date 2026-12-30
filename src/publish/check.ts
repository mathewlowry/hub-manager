/**
 * "Check published items": did everything get to the PDS intact? (Next Steps 0g,
 * decided 2026-12-16.)
 *
 * Compares what the notes say should be on the PDS with what is there, matched
 * by record key. Lists what's missing, what's there with no note behind it, and
 * what differs. It changes nothing.
 *
 * Pure functions, no Obsidian, so a script can check them.
 */

import type { ListedRecord } from "./atproto";

export type ItemKind = "hosted" | "curated" | "overview";

/** What one note says should be on the PDS. */
export interface Expected {
	path: string;
	kind: ItemKind;
	/** "" when the note was never published. */
	rkey: string;
	/** `publish: true` and not private. Otherwise a note with a record is "held", not compared. */
	cleared: boolean;
	/** Which records there should be, and what should be in them. */
	document?: { title: string; path: string; description: string; tags: string[]; text: string; date?: string; cover: boolean };
	card?: { url: string };
	collection?: boolean;
	sidecar: {
		type: string;
		rating: string;
		legacy: string[];
		/** Curated only. */
		tags?: string[];
		body?: string;
		/** Overviews only. */
		selection?: string[];
	};
}

export interface OnPds {
	documents: ListedRecord[];
	cards: ListedRecord[];
	collections: ListedRecord[];
	sidecars: ListedRecord[];
}

export interface CheckResult {
	checked: number;
	missing: Array<{ path: string; what: string }>;
	different: Array<{ path: string; what: string }>;
	stray: Array<{ rkey: string; what: string }>;
	/** Published, then held (`publish: false`): left alone. */
	held: string[];
}

const rkeyOf = (uri: string) => uri.split("/").pop() ?? "";

/** Picture addresses differ between the note and the record by design. */
export function comparableText(markdown: string): string {
	return markdown
		.replace(/\((?:hubmanager-image:\d+|https?:\/\/[^)\s]*com\.atproto\.sync\.getBlob[^)\s]*)\)/g, "(picture)")
		.replace(/\r\n/g, "\n")
		.trim();
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function checkPublishedItems(expected: Expected[], pds: OnPds, publicationUri: string, hubUrl: string): CheckResult {
	const byKey = (records: ListedRecord[]) => new Map(records.map((r) => [rkeyOf(r.uri), r]));
	const documents = byKey(pds.documents);
	const cards = byKey(pds.cards);
	const collections = byKey(pds.collections);
	const sidecars = byKey(pds.sidecars);
	const result: CheckResult = { checked: 0, missing: [], different: [], stray: [], held: [] };
	const claimed = new Map<string, string>();

	for (const item of expected) {
		if (item.rkey) {
			const other = claimed.get(item.rkey);
			if (other) result.different.push({ path: item.path, what: `has the same rkey as ${other}, so one has overwritten the other` });
			claimed.set(item.rkey, item.path);
		}
		if (!item.cleared) {
			if (item.rkey) result.held.push(item.path);
			continue;
		}
		result.checked++;
		if (!item.rkey) {
			result.missing.push({ path: item.path, what: "never published" });
			continue;
		}
		const key = item.rkey;
		const missing: string[] = [];
		const differs: string[] = [];

		if (item.document) {
			const record = documents.get(key)?.value;
			if (!record) missing.push("document");
			else {
				const want = item.document;
				if (record.site !== publicationUri) differs.push("publication");
				if (record.title !== want.title) differs.push("title");
				if (record.path !== want.path) differs.push("address");
				if ((record.description ?? "") !== want.description) differs.push("description");
				if (!same(record.tags ?? [], want.tags)) differs.push("tags");
				if (comparableText(String(record.content?.text ?? "")) !== comparableText(want.text)) differs.push("text");
				if (want.date && String(record.publishedAt ?? "").slice(0, 10) !== want.date.slice(0, 10)) differs.push("date");
				if (want.cover !== Boolean(record.coverImage)) differs.push("cover picture");
			}
		}
		if (item.card) {
			const record = cards.get(key)?.value;
			if (!record) missing.push("Semble card");
			else if (record.content?.url !== item.card.url) differs.push("Semble card's link");
		}
		if (item.collection && !collections.get(key)) missing.push("Semble collection");

		const sidecar = sidecars.get(key)?.value;
		if (!sidecar) missing.push("MyHub sidecar");
		else {
			const want = item.sidecar;
			if (String(sidecar.item?.classification?.[0]?.value ?? "") !== want.type) differs.push("Type");
			if (String(sidecar.item?.rating?.label ?? "") !== want.rating) differs.push("The Best");
			if (!same(sidecar.legacy ?? [], want.legacy)) differs.push("old addresses");
			if (want.tags && !same(sidecar.item?.tags ?? [], want.tags)) differs.push("tags");
			if (want.body !== undefined && comparableText(String(sidecar.item?.body ?? "")) !== comparableText(want.body)) differs.push("commentary");
			if (want.selection && !same(sidecar.selection?.anyTags ?? [], want.selection)) differs.push("tags it gathers");
		}

		if (missing.length) result.missing.push({ path: item.path, what: missing.join(", ") });
		if (differs.length) result.different.push({ path: item.path, what: differs.join(", ") });
	}

	// Strays: MyHub records with no note behind them. Cards you made in Semble
	// by hand have no sidecar and don't point at your hub, so they're ignored.
	const strays = new Map<string, string[]>();
	const stray = (key: string, what: string) => {
		if (!claimed.has(key)) strays.set(key, [...(strays.get(key) ?? []), what]);
	};
	const prefix = hubUrl.replace(/\/+$/, "") + "/";
	for (const [key, record] of documents) if (record.value?.site === publicationUri) stray(key, `document "${String(record.value?.title ?? "")}"`);
	for (const [key] of sidecars) stray(key, "MyHub sidecar");
	for (const [key, record] of cards) {
		if (record.value?.type !== "URL") continue;
		if (sidecars.has(key) || (hubUrl && String(record.value?.content?.url ?? "").startsWith(prefix))) stray(key, `Semble card for ${String(record.value?.content?.url ?? "")}`);
	}
	for (const [key, record] of collections) if (sidecars.has(key)) stray(key, `Semble collection "${String(record.value?.name ?? "")}"`);
	result.stray = [...strays].map(([rkey, what]) => ({ rkey, what: what.join(", ") }));
	return result;
}

/** The report note's text. */
export function checkReport(result: CheckResult, when: string, publication: string): string {
	const list = (title: string, lines: string[]) => [`## ${title} (${lines.length})`, "", ...(lines.length ? lines : ["None."]), ""];
	const link = (path: string) => `[[${path.replace(/\.md$/, "")}]]`;
	return [
		`Checked ${result.checked} cleared notes against ${publication}, ${when}. Written by HubManager's "Check published items", which replaces this note each time and changes nothing on your PDS.`,
		"",
		...list("Missing", result.missing.map((m) => `- ${link(m.path)}: ${m.what}`)),
		...list("Different", result.different.map((d) => `- ${link(d.path)}: ${d.what}`)),
		...list("On your PDS with no note", result.stray.map((s) => `- \`${s.rkey}\`: ${s.what}`)),
		...list("Published, now held (not compared)", result.held.map((path) => `- ${link(path)}`)),
	].join("\n");
}
