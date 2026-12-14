/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { PluginNative } from "@utils/types";
import { lodash, zustandCreate } from "@webpack/common";

import { PATTERNS } from "./patterns";
import { readMigrated, write } from "./storage";
import type { Observer, PostResult, SeenbookEvent } from "./types";

export const logger = new Logger("Staubsauger");

export const Native = VencordNative.pluginHelpers.Staubsauger as PluginNative<typeof import("./native")>;

const MAX_QUEUE = 20_000;
const EVICT_CHUNK = 2000;
const FLUSH_AT = 500;
const MAX_BATCH = 1000;
const MIN_BATCH = 50;
const BASE_BACKOFF = 5000;
const MAX_BACKOFF = 2 ** 31 - 1;
const PERSIST_INTERVAL = 30_000;

export interface Config {
    serverUrl: string;
    token: string;
    collect: boolean;
    commands: boolean;
    flushSeconds: number;
}

interface Segment {
    observer: Observer;
    events: SeenbookEvent[];
}

export interface Stats {
    queued: number;
    sent: number;
    duplicates: number;
    rejected: number;
    dropped: number;
    status: string;
    note: string;
}

interface StatsStore {
    <T>(selector: (state: Stats) => T): T;
    setState(patch: Partial<Stats>): void;
}

const stats: Stats = { queued: 0, sent: 0, duplicates: 0, rejected: 0, dropped: 0, status: "Nothing was sent yet.", note: "" };
export const useStats: StatsStore = proxyLazy(() => zustandCreate(() => ({ ...stats })));
const publish = proxyLazy(() => lodash.throttle(() => useStats.setState({ ...stats }), 500));

const segments: Segment[] = [];
let config: Config = { serverUrl: "", token: "", collect: false, commands: false, flushSeconds: 10 };
let observer: Observer | undefined;
let inFlight: Segment | undefined;
let batchSize = MAX_BATCH;
let failures = 0;
let nextAttempt = 0;
let flushing = false;
let running = false;
let dirty = false;
let loaded = false;
let storedCount = 0;
let flushTimer: ReturnType<typeof setInterval> | undefined;
let persistTimer: ReturnType<typeof setInterval> | undefined;

export const getObserver = () => observer;
export const selfId = () => observer?.accountId;

export function setObserver(next: Observer) {
    observer = next;
}

export function setNote(note: string) {
    stats.note = note;
    publish();
}

export const describe = (result: PostResult) => result.ok
    ? `The server took ${result.accepted} new events, already knew ${result.duplicates} and rejected ${result.rejected.length}.`
    : result.status ? `${result.error} (HTTP ${result.status})` : result.error;

export const canSend = () => config.serverUrl !== "" && config.token !== "";

export async function send(sender: Observer, events: SeenbookEvent[]): Promise<PostResult> {
    try {
        return await Native.postEvents(config.serverUrl, config.token, JSON.stringify({ v: 1, observer: sender, events }));
    } catch (e) {
        logger.error("The request could not be handed to the main process.", e);
        return { ok: false, status: 0, error: "The request could not be started." };
    }
}

function drop(count: number, why: string) {
    stats.dropped += count;
    logger.warn(`Dropped ${count} events. ${why}`);
}

function evict() {
    let excess = stats.queued - MAX_QUEUE + EVICT_CHUNK;
    const before = stats.queued;
    while (excess > 0 && segments.length) {
        const head = segments[0];
        const removed = head.events.splice(0, excess).length;
        if (!head.events.length) segments.shift();
        excess -= removed;
        stats.queued -= removed;
    }
    drop(before - stats.queued, "The queue was full, so the oldest ones had to go.");
}

function requeue({ observer: sender, events }: Segment) {
    const head = segments.at(0);
    if (head?.observer.accountId === sender.accountId) head.events.unshift(...events);
    else segments.unshift({ observer: sender, events });
    stats.queued += events.length;
    if (stats.queued > MAX_QUEUE) evict();
}

