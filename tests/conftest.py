"""Keep every test away from the real local credential directory."""
from unittest.mock import patch

import pytest

# Collection imports the application before any per-test fixture has started.
with patch("dotenv.load_dotenv"):
    from server import main


@pytest.fixture(autouse=True)
def isolated_key_storage(tmp_path, monkeypatch):
    monkeypatch.setenv("SHUNLU_DATA_DIR", str(tmp_path))
    main.reset_local()
    yield
    main.reset_local()
