/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PATTERNS } from "./patterns";
import type { AccountInput, AccountSeenEvent, AvatarInput, BadgeInput, ContextInput, ContextParent, ContextType, Lookup, MembershipEvent, PresenceEvent, ProfileEvent, RawActivity, RawMember, RawMessage, RawPresence, RawProfile, RawUser, RawVoiceState, Relationship, SeenbookEvent } from "./types";

const SHORT = 300;

const clip = (text: string) => text.length > SHORT ? text.slice(0, SHORT) : text;

// A Discord badge icon hash: the server builds https://cdn.discordapp.com/badge-icons/<hash>.png from it,
// so only the hash travels and nothing else can end up as an image URL.
const ICON_HASH = /^(?:a_)?[0-9a-f]{32}$/;

export function toBadges(pairs: [id: string | undefined, label: string | undefined, icon?: string | undefined][]): BadgeInput[] {
    const result: BadgeInput[] = [];
    for (const [rawId, rawLabel, rawIcon] of pairs) {
        const label = rawLabel?.trim();
        if (!label) continue;
        const id = rawId?.trim();
        const badge: BadgeInput = id ? { id: clip(id), label: clip(label) } : { label: clip(label) };
        if (rawIcon !== undefined && ICON_HASH.test(rawIcon)) badge.icon = rawIcon;
        result.push(badge);
        if (result.length === 100) break;
    }
    return result;
}

export const toAvatar = (userId: string, avatar: string, lookup: Lookup): AvatarInput => ({ key: avatar, url: lookup.avatarUrl(userId, avatar) });

export function toAccount(user: RawUser, lookup: Lookup): AccountInput {
    const account: AccountInput = { id: user.id };
    if (user.username !== undefined) account.username = user.username;
    const displayName = user.globalName !== undefined ? user.globalName : user.global_name;
    if (displayName !== undefined) account.displayName = displayName;
    if (lookup.avatars && !user.bot && user.avatar !== undefined) account.avatar = user.avatar ? toAvatar(user.id, user.avatar, lookup) : null;
    if (user.bot !== undefined) account.bot = user.bot;
    const relationship = lookup.relationship(user.id);
    if (relationship) account.relationship = relationship;
    return account;
}

export function guildContext(guildId: string, lookup: Lookup): ContextParent {
    const name = lookup.guildName(guildId);
    return name ? { type: "guild", id: guildId, name } : { type: "guild", id: guildId };
}

export function channelContext(channelId: string, lookup: Lookup, guildId?: string | null, fallback: ContextType = "channel"): ContextInput {
    const channel = lookup.channel(channelId);
    const context: ContextInput = { type: channel?.type ?? fallback, id: channelId };
    if (channel?.name) context.name = channel.name;
    const parent = channel?.guildId ?? guildId;
    if (parent) context.parent = guildContext(parent, lookup);
    return context;
}

function toMillis(time: string | null | undefined) {
    if (time == null) return time;
    const millis = Date.parse(time);
    return Number.isNaN(millis) ? undefined : millis;
}

export function messageSeen(message: RawMessage, channelId: string, at: number, lookup: Lookup): AccountSeenEvent {
    return {
        id: `m:${message.id}`,
        type: "account_seen",
        at,
        occurrenceId: message.id,
        account: toAccount(message.author, lookup),
        context: channelContext(channelId, lookup, message.guild_id),
    };
}

export function memberEvent(guildId: string, user: RawUser, member: RawMember, at: number, lookup: Lookup): MembershipEvent {
    const event: MembershipEvent = {
        id: `mb:${guildId}:${user.id}:${at}`,
        type: "membership",
        at,
        account: toAccount(user, lookup),
        group: guildContext(guildId, lookup),
        nick: member.nick ?? null,
    };
    if (member.roles) event.roles = member.roles.map(id => ({ id, name: clip(lookup.roleName(guildId, id) ?? id) }));
    const joinedAt = toMillis(member.joined_at !== undefined ? member.joined_at : member.joinedAt);
    if (joinedAt !== undefined) event.joinedAt = joinedAt;
    const premiumSince = toMillis(member.premium_since !== undefined ? member.premium_since : member.premiumSince);
    if (premiumSince !== undefined) event.premiumSince = premiumSince;
    return event;
}

export const leftEvent = (guildId: string, user: RawUser, at: number, lookup: Lookup): MembershipEvent => ({
    id: `ml:${guildId}:${user.id}:${at}`,
    type: "membership",
    at,
    account: toAccount(user, lookup),
    group: guildContext(guildId, lookup),
    left: true,
});

