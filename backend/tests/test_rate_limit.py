"""Brute-force backoff: 5 failures → 1s, doubling up to the 60s cap, reset on
success, generic answer against username leaks."""

from __future__ import annotations

from datetime import timedelta

from fastapi.testclient import TestClient

from .conftest import TEST_PASSWORD


def _hammer(client, username, attempts: int):
    """Fire N failing logins against a username. Returns the list of HTTP
    status codes."""
    return [
        client.post(
            "/api/auth/login",
            json={"username": username, "password": "wrong-pw"},
        ).status_code
        for _ in range(attempts)
    ]


def test_first_four_failures_return_401(app, regular_user):
    """The threshold is 5: the first four attempts are plain 401s."""
    client = TestClient(app)
    codes = _hammer(client, regular_user.username, 4)
    assert codes == [401, 401, 401, 401]


def test_fifth_failure_triggers_lockout(app, regular_user):
    client = TestClient(app)
    _hammer(client, regular_user.username, 4)
    res = client.post(
        "/api/auth/login",
        json={"username": regular_user.username, "password": "still-wrong"},
    )
    assert res.status_code == 429
    body = res.json()
    assert body["detail"] == "too_many_attempts"
    # Erster Lockout = 1 Sekunde.
    assert body["retry_after"] >= 1


def test_lockout_doubles_until_cap(app, regular_user, db_session):
    """Repeated failures scale the lockout exponentially up to the 60s cap.
    ``lockout_until`` is moved into the past, so each new attempt gets through
    and keeps counting."""
    from app import auth

    client = TestClient(app)
    _hammer(client, regular_user.username, 4)

    seen = []
    for _ in range(10):
        # Backdate the lockout, so the 429 path doesn't short-circuit the next
        # attempt.
        db_session.refresh(regular_user)
        if regular_user.lockout_until is not None:
            regular_user.lockout_until = auth._utcnow() - timedelta(seconds=1)
            db_session.commit()

        res = client.post(
            "/api/auth/login",
            json={"username": regular_user.username, "password": "wrong"},
        )
        if res.status_code == 429:
            seen.append(res.json()["retry_after"])

    assert seen, "expected at least one 429 response"
    assert all(s <= 60 for s in seen), seen
    # The sequence should grow monotonically (up to the cap).
    assert seen[-1] >= seen[0]


def test_success_clears_lockout(app, regular_user, db_session):
    from app import auth

    client = TestClient(app)
    _hammer(client, regular_user.username, 5)

    # Cut the lockout short, so the next (correct) attempt gets through.
    db_session.refresh(regular_user)
    regular_user.lockout_until = auth._utcnow() - timedelta(seconds=1)
    db_session.commit()

    res = client.post(
        "/api/auth/login",
        json={"username": regular_user.username, "password": TEST_PASSWORD},
    )
    assert res.status_code == 200

    db_session.refresh(regular_user)
    assert regular_user.failed_login_count == 0
    assert regular_user.lockout_until is None


def test_admin_reset_clears_lockout(app, admin_client, regular_user, db_session):
    """An admin reset clears the lockout, so the operator can let a locked-out
    user back in."""
    client = TestClient(app)
    _hammer(client, regular_user.username, 5)
    db_session.refresh(regular_user)
    assert regular_user.failed_login_count >= 5

    res = admin_client.post(
        f"/api/admin/users/{regular_user.id}/reset-password",
        json={"new_password": "Reset-by-admin-9999"},
    )
    assert res.status_code == 204

    db_session.refresh(regular_user)
    assert regular_user.failed_login_count == 0
    assert regular_user.lockout_until is None


def test_unknown_user_does_not_leak_via_response(app):
    """A login against an unknown user has the same body and status as a wrong
    password for an existing one: the username enumeration vector is closed."""
    client = TestClient(app)
    res = client.post(
        "/api/auth/login",
        json={"username": "no-such-user-anywhere", "password": "x" * 12},
    )
    assert res.status_code == 401
    assert res.json()["detail"] == "invalid_credentials"
