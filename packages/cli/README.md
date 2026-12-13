# @clickambassador/cli

The [Click Ambassador](https://clickambassador.com) command line, for businesses and creators: every API operation as
a command, device login, profiles, campaigns as code, an MCP server. Node 20+.

```sh
npm install -g @clickambassador/cli     # installs `ca` and `clickambassador`
ca login                                # business; `ca login --audience creator` for a creator
ca whoami
```

## Operations

Every operation is a command: its id with spaces for dots. Path parameters are words or flags, everything else is a
flag named after the field (`--campaign-id`, or `--campaign` for short).

```sh
ca campaigns list --status active
ca campaigns get <id>
ca campaigns create --name "Summer clips" --type clipping --platforms tiktok,youtube --budget-cents 500000
ca creator publications submit --campaign <id> --social-account <id> --url https://www.tiktok.com/@you/video/123
ca call campaigns.create --data @campaign.json        # by id, input as JSON (a file, text, or - for stdin)
ca ops                                                # every operation; ca ops fund --money --audience business
ca campaigns --help                                   # a resource's commands; ca campaigns fund --help for one
```

Operations added to the API after this version was released work too: the CLI reads the live operations index when it
meets a command it does not know (inputs then go by flag name, or `--data`).

| Option                        |                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `--json`, `--table`           | Output format. Default: a table in a terminal, JSON when piped.                                     |
| `--jq <path>`                 | Print one path of the answer: `.data[].id`, `.pagination.total`. Paths only; pipe to `jq` for more. |
| `--fields a,b`                | Only these fields of each item.                                                                     |
| `--all`                       | Follow pagination and return every item.                                                            |
| `--dry-run`                   | Validate and answer as the real call would, changing nothing (where the operation supports it).     |
| `--idempotency-key <key>`     | Make a retry of this call safe. Generated when omitted.                                             |
| `--yes`, `-y`                 | Do not ask before a destructive or money-moving operation.                                          |
| `--csv`                       | Ask for CSV where the operation offers it.                                                          |
| `--profile <name>`            | Use this stored profile.                                                                            |
| `--base-url <url>`, `--quiet` |                                                                                                     |

## Signing in

`ca login` prints a code and a URL, opens the browser when it can, waits for your approval at
https://clickambassador.com/device and stores the token in `~/.config/clickambassador/config.json`
(`%APPDATA%\clickambassador` on Windows; `CLICKAMBASSADOR_CONFIG_DIR` overrides), readable by you only (mode 0600).

```sh
ca login --audience creator
ca login --profile acme --scopes campaigns:read,analytics:read
ca login --read-only                         # every :read scope
ca login --scopes '*' --spend-cap 50000      # may move money, at most 500.00 a day
ca profiles                                  # list; ca profiles use acme
ca logout --profile acme
```

Without `--scopes`, the token gets every scope of its side except `money:write`. `--spend-cap` is a condition: the
person approving sets the cap, and a money-moving token approved without a cap that low is not stored.

`CLICKAMBASSADOR_API_KEY` is used when set and no `--profile` is named.

With an account token (`ca_acc_...`), `ca organizations list` and `ca organizations create --name "Acme"` work as they
are; every other command names the organization with `--org <id>` or `CLICKAMBASSADOR_ORGANIZATION_ID`.

## Campaigns as code

```yaml
# campaigns.yaml
campaigns:
  - name: Summer clips # matched by name among campaigns that have not ended, or by `id:`
    type: clipping # needed to create
    platforms: [tiktok, youtube]
    budgetCents: 500000
    config: { cpmCents: 300, holdDays: 7 }
```

```sh
ca plan -f campaigns.yaml         # what would change; changes nothing
ca apply -f campaigns.yaml        # shows the plan, asks, then creates or updates
ca apply -f campaigns.yaml --yes  # for scripts; --dry-run stops after the plan
```

Each change carries an Idempotency-Key derived from what it does, so running the same apply again after a lost answer
repeats nothing. The fields are those of `campaigns.create`; funding and publishing stay explicit commands.

## For scripts and agents

- Never prompts when stdin is not a terminal or `CI` is set: a destructive or money-moving operation without `--yes`
  exits 11.
- Output is JSON when piped. A failure is one JSON line, the last on stderr:
  `{"error":{"code","message","details","status","requestId"}}`.
- Exit codes: 0 ok, 1 internal, 2 usage, 3 unauthorized, 4 forbidden, 5 not found, 6 invalid, 7 conflict, 8 rate
  limited, 9 unsupported, 10 network, 11 confirmation needed.
- `ca doctor` checks reachability, the clock, the token, its scopes, money limits and the rate limit.
- `ca mcp [--audience business|creator] [--read-only] [--no-money]` starts the
  [MCP server](https://www.npmjs.com/package/@clickambassador/mcp) on stdio with the stored token.
- `eval "$(ca completion zsh)"` (or `bash`, `fish`) for completion.

Generated from API document 1.0.0. [Docs](https://clickambassador.com/developers) ·
[Repository](https://github.com/clickambassador/clickambassador-js) · MIT
