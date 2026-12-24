# Dawn of War 4 map bans

A web page where players take turns banning Dawn of War 4 maps before a match. One person creates a lobby and shares the link or invite code. Nobody needs an account.

## Run it on your own computer

Install Node.js, then:

```
npm start
```

Open http://localhost:4173. Only your computer can open that address. To play with other people, put the `site` folder on any web host that uses https. Lobbies need no server. Ban history does, see below.

## How a lobby works

- The host picks the player count, series length, and map pool, and can move or remove people.
- Everyone else joins as an observer and can take an empty player slot.
- The host can start with empty slots, which is handy for trying it alone. If one side is empty, the other takes every ban.
- Start locks the teams and flips a coin. The winner bans first, then bans alternate between the teams.
- Everyone in the lobby sees who won the flip, and only the player whose turn it is can ban.
- Bans continue until the number of maps left matches the series length, so three maps for a best of 3.
- The host's page runs the lobby, so it has to stay open. If the host closes it, reopening the link in the same browser carries on from the same point.

Pages talk through two free public MQTT brokers, run by EMQX and HiveMQ. Messages are encrypted with a key made from the invite code, so anyone with the code can read the lobby and the brokers cannot. The brokers are free services with no uptime promise. Their addresses are in `site/js/relay.js`, and also in the content security policy in `site/index.html`.

The host's page flips the coin and sends the result to everyone.

## Ban history

When a round of bans finishes, the host's page sends a record to `/api/rounds`: the names of the players and observers, the bans in order, the maps left, and the start and finish times. Unfinished rounds are not recorded. If sending fails, the record waits in the host's browser and is sent the next time the site is open.

`/history` shows the records behind a password, with search, a spreadsheet download, and a delete button. Its map stats view shows how often each map was banned, split by player count and series length, out of the rounds that had the map in the pool. Solo rounds are left out unless you include them. Records are sent by players' browsers without a login, so a determined person could send a made-up one.

This part runs on Cloudflare Workers with a D1 database. The code is in `worker`. To set it up on a new account:

```
npm ci
npx wrangler login
npx wrangler d1 create dow4-map-bans
```

Put the database id it prints into `wrangler.jsonc`, then:

```
npx wrangler d1 migrations apply dow4-map-bans --remote
npx wrangler secret put HISTORY_KEY
npm run deploy
```

`HISTORY_KEY` is the password for `/history` and needs at least 12 characters. After that, `npm run deploy` publishes every change. Uploading only the `site` folder in the Cloudflare dashboard would remove the history service.

To run it locally, copy `.dev.vars.example` to `.dev.vars`, apply the migrations with `--local`, and use `npm run dev`.

## Add a map

1. Add a tile (480 x 320) to `site/img/tiles` and a layout to `site/img/layouts`, both named `<id>.webp`.
2. Add an entry to `site/js/maps.js`.
3. Run `npm test`, which checks that every map has both images. Update the test that expects twelve 1v1 annihilation maps if that number changed.

## Tests

```
npm test
```

## Credits

This is a fan project with no connection to King Art, Deep Silver, or Games Workshop, who own the game and its artwork. Map art, layouts, and positions came from metabot.gg, wikily.gg, and dawnofwar4db.com. Map descriptions came from allthings.how. The MQTT.js and Chakra Petch licenses are in `site/vendor`.
