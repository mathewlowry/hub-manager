/**
 * Publishing a hosted item to your PDS as a `site.standard.document` — batch 1.
 *
 * Plan: `projects/MyHub/planning/HubManager publishing - batch 1 plan.md`.
 * The publishing code underneath (`publish/`) comes from obsidian-standard-site
 * 0.6.0; this file is HubManager's own, and it is where the five fixes from
 * the throwaway-post test live:
 *
 * 1. **The fence** (`whyNotPublishable`). Only a hosted item inside the hosted
 *    folder, not in the archive, can be published. Checked again inside
 *    `publish()` itself, not only in whether the command appears — there is no
 *    route around it. There is no "Sync all".
 * 2. **`hub_tags`** become the record's tags. Obsidian's `tags` is ignored.
 * 3. **A cover image that is too big** is shrunk — a copy, in memory — and the
 *    preview says so (`coverUpload.ts`).
 * 4. **Unpublish** asks you to type the item's title first.
 * 5. **The publication** is always chosen by you, never guessed, and an
 *    existing publication is never changed.
 *
 * Plus Mathew's choice 4: a `[[wikilink]]` becomes a link only when its target
 * is itself publishable, so a published page never reveals the address of a
 * note outside the fence.
 *
 * Batch 2a (`HubManager publishing - batch 2 plan.md`, decided 2026-12-17),
 * four fixes from what the preview page found:
 *
 * 1. **Dates** (`chooseDate`). `published_at` is when the current version
 *    first went out. The record's date is the note's `published_at` when it
 *    has one; otherwise today, written into the note so typo fixes never move
 *    it. *Create new version* moves it to the archived copy (`newVersion.ts`).
 * 2. **Version-label summaries** (`isVersionLabel`). A `description` that is
 *    only "v1", "v4"… is left out; the preview says so.
 * 3. **Full addresses** for links between items: the publication's address
 *    plus the path, so other readers send people to the Hub.
 * 4. **The first heading is the title** (`splitLeadingHeading`, Mathew's
 *    choice 3b). When the text opens with a `# heading`, that heading becomes
 *    the record's title and is taken out of the published text, so readers
 *    don't show it twice. Otherwise the frontmatter `title` is used.
 *
 * Batch 2b, step 2: **the MyHub sidecar** (`publish/sidecar.ts`). Every
 * publish also writes an `ai.myhub.sidecar` record under the document's key
 * (Type, The Best, version, old address); unpublish deletes it. The document
 * goes first: if the sidecar then fails, the document stands, the note keeps
 * its rkey, and publishing again writes the sidecar.
 *
 * Batch 2b, step 3: **pictures inside the text** (`publish/images.ts`). Each
 * `![[picture.png]]` is uploaded (shrunk to fit, like the cover), linked from
 * the text by its address on the PDS, and listed in the sidecar's `images`,
 * which is what keeps the PDS from deleting it.
 *
 * Batch 2b, step 4: **Publish new version** (`publishNewVersionActive`). On a
 * live note whose new version hasn't gone out (what *Create new version*
 * leaves), the archived copy is published first, as a new record at its own
 * address, the one door through the archive fence; then the live record is
 * updated; the sidecars link them (`previous` / `current`). Plain "Publish
 * hosted item" is hidden on such a note, so the old version can't be lost.
 *
 * Desktop only: on a phone these commands don't appear (and there is no app
 * password there to use — see `credentials.ts`).
 */

import { App, Modal, Notice, Platform, Setting, TFile } from "obsidian";
import { loadAppPassword } from "./credentials";
import { CoverResult, formatBytes, prepareCover, prepareImageFile, PreparedCover } from "./coverUpload";
import { blobUrl, fillImageUrls, findImageEmbeds, ImageEmbed, MAX_IMAGES, replaceImageEmbeds } from "./publish/images";
import { neverPublishTagIn } from "./neverPublish";
import { overviewLink } from "./overviewPublishing";
import { refreshOverviews } from "./overviewRefresh";
import { isInside } from "./paths";
import { PdsClient, ListedRecord } from "./publish/atproto";
import { buildNoteCard, buildUrlCard, CARD_COLLECTION, noteBelongsTo, noteText } from "./publish/cards";
import { BlobRef, buildDocumentRecord, deriveDocumentPath, DOCUMENT_COLLECTION, DocumentRecord } from "./publish/record";
import { buildSidecar, BuiltSidecar, SIDECAR_COLLECTION, withPrevious } from "./publish/sidecar";
import { describeTagPlan, planTagRecords, TagPlan, writeTagRecords } from "./tagRecords";
import { markdownToPlainText, transformObsidianMarkdown, WikilinkResolver } from "./publish/transform";
import { HubManagerSettings } from "./types";

type Frontmatter = Record<string, unknown>;

