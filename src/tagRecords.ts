/** Writing tag records when an item is published. The rules are in `publish/tags.ts`. */

import { App, TFile, normalizePath } from "obsidian";
import { isNeverPublish } from "./neverPublish";
import { PdsClient } from "./publish/atproto";
import { buildTagRecord, planTags, PlannedTag, Ref, sameRecord, TAG_COLLECTION } from "./publish/tags";
import { parseVocabulary } from "./publish/tags";
import { HubManagerSettings } from "./types";

export interface TagPlan {
	tags: PlannedTag[];
	/** Why there are no tag records, when that isn't simply "no tags". */
	problem: string;
}

/**
 * What an item's tags would publish. Without a readable tag list nothing is
 * planned: that file is what says which tags are private.
 */
export async function planTagRecords(app: App, settings: HubManagerSettings, tags: string[]): Promise<TagPlan> {
	if (!settings.publishTagRecords || !tags.length) return { tags: [], problem: "" };
	const path = settings.hubTagsPath.trim();
	const file = path ? app.vault.getAbstractFileByPath(normalizePath(path)) : null;
	const vocabulary = file instanceof TFile ? parseVocabulary(await app.vault.read(file)) : null;
	if (!vocabulary) return { tags: [], problem: "the tag list can't be read, or isn't a tagset file" };
	return { tags: planTags(tags, vocabulary, (name) => isNeverPublish(name, settings.neverPublishTags)), problem: "" };
}

/** What the publish preview says. */
export function describeTagPlan(plan: TagPlan): string {
	if (plan.problem) return `none, because ${plan.problem}`;
	return plan.tags.map((tag) => (tag.definition ? `${tag.name} (with definition)` : tag.name)).join(", ") || "none";
}

/**
 * Create or update each tag's record. An unchanged record isn't rewritten, and
 * `createdAt` is kept. Returns the tags left alone because their key already
 * holds a different tag.
 */
export async function writeTagRecords(client: PdsClient, plan: TagPlan): Promise<string[]> {
	const refs = new Map<string, Ref>();
	const clashes: string[] = [];
	for (const tag of plan.tags) {
		const existing = await client.getRecordAt(TAG_COLLECTION, tag.rkey);
		const old = (existing?.value ?? {}) as { name?: string; createdAt?: string };
		if (existing && old.name && old.name.toLowerCase() !== tag.name.toLowerCase()) {
			clashes.push(`${tag.name} (its key holds "${old.name}")`);
			continue;
		}
		const record = buildTagRecord(
			tag,
			old.createdAt ?? new Date().toISOString(),
			refs.get(tag.parent.toLowerCase()),
			refs.get(tag.replacedBy.toLowerCase()),
		);
		const ref =
			existing && sameRecord(existing.value, record)
				? { uri: existing.uri, cid: existing.cid }
				: await client.putRecordAt(TAG_COLLECTION, tag.rkey, record);
		refs.set(tag.name.toLowerCase(), ref);
	}
	return clashes;
}
