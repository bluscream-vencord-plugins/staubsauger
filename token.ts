/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PATTERNS } from "./patterns";
import { readMigrated, remove, write } from "./storage";

const { token: KEY, legacyToken: LEGACY_KEY } = PATTERNS.store;

let token = "";

export const getToken = () => token;

export async function loadToken() {
    const stored = await readMigrated<unknown>(KEY, LEGACY_KEY);
    token = typeof stored === "string" ? stored : "";
}

export async function saveToken(value: string) {
    token = value.trim();
    if (token) await write(KEY, token);
    else await remove(KEY);
}