export function frontmatterOf(app: App, file: TFile): Frontmatter {
	return (app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Frontmatter;
}

export function str(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

// ── Batch 2a helpers ────────────────────────────────────────────────────

/**
 * A frontmatter date as an ISO timestamp, or null when absent or unreadable.
 * `published_at` is usually a bare date (`2026-10-04`), which becomes midnight
 * UTC; a full timestamp is kept as given.
 */
export function dateFromFrontmatter(value: unknown): string | null {
	if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString();
	if (typeof value !== "string" || value.trim() === "") return null;
	const text = value.trim();
	const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00.000Z` : text);
	return isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export type DateSource = "published_at" | "now";

export interface ChosenDate {
	publishedAt: string;
	source: DateSource;
	/** True when `published_at` is missing (or unreadable) and should be written. */
	writeBack: boolean;
	/** The note's `published_at`, when it was there but couldn't be read. */
	unreadable?: string;
}

/**
 * Batch 2a, fix 1. `published_at` is when the *current version* first went
 * out (Mathew, 2026-12-17): the note's own date when it has one, else now.
 * *Create new version* moves the date to the archived copy, so the next
 * publish of the live note is the new version's first and gets today.
 *
 * Deliberately no fallback to the date of the record already on the PDS:
 * after a new version, that record carries the old version's date.
 */
export function chooseDate(fmValue: unknown, now: string): ChosenDate {
	const own = dateFromFrontmatter(fmValue);
	if (own) return { publishedAt: own, source: "published_at", writeBack: false };

	const unreadable = typeof fmValue === "string" && fmValue.trim() !== "" ? fmValue.trim() : undefined;
	return { publishedAt: now, source: "now", writeBack: true, unreadable };
}

/** Batch 2a, fix 2: "v1", "V4", "v2.1" — a version number, not a summary. */
export function isVersionLabel(description: string): boolean {
	return /^v\d+(\.\d+)*$/i.test(description.trim());
}

/**
 * Batch 2a, fix 4: when the text's first non-blank line is a level-1 heading,
 * return it (as plain text) and the text without it. Otherwise heading is null
 * and the text is unchanged.
 */
export function splitLeadingHeading(body: string): { heading: string | null; rest: string } {
	const match = body.match(/^(?:[ \t]*\r?\n)*#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\r?\n|$)/);
	if (!match) return { heading: null, rest: body };

	const raw = match[1].replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, display?: string) => display || target.split("/").pop() || target);
	const heading = markdownToPlainText(raw).trim();
	if (!heading) return { heading: null, rest: body };

	const rest = body.slice(match[0].length).replace(/^(?:[ \t]*\r?\n)+/, "");
	return { heading, rest };
}

/** `hub_tags` as a clean list, whichever YAML shape it arrived in. */
export function hubTags(fm: Frontmatter): string[] {
	const raw = fm.hub_tags;
	const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
	return list.map((tag) => String(tag).trim()).filter((tag) => tag.length > 0);
}

// ── The fence ───────────────────────────────────────────────────────────

/**
 * Why this file may not be published — or null when it may.
 *
 * Not affected by the "Enforce folder scope" setting, deliberately: that one
 * governs the local commands. This is the line between the vault and the
 * public web, and like `publish: false` at creation it is not a preference.
 * Which folder is the hosted folder *is* a setting, so the rule works in
 * anyone's vault.
 */
export function whyNotPublishable(app: App, settings: HubManagerSettings, file: TFile, requireFlag = true): string | null {
	return outsideFence(app, settings, file, requireFlag) ?? whyPrivate(app, file) ?? whyBlockedByTag(app, settings, file);
}

/** As for curated items and Overviews: a private note is never sent. */
function whyPrivate(app: App, file: TFile): string | null {
	const visibility = str(frontmatterOf(app, file).visibility).toLowerCase();
	return visibility === "private" ? "it's marked visibility: private, and these records are public" : null;
}

/**
 * A never-publish tag on the note. Kept apart from the rest of the fence so
 * that the publish commands still appear on such a note and can say why.
 */
export function whyBlockedByTag(app: App, settings: HubManagerSettings, file: TFile): string | null {
	const tag = neverPublishTagIn(app.metadataCache.getFileCache(file), settings.neverPublishTags);
	return tag ? `it's tagged ${tag}, which is never published` : null;
}

function outsideFence(app: App, settings: HubManagerSettings, file: TFile, requireFlag: boolean): string | null {
	if (file.extension !== "md") return "it isn't a note";
	if (!isInside(file, settings.siteFolder)) return `it isn't inside ${settings.siteFolder}`;
	if (isInside(file, settings.archiveFolder)) return "it's an archived version (those wait for \"Publish revision\")";

	const fm = frontmatterOf(app, file);
	// Wiki pages carry no `source`: being in the wiki folder makes them hosted.
	const wikiPage = !str(fm.source) && isInside(file, settings.wikiFolder);
	if (wikiPage && file.basename.toLowerCase() === "sidebar") return "it's the wiki sidebar (use \"Publish wiki sidebar\")";
	if (fm.source !== "hosted" && !wikiPage) return "it isn't marked source: hosted";
	if (fm.permanent === true) return "it's a permanent snapshot";
	if (requireFlag && fm.publish !== true) return "it doesn't have publish: true";
	return null;
}

/**
 * May a published page link to this note? Mathew's choice 4 (batch 1): only
 * when the note could itself be published, so a page never reveals a note
 * outside the fence. Plus (0.13.0): a note that is **already online** (has an
 * rkey) but held at `publish: false`, as *Create new version* holds a note
 * while the next version is written. `publish: false` holds, it doesn't
 * retract: the old version is still at that address, so the link reveals
 * nothing. Without this, every page republished during a revision lost its
 * links to the note being revised (found 2026-12-18, "MyHub.ai on the
 * ATmosphere" → "Visualising my Karpathy wiki").
 */
export function isLinkable(app: App, settings: HubManagerSettings, file: TFile): boolean {
	if (whyNotPublishable(app, settings, file) === null) return true;
	return whyNotPublishable(app, settings, file, false) === null && str(frontmatterOf(app, file).rkey) !== "";
}

export function canPublish(app: App, settings: HubManagerSettings): boolean {
	if (!Platform.isDesktopApp) return false;
	const file = app.workspace.getActiveFile();
	// Step 4: a live note whose new version hasn't gone out uses "Publish new
	// version" instead, so the old version isn't overwritten and lost.
	return !!file && outsideFence(app, settings, file, true) === null && pendingArchivedCopy(app, settings, file) === null;
}

// ── Step 4: publishing a new version ────────────────────────────────────

/** The note a `previous_version` (or `current_version`) wikilink points at. */
function linkedNote(app: App, from: TFile, value: unknown): TFile | null {
	const link = str(value);
	if (!link) return null;
	const target = link.replace(/^\[\[|\]\]$/g, "").split("|")[0].split("#")[0].trim();
	return target ? app.metadataCache.getFirstLinkpathDest(target, from.path) : null;
}

/**
 * Why this archived copy may not go out through "Publish new version", or null
 * when it may. The one door through the archive fence: a permanent hosted
 * snapshot in the archive folder, never published. Its own `publish: false`
 * is ignored, because *Create new version* always sets it; the live note's
 * `publish: true` is the release gate for both.
 */
export function whyNotPublishableArchive(app: App, settings: HubManagerSettings, file: TFile): string | null {
	if (file.extension !== "md") return "it isn't a note";
	if (!isInside(file, settings.archiveFolder)) return `it isn't inside ${settings.archiveFolder}`;
	const fm = frontmatterOf(app, file);
	if (fm.source !== "hosted") return "it isn't marked source: hosted";
	if (fm.permanent !== true) return "it isn't a permanent snapshot";
	if (str(fm.rkey)) return "it's already published";
	return null;
}

/**
 * The archived copy waiting to go out before this live note's new version,
 * or null. That's exactly what *Create new version* leaves behind: the live
 * note has a record (rkey) still showing the old version, no `published_at`
 * (moved to the copy), and a `previous_version` that has never been published.
 */
export function pendingArchivedCopy(app: App, settings: HubManagerSettings, file: TFile): TFile | null {
	const fm = frontmatterOf(app, file);
	if (!str(fm.rkey) || dateFromFrontmatter(fm.published_at) !== null) return null;
	const previous = linkedNote(app, file, fm.previous_version);
	if (!previous || whyNotPublishableArchive(app, settings, previous) !== null) return null;
	return previous;
}

export function canPublishNewVersion(app: App, settings: HubManagerSettings): boolean {
	if (!Platform.isDesktopApp) return false;
	const file = app.workspace.getActiveFile();
	return !!file && outsideFence(app, settings, file, true) === null && pendingArchivedCopy(app, settings, file) !== null;
}

export function canUnpublish(app: App, settings: HubManagerSettings): boolean {
	if (!Platform.isDesktopApp) return false;
	const file = app.workspace.getActiveFile();
	if (!file || file.extension !== "md" || !isInside(file, settings.siteFolder)) return false;
	return str(frontmatterOf(app, file).rkey) !== "";
}

// ── The publisher ───────────────────────────────────────────────────────

export class Publisher {
	private client: PdsClient | null = null;
	private clientKey = "";

	constructor(
		private app: App,
		private settings: () => HubManagerSettings,
		private save: () => Promise<void>,
	) {}

	/** Forget the login, e.g. after the handle or password changed. */
	reset(): void {
		this.client = null;
		this.clientKey = "";
	}

	/** Logged in, or an error that says what to set. */
	async connect(): Promise<PdsClient> {
		const { handle, pdsUrl } = this.settings();
		const password = loadAppPassword(this.app);
		if (!handle.trim()) throw new Error("set your handle in HubManager's settings first");
		if (!password) throw new Error("set your app password in HubManager's settings first (it's kept on this computer only)");

		const key = `${handle}|${pdsUrl}|${password}`;
		if (this.client && this.clientKey === key) return this.client;

		const client = new PdsClient();
		await client.login(handle.trim(), password, pdsUrl);
		this.client = client;
		this.clientKey = key;
		return client;
	}

	// ── Publish ─────────────────────────────────────────────────────────

	async publishActive(): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!file) return;

		const reason = whyNotPublishable(this.app, this.settings(), file);
		if (reason) {
			new Notice(`HubManager: not published, because ${reason}.`);
			return;
		}

		if (!this.settings().publicationUri) {
			new Notice("HubManager: choose a publication first.");
			this.choosePublication(() => void this.publishActive());
			return;
		}

		try {
			const client = await this.connect();
			const publication = await client.getPublication(client.rkey(this.settings().publicationUri));
			if (!publication) {
				new Notice("HubManager: the chosen publication isn't on your PDS any more. Choose one again.");
				this.choosePublication();
				return;
			}

			const pubUrl = String(publication.value?.url ?? "").trim().replace(/\/+$/, "");
			const draft = await this.prepare(client, file, pubUrl);
			new PreviewModal(this.app, draft, publication, () => void this.send(client, file, draft)).open();
		} catch (error) {
			fail("could not prepare the publish", error);
		}
	}

	/** Everything the preview shows, worked out before anything is sent. */
	private async prepare(client: PdsClient, file: TFile, pubUrl: string, opts: { archived?: boolean; currentUri?: string } = {}): Promise<Draft> {
		const settings = this.settings();
		const fm = frontmatterOf(this.app, file);
		const rkey = str(fm.rkey);

		const content = await this.app.vault.read(file);
		const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");

		// Fix 4: the opening heading becomes the title and leaves the text.
		const { heading, rest } = splitLeadingHeading(body);

		// Step 2b.3: pictures inside the text become placeholders here, real
		// addresses once uploaded (send).
		const { pictures, pictureProblems, indexOf } = await this.preparePictures(file, findImageEmbeds(rest));
		const withPictures = replaceImageEmbeds(rest, findImageEmbeds(rest), indexOf);
		const { text: markdown, references } = transformObsidianMarkdown(withPictures, this.wikilinkResolver(client, file, pubUrl));

		let existing: ListedRecord | null = null;
		if (rkey) existing = await client.getDocument(rkey);

		// Fix 2: a version label is not a summary.
		const rawDescription = str(fm.description);
		const droppedDescription = isVersionLabel(rawDescription) ? rawDescription : "";

		// Step 2b.2: the sidecar, built now so the preview can show it. Its
		// subject and date are filled in again at send time.
		const previous = this.previousVersion(client, file, fm.previous_version);
		const sidecar = buildSidecar({
			subject: rkey ? `at://${client.did}/${DOCUMENT_COLLECTION}/${rkey}` : `at://${client.did}/${DOCUMENT_COLLECTION}/(new)`,
			type: fm.type,
			quality: fm.quality,
			version: fm.version,
			previousUri: previous.uri,
			currentUri: opts.currentUri,
			permanent: opts.archived ? fm.permanent : undefined,
			interimUrl: fm.interim_url,
			now: new Date().toISOString(),
		});

		// Step 4: an archived copy's opening heading is the same as the current
		// version's, so readers would show two identical titles. "(v2)" tells
		// them apart, as the copy's frontmatter title already does.
		let title = heading || str(fm.title) || file.basename;
		const version = Number(fm.version);
		if (opts.archived && heading && Number.isInteger(version) && !/\(v\d+\)\s*$/.test(title)) title = `${title} (v${version})`;

		const path = deriveDocumentPath(file.path, settings.siteFolder, str(fm.slug) || undefined);

		return {
			file,
			// Step 2b.5: no cards for a permanent snapshot (whether other apps
			// should show old versions is still undecided), and none without a
			// web address to point at.
			cardUrl: opts.archived || !pubUrl ? "" : `${pubUrl}${path}`,
			noCardReason: opts.archived ? "old versions get no Semble card" : !pubUrl ? "the publication has no web address" : "",
			noteRkey: str(fm.note_rkey),
			rkey,
			existing,
			sidecar,
			previousNote: previous.note,
			pictures,
			pictureProblems,
			title,
			titleSource: heading ? "heading" : str(fm.title) ? "frontmatter" : "filename",
			path,
			description: droppedDescription ? "" : rawDescription,
			droppedDescription,
			date: chooseDate(fm.published_at, new Date().toISOString()),
			tags: hubTags(fm),
			tagPlan: await planTagRecords(this.app, settings, hubTags(fm)),
			markdown,
			references,
			cover: await prepareCover(this.app, fm.coverImage, file.path),
		};
	}

	/**
	 * Mathew's choice 4: a link becomes a link only when its target could
	 * itself be published (inside the fence, `publish: true`), or is already
	 * online and only held (`isLinkable`). Anything else is left as plain text,
	 * so no page ever points at a note outside the fence.
	 *
	 * Batch 2a, fix 3: the link is the full address (publication address plus
	 * path), not a bare path, which other readers resolve against themselves.
	 * Only if the publication has no address does it fall back to the path.
	 */
	wikilinkResolver(client: PdsClient, from: TFile, pubUrl: string): WikilinkResolver {
		return (target: string) => {
			const linkpath = target.split("#")[0] ?? target;
			const dest = this.app.metadataCache.getFirstLinkpathDest(linkpath, from.path);
			if (!dest) return null;
			// 0.25.0: Overviews live outside the hosted folder, at their own addresses.
			if (isInside(dest, this.settings().overviewsFolder)) {
				const overview = overviewLink(this.app, this.settings(), dest);
				if (!overview) return null;
				return {
					path: pubUrl ? `${pubUrl}${overview.path}` : overview.path,
					uri: overview.isPage && overview.rkey ? `at://${client.did}/${DOCUMENT_COLLECTION}/${overview.rkey}` : undefined,
				};
			}
			if (!isLinkable(this.app, this.settings(), dest)) return null;

			const fm = frontmatterOf(this.app, dest);
			const rkey = str(fm.rkey);
			const path = deriveDocumentPath(dest.path, this.settings().siteFolder, str(fm.slug) || undefined);
			return {
				path: pubUrl ? `${pubUrl}${path}` : path,
				uri: rkey ? `at://${client.did}/${DOCUMENT_COLLECTION}/${rkey}` : undefined,
			};
		};
	}

	/**
	 * Step 2b.3: each distinct picture embedded in the text, found in the vault
	 * and made ready to upload. A picture that can't be found or shrunk is left
	 * out of the text, and the preview says so. Past the lexicon's limit of
	 * MAX_IMAGES, the rest are left out too.
	 */
	async preparePictures(
		file: TFile,
		embeds: ImageEmbed[],
	): Promise<{ pictures: Picture[]; pictureProblems: string[]; indexOf: (embed: ImageEmbed) => number | null }> {
		const pictures: Picture[] = [];
		const pictureProblems: string[] = [];
		const byTarget = new Map<string, number | null>();

		for (const embed of embeds) {
			if (byTarget.has(embed.target)) continue;
			const dest = this.app.metadataCache.getFirstLinkpathDest(embed.target, file.path);
			if (!dest) {
				pictureProblems.push(`${embed.target} isn't in the vault`);
				byTarget.set(embed.target, null);
				continue;
			}
			if (pictures.length >= MAX_IMAGES) {
				pictureProblems.push(`${embed.target}: more than ${MAX_IMAGES} pictures, the limit`);
				byTarget.set(embed.target, null);
				continue;
			}
			const prepared = await prepareImageFile(this.app, dest);
			if (prepared.kind === "failed") {
				pictureProblems.push(`${dest.name} is too big and ${prepared.reason}`);
				byTarget.set(embed.target, null);
				continue;
			}
			byTarget.set(embed.target, pictures.length);
			pictures.push({ name: embed.target, alt: embed.alt, prepared: prepared.cover });
		}

		return { pictures, pictureProblems, indexOf: (embed) => byTarget.get(embed.target) ?? null };
	}

	/**
	 * The previous version's document address, when `previous_version` points
	 * at a note that has been published; otherwise `note` says why, for the
	 * preview. Archived copies go out through "Publish new version" (step 4).
	 */
	private previousVersion(client: PdsClient, from: TFile, value: unknown): { uri?: string; note?: string } {
		const link = str(value);
		if (!link) return {};
		const dest = linkedNote(this.app, from, value);
		if (!dest) return { note: `previous_version "${link}" isn't a note in the vault, so no link to it` };
		const rkey = str(frontmatterOf(this.app, dest).rkey);
		if (!rkey) return { note: `the previous version (${dest.basename}) isn't published yet, so no link to it` };
		return { uri: `at://${client.did}/${DOCUMENT_COLLECTION}/${rkey}` };
	}

	private async send(client: PdsClient, file: TFile, draft: Draft): Promise<void> {
		// Checked again here, after the preview: the note could have been moved
		// or edited while the preview was open. The fence is not only a menu.
		const reason = whyNotPublishable(this.app, this.settings(), file) ?? (pendingArchivedCopy(this.app, this.settings(), file) ? "its new version must go out with \"Publish new version\"" : null);
		if (reason) {
			new Notice(`HubManager: not published, because ${reason}.`);
			return;
		}

		try {
			const result = await this.publishOne(client, file, draft);
			await refreshOverviews(client);
			const verb = draft.rkey ? "updated" : "published";
			if (result.sidecarError) fail(`"${draft.title}" was ${verb}, but its MyHub sidecar wasn't written. Publish it again to retry`, result.sidecarError);
			if (result.cardError) fail(`"${draft.title}" was ${verb}, but its Semble cards weren't written. Publish it again to retry`, result.cardError);
			if (result.tagError) fail(`"${draft.title}" was ${verb}, but its tag records weren't all written. Publish it again to retry`, result.tagError);
			if (!result.sidecarError && !result.cardError)
				new Notice(`HubManager: ${verb} "${draft.title}", with its MyHub sidecar${draft.cardUrl ? " and Semble card" : ". No Semble card: the publication has no web address"}.`, 8000);
		} catch (error) {
			fail("publishing failed, and nothing was changed in the note", error);
		}
	}

	/**
	 * One note out: cover and pictures uploaded, the document written, the
	 * note's rkey (and `published_at`, when new) written back, then the sidecar.
	 * Throws if the document fails (nothing changed in the note). A sidecar
	 * failure comes back as `sidecarError`: the document stands.
	 */
	private async publishOne(
		client: PdsClient,
		file: TFile,
		draft: Draft,
		previousUri?: string,
	): Promise<{ uri: string; sidecarError?: unknown; cardError?: unknown; tagError?: unknown }> {
		{
			const coverImage =
				draft.cover.kind === "ready"
					? await client.uploadBlob(draft.cover.cover.data, draft.cover.cover.mimeType)
					: undefined;

			// Step 2b.3: upload the pictures, then put their addresses in the text.
			// Same picture, same bytes: the PDS stores it once, however often it's sent.
			const pictureBlobs: BlobRef[] = [];
			for (const picture of draft.pictures) {
				pictureBlobs.push(await client.uploadBlob(picture.prepared.data, picture.prepared.mimeType));
			}
			const markdown = fillImageUrls(
				draft.markdown,
				pictureBlobs.map((blob) => blobUrl(client.pdsUrl, client.did, blob.ref.$link)),
			);

			const now = new Date().toISOString();
			const record: DocumentRecord = buildDocumentRecord({
				siteUri: this.settings().publicationUri,
				title: draft.title,
				path: draft.path,
				description: draft.description || undefined,
				tags: draft.tags,
				// Batch 2a, fix 1: published_at, else now (see chooseDate).
				publishedAt: draft.date.publishedAt,
				updatedAt: draft.rkey ? now : undefined,
				markdown,
				plainText: markdownToPlainText(markdown),
				coverImage,
				references: draft.references,
			});

			const ref = draft.rkey
				? await client.updateDocument(draft.rkey, record)
				: await client.createDocument(record);

			// On publish only `rkey` changes, plus `slug` and `published_at` when
			// the note had none (batch 2a, fix 1) — written as a bare date, like the rest.
			const rkey = client.rkey(ref.uri);
			await this.app.fileManager.processFrontMatter(file, (fm) => {
				fm.rkey = rkey;
				if (draft.date.writeBack) fm.published_at = draft.date.publishedAt.slice(0, 10);
				// The address is fixed at first publish (Mathew, 2026-12-30), so
				// renaming or moving the note later changes nothing public.
				if (!str(fm.slug) && !draft.path.endsWith("/")) fm.slug = draft.path.slice(1);
			});

			// Step 2b.5: the Semble cards. Independent of the sidecar below: a
			// failure in either leaves the other to be written.
			let cardError: unknown;
			try {
				if (draft.cardUrl) await this.writeCards(client, file, draft, rkey);
			} catch (error) {
				cardError = error;
			}

			// Tag records, independent of the cards and the sidecar.
			let tagError: unknown;
			try {
				const clashes = await writeTagRecords(client, draft.tagPlan);
				if (clashes.length) new Notice(`HubManager: no tag record for ${clashes.join(", ")}.`, 10000);
			} catch (error) {
				tagError = error;
			}

			// Step 2b.2: the sidecar, under the document's key. The document is
			// already out and the note updated, so a failure here only means
			// "publish again", never a half-changed note.
			try {
				// The pictures go in the sidecar: it's what keeps them on the PDS.
				const base = previousUri ? withPrevious(draft.sidecar.record, previousUri) : draft.sidecar.record;
				const sidecar = { ...base, subject: ref.uri, updatedAt: new Date().toISOString() };
				if (pictureBlobs.length) {
					sidecar.item = {
						...sidecar.item,
						images: draft.pictures.map((picture, i) => ({
							name: picture.name,
							image: pictureBlobs[i],
							...(picture.alt ? { alt: picture.alt } : {}),
						})),
					};
				}
				await client.putRecordAt(SIDECAR_COLLECTION, rkey, sidecar as unknown as Record<string, unknown>);
			} catch (error) {
				return { uri: ref.uri, sidecarError: error, cardError, tagError };
			}
			return { uri: ref.uri, cardError, tagError };
		}
	}

	/**
	 * The URL card under the item's key, then the NOTE card with its hashtags.
	 * Both carry the item's publish date, so an old item backfilled later
	 * doesn't look new.
	 */
	private async writeCards(client: PdsClient, file: TFile, draft: Draft, rkey: string): Promise<void> {
		const createdAt = draft.date.publishedAt;
		const card = await client.putRecordAt(
			CARD_COLLECTION,
			rkey,
			buildUrlCard({ url: draft.cardUrl, title: draft.title, description: draft.description, createdAt }),
		);

		let noteRkey = str(frontmatterOf(this.app, file).note_rkey);
		if (noteRkey) {
			const existing = await client.getRecordAt(CARD_COLLECTION, noteRkey);
			// Someone else's card (a copied note): leave it alone, make our own.
			if (existing && !noteBelongsTo(existing.value, rkey)) noteRkey = "";
		}

		const text = noteText(draft.tags);
		if (!text) {
			if (noteRkey) await client.deleteRecordAt(CARD_COLLECTION, noteRkey);
			await this.app.fileManager.processFrontMatter(file, (fm) => {
				delete fm.note_rkey;
			});
			return;
		}

		const note = buildNoteCard({ url: draft.cardUrl, text, parent: card, createdAt });
		if (noteRkey) {
			await client.putRecordAt(CARD_COLLECTION, noteRkey, note);
			return;
		}
		const created = await client.createRecordIn(CARD_COLLECTION, note);
		await this.app.fileManager.processFrontMatter(file, (fm) => {
			fm.note_rkey = client.rkey(created.uri);
		});
	}

	/** Delete an item's cards. Deleting one that isn't there is harmless. */
	private async deleteCards(client: PdsClient, file: TFile, rkey: string): Promise<void> {
		const noteRkey = str(frontmatterOf(this.app, file).note_rkey);
		if (noteRkey) {
			const existing = await client.getRecordAt(CARD_COLLECTION, noteRkey);
			if (existing && noteBelongsTo(existing.value, rkey)) await client.deleteRecordAt(CARD_COLLECTION, noteRkey);
			await this.app.fileManager.processFrontMatter(file, (fm) => {
				delete fm.note_rkey;
			});
		}
		await client.deleteRecordAt(CARD_COLLECTION, rkey);
	}

	/**
	 * One note as part of "Publish everything": no preview, no tag records (they
	 * are written once at the end), and any failure is thrown.
	 */
	async publishInBulk(client: PdsClient, file: TFile, pubUrl: string, opts: { archived?: boolean; currentUri?: string } = {}): Promise<void> {
		const draft = await this.prepare(client, file, pubUrl, opts);
		const result = await this.publishOne(client, file, { ...draft, tagPlan: { tags: [], problem: "" } });
		const error = result.sidecarError ?? result.cardError;
		if (error) throw error;
	}

	// ── Publish new version (step 4) ────────────────────────────────────

	/**
	 * The archived copy first, as a new record at its own address, with its
	 * sidecar pointing at the current version; then the live note, updated in
	 * place, its sidecar pointing back. If the copy fails, the live note isn't
	 * touched, so the old version is never offline.
	 */
	async publishNewVersionActive(): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!file) return;
		const settings = this.settings();

		const archived = pendingArchivedCopy(this.app, settings, file);
		const reason = whyNotPublishable(this.app, settings, file) ?? (archived ? whyBlockedByTag(this.app, settings, archived) : null);
		if (reason || !archived) {
			new Notice(`HubManager: not published, because ${reason ?? "there's no unpublished archived version to keep online"}.`);
			return;
		}
		if (!settings.publicationUri) {
			new Notice("HubManager: choose a publication first.");
			this.choosePublication(() => void this.publishNewVersionActive());
			return;
		}

		try {
			const client = await this.connect();
			const publication = await client.getPublication(client.rkey(settings.publicationUri));
			if (!publication) {
				new Notice("HubManager: the chosen publication isn't on your PDS any more. Choose one again.");
				this.choosePublication();
				return;
			}
			const pubUrl = String(publication.value?.url ?? "").trim().replace(/\/+$/, "");
			const liveUri = `at://${client.did}/${DOCUMENT_COLLECTION}/${str(frontmatterOf(this.app, file).rkey)}`;

			const oldDraft = await this.prepare(client, archived, pubUrl, { archived: true, currentUri: liveUri });
			const newDraft = await this.prepare(client, file, pubUrl);
			new NewVersionModal(this.app, oldDraft, newDraft, publication, () => void this.sendNewVersion(client, file, archived, oldDraft, newDraft)).open();
		} catch (error) {
			fail("could not prepare the publish", error);
		}
	}

	private async sendNewVersion(client: PdsClient, file: TFile, archived: TFile, oldDraft: Draft, newDraft: Draft): Promise<void> {
		// Checked again after the preview, as for an ordinary publish.
		const settings = this.settings();
		const reason =
			whyNotPublishable(this.app, settings, file) ??
			whyNotPublishableArchive(this.app, settings, archived) ??
			whyBlockedByTag(this.app, settings, archived) ??
			(pendingArchivedCopy(this.app, settings, file)?.path === archived.path ? null : "the note changed while the preview was open");
		if (reason) {
			new Notice(`HubManager: not published, because ${reason}.`);
			return;
		}

		let oldResult: { uri: string; sidecarError?: unknown; cardError?: unknown; tagError?: unknown };
		try {
			oldResult = await this.publishOne(client, archived, oldDraft);
		} catch (error) {
			fail(`the old version ("${oldDraft.title}") couldn't be published, so the new one wasn't sent either. Nothing changed`, error);
			return;
		}

		let newResult: { uri: string; sidecarError?: unknown; cardError?: unknown; tagError?: unknown };
		try {
			newResult = await this.publishOne(client, file, newDraft, oldResult.uri);
		} catch (error) {
			fail(
				`the old version is now at its own address, but the new version wasn't published. Run "Publish hosted item" on this note to retry`,
				error,
			);
			return;
		}

		await refreshOverviews(client);
		const tagError = oldResult.tagError ?? newResult.tagError;
		if (tagError) fail("both versions are published, but their tag records weren't all written. Publish the new version again to retry", tagError);
		if (newResult.cardError) fail("both versions are published, but the new version's Semble cards weren't written. Publish it again to retry", newResult.cardError);
		const missing = [oldResult.sidecarError ? "the old version's" : "", newResult.sidecarError ? "the new version's" : ""].filter(Boolean);
		if (missing.length)
			fail(`both versions are published, but ${missing.join(" and ")} MyHub sidecar wasn't written. Publish the new version again to retry`, oldResult.sidecarError ?? newResult.sidecarError);
		else new Notice(`HubManager: published "${oldDraft.title}" at its own address, and updated "${newDraft.title}". Linked both ways.`);
	}

	// ── Unpublish ───────────────────────────────────────────────────────

	unpublishActive(): void {
		const file = this.app.workspace.getActiveFile();
		if (!file) return;
		const fm = frontmatterOf(this.app, file);
		const rkey = str(fm.rkey);
		if (!rkey) return;
		const title = str(fm.title) || file.basename;

		new UnpublishModal(this.app, title, async () => {
			try {
				const client = await this.connect();
				await client.deleteDocument(rkey);
				await this.app.fileManager.processFrontMatter(file, (front) => {
					delete front.rkey;
				});
				// Step 2b.2: the sidecar and Semble cards go too. Deleting one that
				// isn't there (an item published before they existed) is harmless.
				try {
					await client.deleteRecordAt(SIDECAR_COLLECTION, rkey);
				} catch (error) {
					fail(`"${title}" was unpublished, but its MyHub sidecar (key ${rkey}) couldn't be deleted`, error);
				}
				try {
					await this.deleteCards(client, file, rkey);
				} catch (error) {
					fail(`"${title}" was unpublished, but its Semble cards (key ${rkey}) couldn't be deleted`, error);
					return;
				}
				await refreshOverviews(client);
				new Notice(`HubManager: unpublished "${title}" and removed its Semble cards.`);
			} catch (error) {
				fail("unpublishing failed, and nothing was changed", error);
			}
		}).open();
	}

	// ── Publication ─────────────────────────────────────────────────────

	choosePublication(then?: () => void, onSaved?: () => void): void {
		new PublicationModal(this.app, this, this.settings(), async (choice) => {
			const settings = this.settings();
			settings.publicationUri = choice.uri;
			settings.publicationName = choice.name;
			settings.publicationUrl = choice.url;
			await this.save();
			new Notice(`HubManager: publishing to "${choice.name}".`);
			onSaved?.();
			then?.();
		}).open();
	}
}

