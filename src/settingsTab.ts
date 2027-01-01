import { App, Platform, PluginSettingTab, Setting } from "obsidian";
import { loadAppPassword, saveAppPassword } from "./credentials";
import type HubManagerPlugin from "./main";
import { HUB_TYPES, HubType } from "./types";

export class HubManagerSettingTab extends PluginSettingTab {
	private plugin: HubManagerPlugin;
	// (The publisher lives on the plugin, so a changed login is forgotten
	// everywhere at once.)

	constructor(app: App, plugin: HubManagerPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		// The version from the loaded manifest, and the build compiled into this
		// bundle. They live in two different files that travel between devices
		// separately, so showing both is what makes "which build is this device
		// running?" answerable — a lesson from the sibling plugin, where a phone
		// sat on a build four versions old with everything looking healthy.
		containerEl.createEl("p", {
			text: `HubManager v${this.plugin.manifest.version} · built ${__BUILD_STAMP__}`,
			cls: "setting-item-description",
		});

		containerEl.createEl("p", {
			text: "Creates, edits and versions hub items in the vault. Publishing to your PDS is only ever done by the Publish command, never automatically.",
			cls: "setting-item-description",
		});

		this.publishingSection();

		new Setting(containerEl).setName("Folders").setHeading();

		this.folder("Hub root", "Everything else hangs off this. Also the fence, when scope is enforced.", "hubRoot");
		this.folder("Hosted items", "Items whose text the hub holds.", "siteFolder");
		this.folder("Archive", "Permanent snapshots of earlier versions.", "archiveFolder");
		this.folder("Curated items", "Items that point at someone else's URL.", "curatedFolder");
		this.folder("Overviews", "Notes that gather published items by tag.", "overviewsFolder");

		new Setting(containerEl)
			.setName("Enforce folder scope")
			.setDesc("Refuse to act on files outside the hub root.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.enforceFolderScope).onChange(async (value) => {
					this.plugin.settings.enforceFolderScope = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName("Defaults for a new item").setHeading();

		new Setting(containerEl)
			.setName("Type")
			.setDesc("What a curated item is created as. Changeable in the modal every time.")
			.addDropdown((drop) => {
				for (const [value, label] of Object.entries(HUB_TYPES)) drop.addOption(value, label);
				drop.setValue(this.plugin.settings.defaultType).onChange(async (value) => {
					this.plugin.settings.defaultType = value as HubType;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName("Visibility")
			.setDesc("public or private. A string, not a switch — an audience identifier slots in here later.")
			.addText((text) =>
				text.setValue(this.plugin.settings.defaultVisibility).onChange(async (value) => {
					this.plugin.settings.defaultVisibility = value.trim() || "public";
					await this.plugin.saveSettings();
				}),
			);

		// `publish` is deliberately absent from this screen. Nothing is ever
		// created cleared for release, and that is not a preference.
		containerEl.createEl("p", {
			text: "Nothing is ever created with publish: true. That is not a setting.",
			cls: "setting-item-description",
		});

		new Setting(containerEl).setName("Tags").setHeading();

		new Setting(containerEl)
			.setName("Hub tag list")
			.setDesc("The vocabulary the tag field reads: a tagset file (shared with the reading queue; private tags are never offered) or an older hub tags list.")
			.addText((text) =>
				text.setValue(this.plugin.settings.hubTagsPath).onChange(async (value) => {
					this.plugin.settings.hubTagsPath = value.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Never publish")
			.setDesc("Tags, comma-separated. A note carrying one, or anything nested under it, can't be published or hubbed.")
			.addText((text) =>
				text.setValue(this.plugin.settings.neverPublishTags).onChange(async (value) => {
					this.plugin.settings.neverPublishTags = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Wiki folder")
			.setDesc("Notes here with publish: true can be published as hosted pages without source: hosted. The note called sidebar is published with Publish wiki sidebar.")
			.addText((text) =>
				text.setValue(this.plugin.settings.wikiFolder).onChange(async (value) => {
					this.plugin.settings.wikiFolder = value.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Publish tag records")
			.setDesc("When an item is published, also publish each of its tags and their parents, with definition and other spellings from the hub tag list. Private and never-publish tags are left out. These records are public.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.publishTagRecords).onChange(async (value) => {
					this.plugin.settings.publishTagRecords = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Allow new tags")
			.setDesc('Let an unmatched string be created from the field, offered as "Create tag: …".')
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.allowNewTags).onChange(async (value) => {
					this.plugin.settings.allowNewTags = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName("Behaviour").setHeading();

		new Setting(containerEl)
			.setName("Open a new item beside its source")
			.setDesc("A vertical split, so the item and the note it came from sit side by side.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.openBeside).onChange(async (value) => {
					this.plugin.settings.openBeside = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Warn when an item has no slug")
			.setDesc("Without a slug the item's hub URL follows its title, so retitling it moves the page.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.warnOnMissingSlug).onChange(async (value) => {
					this.plugin.settings.warnOnMissingSlug = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Lock the slug once an item is published")
			.setDesc(
				"A published item's slug is its live address, so changing it moves the page. Shown read-only with an unlock button: it stops the accident, not the intention.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.lockSlugAfterPublish).onChange(async (value) => {
					this.plugin.settings.lockSlugAfterPublish = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Image grid for curated items")
			.setDesc(
				"When the source page has two or more images, show them as thumbnails in Hub it and Edit hub item, so you can choose the main image. The thumbnails are loaded from their sites; turn this off and nothing is.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.showImageGrid).onChange(async (value) => {
					this.plugin.settings.showImageGrid = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName("Templates").setHeading();

		containerEl.createEl("p", {
			text: "Plain markdown with {{placeholders}} — not Templater templates. Leave blank for the built-in default.",
			cls: "setting-item-description",
		});

		this.folder("Curated item template", "", "curatedTemplatePath");
		this.folder("Hosted item template", "", "hostedTemplatePath");

		new Setting(containerEl)
			.setName("Debug logging")
			.setDesc("Write detail to the developer console.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.debug).onChange(async (value) => {
					this.plugin.settings.debug = value;
					await this.plugin.saveSettings();
				}),
			);
	}

	/**
	 * Identity and publication. Redraws itself after every change that alters
	 * what it should show — the page from obsidian-standard-site didn't, which
	 * the throwaway-post test tripped over.
	 */
	private publishingSection(): void {
		const { containerEl } = this;
		new Setting(containerEl).setName("Publishing").setHeading();

		if (!Platform.isDesktopApp) {
			containerEl.createEl("p", {
				text: "Publishing is only available in Obsidian on a computer. Your app password is never stored on this device.",
				cls: "setting-item-description",
			});
			return;
		}

		new Setting(containerEl)
			.setName("Handle")
			.setDesc("Your Bluesky / AT Protocol handle, without the @.")
			.addText((text) =>
				text
					.setPlaceholder("alice.bsky.social")
					.setValue(this.plugin.settings.handle)
					.onChange(async (value) => {
						this.plugin.settings.handle = value.trim().replace(/^@/, "");
						this.plugin.publisher.reset();
						await this.plugin.saveSettings();
					}),
			);

		const hasPassword = loadAppPassword(this.app) !== "";
		new Setting(containerEl)
			.setName("App password")
			.setDesc(
				(hasPassword ? "Saved on this computer. " : "Not set on this computer. ") +
					"Kept on this computer only: it isn't in the plugin's settings file, so Sync never copies it to another device. Make one in Bluesky: Settings → Privacy and security → App passwords. Never your main password.",
			)
			.addText((text) => {
				text.inputEl.type = "password";
				text.setPlaceholder(hasPassword ? "•••• saved — type to replace" : "xxxx-xxxx-xxxx-xxxx");
				text.inputEl.addEventListener("change", () => {
					saveAppPassword(this.app, text.getValue());
					this.plugin.publisher.reset();
					this.display();
				});
			})
			.addExtraButton((button) =>
				button
					.setIcon("trash")
					.setTooltip("Forget the app password on this computer")
					.onClick(() => {
						saveAppPassword(this.app, "");
						this.plugin.publisher.reset();
						this.display();
					}),
			);

		const { publicationName, publicationUrl, publicationUri } = this.plugin.settings;
		new Setting(containerEl)
			.setName("Publication")
			.setDesc(
				publicationUri
					? `${publicationName || "(no name)"}${publicationUrl ? ` · ${publicationUrl}` : ""}`
					: "None chosen. Nothing can be published until you choose one.",
			)
			.addButton((button) =>
				button.setButtonText(publicationUri ? "Change…" : "Choose…").onClick(() => {
					this.plugin.publisher.choosePublication(undefined, () => this.display());
				}),
			);

		const advanced = containerEl.createEl("details");
		advanced.createEl("summary", { text: "Advanced: your own PDS address" });
		new Setting(advanced)
			.setName("PDS address")
			.setDesc("Leave blank: it's found from your handle. Only for a PDS that can't be found that way.")
			.addText((text) =>
				text.setValue(this.plugin.settings.pdsUrl).onChange(async (value) => {
					this.plugin.settings.pdsUrl = value.trim();
					this.plugin.publisher.reset();
					await this.plugin.saveSettings();
				}),
			);
	}

	/** A plain text setting bound to one string field. */
	private folder(
		name: string,
		desc: string,
		key: "hubRoot" | "siteFolder" | "archiveFolder" | "curatedFolder" | "overviewsFolder" | "curatedTemplatePath" | "hostedTemplatePath",
	): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc(desc)
			.addText((text) =>
				text.setValue(this.plugin.settings[key]).onChange(async (value) => {
					this.plugin.settings[key] = value.trim();
					await this.plugin.saveSettings();
				}),
			);
	}
}
