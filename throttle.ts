/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const SEEN_STEP = 600_000;
const MAX_KEYS = 200_000;
const EVICT = MAX_KEYS / 10;

const spans = new Map<string, [earliest: number, latest: number]>();

function evictOldest() {
    let left = EVICT;
    for (const key of spans.keys()) {
        if (left-- <= 0) break;
        spans.delete(key);
    }
}

export function due(key: string, at: number) {
    const span = spans.get(key);
    if (!span) {
        if (spans.size >= MAX_KEYS) evictOldest();
        spans.set(key, [at, at]);
        return true;
    }
    if (at - span[1] > SEEN_STEP) {
        span[1] = at;
        return true;
    }
    if (span[0] - at > SEEN_STEP) {
        span[0] = at;
        return true;
    }
    return false;
}

export const forget = (key: string) => spans.delete(key);
export const forgetAll = () => spans.clear();
