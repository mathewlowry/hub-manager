/**
 * Where the app password lives: this device only.
 *
 * Obsidian's `saveLocalStorage` keeps a value in the app's own storage for this
 * vault, on this device. It is not a file in the vault or in `.obsidian`, so
 * Obsidian Sync never sees it and it never reaches a phone. The cost is typing
 * the password once on each computer, which is the point.
 *
 * Plugin settings (data.json) would be simpler, and that is what
 * obsidian-standard-site does — but data.json syncs everywhere the vault does,
 * and an app password can post to your public identity.
 *
 * This is storage, not encryption: anyone who can open Obsidian on this
 * computer can read it. Revoke the app password in your Bluesky settings if a
 * computer is lost.
 */

import { App } from "obsidian";

const KEY = "hub-manager-app-password";

export function loadAppPassword(app: App): string {
	const value: unknown = app.loadLocalStorage(KEY);
	return typeof value === "string" ? value : "";
}

/** A blank value clears it. */
export function saveAppPassword(app: App, password: string): void {
	app.saveLocalStorage(KEY, password.trim() ? password.trim() : null);
}
