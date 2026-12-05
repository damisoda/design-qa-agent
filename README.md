# Design QA Agent

DQA checks frontend implementations in Chromium, locates likely source files, and can propose and verify repairs in a disposable copy. The model runs locally through Ollama. You can use the CLI directly or connect a local MCP client over stdio.

[Korean documentation](README.ko.md) | [CLI reference](dqa/README.md) | [MCP and workflow documentation](docs/local-repair-architecture.md)

## Quick start

Install Node.js, Chromium, and Ollama. Start Ollama on `127.0.0.1:11434`. Set `DQA_CHROME` to your Chromium executable if DQA cannot find a cached Playwright Chromium installation.

From the repository root:

```sh
npm ci --prefix dqa
ollama pull qwen3.5:4b
node eval/fieldwork-service/prepare-repair.js
node dqa/cli.js local-repair --profile dqa/workflow/fieldwork.json --mode model
```

The example compares Figma exports with a local storefront fixture and tests user flows. DQA writes the report and, if a repair passes verification, the patch under `dqa/runs/<run-id>/`. The source project is left untouched during inspection and repair verification.

## Inspect your own project

Install the project's dependencies in its local checkout. To inspect its root screen at mobile and desktop widths:

```sh
node dqa/cli.js check --local /absolute/path/to/frontend --base none \
  --recipe local/home --widths 375x812,1024x900 --llm off
```

That command measures the rendered page. To compare against Figma, supply a design export and connect it to the correct route. To verify interactions whose expected outcome cannot be inferred from the screen, register a journey. [Screen discovery](docs/screen-discovery.md) | [Figma export plugin](figma-plugin/README.md)

## Connect over MCP

Use a local stdio MCP client with Python and the `mcp` SDK available in the same Python environment. Set the client command to that Python interpreter and pass the absolute path to `dqa/workflow/hermes_mcp.py` as its argument. Set `DQA_PROJECT_REGISTRY` to the absolute path of a JSON project registry. Start with `{}` and register a project through `dqa_connect`, or map a project ID to an existing DQA profile. Then use `dqa_start` and `dqa_status` to run and monitor verification. [Hermes setup and tool reference](docs/local-repair-architecture.md#hermes-프로필-설치와-운영)

This alpha is intended for supervised repair. Inspect the patch and the browser verification before applying it to a project.

[External alpha validation](docs/alpha-external-validation.md)
