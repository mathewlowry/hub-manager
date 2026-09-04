/**
 * Folders, filenames and the pane a new note opens in.
 */

import { App, TFile, TFolder, WorkspaceLeaf, normalizePath } from "obsidian";

/** Cap on a filename, before the extension. */
const MAX_NAME_CHARS = 80;

/**
 * Characters that cannot appear in a filename on Windows, plus the four that
 * break an Obsidian wikilink pointing at the file. A note that can only be
 * reached by an awkward markdown link defeats the point of linking to it.
 */
const UNSAFE_FILENAME = /[<>:"/\\|?*\[\]#^]/g;

/** Built from char codes so this file stays pure ASCII. */
const CONTROL_CHARS = new RegExp(
	"[" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + String.fromCharCode(127) + "]",
	"g",
);

/** Trim trailing slashes and normalise. */
export function cleanFolder(folder: string): string {
	return normalizePath(folder.trim().replace(/\/+$/, ""));
}

/** Create the folder if it isn't there. Existing folders are left alone. */
export async function ensureFolder(app: App, folder: string): Promise<void> {
	const path = cleanFolder(folder);
	if (!path) throw new Error("No folder configured");

	// Parents first: `createFolder` does not make intermediate folders, and a
	// fresh vault has none of these.
	const parts = path.split("/");
	let sofar = "";
	for (const part of parts) {
		sofar = sofar ? `${sofar}/${part}` : part;
		const existing = app.vault.getAbstractFileByPath(sofar);
		if (existing instanceof TFolder) continue;
		if (existing) throw new Error(`${sofar} exists but is not a folder`);
		await app.vault.createFolder(sofar);
	}
}

/** Make a title usable as a filename on every platform the vault syncs to. */
export function safeFilename(title: string): string {
	let name = title
		.replace(CONTROL_CHARS, " ")
		.replace(UNSAFE_FILENAME, " ")
		.replace(/\s+/g, " ")
		.trim();

	if (name.length > MAX_NAME_CHARS) name = name.slice(0, MAX_NAME_CHARS).trimEnd();

	// Windows rejects names ending in a dot or a space, silently.
	name = name.replace(/[. ]+$/, "");

	return name || "untitled";
}

/** `<folder>/<name>.md`, with a numeric suffix if that name is taken. */
export function uniquePath(app: App, folder: string, name: string): string {
	const base = safeFilename(name);
	const dir = cleanFolder(folder);

	for (let n = 1; n < 100; n++) {
		const candidate = normalizePath(`${dir}/${n === 1 ? base : `${base} ${n}`}.md`);
		if (!app.vault.getAbstractFileByPath(candidate)) return candidate;
	}

	return normalizePath(`${dir}/${base} ${Date.now()}.md`);
}

/** True when `file` sits inside `folder` (or is it). */
export function isInside(file: TFile, folder: string): boolean {
	const dir = cleanFolder(folder);
	return !!dir && (file.path === dir || file.path.startsWith(`${dir}/`));
}

/**
 * Show a newly created note.
 *
 * `beside` splits the current pane vertically, which in Obsidian's naming means
 * a vertical divider and therefore two panes side by side — the source note on
 * the left, the item derived from it on the right. That is the whole point: the
 * new item's metadata can be checked against what it came from without
 * switching tabs.
 */
export async function reveal(app: App, file: TFile, beside: boolean): Promise<void> {
	const leaf: WorkspaceLeaf = beside
		? app.workspace.getLeaf("split", "vertical")
		: app.workspace.getLeaf(true);

	await leaf.openFile(file);
	app.workspace.setActiveLeaf(leaf, { focus: true });
}

/** Today, as `YYYY-MM-DD`, in local time. */
export function today(): string {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
