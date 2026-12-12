// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { inject, Injectable, Injector } from '@angular/core';
import { Subject } from 'rxjs';
import type { Options } from '../models/options.model';
import type { SerializedForce } from '../models/force-serialization';
import { decodeRemoteLoadForceEntry, type RemoteLoadForceEntry } from '../models/remote-load-force-entry.model';
import { DialogsService } from './dialogs.service';
import { AppUpdateService } from './app-update.service';
import type { SerializedSearchFilter } from './unit-search-filters.model';
import { LoggerService } from './logger.service';
import type { SerializedOperation } from '../models/operation.model';
import type { SerializedOrganization } from '../models/organization.model';
import type { AiContentConsent, LinkedOAuthProvider } from '../models/account-auth.model';
import type { SavedCustomUnit } from '../models/custom-unit.model';
import { isUnitArtwork, type UnitArtwork } from '../models/unit-artwork.model';
import { asUnitUuid, type UnitUuid } from './unit-catalog/unit-catalog.types';
import { assertImageFreeUnitSource, extractNativeUnitArtwork } from '../models/entity/native-unit-artwork';
import { decodeUnitArtwork } from '../utils/unit-artwork.util';
import { nativeSourceHashCanary, type SourceHashCanary } from '../models/source-hash-canary';
import type { StoredCustomUnitSummary } from './unit-catalog/custom-unit-summary-cache';
import {
    decodeForceFromStorage,
    encodeForceForStorage,
    type StoredForceRecord,
} from '../models/runtime/force-storage-codec';

const DB_NAME = 'mekbay';
const DB_VERSION = 23;
const DB_STORE = 'store';
const EQUIPMENT_KEY = 'equipment';
const FACTIONS_KEY = 'factions';
const MEGAMEK_FACTIONS_KEY = 'megamekFactions';
const MEGAMEK_AVAILABILITY_KEY = 'megamekAvailability';
const MEGAMEK_RULESETS_KEY = 'megamekRulesets';
const ERAS_KEY = 'eras';
const SOURCEBOOKS_KEY = 'sourcebooks';
const CANVAS_STORE = 'canvasStore';
const OPERATIONS_STORE = 'operationsStore';
const FORCE_STORE = 'forceStore';
const TAGS_STORE = 'tagsStore';
const SAVED_SEARCHES_STORE = 'savedSearchesStore';
const PUBLIC_TAGS_STORE = 'publicTagsStore';
const ORGANIZATIONS_STORE = 'organizationsStore';
const UNIT_ARTWORK_STORE = 'unitArtworkStore';
const PROVIDED_IMAGES_STORE = 'providedImagesStore';
const CUSTOM_UNITS_STORE = 'customUnitsStore';
const SUBSCRIBED_CUSTOM_UNITS_STORE = 'subscribedCustomUnitsStore';
const CUSTOM_UNIT_SUMMARIES_STORE = 'customUnitSummariesStore';
const OPTIONS_KEY = 'options';
const USER_KEY = 'user';
const QUIRKS_KEY = 'quirks';
const SARNA_PAGE_TITLES_KEY = 'sarnaPageTitles';
const FORCE_NAME_WORDS_KEY = 'forceNameWords';
const PILOT_NAMES_KEY = 'pilotNames';

const CATALOG_GENERAL_STORE_KEYS = [
    EQUIPMENT_KEY,
    FACTIONS_KEY,
    MEGAMEK_FACTIONS_KEY,
    MEGAMEK_AVAILABILITY_KEY,
    MEGAMEK_RULESETS_KEY,
    ERAS_KEY,
    SOURCEBOOKS_KEY,
    QUIRKS_KEY,
    SARNA_PAGE_TITLES_KEY,
    FORCE_NAME_WORDS_KEY,
    PILOT_NAMES_KEY,
] as const;

class IndexedDbUpgradeBlockedError extends Error {
    constructor() {
        super('The local database upgrade is blocked by another MekBay tab. '
            + 'Close the other tab, then retry or reload this one.');
        this.name = 'IndexedDbUpgradeBlockedError';
    }
}

/** Tag data keyed by tag label -> unit keys array. */
export interface StoredTags {
    [tagName: string]: string[];
}

/** Chassis tags keyed by tag label -> chassis key array. */
export interface StoredChassisTags {
    [tagName: string]: string[];
}

/**
 * Minimal tag operation for incremental sync.
 * Uses short property names for wire efficiency.
 */
export interface TagOp {
    /** Key: unit UUID (for unit tags) or variant group key (for chassis tags). Empty for rename. */
    k: string;
    /** Tag name (original tag name for rename) */
    t: string;
    /** Category: 0=name, 1=chassis */
    c: 0 | 1;
    /** Action: 0=remove, 1=add, 2=rename */
    a: 0 | 1 | 2;
    /** Timestamp in milliseconds */
    ts: number;
    /** New tag name (only for rename action) */
    n?: string;
    /** Quantity (only for add, if > 1) */
    q?: number;
}

/**
 * Data attached to a unit/chassis within a tag.
 * Currently supports quantity, extensible for future properties.
 */
export interface UnitTagData {
    /** Quantity, only present if > 1 */
    q?: number;
}

/**
 * A single tag entry containing its display label and associated units/chassis.
 */
export interface TagEntry {
    /** Display name with original case (e.g., "My Favorites") */
    label: string;
    /** Map of unit UUIDs to their tag data (unit names before format 5) */
    units: Record<string, UnitTagData>;
    /** Map of chassis keys to their tag data */
    chassis: Record<string, UnitTagData>;
}

/**
 * Tag data format - uses lowercase tag IDs as keys.
 * This is the current storage format.
 */
export interface TagData {
    /** Map of lowercase tagId -> TagEntry */
    tags: Record<string, TagEntry>;
    /**
     * Format version: 4 uses variant group keys for chassis tags; 5 (tag
     * system V4) keys unit tags by unit UUID. Older documents are migrated
     * by TagsService.migrateTagKeys.
     */
    formatVersion: 3 | 4 | 5;
    /** Timestamp of last modification for sync purposes */
    timestamp: number;
}

/**
 * Public tag data from another user (subscribed or temporary)
 */
export interface PublicTagData {
    /** The publicId of the tag owner */
    publicId: string;
    /** Tag name */
    tagName: string;
    /** Unit keys with this tag: UUIDs, or unit names while the owner's tags are not migrated to V4 */
    unitKeys: string[];
    /** Chassis keys with this tag */
    chassisKeys: string[];
    /** Whether this is a permanent subscription */
    subscribed: boolean;
    /** Timestamp of last sync for incremental updates */
    timestamp?: number;
}

