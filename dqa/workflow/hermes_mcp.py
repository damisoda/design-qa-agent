"""Hermes stdio adapter for the local DQA workflow."""
import asyncio
from hashlib import sha256
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
import re
import shutil
import subprocess
import threading
from uuid import uuid4

from mcp import types
from mcp.server import Server
from mcp.server.stdio import stdio_server

DQA = Path(__file__).resolve().parents[1]
REGISTRY = Path(os.environ["DQA_PROJECT_REGISTRY"]).resolve(strict=True)
NODE = shutil.which("node")
if not NODE:
    raise RuntimeError("Node.js must be on the MCP server PATH")

MODES = ("inspect", "rules", "model", "hybrid")
MODEL = os.environ.get("DQA_MCP_MODEL", "qwen3.5:4b")
PROFILE_DIR = DQA / "state" / "mcp-projects" / sha256(os.fsencode(REGISTRY)).hexdigest()[:16]
PROJECT_ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,59}")


class SetupError(ValueError):
    """An actionable setup problem that can be shown in chat."""


def config() -> dict:
    return json.loads(REGISTRY.read_text(encoding="utf-8"))


def dqa_projects() -> list[str]:
    """List DQA project IDs registered by the local operator."""
    connected = {f.stem for f in PROFILE_DIR.glob("*.json") if PROJECT_ID.fullmatch(f.stem)}
    return sorted(set(config()) | connected)


def setup(action: str, payload: dict) -> dict:
    process = subprocess.run(
        [NODE, str(DQA / "workflow" / "mcp-setup.js"), action],
        cwd=DQA, input=json.dumps(payload), capture_output=True, text=True,
        timeout=75 if action == "refresh-all" else 20,
    )
    result = json.loads(process.stdout)
    if process.returncode:
        raise SetupError(result.get("error", "DQA could not connect the project."))
    return result


def dqa_options(local: str | None = None) -> dict:
    """Discover screen routes and imported Figma frames. If no frame is available, use the DQA export plugin in Figma first. Does not build the frontend."""
    return setup("options", {"local": local} if local is not None else {})


def dqa_connect(project: str, local: str, screens: list[dict] | None = None, verification_scripts: list[str] | None = None, design_required: bool = True) -> dict:
    """Save a local project profile. Use imported Figma IDs for design checks. With design_required false, screens may omit a design and can be discovered from concrete frontend routes if omitted."""
    if not PROJECT_ID.fullmatch(project):
        raise SetupError("Use a project ID of up to 60 lowercase letters, digits, hyphens or underscores.")
    if project in config():
        raise SetupError("This project ID belongs to a manually registered profile. Choose another ID.")
    profile_path = PROFILE_DIR / (project + ".json")
    if verification_scripts is None and profile_path.is_file():
        verification_scripts = json.loads(profile_path.read_text(encoding="utf-8")).get("verification_scripts")
    payload = {"local": local, "screens": screens, "model": MODEL, "design_required": design_required}
    if verification_scripts is not None:
        payload["verification_scripts"] = verification_scripts
    profile = setup("connect", payload)
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=PROFILE_DIR, delete=False) as stream:
        json.dump(profile, stream, ensure_ascii=False)
        temp = Path(stream.name)
    try:
        temp.replace(profile_path)
    finally:
        temp.unlink(missing_ok=True)
    return {
        "project": project, "connected_screens": len(profile["recipes"]),
        "suggested_mode": "inspect", "verification_scripts": profile.get("verification_scripts", []),
        "connected_designs": len(profile["designs"]),
    }


def project_profile(project: str) -> Path:
    registry_profile = config().get(project)
    if isinstance(registry_profile, str):
        return (REGISTRY.parent / registry_profile).resolve(strict=True)
    if PROJECT_ID.fullmatch(project):
        profile = PROFILE_DIR / (project + ".json")
        if profile.is_file():
            return profile
    raise SetupError("Project not found. Use dqa_projects or connect it with dqa_connect.")


