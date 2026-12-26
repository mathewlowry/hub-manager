/**
 * Bringing Semble collections up to date with what's published. Run after an
 * Overview is published, and after any item is published or unpublished.
 */

import { PdsClient } from "./publish/atproto";
import { CARD_COLLECTION } from "./publish/cards";
import { COLLECTION_COLLECTION, hubFromDescription, LINK_COLLECTION, linkChanges, membersOf, Records } from "./publish/overview";
import { DOCUMENT_COLLECTION } from "./publish/record";
import { SIDECAR_COLLECTION } from "./publish/sidecar";

export async function loadRecords(client: PdsClient): Promise<Records> {
	const [sidecars, documents, cards] = await Promise.all([SIDECAR_COLLECTION, DOCUMENT_COLLECTION, CARD_COLLECTION].map((c) => client.listRecords(c)));
	return { sidecars, documents, cards };
}

export interface SyncResult {
	name: string;
	added: string[];
	removed: number;
}

/** Every published Overview, or only the one under `onlyRkey`. */
export async function syncOverviews(client: PdsClient, onlyRkey?: string): Promise<SyncResult[]> {
	const records = await loadRecords(client);
	const overviews = records.sidecars.filter((s) => s.value?.selection && (!onlyRkey || client.rkey(s.uri) === onlyRkey));
	if (!overviews.length) return [];

	const links = await client.listRecords(LINK_COLLECTION);
	const results: SyncResult[] = [];
	for (const sidecar of overviews) {
		const collection = await client.getRecordAt(COLLECTION_COLLECTION, client.rkey(sidecar.uri));
		if (!collection) continue;
		const hubUrl = hubFromDescription(collection.value?.description);
		if (!hubUrl) continue;
		const members = membersOf(sidecar.value.selection.anyTags ?? [], hubUrl, records);
		const { add, remove } = linkChanges(collection.uri, members, links, records, client.did);
		for (const link of remove) await client.deleteRecordAt(LINK_COLLECTION, client.rkey(link.uri));
		for (const member of add) {
			const now = new Date().toISOString();
			await client.createRecordIn(LINK_COLLECTION, {
				$type: LINK_COLLECTION,
				collection: { uri: collection.uri, cid: collection.cid },
				card: { uri: member.card.uri, cid: member.card.cid },
				addedBy: client.did,
				addedAt: now,
				createdAt: now,
			});
		}
		results.push({ name: String(collection.value.name), added: add.map((m) => m.title), removed: remove.length });
	}
	return results;
}
