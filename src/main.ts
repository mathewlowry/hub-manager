/**
 * HubManager — the local half of the MyHub content pipeline.
 *
 * Three commands that create and version hub items inside the vault. **None of
 * them touches the network**, which is why this exists before the MyHub lexicon
 * does: the publishing half is blocked on that schema, and this half is not.
 *
 * Design: `projects/MyHub/planning/plugin features - the content pipeline.md`
 * and `plugin architecture and interface.md`. The field set every file written
 * here declares is `hub item field set.md`, and when this code disagrees with
 * that document, that document is right.
 *
 * **The command palette is the surface, and unavailable commands do not appear.**
 * `checkCallback` lets a command hide itself where it cannot apply, so "Create
 * new version" is simply absent on a curated item. The model becomes
 * unforgettable without a line of documentation: the plugin never offers you the
 * wrong thing.
 *
 * No ribbon icons, no status bar, no hotkeys by default, nothing automatic.
 * Every one of these commands is invoked deliberately.
 */

import { Plugin, TFile, normalizePath } from "obsidian";
import { canEditHubTags, editHubTags } from "./editTags";
import { canHubIt, hubIt } from "./hubIt";
import { newHostedItem } from "./newHosted";
import { canCreateVersion, createNewVersion } from "./newVersion";
import { HubManagerSettingTab } from "./settingsTab";
import { HubTagSuggest } from "./tagSuggest";
import { DEFAULT_SETTINGS, HubManagerSettings } from "./types";

export default class HubManagerPlugin extends Plugin {
	settings: HubManagerSettings = DEFAULT_SETTINGS;
	private tagSuggest?: HubTagSuggest;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new HubManagerSettingTab(this.app, this));

		// Type-ahead for `hub_tags` while editing the frontmatter as text. A hub
		// item is edited far more often than it is created, and the modal's tag
		// field is only there at creation.
		this.tagSuggest = new HubTagSuggest(this.app, () => this.settings);
		this.registerEditorSuggest(this.tagSuggest);

		// The vocabulary is cached, so a change to the list file has to drop it —
		// including this plugin's own append when a tag is created in the modal.
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (file.path === normalizePath(this.settings.hubTagsPath)) {
					this.tagSuggest?.invalidate();
				}
			}),
		);

		this.addCommand({
			id: "hub-it",
			name: "Hub it",
			checkCallback: (checking) => {
				if (!canHubIt(this.app, this.settings)) return false;
				if (!checking) void hubIt(this.app, this.settings);
				return true;
			},
		});

		// Tags on an item that already exists. The creation modal is gone by then,
		// and type-ahead in the YAML needs the frontmatter rendered as text — which
		// is a permanent setting, not something Ctrl+E toggles. This works whatever
		// the properties display is set to.
		this.addCommand({
			id: "edit-hub-tags",
			name: "Edit hub tags",
			checkCallback: (checking) => {
				if (!canEditHubTags(this.app, this.settings)) return false;
				if (!checking) void editHubTags(this.app, this.settings);
				return true;
			},
		});

		this.addCommand({
			id: "new-hosted-item",
			name: "New hosted item",
			callback: () => {
				void newHostedItem(this.app, this.settings);
			},
		});

		this.addCommand({
			id: "create-new-version",
			name: "Create new version",
			checkCallback: (checking) => {
				if (!canCreateVersion(this.app, this.settings)) return false;
				if (!checking) void createNewVersion(this.app, this.settings);
				return true;
			},
		});

		// The same command on a note's context menu, where "hub this" is the
		// thought you actually have while looking at the note.
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (file instanceof TFile && canHubIt(this.app, this.settings, file)) {
					menu.addItem((item) =>
						item
							.setTitle("Hub it")
							.setIcon("bookmark")
							.onClick(() => void hubIt(this.app, this.settings, file)),
					);
				}
			}),
		);
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
