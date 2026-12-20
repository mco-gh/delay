# Lag

How much delay can a conversation take? A video call for two with a delay you control, at [mco.dev/lag](https://mco.dev/lag/).

Either person can move the slider, and it moves for both. Everything each of them hears and sees is held back by that much, so it counts twice in every exchange. Two moving strips show who is talking as each side hears it, and a **mystery delay** asks both to guess. There is also a test for one: hear your own voice late while you read aloud, like the Exploratorium's *Delayed Speech* exhibit. Wear headphones.

It is a static app with no build step: open `index.html` from any web server. The two browsers connect directly to each other using [PeerJS](https://peerjs.com/) (vendored in `vendor/`).

- `net.js`, `ice.js`: the link between the two browsers
- `delay.js`: holds sound back (two crossfading delay lines, so moving the slider doesn't bend the pitch) and pictures (a short queue of frames)
- `meter.js`: works out who is talking when, on both sides, and draws it
- `explainer.js`: the picture on the start screen, and what each delay feels like
- `app.js`: the lobby, the call, the shared slider, the solo test and settings

The delay is applied by the receiving browser, on top of whatever the real connection adds. Changes to the slider carry a counter, so if both people move it at once, both browsers settle on the same value.

This repo is mounted in [mco-gh/mco.dev](https://github.com/mco-gh/mco.dev) as a git submodule at `static/lag`. After pushing a change here, update the submodule pointer there to publish it:

```bash
cd mco.dev
git submodule update --remote static/lag
git commit -am "Update lag"
git push
```

## Install on a phone

The app is an installable web app: `manifest.webmanifest` describes it, and `sw.js`
is a network-first service worker, so it is always current when online. The icons in
`icons/` are rendered from the SVG sources by `bash build/icons/render.sh` (needs Google Chrome).

## Connecting through firewalls

Two browsers usually connect directly, with help from a public STUN server. When they
can't, a TURN relay run by [Metered](https://www.metered.ca/) carries the traffic. `ice.js`
fetches its credentials from `/api/turn`, a Netlify Function in the mco.dev repo. The relay's
free plan is 500 MB a month, shared with the games on mco.dev, so a relayed call is sound
only: the camera's picture isn't sent until the route is known to be direct.

## License

Code by Marc Cohen is licensed under the [Apache License 2.0](LICENSE). If you
redistribute it or build on it, keep the [NOTICE](NOTICE) file with your copy, as the
license requires. I'd also appreciate a credit in your README and on any website or app
you make from it, such as: *Based on [Lag](https://github.com/mco-gh/lag) by Marc Cohen.*
Third-party code and data keep their own licenses, as noted above and in `vendor/`.
