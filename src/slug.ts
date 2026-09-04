/**
 * Slugs for hosted items.
 *
 * A hosted item's URL is derived from its slug, so the slug is the item's
 * address and must not change. Setting it at creation — visibly, editable, but
 * set — is the difference between renaming the note later being safe and being
 * a URL change that breaks every inbound link.
 */

/** Accented letters mapped to their plain forms, so a slug stays ASCII. */
const FOLD: Record<string, string> = {
	à: "a", á: "a", â: "a", ã: "a", ä: "a", å: "a",
	è: "e", é: "e", ê: "e", ë: "e",
	ì: "i", í: "i", î: "i", ï: "i",
	ò: "o", ó: "o", ô: "o", õ: "o", ö: "o",
	ù: "u", ú: "u", û: "u", ü: "u",
	ç: "c", ñ: "n", ß: "ss", æ: "ae", ø: "o", œ: "oe",
};

/** Cap on slug length. Long enough to stay readable, short enough to paste. */
const MAX_SLUG_CHARS = 70;

/**
 * Turn a title into a slug: lower case, ASCII, hyphen-separated.
 *
 * Deliberately dumb and predictable. A clever slug generator that drops stop
 * words or abbreviates produces addresses you cannot guess from the title,
 * which is the one property a slug is for.
 */
export function slugify(title: string): string {
	const folded = title
		.toLowerCase()
		.split("")
		.map((ch) => FOLD[ch] ?? ch)
		.join("");

	const slug = folded
		.replace(/['’]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

	if (slug.length <= MAX_SLUG_CHARS) return slug;

	// Cut on a hyphen so the slug never ends mid-word.
	const cut = slug.slice(0, MAX_SLUG_CHARS);
	const lastHyphen = cut.lastIndexOf("-");
	return (lastHyphen > MAX_SLUG_CHARS * 0.5 ? cut.slice(0, lastHyphen) : cut).replace(/-+$/, "");
}

/**
 * The slug for a permanent snapshot: the item's slug, its version and the date
 * it was archived.
 *
 * A snapshot is a page of its own at its own address, so it needs a slug that
 * cannot collide with the live item's — and one that says what it is, since it
 * will be linked to from the current version for years.
 */
export function snapshotSlug(baseSlug: string, version: number, date: string): string {
	const base = baseSlug || "item";
	return `${base}-${version}-${date}`;
}

/** True when a string is already a well-formed slug. */
export function isSlug(value: string): boolean {
	return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}
