# promptel guide

promptel turns a prompt into a typed source file. You write it once as a
`.prompt` file (or `.prompt.yml`), then:

- `validate` it: syntax, types and references are checked, offline
- `render` it: see the exact request a model would receive, offline
- `run` it: on Anthropic, OpenAI, Groq, OpenRouter, Gemini, Ollama, any OpenAI-compatible API, or an offline mock
- `compile` it: into a Claude Agent Skill (`SKILL.md`), an MCP prompt, or JSON
- serve it over MCP: `promptel mcp`

This guide is the complete reference. It is written for AI agents as much as for people.

## Rules for agents

1. Pass `--json` to every command (except `mcp`, which speaks the MCP protocol on stdio). stdout is then exactly one JSON envelope (below), even on failure. `--json` may go before or after the command name.
2. Check the exit code: `0` ok, `1` invalid file or params, `2` usage, `3` provider or AgentSkillsPro API, `4` the model's answer failed the output schema.
3. On failure, read `errors[].hint`: it says how to fix the problem. `promptel explain <code>` says more.
4. Follow `next`: the suggested next commands, with real file names filled in.
5. Never ask the user for an API key and never put one on the command line. Keys come from environment variables. To try a prompt without a key, use `--model mock`.
6. `run` with a real model spends the user's money. Ask before you do it.
7. Don't write `SKILL.md` by hand from a prompt file: use `promptel compile <file> --target skill`.

## The workflow

```sh
promptel init TicketSummary                                   # creates ticket-summary.prompt
promptel validate . --json                                    # checks every prompt file under .
promptel render ticket-summary.prompt --set input=hello --json
promptel run ticket-summary.prompt --set input=hello --model mock --json
promptel compile ticket-summary.prompt --target skill --json  # writes skills/ticket-summary/SKILL.md
```

If `promptel` is not on PATH, use `npx -y @agentskillspro/promptel` in its place.

## The JSON envelope

Every command prints this with `--json`:

```json
{
  "ok": false,
  "command": "validate",
  "version": "0.4.0",
  "data": { },
  "errors": [
    {
      "code": "PT203",
      "severity": "error",
      "message": "`params.tiket` is not a declared param",
      "file": "ticket.prompt",
      "line": 12,
      "col": 5,
      "hint": "did you mean `params.ticket`?",
      "docs": "https://promptel.agentskillspro.com/docs/errors/#pt203"
    }
  ],
  "warnings": [],
  "next": ["promptel explain PT203"]
}
```

`ok` is `false` exactly when `errors` is non-empty. `promptel schema envelope` prints the JSON Schema.

## The .prompt language

A file holds one prompt. Every section is optional except the name.

```prompt
prompt TicketTriage {
  meta {
    title: "Support ticket triage";
    description: "Summarizes a support ticket and suggests a priority.";
    useWhen: "the user pastes a support ticket and asks for triage";
    version: "1.0.0";
    tags: ["support"];
  }

  context {
    role: "You are a senior support engineer.";
  }

  params {
    /// The ticket text.            (a /// comment documents the param)
    ticket: string;                 // required
    priority: "low" | "high" = "low";   // enum with a default
    areas?: string[];               // optional
  }

  body {
    text`
      Summarize this ticket:

      ${params.ticket}
    `;
    if (params.priority == "high") {
      text`Lead with anything that blocks the customer.`;
    } else if (params.areas) {
      text`Route it to one of: ${params.areas}.`;
    } else {
      text`Keep it short.`;
    }
    for (area of params.areas) {
      text`- ${area}`;
    }
    technique {
      chainOfThought {
        step("Read") { text`Find the customer's actual problem.`; }
        step("Decide") { text`Pick a priority.`; }
      }
    }
  }

  constraints {
    maxTokens: 1024;
  }

  output {
    format: "json";
    schema: {
      summary: string,
      priority: "low" | "high",
      area?: string,
    };
  }
}
```

### Sections

| Section | Contents | Becomes |
|---|---|---|
| `meta` | `title`, `description`, `useWhen`, `slug`, `version`, `author`, `tags` | Documentation; the skill's name and description; MCP prompt metadata |
| `context` | `key: "string"` or `` key: text`...` `` entries, in order | The system prompt (entries joined by blank lines) |
| `params` | `name: type;`, `name?: type;`, `name: type = default;` | Typed inputs, checked before anything is sent |
| `body` | text blocks, `if`/`else if`/`else`, `for (x of ...)`, `technique { }` | The user message |
| `technique` | `chainOfThought` and `fewShot` (also allowed at the top level) | Numbered steps / an `<examples>` block in the user message |
| `constraints` | `model`, `maxTokens`, `temperature`, `topP`, `stop`, `effort` | Provider settings |
| `output` | `format: "text" \| "markdown" \| "json"`, `schema: { ... }` | Structured output, validated after the call |

Separators (`;` or `,`) are optional. `//` and `/* */` are comments; `///` before a param or schema field is its description.

