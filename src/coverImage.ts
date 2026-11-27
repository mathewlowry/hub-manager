/**
 * The cover image field, and the picker behind it.
 *
 * **A hosted item's `coverImage` is a vault path; a curated item's is a URL.**
 * The picture on a curated item belongs to whoever published the resource, so
 * the item points at it and never copies it. A hosted item's picture is the
 * author's own, there is no remote URL to point at, and
 * `site.standard.document.coverImage` is a blob under 1MB that the publisher
 * uploads from a vault image — so a URL there is not a different choice, it is
 * unpublishable. See the field set, invariant 7.
 *
 * That is why this file exists at all: the same row in the same modal needs a
 * different control on each shape, and the difference is not cosmetic.
 *
 * **What the picker offers, in order.** Images embedded in the note's own body
 * first, because the picture already in the post is usually the one that should
 * lead it; then everything in the item's folder, most recently modified first;
 * then the rest of the vault. Typing searches all three — an image dragged in
 * before "Default location for new attachments" was set to "Same folder as
 * current file" is sitting in the vault root, and the folder scan alone would
 * never show it.
 *
 * **On a curated item, a grid of the source page's images** *(0.8.0,
 * 2026-11-27)*. When the source note offers two or more images, they are shown
 * as thumbnails under the URL box, the current one selected; clicking one
 * chooses it, clicking it again chooses none. The thumbnails are loaded from
 * their sites, which is the one place this plugin contacts the network
 * (Mathew's call, 2026-11-27). The single preview below still never fetches a
 * remote URL.
 *
 * 🟠 **The value written is a vault-root-relative path, and how the publisher
 * resolves it is unread** (Q34a). Nothing consumes the field yet, so a change
 * later is a find-and-replace over a handful of files rather than a migration.
 */

import { App, FuzzySuggestModal, Setting, TFile, TFolder } from "obsidian";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp"]);

export function isImage(file: TFile): boolean {
	return IMAGE_EXTENSIONS.has(file.extension.toLowerCase());
}

/** Where the picker should look, and what it should favour. */
export interface CoverImageContext {
	/** Images here rank above the rest of the vault. */
	folder: string;
	/**
	 * The item itself, when it already exists.
	 *
	 * Its embedded images rank first of all. At creation there is no file yet,
	 * so this is null and the folder ranking carries the whole job.
	 */
	file: TFile | null;
}

/** Images already embedded in a note's body, in the order they appear. */
function embeddedImages(app: App, file: TFile | null): TFile[] {
	if (!file) return [];

	const embeds = app.metadataCache.getFileCache(file)?.embeds ?? [];
	const found: TFile[] = [];

	for (const embed of embeds) {
		const target = app.metadataCache.getFirstLinkpathDest(embed.link, file.path);
		if (target instanceof TFile && isImage(target) && !found.includes(target)) {
			found.push(target);
		}
	}

	return found;
}

/**
 * Every image in the vault, ranked: the note's own embeds, then its folder
 * most-recently-modified first, then everything else on the same rule.
 */
export function rankedImages(app: App, ctx: CoverImageContext): TFile[] {
	const byModified = (a: TFile, b: TFile) => b.stat.mtime - a.stat.mtime;
	const folder = ctx.folder.replace(/\/+$/, "");

	const embedded = embeddedImages(app, ctx.file);
	const seen = new Set(embedded.map((f) => f.path));

	const rest = app.vault
		.getFiles()
		.filter((file) => isImage(file) && !seen.has(file.path));

	const inFolder = rest.filter((file) => file.parent?.path === folder).sort(byModified);
	const elsewhere = rest.filter((file) => file.parent?.path !== folder).sort(byModified);

	return [...embedded, ...inFolder, ...elsewhere];
}

class ImagePicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private images: TFile[],
		private onPick: (file: TFile) => void,
	) {
		super(app);
		this.setPlaceholder("Pick an image — this note's images first, then its folder, then the vault");
	}

	getItems(): TFile[] {
		return this.images;
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.onPick(file);
	}
}

/**
 * The control.
 *
 * The text box is always there and always editable, whichever mode this is in:
 * pasting a path or a URL is sometimes simply faster than picking, and on a
 * curated item it is the only control there is.
 */
export class CoverImageField {
	private value: string;
	private input!: HTMLInputElement;
	private preview!: HTMLElement;
	private tiles: { url: string; el: HTMLElement }[] = [];