/** Persisted subscribed public tag; entries saved before V4 tags name their unit keys `unitNames`. */
type StoredPublicTagData = Omit<PublicTagData, 'unitKeys'> & {
    readonly unitKeys?: string[];
    readonly unitNames?: string[];
};

/**
 * Local tag sync state stored in IndexedDB.
 */
export interface TagSyncState {
    /** Pending operations not yet confirmed by server */
    pendingOps: TagOp[];
    /** Timestamp of last successful sync with server */
    lastSyncTs: number;
}

/**
 * Saved search operation for incremental sync.
 */
export interface SavedSearchOp {
    /** Saved search ID */
    id: string;
    /** Action: 0=delete, 1=add/update */
    a: 0 | 1;
    /** The filter data (only for add/update) */
    data?: SerializedSearchFilter;
    /** Timestamp in milliseconds */
    ts: number;
}

/**
 * All saved searches keyed by ID.
 */
export interface StoredSavedSearches {
    [id: string]: SerializedSearchFilter;
}

/**
 * Saved search sync state stored in IndexedDB.
 */
export interface SavedSearchSyncState {
    /** Pending operations not yet confirmed by server */
    pendingOps: SavedSearchOp[];
    /** Timestamp of last successful sync with server */
    lastSyncTs: number;
}

export interface UserData {
    uuid: string;
    publicId?: string;
    displayName?: string;
    hasOAuth?: boolean;
    oauthProviderCount?: number;
    oauthProviders?: LinkedOAuthProvider[];
    accountProtectionPromptDismissed?: boolean;
    aiContentConsent?: AiContentConsent;
    tabSubs?: string[];
    /** Tag subscriptions: "publicId:tagName" pairs */
    tagSubscriptions?: string[];
}

@Injectable({
    providedIn: 'root'
})
export class DbService {
    private dbPromise: Promise<IDBDatabase | null>;
    private logger = inject(LoggerService);
    private dialogsService = inject(DialogsService);
    private injector = inject(Injector);
    
    /** Whether blob storage is unavailable (iOS Safari Private Mode) */
    private blobStorageUnavailable = false;

    constructor() {
        this.dbPromise = this.initIndexedDbWithRecovery();
    }

    /**
     * Initialize IndexedDB with error recovery dialog.
     * Returns null if the user chooses to continue without storage.
     */
    private async initIndexedDbWithRecovery(): Promise<IDBDatabase | null> {
        try {
            return await this.initIndexedDb();
        } catch (error) {
            this.logger.error('IndexedDB initialization failed: ' + error);
            return await this.handleDbInitFailure(error);
        }
    }

    /**
     * Handle database initialization failure with user options.
     */
    private async handleDbInitFailure(error: unknown): Promise<IDBDatabase | null> {
        const blockedGuidance = error instanceof IndexedDbUpgradeBlockedError
            ? '<p><strong>Another MekBay tab is blocking the database upgrade.</strong> '
                + 'Close every other MekBay tab before retrying.</p>'
            : '<p>Failed to open the local database. This may be due to storage corruption or browser issues.</p>';
        const choice = await this.dialogsService.choose<'retry' | 'reset' | 'continue'>(
            'Database Error',
            '',
            [
                { label: 'RETRY', value: 'retry' },
                { label: 'RESET DATABASE', value: 'reset', class: 'danger' },
                { label: 'CONTINUE WITHOUT STORAGE', value: 'continue' }
            ],
            'continue',
            {
                panelClass: 'danger',
                messageHtml: `
                    ${blockedGuidance}
                    <p style="margin-top: 1em;"><strong>Your options:</strong></p>
                    <ul style="margin: 0.5em 0 1.5em 1.5em; padding: 0;">
                        <li><strong>RETRY</strong> – Try opening the database again</li>
                        <li><strong>RESET DATABASE</strong> – Delete and recreate the database (loses local-only data)</li>
                        <li><strong>CONTINUE WITHOUT STORAGE</strong> – Use the app without local storage (data won't persist)</li>
                    </ul>
                `
            }
        );

        if (choice === 'retry') {
            try {
                return await this.initIndexedDb();
            } catch (retryError) {
                this.logger.error('IndexedDB retry failed: ' + retryError);
                return await this.handleDbInitFailure(retryError);
            }
        }

        if (choice === 'reset') {
            try {
                await this.deleteDatabase();
                return await this.initIndexedDb();
            } catch (resetError) {
                this.logger.error('IndexedDB reset failed: ' + resetError);
                await this.dialogsService.showError(
                    'Failed to reset the database. Continuing without local storage.',
                    'Reset Failed'
                );
                return null;
            }
        }

        // choice === 'continue'
        return null;
    }

    /**
     * Delete the entire database for recovery purposes.
     */
    private deleteDatabase(): Promise<void> {
        return new Promise((resolve, reject) => {
            const request = indexedDB.deleteDatabase(DB_NAME);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
            request.onblocked = () => {
                this.logger.warn('Database deletion blocked - other tabs may be open');
                // Still resolve after a delay, deletion will complete when tabs close
                setTimeout(resolve, 1000);
            };
        });
    }

    private initIndexedDb(): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            let settled = false;
            const rejectOnce = (error: unknown): void => {
                if (settled) return;
                settled = true;
                reject(error);
            };

