/**
 * The wiki sidebar note, read into the shape of `ai.myhub.site`'s
 * `wikiHome` and `wikiSections`. Pure functions, no Obsidian.
 *
 * `## Heading` starts a section; a line that is only **bold** starts a
 * sub-heading, which holds the bulleted lines after it; each other line with a
 * `[[wikilink]]` or a web link is an entry. Links before the first `##` are the
 * wiki's home page (the first) and an untitled section (the rest).
 */

export type SidebarLink = { note: string } | { title: string; url: string };
export type SidebarEntry = SidebarLink | { title: string; pages: SidebarLink[] };
export interface SidebarSection {
	title: string;
	entries: SidebarEntry[];
}
export interface Sidebar {
	home: SidebarLink | null;
	sections: SidebarSection[];
	/** Links with no web address, which can't be published. */
	skipped: string[];
}

export function parseSidebar(text: string): Sidebar {
	const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").replace(/<!--[\s\S]*?-->/g, "");
	const sections: SidebarSection[] = [{ title: "", entries: [] }];
	const skipped: string[] = [];
	let home: SidebarLink | null = null;
	let sub: { title: string; pages: SidebarLink[] } | null = null;

	for (const raw of body.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("<!")) continue;

		const heading = /^#{1,6}(?:\s+(.*))?$/.exec(line);
		if (heading) {
			sub = null;
			const title = (heading[1] ?? "").trim();
			if (title) sections.push({ title, entries: [] });
			continue;
		}
		const bold = /^\*\*([^*[\]]+)\*\*$/.exec(line);
		if (bold) {
			sub = { title: bold[1].trim(), pages: [] };
			sections[sections.length - 1].entries.push(sub);
			continue;
		}

		const bulleted = /^[-*+]\s+/.test(line);
		const rest = line.replace(/^[-*+]\s+/, "");
		const wiki = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/.exec(rest);
		const web = /\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
		let link: SidebarLink;
		if (wiki) link = { note: wiki[1].trim() };
		else if (web && /^https?:\/\//i.test(web[2])) link = { title: web[1].trim(), url: web[2] };
		else {
			if (web) skipped.push(web[1].trim());
			continue;
		}

		if (sub && bulleted) {
			sub.pages.push(link);
			continue;
		}
		sub = null;
		if (!home && sections.length === 1 && "note" in link) home = link;
		else sections[sections.length - 1].entries.push(link);
	}
	return { home, sections: sections.filter((s) => s.entries.length), skipped };
}

export interface HeaderLink {
	label: string;
	url: string;
	kind: "about" | "contact" | "social";
}

/**
 * The hub's header links, from the sidebar note's `header_links` property: one
 * line each, "Label | https://address". "About" and "Contact" are recognised by
 * their label; anything else is a social link.
 */
export function parseHeaderLinks(value: unknown): { links: HeaderLink[]; bad: string[] } {
	const links: HeaderLink[] = [];
	const bad: string[] = [];
	for (const raw of Array.isArray(value) ? value : []) {
		const [label, url, ...extra] = String(raw).split("|").map((part) => part.trim());
		if (!label || !url || extra.length || !/^https?:\/\/\S+$/i.test(url)) {
			bad.push(String(raw));
			continue;
		}
		const name = label.toLowerCase();
		links.push({ label, url, kind: name === "about" || name === "contact" ? name : "social" });
	}
	return { links, bad };
}
