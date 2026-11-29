#!/usr/bin/env python3
"""Git 提交/推送防密钥泄露扫描脚本（仅使用 Python 标准库）。

支持三种模式：
  --staged  扫描 Git 暂存区变更（供 pre-commit 钩子调用）
  --push    扫描即将推送到远程仓库的提交（供 pre-push 钩子调用）
  --repo    扫描仓库内所有已跟踪文件（供手工安全核查调用）
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Iterable

ZERO_SHA = "0" * 40

ALLOWED_ENV_TEMPLATES = {
    ".env.example",
    ".env.sample",
    ".env.template",
}

FORBIDDEN_BASENAMES = {
    "id_rsa",
    "id_ed25519",
    "id_ecdsa",
    "id_dsa",
}

FORBIDDEN_SUFFIXES = (
    ".secret.json",
    ".secrets.json",
    ".pem",
    ".key",
    ".p12",
    ".pfx",
)

IGNORE_MARKER = "secret-scan: ignore"

GENERIC_SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "私钥文件块",
        re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----"),
    ),
    (
        "大模型 API Key（sk-*）",
        re.compile(r"(?<![A-Za-z0-9_-])sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])"),
    ),
    (
        "Google API Key",
        re.compile(r"(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])"),
    ),
    (
        "GitHub Token",
        re.compile(r"(?<![A-Za-z0-9_-])(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})(?![A-Za-z0-9_-])"),
    ),
)

DEEPSEEK_ASSIGN_RE = re.compile(
    r"""(?<![A-Za-z0-9_])DEEPSEEK_API_KEY\s*[:=]\s*["']?([^"'\s#,;\\]+)["']?"""
)

PLACEHOLDER_TOKENS = (
    "example",
    "placeholder",
    "your_",
    "your-",
    "replace",
    "changeme",
    "dummy",
    "sample",
    "todo",
    "****",
    "<",
    ">",
    "${",
)


def _run_git(repo_root: Path, *args: str) -> str:
    proc = subprocess.run(
        ["git", "-C", str(repo_root), *args],
        capture_output=True,
        text=True,
        errors="replace",
        check=False,
    )
    if proc.returncode != 0:
        return ""
    return proc.stdout


def resolve_repo_root(explicit: str | None = None) -> Path:
    if explicit:
        return Path(explicit).resolve()
    out = _run_git(Path.cwd(), "rev-parse", "--show-toplevel").strip()
    if out:
        return Path(out).resolve()
    return Path(__file__).resolve().parents[1]


def _mask_token(value: str) -> str:
    clean = value.strip()
    if len(clean) <= 8:
        return "****"
    return f"{clean[:4]}****{clean[-4:]}"


def _is_placeholder_value(value: str) -> bool:
    clean = value.strip().strip("\"'")
    if len(clean) < 8:
        return True
    low = clean.lower()
    if low in {"none", "null", "true", "false", "empty", "unset", "deepseek_api_key"}:
        return True
    if clean.startswith("$") or (clean.startswith("{") and "}" in clean):
        return True
    return any(tok in low for tok in PLACEHOLDER_TOKENS)


def is_forbidden_path(rel_path: str) -> str | None:
    """检查路径是否属于禁止进入 Git 仓库的本地密钥/环境文件。"""
    norm = rel_path.replace("\\", "/").lstrip("./")
    parts = [p for p in norm.split("/") if p]
    if not parts:
        return None
    if ".local" in parts:
        return "禁止提交 .local/ 本地数据与密钥目录"
    basename = parts[-1]
    base_low = basename.lower()
    if base_low in ALLOWED_ENV_TEMPLATES:
        return None
    if base_low == ".env" or base_low.startswith(".env."):
        return "禁止提交本地环境变量文件（.env / .env.*）"
    if "llm_secrets" in base_low:
        return "禁止提交模型密钥文件（llm_secrets）"
    if base_low in FORBIDDEN_BASENAMES or base_low.endswith(FORBIDDEN_SUFFIXES):
        return f"禁止提交敏感凭据或私钥文件（{basename}）"
    return None


def collect_local_secrets(repo_root: Path) -> list[str]:
    """收集本机已配置的真实密钥原值用于精确比对（绝不在任何输出中打印原值）。"""
    found: set[str] = set()

    # 1. 运营后台本机密钥文件
    secret_file = repo_root / ".local" / "llm_secrets.json"
    if secret_file.is_file():
        try:
            data = json.loads(secret_file.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                val = str(data.get("api_key") or "").strip()
                if len(val) >= 8:
                    found.add(val)
        except (OSError, json.JSONDecodeError):
            pass

    # 2. 项目根目录 .env 中的密钥项
    env_file = repo_root / ".env"
    if env_file.is_file():
        try:
            for raw_line in env_file.read_text(encoding="utf-8", errors="replace").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, raw_val = line.partition("=")
                key_name = key.strip().upper()
                val = raw_val.strip().strip("\"'")
                if any(key_name.endswith(sfx) for sfx in ("_KEY", "_SECRET", "_TOKEN", "_PASSWORD")):
                    if len(val) >= 8 and not _is_placeholder_value(val):
                        found.add(val)
        except OSError:
            pass

    # 3. 当前进程环境变量 DEEPSEEK_API_KEY
    env_key = (os.environ.get("DEEPSEEK_API_KEY") or "").strip()
    if len(env_key) >= 8 and not _is_placeholder_value(env_key):
        found.add(env_key)

    return sorted(found, key=len, reverse=True)


def scan_line(
    line: str,
    *,
    local_secrets: list[str],
) -> list[tuple[str, str]]:
    """扫描单行文本，返回 [(规则名, 脱敏提示)]。"""
    hits: list[tuple[str, str]] = []

    # 精确匹配本机真实密钥：最高优先级，不可通过 ignore 注释跳过
    for sec in local_secrets:
        if sec in line:
            hits.append(("命中本机真实密钥原值", _mask_token(sec)))
            return hits

    if IGNORE_MARKER in line:
        return hits

    for rule_name, pattern in GENERIC_SECRET_PATTERNS:
        m = pattern.search(line)
        if m:
            hits.append((rule_name, _mask_token(m.group(0))))

    m_assign = DEEPSEEK_ASSIGN_RE.search(line)
    if m_assign:
        val = m_assign.group(1)
        if not _is_placeholder_value(val):
            hits.append(("疑似硬编码 DEEPSEEK_API_KEY", _mask_token(val)))

    return hits


def parse_unified_diff_added_lines(diff_text: str) -> Iterable[tuple[str, int, str]]:
    """从 `git diff --unified=0` 输出中提取 (文件路径, 目标行号, 新增行内容)。"""
    current_file = ""
    current_line = 0
    hunk_re = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")

    for raw in diff_text.splitlines():
        if raw.startswith("+++ b/"):
            current_file = raw[6:].strip()
            continue
        if raw.startswith("+++ "):
            current_file = ""
            continue
        m = hunk_re.match(raw)
        if m:
            current_line = int(m.group(1))
            continue
        if not current_file:
            continue
        if raw.startswith("+") and not raw.startswith("+++"):
            yield current_file, current_line, raw[1:]
            current_line += 1


def scan_staged(repo_root: Path, local_secrets: list[str]) -> list[str]:
    findings: list[str] = []
    names = _run_git(repo_root, "diff", "--cached", "--name-only", "--diff-filter=ACMR").splitlines()
    for path in names:
        path = path.strip()
        if not path:
            continue
        reason = is_forbidden_path(path)
        if reason:
            findings.append(f"[暂存区文件] {path}: {reason}")

    diff_text = _run_git(repo_root, "diff", "--cached", "--unified=0", "--no-color", "--diff-filter=ACMR")
    for path, lineno, content in parse_unified_diff_added_lines(diff_text):
        if "\x00" in content:
            continue
        for rule_name, masked in scan_line(content, local_secrets=local_secrets):
            findings.append(f"[暂存区内容] {path}:{lineno} -> {rule_name}（脱敏预览：{masked}）")
    return findings


def _collect_push_commits(repo_root: Path, stdin_lines: list[str]) -> list[str]:
    commits: list[str] = []
    seen: set[str] = set()

    def add_rev_list(*rev_args: str) -> None:
        for sha in _run_git(repo_root, "rev-list", *rev_args).splitlines():
            sha = sha.strip()
            if sha and sha not in seen:
                seen.add(sha)
                commits.append(sha)

    parsed_any = False
    for line in stdin_lines:
        parts = line.strip().split()
        if len(parts) < 4:
            continue
        parsed_any = True
        _local_ref, local_sha, _remote_ref, remote_sha = parts[:4]
        if local_sha == ZERO_SHA:
            continue
        if remote_sha == ZERO_SHA:
            add_rev_list(local_sha, "--not", "--remotes")
        else:
            add_rev_list(f"{remote_sha}..{local_sha}")

    if not parsed_any:
        add_rev_list("HEAD", "--not", "--remotes")
    return commits


def scan_push(repo_root: Path, local_secrets: list[str], stdin_lines: list[str]) -> list[str]:
    findings: list[str] = []
    commits = _collect_push_commits(repo_root, stdin_lines)
    for sha in commits:
        short_sha = sha[:8]
        files = _run_git(
            repo_root,
            "diff-tree",
            "--no-commit-id",
            "--name-only",
            "-r",
            "--root",
            "--diff-filter=ACMR",
            sha,
        ).splitlines()
        for path in files:
            path = path.strip()
            if not path:
                continue
            reason = is_forbidden_path(path)
            if reason:
                findings.append(f"[待推送提交 {short_sha}] {path}: {reason}")

        diff_text = _run_git(
            repo_root,
            "show",
            "--format=",
            "--unified=0",
            "--no-color",
            "--diff-filter=ACMR",
            sha,
        )
        for path, lineno, content in parse_unified_diff_added_lines(diff_text):
            if "\x00" in content:
                continue
            for rule_name, masked in scan_line(content, local_secrets=local_secrets):
                findings.append(f"[待推送提交 {short_sha}] {path}:{lineno} -> {rule_name}（脱敏预览：{masked}）")
    return findings


def scan_repo(repo_root: Path, local_secrets: list[str]) -> list[str]:
    findings: list[str] = []
    tracked = _run_git(repo_root, "ls-files").splitlines()
    for rel in tracked:
        rel = rel.strip()
        if not rel:
            continue
        reason = is_forbidden_path(rel)
        if reason:
            findings.append(f"[已跟踪文件] {rel}: {reason}")
            continue
        full = repo_root / rel
        if not full.is_file():
            continue
        try:
            raw_bytes = full.read_bytes()
        except OSError:
            continue
        if b"\x00" in raw_bytes[:4096]:
            continue
        for lineno, line in enumerate(raw_bytes.decode("utf-8", errors="replace").splitlines(), start=1):
            for rule_name, masked in scan_line(line, local_secrets=local_secrets):
                findings.append(f"[已跟踪内容] {rel}:{lineno} -> {rule_name}（脱敏预览：{masked}）")
    return findings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="检查待提交/待推送内容是否包含模型密钥或敏感文件")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--staged", action="store_true", help="扫描 Git 暂存区（pre-commit）")
    mode.add_argument("--push", action="store_true", help="扫描待推送提交（pre-push）")
    mode.add_argument("--repo", action="store_true", help="扫描所有已跟踪文件")
    parser.add_argument("--repo-dir", default=None, help="指定 Git 仓库目录（默认自动检测）")
    args = parser.parse_args(argv)

    repo_root = resolve_repo_root(args.repo_dir)
    local_secrets = collect_local_secrets(repo_root)

    if args.staged:
        findings = scan_staged(repo_root, local_secrets)
        stage_label = "提交（pre-commit）"
    elif args.push:
        stdin_lines = [] if sys.stdin.isatty() else sys.stdin.read().splitlines()
        findings = scan_push(repo_root, local_secrets, stdin_lines)
        stage_label = "推送（pre-push）"
    else:
        findings = scan_repo(repo_root, local_secrets)
        stage_label = "仓库全量审计"

    if findings:
        sys.stderr.write(f"\n[安全拦截] {stage_label}检测到敏感密钥或禁止提交的文件，操作已中止：\n")
        for item in findings:
            sys.stderr.write(f"  - {item}\n")
        sys.stderr.write(
            "\n处理建议：\n"
            "  1. 模型密钥请仅通过运营后台「模型与密钥配置」（存入 .local/llm_secrets.json）或本机 .env 配置。\n"
            "  2. 若误暂存了密钥文件，请执行：git reset HEAD <文件路径>\n"
            "  3. 若密钥已被写入某条历史提交，请在推送前移除该密钥内容。\n\n"
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
