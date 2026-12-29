# Replay to Test

Record a bug in the browser and get a Playwright test that reproduces it.

**[Live demo](https://yuyuu-8.github.io/replay-to-test/)** with three saved recordings and their reports. Tests are not run there.

1. A Chrome extension records what you do. You point at the wrong element and say what you expected.
2. The server turns the recording into a test and runs it in Docker.
3. The report says whether the test really shows the bug, removes the steps it does not need, and later checks that the bug is fixed.

![Report](docs/report.png)

## What makes the result trustworthy

A test for a live bug has to be red, and a red test proves little: it is just as red when a button was not found. So a run has more than two outcomes.

| Verdict            | What happened                                                           |
| ------------------ | ----------------------------------------------------------------------- |
| Bug reproduced     | Every step passed, the final check saw the same wrong value as recorded |
| Another problem    | The final check failed with a different value                           |
| Test is broken     | A step failed or the element was not found                              |
| Bug not reproduced | Everything passed                                                       |
| Did not run        | The site or the browser was not available                               |
| Comes and goes     | Repeated runs disagree                                                  |

With the address of a version without the bug the test is also run there. Red with the bug and green without it is the only thing called **confirmed**.

Steps are removed only when runs can prove that they do not matter. "The amount did not change after saving" looks the same when nothing was saved, so the tool first finds out when the wrong value appeared and does not touch any step after that, unless there is a fixed version to compare with.

Some bugs show only at the pace of a person. If a quick run misses the bug, the test first gets one pause before the check, and only then the recorded pauses and typing speed.

The test itself is plain Playwright code without dependencies on this project.

## Numbers

The demo CRM has ten bugs that can be switched on and off. Each was recorded after seven unrelated actions. No language model was used.

- 10 of 10 bugs were reproduced, and every final test turned green with the bug off.
- Without a fixed version 7 of 10 tests were shortened. For the other 3 the tool said that it cannot tell.
- With a fixed version all 10 were shortened, for example from 11 steps to 4.

A language model (gpt-oss-120b) was measured separately. It made the final tests no shorter: runs find the same steps without it. It saved a few runs on 2 bugs of 10 and made no real difference on the others, so it stays optional. Where runs cannot tell whether a step matters, the report quotes the model's opinion and says that it is not proven.

A second demo is an Angular page made of ng-zorro and PrimeNG parts, with twelve bugs: hover menus and tooltips, long virtual lists, input masks, a calendar, fields without labels. The first try got 4 of the first 11 right. Now all 12 tests are red with the bug and green without it. In strict mode 7 of 12 work, 3 recordings are refused with a reason, and 2 cannot work, because the page computes what it shows from the typed number.

The tables of the first demo are in [docs/bench.md](docs/bench.md). These are bugs of our own demo, not a sample of real ones.

## Try it

Needs Node 22+, pnpm, Chrome and Docker.

```sh
pnpm install
pnpm runner:image   # the image with the browsers, about 3.7 GB
pnpm extension      # builds apps/extension/.output/chrome-mv3
pnpm dev            # prints the address and the access key
pnpm demo           # in another terminal: the demo CRM on http://localhost:4310
```

1. Open `chrome://extensions`, turn on the developer mode, click "Load unpacked" and choose `apps/extension/.output/chrome-mv3`.
2. In the extension's popup open "Server" and paste the access key.
3. Open a page with a bug, for example <http://localhost:4310/?bugs=chip-stays>, and start recording. All bugs are listed in [bugs.ts](apps/demo/src/bugs.ts).
4. To point at a tooltip or a menu that closes when the mouse leaves, press Alt+Shift+M instead of the button.

The site has to listen on `127.0.0.1` or `0.0.0.0`: a container cannot reach `::1`.

## Privacy and safety

- **Strict mode** is the default. Typed text, table data, attributes and addresses are removed inside the page. The test gets made-up values of the same shape. A test plants marked strings in all these places and looks for them in the result.
- Before anything is sent you see the steps and values.
- Generated code never contains text from the recording outside of string literals. The language model can only suggest to drop, rename or re-target steps; it writes no code.
- Tests run in a container without network access, except for the addresses you allowed.
- The server listens on this machine only and needs a key, because any open site can send requests to localhost.
- Runs repeat your actions dozens of times, so every site needs a permission first. Use test environments only.

Traces hold everything that was on the page during a run, also in strict mode.

## Limits

One tab and one site per recording. No iframes, file uploads, drag and drop or rich text editors yet. Menus that open under the mouse are recorded only if the page adds them at that moment; menus that are always there and shown by CSS are not. An option far down a long list needs the open mode. In strict mode a check of a text keeps that text, and digits in addresses are replaced, so such a test may need a manual edit.

## How it is built

| Folder              | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `packages/recorder` | Finds locators, writes the step journal, masks data. Runs in a page |
| `packages/core`     | The formats, journal → plan → code, verdicts                        |
| `packages/pipeline` | Repair, repeats, shortening, language model                         |
| `packages/runner`   | Runs a plan in Docker or locally                                    |
| `apps/extension`    | Chrome extension, Manifest V3 (WXT)                                 |
| `apps/server`       | Fastify, Postgres or embedded PGlite, pg-boss queue                 |
| `apps/web`          | React: replay with a timeline, comments, report                     |
| `apps/demo`         | The CRM with ten bugs                                               |
| `apps/demo-angular` | The ng-zorro and PrimeNG page with twelve bugs, port 4320           |

```sh
pnpm test                                     # unit and server tests
pnpm --filter @rtt/runner e2e                 # record → test → verdict on both demos
RTT_DOCKER=1 pnpm --filter @rtt/extension e2e # the extension and the whole journey
pnpm bench                                    # updates docs/bench.md
```

Decisions and mistakes are in the [development log](docs/devlog.md) (in Russian). The project was built with Claude Code; open questions went to a council of independent agents, which is described there too.

`packages/runner/runtime/seccomp.json` comes from [Playwright](https://github.com/microsoft/playwright) (Apache 2.0).
