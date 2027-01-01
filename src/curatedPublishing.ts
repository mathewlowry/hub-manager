/**
 * Publishing a curated item (batch 2c): a Semble card for the link you curated,
 * a Semble note card with your commentary and hashtags, and a MyHub sidecar.
 * No `site.standard.document` and no publication: the text isn't yours to host.
 *
 * Plan: `projects/MyHub/planning/HubManager publishing - batch 2c curated items plan.md`.
 * Mathew's choices (2026-12-26): no "HTML version" line until the hub serves
 * item pages; `utm_` codes removed from the published link; the note card cut
 * at Semble's lexicon limit.
 *
 * The card is written first and its key becomes the note's `rkey`, shared with
 * the sidecar. A later failure means "publish again". Desktop only.
 */

import { App, Modal, Notice, Platform, Setting, TFile } from "obsidian";
import { formatBytes } from "./coverUpload";
import { refreshOverviews } from "./overviewRefresh";
import { isInside } from "./paths";
import { PdsClient, ListedRecord } from "./publish/atproto";
import { buildNoteCard, buildUrlCard, CARD_COLLECTION, noteBelongsTo } from "./publish/cards";
import { cleanUrl, curatedNoteText, noteCardPlainText } from "./publish/curated";
import { fillImageUrls, findImageEmbeds, replaceImageEmbeds } from "./publish/images";
import { BlobRef } from "./publish/record";
import { buildSidecar, BuiltSidecar, SIDECAR_COLLECTION } from "./publish/sidecar";
import { transformObsidianMarkdown } from "./publish/transform";
import {
	chooseDate,
	ChosenDate,
	dateFromFrontmatter,
	fail,
	frontmatterOf,
	hubTags,
	isVersionLabel,
	Picture,
	Publisher,
	row,
	splitLeadingHeading,
	str,
	UnpublishModal,
	whyBlockedByTag,
} from "./publishing";
import { describeTagPlan, planTagRecords, TagPlan, writeTagRecords } from "./tagRecords";
import { HubManagerSettings } from "./types";

/** The lexicon's limit for `body`, in bytes. */
const BODY_LIMIT = 100000;

// ── The fence ───────────────────────────────────────────────────────────

function outsideCuratedFence(app: App, settings: HubManagerSettings, file: TFile): string | null {
	if (file.extension !== "md") return "it isn't a note";
	if (!isInside(file, settings.curatedFolder)) return `it isn't inside ${settings.curatedFolder}`;
	const fm = frontmatterOf(app, file);
	if (fm.source !== "curated") return "it isn't marked source: curated";
	if (fm.publish !== true) return "it doesn't have publish: true";
	return null;
}

/** Why this curated note may not be published, or null when it may. */
export function whyNotPublishableCurated(app: App, settings: HubManagerSettings, file: TFile): string | null {
	const outside = outsideCuratedFence(app, settings, file);
	if (outside) return outside;
	const fm = frontmatterOf(app, file);
	if (str(fm.visibility).toLowerCase() === "private") return "it's marked visibility: private, and these records are public";
	if (!cleanUrl(str(fm.target_url))) return "it has no web address in target_url";
	return whyBlockedByTag(app, settings, file);
}

export function canPublishCurated(app: App, settings: HubManagerSettings): boolean {
	if (!Platform.isDesktopApp) return false;
	const file = app.workspace.getActiveFile();
	// A private or never-publish note still shows the command, so it can say why.
	return !!file && outsideCuratedFence(app, settings, file) === null;
}

export function canUnpublishCurated(app: App, settings: HubManagerSettings): boolean {
	if (!Platform.isDesktopApp) return false;
	const file = app.workspace.getActiveFile();
	if (!file || file.extension !== "md" || !isInside(file, settings.curatedFolder)) return false;
	return str(frontmatterOf(app, file).rkey) !== "";
}

// ── Publish ─────────────────────────────────────────────────────────────

