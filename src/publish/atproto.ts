/**
 * The connection to your PDS: log in with an app password, then read, write
 * and delete records.
 *
 * Adapted from obsidian-standard-site 0.6.0 (src/atproto.ts),
 * https://github.com/SootyOwl/obsidian-standard-site
 * Copyright (c) 2025 SootyOwl. MIT licence: see LICENSE-obsidian-standard-site.
 *
 * Changed from the original: renamed `PdsClient`; the record calls take the
 * collection from `record.ts`; and **there is no `updatePublication`**.
 * The original rewrote the chosen publication's address from a "Base URL"
 * setting on every publish. The test found six publications already on
 * Mathew's PDS, made by other apps, so HubManager never changes a publication
 * it did not just create.
 */

import { Client, CredentialManager, ok } from "@atcute/client";
import type {} from "@atcute/atproto";
import type { Did } from "@atcute/lexicons/syntax";
import { resolveIdentity } from "./identity";
import {
	BlobRef,
	DOCUMENT_COLLECTION,
	DocumentRecord,
	PUBLICATION_COLLECTION,
	PublicationRecord,
	rkeyFromUri,
} from "./record";

export interface RecordRef {
	uri: string;
	cid: string;
}

export interface ListedRecord {
	uri: string;
	cid: string;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	value: any;
}

export class PdsClient {
	private manager!: CredentialManager;
	private rpc!: Client;
	private _did!: Did;
	private _pdsUrl = "";

	get did(): Did {
		if (!this._did) throw new Error("Not logged in to the PDS yet.");
		return this._did;
	}

	/** The PDS's address, for links to pictures stored there (batch 2b step 3). */
	get pdsUrl(): string {
		if (!this._pdsUrl) throw new Error("Not logged in to the PDS yet.");
		return this._pdsUrl;
	}

	/**
	 * `overridePdsUrl` skips handle resolution, for anyone running their own PDS
	 * somewhere resolution can't find. Blank for everyone else.
	 */
	async login(identifier: string, password: string, overridePdsUrl?: string): Promise<void> {
		let pds = overridePdsUrl?.trim() || "";
		let did = "";

		if (!pds) {
			const resolved = await resolveIdentity(identifier);
			did = resolved.did;
			pds = resolved.pds;
		}
		if (!pds) throw new Error("Could not find your PDS from that handle.");

		this.manager = new CredentialManager({ service: pds });
		this.rpc = new Client({ handler: this.manager });
		const session = await this.manager.login({ identifier, password });
		this._did = (did || session.did) as Did;
		this._pdsUrl = pds.replace(/\/+$/, "");
	}

	/** Set for a long run: awaited before each request, with its write points. */
	pace?: (points: number) => Promise<void>;

	// ── Publications ──────────────────────────────────────────────────────

	async createPublication(record: PublicationRecord): Promise<RecordRef> {
		const { uri, cid } = await ok(
			this.rpc.post("com.atproto.repo.createRecord", {
				input: {
					repo: this.did,
					collection: PUBLICATION_COLLECTION,
					record: record as unknown as Record<string, unknown>,
				},
			}),
		);
		return { uri, cid };
	}

	async getPublication(rkey: string): Promise<ListedRecord | null> {
		return this.getRecord(PUBLICATION_COLLECTION, rkey);
	}

	async listPublications(): Promise<ListedRecord[]> {
		return this.listRecords(PUBLICATION_COLLECTION);
	}

	// ── Documents ─────────────────────────────────────────────────────────

	async createDocument(record: DocumentRecord): Promise<RecordRef> {
		await this.pace?.(3);
		const { uri, cid } = await ok(
			this.rpc.post("com.atproto.repo.createRecord", {
				input: {
					repo: this.did,
					collection: DOCUMENT_COLLECTION,
					record: record as unknown as Record<string, unknown>,
				},
			}),
		);
		return { uri, cid };
	}

	async updateDocument(rkey: string, record: DocumentRecord): Promise<RecordRef> {
		await this.pace?.(2);
		const { uri, cid } = await ok(
			this.rpc.post("com.atproto.repo.putRecord", {
				input: {
					repo: this.did,
					collection: DOCUMENT_COLLECTION,
					rkey,
					record: record as unknown as Record<string, unknown>,
				},
			}),
		);
		return { uri, cid };
	}

