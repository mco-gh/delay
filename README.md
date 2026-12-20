# Delay

Hear your own voice a fifth of a second late, and try to keep talking, at [mco.dev/delay](https://mco.dev/delay/). It's a homage to the Exploratorium's *Delayed Speech* exhibit, and needs headphones.

You can try it alone, timing yourself as you read aloud, or in a voice call with a friend. In a call you hear each other normally, and each of you has your own delay on your own voice. You can also hand your slider to your friend. The page explains the science, with sources.

It is a static app with no build step: open `index.html` from any web server. In a call, the two browsers connect directly to each other using [PeerJS](https://peerjs.com/) (vendored in `vendor/`).

- `delay.js`: holds your voice back, with two crossfading delay lines, so moving the slider doesn't bend the pitch
- `meter.js`: works out when each voice is talking, and draws the moving strip
- `explainer.js`: the counting picture on the start screen, and what each delay feels like
- `net.js`, `ice.js`: the link between the two browsers
- `app.js`: the lobby, the sliders, the call, the timed reading and settings

The microphone is used without echo cancellation, noise suppression or automatic gain, which would remove the delayed voice or add delays of their own. Each browser alone decides its own delay; the other can only ask for a change, and only while it has been handed the slider.

This repo is mounted in [mco-gh/mco.dev](https://github.com/mco-gh/mco.dev) as a git submodule at `static/delay`. After pushing a change here, update the submodule pointer there to publish it:

```bash
cd mco.dev
git submodule update --remote static/delay
git commit -am "Update delay"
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
free plan is 500 MB a month, shared with the games on mco.dev, which is why this is a voice
call without video, sent at no more than 32 kbps.

## License

Code by Marc Cohen is licensed under the [Apache License 2.0](LICENSE). If you
redistribute it or build on it, keep the [NOTICE](NOTICE) file with your copy, as the
license requires. I'd also appreciate a credit in your README and on any website or app
you make from it, such as: *Based on [Delay](https://github.com/mco-gh/delay) by Marc Cohen.*
Third-party code and data keep their own licenses, as noted above and in `vendor/`.
