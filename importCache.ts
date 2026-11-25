/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { sleep } from "@utils/misc";

import { currentLookup } from "./collect";
import { isLegacyHash, isLegacyPerson, LegacyHash, LegacyPerson, personEvents } from "./legacy";
import { PATTERNS } from "./patterns";
import { canSend, describe, getObserver, send, setNote } from "./queue";
import { settings } from "./settings";
import type { Observer, PostResult, SeenbookEvent } from "./types";

const BATCH = 1000;
const MIN_BATCH = 50;
const PAUSE = 150;
const TRIES = 4;
const RETRY_DELAY = 2000;

let run = 0;
let running = false;

export function cancelImport() {
    run++;
}

const transient = (result: PostResult) => !result.ok && (result.network === true || result.status === 429 || result.status >= 500);

async function sendWithRetry(id: number, observer: Observer, events: SeenbookEvent[]): Promise<PostResult | undefined> {
    let result = await send(observer, events);
    for (let attempt = 1; attempt < TRIES && transient(result); attempt++) {
        if (id !== run) return undefined;
        await sleep(!result.ok && result.retryAfter ? result.retryAfter : RETRY_DELAY * 2 ** attempt);
        if (id !== run) return undefined;
        result = await send(observer, events);
    }
    if (!result.ok && result.status === 413 && events.length > MIN_BATCH) {
        const half = events.length >> 1;
        const first = await sendWithRetry(id, observer, events.slice(0, half));
        if (!first?.ok) return first;
        const second = await sendWithRetry(id, observer, events.slice(half));
        if (!second?.ok) return second;
        return { ok: true, status: second.status, accepted: first.accepted + second.accepted, duplicates: first.duplicates + second.duplicates, rejected: [...first.rejected, ...second.rejected] };
    }
    return result;
}

async function readCache() {
    const { name, store, hashPrefix } = PATTERNS.peopleSearchStore;
    const hashes = new Map<string, LegacyHash>();
    const people: LegacyPerson[] = [];
    for (const [key, value] of await DataStore.entries<string, unknown>(DataStore.createStore(name, store))) {
        if (isLegacyHash(value) && key.startsWith(hashPrefix)) hashes.set(key.slice(hashPrefix.length), value);
        else if (isLegacyPerson(value)) people.push(value);
    }
    return { hashes, people };
}

async function upload(id: number, observer: Observer) {
    setNote("Reading the PeopleSearch cache.");
    const { hashes, people } = await readCache();
    const now = Date.now();
    const lookup = currentLookup();
    const { profiles } = settings.store;
    const total = { accepted: 0, duplicates: 0, rejected: 0 };
    const pending: SeenbookEvent[] = [];

    for (let i = 0; i < people.length; i++) {
        if (id !== run) return setNote("The upload was stopped.");
        const events = personEvents(people[i], hashes, now, lookup);
        pending.push(...profiles ? events : events.filter(event => event.type !== "profile"));
        const last = i === people.length - 1;
        if (pending.length < BATCH && !last) continue;
        while (pending.length >= BATCH || (last && pending.length)) {
            if (id !== run) return setNote("The upload was stopped.");
            const result = await sendWithRetry(id, observer, pending.splice(0, BATCH));
            if (!result || id !== run) return setNote("The upload was stopped.");
            if (!result.ok) return setNote(`The upload stopped after ${i} of ${people.length} people. ${describe(result)} Pressing the button again is safe and picks up what is missing.`);
            total.accepted += result.accepted;
            total.duplicates += result.duplicates;
            total.rejected += result.rejected.length;
            await sleep(PAUSE);
        }
        setNote(`Uploaded ${i + 1} of ${people.length} people from the PeopleSearch cache.`);
    }
    setNote(`Uploaded ${people.length} people from the PeopleSearch cache. The server took ${total.accepted} new events, already knew ${total.duplicates} and rejected ${total.rejected}.`);
}

export async function uploadPeopleSearchCache() {
    if (running) return setNote("An upload is already running. Stop it first to start over.");
    if (!settings.store.collect) return setNote("Collecting is turned off, so nothing is uploaded.");
    if (!canSend()) return setNote("Set the server address and the token first.");
    const observer = getObserver();
    if (!observer) return setNote("Discord is not connected yet.");
    running = true;
    try {
        await upload(++run, observer);
    } finally {
        running = false;
    }
}

export function stopUpload() {
    if (!running) return setNote("No upload is running.");
    cancelImport();
    setNote("Stopping the upload.");
}
