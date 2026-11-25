/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";

import { PATTERNS } from "./patterns";

let ownStore: DataStore.UseStore | undefined;
const own = () => ownStore ??= DataStore.createStore(PATTERNS.store.name, PATTERNS.store.store);

export async function readMigrated<T>(key: string, legacyKey: string): Promise<T | undefined> {
    const current = await DataStore.get<T>(key, own());
    if (current !== undefined) return current;
    const legacy = await DataStore.get<T>(legacyKey);
    if (legacy === undefined) return undefined;
    await DataStore.set(key, legacy, own());
    await DataStore.del(legacyKey);
    return legacy;
}

export const write = (key: string, value: unknown) => DataStore.set(key, value, own());
export const remove = (key: string) => DataStore.del(key, own());