            request.onupgradeneeded = (event) => {
                const db = (event.target as IDBOpenDBRequest).result;
                const transaction = (event.target as IDBOpenDBRequest).transaction;
                this.createStoreIfMissing(db, transaction, DB_STORE);
                this.createStoreIfMissing(db, transaction, FORCE_STORE, 'timestamp');
                this.createStoreIfMissing(db, transaction, TAGS_STORE);
                this.createStoreIfMissing(db, transaction, SAVED_SEARCHES_STORE);
                this.createStoreIfMissing(db, transaction, CANVAS_STORE);
                this.createStoreIfMissing(db, transaction, PUBLIC_TAGS_STORE);
                this.createStoreIfMissing(db, transaction, OPERATIONS_STORE);
                this.createStoreIfMissing(db, transaction, ORGANIZATIONS_STORE);
                this.createStoreIfMissing(db, transaction, UNIT_ARTWORK_STORE);
                this.createStoreIfMissing(db, transaction, PROVIDED_IMAGES_STORE);
                this.createStoreIfMissing(db, transaction, CUSTOM_UNITS_STORE);
                this.createStoreIfMissing(db, transaction, SUBSCRIBED_CUSTOM_UNITS_STORE);
                this.createStoreIfMissing(db, transaction, CUSTOM_UNIT_SUMMARIES_STORE);
                if (transaction) {
                    const owned = transaction.objectStore(CUSTOM_UNITS_STORE);
                    // Keep existing user designs while separating disposable subscription copies.
                    const subscriptions = transaction.objectStore(SUBSCRIBED_CUSTOM_UNITS_STORE);
                    const cursor = owned.openCursor();
                    cursor.onsuccess = () => {
                        const entry = cursor.result;
                        if (!entry) return;
                        const record = entry.value as SavedCustomUnit;
                        if (!record || typeof record.uuid !== 'string') { entry.continue(); return; }
                        if (record.owned === false) {
                            if (record.subscribed) subscriptions.put(record, [record.accountUuid ?? '', record.uuid]);
                            entry.delete();
                        } else if (typeof entry.key === 'string') {
                            owned.put(record, [record.accountUuid ?? '', record.uuid]);
                            entry.delete();
                        }
                        entry.continue();
                    };
                }

                // Schema 14 removes the pre-generated units-fluff.json cache. Prose is
                // read from the native MTF/BLK only while Intel is open; art is resolved
                // independently through images.json.
                if (db.objectStoreNames.contains('unitFluffStore')) {
                    db.deleteObjectStore('unitFluffStore');
                }
                if (transaction && db.objectStoreNames.contains(DB_STORE)) {
                    const generalStore = transaction.objectStore(DB_STORE);
                    generalStore.delete('unitsFluff');
                    // Schema 15 removes the obsolete units.json snapshot.
                    // Provider-specific legacy caches use a different prefix and are preserved.
                    generalStore.delete('units');
                    if (event.oldVersion < 17) {
                        // Catalog caches are disposable application data. Do not
                        // migrate old-webapp payloads into the user-data database.
                        for (const key of CATALOG_GENERAL_STORE_KEYS) {
                            generalStore.delete(key);
                        }
                    }
                }
            };

