/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Channel } from "@vencord/discord-types";
import { ChannelType } from "@vencord/discord-types/enums";
import { ChannelStore, GuildMemberCountStore, GuildRoleStore, GuildStore, IconUtils, MessageRequestStore, PresenceStore, RelationshipStore, UserStore } from "@webpack/common";

import { isRequested } from "./commands";
import { guildSeen, leftEvent, memberEvent, messageSeen, presenceSeen, profileEvents, relationshipEvent, typingSeen, userSeen, voiceEvents, voiceSeen } from "./map";
import { PATTERNS } from "./patterns";
import { enqueue, selfId, setObserver } from "./queue";
import { settings } from "./settings";
import { due, forget, forgetAll } from "./throttle";
import { getToken } from "./token";
import type { ContextType, Lookup, MemberWithUser, RawMember, RawMessage, RawPresence, RawProfile, RawUser, RawVoiceState, Relationship } from "./types";

const AVATAR_SIZE = 256;
const DAY = 86_400_000;
const INITIAL_VOICE_WINDOW = 10_000;
const RELATIONSHIPS: (Relationship | undefined)[] = ["none", "friend", "blocked", "incoming", "outgoing"];

const AvatarUrls: { getUserAvatarURL(user: { id: string; avatar: string; discriminator: string; }, canAnimate?: boolean, size?: number): string; } = IconUtils;

let snapshot = "";
let connectedAt = 0;

function contextType(channel: Channel): ContextType {
    switch (channel.type) {
        case ChannelType.DM: return MessageRequestStore.isMessageRequest(channel.id) ? "message_request" : "dm";
        case ChannelType.GROUP_DM: return "group_dm";
        case ChannelType.GUILD_VOICE:
        case ChannelType.GUILD_STAGE_VOICE: return "voice";
        case ChannelType.ANNOUNCEMENT_THREAD:
        case ChannelType.PUBLIC_THREAD:
        case ChannelType.PRIVATE_THREAD: return "thread";
        default: return "channel";
    }
}

const relationshipOf = (userId: string) => RELATIONSHIPS[RelationshipStore.getRelationshipType(userId)] ?? "none";

export function currentLookup(): Lookup {
    const { avatars, relationships } = settings.store;
    return {
        avatars,
        guildName: guildId => GuildStore.getGuild(guildId)?.name,
        channel(channelId) {
            const channel = ChannelStore.getChannel(channelId);
            return channel && { type: contextType(channel), name: channel.name, guildId: channel.guild_id };
        },
        roleName: (guildId, roleId) => GuildRoleStore.getRole(guildId, roleId)?.name,
        avatarUrl: (id, avatar) => AvatarUrls.getUserAvatarURL({ id, avatar, discriminator: "0" }, false, AVATAR_SIZE),
        relationship: userId => relationships ? relationshipOf(userId) : undefined,
    };
}

type Category = "messages" | "memberLists" | "voice" | "presence" | "profiles" | "relationships";

function on(category?: Category) {
    const { store } = settings;
    return store.collect && store.serverUrl !== "" && getToken() !== "" && (!category || store[category]);
}

let allowlist = "";
let allowed = new Set<string>();

function limiter() {
    const { maxGuildMembers, alwaysCollectGuilds } = settings.store;
    if (alwaysCollectGuilds !== allowlist) {
        allowlist = alwaysCollectGuilds;
        allowed = new Set(allowlist.match(PATTERNS.guildIds));
    }
    return (guildId: string) => !(GuildMemberCountStore.getMemberCount(guildId) > maxGuildMembers) || allowed.has(guildId);
}

function listedFilter() {
    if (!on("memberLists")) return () => false;
    return limiter();
}

const knownUser = (id: string): RawUser => UserStore.getUser(id) ?? { id };

function seeMember(guildId: string, user: RawUser, member: RawMember, now: number, sighting: boolean, lookup: Lookup, changed = false) {
    if (user.id === selfId()) return;
    if (!due(`${user.id}@${guildId}`, now) && !changed) return;
    enqueue(memberEvent(guildId, UserStore.getUser(user.id) ?? user, member, now, lookup));
    if (sighting) enqueue(guildSeen(guildId, user.id, now, lookup));
}

function seeMessage(message: RawMessage, channelId: string, now: number, lookup: Lookup, listed: (guildId: string) => boolean) {
    const { author } = message;
    if (message.webhook_id || author.id === selfId()) return;
    const at = Date.parse(message.timestamp) || now;
    if (!due(`${author.id}:${channelId}`, at)) return;
    enqueue(messageSeen(message, channelId, at, lookup));
    if (message.member && message.guild_id && listed(message.guild_id)) seeMember(message.guild_id, author, message.member, now, false, lookup);
}

function snapshotRelationships(observerId: string, now: number) {
    const day = Math.floor(now / DAY);
    const mark = `${observerId}:${day}`;
    if (snapshot === mark) return;
    snapshot = mark;
    const lookup = currentLookup();
    for (const [id, type] of RelationshipStore.getMutableRelationships()) {
        const relationship = RELATIONSHIPS[type] ?? "none";
        enqueue(relationshipEvent(knownUser(id), relationship, `rs:${id}:${relationship}:${day}`, now, lookup));
    }
}

export function connect() {
    const me = UserStore.getCurrentUser();
    if (!me) return;
    if (me.id !== selfId()) forgetAll();
    connectedAt = Date.now();
    setObserver({ accountId: me.id, accountName: me.username });
    if (on("relationships")) snapshotRelationships(me.id, connectedAt);
}

function relationshipChanged({ relationship }: { relationship: { id: string; }; }) {
    if (!on("relationships")) return;
    const now = Date.now();
    const kind = relationshipOf(relationship.id);
    enqueue(relationshipEvent(knownUser(relationship.id), kind, `r:${relationship.id}:${kind}:${now}`, now, currentLookup()));
}