interface CuratedDraft {
	rkey: string;
	existing: ListedRecord | null;
	url: string;
	/** The note's `target_url`, when tracking codes were removed from it. */
	urlAsSaved: string;
	title: string;
	description: string;
	author: string;
	siteName: string;
	publishedDate: string;
	imageUrl: string;
	date: ChosenDate;
	noteText: string;
	noteCut: boolean;
	sidecar: BuiltSidecar;
	tagPlan: TagPlan;
	pictures: Picture[];
	pictureProblems: string[];
}

export async function publishCuratedActive(app: App, settings: HubManagerSettings, publisher: Publisher): Promise<void> {
	const file = app.workspace.getActiveFile();
	if (!file) return;
	const reason = whyNotPublishableCurated(app, settings, file);
	if (reason) {
		new Notice(`HubManager: not published, because ${reason}.`);
		return;
	}
	try {
		const client = await publisher.connect();
		const draft = await prepareCurated(app, settings, publisher, client, file);
		new CuratedPreview(app, draft, () => void sendCurated(app, settings, client, file, draft)).open();
	} catch (error) {
		fail("could not prepare the publish", error);
	}
}

export async function prepareCurated(app: App, settings: HubManagerSettings, publisher: Publisher, client: PdsClient, file: TFile): Promise<CuratedDraft> {
	const fm = frontmatterOf(app, file);
	const rkey = str(fm.rkey);
	const content = await app.vault.read(file);
	const { heading, rest } = splitLeadingHeading(content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ""));

	const embeds = findImageEmbeds(rest);
	const { pictures, pictureProblems, indexOf } = await publisher.preparePictures(file, embeds);
	// Links to your own published pages need their address; without a saved
	// publication they become plain text.
	const pubUrl = settings.publicationUrl.trim().replace(/\/+$/, "");
	const resolve = pubUrl ? publisher.wikilinkResolver(client, file, pubUrl) : () => null;
	const transformed = transformObsidianMarkdown(replaceImageEmbeds(rest, embeds, indexOf), resolve).text;
	// The sidecar's body refers to each picture by its name (lexicon).
	const body = fillImageUrls(transformed, pictures.map((picture) => encodeURI(picture.name))).trim();
	if (new TextEncoder().encode(body).length > BODY_LIMIT) throw new Error("the commentary is too long for the MyHub record (100,000 bytes)");

	const note = curatedNoteText(noteCardPlainText(body), hubTags(fm));

	const sidecar = buildSidecar({
		source: "curated",
		subject: `at://${client.did}/${CARD_COLLECTION}/${rkey || "(new)"}`,
		type: fm.type,
		quality: fm.quality,
		version: undefined,
		tags: hubTags(fm),
		body,
		interimUrl: fm.interim_url,
		now: new Date().toISOString(),
	});

	const saved = str(fm.target_url);
	const url = cleanUrl(saved);
	const description = str(fm.description);
	const cover = str(fm.coverImage);

	return {
		rkey,
		existing: rkey ? await client.getRecordAt(CARD_COLLECTION, rkey) : null,
		url,
		urlAsSaved: url === saved ? "" : saved,
		title: heading || str(fm.title) || file.basename,
		description: isVersionLabel(description) ? "" : description,
		author: str(fm.author),
		siteName: str(fm.site),
		publishedDate: dateFromFrontmatter(fm.source_published) ?? "",
		imageUrl: /^https?:\/\/\S+$/i.test(cover) ? cover : "",
		date: chooseDate(fm.published_at, new Date().toISOString()),
		noteText: note.text,
		noteCut: note.cut,
		sidecar,
		tagPlan: await planTagRecords(app, settings, hubTags(fm)),
		pictures,
		pictureProblems,
	};
}

