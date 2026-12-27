"""Setup mode: bootstrapping the first admin via the setup view."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient


def _fresh_client(app):
    return TestClient(app)


def test_setup_status_reports_done_when_admin_exists(client):
    """A suite with the ``regular_user``/``admin_user`` fixtures always has an
    admin in the database. The status must report ``needs_setup=False``."""
    res = client.get("/api/auth/setup-status")
    assert res.status_code == 200
    body = res.json()
    assert body["needs_setup"] is False
    assert body["suggested_username"] is None


def test_setup_is_blocked_after_admin_exists(app, admin_user):
    """Double setup attempt: once an admin exists the backend answers 409 (even
    if the caller isn't signed in). Without this guard a second setup call
    could overwrite someone else's admin."""
    fresh = _fresh_client(app)
    res = fresh.post(
        "/api/auth/setup",
        json={"username": "intruder", "password": "Another-good-pw-1234"},
    )
    assert res.status_code == 409
    assert res.json()["detail"] == "setup_already_done"


def test_setup_password_min_length(app, db_session):
    """The 12-character minimum applies to setup too."""
    # Simulate setup mode: remove existing users, so needs_setup becomes true
    # again. A fresh run against an empty database.
    from app import models

    db_session.query(models.User).delete()
    db_session.commit()

    fresh = _fresh_client(app)
    res = fresh.post(
        "/api/auth/setup",
        json={"username": "newadmin", "password": "short"},
    )
    assert res.status_code == 422


def test_setup_fresh_install_creates_admin_and_logs_in(app, db_session):
    """Full path: empty database → setup status → POST /setup → signed in as
    admin."""
    from app import crud, models

    db_session.query(models.User).delete()
    db_session.commit()

    fresh = _fresh_client(app)
    status = fresh.get("/api/auth/setup-status").json()
    assert status["needs_setup"] is True
    assert status["suggested_username"] is None

    username = f"first-admin-{uuid.uuid4().hex[:8]}"
    res = fresh.post(
        "/api/auth/setup",
        json={"username": username, "password": "Valid-password-1234"},
    )
    assert res.status_code == 200
    # The session cookie is set.
    assert "pocketlog_session" in fresh.cookies
    assert "pocketlog_csrf" in fresh.cookies

    # me sees the new admin.
    me = fresh.get("/api/auth/me")
    assert me.status_code == 200
    body = me.json()
    assert body["username"] == username
    assert body["is_admin"] is True
    assert body["force_change_password"] is False

    # The default categories are seeded (setup triggers
    # _seed_default_categories via crud.create_user).
    user = crud.get_user_by_username(db_session, username)
    assert user is not None
    cats = crud.list_categories(db_session, user.id)
    assert len(cats) >= 1


def test_setup_for_pending_admin_assigns_password(app, db_session):
    """Migration path: an existing user without a password was promoted to
    admin and only has to set a password in setup. The username is fixed by the
    database: whatever the server suggests is accepted."""
    from app import auth, models

    db_session.query(models.User).delete()
    db_session.commit()

    # Migrated user: no password hash, force_change_password=true, promoted to
    # admin.
    user = models.User(
        username="legacy-user",
        password_hash=None,
        is_admin=True,
        is_active=True,
        force_change_password=True,
    )
    db_session.add(user)
    db_session.commit()

    fresh = _fresh_client(app)
    status = fresh.get("/api/auth/setup-status").json()
    assert status["needs_setup"] is True
    assert status["suggested_username"] == "legacy-user"

    # Send the suggested username along with the password.
    res = fresh.post(
        "/api/auth/setup",
        json={
            "username": "legacy-user",
            "password": "Set-on-first-login-9876",
        },
    )
    assert res.status_code == 200

    db_session.refresh(user)
    assert user.password_hash is not None
    assert user.force_change_password is False
    assert auth.verify_password("Set-on-first-login-9876", user.password_hash)