interface Draft {
	file: TFile;
	/** The address the Semble cards point at; "" when there are to be none. */
	cardUrl: string;
	/** Why there are to be none, for the preview. */
	noCardReason: string;
	/** The note card the note already names, if any. */
	noteRkey: string;
	rkey: string;
	existing: ListedRecord | null;
	sidecar: BuiltSidecar;
	/** Why the previous version isn't linked, when it isn't. */
	previousNote?: string;
	/** Pictures inside the text, ready to upload, in placeholder order. */
	pictures: Picture[];
	/** Pictures left out of the text, and why. */
	pictureProblems: string[];
	title: string;
	titleSource: "heading" | "frontmatter" | "filename";
	path: string;
	description: string;
	/** The note's description when it was left out as a version label. */
	droppedDescription: string;
	date: ChosenDate;
	tags: string[];
	tagPlan: TagPlan;
	markdown: string;
	references: Array<{ uri: string }>;
	cover: CoverResult;
}

export interface Picture {
	/** As written in the embed, e.g. `diagram.png`: the sidecar's `name`. */
	name: string;
	alt: string;
	prepared: PreparedCover;
}

export function fail(what: string, error: unknown): void {
	const message = error instanceof Error ? error.message : String(error);
	console.error(`[hub-manager] ${what}`, error);
	new Notice(`HubManager: ${what}: ${message}`, 10000);
}

