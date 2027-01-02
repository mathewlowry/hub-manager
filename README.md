# HubManager

> *Personal tooling, shared as is. Built for my own Obsidian content pipeline; it may not fit yours without changes. Issues and suggestions welcome, but no promises of support or fixes.* [Read more](https://experiments.myhub.ai/myhub_on_the_atmosphere)

An Obsidian plugin for managing MyHub items inside your vault: create a curated
item from any note, start a hosted item you will write yourself, take a
permanent version of something already published — and, since 0.9.0, publish a
hosted item to your PDS.

**The local commands touch nothing outside your vault.** Publishing is separate:
desktop only, three commands, and nothing reaches the network unless you run
one of them and confirm. See *Publishing* below.

## The commands

All from the command palette. **A command that cannot apply does not appear** —
"Create new version" is simply absent on a curated item, so the plugin never
offers you the wrong thing.

| Command | When | What it does |
|---|---|---|
| **Hub it** | A note is worth keeping on the hub | Creates a curated item in `hub/curated/`, with a slug |
| **New hosted item** | You are about to write something yourself | Creates an empty item in `hub/site/`, with a slug |
| **Create new version** | A published hosted item needs a substantive revision | Archives the current text, and bumps the live file to the next version |
| **Edit hub item (tags, image, metadata)** | An existing item needs anything changed | Opens the full form on the current item and writes the frontmatter back |

No ribbon icons, no status bar, nothing automatic, and no default hotkeys. Every
command is invoked deliberately.

## Hub it

Run it on any note. It reads whatever recognised frontmatter that note carries —
`title`, `target_url`, `author`, `site`, `source_published`, `clipped`,
`coverImage` — fills
what it finds, and asks for the rest.

It is **not** "hub this reading-queue item". It works on a reading-queue note
because that note happens to carry those fields, not because this plugin knows
anything about reading queues. It works just as well on any note with a URL, and
on a note with nothing at all. The link between the two plugins is a documented
frontmatter vocabulary, not an API.

Two rules are enforced in code rather than left to habit:

- **Only metadata crosses.** The clipped article body never travels into a hub
  item. A reading-queue note holds a third party's full text, and that is a
  copyright boundary.
- **Nothing is ever created with `publish: true`.** Publishing sweeps on that
  flag, so a newborn item flagged for release would go out regardless of where
  it sits.

**The body it creates is empty**, apart from the title as a heading. What you
type into it is the whole of your take on the resource — no `[Original]` link
repeating a field the item already carries, and no prompt heading competing with
your own first line.

**Choosing the main image** *(0.8.0)*. When the source note offers two or more
images — its `coverImage` plus any images in its body — Hub it adds a *Cover
image* row with a grid of thumbnails, the current one selected. Click one to
make it the main image; click it again for none. With one image or none there
is no grid, and the note's `coverImage` crosses as before. Only the images'
addresses are read from the body; the body itself still never travels.

The thumbnails are loaded from their sites — the one place this plugin contacts
the network. Turn the grid off in settings and nothing is loaded.

The new item opens **beside the note it came from**, so its metadata can be
checked against the source without switching panes. Turn that off in settings.

**It generates a slug**, from the title, shown and editable. A curated item never
becomes a standard.site document — but it does get a page on the hub, at
`/items/<slug>`, and an address derived from a title moves the day you edit the
title. See *Slugs and addresses* below.

## Tags

The tag field is **type-ahead**: start typing and matching tags appear, ranked so
that established tags surface first — type "soc" and *social media* (460 uses)
sorts above *social capital* (3). Enter accepts, the tag becomes a chip,
backspace on an empty field removes the last one.

**Hub tags go in `hub_tags`, not `tags`.** `tags` is one of Obsidian's built-in
properties: it refuses a space, a dot or a plus, and anything written there joins
the vault-wide tag index. A great many hub tags are multi-word, so they would be
both unenterable and, where they did fit, mixed in with the tags you file notes
with.

**One tag list, with private tags kept out.** The vocabulary can be a tagset
file (`tagset.md`), shared with the reading queue: one bullet per tag, the name
in backticks so it can hold spaces, e.g. `` - `social media` (460) — definition ``,
with optional indented lines `private` (filing only: never offered or published),
`replaced by: …` (not for new items) and `alias: a, b` (other spellings the
type-ahead also matches). An older plain list (`- social media (460)`) still
works. If the current note has tags of its own (as hashtags, e.g.
`content-strategy`), "Hub it" pre-fills the public ones as their tag names
(*content strategy*), and says which it left out. `private` also covers
everything nested under the tag.

**Never publish** *(0.15.0)*. A setting lists tags (default `busdev`) that keep a
note off the hub, each with everything nested under it. A note carrying one, in
`tags`, in its text or in `hub_tags`, can't be published ("Publish hosted item"
says why) or turned into an item by "Hub it", and the tag is never offered in the
tag field. It doesn't take down something already published: unpublish that
yourself.

