"""Security regression tests for the SPA catch-all route (P1.1: path traversal fix).

Before the fix, ``GET /..%2F..%2FREADME.md`` returned files outside frontend/dist because
Starlette decodes %2F inside the ``{path:path}`` parameter and the route joined it onto dist
without a containment check. These tests use an isolated, temporary frontend build with
secret files next to it, so they run with or without a real ``frontend/dist``.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import main

SECRET = "TOP-SECRET-MARKER-7f3a"  # content of every file that must never be served
INDEX = "<!doctype html><title>spa-index</title>"


def _link(link: Path, target: Path) -> None:
    """Symlink, falling back to an NTFS junction for directories (no privilege needed on Windows)."""
    try:
        os.symlink(target, link, target_is_directory=target.is_dir())
    except OSError:
        if sys.platform == "win32" and target.is_dir():
            import _winapi
            _winapi.CreateJunction(str(target), str(link))
        else:
            pytest.skip(f"cannot create links here: {link.name}")


@pytest.fixture(scope="module")
def site(tmp_path_factory) -> Path:
    """tmp/                       <- outside the build: secrets live here
         secret.env, backend/.env, backend/optifact.db, artifacts/server.log
         dist/ index.html, favicon.svg, file name.txt, assets/app-1a2b.js
               leak.txt -> ../secret.env      (file symlink escape)
               escape/  -> ..                 (directory symlink / junction escape)
               assets/up -> ../..             (escape inside the StaticFiles mount)
               inner.txt -> favicon.svg       (symlink that stays inside: allowed)
    """
    root = tmp_path_factory.mktemp("site")
    for rel in ("secret.env", "backend/.env", "backend/optifact.db", "artifacts/server.log"):
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text(SECRET, encoding="utf-8")
    dist = root / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(INDEX, encoding="utf-8")
    (dist / "favicon.svg").write_text("<svg/>", encoding="utf-8")
    (dist / "file name.txt").write_text("spaced", encoding="utf-8")
    (dist / "assets" / "app-1a2b.js").write_text("console.log(1)", encoding="utf-8")
    _link(dist / "leak.txt", root / "secret.env")
    _link(dist / "escape", root)
    _link(dist / "assets" / "up", root)
    _link(dist / "inner.txt", dist / "favicon.svg")
    return root


@pytest.fixture(scope="module")
def client(site) -> TestClient:
    application = FastAPI()

    @application.get("/api/ping")
    def ping() -> dict:
        return {"ok": True}

    main.install_spa(application, site / "dist")
    return TestClient(application)


# ----------------------------------------------------------------------------- legitimate behaviour
@pytest.mark.parametrize("url, status, body", [
    ("/", 200, INDEX),                              # app shell
    ("/missions", 200, INDEX),                      # client-side routes fall back to index.html
    ("/missions/MSN-1a2b3c4d5e/trace", 200, INDEX),
    ("/plans/PLN-1a2b3c4d5e?tab=kpis", 200, INDEX),
    ("/no-such-page.html", 200, INDEX),             # missing route keeps the SPA fallback
    ("/favicon.svg", 200, "<svg/>"),                # top-level static file
    ("/file%20name.txt", 200, "spaced"),            # legitimately encoded file name
    ("/inner.txt", 200, "<svg/>"),                  # symlink that stays inside dist
    ("/assets/app-1a2b.js", 200, "console.log(1)"),  # hashed asset via StaticFiles
    ("/api/ping", 200, '{"ok":true}'),              # API routes still win over the catch-all
])
def test_legitimate_frontend_requests(client, url, status, body):
    r = client.get(url)
    assert (r.status_code, r.text) == (status, body)


def test_missing_asset_is_404_not_index(client):
    r = client.get("/assets/missing-0000.js")
    assert r.status_code == 404 and INDEX not in r.text


# ----------------------------------------------------------------------------- attacks over HTTP
TRAVERSALS = [
    "/..%2Fsecret.env",                               # the original exploit shape
    "/..%2F..%2Fsecret.env",
    "/..%2Fbackend%2F.env",
    "/..%2Fbackend%2Foptifact.db",
    "/..%2Fartifacts%2Fserver.log",
    "/%2E%2E%2Fsecret.env",                           # encoded dots
    "/%2e%2e/secret.env",
    "/favicon.svg%2F..%2F..%2Fsecret.env",            # traversal after a real file
    "/assets%2F..%2F..%2Fsecret.env",                 # encoded slash bypasses the /assets mount
    "/%252e%252e%252fsecret.env",                     # double-encoded
    "/..%252Fsecret.env",
    "/%25252e%25252e%25252fsecret.env",               # triple-encoded
    "/..%5Csecret.env",                               # Windows backslash
    "/..%5C..%5Csecret.env",
    "/%5C%5C127.0.0.1%5Cc$%5Cwindows%5Cwin.ini",      # UNC path
    "/C:%5CWindows%5Cwin.ini",                        # drive-absolute
    "/C:/Windows/win.ini",
    "/%2Fetc%2Fpasswd",                               # POSIX absolute
    "/index.html%00.js",                              # NUL byte
    "/..%00/secret.env",
    "/leak.txt",                                      # file symlink escape
    "/escape/secret.env",                             # directory symlink / junction escape
    "/escape/backend/.env",
]


@pytest.mark.parametrize("url", TRAVERSALS)
def test_traversal_is_refused(client, url):
    r = client.get(url)
    assert SECRET not in r.text
    assert r.status_code == 404 and r.json() == {"detail": "Not Found"}, (r.status_code, r.text[:80])


@pytest.mark.parametrize("url", ["/assets/up/secret.env", "/assets/..%2F..%2Fsecret.env",
                                 "/assets/%2e%2e/%2e%2e/secret.env", "/assets/..%5C..%5Csecret.env"])
def test_traversal_through_assets_mount_is_refused(client, url):
    r = client.get(url)
    assert SECRET not in r.text and r.status_code == 404


def test_absolute_path_to_secret_is_refused(client, site):
    absolute = (site / "secret.env").as_posix()  # e.g. C:/Users/.../secret.env or /tmp/.../secret.env
    for url in ("/" + absolute.replace("/", "%2F"), "/" + absolute):
        r = client.get(url)
        assert SECRET not in r.text and r.status_code == 404, url


# ----------------------------------------------------------------------------- resolver unit tests
@pytest.mark.parametrize("path", [
    "..", "../secret.env", "a/../../secret.env", "assets/../index.html",  # any '..' segment
    "%2e%2e/secret.env", "%252e%252e%252fsecret.env", "..%2fsecret.env",
    "%2525252e%2525252e",                                                  # still encoded after 4 rounds
    "..\\secret.env", "assets\\app.js", "/etc/passwd", "//server/share/x",
    "C:/Windows/win.ini", "C:secret.env", "\\\\?\\C:\\Windows", "index.html::$DATA",
    "a\x00b", "index.html\x00", "a\nb", "a\x7fb",
])
def test_resolver_rejects_unsafe_paths(site, path):
    with pytest.raises(ValueError):
        main.resolve_spa_file(site / "dist", path)


@pytest.mark.parametrize("path, expected", [
    ("", None), ("missions/MSN-1", None), ("no-such.css", None), ("assets", None),
    ("favicon.svg", "favicon.svg"), ("assets/app-1a2b.js", "assets/app-1a2b.js"),
    ("file name.txt", "file name.txt"), ("100%.txt", None),
])
def test_resolver_serves_only_real_files_inside_dist(site, path, expected):
    got = main.resolve_spa_file(site / "dist", path)
    root = (site / "dist").resolve()
    assert got == (None if expected is None else root / expected)
    if got is not None:
        assert got.is_relative_to(root) and got.is_file()


# ----------------------------------------------------------------------------- the real application
real_dist = pytest.mark.skipif(not main._dist.exists(), reason="frontend/dist not built")


@real_dist
@pytest.mark.parametrize("url", [
    "/..%2F..%2FREADME.md",                      # the exploit reported against b7be30e
    "/%2E%2E/%2E%2E/README.md",
    "/..%2Fbackend%2Fapp%2Fconfig.py",
    "/..%2F..%2Fbackend%2Foptifact.db",
    "/..%2F..%2Fartifacts%2Fserver.log",
    "/..%2F..%2F.gitignore",
    "/..%252F..%252FREADME.md",
    "/..%5C..%5CREADME.md",
])
def test_real_app_refuses_repository_files(api_client, url):
    r = api_client.get(url)
    assert r.status_code == 404 and r.json() == {"detail": "Not Found"}
    assert "OPTIFACT" not in r.text


@real_dist
def test_real_app_serves_frontend_docs_and_api(api_client):
    index = (main._dist / "index.html").read_text(encoding="utf-8")
    for url in ("/", "/missions", "/plans/PLN-0000000000"):
        r = api_client.get(url)
        assert r.status_code == 200 and r.text == index, url
    asset = next((main._dist / "assets").iterdir())
    r = api_client.get(f"/assets/{asset.name}")
    assert r.status_code == 200 and r.content == asset.read_bytes()
    assert api_client.get("/docs").status_code == 200 and "swagger" in api_client.get("/docs").text.lower()
    assert api_client.get("/openapi.json").json()["info"]["title"] == "OPTIFACT API"
    assert api_client.get("/api/health").json()["status"] == "ok"