interface ListItem {
    member?: MemberWithUser;
}

interface ListOp {
    op: string;
    item?: ListItem;
    items?: ListItem[];
}

type FlatMember = MemberWithUser & { guildId: string; };

const { sync, insert, update } = PATTERNS.listOps;

export const handlers = {
    CONNECTION_OPEN: connect,
    MESSAGE_CREATE({ message, optimistic }: { message: RawMessage; optimistic: boolean; }) {
        if (!optimistic && on("messages")) seeMessage(message, message.channel_id, Date.now(), currentLookup(), listedFilter());
    },
    LOAD_MESSAGES_SUCCESS({ channelId, messages }: { channelId: string; messages: RawMessage[]; }) {
        if (!on("messages")) return;
        const now = Date.now();
        const lookup = currentLookup();
        const listed = listedFilter();
        for (const message of messages) seeMessage(message, channelId, now, lookup, listed);
    },
    TYPING_START({ userId, channelId, guildId }: { userId: string; channelId: string; guildId?: string | null; }) {
        if (userId === selfId() || !on("messages")) return;
        const now = Date.now();
        if (due(`${userId}:${channelId}`, now)) enqueue(typingSeen(knownUser(userId), channelId, guildId, now, currentLookup()));
    },
    GUILD_MEMBER_LIST_UPDATE({ guildId, ops }: { guildId: string; ops: ListOp[]; }) {
        if (!listedFilter()(guildId)) return;
        const now = Date.now();
        const lookup = currentLookup();
        const see = (item: ListItem | undefined) => {
            if (item?.member) seeMember(guildId, item.member.user, item.member, now, true, lookup);
        };
        for (const op of ops) {
            if (op.op === sync) op.items?.forEach(see);
            else if (op.op === insert || op.op === update) see(op.item);
        }
    },
    GUILD_MEMBERS_CHUNK_BATCH({ chunks }: { chunks: { guildId: string; members: MemberWithUser[]; }[]; }) {
        const listed = listedFilter();
        const now = Date.now();
        const lookup = currentLookup();
        for (const { guildId, members } of chunks) {
            if (!listed(guildId)) continue;
            for (const member of members) seeMember(guildId, member.user, member, now, false, lookup);
        }
    },
    PASSIVE_UPDATE_V2({ guildId, members }: { guildId: string; members?: MemberWithUser[]; }) {
        if (!members?.length || !listedFilter()(guildId)) return;
        const now = Date.now();
        const lookup = currentLookup();
        for (const member of members) seeMember(guildId, member.user, member, now, true, lookup);
    },
    GUILD_MEMBER_ADD(event: FlatMember) {
        if (listedFilter()(event.guildId)) seeMember(event.guildId, event.user, event, Date.now(), true, currentLookup(), true);
    },
    GUILD_MEMBER_UPDATE(event: FlatMember) {
        if (listedFilter()(event.guildId)) seeMember(event.guildId, event.user, event, Date.now(), false, currentLookup(), true);
    },
    GUILD_MEMBER_REMOVE({ guildId, user }: { guildId: string; user: RawUser; }) {
        if (user.id === selfId() || !listedFilter()(guildId)) return;
        forget(`${user.id}@${guildId}`);
        enqueue(leftEvent(guildId, user, Date.now(), currentLookup()));
    },
    VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: RawVoiceState[]; }) {
        if (!on("voice")) return;
        const now = Date.now();
        const lookup = currentLookup();
        const initial = now - connectedAt < INITIAL_VOICE_WINDOW;
        for (const state of voiceStates) {
            if (state.channelId === state.oldChannelId || state.userId === selfId()) continue;
            const user = knownUser(state.userId);
            if (initial && state.oldChannelId === undefined && state.channelId) {
                if (due(`${state.userId}:${state.channelId}`, now)) enqueue(voiceSeen(state, state.channelId, user, now, lookup));
                continue;
            }
            for (const event of voiceEvents(state, user, now, lookup)) enqueue(event);
        }
    },
    PRESENCE_UPDATES({ updates }: { updates: RawPresence[]; }) {
        if (!on("presence")) return;
        const now = Date.now();
        const lookup = currentLookup();
        const withinLimit = limiter();
        for (const presence of updates) {
            const { id } = presence.user;
            if (id === selfId() || (presence.guildId && !withinLimit(presence.guildId))) continue;
            if (!due(`${id}|${presence.status}`, now)) continue;
            enqueue(presenceSeen(presence, UserStore.getUser(id) ?? presence.user, now, lookup));
        }
    },
    USER_UPDATE({ user }: { user: RawUser; }) {
        if (user.id === selfId() || !on()) return;
        const now = Date.now();
        if (due(`${user.id}#`, now)) enqueue(userSeen(user, now, currentLookup()));
    },
    USER_PROFILE_FETCH_SUCCESS({ userProfile }: { userProfile: RawProfile; }) {
        const { id } = userProfile.user;
        const asked = isRequested(id);
        if (id === selfId() || !(asked || on("profiles"))) return;
        const now = Date.now();
        const lookup = currentLookup();
        for (const event of profileEvents(userProfile, now, lookup, listedFilter())) enqueue(event);
        const status = asked && PresenceStore.getState().statuses[id];
        if (status) enqueue({ ...presenceSeen({ user: userProfile.user, status, activities: PresenceStore.getActivities(id) }, userProfile.user, now, lookup), sighting: false });
    },
    RELATIONSHIP_ADD: relationshipChanged,
    RELATIONSHIP_UPDATE: relationshipChanged,
    RELATIONSHIP_REMOVE: relationshipChanged,
};
