/**
 * Settings and the vocabulary they configure.
 *
 * Stage 1 of HubManager writes local files and nothing else, so there is no
 * identity, no app password and no collection setting here yet. Those arrive
 * with the publishing half, and their absence is why this plugin is safe to run
 * before the MyHub lexicon exists.
 */

/** The three Types. A closed vocabulary — it ORs in the navigation phrase. */
export type HubType = "like" | "think" | "do";

export const HUB_TYPES: Record<HubType, string> = {
	like: "Like — something worth keeping",
	think: "Think — an idea or argument",
	do: "Do — a tool, method or action",
};

/** `public` or `private` today; an audience identifier slots in here later. */
export type Visibility = string;

export interface HubManagerSettings {
	/** Root of the hub content. Every other folder hangs off it. */
	hubRoot: string;
	/** Hosted items — the hub holds the text. */
	siteFolder: string;
	/** Permanent snapshots. */
	archiveFolder: string;
	/** Curated items — the hub points at someone else's URL. */
	curatedFolder: string;
	/**
	 * Refuse to act on files outside `hubRoot`.
	 *
	 * On by default. It matters more once publishing exists — upstream's
	 * `publishRoot` only derives URL paths and fences nothing — but starting
	 * with it on means the habit and the code are in place before the half
	 * that can reach the network arrives.
	 */
	enforceFolderScope: boolean;

	/** Default Type for a new curated item. */
	defaultType: HubType;
	/** Default visibility for anything created. */
	defaultVisibility: Visibility;

	/** Vault path of the hub tag vocabulary. */
	hubTagsPath: string;
	/**
	 * Allow an unmatched string typed into the tag field to become a new tag.
	 *
	 * On by default. The "Create tag: …" label is the only guard, deliberately:
	 * it makes creation a visible act rather than a side effect of pressing
	 * Enter, and a confirmation on every new tag would tax the common case to
	 * guard the rare typo. Someone running a controlled vocabulary turns this
	 * off.
	 */
	allowNewTags: boolean;

	/**
	 * Open a newly created item beside the note it came from.
	 *
	 * The point is to check the new item's metadata against its source without
	 * switching panes.
	 */
	openBeside: boolean;

	/** Warn when an item is created or versioned without a slug. */
	warnOnMissingSlug: boolean;

	/**
	 * Show a published item's slug read-only, with an unlock.
	 *
	 * On by default. Editing a slug before publication is free; afterwards it
	 * moves a live page and breaks every link to it. `rkey` is the signal — the
	 * plugin writes it on the first publish, so its presence is the only
	 * reliable proof that a record exists. This is not a lock against a
	 * determined hand: one click opens it, which is the point. It stops the
	 * accident, not the intention.
	 */
	lockSlugAfterPublish: boolean;

	/**
	 * Offer a grid of the source page's images as a curated item's main image,
	 * in "Hub it" and "Edit hub item", when there are two or more.
	 *
	 * On by default. Off means no thumbnails are ever loaded from the network.
	 */
	showImageGrid: boolean;

	/** Vault path of the note template for curated items. Blank = built-in. */
	curatedTemplatePath: string;
	/** Vault path of the note template for hosted items. Blank = built-in. */
	hostedTemplatePath: string;

	/** Log detail to the developer console. */
	debug: boolean;
}

export const DEFAULT_SETTINGS: HubManagerSettings = {
	hubRoot: "hub",
	siteFolder: "hub/site",
	archiveFolder: "hub/site/archive",
	curatedFolder: "hub/curated",
	enforceFolderScope: true,

	defaultType: "like",
	defaultVisibility: "public",

	hubTagsPath: "hub/hub tags.md",
	allowNewTags: true,

	openBeside: true,
	warnOnMissingSlug: true,
	lockSlugAfterPublish: true,
	showImageGrid: true,

	curatedTemplatePath: "",
	hostedTemplatePath: "",

	debug: false,
};

/** Fields a source note may offer a curated item. Everything is optional. */
export interface SourceFields {
	title: string;
	targetUrl: string;
	author: string;
	site: string;
	sourcePublished: string;
	/** When the source note says the resource entered the queue. */
	clipped: string;
	/** The resource's lead image, as an absolute URL. */
	coverImage: string;
	/**
	 * The source note's own tags.
	 *
	 * Carried for *display only*. These are the vault's project tags — filing,
	 * not topic labels — and they are never written into a hub item. See the
	 * hub tag vocabulary for why the two cannot even share a format.
	 */
	projectTags: string[];
}

export const EMPTY_SOURCE: SourceFields = {
	title: "",
	targetUrl: "",
	author: "",
	site: "",
	sourcePublished: "",
	clipped: "",
	coverImage: "",
	projectTags: [],
};
