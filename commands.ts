/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { fetchUserProfile } from "@utils/discord";
import { sleep } from "@utils/misc";

import { PATTERNS } from "./patterns";
import { Config, describe, flushSoon, logger, Native, selfId } from "./queue";
import type { ClientCommand } from "./types";

const BASE_RETRY = 5000;
const MAX_RETRY = 300_000;
const SPACING = 3000;
const REFETCH = 600_000;
const MAX_KEYS = 5000;
const HOUR = 3_600_000;
/** The server decides who gets looked up, so this bounds what a broken or taken over server can make the account request. */
const MAX_LOOKUPS_PER_HOUR = 120;
const DEFAULT_RATE_LIMIT_WAIT = 30_000;

const handled = new Set<string>();
const fetchedAt = new Map<string, number>();
const waiting: string[] = [];
let active = "";
let generation = 0;
let working = false;
let requested: string | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let hourStart = 0;
let lookupsThisHour = 0;

export const isRequested = (userId: string) => userId === requested;

/** How long Discord asked to wait when it rate limited a request, or 0 for any other failure. */
function rateLimitWait(e: unknown) {
    if (typeof e !== "object" || e === null || !("status" in e) || e.status !== PATTERNS.rateLimited) return 0;
    const body = "body" in e ? e.body : undefined;
    const seconds = typeof body === "object" && body !== null && "retry_after" in body ? body.retry_after : undefined;
    return Math.min(MAX_RETRY, typeof seconds === "number" ? seconds * 1000 : DEFAULT_RATE_LIMIT_WAIT);
}

function withinHourlyLimit(now: number) {
    if (now - hourStart >= HOUR) {
        hourStart = now;
        lookupsThisHour = 0;
    }
    if (lookupsThisHour >= MAX_LOOKUPS_PER_HOUR) {
        if (lookupsThisHour++ === MAX_LOOKUPS_PER_HOUR) logger.warn(`The server asked for more than ${MAX_LOOKUPS_PER_HOUR} lookups within an hour. The rest are skipped until the hour is over.`);
        return false;
    }
    lookupsThisHour++;
    return true;
}

const isCommand = (value: unknown): value is ClientCommand =>
    typeof value === "object" && value !== null && "id" in value && typeof value.id === "string" && "type" in value && typeof value.type === "string"
    && "account" in value && typeof value.account === "object" && value.account !== null
    && "platform" in value.account && typeof value.account.platform === "string" && "id" in value.account && typeof value.account.id === "string";

async function lookUp(userId: string) {
    requested = userId;
    try {
        await fetchUserProfile(userId, undefined, false);
        flushSoon();
        return 0;
    } catch (e) {
        logger.warn(`Looking up ${userId} for the server failed.`, e);
        return rateLimitWait(e);
    } finally {
        requested = undefined;
    }
}

async function work() {
    if (working) return;
    working = true;
    const run = generation;
    try {
        for (let userId = waiting.shift(); userId !== undefined && run === generation; userId = waiting.shift()) {
            // Rate limited lookups used to carry on every few seconds, which is what gets an account flagged.
            await sleep(SPACING + await lookUp(userId));
        }
    } finally {
        working = false;
        if (waiting.length) void work();
    }
}

function accept(data: string) {
    let command: unknown;
    try {
        command = JSON.parse(data);
    } catch {
        return logger.warn("The server sent a command that is not JSON.");
    }
    if (!isCommand(command) || handled.has(command.id) || command.type !== "lookup_account" || command.account.platform !== "discord") return;
    if (handled.size >= MAX_KEYS) handled.clear();
    handled.add(command.id);

    const userId = command.account.id;
    const now = Date.now();
    if (!PATTERNS.userId.test(userId) || userId === selfId() || now - (fetchedAt.get(userId) ?? 0) < REFETCH) return;
    if (!withinHourlyLimit(now)) return;
    if (fetchedAt.size >= MAX_KEYS) fetchedAt.clear();
    fetchedAt.set(userId, now);
    waiting.push(userId);
    void work();
}

async function listen(run: number, serverUrl: string, token: string) {
    let delay = BASE_RETRY;
    while (run === generation) {
        const opened = await Native.openCommands(run, serverUrl, token);
        if (run !== generation) return Native.closeCommands(run);
        if (opened.ok) {
            delay = BASE_RETRY;
            logger.info("Listening for lookups the server asks for.");
            for (;;) {
                const batch = await Native.nextCommands(run);
                if (run !== generation) return;
                batch.commands.forEach(accept);
                if (!batch.open) {
                    logger.warn(`The command stream ended. ${batch.error}`);
                    break;
                }
            }
        } else {
            logger.warn(`The command stream could not be opened. ${describe(opened)}`);
        }
        await new Promise(resolve => {
            retryTimer = setTimeout(resolve, delay);
        });
        delay = Math.min(MAX_RETRY, delay * 2);
    }
}

export function stopCommands() {
    if (!active) return;
    active = "";
    clearTimeout(retryTimer);
    waiting.length = 0;
    Native.closeCommands(generation++).catch(e => logger.error("Closing the command stream failed.", e));
}

export function syncCommands({ serverUrl, token, collect, commands }: Config) {
    const key = collect && commands && serverUrl && token ? `${serverUrl}\n${token}` : "";
    if (key === active) return;
    stopCommands();
    active = key;
    if (key) listen(++generation, serverUrl, token).catch(e => logger.error("The command stream failed.", e));
}
