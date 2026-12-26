/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const PATTERNS = {
    /** Server ids in the "always collect" list, separated by anything. */
    guildIds: /\d{15,21}/g,
    /** Trailing slashes on the server address. */
    trailingSlashes: /\/+$/,
    /** Printable ASCII, which is all a seenbook token can contain. */
    token: /^[\x21-\x7e]{1,512}$/,
    /** Node network error codes such as ECONNREFUSED. */
    errorCode: /^[A-Z][A-Z0-9_]{1,40}$/,
    /** seenbook's ingest endpoint, relative to the server address. */
    eventsPath: "/api/v1/events",
    /** seenbook's command stream, relative to the server address. */
    commandsPath: "/api/v1/commands/stream",
    /** A Discord user id. */
    userId: /^\d{15,21}$/,
    /** HTTP status of a rate limited request. */
    rateLimited: 429,
    /** A Discord badge icon hash. The server builds the image address from it, so nothing but a hash may travel as one. */
    badgeIconHash: /^(?:a_)?[0-9a-f]{32}$/,
    /** The one optional space after the colon of a server-sent event field. */
    sseFieldSpace: /^ /,
    /** Member list operations that carry members. */
    listOps: { sync: "SYNC", insert: "INSERT", update: "UPDATE" },
    /** Presence status of someone who went offline. */
    offlineStatus: "offline",
    /** Activity type of a custom status. */
    customStatusActivity: 4,
    /** Where PeopleSearch keeps its cache, and the key prefix of its avatar hashes. */
    peopleSearchStore: { name: "PeopleSearch", store: "cache", hashPrefix: "h:" },
    /** This plugin's own DataStore namespace and keys, plus the keys it used in the shared store before. */
    store: { name: "Staubsauger", store: "store", token: "token", queue: "queue", legacyToken: "Staubsauger_token", legacyQueue: "Staubsauger_queue" },
};
