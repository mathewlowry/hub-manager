/**
 * Overviews (batch 3): which published items an Overview gathers, what goes in
 * its Semble collection, and the collection's text.
 *
 * An Overview is a tag bundle (`selection.anyTags` in its MyHub sidecar), plus
 * an optional text. Its items are never listed by hand: they are worked out
 * from the records on the PDS, so publishing an item is enough to add it.
 *
 * Pure functions, no Obsidian, so a script can check them. Record shapes for
 * `network.cosmik.collection` and `collectionLink` were read from Mathew's own
 * Semble records on 2026-12-26.
 */

import type { ListedRecord } from "./atproto";

export const COLLECTION_COLLECTION = "network.cosmik.collection";
export const LINK_COLLECTION = "network.cosmik.collectionLink";

/** Semble's limits. */
export const NAME_LIMIT = 100;
export const DESCRIPTION_LIMIT = 500;

/** Decided 2026-12-16. */
export const OPENING_LINE = "An HTML version of this content can be found at:";
const ADDRESS_PART = "/overviews/";

const rkeyOf = (uri: string) => uri.split("/").pop() ?? "";

/** A tag matches itself and anything nested below it, ignoring case. */
export function tagMatches(itemTag: string, selected: string): boolean {
	const tag = itemTag.trim().toLowerCase();
	const wanted = selected.trim().toLowerCase().replace(/\/+$/, "");
	return !!wanted && (tag === wanted || tag.startsWith(`${wanted}/`));
}

export function matchesSelection(itemTags: string[], anyTags: string[]): boolean {
	return itemTags.some((tag) => anyTags.some((selected) => tagMatches(tag, selected)));
}

/** At most `limit` characters, ending in … when cut. */
export function shorten(text: string, limit: number): string {
	const chars = Array.from(text);
	return chars.length <= limit ? text : `${chars.slice(0, limit - 1).join("").trimEnd()}…`;
}

/** The opening line, the Overview's address, then its hashtags; "and more" if they don't all fit. */
export function collectionDescription(address: string, hashtags: string[]): string {
	const head = `${OPENING_LINE}\n${address}`;
	const whole = hashtags.length ? `${head}\n\n${hashtags.join(" ")}` : head;
	if (whole.length <= DESCRIPTION_LIMIT) return whole;
	const kept = [...hashtags];
	while (kept.length) {
		kept.pop();
		const cut = `${head}\n\n${[...kept, "and more"].join(" ")}`;
		if (cut.length <= DESCRIPTION_LIMIT) return cut;
	}
	return shorten(head, DESCRIPTION_LIMIT);
}

/** The hub an Overview belongs to, read back from its collection's description. */
export function hubFromDescription(description: unknown): string {
	const line = String(description ?? "").split("\n")[1] ?? "";
	const at = line.lastIndexOf(ADDRESS_PART);
	return at > 0 ? line.slice(0, at) : "";
}

export function overviewAddress(hubUrl: string, slug: string): string {
	return `${hubUrl.replace(/\/+$/, "")}${ADDRESS_PART}${slug}`;
}

export interface Records {
	sidecars: ListedRecord[];
	documents: ListedRecord[];
	cards: ListedRecord[];
}

export interface Member {
	card: ListedRecord;
	title: string;
}

/**
 * The published items this Overview gathers: they have a Type, are the current
 * version, carry a matching tag and have a Semble card. A hosted item must also
 * be on this hub; a curated one belongs to whichever hub asks.
 */
export function membersOf(anyTags: string[], hubUrl: string, records: Records): Member[] {
	const cards = new Map(records.cards.map((card) => [rkeyOf(card.uri), card]));
	const documents = new Map(records.documents.map((doc) => [rkeyOf(doc.uri), doc]));
	const members: Array<Member & { date: string }> = [];
	for (const sidecar of records.sidecars) {
		const item = sidecar.value?.item;
		if (!item?.classification?.length || item.versions?.current || sidecar.value.selection) continue;
		const key = rkeyOf(sidecar.uri);
		const card = cards.get(key);
		if (!card || card.value?.type !== "URL") continue;
		let tags: string[] = item.tags ?? [];
		if (item.source === "hosted") {
			tags = documents.get(key)?.value?.tags ?? [];
			if (!String(card.value.content?.url ?? "").startsWith(`${hubUrl.replace(/\/+$/, "")}/`)) continue;
		}
		if (!matchesSelection(tags, anyTags)) continue;
		members.push({ card, title: String(card.value.content?.metadata?.title ?? key), date: String(card.value.createdAt ?? "") });
	}
	return members.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * What to change so the collection holds `members`. Only links to MyHub items
 * (or to your own cards that no longer exist) are removed: anything else you
 * added by hand in Semble stays.
 */
export function linkChanges(
	collectionUri: string,
	members: Member[],
	links: ListedRecord[],
	records: Records,
	did: string,
): { add: Member[]; remove: ListedRecord[] } {
	const wanted = new Set(members.map((m) => m.card.uri));
	const itemKeys = new Set(records.sidecars.map((s) => rkeyOf(s.uri)));
	const cardUris = new Set(records.cards.map((c) => c.uri));
	const linked = new Set<string>();
	const remove: ListedRecord[] = [];
	for (const link of links) {
		if (link.value?.collection?.uri !== collectionUri) continue;
		const card = String(link.value?.card?.uri ?? "");
		if (wanted.has(card) && !linked.has(card)) {
			linked.add(card);
			continue;
		}
		const mine = card.startsWith(`at://${did}/`);
		if (wanted.has(card) || (mine && (itemKeys.has(rkeyOf(card)) || !cardUris.has(card)))) remove.push(link);
	}
	return { add: members.filter((m) => !linked.has(m.card.uri)), remove };
}
