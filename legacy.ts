/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { channelContext, guildContext, toAvatar, toBadges } from "./map";
import type { AccountInput, AvatarInput, Lookup, SeenbookEvent } from "./types";

type Stamped = [id: string, time: number];
export type LegacyHash = [high: number, low: number];

interface LegacyGuild {
    nick: string;
    roles: string[];
    joinedAt: string | null;
    premiumSince: string | null;
    lastSeen: number;
}

interface LegacyProfile {
    bio: string;
    pronouns: string;
    guildBios: Record<string, string>;
    guildPronouns: Record<string, string>;
    connections: { type: string; name: string; }[];
    badges: string[];
    fetchedAt: number;
}

export interface LegacyPerson {
    id: string;
    username: string;
    globalName: string;
    avatar: string | null;
    avatarSince: number;
    avatars: Stamped[];
    bot: boolean;
    firstSeen: number;
    lastSeen: number;
    guilds: Record<string, LegacyGuild>;
    channels: Stamped[];
    profile?: LegacyProfile;
}

export const isLegacyPerson = (value: unknown): value is LegacyPerson =>
    typeof value === "object" && value !== null && !Array.isArray(value)
    && "id" in value && typeof value.id === "string"
    && "guilds" in value && typeof value.guilds === "object" && value.guilds !== null
    && "channels" in value && Array.isArray(value.channels)
    && "avatars" in value && Array.isArray(value.avatars);

export const isLegacyHash = (value: unknown): value is LegacyHash =>
    Array.isArray(value) && value.length === 2 && typeof value[0] === "number" && typeof value[1] === "number";

const hex = (n: number) => n.toString(16).padStart(8, "0");
const toMillis = (time: string | null) => time === null ? null : Date.parse(time) || null;

const older = (a: number, b: number | undefined) => b && (!a || b < a) ? b : a;

function earliest(rec: LegacyPerson) {
    let at = rec.firstSeen || rec.lastSeen || rec.avatarSince || 0;
    for (const guildId in rec.guilds) at = older(at, rec.guilds[guildId].lastSeen);
    return older(at, rec.profile?.fetchedAt);
}

export function personEvents(rec: LegacyPerson, hashes: Map<string, LegacyHash>, now: number, lookup: Lookup): SeenbookEvent[] {
    const { id } = rec;
    const account: AccountInput = { id };
    const base: AccountInput = { id, bot: rec.bot };
    if (rec.username) base.username = rec.username;
    if (rec.globalName) base.displayName = rec.globalName;
    const known = earliest(rec);
    const first = known || now;
    const events: SeenbookEvent[] = [{ id: `ps:a:${id}:${known}`, type: "account_seen", at: first, account: base, sighting: false }];

    const seen = new Set<number>();
    for (const at of [rec.firstSeen, rec.lastSeen]) {
        if (!at || seen.has(at)) continue;
        seen.add(at);
        events.push({ id: `ps:s:${id}:${at}`, type: "account_seen", at, account });
    }
    for (const [channelId, at] of rec.channels) {
        events.push({ id: `ps:c:${id}:${channelId}:${at}`, type: "account_seen", at, account, context: channelContext(channelId, lookup) });
    }

    for (const guildId in rec.guilds) {
        const guild = rec.guilds[guildId];
        const at = guild.lastSeen || first;
        events.push({
            id: `ps:g:${id}:${guildId}:${at}`,
            type: "membership",
            at,
            account,
            group: guildContext(guildId, lookup),
            nick: guild.nick || null,
            roles: guild.roles.map(role => ({ id: role, name: lookup.roleName(guildId, role) ?? role })),
            joinedAt: toMillis(guild.joinedAt),
            premiumSince: toMillis(guild.premiumSince),
        });
    }

    if (lookup.avatars && !rec.bot) {
        const avatar = (hash: string): AvatarInput => {
            const dhash = hashes.get(hash);
            return dhash ? { ...toAvatar(id, hash, lookup), dhash: hex(dhash[0]) + hex(dhash[1]) } : toAvatar(id, hash, lookup);
        };
        for (const [hash, at] of rec.avatars) {
            if (hash && hash !== rec.avatar) events.push({ id: `ps:o:${id}:${hash}`, type: "avatar", at: at || first, account, avatar: avatar(hash), current: false });
        }
        if (rec.avatar) events.push({ id: `ps:v:${id}:${rec.avatar}`, type: "avatar", at: rec.avatarSince || rec.lastSeen || first, account, avatar: avatar(rec.avatar) });
    }

    const { profile } = rec;
    if (!profile) return events;
    const at = profile.fetchedAt || first;
    events.push({
        id: `ps:p:${id}:${at}`,
        type: "profile",
        at,
        account,
        profile: { bio: profile.bio || null, pronouns: profile.pronouns || null, connections: profile.connections.slice(0, 100), badges: toBadges(profile.badges.map(badge => {
            const space = badge.indexOf(" ");
            return space < 0 ? [badge, undefined] : [badge.slice(0, space), badge.slice(space + 1)];
        })) },
    });
    for (const guildId in profile.guildBios) {
        if (!profile.guildBios[guildId] && !profile.guildPronouns[guildId] && !(guildId in rec.guilds)) continue;
        events.push({
            id: `ps:p:${id}:${guildId}:${at}`,
            type: "profile",
            at,
            account,
            context: guildContext(guildId, lookup),
            profile: { bio: profile.guildBios[guildId] || null, pronouns: profile.guildPronouns[guildId] || null },
        });
    }
    return events;
}
