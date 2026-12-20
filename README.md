# Delay

Hear your own voice a fifth of a second late, and try to keep talking, at [mco.dev/delay](https://mco.dev/delay/). It's a homage to the Exploratorium's *Delayed Speech* exhibit, and needs headphones.

Set the delay, turn up your late voice, with some background noise, until it covers the one you hear through your head, and time yourself reading aloud with and without it. The page explains the science, with sources. Your voice never leaves your browser.

It is a static app with no build step: open `index.html` from any web server.

- `delay.js`: holds your voice back, with two crossfading delay lines, so moving the slider doesn't bend the pitch
- `noise.js`: steady, speech-shaped noise to cover the voice you hear through your own head
- `explainer.js`: the counting picture on the start screen, and what each delay feels like
- `app.js`: the start screen, the sliders, the timed reading and settings
- `languages/`: all the text, in English, French, Spanish and German. `i18n.js` puts it on the page.
- `build/check-i18n.mjs`: finds missing or mismatched translations. Run it after changing any text.

The microphone is used without echo cancellation, noise suppression or automatic gain, which would remove the delayed voice or add delays of their own.

This repo is mounted in [mco-gh/mco.dev](https://github.com/mco-gh/mco.dev) as a git submodule at `static/delay`. After pushing a change here, update the submodule pointer there to publish it:

```bash
cd mco.dev
git submodule update --remote static/delay
git commit -am "Update delay"
git push
```

## Install on a phone

The app is an installable web app: `manifest.webmanifest` describes it, and `sw.js`
is a network-first service worker, so it is always current when online and still
opens offline. The icons in
`icons/` are rendered from the SVG sources by `bash build/icons/render.sh` (needs Google Chrome).

## License

Code by Marc Cohen is licensed under the [Apache License 2.0](LICENSE). If you
redistribute it or build on it, keep the [NOTICE](NOTICE) file with your copy, as the
license requires. I'd also appreciate a credit in your README and on any website or app
you make from it, such as: *Based on [Delay](https://github.com/mco-gh/delay) by Marc Cohen.*