export const guildSeen = (guildId: string, userId: string, at: number, lookup: Lookup): AccountSeenEvent => ({
    id: `g:${guildId}:${userId}:${at}`,
    type: "account_seen",
    at,
    account: { id: userId },
    context: guildContext(guildId, lookup),
});

export const typingSeen = (user: RawUser, channelId: string, guildId: string | null | undefined, at: number, lookup: Lookup): AccountSeenEvent => ({
    id: `t:${user.id}:${channelId}:${at}`,
    type: "account_seen",
    at,
    account: toAccount(user, lookup),
    context: channelContext(channelId, lookup, guildId),
});

export const voiceSeen = (state: RawVoiceState, channelId: string, user: RawUser, at: number, lookup: Lookup): AccountSeenEvent => ({
    id: `vs:${user.id}:${channelId}:${at}`,
    type: "account_seen",
    at,
    account: toAccount(user, lookup),
    context: channelContext(channelId, lookup, state.guildId, "voice"),
});

export function voiceEvents(state: RawVoiceState, user: RawUser, at: number, lookup: Lookup): PresenceEvent[] {
    const { channelId, oldChannelId } = state;
    if (channelId === oldChannelId) return [];
    const account = toAccount(user, lookup);
    const presence = (channel: string, action: PresenceEvent["action"]): PresenceEvent => ({
        id: `v:${user.id}:${channel}:${action}:${at}`,
        type: "presence",
        at,
        account,
        context: channelContext(channel, lookup, state.guildId, "voice"),
        action,
    });
    const events: PresenceEvent[] = [];
    if (oldChannelId) events.push(presence(oldChannelId, "leave"));
    if (channelId) events.push(presence(channelId, "join"));
    return events;
}

function activityText(activities: RawActivity[]) {
    const parts: string[] = [];
    for (const activity of activities) {
        const text = activity.type === PATTERNS.customStatusActivity ? activity.state : activity.name;
        if (text) parts.push(text);
    }
    return parts.length ? clip(parts.join(", ")) : null;
}

export function presenceSeen(presence: RawPresence, user: RawUser, at: number, lookup: Lookup): AccountSeenEvent {
    const event: AccountSeenEvent = {
        id: `p:${user.id}:${at}`,
        type: "account_seen",
        at,
        account: { ...toAccount(user, lookup), status: presence.status, activity: activityText(presence.activities ?? []) },
    };
    if (presence.status === PATTERNS.offlineStatus) event.sighting = false;
    return event;
}

export const userSeen = (user: RawUser, at: number, lookup: Lookup): AccountSeenEvent => ({
    id: `u:${user.id}:${at}`,
    type: "account_seen",
    at,
    account: toAccount(user, lookup),
    sighting: false,
});

export const relationshipEvent = (user: RawUser, relationship: Relationship, id: string, at: number, lookup: Lookup): AccountSeenEvent => ({
    id,
    type: "account_seen",
    at,
    account: { ...toAccount(user, lookup), relationship },
    sighting: false,
});

export function profileEvents(payload: RawProfile, at: number, lookup: Lookup, withMember: (guildId: string) => boolean): SeenbookEvent[] {
    const { user, user_profile, guild_member, guild_member_profile, connected_accounts, badges, guild_badges } = payload;
    const profile: ProfileEvent["profile"] = {
        connections: (connected_accounts ?? []).slice(0, 100).map(({ type, name, id, verified }) => ({
            type: clip(type),
            name: clip(name),
            ...id !== undefined && { id: clip(id) },
            ...verified !== undefined && { verified },
        })),
        badges: toBadges([...badges ?? [], ...guild_badges ?? []].map(b => [b.id, b.description, b.icon])),
    };
    if (user_profile) {
        profile.bio = user_profile.bio || null;
        profile.pronouns = user_profile.pronouns || null;
    }
    const events: SeenbookEvent[] = [{ id: `pf:${user.id}:${at}`, type: "profile", at, account: toAccount(user, lookup), profile }];
    if (!guild_member_profile) return events;

    const guildId = guild_member_profile.guild_id;
    if (guild_member && withMember(guildId)) events.push(memberEvent(guildId, { id: user.id }, guild_member, at, lookup));
    if (!guild_member_profile.bio && !guild_member_profile.pronouns && !guild_member) return events;
    events.push({
        id: `pf:${user.id}:${guildId}:${at}`,
        type: "profile",
        at,
        account: { id: user.id },
        context: guildContext(guildId, lookup),
        profile: { bio: guild_member_profile.bio || null, pronouns: guild_member_profile.pronouns || null },
    });
    return events;
}
