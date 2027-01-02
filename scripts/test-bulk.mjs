// "Publish everything" against a pretend vault and a pretend server: nothing
// leaves this computer. Run with: node scripts/test-bulk.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";

const stub = `
export class TFile { constructor(path) { this.path = path; const name = path.split("/").pop(); this.name = name; this.extension = name.split(".").pop(); this.basename = name.slice(0, -this.extension.length - 1); this.stat = { size: 4 }; this.parent = { path: path.split("/").slice(0, -1).join("/") }; } }
export class TFolder {}
export const Platform = { isDesktopApp: true };
export const normalizePath = (p) => p;
export class Notice { constructor(m) { globalThis.notices.push(m); } setMessage(m) { globalThis.notices.push(m); } hide() {} }
const element = () => ({ createEl: () => element(), createDiv: () => element(), createSpan: () => element(), empty() {}, style: {}, addClass() {}, setText() {} });
export class Modal { constructor(app) { this.app = app; this.contentEl = element(); } open() { this.onOpen(); } close() {} }
const control = () => new Proxy({}, { get: (t, k, self) => k === "onClick" ? (fn) => (globalThis.buttons.push([t.text, fn]), self) : k === "setButtonText" ? (x) => (t.text = x, self) : () => self });
export class Setting { setName() { return this; } setDesc() { return this; } addButton(f) { f(control()); return this; } addToggle(f) { f(control()); return this; } }
export class AbstractInputSuggest {} export class FuzzySuggestModal extends Modal {} export class SuggestModal extends Modal {} export class PluginSettingTab {} export class Plugin {}
export const requestUrl = async () => { throw new Error("no network in this test"); };
export const parseYaml = () => ({}); export const stringifyYaml = () => "";
export const getAllTags = () => [];
`;
const entry = `
export * from "./src/bulkPublish";
export { Publisher } from "./src/publishing";
export { PdsClient } from "./src/publish/atproto";
export { Pacer, Stopped } from "./src/publish/pacer";
export { DEFAULT_SETTINGS } from "./src/types";
export { TFile } from "obsidian";
`;
const out = await build({
	stdin: { contents: entry, resolveDir: ".", loader: "ts" },
	bundle: true,
	format: "esm",
	platform: "node",
	write: false,
	logLevel: "error",
	plugins: [{ name: "obsidian", setup: (b) => { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: stub, loader: "js" })); } }],
});
globalThis.notices = [];
globalThis.buttons = [];
globalThis.window = globalThis;
const m = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));

// ── The pacer on its own, with a pretend clock ──
{
	let t = 0;
	const pacer = new m.Pacer({ hourly: 10, daily: 25, gapMs: 0, now: () => t, sleep: async (ms) => void (t += ms) });
	for (let i = 0; i < 3; i++) await pacer.take(3);
	assert.equal(t, 0);
	await pacer.take(3);
	assert.ok(t >= 59 * 60_000, "the fourth record waits about an hour");
	for (let i = 0; i < 4; i++) await pacer.take(3);
	await pacer.take(3);
	assert.ok(t >= 23 * 3600_000, "the daily limit holds too");
	pacer.stopped = true;
	await assert.rejects(async () => { for (let i = 0; i < 20; i++) await pacer.take(3); }, /stopped/);
}

// ── A pretend vault ──
const S = { ...m.DEFAULT_SETTINGS, publicationUri: "at://did:plc:test/site.standard.publication/pub", publicationName: "Test", publicationUrl: "https://hub.test", publishTagRecords: false, handle: "x.test" };
const notes = new Map();
const add = (path, fm, body = "Some text.") => notes.set(path, { file: new m.TFile(path), fm, body });
add(`${S.siteFolder}/posts/One.md`, { source: "hosted", publish: true, type: "think", hub_tags: ["alpha/beta"], slug: "one", published_at: "2020-01-02" });
add(`${S.wikiFolder}/Page 1.md`, { permanent: true, current_version: "[[Page]]", version: 1, publish: false, slug: "wiki/page-1", published_at: "2020-01-01" });
add(`${S.wikiFolder}/Page.md`, { publish: true, previous_version: "[[Page 1]]", version: 2, slug: "wiki/page", published_at: "2021-01-01" });
add(`${S.curatedFolder}/Liked.md`, { source: "curated", publish: true, type: "like", target_url: "https://example.com/a", hub_tags: ["alpha"] });
add(`${S.curatedFolder}/Held.md`, { source: "curated", publish: false, target_url: "https://example.com/b" });
add(`${S.curatedFolder}/Secret.md`, { source: "curated", publish: true, visibility: "private", target_url: "https://example.com/c" });
add(`${S.overviewsFolder}/Alpha.md`, { source: "overview", publish: true, selection_tags: ["alpha"] }, "# Alpha\n\nAbout alpha.\n\n![[dot.png]]");
const picture = new m.TFile(`${S.overviewsFolder}/dot.png`);
picture.stat = { size: 4 };

