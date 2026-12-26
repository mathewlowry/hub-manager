/** After an item is published or unpublished: update the Overviews, and say what changed. */

import { Notice } from "obsidian";
import { syncOverviews } from "./overviewSync";
import { PdsClient } from "./publish/atproto";

export async function refreshOverviews(client: PdsClient): Promise<void> {
	try {
		const changed = (await syncOverviews(client)).filter((r) => r.added.length || r.removed);
		if (!changed.length) return;
		const lines = changed.map((r) => `${r.name}: ${r.added.length} added, ${r.removed} removed`);
		new Notice(`HubManager: Overviews updated.\n${lines.join("\n")}`, 8000);
	} catch (error) {
		console.error("[hub-manager] updating Overviews failed", error);
		new Notice("HubManager: your item is done, but the Overviews weren't updated. Publish an Overview again to update it.", 10000);
	}
}