            request.onsuccess = (event) => {
                const db = (event.target as IDBOpenDBRequest).result;
                if (settled) {
                    db.close();
                    return;
                }
                settled = true;
                db.onversionchange = () => {
                    this.logger.warn('IndexedDB schema changed in another tab; closing this stale connection.');
                    db.close();
                    // Only a newer MekBay (or a database reset) changes the schema, and this tab's code cannot
                    // reopen it. Run without local storage, as after "continue without storage", until reload.
                    this.dbPromise = Promise.resolve(null);
                    void this.requestReloadForNewerVersion();
                };
                resolve(db);
            };
            request.onerror = (event) => rejectOnce((event.target as IDBOpenDBRequest).error);
            // Reject the open before any recovery UI is awaited. The outer
            // recovery path owns exactly one actionable dialog.
            request.onblocked = () => rejectOnce(new IndexedDbUpgradeBlockedError());
        });
    }

    private async requestReloadForNewerVersion(): Promise<void> {
        const appUpdate = this.injector.get(AppUpdateService);
        appUpdate.updatePending.set(true);
        const choice = await this.dialogsService.choose<'reload' | 'later'>(
            'Reload required',
            'Another MekBay tab updated or reset this device\'s storage. This tab cannot save until it reloads.',
            [
                { label: 'RELOAD', value: 'reload' },
                { label: 'LATER', value: 'later' },
            ],
            'later',
        );
        if (choice === 'reload') await appUpdate.restartForUpdate();
    }

    private createStoreIfMissing(db: IDBDatabase, transaction: IDBTransaction | null, storeName: string, indexName?: string) {
        let store;
        if (!db.objectStoreNames.contains(storeName)) {
            store = db.createObjectStore(storeName);
        } else if (transaction) {
            store = transaction.objectStore(storeName);
        }
        if (store && indexName && !store.indexNames.contains(indexName)) {
            store.createIndex(indexName, indexName, { unique: false });
        }
    }

    public async waitForDbReady(): Promise<void> {
        await this.dbPromise;
    }

    /** Local artwork outlives account sessions. A null change means the entire store changed. */
    readonly unitArtworkChanges = new Subject<readonly UnitUuid[] | null>();

    async listProvidedImages(): Promise<ReadonlyMap<string, Blob>> {
        const db = await this.dbPromise;
        if (!db) return new Map();
        return new Promise((resolve, reject) => {
            const rows = new Map<string, Blob>();
            const tx = db.transaction(PROVIDED_IMAGES_STORE, 'readonly');
            const request = tx.objectStore(PROVIDED_IMAGES_STORE).openCursor();
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return;
                if (typeof cursor.key === 'string' && cursor.value instanceof Blob && cursor.value.size > 0) {
                    rows.set(cursor.key, cursor.value);
                }
                cursor.continue();
            };
            tx.oncomplete = () => resolve(rows);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Provided image read was aborted.'));
        });
    }

    async saveProvidedImage(url: string, blob: Blob): Promise<void> {
        const db = await this.dbPromise;
        if (!db) throw new Error('Local storage is unavailable; provided image was not saved.');
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(PROVIDED_IMAGES_STORE, 'readwrite');
            tx.objectStore(PROVIDED_IMAGES_STORE).put(blob, url);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Provided image save was aborted.'));
        });
    }

    async purgeProvidedImages(): Promise<void> {
        const db = await this.dbPromise;
        if (!db) throw new Error('Local storage is unavailable.');
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(PROVIDED_IMAGES_STORE, 'readwrite');
            tx.objectStore(PROVIDED_IMAGES_STORE).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Provided image purge was aborted.'));
        });
    }

    async listUnitArtwork(): Promise<ReadonlyMap<UnitUuid, UnitArtwork>> {
        const db = await this.dbPromise;
        if (!db) return new Map();
        return new Promise((resolve, reject) => {
            const rows = new Map<UnitUuid, UnitArtwork>();
            const tx = db.transaction(UNIT_ARTWORK_STORE, 'readonly');
            const request = tx.objectStore(UNIT_ARTWORK_STORE).openCursor();
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return;
                try { if (isUnitArtwork(cursor.value)) rows.set(asUnitUuid(String(cursor.key)), cursor.value); }
                catch { /* An invalid stored key is not a unit identity. */ }
                cursor.continue();
            };
            tx.oncomplete = () => resolve(rows);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Artwork read was aborted.'));
        });
    }

    async getUnitArtwork(uuid: UnitUuid): Promise<UnitArtwork | null> {
        const value = await this.getDataFromStore<unknown>(uuid, UNIT_ARTWORK_STORE);
        return isUnitArtwork(value) ? value : null;
    }

    private writeUnitArtwork(tx: IDBTransaction, uuid: UnitUuid, artwork: UnitArtwork | null, onlyIfAbsent = false): void {
        asUnitUuid(uuid);
        if (artwork && !isUnitArtwork(artwork)) throw new Error('Invalid or oversized unit artwork.');
        const store = tx.objectStore(UNIT_ARTWORK_STORE);
        const write = (): void => { if (artwork) store.put(artwork, uuid); else store.delete(uuid); };
        if (onlyIfAbsent) {
            const request = store.getKey(uuid);
            request.onsuccess = () => { if (request.result === undefined) write(); };
        } else write();
    }

    async saveUnitArtwork(uuid: UnitUuid, artwork: UnitArtwork | null, onlyIfAbsent = false): Promise<void> {
        const db = await this.dbPromise;
        if (!db) throw new Error('Local storage is unavailable; artwork was not saved.');
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(UNIT_ARTWORK_STORE, 'readwrite');
            this.writeUnitArtwork(tx, uuid, artwork, onlyIfAbsent);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Artwork save was aborted.'));
        });
        this.unitArtworkChanges.next([uuid]);
    }

    async purgeUnitArtwork(uuids?: readonly UnitUuid[]): Promise<void> {
        const db = await this.dbPromise;
        if (!db) throw new Error('Local storage is unavailable.');
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(UNIT_ARTWORK_STORE, 'readwrite');
            const store = tx.objectStore(UNIT_ARTWORK_STORE);
            if (uuids) uuids.forEach(uuid => store.delete(uuid)); else store.clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('Artwork purge was aborted.'));
        });
        this.unitArtworkChanges.next(uuids ? [...uuids] : null);
    }

    /** User designs are independent of disposable core catalog caches. */
    public async listCustomUnits(): Promise<unknown[]> {
        const db = await this.dbPromise;
        if (!db) return [];
        return new Promise((resolve, reject) => {
            const transaction = db.transaction([CUSTOM_UNITS_STORE, SUBSCRIBED_CUSTOM_UNITS_STORE], 'readonly');
            const owned = transaction.objectStore(CUSTOM_UNITS_STORE).getAll();
            const subscribed = transaction.objectStore(SUBSCRIBED_CUSTOM_UNITS_STORE).getAll();
            transaction.oncomplete = () => resolve([...owned.result, ...subscribed.result]);
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Custom unit read was aborted'));
        });
    }

    /** Read/modify/write together: another tab's pending edits must participate in the decision. */
    public async updateCustomUnits(changes: readonly {
        readonly uuid: string;
        readonly accountUuid: string;
        readonly artwork?: UnitArtwork | null;
        readonly update: (current: SavedCustomUnit | undefined) => SavedCustomUnit | undefined;
    }[]): Promise<readonly (SavedCustomUnit | undefined)[]> {
        if (!changes.length) return [];
        const db = await this.dbPromise;
        if (!db) throw new Error('Local storage is unavailable; the custom unit was not saved');
        return new Promise((resolve, reject) => {
            const stores = [CUSTOM_UNITS_STORE, SUBSCRIBED_CUSTOM_UNITS_STORE, CUSTOM_UNIT_SUMMARIES_STORE];
            if (changes.some(change => change.artwork !== undefined)) stores.push(UNIT_ARTWORK_STORE);
            const transaction = db.transaction(stores, 'readwrite');
            const owned = transaction.objectStore(CUSTOM_UNITS_STORE);
            const subscribed = transaction.objectStore(SUBSCRIBED_CUSTOM_UNITS_STORE);
            const results: (SavedCustomUnit | undefined)[] = [];
            const artworkChanges: UnitUuid[] = [];
            let failure: unknown;
            for (const [index, change] of changes.entries()) {
                const key = [change.accountUuid, change.uuid];
                const ownedRead = owned.get(key);
                const subscribedRead = subscribed.get(key);
                subscribedRead.onsuccess = () => {
                    try {
                        const current = ownedRead.result ?? subscribedRead.result;
                        const record = change.update(current);
                        results[index] = record;
                        if (record === current) return;
                        if (record) {
                            if (record.uuid !== change.uuid || (record.accountUuid ?? '') !== change.accountUuid) {
                                throw new Error('Custom unit identity cannot change during an update');
                            }
                            if (record.owned === false && (!record.subscribed || record.pending)) {
                                throw new Error('Only subscribed foreign designs can be saved locally.');
                            }
                            assertImageFreeUnitSource(record.source, record.format);
                            (record.owned === false ? subscribed : owned).put(record, key);
                            (record.owned === false ? owned : subscribed).delete(key);
                            if (change.artwork !== undefined) {
                                this.writeUnitArtwork(transaction, record.uuid, change.artwork);
                                artworkChanges.push(record.uuid);
                            }
                        } else {
                            owned.delete(key);
                            subscribed.delete(key);
                            transaction.objectStore(CUSTOM_UNIT_SUMMARIES_STORE).delete(key);
                        }
                    } catch (error) { failure = error; transaction.abort(); }
                };
            }
            transaction.oncomplete = () => {
                if (artworkChanges.length) this.unitArtworkChanges.next(artworkChanges);
                resolve(results);
            };
            // Failed requests bubble before onabort; retain an explicit callback failure.
            transaction.onerror = () => undefined;
            transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Custom unit save was aborted'));
        });
    }

    public async listCustomUnitSummaries(): Promise<unknown[]> {
        const db = await this.dbPromise;
        if (!db) return [];
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(CUSTOM_UNIT_SUMMARIES_STORE, 'readonly');
            const request = transaction.objectStore(CUSTOM_UNIT_SUMMARIES_STORE).getAll();
            transaction.oncomplete = () => resolve(request.result);
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Custom summary read was aborted'));
        });
    }

    /** One cache transaction per rebuild; cache failure never rolls back a saved native design. */
    public async saveCustomUnitSummaries(rows: readonly StoredCustomUnitSummary[]): Promise<void> {
        if (!rows.length) return;
        const db = await this.dbPromise;
        if (!db) throw new Error('Custom summary storage is unavailable');
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(CUSTOM_UNIT_SUMMARIES_STORE, 'readwrite');
            const store = transaction.objectStore(CUSTOM_UNIT_SUMMARIES_STORE);
            for (const row of rows) store.put(row, [row.accountUuid, row.uuid]);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Custom summary save was aborted'));
        });
    }

    private async getDataFromGeneralStore<T>(key: string): Promise<T | null> {
        const db = await this.dbPromise;
        if (!db) return null; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(DB_STORE, 'readonly');
            const store = transaction.objectStore(DB_STORE);
            const request = store.get(key);

            request.onsuccess = () => {
                resolve(request.result as T | null);
            };

            request.onerror = () => {
                this.logger.error(`Error getting ${key} from IndexedDB: ${request.error}`);
                reject(request.error);
            };
        });
    }

    private async saveDataFromGeneralStore<T>(data: T, key: string): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode - silently skip
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(DB_STORE, 'readwrite');
            const store = transaction.objectStore(DB_STORE);
            const request = store.put(data, key);

            request.onerror = () => {
                this.logger.error(`Error saving ${key} to IndexedDB: ${request.error}`);
            };
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error ?? request.error);
            transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error(`Saving ${key} was aborted.`));
        });
    }

    private async getDataFromStore<T>(key: string, storeName: string): Promise<T | null> {
        const db = await this.dbPromise;
        if (!db) return null; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(storeName, 'readonly');
            const store = transaction.objectStore(storeName);
            const request = store.get(key);

            request.onsuccess = () => {
                resolve(request.result as T | null);
            };

            request.onerror = () => {
                this.logger.error(`Error getting ${key} from IndexedDB ${storeName}: ${request.error}`);
                reject(request.error);
            };
        });
    }

    private async saveDataToStore<T>(data: T, key: string, storeName: string): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode - silently skip
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(storeName, 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.put(data, key);

            request.onsuccess = () => {
                resolve();
            };

            request.onerror = () => {
                const errorMsg = request.error?.message || String(request.error);
                // Detect iOS Safari Private Mode blob storage failure
                if (errorMsg.includes('Blob') || errorMsg.includes('File')) {
                    this.blobStorageUnavailable = true;
                    this.logger.warn('Blob storage unavailable - operating in degraded mode');
                    resolve();
                    return;
                }
                this.logger.error(`Error saving ${key} to IndexedDB ${storeName}: ${request.error}`);
                reject(request.error);
            };
        });
    }

    private async deleteDataFromStore(key: string, storeName: string): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode - silently skip
        return new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(storeName, 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.delete(key);

            request.onsuccess = () => {
                resolve();
            };

            request.onerror = () => {
                reject(request.error);
            };
        });
    }

    public async getOptions(): Promise<Options | null> {
        return await this.getDataFromGeneralStore<Options>(OPTIONS_KEY);
    }
    
    public async saveOptions(options: Options): Promise<void> {
        return await this.saveDataFromGeneralStore(options, OPTIONS_KEY);
    }

    public async getUserData(): Promise<UserData | null> {
        return await this.getDataFromGeneralStore<UserData>(USER_KEY);
    }

    public async saveUserData(userData: UserData): Promise<void> {
        return await this.saveDataFromGeneralStore(userData, USER_KEY);
    }

    /**
     * Get all tag data in a single read transaction.
     * Returns null if no tag data exists.
     */
    public async getAllTagData(): Promise<TagData | null> {
        const db = await this.dbPromise;
        if (!db) return null; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(TAGS_STORE, 'readonly');
            const store = transaction.objectStore(TAGS_STORE);

            const tagsRequest = store.get('tags');
            const timestampRequest = store.get('timestamp');
            const formatVersionRequest = store.get('formatVersion');

            transaction.oncomplete = () => {
                if (tagsRequest.result) {
                    resolve({
                        tags: tagsRequest.result,
                        timestamp: timestampRequest.result || 0,
                        formatVersion: formatVersionRequest.result || 3
                    } as TagData);
                } else {
                    resolve(null);
                }
            };
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /** Save tag data. */
    public async saveAllTagData(data: TagData): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(TAGS_STORE, 'readwrite');
            const store = transaction.objectStore(TAGS_STORE);

            // Save tag data
            store.put(data.tags, 'tags');
            store.put(data.timestamp, 'timestamp');
            store.put(data.formatVersion, 'formatVersion');

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Get tag sync state (pending operations and last sync timestamp).
     */
    public async getTagSyncState(): Promise<TagSyncState> {
        const db = await this.dbPromise;
        if (!db) return { pendingOps: [], lastSyncTs: 0 }; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(TAGS_STORE, 'readonly');
            const store = transaction.objectStore(TAGS_STORE);

            const pendingRequest = store.get('pendingOps');
            const lastSyncRequest = store.get('lastSyncTs');

            transaction.oncomplete = () => {
                resolve({
                    pendingOps: pendingRequest.result || [],
                    lastSyncTs: lastSyncRequest.result || 0
                });
            };
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Save tag sync state.
     */
    public async saveTagSyncState(state: TagSyncState): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(TAGS_STORE, 'readwrite');
            const store = transaction.objectStore(TAGS_STORE);

            store.put(state.pendingOps, 'pendingOps');
            store.put(state.lastSyncTs, 'lastSyncTs');

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Append operations to pending queue and update tag data atomically.
     */
    public async appendTagOps(ops: TagOp[], tagData: TagData): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(TAGS_STORE, 'readwrite');
            const store = transaction.objectStore(TAGS_STORE);

            // Get current pending ops
            const pendingRequest = store.get('pendingOps');

            pendingRequest.onsuccess = () => {
                const currentPending: TagOp[] = pendingRequest.result || [];
                const newPending = [...currentPending, ...ops];
                
                // Save tag data
                store.put(tagData.tags, 'tags');
                store.put(tagData.timestamp, 'timestamp');
                store.put(tagData.formatVersion, 'formatVersion');
                store.put(newPending, 'pendingOps');
            };

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Records a sync with the server at `syncTs` that settled the first
     * `settledCount` pending operations. Pending operations are only appended,
     * so ops queued while the request was in flight stay; they are returned.
     */
    public async clearPendingTagOps(syncTs: number, settledCount: number): Promise<TagOp[]> {
        const db = await this.dbPromise;
        if (!db) return []; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(TAGS_STORE, 'readwrite');
            const store = transaction.objectStore(TAGS_STORE);
            let remaining: TagOp[] = [];

            const pendingRequest = store.get('pendingOps');
            pendingRequest.onsuccess = () => {
                remaining = ((pendingRequest.result as TagOp[] | undefined) ?? []).slice(settledCount);
                store.put(remaining, 'pendingOps');
                store.put(syncTs, 'lastSyncTs');
            };

            transaction.oncomplete = () => resolve(remaining);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /** Forgets the last sync so the next one fetches the full state; pending operations stay. */
    public async resetTagSyncTimestamp(): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(TAGS_STORE, 'readwrite');
            transaction.objectStore(TAGS_STORE).put(0, 'lastSyncTs');
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /** Saves migrated tag data and rewrites the pending operations queued with it in one transaction. */
    public async saveMigratedTagData(tagData: TagData, migrateOps: (ops: TagOp[]) => TagOp[]): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(TAGS_STORE, 'readwrite');
            const store = transaction.objectStore(TAGS_STORE);

            const pendingRequest = store.get('pendingOps');
            pendingRequest.onsuccess = () => {
                store.put(tagData.tags, 'tags');
                store.put(tagData.timestamp, 'timestamp');
                store.put(tagData.formatVersion, 'formatVersion');
                store.put(migrateOps((pendingRequest.result as TagOp[] | undefined) ?? []), 'pendingOps');
            };

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    // ================== Saved Searches Methods ==================

    /**
     * Get all saved searches.
     */
    public async getSavedSearches(): Promise<StoredSavedSearches | null> {
        return await this.getDataFromStore<StoredSavedSearches>('main', SAVED_SEARCHES_STORE);
    }

    /**
     * Save all saved searches.
     */
    public async saveSavedSearches(searches: StoredSavedSearches): Promise<void> {
        return await this.saveDataToStore(searches, 'main', SAVED_SEARCHES_STORE);
    }

    /**
     * Get saved search sync state.
     */
    public async getSavedSearchSyncState(): Promise<SavedSearchSyncState> {
        const db = await this.dbPromise;
        if (!db) return { pendingOps: [], lastSyncTs: 0 }; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(SAVED_SEARCHES_STORE, 'readonly');
            const store = transaction.objectStore(SAVED_SEARCHES_STORE);

            const pendingRequest = store.get('pendingOps');
            const lastSyncRequest = store.get('lastSyncTs');

            transaction.oncomplete = () => {
                resolve({
                    pendingOps: pendingRequest.result || [],
                    lastSyncTs: lastSyncRequest.result || 0
                });
            };
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Append saved search operations to pending queue.
     */
    public async appendSavedSearchOps(ops: SavedSearchOp[], searches: StoredSavedSearches): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(SAVED_SEARCHES_STORE, 'readwrite');
            const store = transaction.objectStore(SAVED_SEARCHES_STORE);

            const pendingRequest = store.get('pendingOps');

            pendingRequest.onsuccess = () => {
                const currentPending: SavedSearchOp[] = pendingRequest.result || [];
                const newPending = [...currentPending, ...ops];
                
                store.put(searches, 'main');
                store.put(newPending, 'pendingOps');
            };

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Clear pending saved search operations after successful sync.
     */
    public async clearPendingSavedSearchOps(syncTs: number): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(SAVED_SEARCHES_STORE, 'readwrite');
            const store = transaction.objectStore(SAVED_SEARCHES_STORE);

            store.put([], 'pendingOps');
            store.put(syncTs, 'lastSyncTs');

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Get all saved search data (searches and sync state) in a single transaction.
     */
    public async getAllSavedSearchData(): Promise<{ searches: StoredSavedSearches; pendingOps: SavedSearchOp[]; lastSyncTs: number }> {
        const db = await this.dbPromise;
        if (!db) return { searches: {}, pendingOps: [], lastSyncTs: 0 }; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(SAVED_SEARCHES_STORE, 'readonly');
            const store = transaction.objectStore(SAVED_SEARCHES_STORE);

            const mainRequest = store.get('main');
            const pendingRequest = store.get('pendingOps');
            const lastSyncRequest = store.get('lastSyncTs');

            transaction.oncomplete = () => {
                resolve({
                    searches: mainRequest.result || {},
                    pendingOps: pendingRequest.result || [],
                    lastSyncTs: lastSyncRequest.result || 0
                });
            };
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Save all saved search data in a single transaction.
     */
    public async saveAllSavedSearchData(searches: StoredSavedSearches, syncTs: number): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(SAVED_SEARCHES_STORE, 'readwrite');
            const store = transaction.objectStore(SAVED_SEARCHES_STORE);

            store.put(searches, 'main');
            store.put([], 'pendingOps');
            store.put(syncTs, 'lastSyncTs');

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    // ================== Public Tags (Subscribed) ==================

    /**
     * Get all subscribed public tags from IndexedDB.
     * Returns a map of subKey -> PublicTagData
     */
    public async getSubscribedPublicTags(): Promise<Map<string, PublicTagData>> {
        const db = await this.dbPromise;
        if (!db) return new Map(); // Degraded mode
        
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(PUBLIC_TAGS_STORE, 'readonly');
            const store = transaction.objectStore(PUBLIC_TAGS_STORE);
            const request = store.get('subscribed');

            request.onsuccess = () => {
                const data = request.result as Record<string, StoredPublicTagData> | undefined;
                resolve(new Map(Object.entries(data ?? {}).map(([key, { unitNames, ...stored }]) =>
                    [key, { ...stored, unitKeys: stored.unitKeys ?? unitNames ?? [] }])));
            };
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Save all subscribed public tags to IndexedDB.
     */
    public async saveSubscribedPublicTags(tags: Map<string, PublicTagData>): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode

        return new Promise((resolve, reject) => {
            const transaction = db.transaction(PUBLIC_TAGS_STORE, 'readwrite');
            const store = transaction.objectStore(PUBLIC_TAGS_STORE);
            
            // Convert Map to plain object for storage
            const data: Record<string, PublicTagData> = {};
            for (const [key, value] of tags) {
                data[key] = value;
            }
            
            store.put(data, 'subscribed');

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /**
     * Clear all subscribed public tags from IndexedDB.
     */
    public async clearSubscribedPublicTags(): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode

        return new Promise((resolve, reject) => {
            const transaction = db.transaction(PUBLIC_TAGS_STORE, 'readwrite');
            const store = transaction.objectStore(PUBLIC_TAGS_STORE);
            store.delete('subscribed');

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /** The stored force; `onUnreadableUnitState` loads unreadable units pristine (`decodeForceFromStorage`). */
    public async getForce(
        instanceId: string,
        onUnreadableUnitState?: (unitId: string) => void,
    ): Promise<SerializedForce | null> {
        const stored = await this.readForceRecord(instanceId);
        return stored === undefined ? null : decodeForceFromStorage(stored, onUnreadableUnitState);
    }

    public async getForcePreview(instanceId: string): Promise<RemoteLoadForceEntry | null> {
        const stored = await this.readForceRecord(instanceId);
        return stored === undefined ? null : decodeRemoteLoadForceEntry(stored);
    }

    private async readForceRecord(instanceId: string): Promise<StoredForceRecord | undefined> {
        const db = await this.dbPromise;
        if (!db) return undefined;
        return new Promise<StoredForceRecord | undefined>((resolve, reject) => {
            const transaction = db.transaction(FORCE_STORE, 'readonly');
            const request = transaction.objectStore(FORCE_STORE).get(instanceId);
            transaction.oncomplete = () => {
                resolve(request.result as StoredForceRecord | undefined);
            };
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Force read was aborted'));
        });
    }

    public async countForces(): Promise<number> {
        const db = await this.dbPromise;
        if (!db) return 0;

        return new Promise<number>((resolve, reject) => {
            const transaction = db.transaction(FORCE_STORE, 'readonly');
            const request = transaction.objectStore(FORCE_STORE).count();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
            transaction.onerror = () => reject(transaction.error);
        });
    }

    public async getExistingForceIds(instanceIds: readonly string[]): Promise<ReadonlySet<string>> {
        const existingIds = new Set<string>();
        if (instanceIds.length === 0) return existingIds;
        const db = await this.dbPromise;
        if (!db) return existingIds;

        return new Promise((resolve, reject) => {
            const transaction = db.transaction(FORCE_STORE, 'readonly');
            const store = transaction.objectStore(FORCE_STORE);
            for (const instanceId of instanceIds) {
                const request = store.getKey(instanceId);
                request.onsuccess = () => {
                    if (request.result !== undefined) existingIds.add(instanceId);
                };
            }
            transaction.oncomplete = () => resolve(existingIds);
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Force presence query was aborted'));
        });
    }

    public async saveForce(force: SerializedForce): Promise<void> {
        if (!force.instanceId) {
            throw new Error('Force instance ID is required for saving.');
        }
        // Without storage (a stale tab, or chosen) the save is skipped before any artwork is prepared.
        if (!await this.dbPromise) return;
        // Live owners save V2. Background downloads may cache an intact V1
        // source until an explicit load can warn about best-effort conversion.
        if (force.version === 2 && force.cbt) {
            const cleaned = new Map<string, Promise<{ source: string; sourceHashCanary: SourceHashCanary }>>();
            const units = await Promise.all(force.cbt.units.map(async entry => {
                const pin = entry.unit.customSource;
                if (!pin) return entry;
                const extracted = extractNativeUnitArtwork(pin.source, pin.format);
                if (extracted.source === pin.source) return entry;
                const key = JSON.stringify([entry.unit.entity, pin]);
                let preparation = cleaned.get(key);
                if (!preparation) {
                    preparation = (async () => {
                        const { artwork, warnings } = await decodeUnitArtwork(extracted.images);
                        warnings.forEach(warning => this.logger.warn(warning));
                        if (artwork) await this.saveUnitArtwork(entry.unit.entity, artwork, true);
                        return { source: extracted.source, sourceHashCanary: await nativeSourceHashCanary(extracted.source, pin.format) };
                    })();
                    cleaned.set(key, preparation);
                }
                const clean = await preparation;
                return { ...entry, unit: { ...entry.unit, sourceHashCanary: clean.sourceHashCanary,
                    customSource: { ...pin, source: clean.source } } };
            }));
            force = { ...force, cbt: { ...force.cbt, units } };
        }
        const stored = encodeForceForStorage(force);
        const db = await this.dbPromise;
        if (!db) return;
        return new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(FORCE_STORE, 'readwrite');
            transaction.objectStore(FORCE_STORE).put(stored, force.instanceId);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Force save was aborted'));
        });
    }

    public async updateForceTags(instanceId: string, tags: readonly string[]): Promise<SerializedForce | null> {
        const db = await this.dbPromise;
        if (!db) return null;

        return new Promise<SerializedForce | null>((resolve, reject) => {
            const transaction = db.transaction(FORCE_STORE, 'readwrite');
            const store = transaction.objectStore(FORCE_STORE);
            const request = store.get(instanceId);
            let updatedForce: SerializedForce | null = null;

            request.onsuccess = () => {
                const stored = request.result as StoredForceRecord | undefined;
                // Loaded force ownership must reseal V2 records.
                if (!stored || stored['cbt'] !== undefined) return;
                try {
                    const force = decodeForceFromStorage(stored);
                    updatedForce = { ...force };
                    if (tags.length > 0) {
                        updatedForce.tags = [...tags];
                    } else {
                        delete updatedForce.tags;
                    }
                    updatedForce.timestamp = new Date().toISOString();
                    store.put(encodeForceForStorage(updatedForce), instanceId);
                } catch (error) {
                    reject(error);
                    transaction.abort();
                }
            };

            transaction.oncomplete = () => {
                resolve(updatedForce);
            };

            transaction.onerror = () => {
                reject(transaction.error);
            };
            transaction.onabort = () => reject(transaction.error ?? new Error('Force tag update was aborted'));
        });
    }
    
    /**
     * Retrieves all forces from IndexedDB, sorted by timestamp descending.
     */
    public async listForces(): Promise<RemoteLoadForceEntry[]> {
        const db = await this.dbPromise;
        if (!db) return []; // Degraded mode
        return new Promise<RemoteLoadForceEntry[]>((resolve, reject) => {
            const transaction = db.transaction(FORCE_STORE, 'readonly');
            const store = transaction.objectStore(FORCE_STORE);
            // Use index if available, otherwise iterate and sort manually
            const forces: RemoteLoadForceEntry[] = [];
            let request: IDBRequest;
            if (store.indexNames.contains('timestamp')) {
                const index = store.index('timestamp');
                // Open cursor descending
                request = index.openCursor(null, 'prev');
            } else {
                request = store.openCursor();
            }
            request.onsuccess = () => {
                const cursor = request.result;
                if (cursor) {
                    // Drop gameplay state as each cursor row arrives. Listing
                    // never decodes unit state or promotes a legacy record.
                    try {
                        forces.push(decodeRemoteLoadForceEntry(cursor.value));
                    } catch (error) {
                        this.logger.warn(`Skipping unreadable saved force: ${error instanceof Error ? error.message : String(error)}`);
                    }
                    cursor.continue();
                } else {
                    // V1 records use ISO strings while current records use epoch
                    // numbers. IndexedDB orders those as different key types, so
                    // normalize before comparing.
                    forces.sort((left, right) => forceTimestamp(right) - forceTimestamp(left));
                    resolve(forces);
                }
            };
            request.onerror = () => {
                reject(request.error);
            };
        });
    }

    private async deleteForceCanvasData(unitIds: readonly string[]): Promise<void> {
        await Promise.all(unitIds.map(unitId => this.deleteCanvasData(unitId)));
    }

    public async deleteCanvasData(unitId: string): Promise<void> {
        await this.deleteDataFromStore(unitId, CANVAS_STORE);
    }

    public async deleteForce(instanceId: string, unitIds: readonly string[] = []): Promise<void> {
        await this.deleteForceCanvasData(unitIds);
        const db = await this.dbPromise;
        if (!db) return;
        await new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(FORCE_STORE, 'readwrite');
            transaction.objectStore(FORCE_STORE).delete(instanceId);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Force deletion was aborted'));
        });
    }

    /* ----------------------------------------------------------
     * Operations (multi-force compositions)
     */

    public async saveOperation(op: SerializedOperation): Promise<void> {
        return await this.saveDataToStore(op, op.operationId, OPERATIONS_STORE);
    }

    public async getOperation(operationId: string): Promise<SerializedOperation | null> {
        return await this.getDataFromStore<SerializedOperation>(operationId, OPERATIONS_STORE);
    }

    public async deleteOperation(operationId: string): Promise<void> {
        return await this.deleteDataFromStore(operationId, OPERATIONS_STORE);
    }

    public async listOperations(): Promise<SerializedOperation[]> {
        const db = await this.dbPromise;
        if (!db) return []; // Degraded mode
        return new Promise<SerializedOperation[]>((resolve, reject) => {
            const transaction = db.transaction(OPERATIONS_STORE, 'readonly');
            const store = transaction.objectStore(OPERATIONS_STORE);
            const request = store.openCursor();
            const ops: SerializedOperation[] = [];
            request.onsuccess = () => {
                const cursor = request.result;
                if (cursor) {
                    ops.push(cursor.value);
                    cursor.continue();
                } else {
                    ops.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
                    resolve(ops);
                }
            };
            request.onerror = () => reject(request.error);
        });
    }

    /* ----------------------------------------------------------
     * Organizations (force org-chart layouts)
     */

    public async saveOrganization(org: SerializedOrganization): Promise<void> {
        return await this.saveDataToStore(org, org.organizationId, ORGANIZATIONS_STORE);
    }

    public async getOrganization(organizationId: string): Promise<SerializedOrganization | null> {
        return await this.getDataFromStore<SerializedOrganization>(organizationId, ORGANIZATIONS_STORE);
    }

    public async deleteOrganization(organizationId: string): Promise<void> {
        return await this.deleteDataFromStore(organizationId, ORGANIZATIONS_STORE);
    }

    public async listOrganizations(): Promise<SerializedOrganization[]> {
        const db = await this.dbPromise;
        if (!db) return [];
        return new Promise<SerializedOrganization[]>((resolve, reject) => {
            const transaction = db.transaction(ORGANIZATIONS_STORE, 'readonly');
            const store = transaction.objectStore(ORGANIZATIONS_STORE);
            const request = store.openCursor();
            const orgs: SerializedOrganization[] = [];
            request.onsuccess = () => {
                const cursor = request.result;
                if (cursor) {
                    orgs.push(cursor.value);
                    cursor.continue();
                } else {
                    orgs.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
                    resolve(orgs);
                }
            };
            request.onerror = () => reject(request.error);
        });
    }

    public async getCanvasData(unitId: string): Promise<Blob | null> {
        const storedData = await this.getDataFromStore<Blob>(unitId, CANVAS_STORE);
        if (!storedData) {
            return null;
        }
        return storedData;
    }

    public async saveCanvasData(unitId: string, img: Blob): Promise<void> {
        // Skip saving if blob storage is unavailable
        if (this.blobStorageUnavailable) return;
        try {
            await this.saveDataToStore(img, unitId, CANVAS_STORE);
        } catch {
            // Silently ignore
        }
    }

    private async clearStore(storeName: string): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode
        return new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(storeName, 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.clear();

            request.onsuccess = () => {
                resolve();
            };

            request.onerror = () => {
                reject(request.error);
            };
        });
    }

    public async clearCanvasStore(): Promise<void> {
        await this.clearStore(CANVAS_STORE);
    }

    public async clearCatalogCaches(): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return; // Degraded mode

        return new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(DB_STORE, 'readwrite');
            const store = transaction.objectStore(DB_STORE);

            for (const key of CATALOG_GENERAL_STORE_KEYS) {
                store.delete(key);
            }

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
    }

    /** Logout clears identity and preferences; forces, tags, searches and custom units are removed only on request. */
    public async clearLocalSession(deletePersonalData = false): Promise<void> {
        const db = await this.dbPromise;
        if (!db) return;
        return new Promise<void>((resolve, reject) => {
            const personalStores = deletePersonalData ? [
                FORCE_STORE, TAGS_STORE, SAVED_SEARCHES_STORE, CUSTOM_UNITS_STORE,
                SUBSCRIBED_CUSTOM_UNITS_STORE, CUSTOM_UNIT_SUMMARIES_STORE,
            ] : [];
            const transaction = db.transaction([DB_STORE, ...personalStores], 'readwrite');
            const store = transaction.objectStore(DB_STORE);
            store.delete(USER_KEY);
            store.delete(OPTIONS_KEY);
            for (const name of personalStores) transaction.objectStore(name).clear();
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Logout was aborted.'));
        });
    }

    private async getStoreSize(storeName: string): Promise<number> {
        const db = await this.dbPromise;
        if (!db) return 0; // Degraded mode
        return new Promise<number>((resolve, reject) => {
            const transaction = db.transaction(storeName, 'readonly');
            const store = transaction.objectStore(storeName);
            const request = store.openCursor();
            let totalSize = 0;
            request.onsuccess = () => {
                const cursor = request.result;
                if (cursor) {
                    const value = cursor.value;
                    if (value && typeof value === 'object') {
                        if ('size' in value && typeof value.size === 'number') {
                            totalSize += value.size;
                        }
                    }
                    cursor.continue();
                } else {
                    resolve(totalSize);
                }
            };

            request.onerror = () => {
                reject(request.error);
            };
        });
    }

    public async getCanvasStoreSize(): Promise<number> {
        return await this.getStoreSize(CANVAS_STORE);
    }

}

function forceTimestamp(value: unknown): number {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return 0;
    const timestamp = (value as Record<string, unknown>)['timestamp'];
    if (typeof timestamp === 'number' && Number.isFinite(timestamp)) return timestamp;
    if (typeof timestamp !== 'string') return 0;
    const parsed = Date.parse(timestamp);
    return Number.isFinite(parsed) ? parsed : 0;
}
