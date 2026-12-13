from collections.abc import Callable

import httpx
import pytest
from fastapi import FastAPI

pytestmark = pytest.mark.e2e

TOKEN = "service-token-7f3a"


async def test_v1_is_open_while_no_api_token_is_configured(client: httpx.AsyncClient) -> None:
    assert (await client.get("/v1/agents")).status_code == 200


async def test_api_token_guards_v1_routes_except_health(
    make_app: Callable[..., FastAPI], capsys: pytest.CaptureFixture[str]
) -> None:
    app = make_app(api_token=TOKEN)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c,
    ):
        missing = await c.get("/v1/agents")
        wrong = await c.get("/v1/agents", headers={"authorization": "Bearer WRONG-TOKEN-9"})
        other_scheme = await c.get("/v1/agents", auth=("admin", TOKEN))
        # Checked before the body: an unauthenticated caller learns nothing about validation.
        unauthed_body = await c.post("/v1/sessions", json={"nope": 1})
        authed = await c.get("/v1/agents", headers={"authorization": f"Bearer {TOKEN}"})
        streamed = await c.post(
            "/v1/agents/assistant/runs",
            json={"input": "hi"},
            headers={"authorization": f"bearer {TOKEN}"},
        )
        health = await c.get("/v1/health")
        docs = await c.get("/api-json", auth=("admin", "docs-secret"))

    for rejected in (missing, wrong, other_scheme, unauthed_body):
        body = rejected.json()
        assert (rejected.status_code, body["statusCode"], body["code"]) == (
            401,
            401,
            "UNAUTHORIZED",
        )
        assert rejected.headers["www-authenticate"] == "Bearer"
    assert authed.status_code == 200
    assert streamed.status_code == 200
    assert health.status_code == 200
    assert docs.status_code == 200
    logs = capsys.readouterr().out
    assert "request completed" in logs  # logging was captured at all
    assert TOKEN not in logs
    assert "WRONG-TOKEN-9" not in logs


async def test_open_api_refuses_foreign_hosts_and_cross_origin_browser_calls(
    client: httpx.AsyncClient,
) -> None:
    """No API_TOKEN (local): a web page must not reach the API through the user's browser."""
    # DNS rebinding: an attacker domain resolved to 127.0.0.1 still sends its own Host.
    rebound = await client.get("/v1/sessions", headers={"host": "attacker.example:3000"})
    loopback = await client.get("/v1/sessions", headers={"host": "127.0.0.1:3000"})
    # No CORS unless configured: the browser gets no permission to read the response.
    cross_origin = await client.get("/v1/sessions", headers={"origin": "https://evil.example"})
    preflight = await client.options(
        "/v1/agents/assistant/runs",
        headers={
            "origin": "https://evil.example",
            "access-control-request-method": "POST",
            "access-control-request-headers": "content-type",
        },
    )
    # A form-style POST needs no preflight — it must not start a run either.
    simple_post = await client.post(
        "/v1/agents/assistant/runs",
        content=b'{"input": "hi"}',
        headers={"content-type": "text/plain"},
    )

    assert rebound.status_code == 400
    assert loopback.status_code == 200
    assert "access-control-allow-origin" not in cross_origin.headers
    assert "access-control-allow-origin" not in preflight.headers
    assert simple_post.status_code == 400
    sessions = (await client.get("/v1/sessions")).json()["data"]["items"]
    assert sessions == []


async def test_api_token_lets_any_host_through(make_app: Callable[..., FastAPI]) -> None:
    """With a token (compose: http://api:3000), the token decides, not the Host name."""
    app = make_app(api_token=TOKEN)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://api:3000") as c,
    ):
        res = await c.get("/v1/agents", headers={"authorization": f"Bearer {TOKEN}"})
    assert res.status_code == 200