// ── Dialogs ─────────────────────────────────────────────────────────────

export function row(parent: HTMLElement, label: string, value: string, warn = false): void {
	const line = parent.createEl("p");
	line.createEl("strong", { text: `${label}: ` });
	const span = line.createSpan({ text: value });
	if (warn) span.style.color = "var(--text-error)";
}

/** Every row the publish preview shows for one note. */
function renderDraft(contentEl: HTMLElement, d: Draft, pubName: string, pubUrl: string, previousOverride?: string): void {
	const titleFrom =
		d.titleSource === "heading"
			? "the text's first heading, which is taken out of the published text"
			: d.titleSource === "frontmatter"
				? "the frontmatter title: the text doesn't open with a # heading"
				: "the file name: no heading and no title";
	row(contentEl, "Title", `${d.title} (from ${titleFrom})`, d.titleSource === "filename");
	row(contentEl, "Publication", pubUrl ? `${pubName} (${pubUrl})` : pubName);
	row(contentEl, "Address", pubUrl ? `${pubUrl}${d.path}` : d.path);

	if (!d.rkey) row(contentEl, "What happens", "A new record is created on your PDS.");
	else if (d.existing) row(contentEl, "What happens", "The existing record is updated.");
	else row(contentEl, "What happens", "This note has an rkey, but that record isn't on your PDS. It will be recreated under the same rkey.", true);

	const day = d.date.publishedAt.slice(0, 10);
	if (d.date.source === "published_at") row(contentEl, "Date", `${day} (from published_at)`);
	else
		row(
			contentEl,
			"Date",
			`${day}, today: this version's first publish. Written into the note as published_at, so it won't change until the next new version.`,
		);
	if (d.date.unreadable) row(contentEl, "published_at", `"${d.date.unreadable}" isn't a date HubManager can read, so it will be replaced.`, true);

	row(contentEl, "Tags (from hub_tags)", d.tags.length ? d.tags.join(", ") : "none");
	row(contentEl, "Tag records", describeTagPlan(d.tagPlan), !!d.tagPlan.problem);
	if (d.droppedDescription)
		row(contentEl, "Description", `none. "${d.droppedDescription}" is a version number, not a summary, so it's left out. Your note isn't changed.`, true);
	else row(contentEl, "Description", d.description || "none");

	const cover = d.cover;
	if (cover.kind === "none") row(contentEl, "Cover image", "none");
	else if (cover.kind === "missing") row(contentEl, "Cover image", `"${cover.given}" isn't in the vault. Publishing without a cover.`, true);
	else if (cover.kind === "failed") row(contentEl, "Cover image", `${cover.file.name} is too big and ${cover.reason}. Publishing without a cover.`, true);
	else if (cover.cover.shrunk)
		row(
			contentEl,
			"Cover image",
			`${cover.cover.file.name}, shrunk from ${formatBytes(cover.cover.originalBytes)} to ${formatBytes(cover.cover.data.byteLength)} for the upload. Your file isn't changed.`,
		);
	else row(contentEl, "Cover image", `${cover.cover.file.name}, ${formatBytes(cover.cover.originalBytes)}`);

	if (d.references.length)
		row(contentEl, "Links to other published items", `${d.references.length}${pubUrl ? `, as full addresses on ${pubUrl}` : ""}`);

	row(contentEl, "MyHub sidecar", `${d.sidecar.summary.join("; ")}. Written under the same key, after the document.`);
	for (const warning of d.sidecar.warnings) row(contentEl, "Left out of the sidecar", warning, true);
	if (previousOverride) row(contentEl, "Previous version", previousOverride);
	else if (d.previousNote) row(contentEl, "Previous version", d.previousNote);

	if (d.pictures.length) {
		const shrunk = d.pictures.filter((p) => p.prepared.shrunk).length;
		const list = d.pictures.map((p) => (p.prepared.shrunk ? `${p.name} (shrunk from ${formatBytes(p.prepared.originalBytes)})` : p.name));
		row(
			contentEl,
			"Pictures in the text",
			`${d.pictures.length}: ${list.join(", ")}. Uploaded to your PDS, kept there by the sidecar, linked from the text${shrunk ? "; shrunk copies only, your files aren't changed" : ""}.`,
		);
	} else row(contentEl, "Pictures in the text", "none");
	for (const problem of d.pictureProblems) row(contentEl, "Picture left out", problem, true);

	// Step 2b.6: every record that will be written (or removed) on the PDS.
	contentEl.createEl("p").createEl("strong", { text: "Records on your PDS:" });
	const list = contentEl.createEl("ul");
	for (const line of recordsFor(d)) list.createEl("li", { text: line });
}