const disk = new Map();
const app = {
	vault: {
		configDir: ".obsidian",
		getMarkdownFiles: () => [...notes.values()].map((n) => n.file),
		readBinary: async () => new Uint8Array([1, 2, 3, 4]).buffer,
		read: async (f) => `---\nx: 1\n---\n${notes.get(f.path).body}`,
		getAbstractFileByPath: () => null,
		create: async (p, text) => void disk.set(p, text),
		modify: async () => {},
		adapter: { exists: async (p) => disk.has(p), read: async (p) => disk.get(p), write: async (p, text) => void disk.set(p, text) },
	},
	metadataCache: {
		getFileCache: (f) => ({ frontmatter: notes.get(f.path)?.fm }),
		getFirstLinkpathDest: (name) => name === "dot.png" ? picture : [...notes.values()].find((n) => n.file.basename === name)?.file ?? null,
	},
	fileManager: { processFrontMatter: async (f, edit) => edit(notes.get(f.path).fm) },
};

// ── A pretend server behind the real client ──
const records = new Map();
const writes = [];
let serial = 0;
let failWith = null;
const ok = (data) => ({ ok: true, status: 200, data, headers: new Headers() });
const server = {
	async post(name, { input }) {
		if (name.endsWith("uploadBlob")) return ok({ blob: { $type: "blob", ref: { $link: "cid-dot" }, mimeType: "image/png", size: 4 } });
		if (failWith) { const status = failWith; failWith = null; return { ok: false, status, data: { error: "x" }, headers: new Headers() }; }
		const rkey = input.rkey ?? `k${++serial}`;
		const uri = `at://did:plc:test/${input.collection}/${rkey}`;
		writes.push([name.split(".").pop(), input.collection]);
		if (name.endsWith("deleteRecord")) records.delete(uri);
		else records.set(uri, input.record);
		return ok({ uri, cid: `c${++serial}` });
	},
	async get(name, { params }) {
		if (name.endsWith("getRecord")) {
			if (params.collection === "site.standard.publication") return ok({ uri: S.publicationUri, cid: "p", value: { url: "https://hub.test" } });
			const uri = `at://did:plc:test/${params.collection}/${params.rkey}`;
			return records.has(uri) ? ok({ uri, cid: "c", value: records.get(uri) }) : { ok: false, status: 400, data: { error: "RecordNotFound" }, headers: new Headers() };
		}
		return ok({ records: [...records].filter(([u]) => u.split("/")[3] === params.collection).map(([uri, value]) => ({ uri, cid: "c", value })) });
	},
};
const client = new m.PdsClient();
Object.assign(client, { rpc: server, _did: "did:plc:test", _pdsUrl: "https://pds.test" });
const publisher = new m.Publisher(app, () => S, async () => {});
publisher.connect = async () => client;

// ── Dry run: a report, and not one write ──
await m.dryRunEverything(app, S);
const plan = m.planEverything(app, S);
assert.deepEqual(plan.counts, { pages: 2, old: 1, curated: 1, overviews: 1 });
assert.equal(writes.length, 0);
assert.ok([...disk.keys()].some((p) => p.endsWith("publish everything report.md")));

const finished = () => new Promise((resolve) => { const t = setInterval(() => !m.isPublishingEverything() && globalThis.notices.some((x) => /See /.test(x) && /Finished|Stopped/.test(x)) && (clearInterval(t), resolve()), 50); });
const start = async () => {
	globalThis.notices = [];
	globalThis.buttons = [];
	await m.publishEverything(app, S, publisher);
	globalThis.buttons.find(([text]) => text === "Publish everything")[1]();
	await finished();
};

// ── A server refusal on one item is recorded, and the rest still go ──
failWith = 400;
await start();
const report = () => globalThis.notices.at(-1);
assert.match(report(), /with failures/);
const progress = () => JSON.parse(disk.get(".obsidian/plugins/hub-manager/bulk-progress.json"));
assert.equal(progress().done.length, plan.jobs.length - 3, "the failed old version, and the two steps waiting for it");

// ── Running again sends only what failed ──
const before = writes.length;
await start();
assert.match(report(), /Finished\./);
assert.equal(progress().done.length, plan.jobs.length);
assert.ok(writes.length - before <= 14, `only what was left is sent (${writes.length - before} writes)`);

const of = (collection) => [...records].filter(([u]) => u.split("/")[3] === collection).map(([, v]) => v);
assert.equal(of("site.standard.document").length, 4, "two pages, one old version, one Overview");
const sidecars = of("ai.myhub.sidecar");
assert.equal(sidecars.length, 5);
const versions = sidecars.map((s) => s.item?.versions).filter(Boolean);
assert.ok(versions.some((v) => v.current), "the old version points at the current one");
assert.ok(versions.some((v) => v.previous), "the current one points back");
assert.ok(of("network.cosmik.collectionLink").length >= 2, "items are added to the Overview's collection");
assert.equal(client.pace, undefined);