	constructor(
		private app: App,
		container: HTMLElement,
		private mode: "picker" | "url",
		initial: string,
		private ctx: CoverImageContext,
		/** Remote images to offer as a grid (curated only); shown when 2 or more. */
		candidates: string[] = [],
	) {
		this.value = initial;

		const setting = new Setting(container)
			.setName("Cover image")
			.setDesc(
				mode === "picker"
					? "A vault image. The publisher uploads it with the item."
					: "The resource's own lead image, as a URL. Not downloaded — it stays where its publisher put it.",
			);

		setting.addText((text) => {
			this.input = text.inputEl;
			text.setPlaceholder(mode === "picker" ? "hub/site/image.png" : "https://…");
			text.setValue(this.value).onChange((next) => {
				this.value = next.trim();
				this.renderPreview();
				this.markSelected();
			});
			text.inputEl.style.width = "100%";
		});

		if (mode === "picker") {
			setting.addButton((button) =>
				button.setButtonText("Choose…").onClick(() => {
					new ImagePicker(this.app, rankedImages(this.app, this.ctx), (file) => {
						this.set(file.path);
					}).open();
				}),
			);
		}

		setting.addExtraButton((button) =>
			button
				.setIcon("x")
				.setTooltip("Clear")
				.onClick(() => this.set("")),
		);

		if (mode === "url" && candidates.length >= 2) this.renderGrid(container, candidates);

		this.preview = container.createDiv();
		this.preview.style.marginBottom = "12px";
		this.renderPreview();
	}

	/**
	 * Thumbnails of the source page's images.
	 *
	 * Tiny images (icons, tracking pixels) and ones that fail to load are hidden
	 * once the browser knows; a file name says nothing, so nothing is filtered
	 * before loading.
	 */
	private renderGrid(container: HTMLElement, candidates: string[]): void {
		const hint = container.createEl("p", {
			text: "Images on the source page. Click one to make it the main image; click it again for none.",
		});
		hint.style.fontSize = "var(--font-ui-smaller)";
		hint.style.color = "var(--text-muted)";
		hint.style.margin = "0 0 6px";

		const grid = container.createDiv();
		grid.style.display = "flex";
		grid.style.flexWrap = "wrap";
		grid.style.gap = "8px";
		grid.style.marginBottom = "12px";

		for (const url of candidates) {
			const tile = grid.createDiv();
			tile.style.cursor = "pointer";
			tile.style.borderRadius = "6px";
			tile.style.padding = "2px";
			tile.style.border = "3px solid transparent";
			tile.setAttr("title", url);

			const img = tile.createEl("img", { attr: { src: url, loading: "lazy", referrerpolicy: "no-referrer" } });
			img.style.height = "80px";
			img.style.maxWidth = "140px";
			img.style.objectFit = "cover";
			img.style.display = "block";
			img.style.borderRadius = "4px";

			img.addEventListener("error", () => tile.hide());
			img.addEventListener("load", () => {
				if (img.naturalWidth < 100 && img.naturalHeight < 100) tile.hide();
			});

			tile.addEventListener("click", () => this.set(this.value === url ? "" : url));
			this.tiles.push({ url, el: tile });
		}

		this.markSelected();
	}

	private markSelected(): void {
		for (const { url, el } of this.tiles) {
			el.style.borderColor = url === this.value ? "var(--interactive-accent)" : "transparent";
		}
	}

	getValue(): string {
		return this.value;
	}

	private set(value: string): void {
		this.value = value;
		this.input.value = value;
		this.renderPreview();
		this.markSelected();
	}

	/**
	 * A thumbnail, when the value names a file the vault actually has.
	 *
	 * Cheap, and it answers the question the path alone cannot: whether this is
	 * the picture you meant. Remote URLs are deliberately not fetched — a modal
	 * that reaches the network to draw a preview is a modal that reaches the
	 * network.
	 */
	private renderPreview(): void {
		this.preview.empty();
		if (!this.value) return;

		const file = this.app.vault.getAbstractFileByPath(this.value);
		if (!(file instanceof TFile) || !isImage(file)) {
			if (this.mode === "picker") {
				const missing = this.preview.createEl("p", {
					text: "No image at that path in the vault.",
				});
				missing.style.fontSize = "var(--font-ui-smaller)";
				missing.style.color = "var(--text-muted)";
			}
			return;
		}

		const img = this.preview.createEl("img", { attr: { src: this.app.vault.getResourcePath(file) } });
		img.style.maxHeight = "80px";
		img.style.maxWidth = "100%";
		img.style.borderRadius = "4px";
	}
}

/** The folder an item's images should be looked for in. */
export function folderOf(file: TFile | null, fallback: string): string {
	const parent = file?.parent;
	return parent instanceof TFolder ? parent.path : fallback.replace(/\/+$/, "");
}