/** `bulk`: no notices, tag records or Overview refresh, and failures are thrown. */
export async function sendCurated(app: App, settings: HubManagerSettings, client: PdsClient, file: TFile, draft: CuratedDraft, bulk = false): Promise<void> {
	// Checked again: the note could have changed while the preview was open.
	const reason = whyNotPublishableCurated(app, settings, file) ?? (str(frontmatterOf(app, file).rkey) === draft.rkey ? null : "the note changed while the preview was open");
	if (reason) {
		new Notice(`HubManager: not published, because ${reason}.`);
		return;
	}

	let rkey = draft.rkey;
	try {
		// Pictures first: if one fails, nothing has been written yet.
		const blobs: BlobRef[] = [];
		for (const picture of draft.pictures) blobs.push(await client.uploadBlob(picture.prepared.data, picture.prepared.mimeType));

		const createdAt = draft.date.publishedAt;
		const card = buildUrlCard({
			url: draft.url,
			title: draft.title,
			description: draft.description,
			author: draft.author,
			siteName: draft.siteName,
			publishedDate: draft.publishedDate,
			imageUrl: draft.imageUrl,
			createdAt,
		});
		const ref = rkey ? await client.putRecordAt(CARD_COLLECTION, rkey, card) : await client.createRecordIn(CARD_COLLECTION, card);
		rkey = client.rkey(ref.uri);
		await app.fileManager.processFrontMatter(file, (fm) => {
			fm.rkey = rkey;
			if (draft.date.writeBack) fm.published_at = draft.date.publishedAt.slice(0, 10);
		});

		let noteRkey = str(frontmatterOf(app, file).note_rkey);
		if (noteRkey) {
			const existing = await client.getRecordAt(CARD_COLLECTION, noteRkey);
			// Someone else's card (a copied note): leave it alone, make our own.
			if (existing && !noteBelongsTo(existing.value, rkey)) noteRkey = "";
		}
		if (!draft.noteText) {
			if (noteRkey) await client.deleteRecordAt(CARD_COLLECTION, noteRkey);
			await app.fileManager.processFrontMatter(file, (fm) => {
				delete fm.note_rkey;
			});
		} else {
			const noteCard = buildNoteCard({ url: draft.url, text: draft.noteText, parent: ref, createdAt });
			if (noteRkey) await client.putRecordAt(CARD_COLLECTION, noteRkey, noteCard);
			else {
				const created = await client.createRecordIn(CARD_COLLECTION, noteCard);
				await app.fileManager.processFrontMatter(file, (fm) => {
					fm.note_rkey = client.rkey(created.uri);
				});
			}
		}

		const sidecar = { ...draft.sidecar.record, subject: ref.uri, updatedAt: new Date().toISOString() };
		if (blobs.length) {
			sidecar.item = {
				...sidecar.item,
				images: draft.pictures.map((picture, i) => ({
					name: picture.name,
					image: blobs[i],
					...(picture.alt ? { alt: picture.alt } : {}),
				})),
			};
		}
		await client.putRecordAt(SIDECAR_COLLECTION, rkey, sidecar as unknown as Record<string, unknown>);
		if (bulk) return;

		try {
			const clashes = await writeTagRecords(client, draft.tagPlan);
			if (clashes.length) new Notice(`HubManager: no tag record for ${clashes.join(", ")}.`, 10000);
		} catch (error) {
			fail(`"${draft.title}" is published, but its tag records weren't all written. Publish it again to retry`, error);
		}

		await refreshOverviews(client);
		new Notice(`HubManager: ${draft.rkey ? "updated" : "published"} "${draft.title}" (Semble card and MyHub sidecar).`, 8000);
	} catch (error) {
		if (bulk) throw error;
		fail(rkey === draft.rkey && !draft.rkey ? "publishing failed, and nothing was changed" : `"${draft.title}" is only partly published. Publish it again to finish`, error);
	}
}

// ── Unpublish ───────────────────────────────────────────────────────────

