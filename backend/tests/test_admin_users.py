"""Admin endpoints: list users, create, password reset, deactivate, delete,
including the protection of self and other admins."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from .conftest import TEST_PASSWORD


def test_admin_list_users_includes_self(admin_client, admin_user):
    res = admin_client.get("/api/admin/users")
    assert res.status_code == 200
    users = res.json()
    usernames = [u["username"] for u in users]
    assert admin_user.username in usernames


def test_admin_list_users_requires_admin(authed_client):
    """Normaler User → 403."""
    res = authed_client.get("/api/admin/users")
    assert res.status_code == 403
    assert res.json()["detail"] == "admin_required"


def test_admin_create_user_sets_force_change_password(admin_client, db_session):
    from app import crud

    username = f"new-{uuid.uuid4().hex[:8]}"
    res = admin_client.post(
        "/api/admin/users",
        json={"username": username, "password": "Initial-password-2026"},
    )
    assert res.status_code == 201
    body = res.json()
    assert body["username"] == username
    assert body["is_admin"] is False
    assert body["is_active"] is True
    assert body["force_change_password"] is True

    user = crud.get_user_by_username(db_session, username)
    assert user is not None
    assert user.force_change_password is True


def test_admin_create_user_rejects_duplicate(admin_client, regular_user):
    res = admin_client.post(
        "/api/admin/users",
        json={
            "username": regular_user.username,
            "password": "Any-valid-password-2026",
        },
    )
    assert res.status_code == 409
    assert res.json()["detail"] == "username_taken"


def test_admin_reset_password_forces_change_and_kills_sessions(
    app, admin_client, regular_user, db_session
):
    """Admin reset: new password, force_change=true, and all sessions of the
    target user are killed."""

    # The regular user signs in and has a session afterwards.
    user_client = TestClient(app)
    user_client.post(
        "/api/auth/login",
        json={"username": regular_user.username, "password": TEST_PASSWORD},
    )
    assert user_client.get("/api/categories").status_code == 200

    # Admin resettet.
    res = admin_client.post(
        f"/api/admin/users/{regular_user.id}/reset-password",
        json={"new_password": "Reset-by-admin-1234"},
    )
    assert res.status_code == 204

    db_session.refresh(regular_user)
    assert regular_user.force_change_password is True

    # The user's session is dead.
    assert user_client.get("/api/categories").status_code == 401

    # The new password works, but the user lands in the forced password change.
    fresh = TestClient(app)
    res = fresh.post(
        "/api/auth/login",
        json={
            "username": regular_user.username,
            "password": "Reset-by-admin-1234",
        },
    )
    assert res.status_code == 200
    assert res.json()["user"]["force_change_password"] is True


def test_admin_cannot_delete_self(admin_client, admin_user):
    res = admin_client.delete(f"/api/admin/users/{admin_user.id}")
    assert res.status_code == 403
    assert res.json()["detail"] == "cannot_modify_self"


def test_admin_cannot_deactivate_self(admin_client, admin_user):
    res = admin_client.post(f"/api/admin/users/{admin_user.id}/deactivate")
    assert res.status_code == 403


def test_admin_cannot_reset_own_password(admin_client, admin_user):
    """Would throw the admin straight into the forced password change AND drop
    all their own sessions, a UX trap. The self-service path exists for that."""
    res = admin_client.post(
        f"/api/admin/users/{admin_user.id}/reset-password",
        json={"new_password": "Shiny-new-password-2026"},
    )
    assert res.status_code == 403
    assert res.json()["detail"] == "cannot_modify_self"


def test_admin_cannot_delete_other_admin(app, admin_client, db_session):
    """Symmetric to deactivate: a second admin can't be removed via DELETE."""
    from app import crud

    other_admin = crud.create_user(
        db_session,
        username=f"second-admin-del-{uuid.uuid4().hex[:8]}",
        password=TEST_PASSWORD,
        is_admin=True,
        force_change_password=False,
    )

    res = admin_client.delete(f"/api/admin/users/{other_admin.id}")
    assert res.status_code == 403
    assert res.json()["detail"] == "cannot_modify_admin"


def test_admin_cannot_deactivate_other_admin(app, admin_client, db_session):
    """An admin can't deactivate other admins: protects against accidentally
    locking out the only admin account. (By design there is exactly one admin
    and no role change; this test also covers a database edited by hand.)"""
    from app import crud

    # Insert a second admin directly into the database (outside the API path,
    # because POST /api/admin/users always creates a non-admin).
    other_admin = crud.create_user(
        db_session,
        username=f"second-admin-{uuid.uuid4().hex[:8]}",
        password=TEST_PASSWORD,
        is_admin=True,
        force_change_password=False,
    )

    res = admin_client.post(f"/api/admin/users/{other_admin.id}/deactivate")
    assert res.status_code == 403
    assert res.json()["detail"] == "cannot_modify_admin"


def test_admin_deactivate_then_activate_restores_login(app, admin_client, regular_user):
    # Deaktivieren
    res = admin_client.post(f"/api/admin/users/{regular_user.id}/deactivate")
    assert res.status_code == 204

    fresh = TestClient(app)
    res = fresh.post(
        "/api/auth/login",
        json={"username": regular_user.username, "password": TEST_PASSWORD},
    )
    assert res.status_code == 401

    # Reaktivieren
    res = admin_client.post(f"/api/admin/users/{regular_user.id}/activate")
    assert res.status_code == 204

    fresh = TestClient(app)
    res = fresh.post(
        "/api/auth/login",
        json={"username": regular_user.username, "password": TEST_PASSWORD},
    )
    assert res.status_code == 200


def test_admin_delete_user_cascades_data(admin_client, regular_user, db_session):
    """Deleting a user cascades to their categories, bookings and sessions (FK
    ON DELETE CASCADE): the row in the users table is gone, and so is at least
    one child row that existed before."""
    from sqlalchemy import select

    from app import auth, crud, models

    target_id = regular_user.id
    # ``create_user`` already created a session and at least one category.
    # Count before and after.
    auth.create_session(db_session, regular_user, remember_me=False, user_agent=None)
    db_session.commit()

    categories_before = db_session.scalar(
        select(models.Category).where(models.Category.user_id == target_id).limit(1)
    )
    sessions_before = db_session.scalar(
        select(models.Session).where(models.Session.user_id == target_id).limit(1)
    )
    assert categories_before is not None
    assert sessions_before is not None

    res = admin_client.delete(f"/api/admin/users/{target_id}")
    assert res.status_code == 204

    db_session.expire_all()
    assert crud.get_user_by_id(db_session, target_id) is None
    assert (
        db_session.scalar(
            select(models.Category).where(models.Category.user_id == target_id).limit(1)
        )
        is None
    )
    assert (
        db_session.scalar(
            select(models.Session).where(models.Session.user_id == target_id).limit(1)
        )
        is None
    )


def test_admin_delete_unknown_user_is_404(admin_client):
    res = admin_client.delete("/api/admin/users/9999999")
    assert res.status_code == 404
