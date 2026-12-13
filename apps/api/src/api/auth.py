"""Service-to-service auth. Only the web server (BFF) calls `/v1/*`; browsers never do.

Attach `require_service_token` as a router dependency. `/v1/health` stays open for probes and
the docs keep their own basic auth (`fastapi_common.mount_docs`).
"""

import secrets
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from api.settings import Settings

_bearer = HTTPBearer(auto_error=False, description="API_TOKEN, sent by the web server only.")


async def require_service_token(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> None:
    """Open while API_TOKEN is unset (local); otherwise the bearer token must match it."""
    settings: Settings = request.app.state.settings
    expected = settings.api_token
    if expected is None:
        return
    # Bytes: compare_digest on str rejects non-ASCII, which a client controls.
    valid = credentials is not None and secrets.compare_digest(
        credentials.credentials.encode(), expected.encode()
    )
    if not valid:
        # Never put the received or expected token in the message: it is logged.
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="인증이 필요합니다.",
            headers={"WWW-Authenticate": "Bearer"},
        )
