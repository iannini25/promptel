# promptel

**Write the prompt once. Validate it, run it on any model, ship it as a Claude skill.**

[![CI](https://github.com/agentskillspro/promptel/actions/workflows/ci.yml/badge.svg)](https://github.com/agentskillspro/promptel/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@agentskillspro/promptel.svg)](https://www.npmjs.com/package/@agentskillspro/promptel)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

Try it in any directory. No install, no account, no API key:

```sh
npx -y @agentskillspro/promptel init TicketSummary
```

![promptel validate on a prompt file with two mistakes: a misspelled enum default ("meduim") and a misspelled param reference (params.tiket), each reported with its line, column, error code and a "did you mean" fix](https://raw.githubusercontent.com/agentskillspro/promptel/main/.github/assets/validate.png)

A prompt in promptel is a small typed file instead of a string in your code:

```prompt
prompt TicketTriage {
  meta {
    description: "Summarizes a support ticket and suggests a priority.";
    useWhen: "the user pastes a support ticket and asks for triage";
  }
  params {
    ticket: string;
    priority: "low" | "medium" | "high" = "medium";
  }
  body {
    text`
      Summarize this ticket at ${params.priority} priority:

      ${params.ticket}
    `;
  }
  output {
    format: "json";
    schema: { summary: string, nextAction: string };
  }
}
```

From that one file you get:

- **mistakes caught before anything is sent**: a misspelled `params.tiket`, a missing param, a wrong type, each with the line, column and fix;
- **the exact system and user text the model will see**, offline (`run --dry-run` shows the full provider request);
- **the same prompt on Claude, GPT, Llama or a local model**, with the answer checked against your schema;
- **a Claude Agent Skill** (`SKILL.md`) that passes pruf's checks, or an MCP prompt;
- **a check that fails the pull request** when someone breaks a prompt.

## Install

```sh
npm install -g @agentskillspro/promptel                # or run any command with npx -y @agentskillspro/promptel
pipx install promptel                                   # or pip install promptel / uvx promptel: brings its own Node.js
brew install agentskillspro/tap/promptel                # macOS and Linux
scoop bucket add agentskillspro https://github.com/agentskillspro/scoop-bucket && scoop install promptel   # Windows
yay -S promptel                                         # Arch Linux (AUR)
docker run --rm -v "$PWD:/work" ghcr.io/agentskillspro/promptel validate .
```

The npm, Homebrew, Scoop and AUR packages use your Node.js 22.15 or newer; the PyPI package installs
its own. Every release also has a standalone `promptel-<version>.tgz` (unpack it and run `bin/promptel`)
on the [releases page](https://github.com/agentskillspro/promptel/releases).
Also usable as a library: `import { render, run } from '@agentskillspro/promptel'`.

## What do you need?

### "I keep copy-pasting the same prompt"

```sh
promptel init TicketSummary                 # creates ticket-summary.prompt
promptel render ticket-summary.prompt --set input="Login fails since 9am"
```

`render` prints the system and user text exactly as a model receives them, with your params
filled in. Nothing leaves your machine. Use `--params @params.json` for larger inputs,
or `--stdin-param input` to pipe one in.

### "My prompt broke when someone renamed a variable"

```sh
promptel validate .
```

Every `*.prompt` and `*.prompt.yml` file is checked: syntax, types, defaults, and every
`${params.x}` against the declared params. Problems come back together, each with a line,
column, error code and hint (`promptel explain PT203`). Exit code 1 if anything is wrong.

### "Turn this prompt into a Claude skill"

```sh
promptel compile ticket-summary.prompt --target skill -o .claude/skills
```

![promptel compile printing a SKILL.md: frontmatter with a name and a "Use when" description, an inputs table from the typed params, and the instructions](https://raw.githubusercontent.com/agentskillspro/promptel/main/.github/assets/compile.png)

You get `.claude/skills/ticket-summary/SKILL.md`, with a name and description Claude can match,
a table of inputs, the instructions, and the output schema. promptel scores it with
[pruf](https://pruf.agentskillspro.com)'s rules (and runs pruf too if it's installed), so you know it
will load and fire before you ship it. `--target mcp` writes an MCP prompt instead.

### "Try it on a different model"

```sh
promptel run ticket-summary.prompt --set input="Login fails" --model mock
ANTHROPIC_API_KEY=sk-... promptel run ticket-summary.prompt --set input="Login fails" --model anthropic/claude-sonnet-5-5
```

![promptel run with --model mock returning JSON that matches the prompt's output schema](https://raw.githubusercontent.com/agentskillspro/promptel/main/.github/assets/run.png)

`mock` answers offline for free. Real providers: `anthropic/…`, `openai/…`, `groq/…`,
`openrouter/…`, `gemini/…`, `ollama/…`, or any OpenAI-compatible API with `--base-url`. Keys only ever come
from environment variables. With an `output` schema the answer is parsed and checked, and exit
code 4 tells you it didn't match. `--dry-run` shows the exact HTTP body without sending it.

### "Fail the PR if a prompt is invalid"

```yaml
- uses: agentskillspro/promptel@v0.4.0
  with:
    path: prompts
    compile-skills: "true"   # also require every compiled skill to score 80+
```

The action is [on the GitHub Marketplace](https://github.com/marketplace/actions/promptel) and runs the
promptel bundled with the tag you pin, so it needs no npm download. Errors appear as annotations on the
changed lines. Without the action:
`npx -y @agentskillspro/promptel@0.4.0 validate prompts --format github`.

### "Keep it in YAML"

```sh
promptel convert ticket-summary.prompt --to yaml -o ticket-summary.prompt.yml
```

`.prompt.yml` holds the same thing, and conversion is lossless in both directions.
`promptel convert <file> --check` fails when a file isn't formatted canonically.

## For AI agents

promptel is built to be driven by Claude Code, Codex and other agents without help:

- `--json` on every command prints one envelope: `{ok, data, errors[{code, message, file, line, col, hint}], warnings, next}`, even on failure;
- exit codes mean one thing each: 0 ok, 1 invalid file or params, 2 usage, 3 provider or API, 4 output didn't match the schema;
- `next` suggests the follow-up commands with real file names, and `promptel guide` prints the complete reference;
- nothing is interactive, your files are never overwritten without `--force` (promptel only regenerates files it wrote itself), and `--model mock` lets an agent try a prompt without a key.

```sh
promptel setup                                                 # installs promptel's own skill into .claude/skills
claude mcp add promptel -- npx -y @agentskillspro/promptel mcp # or use it as an MCP server
```

The MCP server offers `validate`, `render`, `run`, `convert`, `compile` and `guide`, and
lists every prompt file in the project as an MCP prompt.

## Part of AgentSkillsPro

promptel writes the skill. The other tools check, test and serve it:

| Tool | Question it answers |
| --- | --- |
| [pruf](https://pruf.agentskillspro.com) | Does my skill fire? |
| [serum](https://serum.agentskillspro.com) | Which model should run it? (`serum assess <battery> --cmd "promptel run p.prompt --stdin-param input --raw"`) |
| [kungfu](https://kungfu.agentskillspro.com) | Is my skill safe to run? |
| [skillsdbg](https://skillsdbg.agentskillspro.com) | What does my skill send to the model? |
| [skillterm](https://skillterm.agentskillspro.com) | Can my agent use this CLI? |

`promptel share` gives you a link that renders a prompt for a reviewer, and `promptel publish`
lists the compiled skill on the [AgentSkillsPro marketplace](https://www.agentskillspro.com).
Both need an account: run `promptel login` once (the login is shared with asp, serum and
skillsdbg), or set `ASP_API_KEY` in CI. Everything else works offline without one.

## Migrating from 0.3

0.4 is a rewrite. In 0.3, prompts without a Harmony section were never sent to a model, and
hooks, most techniques and several sections were parsed and then ignored. 0.4 runs everything
it accepts and rejects the rest with an error that says what to do:

- `promptel -f x.prompt -p openai --params '{…}'` is now `promptel run x.prompt --provider openai --params '{…}'`;
  running the old form prints the new command.
- `-k/--api-key` is gone; use `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GROQ_API_KEY`.
- `hooks`, `harmony`, `code(...)` and every technique except `chainOfThought` and `fewShot` are errors.
- The npm package is now `@agentskillspro/promptel` (the `promptel` package forwards to it).

The full list is in [CHANGELOG.md](CHANGELOG.md).

## Docs

- [Getting started](https://promptel.agentskillspro.com/docs/getting-started/)
- [The guide](https://promptel.agentskillspro.com/docs/guide/): language, commands, JSON output, error codes (also `promptel guide`)
- [CLI reference](docs/cli.md) and [error codes](docs/errors.md)
- [Examples](examples/): support triage, math, story outlines, function docs, invoice extraction, and conventional commit messages

## Development

```sh
npm install
npm test            # unit, CLI, MCP, round-trip property and documented-command tests, with coverage
npm run lint
```

See [AGENTS.md](AGENTS.md) for the layout and the rules (every error has a code, every documented
command is executed by the tests) and [CONTRIBUTING.md](CONTRIBUTING.md).

promptel is part of [AgentSkillsPro](https://www.agentskillspro.com). MIT licensed.
