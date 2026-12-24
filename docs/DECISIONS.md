# Decisions

## Static page with public brokers, 2026-12-23

The page needs no login and no server to look after. Direct browser connections (WebRTC) fail on some home networks without a paid relay, so messages go through public MQTT brokers instead. test.mosquitto.org was left out because it did not answer during testing.

## The host's browser holds the lobby

There is no server to hold it. The state is saved in the host's browser after every change, so a reload does not lose bans.

## Ban until the series length is left

A best of 3 ends with three maps left, because those are the maps that get played. There is no other ban rule.

## Player counts are 2, 4, and 6

Those are the sizes the game's maps support.

## Start positions are flipped vertically from the source data

metabot.gg draws them measured from the bottom edge. The flipped positions match in-game screenshots of Cinder's Pit and Silent Desolation.

## Versions

MQTT.js 5.18.1 and Chakra Petch 5.3.1 were the latest stable releases on npm. Both are stored in `site/vendor`, so the page loads no code from other sites.

## Hosting is separate from the repository

The site is published to Cloudflare with `npm run deploy`. GitHub only runs the tests.

## Ban history lives in Cloudflare D1

The site is already on Cloudflare and the free tier covers far more rounds than expected. One table holds one JSON record per round, since records are only listed and searched as a whole. The history page checks a single password instead of accounts because only the owner reads it. IP addresses are used for rate limiting and are not stored.

Wrangler 4.177.0 is the latest stable release and supports the Node version in `.node-version`.
