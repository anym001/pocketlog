"""Operator CLI: emergency recovery for a forgotten admin password.

The CLI is the only way out of a completely locked-out admin account (e.g.
lockout plus lost password). Tests the happy path including session
invalidation, which is security-critical: the forced password change skips the
``current_password`` check, so a hijacked session that is still alive could
otherwise set the new password itself.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select

from app import auth, cli, crud, models


def test_cli_reset_admin_password_happy_path(db_session, monkeypatch):
    """The CLI sets the password and force_change=true, clears the lockout
    state and invalidates all existing sessions."""
    user = crud.create_user(
        db_session,
        username=f"cli-admin-{uuid.uuid4().hex[:8]}",
        password="initial-bootstrap-2026",
        is_admin=True,
        force_change_password=False,
    )
    # Simulate the lockout state (as if the user had just locked themselves
    # out).
    user.failed_login_count = 5
    db_session.commit()
    # Create an active session, which the CLI must kill.
    auth.create_session(db_session, user, remember_me=False, user_agent=None)
    db_session.commit()

    assert (
        db_session.scalar(
            select(models.Session).where(models.Session.user_id == user.id).limit(1)
        )
        is not None
    )

    # Patch the CLI's default SessionLocal, so it points to the test engine
    # instead of the real app database.
    monkeypatch.setattr(cli, "SessionLocal", lambda: db_session)

    # Several admin rows coexist in the test suite, so pass the username
    # explicitly to keep the CLI from aborting. The multi-admin error path is
    # tested separately.
    new_password = "Recovery-password-2026"
    rc = cli.main(
        [
            "reset-admin-password",
            "--username",
            user.username,
            "--password",
            new_password,
        ]
    )
    assert rc == 0

    db_session.expire_all()
    refreshed = crud.get_user_by_id(db_session, user.id)
    assert refreshed is not None
    assert refreshed.force_change_password is True
    assert refreshed.failed_login_count == 0
    assert refreshed.lockout_until is None
    assert auth.verify_password(new_password, refreshed.password_hash)
    # Sessions gone: this is the actual security check.
    assert (
        db_session.scalar(
            select(models.Session).where(models.Session.user_id == user.id).limit(1)
        )
        is None
    )


def test_cli_reset_admin_password_too_short_rejected(db_session, monkeypatch, capsys):
    user = crud.create_user(
        db_session,
        username=f"cli-short-{uuid.uuid4().hex[:8]}",
        password="initial-bootstrap-2026",
        is_admin=True,
        force_change_password=False,
    )
    original_hash = user.password_hash

    monkeypatch.setattr(cli, "SessionLocal", lambda: db_session)

    rc = cli.main(
        [
            "reset-admin-password",
            "--username",
            user.username,
            "--password",
            "too-short",
        ]
    )
    assert rc == 1

    db_session.expire_all()
    refreshed = crud.get_user_by_id(db_session, user.id)
    assert refreshed.password_hash == original_hash


def test_cli_reset_unknown_user_returns_1(db_session, monkeypatch):
    monkeypatch.setattr(cli, "SessionLocal", lambda: db_session)
    rc = cli.main(
        [
            "reset-admin-password",
            "--username",
            f"no-such-user-{uuid.uuid4().hex[:8]}",
            "--password",
            "Valid-password-2026",
        ]
    )
    assert rc == 1


def test_cli_output_is_english(db_session, monkeypatch, capsys):
    """Operator CLI is English-only — no German leaks into operator output."""
    monkeypatch.setattr(cli, "SessionLocal", lambda: db_session)
    rc = cli.main(
        [
            "reset-admin-password",
            "--username",
            f"no-such-user-{uuid.uuid4().hex[:8]}",
            "--password",
            "Valid-password-2026",
        ]
    )
    assert rc == 1
    err = capsys.readouterr().err
    assert "not found" in err
    assert "nicht gefunden" not in err


def test_cli_backup_writes_consistent_snapshot(tmp_path, db_session):
    """`backup` produces a valid SQLite file via VACUUM INTO that contains
    the current data — safe while the app keeps the WAL open."""
    import sqlite3

    marker = f"backup-marker-{uuid.uuid4().hex[:8]}"
    crud.create_user(
        db_session,
        username=marker,
        password="Backup-password-2026",
        is_admin=False,
        force_change_password=False,
    )

    dest = tmp_path / "snapshot.db"
    rc = cli.main(["backup", "--output", str(dest)])
    assert rc == 0
    assert dest.exists() and dest.stat().st_size > 0

    con = sqlite3.connect(dest)
    try:
        row = con.execute(
            "SELECT username FROM users WHERE username = ?", (marker,)
        ).fetchone()
    finally:
        con.close()
    assert row == (marker,)


def test_cli_backup_directory_target_and_no_overwrite(tmp_path, capsys):
    rc = cli.main(["backup", "--output", str(tmp_path)])
    assert rc == 0
    out = capsys.readouterr().out
    assert "OK: backup written to" in out

    files = list(tmp_path.glob("pocketlog-*.db"))
    assert len(files) == 1

    rc = cli.main(["backup", "--output", str(files[0])])
    assert rc == 1
    assert "Refusing to overwrite" in capsys.readouterr().err
