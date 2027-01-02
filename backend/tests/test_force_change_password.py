"""Forced password change: blocks the app endpoints, clears the flag after a
successful change, invalidates other sessions."""

from __future__ import annotations

from fastapi.testclient import TestClient

from .conftest import TEST_PASSWORD


def _force_pw_client(app, db_session):
    """A fresh user per call, with a UUID in the name, so tests in the same
    suite don't collide on the UNIQUE constraint."""
    import uuid

    from app import crud

    user = crud.create_user(
        db_session,
        username=f"must-change-{uuid.uuid4().hex[:8]}",
        password=TEST_PASSWORD,
        force_change_password=True,
    )
    client = TestClient(app)
    res = client.post(
        "/api/auth/login",
        json={"username": user.username, "password": TEST_PASSWORD},
    )
    assert res.status_code == 200
    csrf = res.json()["user"]["csrf_token"]
    client.headers["X-CSRF-Token"] = csrf
    return client, user


def test_force_change_blocks_normal_endpoints(app, db_session):
    client, _ = _force_pw_client(app, db_session)
    # /api/categories liegt hinter require_active_password → 403.
    res = client.get("/api/categories")
    assert res.status_code == 403
    assert res.json()["detail"] == "password_change_required"


def test_force_change_allows_me_and_change_password(app, db_session):
    """me and change-password must stay reachable, so the frontend can detect
    and resolve the flag at all."""
    client, _ = _force_pw_client(app, db_session)

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["force_change_password"] is True


def test_change_password_clears_flag_and_unlocks_api(app, db_session):
    client, user = _force_pw_client(app, db_session)

    new_pw = "A-fresh-strong-password-2026"
    res = client.post(
        "/api/auth/change-password",
        json={"current_password": TEST_PASSWORD, "new_password": new_pw},
    )
    assert res.status_code == 204

    db_session.refresh(user)
    assert user.force_change_password is False
    # Jetzt funktioniert /api/categories.
    res = client.get("/api/categories")
    assert res.status_code == 200


def test_change_password_invalidates_other_sessions(app, db_session):
    """A tab signed in in parallel (session B) must get a 401 after the
    password change in session A."""
    from app import crud

    user = crud.create_user(
        db_session,
        username="multi-session-user",
        password=TEST_PASSWORD,
        force_change_password=False,
    )
    # Session A
    a = TestClient(app)
    a.post(
        "/api/auth/login", json={"username": user.username, "password": TEST_PASSWORD}
    )
    a.headers["X-CSRF-Token"] = a.cookies["pocketlog_csrf"]

    # Session B
    b = TestClient(app)
    b.post(
        "/api/auth/login", json={"username": user.username, "password": TEST_PASSWORD}
    )

    # Both still work at this point.
    assert a.get("/api/categories").status_code == 200
    assert b.get("/api/categories").status_code == 200

    # Change the password in A.
    res = a.post(
        "/api/auth/change-password",
        json={
            "current_password": TEST_PASSWORD,
            "new_password": "Rotated-password-9999",
        },
    )
    assert res.status_code == 204

    # B should be signed out now.
    assert b.get("/api/categories").status_code == 401


def _voluntary_client(app, db_session):
    """User with ``force_change_password=False``, the self-service path. Here
    the ``current_password`` check is active."""
    import uuid

    from app import crud

    user = crud.create_user(
        db_session,
        username=f"voluntary-{uuid.uuid4().hex[:8]}",
        password=TEST_PASSWORD,
        force_change_password=False,
    )
    client = TestClient(app)
    res = client.post(
        "/api/auth/login",
        json={"username": user.username, "password": TEST_PASSWORD},
    )
    assert res.status_code == 200
    csrf = res.json()["user"]["csrf_token"]
    client.headers["X-CSRF-Token"] = csrf
    return client, user


def test_change_password_rejects_short_new_password(app, db_session):
    client, _ = _force_pw_client(app, db_session)
    res = client.post(
        "/api/auth/change-password",
        json={"current_password": TEST_PASSWORD, "new_password": "tooshort"},
    )
    assert res.status_code == 422


def test_change_password_rejects_wrong_current_in_voluntary_change(app, db_session):
    """In the regular self-service path (force_change=False)
    ``current_password`` must be right; otherwise someone with a stolen session
    could change the password."""
    client, _ = _voluntary_client(app, db_session)
    res = client.post(
        "/api/auth/change-password",
        json={
            "current_password": "definitely-wrong",
            "new_password": "Valid-password-2026",
        },
    )
    assert res.status_code == 400
    assert res.json()["detail"] == "current_password_wrong"


def test_change_password_rejects_reused_password_in_voluntary_change(app, db_session):
    client, _ = _voluntary_client(app, db_session)
    res = client.post(
        "/api/auth/change-password",
        json={
            "current_password": TEST_PASSWORD,
            "new_password": TEST_PASSWORD,
        },
    )
    assert res.status_code == 400
    assert res.json()["detail"] == "password_reused"


def test_force_change_skips_current_password_verification(app, db_session):
    """In the forced-change state ``current_password`` was set administratively
    (admin reset or CLI bootstrap). Checking it would prove nothing and only
    lock out migrated or recovered users. A wrong ``current_password`` is
    accepted here, because the user MUST change the password right away anyway."""
    client, user = _force_pw_client(app, db_session)
    res = client.post(
        "/api/auth/change-password",
        json={
            "current_password": "ignored-because-force-change-is-on",
            "new_password": "Valid-password-2026",
        },
    )
    assert res.status_code == 204
    db_session.refresh(user)
    assert user.force_change_password is False


def test_change_password_no_current_password_when_hash_is_null(app, db_session):
    """Migration path: admin has force_change_password=True but password_hash
    IS NULL. Must be able to set a password without providing a current one."""
    import uuid

    from app import crud

    # Simulate a migrated user: created without a password.
    user = crud.create_user(
        db_session,
        username=f"migrated-{uuid.uuid4().hex[:8]}",
        password="temporary-bootstrap-pw",
        force_change_password=True,
    )
    # Wipe the password hash to simulate the migration state.
    user.password_hash = None
    db_session.commit()

    # Login is impossible with NULL hash, so we create a session directly.
    from app import auth as auth_mod

    session, plain = auth_mod.create_session(
        db_session, user, remember_me=False, user_agent=None
    )
    client = TestClient(app)
    client.cookies.set("pocketlog_session", plain)
    client.cookies.set("pocketlog_csrf", session.csrf_token)
    client.headers["X-CSRF-Token"] = session.csrf_token

    # /api/auth/me must reflect the force-change state — the frontend
    # uses that to render the force-change view, where the backend then
    # ignores the (missing) current_password.
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["force_change_password"] is True

    # change-password without current_password must succeed.
    res = client.post(
        "/api/auth/change-password",
        json={"current_password": None, "new_password": "Brand-new-password-2026"},
    )
    assert res.status_code == 204

    db_session.refresh(user)
    assert user.force_change_password is False
    assert user.password_hash is not None