### Tags on an item that already exists

**Command palette → "Edit hub item"**, on any note inside the hub root. The tag
field is one row of it, pre-filled with the tags the item already carries. This
is the one to reach for day to day: it works in Live Preview, in Source mode and
in Reading view, and leaves the properties table exactly as Obsidian renders it.

There is also type-ahead **in the YAML itself**, on `hub_tags` list items — but
it comes with a condition worth knowing before you rely on it. It needs the
frontmatter rendered as text, and that is governed by *Settings → Editor →
Properties in document → **Source***, which is a permanent choice: the edit-mode
toggle does not switch it per note. So the YAML suggestions are for people who
prefer to live in raw frontmatter. Everyone else wants the command.

Neither reaches the **Properties panel**. That is Obsidian's own widget, with no
supported way for a plugin to add suggestions to it; reaching into its internals
would work until the next release quietly changed them. It is also where
Obsidian's tag validation lives, which is why `hub_tags` is not called `tags`.

Typing something the list does not contain offers **"Create tag: …"**. That label
is the only guard, deliberately — it makes creating a tag a visible act rather
than a side effect of pressing Enter, and a confirmation on every new tag would
tax every new idea to catch a rare typo. New tags are appended to the list file.
Turn creation off entirely if you keep a controlled vocabulary.

## Slugs and addresses

**A hub item has two addresses, and `slug` is behind both.**

- **`/items/<slug>` — its page on the hub.** Every item has one, curated as well
  as hosted. Without a slug the hub derives that address from the title, so
  editing the title moves the page and breaks every link to it.
- **The standard.site document path.** Hosted items only, since only they are
  published as documents. Without a slug this one follows the *filename*, so
  renaming the note moves the page.

Which is why every command that creates an item generates a slug, shows it, and
lets you change it at the one moment when changing it is free — and why the field
locks once the item has been published.

**Migrating old content? Copy the slug from the item's existing URL rather than
letting anything regenerate it.** Slugs generated by other software years ago
will not match what this plugin would produce, and a regenerated slug is a broken
inbound link.

The item's full URL is not stored anywhere: it is `<your hub>/items/<slug>`, so
it can be computed wherever you want it. In Dataview:

```dataview
TABLE ("https://myhub.ai/items/" + slug) AS "On the hub"
FROM "hub"
WHERE slug
```

## New hosted item

A command rather than a folder template, and the slug is the whole reason. A
hosted item's URL derives from its slug, so the slug is its address and must not
change. A template cannot generate one from the title, and a hand-typed slug is a
hand-typed mistake in the one field whose job is to stay correct forever.

So the modal generates the slug, shows it, and lets you edit it — visible and
changeable at the one moment when changing it is free. It tracks the title until
you touch it, and then stops.

It is the same form as "Edit hub item", with fewer rows: creation is the subset.

## Edit hub item

**One command for everything an existing item carries** — its title, Type,
visibility, description, tags, cover image, and on a curated item the metadata
about the original. An item is edited far more often than it is created, and a
command per field is a palette full of things to remember.

