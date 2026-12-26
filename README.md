# Staubsauger

Equicord user plugin: a passive collector that sends the people Discord shows you to your own seenbook server, with their names, avatars, servers and where you saw them.

It records what Discord already sends to your client, queues it, and uploads it in batches to the server you configure. The one exception is a lookup the server asks for, described below.

## Setup

1. Set **Server address** to your seenbook server, for example `https://seenbook.example`. Nothing is collected while it is empty.
2. Create a client token in seenbook under Observers & tokens and paste it into **Client token**. The token is kept in this plugin's own local storage on this computer and is never part of synced settings.
3. Use **Send test batch** to check the address and the token.

## What it collects

Each category can be turned off in the settings:

- **Messages**: people who write or type in a channel you can see.
- **Member lists**: server members with nickname, roles and join date, from member lists and member updates. Limited to servers up to a member count you choose, plus servers you list explicitly.
- **Voice**: people joining and leaving voice channels and calls.
- **Presence**: online status and activity changes.
- **Profiles**: bio, pronouns, linked accounts and badges of profiles you open. Each badge is sent as its Discord id with its description as the label, plus its icon hash: tiered badges (account age, game time, game variety, streaming) carry the same label for everyone and differ only in the icon.
- **Avatars**: the server downloads and keeps avatars.
- **Relationships**: whether someone is a friend, blocked or has a pending request.

## Lookups from the server

When you open someone's page in seenbook, the server can ask connected clients to look that account up again. Staubsauger keeps a stream to `/api/v1/commands/stream` open for this, fetches the person's current Discord profile and sends it like any profile you open yourself. Each person is fetched at most once every 10 minutes, a few seconds apart, and at most 120 people an hour however many the server asks for. If Discord rate limits a lookup, the next one waits as long as Discord asked. Turn **Commands** off in the settings to stop this.

## Queue and retries

Events wait in a queue of up to 20,000 and are sent every few seconds, or right away once 500 are waiting. If the server can't be reached, the queue is saved locally and sending retries with a growing delay, honouring the server's `Retry-After`. A batch is only dropped when the seenbook server itself rejects it.

**Upload PeopleSearch cache once** sends what the PeopleSearch plugin already collected. It can be stopped at any time and resumed safely.

## Install

```sh
cd src/userplugins
git clone https://github.com/bluscream-vencord-plugins/staubsauger
```

Rebuild Equicord and enable Staubsauger. Update with `git pull`.