async function sendNext() {
    const head = segments[0];
    const batch: Segment = { observer: head.observer, events: head.events.splice(0, batchSize) };
    if (!head.events.length) segments.shift();
    stats.queued -= batch.events.length;
    inFlight = batch;
    const result = await send(batch.observer, batch.events);
    inFlight = undefined;
    dirty = true;

    if (result.ok) {
        failures = 0;
        batchSize = Math.min(MAX_BATCH, batchSize * 2);
        stats.sent += result.accepted;
        stats.duplicates += result.duplicates;
        stats.rejected += result.rejected.length;
        stats.status = `${new Date().toLocaleTimeString()}: ${describe(result)}`;
        if (result.rejected.length) logger.warn(`The server rejected ${result.rejected.length} events. The first reason was: ${result.rejected[0].error}`);
        return true;
    }

    const tooLarge = result.status === 413;
    if ((result.status === 400 && result.fromServer) || (tooLarge && batch.events.length <= MIN_BATCH)) {
        drop(batch.events.length, `The server refused the batch: ${describe(result)}`);
    } else {
        requeue(batch);
        if (tooLarge) {
            batchSize = Math.max(MIN_BATCH, batch.events.length >> 1);
            return true;
        }
    }
    const delay = Math.max(Math.min(MAX_BACKOFF, BASE_BACKOFF * 2 ** failures++), result.retryAfter ?? 0);
    nextAttempt = Date.now() + delay;
    stats.status = `${new Date().toLocaleTimeString()}: ${describe(result)} Trying again in ${Math.round(delay / 1000)} seconds.`;
    return false;
}

const stuck = () => !config.collect || !canSend() || Date.now() < nextAttempt;

export async function flush(manual = false) {
    if (flushing || !running || !canSend() || !segments.length) return;
    if (!manual && stuck()) return;
    flushing = true;
    try {
        let more = true;
        while (more && running && segments.length) more = await sendNext();
    } finally {
        flushing = false;
        publish();
        if (!running || stuck() || storedCount) await persist();
    }
}

export const flushSoon = () => void flush().catch(e => logger.error("Sending the queue failed.", e));

export function enqueue(event: SeenbookEvent) {
    if (!observer) return;
    const tail = segments.at(-1);
    if (tail?.observer.accountId === observer.accountId) tail.events.push(event);
    else segments.push({ observer, events: [event] });
    dirty = true;
    if (++stats.queued > MAX_QUEUE) evict();
    if (stats.queued >= FLUSH_AT && !flushing && Date.now() >= nextAttempt) flushSoon();
    publish();
}

const isSegment = (value: unknown): value is Segment =>
    typeof value === "object" && value !== null && "observer" in value && "events" in value && Array.isArray(value.events)
    && typeof value.observer === "object" && value.observer !== null && "accountId" in value.observer && typeof value.observer.accountId === "string";

async function load() {
    try {
        const stored = await readMigrated<unknown>(PATTERNS.store.queue, PATTERNS.store.legacyQueue);
        const restored = Array.isArray(stored) ? stored.filter(isSegment) : [];
        segments.unshift(...restored);
        for (const segment of restored) storedCount += segment.events.length;
        stats.queued += storedCount;
    } finally {
        loaded = true;
        publish();
    }
}

export async function persist() {
    if (!dirty || !loaded) return;
    dirty = false;
    const snapshot = inFlight ? [inFlight, ...segments] : [...segments];
    try {
        await write(PATTERNS.store.queue, snapshot);
        storedCount = snapshot.reduce((sum, segment) => sum + segment.events.length, 0);
    } catch (e) {
        dirty = true;
        logger.error("Failed to save the queue.", e);
    }
}

export const persistSoon = () => void persist();

const persistIfStuck = () => {
    if (!flushing && stuck()) persistSoon();
};

function restartFlushTimer() {
    if (flushTimer !== undefined) clearInterval(flushTimer);
    flushTimer = setInterval(flushSoon, config.flushSeconds * 1000);
}

function pinServer(serverUrl: string) {
    Native.setServer(serverUrl).catch(e => logger.error("Could not hand the server address to the main process.", e));
}

export function configure(next: Config) {
    const retimed = next.flushSeconds !== config.flushSeconds;
    const changed = next.serverUrl !== config.serverUrl || next.token !== config.token;
    config = next;
    if (changed) {
        pinServer(next.serverUrl);
        nextAttempt = 0;
        failures = 0;
        batchSize = MAX_BATCH;
    }
    if (retimed && flushTimer !== undefined) restartFlushTimer();
}

export function startQueue(initial: Config) {
    config = initial;
    running = true;
    pinServer(initial.serverUrl);
    if (!loaded) load().catch(e => logger.error("Failed to load the saved queue.", e));
    restartFlushTimer();
    if (persistTimer !== undefined) clearInterval(persistTimer);
    persistTimer = setInterval(persistIfStuck, PERSIST_INTERVAL);
}

export function stopQueue() {
    running = false;
    if (flushTimer !== undefined) {
        clearInterval(flushTimer);
        flushTimer = undefined;
    }
    if (persistTimer !== undefined) {
        clearInterval(persistTimer);
        persistTimer = undefined;
    }
    persistSoon();
}
