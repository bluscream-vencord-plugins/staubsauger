/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export type ContextType = "guild" | "channel" | "thread" | "voice" | "dm" | "group_dm" | "message_request";
export type Relationship = "none" | "friend" | "incoming" | "outgoing" | "blocked";

export interface AvatarInput {
    key: string;
    url: string;
    dhash?: string;
}

export interface Connection {
    type: string;
    name: string;
    id?: string;
    verified?: boolean;
}

export interface BadgeInput {
    id?: string;
    label: string;
    detail?: string;
    /** Discord badge icon hash; the image is https://cdn.discordapp.com/badge-icons/<hash>.png. Tiered badges (account age, game time, …) differ per user only here. */
    icon?: string;
}

export interface ContextParent {
    type: ContextType;
    id: string;
    name?: string;
}

export interface ContextInput extends ContextParent {
    parent?: ContextParent;
}

export interface AccountInput {
    id: string;
    username?: string;
    displayName?: string | null;
    avatar?: AvatarInput | null;
    bot?: boolean;
    status?: string;
    activity?: string | null;
    relationship?: Relationship;
}

interface EventBase {
    id: string;
    at: number;
    account: AccountInput;
}

export interface AccountSeenEvent extends EventBase {
    type: "account_seen";
    context?: ContextInput;
    occurrenceId?: string;
    sighting?: false;
}

export interface PresenceEvent extends EventBase {
    type: "presence";
    context: ContextInput;
    action: "join" | "leave";
}

export interface RoleInput {
    id: string;
    name: string;
}

export interface MembershipEvent extends EventBase {
    type: "membership";
    group: ContextInput;
    nick?: string | null;
    roles?: RoleInput[];
    joinedAt?: number | null;
    premiumSince?: number | null;
    left?: true;
}

export interface ProfileEvent extends EventBase {
    type: "profile";
    context?: ContextInput;
    profile: {
        bio?: string | null;
        pronouns?: string | null;
        connections?: Connection[];
        badges?: BadgeInput[];
    };
}

export interface AvatarEvent extends EventBase {
    type: "avatar";
    avatar: AvatarInput;
    current?: false;
}

export type SeenbookEvent = AccountSeenEvent | PresenceEvent | MembershipEvent | ProfileEvent | AvatarEvent;

export interface Observer {
    accountId: string;
    accountName?: string;
}

export interface RejectedEvent {
    index: number;
    error: string;
}

export interface PostSuccess {
    ok: true;
    status: number;
    accepted: number;
    duplicates: number;
    rejected: RejectedEvent[];
}

export interface PostFailure {
    ok: false;
    status: number;
    error: string;
    fromServer?: true;
    network?: true;
    retryAfter?: number;
}

export type PostResult = PostSuccess | PostFailure;

export type OpenResult = { ok: true; } | PostFailure;

export interface CommandBatch {
    commands: string[];
    open: boolean;
    error: string;
}

export interface ClientCommand {
    id: string;
    type: string;
    at: number;
    account: { platform: string; id: string; username: string | null; };
}

export interface RawUser {
    id: string;
    username?: string;
    globalName?: string | null;
    global_name?: string | null;
    avatar?: string | null;
    bot?: boolean;
}

export interface RawMember {
    nick?: string | null;
    roles?: string[];
    joined_at?: string | null;
    joinedAt?: string | null;
    premium_since?: string | null;
    premiumSince?: string | null;
}

export interface MemberWithUser extends RawMember {
    user: RawUser;
}

export interface RawMessage {
    id: string;
    author: RawUser;
    member?: RawMember;
    channel_id: string;
    guild_id?: string;
    webhook_id?: string;
    timestamp: string;
}

export interface RawVoiceState {
    userId: string;
    guildId?: string | null;
    channelId?: string | null;
    oldChannelId?: string | null;
}

export interface RawActivity {
    type: number;
    name?: string;
    state?: string | null;
}

export interface RawPresence {
    user: RawUser;
    status: string;
    activities?: RawActivity[];
    guildId?: string | null;
}

export interface RawBadge {
    id: string;
    description: string;
    icon?: string;
}

export interface RawProfile {
    user: RawUser;
    user_profile?: { bio?: string; pronouns?: string; };
    guild_member?: RawMember | null;
    guild_member_profile?: { guild_id: string; bio?: string; pronouns?: string; } | null;
    connected_accounts?: Connection[];
    badges?: RawBadge[];
    guild_badges?: RawBadge[];
}

export interface ChannelInfo {
    type: ContextType;
    name?: string;
    guildId?: string | null;
}

export interface Lookup {
    avatars: boolean;
    guildName(guildId: string): string | undefined;
    channel(channelId: string): ChannelInfo | undefined;
    roleName(guildId: string, roleId: string): string | undefined;
    avatarUrl(userId: string, avatar: string): string;
    relationship(userId: string): Relationship | undefined;
}
