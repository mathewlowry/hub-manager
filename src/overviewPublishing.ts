/**
 * Publishing an Overview (batch 3): a note in the Overviews folder with
 * `source: overview`, `publish: true` and a list of `selection_tags`.
 *
 * Always written: a Semble collection and a MyHub sidecar holding the tags.
 * With text under the heading, also a `site.standard.document`, its Semble URL
 * card and a note card with the tags as hashtags. All share one record key, so
 * the note keeps a single `rkey` (and `note_rkey`).
 *
 * Plan: `projects/MyHub/planning/HubManager publishing - batch 3 Overviews plan.md`.
 * Pictures in the text are uploaded and listed in the sidecar, as for hosted
 * items. Desktop only.
 */

import { App, Modal, Notice, Platform, Setting, TFile } from "obsidian";
import { loadRecords, syncOverviews } from "./overviewSync";
import { isInside } from "./paths";
import { PdsClient } from "./publish/atproto";
import { buildNoteCard, buildUrlCard, CARD_COLLECTION, hashtagsFor, noteBelongsTo, noteText } from "./publish/cards";
import { blobUrl, fillImageUrls, findImageEmbeds, replaceImageEmbeds } from "./publish/images";
import {
	collectionDescription,
	COLLECTION_COLLECTION,
	LINK_COLLECTION,
	Member,
	membersOf,
	NAME_LIMIT,
	overviewAddress,
	shorten,
} from "./publish/overview";
import { BlobRef, buildDocumentRecord, deriveDocumentPath, DOCUMENT_COLLECTION } from "./publish/record";
import { legacyAddresses, SIDECAR_COLLECTION } from "./publish/sidecar";
import { markdownToPlainText, transformObsidianMarkdown } from "./publish/transform";
import {
	chooseDate,
	ChosenDate,
	fail,
	frontmatterOf,
	Picture,
	Publisher,
	row,
	splitLeadingHeading,
	str,
	UnpublishModal,
	whyBlockedByTag,
} from "./publishing";
import { HubManagerSettings } from "./types";