It shows what the item's shape allows. A **curated** item gets the target
metadata and a cover-image *URL*; a **hosted** item gets a cover image *picker*.
Both get a slug. A file with no `source` field gets only the fields common to
both, and says so rather than guessing.

**It writes frontmatter and nothing else.** Not the body — so if you change the
title, the `#` heading in the note keeps whatever it says. Not the keys the form
did not show: `publish`, `rkey`, `myhub_rkey`, `published_at` and the versioning
fields are never touched. The gate stays a deliberate act, the rkeys belong to
the plugin, and versions belong to "Create new version".

**A save is never a surprise.** A field you fill in is written. A field left
empty that the item never had is not added. A field you actually *clear* — it
held something, and now does not — has its key removed. Opening the form and
pressing Save with nothing changed changes nothing.

**"From title" fills the slug** from the item's current title, whenever the
field is editable. It is a button rather than automatic: on an existing item the
slug must *not* follow the title, since retitling a published post cannot be
allowed to move it — but an item that has no slug should not leave you typing
kebab-case by hand.

**A published item's slug is shown locked**, with an unlock button beside it,
because by then the slug is a live address and changing it moves the page. The
signal is `rkey`: the plugin writes it on the first publish. One click opens the
field — it stops the accident, not the intention — and the lock can be turned
off in settings.

### The cover image

`coverImage` holds **a vault path on a hosted item and a URL on a curated one**,
and that is not a preference. A curated item points at a picture belonging to
whoever published the resource, and never copies it. A hosted item's picture is
yours, there is no remote URL to point at, and the record it will be published
into wants an uploaded image rather than a link.

So on a hosted item the field comes with a picker, which offers, in order:

1. images **already embedded in this note's body** — usually the one that should
   lead the post;
2. everything in **the item's own folder**, most recently modified first;
3. the rest of the vault.

On a **curated** item the field is a URL box, plus the same thumbnail grid as
Hub it *(0.8.0)*. A curated item doesn't record which note it came from, so
the grid is built from the note outside the hub whose `target_url` matches
the item's (the most recently modified, if it was clipped twice). No such note,
or fewer than two images: just the URL box.

Typing searches all three. That third rung matters more than it looks: an image
dragged in before *Settings → Files and links → Default location for new
attachments* is set to "Same folder as current file" is sitting in your vault
root, and a folder scan alone would never show it. The text box is always
editable too, for pasting a path or a URL.

## Create new version

For a **hosted, published** item only — curated items are not versioned, and a
permanent snapshot is never edited again.

**"Published" means out in the world by any route**: an `rkey` or `myhub_rkey`
from this toolchain, *or* a `published_at` date. That last one matters for
content migrated from an existing hub — live for years, never pushed to a PDS,
and so carrying no rkey at all. Those are the items with the most inbound links
to protect, and a stricter test would hide this command on exactly them.

If the command is not in the palette, that is why: an item nothing has published
does not need a snapshot, because there is no live version to protect. Edit it in
place.

It writes a snapshot of the current text into `hub/site/archive/`, marked
`permanent: true` with its own slug, and bumps the live file to the next version.

**Nothing is published and nothing on the web changes.** The live file keeps its
slug, its records and its URL, and `publish: false` *holds* the current version
in place while you write the next one into the same file. Abandoning a revision
is free: delete the snapshot, reset `version`, flip the flag back.

One thing it does deliberately: **the snapshot does not inherit the live item's
rkeys.** Those address the live records; a snapshot carrying them would, on its
first publish, overwrite the very version it exists to preserve.

**Known gap.** The active file should also carry a link to the archived version
in its body, as an absolute hub URL — a wikilink to an unpublished note does not
survive the transform into something a reader can follow. That link is not
written yet, because the hub's item URL pattern is still an open question.

## Publishing *(0.9.0, first batch)*

Publishes a **hosted** item as a `site.standard.document` record on your PDS —
the record standard.site readers show. Each publish also writes a MyHub sidecar
record and uploads the pictures inside the text.

