/**
 * Settings and the vocabulary they configure.
 *
 * The local commands need only folders, defaults and tags. Publishing (0.9.0)
 * adds an identity and a publication, but never the app password: see the
 * publishing block below.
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
	/** Overviews: notes that gather published items by tag. */
	overviewsFolder: string;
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
	 * Comma-separated tags that keep a note off the hub, each with everything
	 * nested under it. See `neverPublish.ts`.
	 */
	neverPublishTags: string;
	/** Write a public `org.hypercerts.vocab.tag` record for each published tag. */
	publishTagRecords: boolean;
	/** Notes here are wiki pages: publishable without `source: hosted`. */
	wikiFolder: string;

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

	// ── Publishing (0.9.0) ────────────────────────────────────────────────
	//
	// **The app password is not here.** Everything in this object is saved to
	// the plugin's data.json, which Obsidian Sync copies to every device,
	// phones included — and an app password can post as you. It lives in the
	// device's own storage instead: see `credentials.ts`.

	/** Your handle, e.g. alice.bsky.social. */
	handle: string;
	/** Blank: found from the handle. Only for a PDS that resolution can't find. */
	pdsUrl: string;
	/** The publication documents are published into. Chosen, never guessed. */
	publicationUri: string;
	/** Shown in the preview, so you always see where a post is going. */
	publicationName: string;
	/** The publication's address, as the publication record itself states it. */
	publicationUrl: string;
}

export const DEFAULT_SETTINGS: HubManagerSettings = {
	hubRoot: "hub",
	siteFolder: "hub/site",
	archiveFolder: "hub/site/archive",
	curatedFolder: "hub/curated",
	overviewsFolder: "hub/overviews",
	enforceFolderScope: true,

	defaultType: "like",
	defaultVisibility: "public",

	hubTagsPath: "hub/hub tags.md",
	allowNewTags: true,
	neverPublishTags: "busdev",
	publishTagRecords: true,
	wikiFolder: "hub/site/wiki",

	openBeside: true,
	warnOnMissingSlug: true,
	lockSlugAfterPublish: true,
	showImageGrid: true,

	curatedTemplatePath: "",
	hostedTemplatePath: "",

	debug: false,

	handle: "",
	pdsUrl: "",
	publicationUri: "",
	publicationName: "",
	publicationUrl: "",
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
	 * Vault hashtags, as the reading queue wrote them. "Hub it" pre-fills the
	 * public ones into the tag field (`prefillTags`); private filing tags are
	 * never written into a hub item. Until 2026-12-20 none were copied.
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
