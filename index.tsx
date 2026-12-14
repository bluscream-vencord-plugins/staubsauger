/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import definePlugin from "@utils/types";

import { connect, handlers } from "./collect";
import { stopCommands, syncCommands } from "./commands";
import { cancelImport } from "./importCache";
import { logger, persistSoon, startQueue, stopQueue } from "./queue";
import { currentConfig, settings } from "./settings";
import { loadToken } from "./token";

let started = false;

export default definePlugin({
    name: "Staubsauger",
    description: "Sends the people Discord shows you, with their names, avatars, servers and where you saw them, to your own seenbook server.",
    authors: [{ name: "Bluscream", id: 467777925790564352n }],
    settings,
    flux: handlers,

    start() {
        started = true;
        window.addEventListener("beforeunload", persistSoon);
        loadToken()
            .catch(e => logger.error("Failed to load the token.", e))
            .finally(() => {
                if (!started) return;
                const config = currentConfig();
                startQueue(config);
                syncCommands(config);
                connect();
            });
    },

    stop() {
        started = false;
        window.removeEventListener("beforeunload", persistSoon);
        cancelImport();
        stopCommands();
        stopQueue();
    },
});
