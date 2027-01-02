"""Password policy: 12 characters + upper case + lower case + digit + special
character. Applies to every "new" password (setup, self change, admin create,
admin reset). The login password stays unchecked on purpose, so the backend
doesn't leak what was formally wrong with the input."""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pydantic_core import PydanticCustomError

from app import schemas

from .conftest import TEST_PASSWORD

# ── Reine Validator-Funktion ──────────────────────────────────────────────


@pytest.mark.parametrize(
    "value",
    [
        "Valid-password-2026",  # Standard-Happy-Case
        "MixedCase123!",  # genau die vier Klassen
        "Pässwörter-für-2026",  # umlauts count as letters, so does ß
        "AaaaaaaaaaaaaaaA1!",  # exakt 12+ inkl. doppelter Buchstabenklassen
    ],
)
def test_validate_password_complexity_accepts_valid(value):
    assert schemas.validate_password_complexity(value) == value


@pytest.mark.parametrize(
    "value, missing",
    [
        ("nur-kleinbuchstaben-1!", "upper"),
        ("NUR-GROSSBUCHSTABEN-1!", "lower"),
        ("Ohne-Zahl-Wirklich!", "digit"),
        ("OhneSonderzeichen1234", "special"),
    ],
)
def test_validate_password_complexity_rejects_missing_class(value, missing):
    # Stable machine code + missing-class codes in context (no German prose),
    # so the frontend can translate the 422.
    with pytest.raises(PydanticCustomError) as exc:
        schemas.validate_password_complexity(value)
    assert exc.value.type == "password_complexity"
    assert missing in str(exc.value)


def test_validate_password_complexity_lists_all_missing_classes():
    """If several classes are missing, the context names all class codes, so
    the frontend can build the matching message."""
    with pytest.raises(PydanticCustomError) as exc:
        schemas.validate_password_complexity("abcdefghijkl")
    msg = str(exc.value)
    assert "upper" in msg
    assert "digit" in msg
    assert "special" in msg


# ── Schema-Integration: NewPassword via SetupRequest ──────────────────────


def test_setup_request_rejects_password_without_uppercase():
    with pytest.raises(ValidationError) as exc:
        schemas.SetupRequest(username="ok", password="nur-klein-1234!")
    # Stable code surfaces in the ValidationError; missing class in context.
    assert "password_complexity" in str(exc.value)
    assert "upper" in str(exc.value)


def test_setup_request_rejects_password_too_short_with_clear_error():
    """Too short takes precedence over the class check: Pydantic checks
    ``Field(min_length=...)`` first. Not very important, but pinned so a future
    refactor doesn't flip it unnoticed."""
    with pytest.raises(ValidationError) as exc:
        schemas.SetupRequest(username="ok", password="Ab1!")
    assert "12" in str(exc.value) or "short" in str(exc.value).lower()


def test_change_password_request_enforces_policy_on_new_password():
    with pytest.raises(ValidationError):
        schemas.ChangePasswordRequest(
            current_password=TEST_PASSWORD,
            new_password="missing-special-class-1234",  # no upper-case letter
        )


def test_admin_user_create_enforces_policy():
    with pytest.raises(ValidationError):
        schemas.AdminUserCreate(username="newone", password="too-simple-pw-1234")


def test_admin_password_reset_enforces_policy():
    with pytest.raises(ValidationError):
        schemas.AdminPasswordReset(new_password="too-simple-pw-1234")


# ── The HTTP endpoint enforces it too ─────────────────────────────────────


def test_setup_endpoint_returns_422_on_weak_password(app, db_session):
    """Defense in depth: the Pydantic validator stops weak passwords at the
    wire; the backend never gets to see them."""
    from app import models

    # Enable setup mode: delete all users.
    db_session.query(models.User).delete()
    db_session.commit()

    fresh = TestClient(app)
    res = fresh.post(
        "/api/auth/setup",
        json={
            "username": f"admin-{uuid.uuid4().hex[:8]}",
            "password": "missing-uppercase-1!",
        },
    )
    assert res.status_code == 422
