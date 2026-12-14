/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Flex } from "@components/Flex";
import { Paragraph } from "@components/Paragraph";
import { OptionType } from "@utils/types";
import { lodash, TextInput, useMemo, useState } from "@webpack/common";

import { syncCommands } from "./commands";
import { stopUpload, uploadPeopleSearchCache } from "./importCache";
import { Config, configure, describe, flush, getObserver, logger, send, setNote, useStats } from "./queue";
import { getToken, saveToken } from "./token";

const report = (what: string) => (e: unknown) => {
    logger.error(`${what} failed.`, e);
    setNote(`${what} failed. The console has the details.`);
};

async function testConnection() {
    const observer = getObserver();
    if (!observer) return setNote("Discord is not connected yet.");
    setNote("Asking the server.");
    const result = await send(observer, []);
    setNote(result.ok ? `The server and the token work. ${describe(result)}` : `The check failed. ${describe(result)}`);
}

function Panel() {
    const stats = useStats(s => s);
    return (
        <Flex flexDirection="column" gap="8px">
            <Paragraph>
                {stats.queued} events waiting, {stats.sent} sent, {stats.duplicates} already known to the server, {stats.rejected} rejected, {stats.dropped} dropped.
            </Paragraph>
            <Paragraph>{stats.status}</Paragraph>
            <Flex flexWrap="wrap" gap="8px">
                <Button onClick={() => void testConnection().catch(report("The connection check"))}>
                    Send test batch
                </Button>
                <Button variant="secondary" onClick={() => void flush(true).catch(report("Sending the queue"))}>
                    Send queue now
                </Button>
                <Button variant="secondary" onClick={() => void uploadPeopleSearchCache().catch(report("The upload"))}>
                    Upload PeopleSearch cache once
                </Button>
                <Button variant="secondary" onClick={stopUpload}>
                    Stop upload
                </Button>
            </Flex>
            {stats.note ? <Paragraph>{stats.note}</Paragraph> : null}
        </Flex>
    );
}

function reconfigure() {
    const next = currentConfig();
    configure(next);
    syncCommands(next);
}

const TOKEN_SAVE_DELAY = 800;

function TokenField() {
    const [value, setValue] = useState(getToken);
    const saveLater = useMemo(() => lodash.debounce((next: string) => {
        if (next.trim() === getToken()) return;
        saveToken(next).then(reconfigure, report("Saving the token"));
    }, TOKEN_SAVE_DELAY), []);
    const save = (next: string) => {
        setValue(next);
        saveLater(next);
    };
    return (
        <Flex flexDirection="column" gap="4px">
            <Paragraph>Client token for this Discord installation. Create one in seenbook under Observers & tokens. It is kept on this computer only and is never part of synced settings. Nothing is collected until it is set.</Paragraph>
            <TextInput type="password" value={value} onChange={save} placeholder="Client token" />
        </Flex>
    );
}

function isServerUrl(value: string) {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
}

const category = (description: string) => ({ type: OptionType.BOOLEAN, description, default: true } as const);

const formatMembers = (count: number) => count >= 1000 ? `${count / 1000}k` : String(count);

export const settings = definePluginSettings({
    collect: {
        type: OptionType.BOOLEAN,
        description: "Collect what Discord shows you and send it to the server. Turned off, nothing is collected and the queue waits.",
        default: true,
        onChange: reconfigure,
    },
    serverUrl: {
        type: OptionType.STRING,
        description: "Address of your seenbook server, starting with http:// or https://. Nothing is collected while it is empty.",
        default: "",
        isValid: (value: string) => value === "" || isServerUrl(value) || "Enter an http or https address without a username or password.",
        onChange: reconfigure,
    },
    token: {
        type: OptionType.COMPONENT,
        component: TokenField,
    },
    flushSeconds: {
        type: OptionType.SLIDER,
        description: "Seconds between uploads. A full queue of 500 events is sent right away.",
        markers: [5, 10, 30, 60, 300],
        default: 10,
        stickToMarkers: true,
        onChange: reconfigure,
    },
    commands: {
        type: OptionType.BOOLEAN,
        description: "Look people up again when you open their page in seenbook, so the page shows their current bio, status, activity, avatar and connections.",
        default: true,
        onChange: reconfigure,
    },
    messages: category("People who write or type in a channel you can see."),
    memberLists: category("Server members with their nickname, roles and join date, from member lists and member updates."),
    voice: category("People joining and leaving voice channels and calls."),
    presence: category("Online status and activity changes."),
    maxGuildMembers: {
        type: OptionType.SLIDER,
        description: "Only collect member lists and presence in servers with at most this many members. Everything here is passive, Discord sends it anyway and nothing extra is requested, so the default is effectively unlimited. Messages, voice, profiles, relationships and DMs are always collected.",
        markers: [100, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 1000000],
        default: 1000000,
        stickToMarkers: true,
        componentProps: { equidistant: true, onValueRender: formatMembers, onMarkerRender: formatMembers },
    },
    alwaysCollectGuilds: {
        type: OptionType.STRING,
        description: "Ids of servers whose member lists and presence are always collected, however large they are. Separate them with spaces or commas.",
        default: "",
    },
    profiles: category("Bio, pronouns, linked accounts and badges of profiles you open."),
    avatars: category("Avatars, which the server downloads from Discord and keeps."),
    relationships: category("Whether someone is a friend, blocked or has a pending request."),
    actions: {
        type: OptionType.COMPONENT,
        component: Panel,
    },
});

export function currentConfig(): Config {
    const { collect, commands, serverUrl, flushSeconds } = settings.store;
    return { collect, commands, serverUrl, token: getToken(), flushSeconds };
}