// ── Nothing left: a third run writes no items ──
const settled = writes.length;
await start();
assert.equal(writes.length, settled);

// ── Stop ends the run and keeps what was done ──
disk.delete(".obsidian/plugins/hub-manager/bulk-progress.json");
const post = server.post;
server.post = async (...args) => (m.stopPublishingEverything(), (server.post = post), post(...args));
await start();
assert.match(report(), /Stopped/);
assert.ok(progress().done.length >= 1 && progress().done.length < plan.jobs.length);
await start();
assert.match(report(), /Finished\./);
assert.equal(progress().done.length, plan.jobs.length);
assert.equal(of("site.standard.document").length, 4, "nothing was published twice");

const overviewPage = of("site.standard.document").find((d) => d.path.startsWith("/overviews"));
assert.match(overviewPage.content.text ?? overviewPage.textContent, /cid-dot/, "the Overview's picture is linked in its text");
assert.ok(of("ai.myhub.sidecar").some((x) => x.selection && x.item?.images?.length === 1), "and kept by its sidecar");

// ── Links from a page to an Overview (0.25.0) ──
{
	const text = [{ type: "yaml" }, { type: "heading" }, { type: "paragraph" }];
	const headings = [{ level: 1 }];
	const tags = { source: "overview", selection_tags: ["alpha"] };
	const overview = (name, fm, cache) => {
		add(`${S.overviewsFolder}/${name}.md`, { ...tags, ...fm });
		notes.get(`${S.overviewsFolder}/${name}.md`).cache = cache;
	};
	const plain = app.metadataCache.getFileCache;
	app.metadataCache.getFileCache = (f) => ({ ...plain(f), ...notes.get(f.path)?.cache });
	overview("With Text", { publish: true }, { sections: text, headings });
	overview("With Slug", { publish: true, slug: "chosen", rkey: "r1" }, { sections: text, headings });
	overview("Not Ticked", { publish: false }, { sections: text, headings });
	overview("Online But Held", { publish: false, slug: "held", rkey: "r2" }, { sections: text, headings });
	overview("Private", { publish: true, visibility: "private", rkey: "r3" }, { sections: text, headings });
	overview("No Tags", { publish: true, selection_tags: [] }, { sections: text, headings });
	overview("Empty New", { publish: true }, { sections: [{ type: "yaml" }] });
	overview("Empty Online", { publish: true, slug: "ignored", rkey: "r4" }, { sections: [{ type: "yaml" }, { type: "heading" }], headings });
	overview("Only A Subheading", { publish: true, slug: "sub" }, { sections: [{ type: "yaml" }, { type: "heading" }], headings: [{ level: 2 }] });
	const from = notes.get(`${S.siteFolder}/posts/One.md`).file;
	const link = publisher.wikilinkResolver(client, from, "https://hub.test");
	const document = (key) => `at://did:plc:test/site.standard.document/${key}`;
	assert.deepEqual(link("With Text"), { path: "https://hub.test/overviews/with-text", uri: undefined });
	assert.deepEqual(link("With Text#A heading"), { path: "https://hub.test/overviews/with-text", uri: undefined });
	assert.deepEqual(link("With Slug"), { path: "https://hub.test/overviews/chosen", uri: document("r1") });
	assert.deepEqual(link("Online But Held"), { path: "https://hub.test/overviews/held", uri: document("r2") });
	assert.deepEqual(link("Empty Online"), { path: "https://hub.test/overviews/r4", uri: undefined });
	assert.deepEqual(link("Only A Subheading"), { path: "https://hub.test/overviews/sub", uri: undefined });
	for (const name of ["Not Ticked", "Private", "No Tags", "Empty New", "Held", "Nowhere"]) assert.equal(link(name), null, `${name} stays plain text`);
	assert.equal(link("Page").path, "https://hub.test/wiki/page", "pages link as before");

	// The address linked to is the one the Overview is really published at.
	const published = of("site.standard.document").find((d) => d.path.startsWith("/overviews"));
	notes.get(`${S.overviewsFolder}/Alpha.md`).cache = { sections: text, headings };
	assert.equal(link("Alpha").path, `https://hub.test${published.path}`);
	assert.equal(of("ai.myhub.sidecar").filter((x) => x.subject === link("Alpha").uri).length, 1);

	// All the way through: a page's text, sent to the pretend server.
	add(`${S.siteFolder}/posts/Linker.md`, { source: "hosted", publish: true, type: "think", slug: "linker", published_at: "2020-01-03" }, "See [[With Text|this one]] and [[Not Ticked]].");
	await publisher.publishInBulk(client, notes.get(`${S.siteFolder}/posts/Linker.md`).file, "https://hub.test", { archived: false });
	assert.match(JSON.stringify(of("site.standard.document").find((d) => d.path === "/linker")), /See \[this one\]\(https:\/\/hub\.test\/overviews\/with-text\) and Not Ticked\./);
}

console.log(`all passed: ${writes.length} pretend writes, ${records.size} records`);