**Curated items** *(0.18.0)*. **Publish curated item** writes a Semble card for
the note's `target_url` (without `utm_` codes), a Semble note card with your
commentary and hashtags, and a MyHub sidecar. No publication is needed. Only a
note in the curated folder with `source: curated` and `publish: true`, not
`visibility: private`. **Unpublish curated item** removes all three.

**Overviews** *(0.19.0)*. A note in `hub/overviews` with `source: overview`,
`publish: true` and a list of `selection_tags`. **Publish Overview** writes a
Semble collection of every published item with a Type and a matching tag
(nested tags included), and a MyHub sidecar holding the tags. With text under
the heading it also writes a standard.site document, a Semble card and a note
card of hashtags. A publication is needed. Publishing or unpublishing an item
updates the collections. Pictures in an Overview's text aren't published yet.
**Unpublish Overview** removes its records; the items stay.

**Semble cards** *(0.16.0)*. Publishing also writes a `network.cosmik.card` for
the page (under the document's key) and, when the note has `hub_tags`, a note
card holding them as hashtags (its key is written to the note as `note_rkey`).
Unpublishing deletes both. No cards are written for archived versions, or when
the publication has no web address. These are public records: Semble shows them
on your profile. The publish preview ends with a list of every record it will
write or remove. In the tag fields, a tag the note already has shows as
"(already added)".

| Command | Appears when | What happens |
|---|---|---|
| **Publish hosted item** | The note is in the hosted folder (not its archive), has `source: hosted` and `publish: true` | A preview — title, address, publication, new or update, tags, cover image — and nothing is sent until you click Publish |
| **Unpublish hosted item** | The note has an `rkey` | Type the title to confirm. The record is deleted at once; publishing again later makes a new one |
| **Choose publication** | Always, on a computer | Pick one of the publications already on your PDS, or make a new one |

On a phone none of these appear.

**The fence is in the code.** Only a note inside the hosted folder, marked
`source: hosted`, not a permanent snapshot, and carrying `publish: true` can be
published, and that is checked again at the moment of sending — not only when
the menu is drawn. There is no "Sync all". The *Enforce folder scope* setting
does not switch this off: it is the line between your vault and the public web.

**Links.** A `[[wikilink]]` to another note that could be published becomes a
link to that note's address. A link to anything else — a note outside the
fence, an unpublished one — becomes plain text, so a published page never
reveals where your other notes are. *(0.25.0)* Overviews can be linked to in the
same way. An Overview without text only has an address once it has been
published, so publish it before the pages that link to it.

**Tags** come from `hub_tags`. Obsidian's own `tags` is never published.

**Wiki pages** *(0.22.0)*. A note in the wiki folder with `publish: true` publishes as a hosted page, without `source: hosted`. **Publish wiki sidebar**, run on the `sidebar` note, writes the hub's `ai.myhub.site` record: home page and sidebar sections. Pages not yet published are left out of it. *(0.24.0)* Pictures in an Overview's text are published. **Publish everything** sends every note the single commands would accept, paced to stay under the server's limits; **Stop publishing everything** ends it and a later run carries on. Run **Publish everything: dry run** first: it sends nothing and writes a report. *(0.23.0)* A `header_links` list in the sidebar note's properties, one `Label | https://address` per line, becomes the links across the top of the hub.

**Tag records** *(0.21.0)*. Publishing a hosted item, wiki page or curated item also writes a public `org.hypercerts.vocab.tag` record for each of its tags and their parents: name, definition, other spellings, parent, and for a replaced tag what replaced it. It comes from the hub tag list in tagset format. `yes:` / `no:` examples and counts are never sent, and `private` and never-publish tags get no record. Unpublishing an item leaves its tag records. The setting *Publish tag records* switches this off.

**A cover image over 1MB** is shrunk for the upload: a copy, in memory. Your
image file is never changed, and the preview tells you it happened.

**The publication is always your choice.** HubManager never picks one for you,
even if you have only one, and never changes a publication it didn't just
create — your PDS may hold publications made by other apps.

**Your app password stays on the computer where you type it.** It is kept in
Obsidian's storage for this vault on that device, not in the plugin's settings
file, so Obsidian Sync never copies it anywhere — not to a phone, not to your
other computer. You type it once on each computer. It is stored, not encrypted:
revoke it in your Bluesky settings if a computer is lost. Make an app password,
never use your main one.

**On publish, only `rkey` is written to the note** (the record's key). Nothing
else in the note changes.

The publishing code is adapted from
[obsidian-standard-site](https://github.com/SootyOwl/obsidian-standard-site)
0.6.0 by SootyOwl (MIT) — see *Licence*.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Handle | *(blank)* | Publishing only |
| App password | *(blank)* | Publishing only. On this computer only — not in the settings file |
| Publication | *(none)* | Chosen, never guessed |
| PDS address | *(blank)* | Advanced. Blank means found from your handle |
| Hub root | `hub` | Everything hangs off it; also the fence |
| Hosted / Archive / Curated folders | `hub/site`, `hub/site/archive`, `hub/curated` | Folders track *source*, not state |
| Enforce folder scope | on | Refuse to act on files outside the hub root |
| Default Type | Like | Changeable in the modal every time |
| Default visibility | `public` | A string, not a switch — an audience identifier slots in here later |
| Hub tag list | `hub/hub tags.md` | A tagset file or an older plain list |
| Allow new tags | on | The "Create tag:" label is the guard |
| Open beside source | on | Vertical split |
| Warn on missing slug | on | Without a slug an item’s hub URL follows its title, so retitling moves the page |
| Lock the slug once published | on | Read-only with an unlock button; changing a published slug moves the page |
| Image grid for curated items | on | Thumbnails of the source page's images in Hub it and Edit hub item; off means none are loaded from the network |
| Templates | *(built-in)* | Plain markdown with `{{placeholders}}` — **not** Templater templates |
| Debug logging | off | Detail to the developer console |

`publish` is not on that list. Nothing is ever created cleared for release, and
that is not a preference.

## Templates

Both item shapes come from a template so the frontmatter can be restructured
without a rebuild. They are plain markdown with `{{placeholders}}`, not Templater
syntax: Templater only runs when Obsidian inserts a template, and a plugin
writing a file directly cannot use one without depending on it. A missing or
unreadable path falls back to the built-in default, so a typo degrades the note
rather than losing the item.

Placeholders: `{{title}}`, `{{type}}`, `{{visibility}}`, `{{tags}}`,
`{{description}}`, `{{target_url}}`, `{{author}}`, `{{site}}`,
`{{source_published}}`, `{{clipped}}`, `{{coverImage}}`, `{{slug}}`.

## Building from source

Requires Node.js.

```
npm install
npm run release
```

`release` type-checks, bundles, and copies `main.js`, `manifest.json` and this
README into the vault beside your notes. (With more than one vault beside the
source, it stops and asks for `VAULT_PATH` rather than guess.) The vault is *found* — a sibling folder
containing `.obsidian` — rather than named, because the folder name differs
between machines. Set `VAULT_PATH` to override.

The settings screen shows the version and the build time side by side. They come
from two different files that sync between devices separately, so when a device
looks out of date, that line is what tells you which half arrived.

## Licence

MIT, Copyright (c) 2026 Mathew Lowry: see `LICENSE`.

The files in `src/publish/` are copied or adapted from
[obsidian-standard-site](https://github.com/SootyOwl/obsidian-standard-site)
release 0.6.0, Copyright (c) 2025 SootyOwl, MIT licence: see
`LICENSE-obsidian-standard-site`. Each file's header says what was changed.

The built plugin also bundles small libraries from npm: the `@atcute` packages
(0BSD) and four MIT ones (`@badrap/valita`, `@standard-schema/spec`, `esm-env`,
`unicode-segmenter`). Every notice is in `THIRD-PARTY-NOTICES.txt`, and the
build embeds that file at the top of `main.js`, so the notices travel with
every copy. **When you add or upgrade a dependency, check its licence and
update that file.**
