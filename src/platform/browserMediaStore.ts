type StoredBrowserMediaRecord = {
	path: string;
	name: string;
	mimeType: string;
	bytes: ArrayBuffer;
	updatedAt: number;
};

export interface BrowserMediaRecordInput {
	path: string;
	name: string;
	mimeType: string;
	bytes: Uint8Array;
}

interface BrowserMediaRecord {
	path: string;
	name: string;
	mimeType: string;
	bytes: Uint8Array;
	updatedAt: number;
	objectUrl?: string;
}

interface BrowserMediaStorageBackend {
	read(path: string): Promise<StoredBrowserMediaRecord | null>;
	write(record: StoredBrowserMediaRecord): Promise<void>;
	delete(path: string): Promise<void>;
}

export interface BrowserMediaStore {
	registerFile(input: BrowserMediaRecordInput): Promise<void>;
	hasFile(path: string): Promise<boolean>;
	readBytes(path: string): Promise<Uint8Array | null>;
	resolveUrl(path: string): Promise<string | null>;
	deleteFile(path: string): Promise<void>;
	revokeObjectUrls(): void;
}

export interface BrowserMediaStoreOptions {
	backend?: BrowserMediaStorageBackend;
}

const BROWSER_MEDIA_DB_NAME = "recordly:web:media:v1";
const BROWSER_MEDIA_STORE_NAME = "files";

function cloneStoredRecord(record: StoredBrowserMediaRecord): StoredBrowserMediaRecord {
	return {
		...record,
		bytes: record.bytes.slice(0),
	};
}

function cloneBytes(bytes: Uint8Array): Uint8Array {
	return new Uint8Array(bytes);
}

function toStoredArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy.buffer as ArrayBuffer;
}

function toStoredRecord(record: BrowserMediaRecordInput & { updatedAt: number }): StoredBrowserMediaRecord {
	return {
		path: record.path,
		name: record.name,
		mimeType: record.mimeType,
		bytes: toStoredArrayBuffer(record.bytes),
		updatedAt: record.updatedAt,
	};
}

function createObjectUrl(record: BrowserMediaRecord): string | null {
	if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
		return null;
	}

	if (!record.objectUrl) {
		const blob = new Blob([toStoredArrayBuffer(record.bytes)], {
			type: record.mimeType || "application/octet-stream",
		});
		record.objectUrl = URL.createObjectURL(blob);
	}

	return record.objectUrl;
}

function revokeObjectUrl(url: string | undefined): void {
	if (!url || typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") {
		return;
	}

	URL.revokeObjectURL(url);
}

export function createMemoryBrowserMediaBackend(): BrowserMediaStorageBackend {
	const records = new Map<string, StoredBrowserMediaRecord>();

	return {
		async read(path: string) {
			const record = records.get(path);
			return record ? cloneStoredRecord(record) : null;
		},
		async write(record: StoredBrowserMediaRecord) {
			records.set(record.path, cloneStoredRecord(record));
		},
		async delete(path: string) {
			records.delete(path);
		},
	};
}