def start_profile(project: str, mode: str, profile: Path | dict, scope: dict | None = None) -> dict:
    if mode not in MODES:
        raise ValueError("Unknown repair mode")
    run_id = "repair-" + str(uuid4())
    run = DQA / "runs" / run_id
    run.mkdir(parents=True, exist_ok=False)
    if isinstance(profile, dict):
        fresh_profile = run / "figma-profile.json"
        fresh_profile.write_text(json.dumps(profile, ensure_ascii=False), encoding="utf-8")
        profile = fresh_profile
    env = {key: os.environ[key] for key in ("PATH", "HOME", "LANG", "TMPDIR", "DQA_CHROME", "DQA_DESIGNS_DIR") if key in os.environ}
    with (run / "launcher.log").open("wb") as log:
        child = subprocess.Popen(
            [NODE, str(DQA / "cli.js"), "local-repair", "--profile", str(profile), "--mode", mode, "--run-id", run_id],
            cwd=DQA, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
            start_new_session=True,
        )
    threading.Thread(target=child.wait, daemon=True).start()
    launch = {"pid": child.pid, "project": project}
    result = {"run_id": run_id, "state": "queued", "project": project}
    if scope is not None:
        launch["figma_scope"] = result["figma_scope"] = scope
    (run / "mcp-launch.json").write_text(json.dumps(launch, ensure_ascii=False), encoding="utf-8")
    return result


def dqa_start(project: str, mode: str = "hybrid") -> dict:
    """Start a local DQA check from saved Figma snapshots. For a fresh project-wide check use dqa_check_all."""
    return start_profile(project, mode, project_profile(project))


def dqa_check_all(project: str, mode: str = "inspect", use_current_page: bool = False) -> dict:
    """Inspect all connected screens with fresh Figma exports in one run. Report unmapped frames when the page inventory is available. Set use_current_page only if the user confirms the open Figma page is the intended one."""
    if mode not in MODES:
        raise ValueError("Unknown repair mode")
    fresh = setup("refresh-all", {"profile": str(project_profile(project)), "use_current_page": use_current_page})
    return start_profile(project, mode, fresh["profile"], fresh["scope"])


def dqa_import_figma_mcp(snapshot_path: str) -> dict:
    """Import a local snapshot exported by the authorized Figma MCP client. The JSON contains key, name, and frames with DQA spec and base64 PNG pairs."""
    return setup("import-figma-mcp", {"snapshot_path": snapshot_path})


def dqa_review_links(figma_url: str, github_url: str, mode: str = "model",
                     publish: bool = False, app_dir: str | None = None,
                     mappings: dict[str, str] | None = None) -> dict:
    """Compare Figma screens against a GitHub repository and validate local model edits. Run only on repositories the user asks you to build locally. Set publish only when the user explicitly asks to post a draft PR to this repository. Use dqa_status to read progress, unmatched frames, and the draft PR URL."""
    settings = {
        "figma_url": figma_url, "github_url": github_url, "mode": mode,
        "publish": publish, "app_dir": app_dir, "mappings": mappings,
    }
    return setup("review-links", settings)


def dqa_status(run_id: str) -> dict:
    """Read status and verification counts for a local DQA repair run."""
    if not re.fullmatch(r"repair-[a-f0-9-]{36}", run_id):
        raise ValueError("Invalid run ID")
    run = DQA / "runs" / run_id
    if (run / "linked-review.json").is_file():
        result = setup("review-link-status", {"run_id": run_id})
        if result.get("review_url"):
            result["review_url"] = "http://127.0.0.1:8792/" + result["review_url"]
        if result.get("report_url"):
            result["report_url"] = "http://127.0.0.1:8792" + result["report_url"]
        return result
    job_file = run / "local-repair.json"
    launch_file = run / "mcp-launch.json"
    launch = json.loads(launch_file.read_text(encoding="utf-8")) if launch_file.is_file() else {}
    scope = {"figma_scope": launch["figma_scope"]} if "figma_scope" in launch else {}
    if not job_file.is_file():
        if not launch:
            raise SetupError("DQA run not found.")
        try:
            os.kill(launch["pid"], 0)
        except ProcessLookupError:
            return {"run_id": run_id, "state": "failed", "error": "DQA did not start. Check launcher.log locally.", **scope}
        return {"run_id": run_id, "state": "queued", **scope}
    completed = subprocess.run(
        [NODE, str(DQA / "cli.js"), "repair-status", "--run", run_id],
        cwd=DQA, capture_output=True, text=True, check=True, timeout=10,
    )
    job = json.loads(completed.stdout)
    # Keep paths, source, screenshots and fixture bodies on disk.
    keys = ("run_id", "state", "mode", "frames", "before", "fixed", "candidate_fixed", "regressions", "journeys", "model", "model_repairs", "rule_repairs", "project_checks", "last", "artifacts", "form_exploration")
    result = {key: job[key] for key in keys if key in job}
    result.update(scope)
    result["report_url"] = f"http://127.0.0.1:8792/reports/{run_id}"
    if job["state"] in ("inspected", "verified", "unresolved", "clean"):
        result["review_url"] = f"http://127.0.0.1:8792/#/runs/{run_id}"
    if job["state"] == "inspected":
        summary = json.loads((run / "summary.json").read_text(encoding="utf-8"))
        result["findings"] = [
            {key: row[key] for key in ("id", "screen", "rule", "rule_name", "labels", "cause") if key in row}
            for row in summary["defects"][:12]
        ]
    if job.get("error"):
        result["error"] = "Check local-repair.json and launcher.log locally."
    return result


