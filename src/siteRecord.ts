/** "Publish wiki sidebar": the sidebar note becomes the hub's `ai.myhub.site` record. */

import { App, Modal, Notice, Platform, Setting, TFile } from "obsidian";
import { frontmatterOf, fail, Publisher, row, str } from "./publishing";
import { isInside } from "./paths";
import { PdsClient } from "./publish/atproto";
import { DOCUMENT_COLLECTION } from "./publish/record";
import { parseHeaderLinks, parseSidebar, SidebarLink } from "./publish/site";
import { HubManagerSettings } from "./types";

const SITE_COLLECTION = "ai.myhub.site";

export function canPublishSidebar(app: App, settings: HubManagerSettings): boolean {
	if (!Platform.isDesktopApp) return false;
	const file = app.workspace.getActiveFile();
	return !!file && isInside(file, settings.wikiFolder) && file.basename.toLowerCase() === "sidebar";
}

export async function publishSidebarActive(app: App, settings: HubManagerSettings, publisher: Publisher): Promise<void> {
	const file = app.workspace.getActiveFile();
	if (!file) return;
	if (!settings.publicationUri) {
		new Notice("HubManager: choose a publication first.");
		return;
	}
	try {
		const client = await publisher.connect();
		const built = await buildSiteFields(app, client, file);
		new SidebarPreview(app, built, () => void send(client, settings.publicationUri, built)).open();
	} catch (error) {
		fail("could not prepare the sidebar", error);
	}
}

interface Built {
	fields: Record<string, unknown>;
	summary: string[];
	left: string[];
}

/** Only published pages are pointed at: an unpublished note is never named. */
async function buildSiteFields(app: App, client: PdsClient, file: TFile): Promise<Built> {
	const sidebar = parseSidebar(await app.vault.read(file));
	const left: string[] = sidebar.skipped.map((title) => `${title} (no web address)`);
	const summary: string[] = [];

	const entry = (link: SidebarLink): { $type: string; [key: string]: unknown } | null => {
		if (!("note" in link)) {
			summary.push(link.title);
			return { $type: `${SITE_COLLECTION}#externalPage`, title: link.title, url: link.url };
		}
		const dest = app.metadataCache.getFirstLinkpathDest(link.note, file.path);
		const rkey = dest ? str(frontmatterOf(app, dest).rkey) : "";
		if (!rkey) {
			left.push(`${link.note} (not published)`);
			return null;
		}
		summary.push(link.note);
		return { $type: `${SITE_COLLECTION}#page`, uri: `at://${client.did}/${DOCUMENT_COLLECTION}/${rkey}` };
	};

	const home = sidebar.home ? entry(sidebar.home) : null;
	const wikiSections = sidebar.sections
		.map((section) => ({
			...(section.title ? { title: section.title } : {}),
			entries: section.entries
				.map((item) => {
					if (!("pages" in item)) return entry(item);
					const pages = item.pages.map(entry).filter(Boolean);
					return pages.length ? { $type: `${SITE_COLLECTION}#subheading`, title: item.title, pages } : null;
				})
				.filter(Boolean),
		}))
		.filter((section) => section.entries.length);

	// No property: whatever links the record already has are kept.
	const header = parseHeaderLinks(frontmatterOf(app, file).header_links);
	left.push(...header.bad.map((line) => `header link "${line}" (write it as Label | https://address)`));
	summary.push(...header.links.map((l) => `header link: ${l.label}`));

	return { fields: { wikiHome: home?.uri, wikiSections, ...(header.links.length ? { links: header.links } : {}) }, summary, left };
}

async function send(client: PdsClient, publicationUri: string, built: Built): Promise<void> {
	try {
		const rkey = client.rkey(publicationUri);
		const existing = await client.getRecordAt(SITE_COLLECTION, rkey);
		// Fields set elsewhere (menu, header links) are kept.
		const record: Record<string, unknown> = {
			...((existing?.value ?? {}) as Record<string, unknown>),
			$type: SITE_COLLECTION,
			subject: publicationUri,
			...built.fields,
			updatedAt: new Date().toISOString(),
		};
		if (!built.fields.wikiHome) delete record.wikiHome;
		await client.putRecordAt(SITE_COLLECTION, rkey, record);
		new Notice("HubManager: published the wiki sidebar.");
	} catch (error) {
		fail("the sidebar wasn't published", error);
	}
}

class SidebarPreview extends Modal {
	constructor(
		app: App,
		private built: Built,
		private confirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: "Publish the wiki sidebar?" });
		contentEl.createEl("p", { text: "This is a public record." });
		row(contentEl, "Goes out", this.built.summary.join("; ") || "nothing");
		if (this.built.left.length) row(contentEl, "Left out", this.built.left.join("; "), true);
		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Publish")
					.setCta()
					.onClick(() => {
						this.close();
						this.confirm();
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