function createIndexedDbBrowserMediaBackend(): BrowserMediaStorageBackend {
	let dbPromise: Promise<IDBDatabase | null> | null = null;

	async function openDatabase(): Promise<IDBDatabase | null> {
		if (typeof indexedDB === "undefined") {
			return null;
		}

		if (!dbPromise) {
			dbPromise = new Promise((resolve) => {
				const request = indexedDB.open(BROWSER_MEDIA_DB_NAME, 1);

				request.onupgradeneeded = () => {
					const db = request.result;
					if (!db.objectStoreNames.contains(BROWSER_MEDIA_STORE_NAME)) {
						db.createObjectStore(BROWSER_MEDIA_STORE_NAME, { keyPath: "path" });
					}
				};

				request.onsuccess = () => {
					const db = request.result;
					db.onversionchange = () => {
						db.close();
					};
					resolve(db);
				};

				request.onerror = () => {
					dbPromise = null;
					resolve(null);
				};

				request.onblocked = () => {
					dbPromise = null;
					resolve(null);
				};
			});
		}

		return dbPromise;
	}

	async function readRecord(path: string): Promise<StoredBrowserMediaRecord | null> {
		const db = await openDatabase();
		if (!db) {
			return null;
		}

		return await new Promise((resolve) => {
			try {
				const transaction = db.transaction(BROWSER_MEDIA_STORE_NAME, "readonly");
				const store = transaction.objectStore(BROWSER_MEDIA_STORE_NAME);
				const request = store.get(path);

				request.onsuccess = () => {
					const record = request.result as StoredBrowserMediaRecord | undefined;
					resolve(record ? cloneStoredRecord(record) : null);
				};
				request.onerror = () => resolve(null);
			} catch {
				resolve(null);
			}
		});
	}

	async function writeRecord(record: StoredBrowserMediaRecord): Promise<void> {
		const db = await openDatabase();
		if (!db) {
			return;
		}

		await new Promise<void>((resolve) => {
			try {
				const transaction = db.transaction(BROWSER_MEDIA_STORE_NAME, "readwrite");
				transaction.objectStore(BROWSER_MEDIA_STORE_NAME).put(record);
				transaction.oncomplete = () => resolve();
				transaction.onerror = () => resolve();
				transaction.onabort = () => resolve();
			} catch {
				resolve();
			}
		});
	}

	async function deleteRecord(path: string): Promise<void> {
		const db = await openDatabase();
		if (!db) {
			return;
		}

		await new Promise<void>((resolve) => {
			try {
				const transaction = db.transaction(BROWSER_MEDIA_STORE_NAME, "readwrite");
				transaction.objectStore(BROWSER_MEDIA_STORE_NAME).delete(path);
				transaction.oncomplete = () => resolve();
				transaction.onerror = () => resolve();
				transaction.onabort = () => resolve();
			} catch {
				resolve();
			}
		});
	}

	return {
		read: readRecord,
		write: writeRecord,
		delete: deleteRecord,
	};
}

function createDefaultBrowserMediaBackend(): BrowserMediaStorageBackend {
	return typeof indexedDB === "undefined"
		? createMemoryBrowserMediaBackend()
		: createIndexedDbBrowserMediaBackend();
}

export function createMemoryBrowserMediaStore(): BrowserMediaStore {
	return createBrowserMediaStore({ backend: createMemoryBrowserMediaBackend() });
}

export function createBrowserMediaStore(options: BrowserMediaStoreOptions = {}): BrowserMediaStore {
	const backend = options.backend ?? createDefaultBrowserMediaBackend();
	const records = new Map<string, BrowserMediaRecord>();

	async function loadRecord(path: string): Promise<BrowserMediaRecord | null> {
		const cached = records.get(path);
		if (cached) {
			return cached;
		}

		const persisted = await backend.read(path);
		if (!persisted) {
			return null;
		}

		const record: BrowserMediaRecord = {
			path: persisted.path,
			name: persisted.name,
			mimeType: persisted.mimeType,
			bytes: new Uint8Array(persisted.bytes.slice(0)),
			updatedAt: persisted.updatedAt,
		};
		records.set(path, record);
		return record;
	}

	async function registerFile(input: BrowserMediaRecordInput): Promise<void> {
		const nextRecord: BrowserMediaRecord = {
			path: input.path,
			name: input.name,
			mimeType: input.mimeType,
			bytes: cloneBytes(input.bytes),
			updatedAt: Date.now(),
		};

		const existing = records.get(input.path);
		if (existing?.objectUrl) {
			revokeObjectUrl(existing.objectUrl);
		}

		records.set(input.path, nextRecord);

		try {
			await backend.write(toStoredRecord(nextRecord));
		} catch {
			// Best effort only. The in-memory cache still keeps the file usable for this session.
		}
	}

	async function hasFile(path: string): Promise<boolean> {
		return (await loadRecord(path)) !== null;
	}

	async function readBytes(path: string): Promise<Uint8Array | null> {
		const record = await loadRecord(path);
		return record ? cloneBytes(record.bytes) : null;
	}

	async function resolveUrl(path: string): Promise<string | null> {
		const record = await loadRecord(path);
		if (!record) {
			return null;
		}

		return createObjectUrl(record);
	}

	async function deleteFile(path: string): Promise<void> {
		const record = records.get(path);
		if (record?.objectUrl) {
			revokeObjectUrl(record.objectUrl);
		}

		records.delete(path);

		try {
			await backend.delete(path);
		} catch {
			// Best effort only.
		}
	}

	function revokeObjectUrls(): void {
		for (const record of records.values()) {
			revokeObjectUrl(record.objectUrl);
		}
		records.clear();
	}

	return {
		registerFile,
		hasFile,
		readBytes,
		resolveUrl,
		deleteFile,
		revokeObjectUrls,
	};
}

export const browserMediaStore = createBrowserMediaStore();
