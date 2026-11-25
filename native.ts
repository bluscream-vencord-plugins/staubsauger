/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { IpcMainInvokeEvent } from "electron";

import { PATTERNS } from "./patterns";
import type { PostFailure, PostResult, RejectedEvent } from "./types";

const MAX_URL_LENGTH = 2048;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_REJECTED = 100;
const MAX_ERROR_LENGTH = 300;
const MAX_RETRY_AFTER_MS = 3_600_000;
const TIMEOUT_MS = 30_000;

let allowedOrigin: string | undefined;

const fail = (error: string, status = 0, extra: Partial<PostFailure> = {}): PostFailure => ({ ok: false, status, error, ...extra });

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function endpoint(base: unknown) {
    if (typeof base !== "string" || base.length > MAX_URL_LENGTH || !URL.canParse(base)) return undefined;
    const url = new URL(base);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return undefined;
    url.pathname = url.pathname.replace(PATTERNS.trailingSlashes, "") + PATTERNS.eventsPath;
    url.search = "";
    url.hash = "";
    return url;
}

export function setServer(_: IpcMainInvokeEvent, baseUrl: unknown) {
    allowedOrigin = endpoint(baseUrl)?.origin;
    return allowedOrigin !== undefined;
}

async function readCapped(response: Response) {
    if (!response.body) return "";
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
        total += part.value.byteLength;
        if (total > MAX_RESPONSE_BYTES) {
            await reader.cancel();
            return undefined;
        }
        chunks.push(part.value);
    }
    return Buffer.concat(chunks).toString("utf8");
}

function toRejected(value: unknown): RejectedEvent[] {
    if (!Array.isArray(value)) return [];
    const rejected: RejectedEvent[] = [];
    for (const entry of value.slice(0, MAX_REJECTED)) {
        if (isRecord(entry) && typeof entry.index === "number" && typeof entry.error === "string") {
            rejected.push({ index: entry.index, error: entry.error.slice(0, MAX_ERROR_LENGTH) });
        }
    }
    return rejected;
}

function retryAfter(response: Response) {
    const header = response.headers.get("retry-after");
    if (!header) return undefined;
    const seconds = Number(header);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    return Number.isFinite(ms) && ms > 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : undefined;
}

function parseAnswer(response: Response, text: string): PostResult {
    const { ok, status } = response;
    const extra: Partial<PostFailure> = {};
    const wait = retryAfter(response);
    if (wait !== undefined) extra.retryAfter = wait;
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        return fail(`The server answered with status ${status} and no JSON. Is the address a seenbook server?`, status, extra);
    }
    if (!isRecord(data)) return fail(`The server answered with status ${status} and an unexpected body.`, status, extra);
    if (!ok) return fail(typeof data.error === "string" ? data.error.slice(0, MAX_ERROR_LENGTH) : `The server answered with status ${status}.`, status, { ...extra, fromServer: true });
    if (typeof data.accepted !== "number" || typeof data.duplicates !== "number") return fail("The server's answer was not understood. Is the address a seenbook server?", status);
    return { ok: true, status, accepted: data.accepted, duplicates: data.duplicates, rejected: toRejected(data.rejected) };
}

function errorCode(error: unknown) {
    const cause = error instanceof Error ? error.cause : undefined;
    return isRecord(cause) && typeof cause.code === "string" && PATTERNS.errorCode.test(cause.code) ? ` (${cause.code})` : "";
}

export async function postEvents(_: IpcMainInvokeEvent, baseUrl: unknown, token: unknown, body: unknown): Promise<PostResult> {
    const url = endpoint(baseUrl);
    if (!url) return fail("The server address must be an http or https URL without a username or password.");
    if (url.origin !== allowedOrigin) return fail("The server address does not match the one in the settings.");
    if (typeof token !== "string" || !PATTERNS.token.test(token)) return fail("The token is missing or contains characters a token cannot have.");
    if (typeof body !== "string") return fail("The batch is not valid.");
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return fail("The batch is too large.", 413);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body,
            redirect: "manual",
            signal: controller.signal,
        });
        if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
            return fail("The server answered with a redirect, which is not followed. Check the address.", response.status);
        }
        const text = await readCapped(response);
        if (text === undefined) return fail("The server's answer was too large.", response.status);
        return parseAnswer(response, text);
    } catch (error) {
        return fail(controller.signal.aborted ? "The server did not answer in time." : `The server could not be reached${errorCode(error)}.`, 0, { network: true });
    } finally {
        clearTimeout(timer);
    }
}
