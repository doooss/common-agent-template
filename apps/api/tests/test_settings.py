import pytest
from pydantic import SecretStr, ValidationError

from api.settings import Settings


def production(api_token: SecretStr | None) -> Settings:
    return Settings(
        _env_file=None,
        APP_ENV="production",
        ALLOWED_ORIGINS="https://web.test",
        DOCS_PASSWORD=SecretStr("docs-secret"),
        API_TOKEN=api_token,
    )


def test_production_requires_an_api_token() -> None:
    for unset in (None, SecretStr("  ")):
        with pytest.raises(ValidationError, match="API_TOKEN"):
            production(unset)

    assert production(SecretStr("t" * 64)).api_token == "t" * 64
