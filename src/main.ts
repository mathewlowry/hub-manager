/**
 * HubManager — the MyHub content pipeline, in Obsidian.
 *
 * The local commands create, edit and version hub items inside the vault and
 * touch no network. Since 0.9.0 there is also a first batch of publishing — a
 * hosted item to your PDS as a `site.standard.document` — in `publishing.ts`,
 * desktop only, on code from obsidian-standard-site. The MyHub sidecar and
 * curated items come later; they wait on the sidecar design.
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

import { dryRunEverything, isPublishingEverything, publishEverything, stopPublishingEverything } from "./bulkPublish";
import { Platform, Plugin, TFile, normalizePath } from "obsidian";
import { checkPublished } from "./checkPublished";
import { canPublishCurated, canUnpublishCurated, publishCuratedActive, unpublishCuratedActive } from "./curatedPublishing";
import { canEditHubItem, editHubItem } from "./editItem";
import { canHubIt, hubIt } from "./hubIt";
import { newHostedItem } from "./newHosted";
import { canCreateVersion, createNewVersion } from "./newVersion";
import { canPublishOverview, canUnpublishOverview, publishOverviewActive, unpublishOverviewActive } from "./overviewPublishing";
import { canPublish, canPublishNewVersion,canUnpublish, Publisher } from "./publishing";
import { canPublishSidebar, publishSidebarActive } from "./siteRecord";
import { HubManagerSettingTab } from "./settingsTab";
import { HubTagSuggest } from "./tagSuggest";
import { DEFAULT_SETTINGS, HubManagerSettings } from "./types";

export default class HubManagerPlugin extends Plugin {
	settings: HubManagerSettings = DEFAULT_SETTINGS;
	private tagSuggest?: HubTagSuggest;
	publisher!: Publisher;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.publisher = new Publisher(this.app, () => this.settings, () => this.saveSettings());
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

		// Everything an existing item carries, in one command — because an item is
		// edited far more often than it is created, and a command per field is a
		// palette full of things to remember. The creation modal is gone by the
		// time you want any of this, and type-ahead in the YAML needs the
		// frontmatter rendered as text, which is a permanent vault-wide setting
		// rather than something Ctrl+E toggles. This works whatever the properties
		// display is set to.
		//
		// **The name keeps the word "tags"**, which is the term the command was
		// found by when it was "Edit hub tags". Renaming a command you reach for
		// daily should not cost you the search that finds it.
		this.addCommand({
			id: "edit-hub-item",
			name: "Edit hub item (tags, image, metadata)",
			checkCallback: (checking) => {
				if (!canEditHubItem(this.app, this.settings)) return false;
				if (!checking) void editHubItem(this.app, this.settings);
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

		// ── Publishing (0.9.0). Desktop only; each appears only where it applies.
		// No "Sync all": a sweep of the vault is exactly what the throwaway-post
		// test showed to be dangerous. Its replacement, a checklist, is a later
		// batch. No right-click entries either: the network is reached only from
		// the palette, deliberately.

		this.addCommand({
			id: "publish-hosted-item",
			name: "Publish hosted item",
			checkCallback: (checking) => {
				if (!canPublish(this.app, this.settings)) return false;
				if (!checking) void this.publisher.publishActive();
				return true;
			},
		});

		// Step 4 (0.13.0): on a live note whose new version hasn't gone out,
		// this replaces "Publish hosted item": the old version goes out first,
		// at its own address, so it isn't lost.
		this.addCommand({
			id: "publish-new-version",
			name: "Publish new version",
			checkCallback: (checking) => {
				if (!canPublishNewVersion(this.app, this.settings)) return false;
				if (!checking) void this.publisher.publishNewVersionActive();
				return true;
			},
		});

		this.addCommand({
			id: "unpublish-hosted-item",
			name: "Unpublish hosted item",
			checkCallback: (checking) => {
				if (!canUnpublish(this.app, this.settings)) return false;
				if (!checking) this.publisher.unpublishActive();
				return true;
			},
		});

		this.addCommand({
			id: "publish-wiki-sidebar",
			name: "Publish wiki sidebar",
			checkCallback: (checking) => {
				if (!canPublishSidebar(this.app, this.settings)) return false;
				if (!checking) void publishSidebarActive(this.app, this.settings, this.publisher);
				return true;
			},
		});

		// Curated items (0.18.0): Semble cards and a sidecar, no publication.
		this.addCommand({
			id: "publish-curated-item",
			name: "Publish curated item",
			checkCallback: (checking) => {
				if (!canPublishCurated(this.app, this.settings)) return false;
				if (!checking) void publishCuratedActive(this.app, this.settings, this.publisher);
				return true;
			},
		});

		this.addCommand({
			id: "unpublish-curated-item",
			name: "Unpublish curated item",
			checkCallback: (checking) => {
				if (!canUnpublishCurated(this.app, this.settings)) return false;
				if (!checking) unpublishCuratedActive(this.app, this.publisher);
				return true;
			},
		});

		// Overviews (0.19.0): a tag bundle, published as a Semble collection.
		this.addCommand({
			id: "publish-overview",
			name: "Publish Overview",
			checkCallback: (checking) => {
				if (!canPublishOverview(this.app, this.settings)) return false;
				if (!checking) void publishOverviewActive(this.app, this.settings, this.publisher);
				return true;
			},
		});

		this.addCommand({
			id: "unpublish-overview",
			name: "Unpublish Overview",
			checkCallback: (checking) => {
				if (!canUnpublishOverview(this.app, this.settings)) return false;
				if (!checking) unpublishOverviewActive(this.app, this.publisher);
				return true;
			},
		});

		// Read-only: reads your records and notes, writes one report note.
		this.addCommand({
			id: "check-published-items",
			name: "Check published items",
			checkCallback: (checking) => {
				if (!Platform.isDesktopApp) return false;
				if (!checking) void checkPublished(this.app, this.settings, this.publisher);
				return true;
			},
		});

		// Publish everything (0.24.0). The dry run sends nothing.
		this.addCommand({
			id: "publish-everything-dry-run",
			name: "Publish everything: dry run (sends nothing)",
			checkCallback: (checking) => {
				if (!Platform.isDesktopApp) return false;
				if (!checking) void dryRunEverything(this.app, this.settings);
				return true;
			},
		});

		this.addCommand({
			id: "publish-everything",
			name: "Publish everything",
			checkCallback: (checking) => {
				if (!Platform.isDesktopApp || isPublishingEverything()) return false;
				if (!checking) void publishEverything(this.app, this.settings, this.publisher);
				return true;
			},
		});

		this.addCommand({
			id: "stop-publishing-everything",
			name: "Stop publishing everything",
			checkCallback: (checking) => {
				if (!isPublishingEverything()) return false;
				if (!checking) stopPublishingEverything();
				return true;
			},
		});

		this.addCommand({
			id: "choose-publication",
			name: "Choose publication",
			checkCallback: (checking) => {
				if (!Platform.isDesktopApp) return false;
				if (!checking) this.publisher.choosePublication();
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