/** One line per record a publish of this draft writes or removes. */
function recordsFor(d: Draft): string[] {
	const lines = [
		`The document (${DOCUMENT_COLLECTION}): ${d.existing ? "updated" : "new"}`,
		`The MyHub sidecar (${SIDECAR_COLLECTION}): ${d.existing ? "rewritten" : "new"}`,
	];
	if (!d.cardUrl) return [...lines, `No Semble cards: ${d.noCardReason}`];
	lines.push(`A Semble card for the page (${CARD_COLLECTION}): points at ${d.cardUrl}`);
	const text = noteText(d.tags);
	if (text) lines.push(`A Semble note card (${CARD_COLLECTION}) with: ${text}`);
	else if (d.noteRkey) lines.push("The Semble note card is removed: there are no hub tags now");
	else lines.push("No Semble note card: there are no hub tags");
	return lines;
}

/**
 * Step 4: both versions, in the order they go out. Nothing is sent until you
 * click; if the old version fails, the new one isn't sent.
 */
class NewVersionModal extends Modal {
	constructor(
		app: App,
		private oldDraft: Draft,
		private newDraft: Draft,
		private publication: ListedRecord,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		const pubName = String(this.publication.value?.name ?? "(no name)");
		const pubUrl = String(this.publication.value?.url ?? "").replace(/\/+$/, "");
		const oldAddress = pubUrl ? `${pubUrl}${this.oldDraft.path}` : this.oldDraft.path;

		contentEl.createEl("h3", { text: "Publish the new version, keeping the old one online?" });
		contentEl.createEl("p", {
			text: "Two steps, in this order. First the old version goes out as a new record at its own address, so it stays readable. Then this note's record is updated with the new version, and each links to the other. If the first step fails, the second doesn't happen.",
		});

		contentEl.createEl("h4", { text: "1. The old version, at its own address" });
		renderDraft(contentEl, this.oldDraft, pubName, pubUrl);
		contentEl.createEl("h4", { text: "2. The new version, replacing it at the usual address" });
		renderDraft(contentEl, this.newDraft, pubName, pubUrl, `the old version, published in step 1 at ${oldAddress}`);

		const note = contentEl.createEl("p", {
			text: "Embedded notes (![[note]]) are left out, and links to notes that aren't published become plain text.",
		});
		note.style.color = "var(--text-muted)";

		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText("Publish both")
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

/** What will be sent, and where. Nothing goes until you click Publish. */
class PreviewModal extends Modal {
	constructor(
		app: App,
		private draft: Draft,
		private publication: ListedRecord,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		const d = this.draft;
		const pubName = String(this.publication.value?.name ?? "(no name)");
		const pubUrl = String(this.publication.value?.url ?? "").replace(/\/+$/, "");

		contentEl.createEl("h3", { text: d.rkey ? "Update this item?" : "Publish this item?" });
		renderDraft(contentEl, d, pubName, pubUrl);

		const note = contentEl.createEl("p", {
			text: "Embedded notes (![[note]]) are left out, and links to notes that aren't published become plain text.",
		});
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

/** Type the title to confirm. It stops the accident, not the intention. */
export class UnpublishModal extends Modal {
	constructor(
		app: App,
		private title: string,
		private onConfirm: () => void,
		/** What goes, when it isn't a hosted item's records. */
		private what?: string,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h3", { text: "Unpublish this item?" });
		contentEl.createEl("p", {
			text: this.what ?? "This deletes its record, MyHub sidecar and Semble cards from your PDS straight away, and the PDS then clears away its pictures. Its page stops working, and anything linking to the record breaks.",
		});
		contentEl.createEl("p", {
			text: "Publishing it again later makes a new record, not the old one back. The note itself stays in your vault, unchanged apart from losing its rkey.",
		});
		contentEl.createEl("p", { text: `Type the title to confirm: ${this.title}` });

		let typed = "";
		let button: { setDisabled: (disabled: boolean) => unknown } | null = null;
		const matches = () => typed.trim().toLowerCase() === this.title.trim().toLowerCase();

		new Setting(contentEl).addText((text) => {
			text.onChange((value) => {
				typed = value;
				button?.setDisabled(!matches());
			});
			window.setTimeout(() => text.inputEl.focus(), 0);
		});

		new Setting(contentEl)
			.addButton((b) => {
				button = b;
				b.setButtonText("Unpublish")
					.setWarning()
					.setDisabled(true)
					.onClick(() => {
						if (!matches()) return;
						this.close();
						this.onConfirm();
					});
			})
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

interface PublicationChoice {
	uri: string;
	name: string;
	url: string;
}

/**
 * Choose which publication documents go into, or make a new one.
 *
 * Never picks for you, even when there is only one: the test found six on
 * Mathew's PDS, made by other apps. And it only *reads* existing ones — the
 * only publication it ever writes is one you create here.
 */
class PublicationModal extends Modal {
	constructor(
		app: App,
		private publisher: Publisher,
		private settings: HubManagerSettings,
		private onChoose: (choice: PublicationChoice) => Promise<void>,
	) {
		super(app);
	}

	onOpen(): void {
		void this.render();
	}

	private async render(): Promise<void> {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h3", { text: "Choose a publication" });
		const status = contentEl.createEl("p", { text: "Loading your publications…" });

		let client: PdsClient;
		let publications: ListedRecord[];
		try {
			client = await this.publisher.connect();
			publications = await client.listPublications();
		} catch (error) {
			status.setText(`Couldn't load them: ${error instanceof Error ? error.message : String(error)}`);
			status.style.color = "var(--text-error)";
			return;
		}

		status.setText(
			publications.length
				? "These are already on your PDS, some probably made by other apps. Picking one doesn't change it."
				: "There are no publications on your PDS yet. Make one below.",
		);

		for (const pub of publications) {
			const name = String(pub.value?.name ?? "") || client.rkey(pub.uri);
			const url = String(pub.value?.url ?? "");
			const chosen = pub.uri === this.settings.publicationUri;
			new Setting(contentEl)
				.setName(chosen ? `${name} (current)` : name)
				.setDesc(`${url || "no address"} · rkey ${client.rkey(pub.uri)}`)
				.addButton((button) =>
					button.setButtonText(chosen ? "Keep" : "Use this").onClick(async () => {
						this.close();
						await this.onChoose({ uri: pub.uri, name, url });
					}),
				);
		}

		new Setting(contentEl).setName("Make a new publication").setHeading();

		let newName = "";
		let newUrl = "";
		new Setting(contentEl)
			.setName("Name")
			.addText((text) => text.setPlaceholder("My hub").onChange((value) => (newName = value)));
		new Setting(contentEl)
			.setName("Address")
			.setDesc("The site's web address, starting https://")
			.addText((text) => text.setPlaceholder("https://example.com").onChange((value) => (newUrl = value)));

		const error = contentEl.createEl("p");
		error.style.color = "var(--text-error)";

		new Setting(contentEl).addButton((button) =>
			button
				.setButtonText("Create publication")
				.setCta()
				.onClick(async () => {
					const name = newName.trim();
					const url = newUrl.trim().replace(/\/+$/, "");
					if (!name) return void error.setText("Give it a name.");
					if (!/^https:\/\/\S+$/.test(url)) return void error.setText("The address must start with https://");
					try {
						const ref = await client.createPublication({ $type: "site.standard.publication", name, url });
						this.close();
						await this.onChoose({ uri: ref.uri, name, url });
					} catch (e) {
						error.setText(`Couldn't create it: ${e instanceof Error ? e.message : String(e)}`);
					}
				}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
