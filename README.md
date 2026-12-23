# Dawn of War 4 map bans

A web page where players take turns banning Dawn of War 4 maps before a match. One person creates a lobby and shares the link or invite code. Nobody needs an account.

## Run it on your own computer

Install Node.js, then:

```
npm start
```

Open http://localhost:4173. Only your computer can open that address. To play with other people, use the hosted copy below, or put the `site` folder on any static web host that uses https. There is nothing to build and no server to run.

## Hosting

Every push to the default branch runs the tests and publishes `site` to GitHub Pages. This needs Settings > Pages > Source set to "GitHub Actions" once.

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
