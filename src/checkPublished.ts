/**
 * "Check published items": works out from each note what should be on the PDS,
 * the same way the publish commands do, then hands both to `publish/check.ts`.
 * Reads only; the one thing written is the report note. Desktop only.
 */

import { App, Notice, normalizePath, TFile } from "obsidian";
import { isInside } from "./paths";
import { checkPublishedItems, checkReport, Expected } from "./publish/check";
import { CARD_COLLECTION } from "./publish/cards";
import { cleanUrl } from "./publish/curated";
import { findImageEmbeds, fillImageUrls, replaceImageEmbeds } from "./publish/images";
import { COLLECTION_COLLECTION } from "./publish/overview";
import { deriveDocumentPath, DOCUMENT_COLLECTION } from "./publish/record";
import { buildSidecar, legacyAddresses, SIDECAR_COLLECTION } from "./publish/sidecar";
import { transformObsidianMarkdown, WikilinkResolver } from "./publish/transform";
import {
	dateFromFrontmatter,
	fail,
	frontmatterOf,
	hubTags,
	isVersionLabel,
	Publisher,
	splitLeadingHeading,
	str,
	whyBlockedByTag,
} from "./publishing";
import { HubManagerSettings } from "./types";

const REPORT_NAME = "publish check.md";

export async function checkPublished(app: App, settings: HubManagerSettings, publisher: Publisher): Promise<void> {
	if (!settings.publicationUri) {
		new Notice("HubManager: choose a publication first.");
		return;
	}
	const progress = new Notice("HubManager: checking published items…", 0);
	try {
		const client = await publisher.connect();
		const publication = await client.getPublication(client.rkey(settings.publicationUri));
		if (!publication) throw new Error("the chosen publication isn't on your PDS any more");
		const pubUrl = String(publication.value?.url ?? "").trim().replace(/\/+$/, "");
		const [documents, cards, collections, sidecars] = await Promise.all(
			[DOCUMENT_COLLECTION, CARD_COLLECTION, COLLECTION_COLLECTION, SIDECAR_COLLECTION].map((c) => client.listRecords(c)),
		);

		const expected: Expected[] = [];
		for (const file of app.vault.getMarkdownFiles()) {
			const item = await expectedFor(app, settings, file, pubUrl, (from) => publisher.wikilinkResolver(client, from, pubUrl));
			if (item) expected.push(item);
		}

		const result = checkPublishedItems(expected, { documents, cards, collections, sidecars }, settings.publicationUri, pubUrl);
		const text = checkReport(result, new Date().toISOString().slice(0, 16).replace("T", " "), `${settings.publicationName || "your publication"} (${pubUrl})`);
		const path = normalizePath(`${settings.hubRoot}/${REPORT_NAME}`);
		const existing = app.vault.getAbstractFileByPath(path);
		const report = existing instanceof TFile ? existing : await app.vault.create(path, text);
		if (existing instanceof TFile) await app.vault.modify(existing, text);
		await app.workspace.getLeaf(true).openFile(report);
		new Notice(`HubManager: ${result.missing.length} missing, ${result.different.length} different, ${result.stray.length} with no note.`, 10000);
	} catch (error) {
		fail("the check didn't finish", error);
	} finally {
		progress.hide();
	}
}

/** Null for anything that isn't a hub item. */
async function expectedFor(
	app: App,
	settings: HubManagerSettings,
	file: TFile,
	pubUrl: string,
	resolverFor: (from: TFile) => WikilinkResolver,
): Promise<Expected | null> {
	const fm = frontmatterOf(app, file);
	const source = str(fm.source);
	const kind =
		source === "overview" && isInside(file, settings.overviewsFolder)
			? "overview"
			: source === "curated" && isInside(file, settings.curatedFolder)
				? "curated"
				: source === "hosted" && (isInside(file, settings.siteFolder) || isInside(file, settings.archiveFolder))
					? "hosted"
					: null;
	if (!kind) return null;

	const rkey = str(fm.rkey);
	const archived = kind === "hosted" && isInside(file, settings.archiveFolder);
	// An archived copy is published with publish: false, beside its live note.
	const cleared =
		(archived ? rkey !== "" : fm.publish === true) && str(fm.visibility).toLowerCase() !== "private" && !whyBlockedByTag(app, settings, file);

	const content = await app.vault.cachedRead(file);
	const { heading, rest } = splitLeadingHeading(content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ""));

	// Pictures in the order the publish commands number them.
	const embeds = findImageEmbeds(rest);
	const names: string[] = [];
	for (const embed of embeds) {
		if (!names.includes(embed.target) && app.metadataCache.getFirstLinkpathDest(embed.target, file.path)) names.push(embed.target);
	}
	const indexOf = (target: string) => (names.includes(target) ? names.indexOf(target) : null);
	const withPictures = replaceImageEmbeds(rest, embeds, (embed) => (kind === "overview" ? null : indexOf(embed.target)));
	const transformed = transformObsidianMarkdown(withPictures, resolverFor(file)).text;

	const old = legacyAddresses(fm.interim_url).addresses;
	const side = buildSidecar({ subject: "", type: fm.type, quality: fm.quality, version: fm.version, interimUrl: fm.interim_url, now: "" }).record;
	const sidecar = {
		type: side.item.classification?.[0]?.value ?? "",
		rating: side.item.rating?.label ?? "",
		legacy: old,
	};
	const rawDescription = str(fm.description);
	const description = isVersionLabel(rawDescription) ? "" : rawDescription;
	const date = dateFromFrontmatter(fm.published_at) ?? undefined;
	let title = heading || str(fm.title) || file.basename;

	if (kind === "curated") {
		const url = cleanUrl(str(fm.target_url));
		const body = fillImageUrls(transformed, names.map((name) => encodeURI(name))).trim();
		return { path: file.path, kind, rkey, cleared, card: { url }, sidecar: { ...sidecar, tags: hubTags(fm), body } };
	}

	if (kind === "overview") {
		const raw: unknown = fm.selection_tags;
		const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
		const selection = list.map((tag) => String(tag).trim().replace(/^#/, "")).filter(Boolean).slice(0, 200);
		const markdown = transformed.trim();
		const slug = deriveDocumentPath(file.path, settings.overviewsFolder, str(fm.slug) || undefined);
		const path = `/overviews${slug}`;
		return {
			path: file.path,
			kind,
			rkey,
			cleared,
			collection: true,
			...(markdown
				? {
						document: { title, path, description: "", tags: selection.slice(0, 100), text: markdown, date, cover: false },
						card: { url: `${pubUrl}${path}` },
					}
				: {}),
			sidecar: { type: "", rating: "", legacy: old, selection },
		};
	}

	const version = Number(fm.version);
	if (archived && heading && Number.isInteger(version) && !/\(v\d+\)\s*$/.test(title)) title = `${title} (v${version})`;
	const path = deriveDocumentPath(file.path, settings.siteFolder, str(fm.slug) || undefined);
	const cover = str(fm.coverImage).replace(/^!?\[\[|\]\]$/g, "").split("|")[0];
	return {
		path: file.path,
		kind,
		rkey,
		cleared,
		document: {
			title,
			path,
			description,
			tags: hubTags(fm),
			text: transformed,
			date,
			cover: cover !== "" && app.metadataCache.getFirstLinkpathDest(cover, file.path) !== null,
		},
		// Old versions get no card, nor does a hub with no address.
		...(archived || !pubUrl ? {} : { card: { url: `${pubUrl}${path}` } }),
		sidecar,
	};
}