### Types

`string`, `number`, `integer`, `boolean`, `any`, arrays `T[]`, objects `{ a: string, b?: number }`,
and enums written as string literals `"low" | "medium" | "high"`. Use parentheses for a list of
enum values: `("a" | "b")[]`. A param is required unless it has `?` or a default.

### Text blocks and templates

`` text`...` `` holds prompt text. If the text starts on the line after the backtick, the common
indentation is removed, so you can indent it with the code. `${...}` interpolates an expression.
Write a literal backtick as `` \` ``, and a literal `${` as `\${`. Plain `"strings"` work too.

How values are written into text: strings as-is, numbers and booleans as written, lists joined
with `, `, objects as JSON, and an unset optional param as nothing.

### Expressions

Used in `${...}`, `if (...)` and `for (x of ...)`:

- `params.name`, loop variables, `.field`, `[0]`, `.length`
- literals: `"text"`, `'text'`, `12`, `true`, `false`, `null`
- `!`, `&&`, `||`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `+`, `-`, `a ? b : c`, `( )`

There are no function calls. Expressions can only see `params` and loop variables. An unset
optional param is `null`, so `if (params.areas)` tests whether it was given.

### Techniques

- `chainOfThought { instruction: "..."; step("Title") { ... } ... }` renders "Work through these steps in order:" (or your instruction) followed by `Step 1: Title` and its text.
- `fewShot { example { input: ...; output: ...; } ... }` renders an `<examples>` block.

Other techniques from earlier versions (`treeOfThoughts`, `reAct`, `selfConsistency`, `expertPrompting`, ...)
were never executed and are rejected with `PT105`. `hooks` and `harmony` are rejected with `PT106`.

### Output

`format: "json"` with a `schema` asks the provider for structured output and checks the answer:
a non-JSON answer is `PT501` and a schema mismatch is `PT502`, both exit code 4, with the raw
answer in `data.text`, the parsed one in `data.output`, and every violation in `data.outputErrors`.

## The YAML format

`.prompt.yml` files hold the same thing. `promptel convert` translates either way without loss.

```yaml
name: TicketTriage
meta:
  description: Summarizes a support ticket and suggests a priority.
  useWhen: the user pastes a support ticket and asks for triage
context:
  role: You are a senior support engineer.
params:
  ticket: string                         # required
  priority:
    type: '"low" | "high"'
    default: low
  areas?: string[]                        # optional
body:
  - text: |-
      Summarize this ticket:

      ${params.ticket}
  - if: params.priority == "high"
    then:
      - text: Lead with anything that blocks the customer.
    else:
      - text: Keep it short.
  - for: area
    of: params.areas
    do:
      - text: "- ${area}"
  - chainOfThought:
      steps:
        - title: Read
          body:
            - text: Find the customer's actual problem.
output:
  format: json
  schema:
    summary: string
    priority: '"low" | "high"'
    area?: string
    tags:
      - string                            # [T] is a list
    owner:                                 # a mapping is an object
      name: string
```

A param written as a mapping takes `type`, `default`, `description` (and `enum: [a, b]` as a
shorthand). A schema field with a description is `{ $type: ..., $description: ... }`.

## Commands

All commands accept `--json`, `-q/--quiet` and `--no-color`.

| Command | What it does | `data` in the envelope |
|---|---|---|
| `validate [paths...]` | Check files and directories (default `.`; scans `*.prompt`, `*.prompt.yml`). `--format github` prints GitHub annotations. `--strict` fails on warnings. | `{files: [{file, format, name, ok, errors, warnings}], summary}` |
| `render <file>` | The provider-neutral request, params filled in. `--text` prints only the user message. | `{file, name, params, request: {system, messages, settings, output}, text}` |
| `run <file>` | Render, call the model, check the output. `--model provider/model`, `--provider`, `--base-url`, `--dry-run`, `--raw`, `--mock-response`. | `{provider, model, host, servedBy, stopReason, usage, text, output, outputErrors}` |
| `convert <file>` | `--to prompt\|yaml` (default: the other format), `-o <path>`, `--force`, `--check` (exit 1 unless canonical). | `{from, to, content, written}` |
| `compile <file>` | `--target skill\|mcp\|json` (default skill), `-o <dir>` (default `./skills`), `--stdout`, `--force`, `--pruf auto\|off\|npx`. | `{target, slug, files: [{path, bytes}], lint: {score, errors, warnings}, pruf}` |
| `init [Name]` | Scaffold a prompt. `--format yaml`, `-o`, `--force`. | `{file, name, format}` |
| `setup` | Install promptel's own Agent Skill into `.claude/skills/promptel/`. `--user` for `~/.claude/skills`, `--agents-md` to add a note to AGENTS.md. | `{files, scope}` |
| `mcp` | Run the MCP server on stdio. `--dir` limits what it can read and write; `--allow-live` lets its `run` tool call real models. | (long-running; no `--json`) |
| `login` | Sign in to AgentSkillsPro (device code). `--no-wait` / `--resume` for agents, `--timeout`, `--key-stdin` for CI. | `{status, workspaceId, email, profile, file}` |
| `whoami` | Which workspace you are signed in to. | `{signedIn, workspaceId, email, keySource}` |
| `logout` | Forget the login for this server. `--revoke` also revokes the key; `--all` every server. | `{cleared, revoked}` |
| `share <file>` | Upload to AgentSkillsPro and get a link. `--dry-run`. Needs a login. | `{id, url, expiresAt}` |
| `shares` | List your shared prompts; `--delete <id>` removes one. | `{shares}` / `{deleted}` |
| `publish <file>` | Compile to a skill and list it on the AgentSkillsPro marketplace. `--dry-run`, `--private`, `--price-cents`, `--skill-version`. Needs a login. | `{slug, version, url, resumed}` |
| `guide` | This document. | `{markdown}` |
| `explain [code]` | One error code, or `--all`. | `{code, title, severity, exit, cause, fix, docs}` |
| `schema <what> [file]` | JSON Schema for `ast`, `envelope`, or a prompt's `params` / `output`. | `{schema}` |
| `doctor` | Which providers have keys, default models, pruf, AgentSkillsPro sign-in. | `{providers, pruf, cloud, ...}` |

### Params

`render` and `run` take params three ways, combinable:

- `--params '{"ticket": "Login fails"}'`, `--params @params.json`, or `--params -` (JSON on stdin)
- `--set ticket="Login fails"` (repeatable). Values are converted to the declared type: `--set count=3` is a number, `--set tags=a,b` is a list, objects take JSON.
- `--stdin-param ticket` reads that one param from stdin

Unknown params are an error (`PT303`), so typos are caught.

## Models and keys

| Provider | Model string | Key variable | Default model |
|---|---|---|---|
| Anthropic | `anthropic/claude-sonnet-5-5` | `ANTHROPIC_API_KEY` | `claude-opus-5-5` |
| OpenAI | `openai/gpt-5-mini` | `OPENAI_API_KEY` | `gpt-5-mini` |
| Groq | `groq/llama-3.3-70b-versatile` | `GROQ_API_KEY` | `llama-3.3-70b-versatile` |
| OpenRouter | `openrouter/<vendor>/<model>` | `OPENROUTER_API_KEY` | `anthropic/claude-sonnet-5-5` |
| Gemini | `gemini/gemini-2.5-flash` | `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) | `gemini-2.5-flash` |
| Ollama | `ollama/llama3.3` | none | `llama3.3` |
| Any OpenAI-compatible API | `openai-compatible/<model>` with `--base-url` | `PROMPTEL_API_KEY` | |
| Offline mock | `mock` | none | |

Which model runs, first match wins: `--model` (or `--provider`), the file's `constraints.model`,
`PROMPTEL_MODEL`, `PROMPTEL_PROVIDER`, then the first provider whose key is set (Anthropic, OpenAI,
Groq, OpenRouter, Gemini). With none of these, `run` fails with `PT401` instead of guessing. The envelope
always says which provider, model and host were used.

Settings that a model does not accept are not sent and produce warning `PT801`. For example,
current Claude models reject `temperature` and `topP`. On Claude models that support it, promptel
turns on Anthropic's server-side refusal fallback; set `PROMPTEL_ANTHROPIC_FALLBACK=0` to turn it off.

The mock provider never touches the network: for JSON output it returns the smallest answer that
matches the schema, otherwise `[mock <hash>]` followed by the prompt. `--mock-response` sets its
answer, for testing your own handling of bad output.

## Compiling to a Claude Agent Skill

`promptel compile ticket.prompt --target skill` writes `skills/<slug>/SKILL.md`:

- the frontmatter `name` is `meta.slug`, or the prompt name in kebab-case (`TicketTriage` becomes `ticket-triage`)
- the `description` is `meta.description` followed by "Use when ..." built from `meta.useWhen`
- the body has an Inputs table built from the params, the instructions (with `{name}` for each input), the steps and examples, and the output schema

It is checked against pruf's rules (the AgentSkillsPro skill checker) and gets the same 0-100 score.
If `pruf` is installed it runs too. To install the skill for Claude Code, copy the folder into
`.claude/skills/`, or compile straight there with `-o .claude/skills`.
Files promptel generated are overwritten on the next compile; other files need `--force`.

## MCP

```sh
claude mcp add promptel -- npx -y @agentskillspro/promptel mcp
codex mcp add promptel -- npx -y @agentskillspro/promptel mcp
```

The server offers tools `validate`, `render`, `run`, `convert`, `compile` and `guide`, each
returning the same envelope as the CLI (as structured content). `run` only uses the offline mock
model unless the server was started with `--allow-live`. Every valid prompt file under the
directory is also an MCP prompt, with its params as arguments; the server never reads or writes
outside its directory.

## AgentSkillsPro account (optional)

Only `share`, `shares` and `publish` need an account; everything else works offline.

```sh
promptel login            # prints a link and a code; approve it in the browser
promptel whoami --json
promptel share examples/support_ticket.prompt --json
promptel publish examples/support_ticket.prompt --dry-run --json
promptel logout
```

The login is stored in `<config dir>/agentskillspro/config.toml` (`~/.config` on Linux,
`~/Library/Application Support` on macOS, `%APPDATA%` on Windows; `ASP_CONFIG_DIR` overrides the
directory), the same file `asp`, `serum` and `skillsdbg` use: signing in with any of them signs in
all. A stored login is only ever sent to the server that issued it. In CI, set `ASP_API_KEY`
instead, or pipe a key to `promptel login --key-stdin`. `ASP_API_URL` points at another server.

Agents cannot click a link, so: run `promptel login --no-wait --json`, show the user `data.link`
and `data.userCode`, and after they approve run `promptel login --resume --json`. Never ask the
user to paste a key into the conversation.

## CI

Pin the version so a new release can't change your build:

```yaml
- uses: agentskillspro/promptel@v0.4.0      # runs the promptel bundled with this tag; no npm download
  with:
    path: prompts
    compile-skills: "true"                  # optional: also require compiled skills to score 80+
```

Or without the action, in any CI: `npx -y @agentskillspro/promptel@0.4.0 validate prompts --format github`
(exit code 1 fails the job; `--format github` turns errors into annotations on the pull request).

## Use with the AgentSkillsPro tools

- **pruf** checks the skill `compile` writes: `pruf check skills/<slug>`.
- **serum** ranks models on your prompt: `serum assess <battery> --cmd "promptel run p.prompt --stdin-param input --raw --model anthropic/claude-sonnet-5-5"`.
- **kungfu** serves compiled skills to your team after a security scan.
- **skillsdbg** shows what a compiled skill sends to the model.

## Error codes

Every error has a code, a hint and a docs link. `promptel explain --all` lists them all.

| Range | Area | Exit code |
|---|---|---|
| PT0xx | usage: files, flags, `--params` | 2 |
| PT1xx | syntax | 1 |
| PT2xx | types, references, constraints, output | 1 |
| PT3xx | params at render time | 1 |
| PT4xx | model providers | 3 |
| PT5xx | the model's answer vs. the output schema | 4 |
| PT6xx | skill compilation (mirrors pruf's rules) | 1, or 0 for warnings |
| PT7xx | AgentSkillsPro API | 3 |
| PT8xx | warnings | 0 |

The most common ones:

| Code | Meaning | Fix |
|---|---|---|
| PT101 | Unexpected token | Check the line and column; often a missing `}` |
| PT103 | Unknown section or key | See the "did you mean" hint |
| PT105 | Unsupported technique | Use chainOfThought or fewShot |
| PT106 | Removed feature (hooks, harmony, code) | Delete it; see the hint |
| PT203 | Undeclared reference | Declare the param or fix the spelling |
| PT301 | Missing required param | `--set name=value` |
| PT303 | Unknown param | Fix the spelling |
| PT401 | No provider configured | Set a provider key, or `--model mock` |
| PT502 | Answer does not match the schema | See `data.output` and the message |
| PT604 | Skill description does not say when to use it | Add `meta.useWhen` |

## Migrating from 0.3

- The command line changed: `promptel -f x.prompt -p openai --params '{...}'` is now
  `promptel run x.prompt --provider openai --params '{...}'`, and `--convert yaml` is `promptel convert x.prompt --to yaml`.
- `-k/--api-key` is gone: use the provider's environment variable.
- `hooks`, `harmony`, `code(...)` and every technique except chainOfThought and fewShot are
  rejected with an error, because 0.3 parsed them but never ran them. Move an expert persona
  into `context`.
- `meta { name: ... }` is now `title` (a warning, not an error). In YAML, `body` is a list of nodes
  and steps use `title` and `body`; the 0.3 shapes still load with warning `PT802`.
- `executePrompt()` now calls the model. It returns the parsed JSON for JSON output, and the text otherwise.