export function unpublishCuratedActive(app: App, publisher: Publisher): void {
	const file = app.workspace.getActiveFile();
	if (!file) return;
	const fm = frontmatterOf(app, file);
	const rkey = str(fm.rkey);
	if (!rkey) return;
	const title = str(fm.title) || file.basename;

	const remove = async () => {
		try {
			const client = await publisher.connect();
			const noteRkey = str(frontmatterOf(app, file).note_rkey);
			if (noteRkey) {
				const existing = await client.getRecordAt(CARD_COLLECTION, noteRkey);
				if (existing && noteBelongsTo(existing.value, rkey)) await client.deleteRecordAt(CARD_COLLECTION, noteRkey);
			}
			await client.deleteRecordAt(SIDECAR_COLLECTION, rkey);
			await client.deleteRecordAt(CARD_COLLECTION, rkey);
			await app.fileManager.processFrontMatter(file, (front) => {
				delete front.rkey;
				delete front.note_rkey;
			});
			await refreshOverviews(client);
			new Notice(`HubManager: unpublished "${title}" and removed its Semble cards.`);
		} catch (error) {
			// The note keeps its keys, so running it again finishes the job.
			fail(`"${title}" wasn't fully unpublished. Run it again`, error);
		}
	};

	new UnpublishModal(
		app,
		title,
		() => void remove(),
		"This deletes its Semble cards and MyHub sidecar from your PDS straight away. The page you curated isn't touched.",
	).open();
}

// ── Preview ─────────────────────────────────────────────────────────────

/** What will be sent. Nothing goes until you click Publish. */
class CuratedPreview extends Modal {
	constructor(
		app: App,
		private draft: CuratedDraft,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		const d = this.draft;
		contentEl.createEl("h3", { text: d.rkey ? "Update this curated item?" : "Publish this curated item?" });
		row(contentEl, "Title", d.title);
		row(contentEl, "Link", d.url);
		if (d.urlAsSaved) row(contentEl, "Tracking codes", "removed from the published link. Your note isn't changed.");
		const oldUrl = str((d.existing?.value as { content?: { url?: unknown } } | undefined)?.content?.url);
		if (oldUrl && oldUrl !== d.url) row(contentEl, "Check", `the card with this note's rkey points at ${oldUrl}. Publishing replaces it.`, true);
		if (d.rkey && !d.existing) row(contentEl, "Check", "this note has an rkey, but that card isn't on your PDS. It will be recreated.", true);
		row(contentEl, "Author / site", [d.author, d.siteName].filter(Boolean).join(" / ") || "none");
		row(contentEl, "Picture", d.imageUrl || "none");
		row(contentEl, "Date", `${d.date.publishedAt.slice(0, 10)}${d.date.source === "now" ? ", today: written into the note as published_at" : " (from published_at)"}`);
		if (d.date.unreadable) row(contentEl, "published_at", `"${d.date.unreadable}" isn't a date HubManager can read, so it will be replaced.`, true);

		contentEl.createEl("p").createEl("strong", { text: "Note card on Semble:" });
		const text = contentEl.createEl("p", { text: d.noteText || "none: no commentary and no hub tags" });
		text.style.whiteSpace = "pre-wrap";
		text.style.maxHeight = "12em";
		text.style.overflow = "auto";
		if (d.noteCut) row(contentEl, "Cut", "your commentary is too long for Semble, so the note card is shortened. The MyHub record keeps all of it.", true);

		row(contentEl, "MyHub sidecar", d.sidecar.summary.join("; "));
		row(contentEl, "Tag records", describeTagPlan(d.tagPlan), !!d.tagPlan.problem);
		for (const warning of d.sidecar.warnings) row(contentEl, "Left out of the sidecar", warning, true);
		if (d.pictures.length)
			row(contentEl, "Pictures in your commentary", d.pictures.map((p) => `${p.name} (${formatBytes(p.prepared.data.byteLength)})`).join(", "));
		for (const problem of d.pictureProblems) row(contentEl, "Picture left out", problem, true);

		const note = contentEl.createEl("p", { text: "These are public records, and the card appears on your Semble profile and in feeds." });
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