function selectionTags(app: App, file: TFile): string[] {
	const raw: unknown = frontmatterOf(app, file).selection_tags;
	const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
	return list.map((tag) => String(tag).trim().replace(/^#/, "")).filter(Boolean).slice(0, 200);
}

function outsideOverviewFence(app: App, settings: HubManagerSettings, file: TFile, requireFlag = true): string | null {
	if (file.extension !== "md") return "it isn't a note";
	if (!isInside(file, settings.overviewsFolder)) return `it isn't inside ${settings.overviewsFolder}`;
	const fm = frontmatterOf(app, file);
	if (fm.source !== "overview") return "it isn't marked source: overview";
	if (requireFlag && fm.publish !== true) return "it doesn't have publish: true";
	return null;
}

export function whyNotPublishableOverview(app: App, settings: HubManagerSettings, file: TFile, requireFlag = true): string | null {
	const outside = outsideOverviewFence(app, settings, file, requireFlag);
	if (outside) return outside;
	if (str(frontmatterOf(app, file).visibility).toLowerCase() === "private") return "it's marked visibility: private, and these records are public";
	if (!selectionTags(app, file).length) return "it has no selection_tags";
	return whyBlockedByTag(app, settings, file);
}

/** Anything besides the properties, comments and a leading `# ` heading? */
function hasText(app: App, file: TFile): boolean {
	const cache = app.metadataCache.getFileCache(file);
	const sections = (cache?.sections ?? []).filter((section) => section.type !== "yaml" && section.type !== "comment");
	if (sections[0]?.type === "heading" && cache?.headings?.[0]?.level === 1) sections.shift();
	return sections.length > 0;
}

/**
 * Where a published page may link to for this Overview, or null when the link
 * must stay plain text. The same rule as `isLinkable` for pages: it could be
 * published, or it's already online and only held.
 *
 * An Overview without text has its key as its address, so it can't be linked
 * to until it has been published once.
 */
export function overviewLink(app: App, settings: HubManagerSettings, file: TFile): { path: string; rkey: string; isPage: boolean } | null {
	const fm = frontmatterOf(app, file);
	const rkey = str(fm.rkey);
	if (whyNotPublishableOverview(app, settings, file, !rkey) !== null) return null;
	if (hasText(app, file)) {
		const slug = deriveDocumentPath(file.path, settings.overviewsFolder, str(fm.slug) || undefined);
		return { path: `/overviews${slug}`, rkey, isPage: true };
	}
	return rkey ? { path: `/overviews/${rkey}`, rkey, isPage: false } : null;
}

export function canPublishOverview(app: App, settings: HubManagerSettings): boolean {
	if (!Platform.isDesktopApp) return false;
	const file = app.workspace.getActiveFile();
	return !!file && outsideOverviewFence(app, settings, file) === null;
}

export function canUnpublishOverview(app: App, settings: HubManagerSettings): boolean {
	if (!Platform.isDesktopApp) return false;
	const file = app.workspace.getActiveFile();
	if (!file || file.extension !== "md" || !isInside(file, settings.overviewsFolder)) return false;
	return str(frontmatterOf(app, file).rkey) !== "";
}

interface OverviewDraft {
	rkey: string;
	title: string;
	/** "" when the Overview has no text. */
	markdown: string;
	path: string;
	hubUrl: string;
	tags: string[];
	date: ChosenDate;
	members: Member[];
	/** Old addresses (`interim_url`), for redirects. */
	legacy: string[];
	warnings: string[];
	/** Pictures inside the text, in placeholder order. */
	pictures: Picture[];
}

export async function publishOverviewActive(app: App, settings: HubManagerSettings, publisher: Publisher): Promise<void> {
	const file = app.workspace.getActiveFile();
	if (!file) return;
	const reason = whyNotPublishableOverview(app, settings, file);
	if (reason) {
		new Notice(`HubManager: not published, because ${reason}.`);
		return;
	}
	if (!settings.publicationUri) {
		new Notice("HubManager: choose a publication first.");
		publisher.choosePublication(() => void publishOverviewActive(app, settings, publisher));
		return;
	}
	try {
		const client = await publisher.connect();
		const draft = await prepareOverview(app, settings, publisher, client, file);
		new OverviewPreview(app, draft, () => void sendOverview(app, settings, client, file, draft)).open();
	} catch (error) {
		fail("could not prepare the publish", error);
	}
}

export async function prepareOverview(app: App, settings: HubManagerSettings, publisher: Publisher, client: PdsClient, file: TFile): Promise<OverviewDraft> {
	const publication = await client.getPublication(client.rkey(settings.publicationUri));
	const hubUrl = String(publication?.value?.url ?? "").trim().replace(/\/+$/, "");
	if (!hubUrl) throw new Error("the chosen publication has no web address, or isn't on your PDS. Choose one again");

	const fm = frontmatterOf(app, file);
	const content = await app.vault.read(file);
	const { heading, rest } = splitLeadingHeading(content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ""));
	const embeds = findImageEmbeds(rest);
	const { pictures, pictureProblems, indexOf } = await publisher.preparePictures(file, embeds);
	const withPictures = replaceImageEmbeds(rest, embeds, indexOf);
	const markdown = transformObsidianMarkdown(withPictures, publisher.wikilinkResolver(client, file, hubUrl)).text.trim();
	const slug = deriveDocumentPath(file.path, settings.overviewsFolder, str(fm.slug) || undefined);
	const tags = selectionTags(app, file);
	const old = legacyAddresses(fm.interim_url);

	return {
		rkey: str(fm.rkey),
		title: heading || str(fm.title) || file.basename,
		markdown,
		path: `/overviews${slug}`,
		hubUrl,
		tags,
		date: chooseDate(fm.published_at, new Date().toISOString()),
		members: membersOf(tags, hubUrl, await loadRecords(client)),
		legacy: old.addresses,
		warnings: [
			...pictureProblems,
			...old.bad.map((address) => `interim_url "${address}"`),
		],
		pictures,
	};
}

/** `bulk`: no notices or collection links, and failures are thrown. */
export async function sendOverview(app: App, settings: HubManagerSettings, client: PdsClient, file: TFile, draft: OverviewDraft, bulk = false): Promise<void> {
	// Checked again: the note could have changed while the preview was open.
	const reason = whyNotPublishableOverview(app, settings, file) ?? (str(frontmatterOf(app, file).rkey) === draft.rkey ? null : "the note changed while the preview was open");
	if (reason) {
		if (bulk) throw new Error(reason);
		new Notice(`HubManager: not published, because ${reason}.`);
		return;
	}

	let rkey = draft.rkey;
	const keepKey = async (uri: string) => {
		rkey = client.rkey(uri);
		await app.fileManager.processFrontMatter(file, (fm) => {
			fm.rkey = rkey;
			// The address is fixed at first publish.
			if (draft.markdown && !str(fm.slug)) fm.slug = draft.path.replace(/^\/overviews\//, "");
			if (draft.date.writeBack) fm.published_at = draft.date.publishedAt.slice(0, 10);
		});
	};

	try {
		const createdAt = draft.date.publishedAt;
		const now = new Date().toISOString();
		const existing = rkey ? await client.getRecordAt(COLLECTION_COLLECTION, rkey) : null;
		let subject = "";

		// Pictures first: if one fails, no page is left pointing at nothing.
		const blobs: BlobRef[] = [];
		for (const picture of draft.pictures) blobs.push(await client.uploadBlob(picture.prepared.data, picture.prepared.mimeType));
		const markdown = fillImageUrls(
			draft.markdown,
			blobs.map((blob) => blobUrl(client.pdsUrl, client.did, blob.ref.$link)),
		);

		// The document comes first when there is one: it sets the shared key.
		if (draft.markdown) {
			const record = buildDocumentRecord({
				siteUri: settings.publicationUri,
				title: draft.title,
				path: draft.path,
				tags: draft.tags.slice(0, 100),
				publishedAt: createdAt,
				updatedAt: rkey ? now : undefined,
				markdown,
				plainText: markdownToPlainText(markdown),
			}) as unknown as Record<string, unknown>;
			const ref = rkey ? await client.putRecordAt(DOCUMENT_COLLECTION, rkey, record) : await client.createRecordIn(DOCUMENT_COLLECTION, record);
			subject = ref.uri;
			if (!draft.rkey) await keepKey(ref.uri);
		}

		const collection = (slug: string): Record<string, unknown> => ({
			$type: COLLECTION_COLLECTION,
			name: shorten(draft.title, NAME_LIMIT),
			description: collectionDescription(overviewAddress(draft.hubUrl, slug), hashtagsFor(draft.tags)),
			accessType: "CLOSED",
			collaborators: [],
			createdAt: existing?.value?.createdAt ?? now,
			updatedAt: now,
		});
		const slug = draft.markdown ? draft.path.replace(/^\/overviews\//, "") : "";
		// Without text the address ends in the key, which a new collection only
		// gets once it's written.
		if (!rkey) await keepKey((await client.createRecordIn(COLLECTION_COLLECTION, collection("new"))).uri);
		const collectionRef = await client.putRecordAt(COLLECTION_COLLECTION, rkey, collection(slug || rkey));
		if (!subject) subject = collectionRef.uri;

		await client.putRecordAt(SIDECAR_COLLECTION, rkey, {
			$type: SIDECAR_COLLECTION,
			subject,
			selection: { anyTags: draft.tags },
			// The sidecar is what keeps the pictures on the PDS.
			...(blobs.length
				? { item: { source: "hosted", images: draft.pictures.map((picture, i) => ({ name: picture.name, image: blobs[i], ...(picture.alt ? { alt: picture.alt } : {}) })) } }
				: {}),
			...(draft.legacy.length ? { legacy: draft.legacy } : {}),
			updatedAt: now,
		});

		let noteRkey = str(frontmatterOf(app, file).note_rkey);
		if (noteRkey) {
			const note = await client.getRecordAt(CARD_COLLECTION, noteRkey);
			if (note && !noteBelongsTo(note.value, rkey)) noteRkey = "";
		}
		if (draft.markdown) {
			const url = overviewAddress(draft.hubUrl, slug);
			const card = await client.putRecordAt(CARD_COLLECTION, rkey, buildUrlCard({ url, title: draft.title, createdAt }));
			const noteCard = buildNoteCard({ url, text: noteText(draft.tags), parent: card, createdAt });
			if (noteRkey) await client.putRecordAt(CARD_COLLECTION, noteRkey, noteCard);
			else {
				const created = await client.createRecordIn(CARD_COLLECTION, noteCard);
				await app.fileManager.processFrontMatter(file, (fm) => {
					fm.note_rkey = client.rkey(created.uri);
				});
			}
		} else if (draft.rkey) {
			// The text was removed: the page's records go.
			if (noteRkey) await client.deleteRecordAt(CARD_COLLECTION, noteRkey);
			await client.deleteRecordAt(CARD_COLLECTION, rkey);
			await client.deleteRecordAt(DOCUMENT_COLLECTION, rkey);
			await app.fileManager.processFrontMatter(file, (fm) => {
				delete fm.note_rkey;
			});
		}

		if (bulk) return;
		const [result] = await syncOverviews(client, rkey);
		new Notice(
			`HubManager: ${draft.rkey ? "updated" : "published"} "${draft.title}". Semble collection: ${result?.added.length ?? 0} added, ${result?.removed ?? 0} removed.`,
			8000,
		);
	} catch (error) {
		if (bulk) throw error;
		fail(rkey ? `"${draft.title}" is only partly published. Publish it again to finish` : "publishing failed, and nothing was changed", error);
	}
}

export function unpublishOverviewActive(app: App, publisher: Publisher): void {
	const file = app.workspace.getActiveFile();
	if (!file) return;
	const fm = frontmatterOf(app, file);
	const rkey = str(fm.rkey);
	if (!rkey) return;
	const title = str(fm.title) || file.basename;

	const remove = async () => {
		try {
			const client = await publisher.connect();
			const collectionUri = `at://${client.did}/${COLLECTION_COLLECTION}/${rkey}`;
			for (const link of await client.listRecords(LINK_COLLECTION)) {
				if (link.value?.collection?.uri === collectionUri) await client.deleteRecordAt(LINK_COLLECTION, client.rkey(link.uri));
			}
			const noteRkey = str(frontmatterOf(app, file).note_rkey);
			if (noteRkey) {
				const note = await client.getRecordAt(CARD_COLLECTION, noteRkey);
				if (note && noteBelongsTo(note.value, rkey)) await client.deleteRecordAt(CARD_COLLECTION, noteRkey);
			}
			await client.deleteRecordAt(CARD_COLLECTION, rkey);
			await client.deleteRecordAt(DOCUMENT_COLLECTION, rkey);
			await client.deleteRecordAt(COLLECTION_COLLECTION, rkey);
			await client.deleteRecordAt(SIDECAR_COLLECTION, rkey);
			await app.fileManager.processFrontMatter(file, (front) => {
				delete front.rkey;
				delete front.note_rkey;
			});
			new Notice(`HubManager: unpublished "${title}" and removed its Semble collection.`);
		} catch (error) {
			fail(`"${title}" wasn't fully unpublished. Run it again`, error);
		}
	};

	new UnpublishModal(
		app,
		title,
		() => void remove(),
		"This deletes its Semble collection, MyHub sidecar and any page records from your PDS straight away. The items it gathered stay published.",
	).open();
}

/** What will be sent. Nothing goes until you click Publish. */
class OverviewPreview extends Modal {
	constructor(
		app: App,
		private draft: OverviewDraft,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		const d = this.draft;
		contentEl.createEl("h3", { text: d.rkey ? "Update this Overview?" : "Publish this Overview?" });
		row(contentEl, "Name", shorten(d.title, NAME_LIMIT));
		row(contentEl, "Tags it gathers", d.tags.join(", "));
		row(contentEl, "Address", d.markdown ? `${d.hubUrl}${d.path}` : `a page under ${d.hubUrl}/overviews/`);
		if (d.pictures.length) row(contentEl, "Pictures in the text", d.pictures.map((p) => p.name).join(", "));
		row(contentEl, "Text", d.markdown ? "yes: published as its own page, with a Semble card" : "none: a Semble collection and its page only");
		row(contentEl, "Items it gathers now", d.members.length ? `${d.members.length}: ${d.members.map((m) => m.title).join("; ")}` : "none yet", !d.members.length);
		if (d.legacy.length) row(contentEl, "Old addresses", d.legacy.join(", "));
	for (const warning of d.warnings) row(contentEl, "Left out", warning, true);
		const note = contentEl.createEl("p", { text: "These are public records, and the collection appears on your Semble profile." });
		note.style.color = "var(--text-muted)";

		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText(d.rkey ? "Update" : "Publish")
					.setCta()
					.onClick(() => {
						this.close();
						this.onConfirm();
					}),
			)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