FUNCTIONS = {f.__name__: f for f in (dqa_projects, dqa_options, dqa_connect, dqa_start, dqa_check_all, dqa_import_figma_mcp, dqa_review_links, dqa_status)}
INPUTS = {
    "dqa_projects": {"properties": {}},
    "dqa_options": {"properties": {"local": {"type": "string"}}},
    "dqa_connect": {
        "properties": {
            "project": {"type": "string"},
            "local": {"type": "string"},
            "design_required": {"type": "boolean", "default": True},
            "verification_scripts": {"type": "array", "maxItems": 8, "uniqueItems": True, "items": {"type": "string"}},
            "screens": {"type": "array", "minItems": 1, "maxItems": 20, "items": {
                "type": "object", "additionalProperties": False,
                "properties": {"path": {"type": "string"}, "design": {"type": "string"}},
                "required": ["path"],
            }},
        },
        "required": ["project", "local"],
    },
    "dqa_start": {
        "properties": {"project": {"type": "string"}, "mode": {"type": "string", "enum": MODES}},
        "required": ["project"],
    },
    "dqa_check_all": {
        "properties": {
            "project": {"type": "string"}, "mode": {"type": "string", "enum": MODES},
            "use_current_page": {"type": "boolean"},
        },
        "required": ["project"],
    },
    "dqa_import_figma_mcp": {
        "properties": {"snapshot_path": {"type": "string"}},
        "required": ["snapshot_path"],
    },
    "dqa_review_links": {
        "properties": {
            "figma_url": {"type": "string"},
            "github_url": {"type": "string"},
            "mode": {"type": "string", "enum": ["inspect", "model", "hybrid"], "default": "model"},
            "publish": {"type": "boolean", "default": False},
            "app_dir": {"type": "string"},
            "mappings": {"type": "object", "additionalProperties": {"type": "string"}},
        },
        "required": ["figma_url", "github_url"],
    },
    "dqa_status": {"properties": {"run_id": {"type": "string"}}, "required": ["run_id"]},
}


async def list_tools(_context, _params):
    return types.ListToolsResult(tools=[
        types.Tool(
            name=name, description=fn.__doc__,
            inputSchema={"type": "object", "additionalProperties": False, **INPUTS[name]},
        )
        for name, fn in FUNCTIONS.items()
    ])


async def call_tool(_context, params):
    try:
        fn = FUNCTIONS.get(params.name)
        if fn is None:
            raise ValueError("Unknown DQA tool")
        output = await asyncio.to_thread(fn, **(params.arguments or {}))
        data = {"projects": output} if isinstance(output, list) else output
        return types.CallToolResult(
            content=[types.TextContent(type="text", text=json.dumps(data, ensure_ascii=False))],
            structuredContent=data,
        )
    except SetupError as error:
        return types.CallToolResult(
            isError=True,
            content=[types.TextContent(type="text", text=str(error))],
        )
    except (OSError, ValueError, TypeError, subprocess.SubprocessError):
        return types.CallToolResult(
            isError=True,
            content=[types.TextContent(type="text", text="DQA could not complete the tool call. Check the project ID or run ID.")],
        )


async def main():
    server = Server("dqa-local", version="0.2", on_list_tools=list_tools, on_call_tool=call_tool)
    async with stdio_server() as (reader, writer):
        await server.run(reader, writer, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main())