	async deleteDocument(rkey: string): Promise<void> {
		await ok(
			this.rpc.post("com.atproto.repo.deleteRecord", {
				input: {
					repo: this.did,
					collection: DOCUMENT_COLLECTION,
					rkey,
				},
			}),
		);
	}

	async getDocument(rkey: string): Promise<ListedRecord | null> {
		return this.getRecord(DOCUMENT_COLLECTION, rkey);
	}

	// ── Blobs ─────────────────────────────────────────────────────────────

	async uploadBlob(data: Uint8Array, mimeType: string): Promise<BlobRef> {
		await this.pace?.(0);
		const result = await ok(
			this.rpc.post("com.atproto.repo.uploadBlob", {
				input: data,
				headers: { "content-type": mimeType },
			}),
		);
		return result.blob as unknown as BlobRef;
	}

	// ── Any collection (batch 2b: sidecars, Semble cards) ───────────────────

	/** Create or replace a record under a key HubManager chose. */
	async putRecordAt(collection: string, rkey: string, record: Record<string, unknown>): Promise<RecordRef> {
		// A put can create, so it's counted as a new record.
		await this.pace?.(3);
		const { uri, cid } = await ok(
			this.rpc.post("com.atproto.repo.putRecord", {
				input: {
					repo: this.did,
					collection: collection as `${string}.${string}.${string}`,
					rkey,
					record,
				},
			}),
		);
		return { uri, cid };
	}

	/** Create a record and let the PDS choose its key. */
	async createRecordIn(collection: string, record: Record<string, unknown>): Promise<RecordRef> {
		await this.pace?.(3);
		const { uri, cid } = await ok(
			this.rpc.post("com.atproto.repo.createRecord", {
				input: { repo: this.did, collection: collection as `${string}.${string}.${string}`, record },
			}),
		);
		return { uri, cid };
	}

	async deleteRecordAt(collection: string, rkey: string): Promise<void> {
		await this.pace?.(1);
		await ok(
			this.rpc.post("com.atproto.repo.deleteRecord", {
				input: { repo: this.did, collection: collection as `${string}.${string}.${string}`, rkey },
			}),
		);
	}

	async getRecordAt(collection: string, rkey: string): Promise<ListedRecord | null> {
		return this.getRecord(collection, rkey);
	}

	// ── Shared ────────────────────────────────────────────────────────────

	private async getRecord(collection: string, rkey: string): Promise<ListedRecord | null> {
		await this.pace?.(0);
		try {
			const data = await ok(
				this.rpc.get("com.atproto.repo.getRecord", {
					params: { repo: this.did, collection: collection as `${string}.${string}.${string}`, rkey },
				}),
			);
			return { uri: data.uri, cid: data.cid ?? "", value: data.value };
		} catch (err: unknown) {
			if (isNotFound(err)) return null;
			throw err;
		}
	}

	async listRecords(collection: string): Promise<ListedRecord[]> {
		const all: ListedRecord[] = [];
		let cursor: string | undefined;
		do {
			await this.pace?.(0);
			const data = await ok(
				this.rpc.get("com.atproto.repo.listRecords", {
					params: {
						repo: this.did,
						collection: collection as `${string}.${string}.${string}`,
						limit: 100,
						cursor,
					},
				}),
			);
			for (const record of data.records) {
				all.push({ uri: record.uri, cid: record.cid, value: record.value });
			}
			cursor = data.cursor;
		} while (cursor);
		return all;
	}

	rkey(uri: string): string {
		return rkeyFromUri(uri);
	}
}

/** The original's test for "that record isn't there", kept as it was. */
function isNotFound(err: unknown): boolean {
	const e = err as { name?: string; status?: number; error?: string; message?: string } | null;
	return (
		e?.name === "ClientResponseError" &&
		(e.status === 404 ||
			e.error === "RecordNotFound" ||
			e.error === "InvalidRequest" ||
			(e.message?.includes("Record not found") ?? false))
	);
}
