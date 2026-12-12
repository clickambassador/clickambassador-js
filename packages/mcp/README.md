# @clickambassador/mcp

An MCP server for [Click Ambassador](https://clickambassador.com) over stdio: one tool per API operation, for
businesses and creators. Tool names are the operation ids with underscores (`campaigns_create`,
`creator_publications_submit`), the same as on the hosted server.

Click Ambassador also hosts the server at `https://clickambassador.com/api/mcp` (Streamable HTTP, Bearer token). Use
the hosted one when your client supports remote servers with a header; use this package when it does not, or when you
want `--read-only` / `--no-money`.

## Token

`CLICKAMBASSADOR_API_KEY` (`ca_org_...` for a business, `ca_cre_...` for a creator), or the profile stored by
`ca login` from [`@clickambassador/cli`](https://www.npmjs.com/package/@clickambassador/cli) when the variable is not
set.

## Options

| Option                         |                                                          |
| ------------------------------ | -------------------------------------------------------- |
| `--audience business\|creator` | Offer only this side's tools. Default: the token's side. |
| `--read-only`                  | Hide every tool that changes something.                  |
| `--no-money`                   | Hide every tool that moves money.                        |
| `--profile <name>`             | The CLI profile to take the token from.                  |
| `--base-url <url>`             | Default `https://clickambassador.com`.                   |

The server offers only the tools the token's scopes allow, and learns operations newer than this package from the
live index. Tools carry `readOnlyHint` / `destructiveHint` / `idempotentHint`; mutating tools accept
`idempotency_key`, and `dry_run` where the operation supports it. Failures come back as tool errors in the API's
envelope: `{"error":{"code","message","details"}}`.

## Claude Code

```sh
# hosted
claude mcp add --transport http clickambassador https://clickambassador.com/api/mcp --header "Authorization: Bearer $CLICKAMBASSADOR_API_KEY"
# this package
claude mcp add clickambassador --env CLICKAMBASSADOR_API_KEY=$CLICKAMBASSADOR_API_KEY -- npx -y @clickambassador/mcp --no-money
```

## Claude Desktop

`claude_desktop_config.json` (Settings, Developer, Edit Config). This package:

```json
{
  "mcpServers": {
    "clickambassador": {
      "command": "npx",
      "args": ["-y", "@clickambassador/mcp", "--read-only"],
      "env": { "CLICKAMBASSADOR_API_KEY": "ca_org_..." }
    }
  }
}
```

Hosted: add it under Settings, Connectors as a custom connector with the URL `https://clickambassador.com/api/mcp`
where your plan offers custom connectors with a token; otherwise use the block above.

## Cursor

`~/.cursor/mcp.json` or `.cursor/mcp.json` in a project:

```json
{
  "mcpServers": {
    "clickambassador-hosted": {
      "url": "https://clickambassador.com/api/mcp",
      "headers": { "Authorization": "Bearer ${env:CLICKAMBASSADOR_API_KEY}" }
    },
    "clickambassador": {
      "command": "npx",
      "args": ["-y", "@clickambassador/mcp"],
      "env": { "CLICKAMBASSADOR_API_KEY": "${env:CLICKAMBASSADOR_API_KEY}" }
    }
  }
}
```

Keep one of the two.

## VS Code

`.vscode/mcp.json`:

```json
{
  "inputs": [{ "id": "ca-token", "type": "promptString", "description": "Click Ambassador API token", "password": true }],
  "servers": {
    "clickambassador-hosted": {
      "type": "http",
      "url": "https://clickambassador.com/api/mcp",
      "headers": { "Authorization": "Bearer ${input:ca-token}" }
    },
    "clickambassador": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@clickambassador/mcp"],
      "env": { "CLICKAMBASSADOR_API_KEY": "${input:ca-token}" }
    }
  }
}
```

Keep one of the two.

## In code

```ts
import { createServer } from "@clickambassador/mcp";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

await createServer({ apiKey: process.env.CLICKAMBASSADOR_API_KEY, readOnly: true }).connect(new StdioServerTransport());
```

Generated from API document 1.0.0. [Docs](https://clickambassador.com/developers) ·
[Repository](https://github.com/clickambassador/clickambassador-js) · MIT
